//! The change history of a shared workbook (xl/revisions), read as recorded changes. Nothing is written there: a
//! workbook with these parts counts as shared, which tables, pictures and much else may not be in; our own changes
//! travel with the workbook's other extras.

use crate::changes::{carry, Change, Changes};
use crate::formula;
use crate::misc::BookMisc;
use crate::model::Sheet;
use crate::util::{attr, child, children, parse_xml, relationships, Node, ZipIn};
use std::collections::HashMap;
use std::sync::Arc;

/// A cell as it was or became, as typed.
fn input(n: Option<Node>) -> Option<String> {
    let Some(n) = n else { return Some(String::new()) };
    if let Some(f) = child(n, "f").and_then(|f| f.text()) {
        return Some(format!("={}", formula::parse(f).map_or_else(|_| f.to_string(), |e| formula::print(&e))));
    }
    let v = child(n, "v").and_then(|v| v.text()).unwrap_or("");
    match attr(n, "t") {
        // The number of a shared text says nothing here.
        Some("s") => None,
        Some("inlineStr") => Some(child(n, "is").map(|i| i.descendants().filter(|x| x.is_text()).filter_map(|x| x.text()).collect()).unwrap_or_default()),
        Some("b") => Some(if v == "1" { "TRUE" } else { "FALSE" }.into()),
        _ => Some(v.to_string()),
    }
}

pub(super) fn read(zip: &mut ZipIn, wb_root: Node, sheets: &mut [Arc<Sheet>]) {
    const HEADERS: &str = "xl/revisions/revisionHeaders.xml";
    if sheets.first().is_none_or(|s| s.misc.book.as_ref().is_some_and(|b| b.changes.is_some())) {
        return;
    }
    let Some(text) = zip.text(HEADERS) else { return };
    let Ok(xml) = parse_xml(&text) else { return };
    let root = xml.root_element();
    let rels = relationships(zip, "xl/revisions/_rels/revisionHeaders.xml.rels", "xl/revisions/");
    let mut names: HashMap<String, String> = child(wb_root, "sheets").map(|s| children(s, "sheet").filter_map(|n| Some((attr(n, "sheetId")?.to_string(), attr(n, "name")?.to_string()))).collect()).unwrap_or_default();
    let mut book = Changes { on: attr(root, "trackRevisions") != Some("0"), ..Default::default() };
    for head in children(root, "header") {
        let rel = head.attributes().find(|a| a.name() == "id" && a.namespace().is_some()).map(|a| a.value());
        let Some(text) = rel.and_then(|id| rels.get(id)).and_then(|p| zip.text(p)) else { continue };
        let Ok(log) = parse_xml(&text) else { continue };
        let (author, time) = (attr(head, "userName").unwrap_or("").to_string(), crate::io::ods_changes::millis(attr(head, "dateTime").unwrap_or("")));
        for n in log.root_element().children().filter(|n| n.is_element()) {
            let sheet = || ["sId", "sheetId"].iter().find_map(|k| attr(n, k)).and_then(|id| names.get(id)).cloned();
            let Some(sheet) = sheet() else { continue };
            let id = book.next + 1;
            let mut c = Change { id, sheet: sheet.clone(), author: author.clone(), time, state: if attr(n, "ra") == Some("1") { "accepted".into() } else { String::new() }, ..Default::default() };
            match n.tag_name().name() {
                "rcc" => {
                    let Some((r, col)) = child(n, "nc").and_then(|x| attr(x, "r")).and_then(crate::addr::Rect::parse).map(|b| (b.r1, b.c1)) else { continue };
                    let (Some(old), Some(new)) = (input(child(n, "oc")), input(child(n, "nc"))) else { continue };
                    if old == new {
                        continue;
                    }
                    (c.kind, c.r, c.c, c.old, c.new) = ("cell".into(), r, col, old, new);
                }
                "rrc" => {
                    let Some(b) = attr(n, "ref").and_then(crate::addr::Rect::parse) else { continue };
                    let (kind, rows) = match attr(n, "action").unwrap_or("") {
                        "insertRow" => ("insertRows", true),
                        "deleteRow" => ("deleteRows", true),
                        "insertCol" => ("insertCols", false),
                        "deleteCol" => ("deleteCols", false),
                        _ => continue,
                    };
                    let (at, count) = if rows { (b.r1, b.rows()) } else { (b.c1, b.cols()) };
                    (c.kind, c.n) = (kind.into(), count);
                    *(if rows { &mut c.r } else { &mut c.c }) = at;
                    let come = kind.starts_with("insert");
                    if !come {
                        // What the deleted lines held.
                        c.cells = children(n, "rcc")
                            .filter_map(|x| {
                                let was = child(x, "oc")?;
                                let b = attr(was, "r").and_then(crate::addr::Rect::parse)?;
                                Some((b.r1, b.c1, input(Some(was))?))
                            })
                            .collect();
                    }
                    carry(book.list.iter_mut().filter(|x| x.sheet == sheet), rows, at, if come { count as i64 } else { -(count as i64) }, id);
                }
                "ris" => c.kind = "addSheet".into(),
                "rsnm" => {
                    let plain = |k: &str| attr(n, k).map(|t| t.rsplit(']').next().unwrap_or(t).to_string()).unwrap_or_default();
                    (c.kind, c.old, c.new) = ("renameSheet".into(), plain("oldName"), plain("newName"));
                    if let Some(id) = attr(n, "sheetId") {
                        names.entry(id.to_string()).and_modify(|s| *s = sheet.clone());
                    }
                }
                _ => continue,
            }
            book.next = id;
            book.list.push(c);
        }
    }
    if !book.list.is_empty() {
        Arc::make_mut(&mut sheets[0]).misc.book.get_or_insert_with(BookMisc::default).changes = Some(book);
    }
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
}
