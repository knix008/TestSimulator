//! Recorded changes in OpenDocument (table:tracked-changes). Our own extras keep them exactly; these elements are
//! for other programs, and for the files they write.

use crate::changes::{Change, Changes};
use crate::model::{Doc, Sheet};
use crate::util::{attr, child, children, xml_escape, Node};
use std::fmt::Write as _;

const DAY: f64 = 86_400_000.0;

pub(super) fn date(ms: f64) -> String {
    let days = (ms / DAY).floor();
    let (y, m, d) = crate::dates::civil_from_days(days as i64);
    let s = ((ms - days * DAY) / 1000.0) as u32;
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
}

pub(super) fn millis(text: &str) -> f64 {
    let n = |a: usize, b: usize| text.get(a..b).and_then(|t| t.parse::<i64>().ok()).unwrap_or(0);
    let (y, m, d) = (n(0, 4), n(5, 7).clamp(1, 12), n(8, 10).max(1));
    if y == 0 {
        return 0.0;
    }
    crate::dates::days_from_civil(y, m, d) as f64 * DAY + ((n(11, 13) * 60 + n(14, 16)) * 60 + n(17, 19)) as f64 * 1000.0
}

/// A remembered input as the cell of a change.
fn cell(input: &str) -> String {
    if let Some(f) = input.strip_prefix('=') {
        if let Ok(e) = crate::formula::parse(f) {
            return format!("<table:change-track-table-cell table:formula=\"{}\" office:value-type=\"float\" office:value=\"0\"><text:p/></table:change-track-table-cell>", xml_escape(&super::ods_formula::to_openformula(&e)));
        }
    }
    let shown = xml_escape(input.strip_prefix('\'').unwrap_or(input));
    if input.is_empty() {
        return "<table:change-track-table-cell/>".into();
    }
    match input.parse::<f64>() {
        Ok(n) if n.is_finite() => format!("<table:change-track-table-cell office:value-type=\"float\" office:value=\"{n}\"><text:p>{shown}</text:p></table:change-track-table-cell>"),
        _ => format!("<table:change-track-table-cell office:value-type=\"string\"><text:p>{shown}</text:p></table:change-track-table-cell>"),
    }
}

pub(crate) fn changes_xml(doc: &Doc) -> String {
    let Some(all) = crate::changes::of(doc).filter(|c| c.on || !c.list.is_empty()) else { return String::new() };
    let mut x = format!("<table:tracked-changes table:track-changes=\"{}\">", all.on);
    for c in &all.list {
        let Some(si) = doc.sheet_index(&c.sheet) else { continue };
        let state = match c.state.as_str() {
            "accepted" | "rejected" => c.state.as_str(),
            _ => "pending",
        };
        let head = format!("table:id=\"ct{}\" table:acceptance-state=\"{state}\"", c.id);
        let info = format!("<office:change-info><dc:creator>{}</dc:creator><dc:date>{}</dc:date></office:change-info>", xml_escape(&c.author), date(c.time));
        let line = if c.kind.ends_with("Rows") { ("row", c.r) } else { ("column", c.c) };
        let _ = match c.kind.as_str() {
            "cell" => write!(
                x,
                "<table:cell-content-change {head}><table:cell-address table:column=\"{}\" table:row=\"{}\" table:table=\"{si}\"/>{info}<table:previous>{}</table:previous></table:cell-content-change>",
                c.c,
                c.r,
                cell(&c.old)
            ),
            "insertRows" | "insertCols" => write!(x, "<table:insertion {head} table:type=\"{}\" table:position=\"{}\" table:count=\"{}\" table:table=\"{si}\">{info}</table:insertion>", line.0, line.1, c.n),
            "deleteRows" | "deleteCols" => write!(x, "<table:deletion {head} table:type=\"{}\" table:position=\"{}\" table:multi-deletion-spanned=\"{}\" table:table=\"{si}\">{info}</table:deletion>", line.0, line.1, c.n),
            "addSheet" => write!(x, "<table:insertion {head} table:type=\"table\" table:position=\"{si}\">{info}</table:insertion>"),
            _ => Ok(()),
        };
    }
    x + "</table:tracked-changes>"
}

fn input_of(n: Option<Node>) -> String {
    let Some(n) = n else { return String::new() };
    if let Some(f) = attr(n, "formula") {
        return format!("={}", super::ods_formula::from_openformula(f).trim_start_matches('='));
    }
    match attr(n, "value-type") {
        Some("float" | "percentage" | "currency") => attr(n, "value").unwrap_or("").to_string(),
        Some("date") => attr(n, "date-value").unwrap_or("").to_string(),
        _ => children(n, "p").map(|p| p.descendants().filter(|t| t.is_text()).filter_map(|t| t.text()).collect::<String>()).collect::<Vec<_>>().join("\n"),
    }
}

/// Puts the changes of a file by another program on the workbook (ours came with the extras).
pub(crate) fn read_changes(root: Node, sheets: &mut [Sheet]) {
    let Some(t) = root.descendants().find(|n| n.tag_name().name() == "tracked-changes") else { return };
    if sheets.first().is_none_or(|s| s.misc.book.as_ref().is_some_and(|b| b.changes.is_some())) {
        return;
    }
    let mut all = Changes { on: attr(t, "track-changes") == Some("true"), ..Default::default() };
    for n in t.children().filter(|n| n.is_element()) {
        let int = |n: Node, k: &str| attr(n, k).and_then(|v| v.parse::<u32>().ok());
        let mut c = Change { n: 1, ..Default::default() };
        let mut si = int(n, "table").unwrap_or(0);
        match n.tag_name().name() {
            "cell-content-change" => {
                let Some(a) = child(n, "cell-address") else { continue };
                (c.kind, c.n, c.r, c.c) = ("cell".into(), 0, int(a, "row").unwrap_or(0), int(a, "column").unwrap_or(0));
                si = int(a, "table").unwrap_or(0);
                c.old = input_of(child(n, "previous").and_then(|p| child(p, "change-track-table-cell")));
            }
            name @ ("insertion" | "deletion") => {
                let come = name == "insertion";
                let at = int(n, "position").unwrap_or(0);
                match attr(n, "type") {
                    Some("row") => (c.kind, c.r) = (if come { "insertRows" } else { "deleteRows" }.into(), at),
                    Some("column") => (c.kind, c.c) = (if come { "insertCols" } else { "deleteCols" }.into(), at),
                    Some("table") if come => (c.kind, si, c.n) = ("addSheet".into(), at, 0),
                    _ => continue,
                }
                c.n = int(n, if come { "count" } else { "multi-deletion-spanned" }).unwrap_or(c.n);
            }
            _ => continue,
        }
        let Some(sheet) = sheets.get(si as usize) else { continue };
        c.sheet = sheet.name.clone();
        c.state = attr(n, "acceptance-state").filter(|s| *s != "pending").unwrap_or("").into();
        if let Some(i) = child(n, "change-info") {
            c.author = child(i, "creator").and_then(|x| x.text()).unwrap_or("").into();
            c.time = millis(child(i, "date").and_then(|x| x.text()).unwrap_or(""));
        }
        all.next += 1;
        c.id = all.next;
        all.list.push(c);
    }
    // What a cell became: what the next change of it found, or what is there now.
    for i in 0..all.list.len() {
        if all.list[i].kind != "cell" {
            continue;
        }
        let key = |c: &Change| (c.sheet.clone(), c.r, c.c);
        let me = key(&all.list[i]);
        let next = all.list[i + 1..].iter().find(|c| c.kind == "cell" && key(c) == me).map(|c| c.old.clone());
        let now = || sheets.iter().find(|s| s.name == me.0).and_then(|s| s.get(me.1, me.2)).map(|c| c.input.clone()).unwrap_or_default();
        all.list[i].new = next.unwrap_or_else(now);
    }
    if all != Changes::default() {
        sheets[0].misc.book.get_or_insert_with(Default::default).changes = Some(all);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn changes_as_other_programs_write_them() {
        let mut wb = crate::Workbook::new("en");
        crate::ops::apply(&mut wb, &[json!({ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["7", "x"]] })]).unwrap();
        let mk = |id: u32, kind: &str, c: u32, old: &str, new: &str| Change { id, kind: kind.into(), sheet: "Sheet1".into(), c, old: old.into(), new: new.into(), author: "Lee".into(), time: 1_700_000_000_000.0, ..Default::default() };
        let list = vec![mk(1, "cell", 0, "", "=1+2"), mk(2, "cell", 0, "=1+2", "7"), mk(3, "cell", 1, "y", "x"), Change { n: 2, r: 4, ..mk(4, "insertRows", 0, "", "") }];
        crate::misc::book_mut(&mut wb.doc).changes = Some(Changes { on: true, next: 4, list: list.clone(), ..Default::default() });
        let xml = format!("<r xmlns:table=\"t\" xmlns:office=\"o\" xmlns:text=\"x\" xmlns:dc=\"d\">{}</r>", changes_xml(&wb.doc));
        let doc = roxmltree::Document::parse(&xml).unwrap();
        let mut sheets: Vec<Sheet> = wb.doc.sheets.iter().map(|s| (**s).clone()).collect();
        sheets[0].misc.book = None;
        read_changes(doc.root_element(), &mut sheets);
        assert_eq!(sheets[0].misc.book.as_ref().unwrap().changes.as_ref().unwrap().list, list);
    }
}
