//! The change history of a shared workbook (xl/revisions): a journal, every entry in the coordinates of its moment.
//! What was rejected is there as the change and its way back; what was accepted is in the list of reviewed changes.
//! What the journal cannot say (looks as they were, deleted sheets, macros) travels with the workbook's other extras
//! (views::changes_ext), which count only as long as the journal is the one they were written with.

use crate::addr::{cell_name, Rect, MAX_COLS, MAX_ROWS};
use crate::changes::{Change, Changes};
use crate::io::journal::{self, plain, Reading};
use crate::formula;
use crate::misc::BookMisc;
use crate::model::{Doc, Sheet, Style, Styles};
use crate::numfmt::Parsed;
use crate::util::{attr, child, children, parse_xml, relationships, xml_escape, Node, ZipIn};
use crate::value::Value;
use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::Arc;

const HEADERS: &str = "xl/revisions/revisionHeaders.xml";
const HEAD: &str = super::write::XML_HEAD;
const NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/// So many parts at most: then entries of one author go together.
const MOST_LOGS: usize = 400;

/// The parts of the history as text.
#[derive(Default)]
pub(super) struct Parts {
    pub headers: String,
    pub logs: Vec<String>,
}

impl Parts {
    /// What tells this history from another one.
    pub fn digest(&self) -> String {
        let h = [&self.headers].into_iter().chain(&self.logs).flat_map(|t| t.bytes()).fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
        format!("{h:016x}")
    }

    fn of(zip: &mut ZipIn) -> Option<Parts> {
        let headers = zip.text(HEADERS)?;
        let rels = relationships(zip, "xl/revisions/_rels/revisionHeaders.xml.rels", "xl/revisions/");
        let ids: Vec<String> = {
            let xml = parse_xml(&headers).ok()?;
            children(xml.root_element(), "header").map(|h| h.attributes().find(|a| a.name() == "id" && a.namespace().is_some()).map(|a| a.value().to_string()).unwrap_or_default()).collect()
        };
        let logs = ids.iter().map(|id| rels.get(id).and_then(|p| zip.text(p)).unwrap_or_default()).collect();
        Some(Parts { headers, logs })
    }
}

fn number_format(dxf: Option<Node>) -> String {
    let n = dxf.and_then(|d| child(d, "numFmt"));
    let code = n.and_then(|n| attr(n, "formatCode")).map(String::from);
    code.or_else(|| n.and_then(|n| attr(n, "numFmtId")).and_then(|i| i.parse().ok()).and_then(super::builtin_format).map(String::from)).unwrap_or_default()
}

/// A cell as it was or became, as typed.
fn input(n: Option<Node>, format: &str, quoted: bool) -> Option<String> {
    let Some(n) = n else { return Some(String::new()) };
    if let Some(f) = child(n, "f").and_then(|f| f.text()) {
        return Some(format!("={}", super::read::parse_formula(f).map_or_else(|| f.to_string(), |e| formula::print(&e))));
    }
    let v = child(n, "v").and_then(|v| v.text()).unwrap_or("");
    let text = |t: String| if quoted { format!("'{t}") } else { crate::io::input_for_value(&Value::Str(t), "") };
    match attr(n, "t") {
        // The number of a shared text says nothing here.
        Some("s") => None,
        Some("inlineStr") => Some(text(child(n, "is").map(|i| i.descendants().filter(|x| x.is_text()).filter_map(|x| x.text()).collect()).unwrap_or_default())),
        Some("str") => Some(text(v.to_string())),
        Some("b") => Some(if v == "1" { "TRUE" } else { "FALSE" }.into()),
        Some("e") => Some(v.to_string()),
        _ => Some(v.parse::<f64>().map_or_else(|_| v.to_string(), |x| crate::io::input_for_value(&Value::Num(x), format))),
    }
}

/// The cell of an entry and how it was before and after.
fn cell_of(n: Node) -> Option<(u32, u32, String, String)> {
    let at = child(n, "nc").or_else(|| child(n, "oc")).and_then(|x| attr(x, "r")).and_then(Rect::parse)?;
    let on = |k: &str| matches!(attr(n, k), Some("1" | "true"));
    let new_format = number_format(child(n, "ndxf"));
    let old = input(child(n, "oc"), &number_format(child(n, "odxf")), on("oldQuotePrefix"))?;
    Some((at.r1, at.c1, old, input(child(n, "nc"), &new_format, on("quotePrefix"))?))
}

/// The history as recorded changes; `names`: the sheets by their ids.
fn history(parts: &Parts, names: &HashMap<String, String>) -> Option<Changes> {
    let xml = parse_xml(&parts.headers).ok()?;
    let root = xml.root_element();
    let mut to = Reading::default();
    to.book.on = !matches!(attr(root, "trackRevisions"), Some("0" | "false"));
    to.book.local = true;
    // The changes by the numbers the journal gives them.
    let mut numbers: HashMap<String, u32> = HashMap::new();
    for (head, log) in children(root, "header").zip(&parts.logs) {
        let Ok(log) = parse_xml(log) else { continue };
        let (author, time) = (attr(head, "userName").unwrap_or("").to_string(), crate::io::ods_changes::millis(attr(head, "dateTime").unwrap_or("")));
        for n in log.root_element().children().filter(|n| n.is_element()) {
            let tag = n.tag_name().name();
            let sheet = ["sId", "sheetId", "localSheetId"].iter().find_map(|k| attr(n, k)).and_then(|id| names.get(id)).cloned();
            let Some(sheet) = sheet.or_else(|| (tag == "rdn").then(String::new)) else { continue };
            let mut c = Change { sheet: sheet.clone(), author: author.clone(), time, ..Default::default() };
            match tag {
                "rcc" => {
                    let Some((r, col, old, new)) = cell_of(n) else { continue };
                    if old == new {
                        continue;
                    }
                    (c.kind, c.r, c.c, c.old, c.new) = ("cell".into(), r, col, old, new);
                }
                "rrc" => {
                    let Some(b) = attr(n, "ref").and_then(Rect::parse) else { continue };
                    let (kind, rows) = match attr(n, "action").unwrap_or("") {
                        "insertRow" => ("insertRows", true),
                        "deleteRow" => ("deleteRows", true),
                        "insertCol" => ("insertCols", false),
                        "deleteCol" => ("deleteCols", false),
                        _ => continue,
                    };
                    (c.kind, c.n) = (kind.into(), if rows { b.rows() } else { b.cols() });
                    *(if rows { &mut c.r } else { &mut c.c }) = if rows { b.r1 } else { b.c1 };
                    if kind.starts_with("delete") {
                        // What the deleted lines held.
                        c.cells = children(n, "rcc").filter_map(cell_of).map(|(r, c, old, new)| (r, c, if new.is_empty() { old } else { new })).filter(|x| !x.2.is_empty()).collect();
                    }
                }
                "ris" => c.kind = "addSheet".into(),
                "rsnm" => {
                    let name = |k: &str| attr(n, k).map(journal::sheet_name).unwrap_or_default();
                    (c.kind, c.old, c.new) = ("renameSheet".into(), name("oldName"), name("newName"));
                }
                "rm" => {
                    let (Some(from), Some(to)) = (attr(n, "source"), attr(n, "destination")) else { continue };
                    let Some(b) = Rect::parse(to) else { continue };
                    (c.kind, c.r, c.c, c.old, c.new) = ("moveCells".into(), b.r1, b.c1, from.into(), to.into());
                    if let Some(home) = attr(n, "sourceSheetId").and_then(|i| names.get(i)).filter(|s| **s != sheet) {
                        c.old = format!("'{home}'!{from}");
                    }
                    c.cells = children(n, "rcc").filter_map(cell_of).map(|(r, c, old, _)| (r, c, old)).filter(|x| !x.2.is_empty()).collect();
                }
                "rfmt" => {
                    let Some(area) = attr(n, "sqref") else { continue };
                    let pieces: Vec<Rect> = area.split_whitespace().filter_map(Rect::parse).collect();
                    let Some(first) = pieces.first() else { continue };
                    let mut what: Vec<&str> = child(n, "dxf")
                        .into_iter()
                        .flat_map(|d| d.children().filter(|x| x.is_element()))
                        .filter_map(|x| match x.tag_name().name() {
                            "numFmt" => Some("number"),
                            k @ ("font" | "fill" | "border" | "alignment" | "protection") => Some(k),
                            _ => None,
                        })
                        .collect();
                    if what.is_empty() {
                        what.push("font");
                    }
                    (c.kind, c.r, c.c, c.old, c.new) = ("format".into(), first.r1, first.c1, area.into(), what.join(","));
                    c.n = pieces.iter().map(Rect::area).sum::<u64>().min(u64::from(u32::MAX)) as u32;
                }
                "rcmt" => {
                    let Some(b) = attr(n, "cell").and_then(Rect::parse) else { continue };
                    (c.kind, c.r, c.c, c.old) = ("note".into(), b.r1, b.c1, if attr(n, "action") == Some("delete") { "delete" } else { "add" }.into());
                }
                "rdn" => {
                    let name = attr(n, "name").unwrap_or("");
                    // Those are the program's own.
                    if name.is_empty() || attr(n, "hidden") == Some("1") || name.starts_with("_xlnm") || name.starts_with("Z_") {
                        continue;
                    }
                    let text = |k: &str| child(n, k).and_then(|f| f.text()).map(|f| format!("={f}")).unwrap_or_default();
                    (c.kind, c.name, c.old, c.new) = ("name".into(), name.into(), text("oldFormula"), text("formula"));
                }
                _ => continue,
            }
            let yes = |k: &str| matches!(attr(n, k), Some("1" | "true"));
            // (What was taken back and then done again is a change like any other.)
            if let (Some(id), Some(r)) = (to.add(c, yes("ua") && !yes("ra")), attr(n, "rId")) {
                numbers.insert(r.to_string(), id);
            }
        }
    }
    for r in children(root, "header").filter_map(|h| child(h, "reviewedList")).flat_map(|l| children(l, "reviewed").collect::<Vec<_>>()) {
        if let Some(id) = attr(r, "rId").and_then(|r| numbers.get(r)) {
            to.accept(*id);
        }
    }
    to.done()
}

/// Puts the history on the workbook; `own`: the same from our extras, with the digest of the journal it goes with.
pub(super) fn read(zip: &mut ZipIn, wb_root: Node, sheets: &mut [Arc<Sheet>]) {
    let own = super::views::read_changes(wb_root);
    let parts = Parts::of(zip);
    let ours = own.filter(|(_, digest)| digest.as_ref().is_none_or(|d| parts.as_ref().is_none_or(|p| p.digest() == *d))).map(|o| o.0);
    let found = ours.or_else(|| {
        let names = child(wb_root, "sheets").map(|s| children(s, "sheet").filter_map(|n| Some((attr(n, "sheetId")?.to_string(), attr(n, "name")?.to_string()))).collect()).unwrap_or_default();
        history(&parts?, &names)
    });
    if let (Some(found), Some(first)) = (found, sheets.first_mut()) {
        Arc::make_mut(first).misc.book.get_or_insert_with(BookMisc::default).changes = Some(found);
    }
}

/// How a typed text stands in the journal: the element, and its number format.
fn held(tag: &str, r: u32, c: u32, input: &str, formula_text: &dyn Fn(&formula::Expr) -> String) -> (String, Option<String>) {
    let at = format!("{tag} r=\"{}\"", cell_name(r, c));
    if input.is_empty() {
        return (format!("<{at}/>"), None);
    }
    if let Some(e) = input.strip_prefix('=').and_then(|f| formula::parse(f).ok()) {
        return (format!("<{at}><f>{}</f></{tag}>", xml_escape(&formula_text(&e))), None);
    }
    let text = |t: &str| format!("<{at} t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></{tag}>", xml_escape(t));
    if let Some(t) = input.strip_prefix('\'') {
        return (text(t), None);
    }
    match crate::numfmt::parse_input(input, 2000) {
        Parsed::Num(n, f) => (format!("<{at}><v>{n}</v></{tag}>"), f),
        Parsed::Bool(b) => (format!("<{at} t=\"b\"><v>{}</v></{tag}>", u8::from(b)), None),
        Parsed::Err(e) => (format!("<{at} t=\"e\"><v>{}</v></{tag}>", e.text()), None),
        Parsed::Text(t) => (text(&t), None),
    }
}

/// What the writer needs of the workbook.
pub(super) struct Book<'a> {
    pub doc: &'a Doc,
    pub styles: &'a Styles,
    /// Minutes the clock here is ahead of UTC: the file says the time of the place.
    pub tz: f64,
    pub formula: &'a dyn Fn(&formula::Expr) -> String,
    /// The number of a number format, and a look as a differential format.
    pub format_id: &'a mut dyn FnMut(&str) -> u32,
    pub look: &'a mut dyn FnMut(&Style) -> String,
}

/// The journal of the workbook's changes, and whether it says all of them.
pub(super) fn write(b: &mut Book) -> Option<(Parts, bool)> {
    let all = crate::changes::of(b.doc).filter(|c| c.on || !c.list.is_empty())?;
    // The format has no shared workbooks with formatted tables or threads of comments.
    if b.doc.sheets.iter().any(|s| !s.tables.is_empty() || !s.misc.threads.is_empty()) {
        return None;
    }
    let shift = b.tz * 60_000.0;
    let steps = journal::steps(b.doc, all);
    let mut entries: Vec<(&str, f64, u32, String)> = Vec::new();
    let (mut number, mut accepted) = (0u32, String::new());
    let mut n_accepted = 0;
    for s in &steps {
        let x = &s.x;
        let Some(xml) = entry(b, x, &all.list[s.at], s.sheet, s.back, number + 1) else { continue };
        number += 1;
        if x.state == "accepted" && !s.back {
            n_accepted += 1;
            let _ = write!(accepted, "<reviewed rId=\"{number}\"/>");
        }
        entries.push((&x.author, x.time, number, xml));
    }
    // Author, time, entries, the first and the last number.
    let clock = |t: f64| crate::io::ods_changes::date(t + shift);
    let first = all.list.first();
    // The moment the workbook became shared.
    let mut groups: Vec<(String, String, String, u32, u32)> = vec![(first.map(|x| x.author.clone()).unwrap_or_default(), clock(first.map_or(0.0, |x| x.time)), String::new(), 0, 0)];
    let mut rest = entries.iter();
    for (author, time, n) in journal::groups(&entries.iter().map(|e| (e.0, e.1)).collect::<Vec<_>>(), MOST_LOGS) {
        let own: Vec<_> = rest.by_ref().take(n).collect();
        let (from, to) = (own.first().map_or(0, |e| e.2), own.last().map_or(0, |e| e.2));
        groups.push((author, clock(time), own.into_iter().map(|e| e.3.as_str()).collect(), from, to));
    }
    let guid = |n: usize| {
        let g = journal::guid(groups[..=n].iter().flat_map(|g| g.0.bytes().chain(g.1.bytes()).chain(g.2.bytes())).chain(n.to_le_bytes()));
        let hex = |r: std::ops::Range<usize>| g[r].iter().rev().map(|b| format!("{b:02X}")).collect::<String>();
        format!("{{{}-{}-{}-{:02X}{:02X}-{}}}", hex(0..4), hex(4..6), hex(6..8), g[8], g[9], g[10..].iter().map(|b| format!("{b:02X}")).collect::<String>())
    };
    let sheets = b.doc.sheets.len();
    let map: String = (1..=sheets).map(|i| format!("<sheetId val=\"{i}\"/>")).collect();
    let mut headers = format!(
        "{HEAD}<headers xmlns=\"{NS}\" xmlns:r=\"{NS_R}\" guid=\"{}\" diskRevisions=\"1\" preserveHistory=\"32767\"{} revisionId=\"{number}\" version=\"{}\">",
        guid(groups.len() - 1),
        if all.on { "" } else { " trackRevisions=\"0\"" },
        groups.len()
    );
    for (i, g) in groups.iter().enumerate() {
        let range = if g.3 > 0 { format!(" minRId=\"{}\" maxRId=\"{}\"", g.3, g.4) } else { String::new() };
        let _ = write!(headers, "<header guid=\"{}\" dateTime=\"{}\" maxSheetId=\"{}\" userName=\"{}\" r:id=\"rId{}\"{range}><sheetIdMap count=\"{sheets}\">{map}</sheetIdMap>", guid(i), g.1, sheets + 1, xml_escape(&g.0), i + 1);
        if i + 1 == groups.len() && n_accepted > 0 {
            let _ = write!(headers, "<reviewedList count=\"{n_accepted}\">{accepted}</reviewedList>");
        }
        headers.push_str("</header>");
    }
    headers.push_str("</headers>");
    let logs = groups.into_iter().map(|g| format!("{HEAD}<revisions xmlns=\"{NS}\" xmlns:r=\"{NS_R}\">{}</revisions>", g.2)).collect();
    let parts = Parts { headers, logs };
    let names = b.doc.sheets.iter().enumerate().map(|(i, s)| ((i + 1).to_string(), s.name.clone())).collect();
    let same = history(&parts, &names).is_some_and(|h| h.on == all.on && plain(&h, 0.0) == plain(all, shift));
    Some((parts, same))
}

/// One entry of the journal (`x` as it was then, `now` as it is); `back`: the way back from it.
fn entry(b: &mut Book, x: &Change, now: &Change, sheet: usize, back: bool, number: u32) -> Option<String> {
    let mark = if back { " ua=\"1\"" } else { "" };
    let pair = |b: &mut Book, rid: u32, r: u32, c: u32, old: Option<&str>, new: &str| {
        let (was, old_format) = old.filter(|o| !o.is_empty()).map_or((String::new(), None), |o| held("oc", r, c, o, b.formula));
        let (is, format) = held("nc", r, c, new, b.formula);
        let mut a = String::new();
        let mut looks = String::new();
        if old_format.is_some() || format.is_some() {
            let mut dxf = |tag: &str, f: &Option<String>| {
                let f = f.as_deref().unwrap_or("General");
                format!("<{tag}><numFmt numFmtId=\"{}\" formatCode=\"{}\"/></{tag}>", (b.format_id)(f), xml_escape(f))
            };
            looks = dxf("odxf", &old_format) + &dxf("ndxf", &format);
            let _ = write!(a, " odxf=\"1\" dxf=\"1\"");
        }
        if new.starts_with('\'') {
            a.push_str(" quotePrefix=\"1\"");
        }
        if old.is_some_and(|o| o.starts_with('\'')) {
            a.push_str(" oldQuotePrefix=\"1\"");
        }
        let mark = if rid > 0 { mark } else { "" };
        format!("<rcc rId=\"{rid}\"{mark} sId=\"{sheet}\"{a}>{was}{is}{looks}</rcc>")
    };
    Some(match x.kind.as_str() {
        "cell" => {
            let (old, new) = if back { (&x.new, &x.old) } else { (&x.old, &x.new) };
            pair(b, number, x.r, x.c, Some(old), new)
        }
        "insertRows" | "insertCols" | "deleteRows" | "deleteCols" => {
            let area = if x.rows() { Rect::new(x.r, 0, (x.r + x.n.max(1) - 1).min(MAX_ROWS - 1), MAX_COLS - 1) } else { Rect::new(0, x.c, MAX_ROWS - 1, (x.c + x.n.max(1) - 1).min(MAX_COLS - 1)) };
            let comes = x.kind.starts_with("insert") != back;
            let action = format!("{}{}", if comes { "insert" } else { "delete" }, if x.rows() { "Row" } else { "Col" });
            let cells: String = if comes { String::new() } else { x.cells.iter().map(|(r, c, t)| pair(b, 0, *r, *c, None, t)).collect() };
            // The whole area, also where one line alone would be written short.
            let area = format!("{}:{}", cell_name(area.r1, area.c1), cell_name(area.r2, area.c2));
            format!("<rrc rId=\"{number}\"{mark} sId=\"{sheet}\" ref=\"{area}\" action=\"{action}\">{cells}</rrc>")
        }
        "addSheet" if !back => format!("<ris rId=\"{number}\" sheetId=\"{sheet}\" name=\"[Book.xlsx]{}\" sheetPosition=\"{}\"/>", xml_escape(&x.sheet), sheet - 1),
        "renameSheet" => {
            let (old, new) = if back { (&x.new, &x.old) } else { (&x.old, &x.new) };
            format!("<rsnm rId=\"{number}\"{mark} sheetId=\"{sheet}\" oldName=\"[Book.xlsx]{}\" newName=\"[Book.xlsx]{}\"/>", xml_escape(old), xml_escape(new))
        }
        "moveCells" => {
            let (home, from) = x.old.rsplit_once('!').map_or((Some(sheet), x.old.as_str()), |(s, a)| (b.doc.sheet_index(s.trim_matches('\'')).map(|i| i + 1), a));
            let home = home?;
            let (source, to, si, ssi) = if back { (x.new.as_str(), from, home, sheet) } else { (from, x.new.as_str(), sheet, home) };
            let other = if ssi == si { String::new() } else { format!(" sourceSheetId=\"{ssi}\"") };
            let cells: String = if back { String::new() } else { x.cells.iter().map(|(r, c, t)| pair(b, 0, *r, *c, Some(t), "")).collect() };
            format!("<rm rId=\"{number}\"{mark} sheetId=\"{si}\" source=\"{source}\" destination=\"{to}\"{other}>{cells}</rm>")
        }
        "name" => {
            let (old, new) = if back { (&x.new, &x.old) } else { (&x.old, &x.new) };
            let text = |tag: &str, t: &str| if t.is_empty() { String::new() } else { format!("<{tag}>{}</{tag}>", xml_escape(t.trim_start_matches('='))) };
            let local = if sheet > 0 { format!(" localSheetId=\"{sheet}\"") } else { String::new() };
            format!("<rdn rId=\"{number}\"{mark}{local} name=\"{}\">{}{}</rdn>", xml_escape(&x.name), text("formula", new), text("oldFormula", old))
        }
        // No numbers of their own, and no way back.
        "note" if !back => format!("<rcmt sheetId=\"{sheet}\" cell=\"{}\" guid=\"{{00000000-0000-0000-0000-{number:012X}}}\" action=\"{}\" author=\"{}\"/>", cell_name(x.r, x.c), x.old, xml_escape(&x.author)),
        "format" if !back && x.state.is_empty() => {
            if x.looks.is_empty() {
                let dxf: String = x.new.split(',').map(|k| match k { "number" => "<numFmt numFmtId=\"0\" formatCode=\"General\"/>".to_string(), k => format!("<{k}/>") }).collect();
                return Some(format!("<rfmt sheetId=\"{sheet}\" sqref=\"{}\"><dxf>{dxf}</dxf></rfmt>", xml_escape(&x.old)));
            }
            let (at, was) = now.looks.first().or(x.looks.first())?;
            let s = b.doc.sheets.get(sheet - 1)?;
            // The parts that became others.
            let is = serde_json::to_value(b.styles.get(s.style_of(at[0], at[1]))).ok()?;
            let was = serde_json::to_value(was).ok()?;
            let new: serde_json::Map<String, serde_json::Value> = is.as_object()?.iter().filter(|(k, v)| was.get(k.as_str()) != Some(*v)).map(|(k, v)| (k.clone(), v.clone())).collect();
            let dxf = (b.look)(&serde_json::from_value(new.into()).unwrap_or_default());
            let area: Vec<String> = x.looks.iter().take(1000).map(|(p, _)| Rect::new(p[0], p[1], p[2], p[3]).a1()).collect();
            format!("<rfmt sheetId=\"{sheet}\" sqref=\"{}\">{dxf}</rfmt>", area.join(" "))
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use crate::api::call;
    use crate::util::{b64, unb64, ZipIn, ZipOut};
    use serde_json::json;

    /// A workbook with the parts other programs write for a shared one.
    #[test]
    fn the_history_of_a_shared_workbook() {
        let b = call("sheet.new", &json!({ "lang": "en" })).unwrap();
        call("sheet.apply", &json!({ "id": b["id"], "ops": [{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["new", "", "7"]] }] })).unwrap();
        let data = call("sheet.save", &json!({ "id": b["id"], "format": "xlsx" })).unwrap();
        let mut from = ZipIn::open(&unb64(data.as_str().unwrap()).unwrap()).unwrap();
        let mut to = ZipOut::new();
        for name in from.names() {
            let bytes = from.bytes(&name).unwrap();
            to.add(&name, &bytes, false).unwrap();
        }
        to.add_text("xl/revisions/revisionHeaders.xml", "<headers xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" guid=\"{1}\"><header guid=\"{1}\" dateTime=\"2024-05-06T07:08:09\" maxSheetId=\"2\" userName=\"Lee\" r:id=\"rId1\"><sheetIdMap count=\"1\"><sheetId val=\"1\"/></sheetIdMap></header></headers>").unwrap();
        to.add_text("xl/revisions/_rels/revisionHeaders.xml.rels", "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/revisionLog\" Target=\"revisionLog1.xml\"/></Relationships>").unwrap();
        to.add_text("xl/revisions/revisionLog1.xml", "<revisions xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><rcc rId=\"1\" sId=\"1\"><oc r=\"A1\" t=\"inlineStr\"><is><t>old</t></is></oc><nc r=\"A1\" t=\"inlineStr\"><is><t>new</t></is></nc></rcc><rrc rId=\"2\" sId=\"1\" ref=\"B1:B1048576\" action=\"insertCol\"/><rcc rId=\"3\" sId=\"1\"><oc r=\"C1\"><f>1+2</f><v>3</v></oc><nc r=\"C1\"><v>7</v></nc></rcc></revisions>").unwrap();
        let again = call("sheet.open", &json!({ "name": "x.xlsx", "data": b64(&to.finish().unwrap()) })).unwrap();
        let c = &again["sheets"][0]["bookMisc"]["changes"];
        let brief: Vec<String> = c["list"].as_array().unwrap().iter().map(|x| format!("{} {}:{} {}>{}", x["kind"].as_str().unwrap(), x["r"], x["c"], x["old"].as_str().unwrap(), x["new"].as_str().unwrap())).collect();
        assert_eq!(brief, ["cell 0:0 old>new", "insertCols 0:1 >", "cell 0:2 =1+2>7"]);
        assert_eq!((&c["list"][0]["author"], &c["list"][0]["time"]), (&json!("Lee"), &json!(1_714_979_289_000_f64)));
        let back = call("sheet.apply", &json!({ "id": again["id"], "ops": [{ "op": "changes", "reject": "all" }] })).unwrap();
        assert!(back.to_string().contains("\"i\":\"old\""));
    }

    fn apply(id: &serde_json::Value, now: f64, ops: serde_json::Value) {
        call("sheet.apply", &json!({ "id": id, "ops": ops, "author": if now < 2e12 { "Kim" } else { "Lee" }, "now": now, "tz": 540 })).unwrap();
    }

    fn changes(book: &serde_json::Value) -> Vec<serde_json::Value> {
        let s = call("sheet.snapshot", &json!({ "id": book["id"] })).unwrap();
        s["sheets"][0]["bookMisc"]["changes"]["list"].as_array().cloned().unwrap_or_default()
    }

    fn text(book: &serde_json::Value, r: u64, c: u64) -> String {
        let s = call("sheet.snapshot", &json!({ "id": book["id"] })).unwrap();
        s["sheets"][0]["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).map(|x| x["i"].as_str().unwrap_or("").to_string()).unwrap_or_default()
    }

    /// The file as a program that knows nothing of our extras would keep it.
    fn without_extras(data: &str, marker: &str) -> String {
        let mut from = ZipIn::open(&unb64(data).unwrap()).unwrap();
        let mut to = ZipOut::new();
        for name in from.names() {
            let mut bytes = from.bytes(&name).unwrap();
            if name == "xl/workbook.xml" {
                bytes = String::from_utf8(bytes).unwrap().replace("omni:changes", marker).into_bytes();
            }
            to.add(&name, &bytes, false).unwrap();
        }
        b64(&to.finish().unwrap())
    }

    /// Our own changes as the journal of the format: cells, lines, names of sheets, what was accepted and rejected.
    #[test]
    fn our_changes_are_the_history_of_the_file() {
        let b = call("sheet.new", &json!({ "lang": "en" })).unwrap();
        let id = &b["id"];
        let t = 1_700_000_000_000_f64;
        apply(id, t, json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["a", "1"], ["b", "2"], ["c", "=B1+B2"]] }, { "op": "changes", "on": true }]));
        apply(id, t + 1500.0, json!([{ "op": "set", "sheet": 0, "r": 1, "c": 1, "input": "20%" }]));
        apply(id, t + 2000.0, json!([{ "op": "insertRows", "sheet": 0, "at": 0, "count": 2 }]));
        apply(id, t + 9000.0, json!([{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "'007" }, { "op": "set", "sheet": 0, "r": 4, "c": 1, "input": "=B3*2" }]));
        apply(id, t + 1e12, json!([{ "op": "deleteRows", "sheet": 0, "at": 3, "count": 1 }]));
        apply(id, t + 1e12, json!([{ "op": "renameSheet", "sheet": 0, "name": "Data & more" }, { "op": "addSheet", "name": "Extra", "at": 1 }]));
        apply(id, t + 1e12, json!([{ "op": "set", "sheet": 1, "r": 0, "c": 0, "input": "TRUE" }, { "op": "set", "sheet": 0, "r": 5, "c": 0, "input": "x" }, { "op": "set", "sheet": 0, "r": 6, "c": 0, "input": "2024-02-03" }]));
        let kinds: Vec<_> = changes(&b).iter().map(|x| x["kind"].as_str().unwrap().to_string()).collect();
        assert_eq!(kinds, ["cell", "insertRows", "cell", "cell", "deleteRows", "renameSheet", "addSheet", "cell", "cell", "cell"]);
        let of = |sheet: &str, r: u64| changes(&b).iter().find(|x| x["sheet"] == sheet && x["r"] == r && x["kind"] == "cell").unwrap()["id"].clone();
        apply(id, t, json!([{ "op": "changes", "accept": [of("Extra", 0)], "reject": [of("Data & more", 5)] }]));
        let data = call("sheet.save", &json!({ "id": id, "format": "xlsx" })).unwrap();
        let mut zip = ZipIn::open(&unb64(data.as_str().unwrap()).unwrap()).unwrap();
        assert!(!zip.text("xl/workbook.xml").unwrap().contains("omni:changes"), "the journal says all of it");
        let types = zip.text("[Content_Types].xml").unwrap();
        let rels = zip.text("xl/_rels/workbook.xml.rels").unwrap();
        for k in ["revisionHeaders+xml", "revisionLog+xml", "userNames+xml"] {
            assert!(types.contains(k), "{k}");
        }
        assert!(rels.contains("relationships/revisionHeaders\"") && rels.contains("relationships/usernames\""));
        let headers = zip.text("xl/revisions/revisionHeaders.xml").unwrap();
        assert!(headers.contains("dateTime=\"2023-11-15T07:13:21\" maxSheetId=\"3\" userName=\"Kim\""), "the time of the place: {headers}");
        assert!(headers.contains("<reviewedList count=\"1\">"));
        let first = zip.text("xl/revisions/revisionLog2.xml").unwrap();
        // Where it was at that moment.
        assert!(first.contains("<oc r=\"B2\"><v>2</v></oc><nc r=\"B2\"><v>0.2</v></nc>") && first.contains("formatCode=\"0%\""), "{first}");
        let again = call("sheet.open", &json!({ "name": "x.xlsx", "data": data, "tz": 540, "now": t })).unwrap();
        let (was, is) = (changes(&b), changes(&again));
        for (a, b) in was.iter().zip(&is) {
            for k in ["kind", "sheet", "r", "c", "n", "old", "new", "author", "state", "cells", "gone"] {
                assert_eq!(a[k], b[k], "{k}: {a} {b}");
            }
            assert!((a["time"].as_f64().unwrap() - b["time"].as_f64().unwrap()).abs() < 1000.0);
        }
        assert_eq!(was.len(), is.len());
        // Everything can still be taken back.
        apply(&again["id"], t, json!([{ "op": "changes", "reject": "all" }]));
        let got: Vec<String> = [(0, 0), (1, 0), (2, 0), (0, 1), (1, 1), (2, 1)].iter().map(|(r, c)| text(&again, *r, *c)).collect();
        assert_eq!(got, ["a", "b", "c", "1", "2", "=B1+B2"]);
    }

    /// Looks and deleted sheets need our extras; another program's later history counts for more than those.
    #[test]
    fn the_extras_go_with_their_journal_only() {
        let b = call("sheet.new", &json!({ "lang": "en" })).unwrap();
        let id = &b["id"];
        apply(id, 1e12, json!([{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "a" }, { "op": "addSheet", "name": "Gone", "at": 1 }, { "op": "changes", "on": true }]));
        apply(id, 1e12, json!([{ "op": "style", "sheet": 0, "ranges": ["A1:B2"], "patch": { "bold": true, "fill": "#ff0000" } }]));
        apply(id, 1e12, json!([{ "op": "deleteSheet", "sheet": 1 }, { "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "b" }]));
        let data = call("sheet.save", &json!({ "id": id, "format": "xlsx" })).unwrap();
        let data = data.as_str().unwrap();
        let mut zip = ZipIn::open(&unb64(data).unwrap()).unwrap();
        let log: String = (1..5).filter_map(|i| zip.text(&format!("xl/revisions/revisionLog{i}.xml"))).collect();
        assert!(log.contains("<rfmt sheetId=\"1\" sqref=\"A1:B2\"><dxf><font><b/>") && log.contains("FFFF0000"), "{log}");
        let full = call("sheet.open", &json!({ "name": "x.xlsx", "data": data })).unwrap();
        assert_eq!(changes(&full), changes(&b));
        apply(&full["id"], 1e12, json!([{ "op": "changes", "reject": "all" }]));
        let s = call("sheet.snapshot", &json!({ "id": full["id"] })).unwrap();
        assert_eq!((s["sheets"].as_array().unwrap().len(), text(&full, 0, 0).as_str()), (2, "a"));
        let bare = call("sheet.open", &json!({ "name": "x.xlsx", "data": without_extras(data, "omni:other") })).unwrap();
        let brief: Vec<String> = changes(&bare).iter().map(|x| format!("{} {}", x["kind"].as_str().unwrap(), x["new"].as_str().unwrap())).collect();
        assert_eq!(brief, ["format font,fill", "cell b"]);
        // What says nothing of the look before cannot be taken back, the rest can.
        apply(&bare["id"], 1e12, json!([{ "op": "changes", "reject": "all" }]));
        assert_eq!((text(&bare, 0, 0).as_str(), changes(&bare)[0]["state"].is_null()), ("a", true));
        // The journal was written anew by another program.
        let mut from = ZipIn::open(&unb64(data).unwrap()).unwrap();
        let mut to = ZipOut::new();
        for name in from.names() {
            let t = from.bytes(&name).unwrap();
            let t = if name == "xl/revisions/revisionHeaders.xml" { String::from_utf8(t).unwrap().replace("Kim", "Park").into_bytes() } else { t };
            to.add(&name, &t, false).unwrap();
        }
        let other = call("sheet.open", &json!({ "name": "x.xlsx", "data": b64(&to.finish().unwrap()) })).unwrap();
        assert_eq!((changes(&other).len(), &changes(&other)[0]["author"]), (2, &json!("Park")));
    }

    /// Entries only other programs write: moved cells, names, notes, undone and repeated changes.
    #[test]
    fn entries_of_other_programs() {
        let b = call("sheet.new", &json!({ "lang": "en" })).unwrap();
        apply(&b["id"], 1e12, json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["", "", "moved"], ["kept", "", ""]] }, { "op": "name", "name": "Rate", "ref": "Sheet1!$A$2" }, { "op": "changes", "on": true }]));
        let data = call("sheet.save", &json!({ "id": b["id"], "format": "xlsx" })).unwrap();
        let mut from = ZipIn::open(&unb64(data.as_str().unwrap()).unwrap()).unwrap();
        let mut to = ZipOut::new();
        for name in from.names().into_iter().filter(|n| n != "xl/revisions/revisionLog1.xml") {
            to.add(&name, &from.bytes(&name).unwrap(), false).unwrap();
        }
        to.add_text("xl/revisions/revisionLog1.xml", "<revisions xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">\
            <rm rId=\"1\" sheetId=\"1\" source=\"A1\" destination=\"C1\"><rcc rId=\"0\" sId=\"1\"><oc r=\"C1\" t=\"inlineStr\"><is><t>under</t></is></oc><nc r=\"C1\"/></rcc></rm>\
            <rdn rId=\"2\" name=\"Rate\"><formula>Sheet1!$A$2</formula><oldFormula>Sheet1!$A$1</oldFormula></rdn>\
            <rcmt sheetId=\"1\" cell=\"B2\" guid=\"{0}\" action=\"delete\" author=\"Lee\"/>\
            <rcc rId=\"3\" sId=\"1\"><nc r=\"A2\" t=\"inlineStr\"><is><t>x</t></is></nc></rcc><rcc rId=\"4\" ua=\"1\" sId=\"1\"><oc r=\"A2\" t=\"inlineStr\"><is><t>x</t></is></oc><nc r=\"A2\"/></rcc>\
            <rcc rId=\"5\" ra=\"1\" sId=\"1\"><nc r=\"A2\" t=\"inlineStr\"><is><t>kept</t></is></nc></rcc></revisions>").unwrap();
        let again = call("sheet.open", &json!({ "name": "x.xlsx", "data": b64(&to.finish().unwrap()) })).unwrap();
        let brief: Vec<String> = changes(&again).iter().map(|x| format!("{} {}>{} {}", x["kind"].as_str().unwrap(), x["old"].as_str().unwrap(), x["new"].as_str().unwrap(), x["state"].as_str().unwrap_or("open"))).collect();
        assert_eq!(brief, ["moveCells A1>C1 open", "name =Sheet1!$A$1>=Sheet1!$A$2 open", "note delete> open", "cell >x rejected", "cell >kept open"]);
        // They are written as they came, too.
        let data = call("sheet.save", &json!({ "id": again["id"], "format": "xlsx" })).unwrap();
        assert!(!ZipIn::open(&unb64(data.as_str().unwrap()).unwrap()).unwrap().text("xl/workbook.xml").unwrap().contains("omni:changes"));
        let third = call("sheet.open", &json!({ "name": "x.xlsx", "data": data })).unwrap();
        assert_eq!(changes(&third), changes(&again));
        apply(&third["id"], 1e12, json!([{ "op": "changes", "reject": "all" }]));
        assert_eq!((text(&third, 0, 0), text(&third, 0, 2), text(&third, 1, 0)), ("moved".into(), "under".into(), "".into()));
        let s = call("sheet.snapshot", &json!({ "id": third["id"] })).unwrap();
        assert_eq!(s["names"][0]["ref"], "Sheet1!$A$1");
    }

    /// Any run of changes, decisions and files: what is read is what was written.
    #[test]
    fn many_ways_through_a_file() {
        let mut seed = 7u64;
        let mut dice = move |n: u64| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) % n
        };
        let mut native = 0;
        for _ in 0..60 {
            let b = call("sheet.new", &json!({ "lang": "en" })).unwrap();
            let rows: Vec<Vec<String>> = (0..8).map(|r| (0..6).map(|c| format!("{}", r * 10 + c)).collect()).collect();
            apply(&b["id"], 1e12, json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": rows }, { "op": "changes", "on": true }]));
            for i in 0..14 {
                let (at, n) = (dice(6), 1 + dice(3));
                let op = match dice(9) {
                    0 => json!({ "op": "insertRows", "sheet": 0, "at": at, "count": n }),
                    1 => json!({ "op": "deleteRows", "sheet": 0, "at": at, "count": n }),
                    2 => json!({ "op": "insertCols", "sheet": 0, "at": at, "count": n }),
                    3 => json!({ "op": "deleteCols", "sheet": 0, "at": at, "count": n }),
                    4 => json!({ "op": "changes", "reject": [1 + dice(i + 1)] }),
                    5 => json!({ "op": "changes", "accept": [1 + dice(i + 1)] }),
                    _ => json!({ "op": "set", "sheet": 0, "r": at, "c": dice(6), "input": format!("v{i}") }),
                };
                apply(&b["id"], 1e12 + 1000.0 * i as f64, json!([op]));
            }
            let data = call("sheet.save", &json!({ "id": b["id"], "format": "xlsx" })).unwrap();
            let mut zip = ZipIn::open(&unb64(data.as_str().unwrap()).unwrap()).unwrap();
            native += u32::from(!zip.text("xl/workbook.xml").unwrap().contains("omni:changes"));
            let again = call("sheet.open", &json!({ "name": "x.xlsx", "data": data, "tz": 540, "now": 1 })).unwrap();
            assert_eq!(changes(&again).len(), changes(&b).len());
            for book in [&b, &again] {
                apply(&book["id"], 1e12, json!([{ "op": "changes", "reject": "all" }]));
            }
            for (r, c) in (0..12).flat_map(|r| (0..10).map(move |c| (r, c))) {
                assert_eq!(text(&again, r, c), text(&b, r, c), "{r}:{c}");
            }
            // The journal alone can be read and taken back as well.
            let bare = call("sheet.open", &json!({ "name": "x.xlsx", "data": without_extras(data.as_str().unwrap(), "omni:other") })).unwrap();
            apply(&bare["id"], 1e12, json!([{ "op": "changes", "reject": "all" }]));
        }
        assert!(native >= 40, "{native} of 60 need nothing but the journal");
    }
}
