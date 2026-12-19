//! Linked workbooks in .xlsx files (`[1]Sheet1!A1` and the externalLink parts), and the calculation settings.

use super::super::write::{file_formula, Package, Rels, XML_HEAD};
use super::{rel_attr, rels_of, RelMap};
use crate::formula::Expr;
use crate::links::{file_name, Link, LinkSheet};
use crate::misc::Calc;
use crate::model::Doc;
use crate::util::{attr, child, children, parse_xml, xml_escape, Node, ZipIn};
use crate::value::ErrKind;
use serde_json::{json, Value as Json};
use std::fmt::Write as _;

const CT_LINK: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml";

/// The linked workbooks in their order in the file.
pub struct BookLinks(Vec<Link>);

impl BookLinks {
    pub fn of(doc: &Doc) -> BookLinks {
        BookLinks(crate::links::all(doc))
    }

    /// A formula as the file has it: other workbooks by their numbers.
    pub fn text(&self, e: &Expr) -> String {
        if self.0.is_empty() {
            return file_formula(e);
        }
        let mut e = e.clone();
        crate::links::rename_books(&mut e, &|_, book| self.0.iter().position(|l| l.book.eq_ignore_ascii_case(book)).map(|i| (i + 1).to_string()));
        file_formula(&e)
    }

    /// Writes the parts and gives the book's list of them.
    pub fn parts(&self, pkg: &mut Package, rels: &mut Rels) -> Result<String, String> {
        if self.0.is_empty() {
            return Ok(String::new());
        }
        let mut list = String::from("<externalReferences>");
        for (i, l) in self.0.iter().enumerate() {
            let n = i + 1;
            let mut x = format!(
                "{XML_HEAD}<externalLink xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" \
                 xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><externalBook r:id=\"rId1\">"
            );
            if !l.sheets.is_empty() {
                x.push_str("<sheetNames>");
                for s in &l.sheets {
                    let _ = write!(x, "<sheetName val=\"{}\"/>", xml_escape(&s.name));
                }
                x.push_str("</sheetNames>");
            }
            if !l.names.is_empty() {
                x.push_str("<definedNames>");
                for (k, v) in &l.names {
                    let _ = write!(x, "<definedName name=\"{}\" refersTo=\"={}\"/>", xml_escape(k), xml_escape(v));
                }
                x.push_str("</definedNames>");
            }
            if l.sheets.iter().any(|s| !s.cells.is_empty()) {
                x.push_str("<sheetDataSet>");
                for (k, s) in l.sheets.iter().enumerate() {
                    sheet_data(&mut x, k, s);
                }
                x.push_str("</sheetDataSet>");
            }
            x.push_str("</externalBook></externalLink>");
            pkg.part(&format!("xl/externalLinks/externalLink{n}.xml"), Some(CT_LINK), &x)?;
            let mut own = Rels::default();
            own.add("externalLinkPath", &address(if l.target.is_empty() { &l.book } else { &l.target }), true);
            pkg.part(&format!("xl/externalLinks/_rels/externalLink{n}.xml.rels"), None, &own.xml())?;
            let _ = write!(list, "<externalReference r:id=\"{}\"/>", rels.add("externalLink", &format!("externalLinks/externalLink{n}.xml"), false));
        }
        list.push_str("</externalReferences>");
        Ok(list)
    }
}

/// `C:\a b\x.xlsx` → `file:///C:\a%20b\x.xlsx`.
fn address(path: &str) -> String {
    let t = path.replace(' ', "%20");
    if path.contains("://") || !(path.get(1..2) == Some(":") || path.starts_with(['/', '\\'])) { t } else { format!("file:///{t}") }
}

/// The reverse of `address`.
pub fn path_of(address: &str) -> String {
    let t = address.strip_prefix("file:///").or_else(|| address.strip_prefix("file://")).unwrap_or(address);
    let t = t.replace("%20", " ");
    // An absolute path of a system without drive letters lost its slash.
    if address.starts_with("file:///") && t.get(1..2) != Some(":") && !t.starts_with(['/', '\\']) { format!("/{t}") } else { t }
}

fn sheet_data(x: &mut String, k: usize, s: &LinkSheet) {
    let mut cells: Vec<((u32, u32), &Json)> = s.cells.iter().filter_map(|(a, v)| Some((crate::addr::parse_cell(a)?, v))).collect();
    cells.sort_by_key(|c| c.0);
    let _ = write!(x, "<sheetData sheetId=\"{k}\">");
    for row in cells.chunk_by(|a, b| a.0 .0 == b.0 .0) {
        let _ = write!(x, "<row r=\"{}\">", row[0].0 .0 + 1);
        for ((r, c), v) in row {
            let (t, v) = match v {
                Json::Number(n) => ("", n.to_string()),
                Json::Bool(b) => (" t=\"b\"", u8::from(*b).to_string()),
                Json::String(s) => (" t=\"str\"", xml_escape(s)),
                v => (" t=\"e\"", v.get("e").and_then(Json::as_str).unwrap_or("#N/A").to_string()),
            };
            let _ = write!(x, "<cell r=\"{}\"{t}><v>{v}</v></cell>", crate::addr::cell_name(*r, *c));
        }
        x.push_str("</row>");
    }
    x.push_str("</sheetData>");
}

/// Reads the linked workbooks and puts their names where the formulas have numbers.
pub(super) fn read(zip: &mut ZipIn, root: Node, rels: &RelMap, doc: &mut Doc) {
    if child(root, "calcPr").and_then(|c| attr(c, "refMode")) == Some("R1C1") {
        crate::misc::book_mut(doc).r1c1 = true;
    }
    if let Some(changes) = super::views::read_changes(root) {
        crate::misc::book_mut(doc).changes = Some(changes);
    }
    let views = super::views::read_named(root);
    if !views.is_empty() {
        crate::misc::book_mut(doc).views = views;
    }
    if let Some(c) = child(root, "calcPr") {
        let c = calc_of(c);
        if c != Calc::default() {
            crate::misc::book_mut(doc).calc = Some(c);
        }
    }
    let Some(list) = child(root, "externalReferences") else { return };
    let mut links = Vec::new();
    for r in children(list, "externalReference") {
        let part = rel_attr(r).and_then(|id| rels.get(id)).map(|x| x.1.clone()).unwrap_or_default();
        // A place is kept for links that cannot be read, so the numbers stay right.
        links.push(read_one(zip, &part).unwrap_or_else(|| Link { book: format!("{}", links.len() + 1), ..Default::default() }));
    }
    crate::links::each_in_doc(doc, &mut |e| {
        crate::links::rename_books(e, &|_, n| n.parse::<usize>().ok().and_then(|n| links.get(n.wrapping_sub(1))).map(|l| l.book.clone()))
    });
    crate::misc::book_mut(doc).links = links;
}

fn read_one(zip: &mut ZipIn, part: &str) -> Option<Link> {
    let text = zip.text(part)?;
    let own = rels_of(zip, part);
    let xml = parse_xml(&text).ok()?;
    let book = child(xml.root_element(), "externalBook")?;
    let target = path_of(&rel_attr(book).and_then(|id| own.get(id)).map(|x| x.1.clone())?);
    let mut sheets: Vec<LinkSheet> =
        child(book, "sheetNames").into_iter().flat_map(|n| children(n, "sheetName")).map(|s| LinkSheet { name: attr(s, "val").unwrap_or("").to_string(), ..Default::default() }).collect();
    for d in child(book, "sheetDataSet").into_iter().flat_map(|n| children(n, "sheetData")) {
        let Some(s) = attr(d, "sheetId").and_then(|v| v.parse::<usize>().ok()).and_then(|i| sheets.get_mut(i)) else { continue };
        for c in children(d, "row").flat_map(|r| children(r, "cell")) {
            let (Some(a), Some(v)) = (attr(c, "r"), child(c, "v").and_then(|v| v.text())) else { continue };
            let v = match attr(c, "t").unwrap_or("n") {
                "b" => json!(v == "1"),
                "e" => json!({ "e": ErrKind::parse(v).unwrap_or(ErrKind::NA).text() }),
                "n" => json!(v.trim().parse::<f64>().unwrap_or(0.0)),
                _ => json!(v),
            };
            s.cells.insert(a.to_string(), v);
        }
    }
    let names = child(book, "definedNames")
        .into_iter()
        .flat_map(|n| children(n, "definedName"))
        .filter_map(|n| Some((attr(n, "name")?.to_string(), attr(n, "refersTo")?.trim_start_matches('=').to_string())))
        .collect();
    Some(Link { book: file_name(&target).to_string(), target, sheets, names })
}

pub fn calc_xml(c: &Calc, r1c1: bool) -> String {
    let mut x = String::from("<calcPr calcId=\"191029\"");
    match c.mode.as_str() {
        "manual" => x.push_str(" calcMode=\"manual\""),
        "autoNoTable" => x.push_str(" calcMode=\"autoNoTable\""),
        _ => {}
    }
    if r1c1 {
        x.push_str(" refMode=\"R1C1\"");
    }
    // Manual calculation would be pointless if opening the file calculated it.
    if c.mode != "manual" {
        x.push_str(" fullCalcOnLoad=\"1\"");
    }
    if c.iterate {
        x.push_str(" iterate=\"1\"");
    }
    if c.max_iter != 100 {
        let _ = write!(x, " iterateCount=\"{}\"", c.max_iter);
    }
    if c.max_change != 0.001 {
        let _ = write!(x, " iterateDelta=\"{}\"", c.max_change);
    }
    if c.as_shown {
        x.push_str(" fullPrecision=\"0\"");
    }
    x.push_str("/>");
    x
}

fn calc_of(n: Node) -> Calc {
    let on = |k: &str| attr(n, k).is_some_and(|v| v == "1" || v == "true");
    let num = |k: &str| attr(n, k).and_then(|v| v.parse::<f64>().ok());
    Calc {
        mode: match attr(n, "calcMode") {
            Some(m @ ("manual" | "autoNoTable")) => m.to_string(),
            _ => "auto".into(),
        },
        iterate: on("iterate"),
        max_iter: num("iterateCount").map_or(100, |v| v.clamp(1.0, 32_767.0) as u32),
        max_change: num("iterateDelta").unwrap_or(0.001),
        as_shown: attr(n, "fullPrecision").is_some_and(|v| v == "0" || v == "false"),
    }
}
