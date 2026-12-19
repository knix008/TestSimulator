//! Conditional formats written the older way of OpenDocument: `style:map` elements in the style of a cell, which
//! name a condition and the style that then applies. They are read when a table has none of the newer form.

use super::ods_features::read_range;
use super::ods_rules::rule_of;
use crate::addr::{Rect, MAX_COLS, MAX_ROWS};
use crate::formula;
use crate::model::{Rule, Sheet, Style};
use crate::util::{attr, children, Node};
use std::collections::{BTreeMap, HashMap};

struct Map {
    condition: String,
    style: Option<Style>,
    /// The cell relative references start from.
    base: Option<(u32, u32)>,
}

/// The same condition in the words of the newer form.
fn newer(t: &str) -> Option<String> {
    let t = t.trim();
    if let Some(r) = t.strip_prefix("cell-content-is-") {
        return Some(r.to_string());
    }
    if let Some(r) = t.strip_prefix("cell-content()") {
        return Some(r.trim().to_string());
    }
    t.strip_prefix("is-true-formula").map(|r| format!("formula-is{}", r.trim_start()))
}

fn maps(docs: &[&roxmltree::Document], styles: &HashMap<String, Style>) -> HashMap<String, Vec<Map>> {
    let mut out = HashMap::new();
    for n in docs.iter().flat_map(|d| d.descendants()).filter(|n| n.tag_name().name() == "style" && attr(*n, "family") == Some("table-cell")) {
        let list: Vec<Map> = children(n, "map")
            .filter_map(|m| {
                let style = attr(m, "apply-style-name").and_then(|s| styles.get(s)).map(|s| Style { style_name: None, ..s.clone() });
                let base = attr(m, "base-cell-address").and_then(read_range).map(|x| (x.1.r1, x.1.c1));
                Some(Map { condition: newer(attr(m, "condition")?)?, style, base })
            })
            .collect();
        if let Some(name) = attr(n, "name").filter(|_| !list.is_empty()) {
            out.insert(name.to_string(), list);
        }
    }
    out
}

/// Columns and rows of a table, out of their groups.
fn lines<'a, 'i>(n: Node<'a, 'i>, cols: &mut Vec<Node<'a, 'i>>, rows: &mut Vec<Node<'a, 'i>>) {
    for c in n.children().filter(|c| c.is_element()) {
        match c.tag_name().name() {
            "table-column" => cols.push(c),
            "table-row" => rows.push(c),
            "table-column-group" | "table-row-group" | "table-columns" | "table-header-columns" | "table-rows" | "table-header-rows" => lines(c, cols, rows),
            _ => {}
        }
    }
}

fn join(list: &mut Vec<Rect>, r: Rect) {
    // The same columns in the next rows, or the same rows in the next columns, make one area.
    if let Some(a) = list.iter_mut().find(|a| ((a.c1, a.c2) == (r.c1, r.c2) && a.r2 + 1 == r.r1) || ((a.r1, a.r2) == (r.r1, r.r2) && a.c2 + 1 == r.c1)) {
        (a.r2, a.c2) = (r.r2, r.c2);
    } else {
        list.push(r);
    }
}

pub(crate) fn read_style_maps(t: Node, docs: &[&roxmltree::Document], sheet: &mut Sheet, styles: &HashMap<String, Style>) {
    if !sheet.conditional.is_empty() {
        return;
    }
    let maps = maps(docs, styles);
    if maps.is_empty() {
        return;
    }
    let (mut cols, mut rows) = (Vec::new(), Vec::new());
    lines(t, &mut cols, &mut rows);
    let times = |n: Node, k: &str| attr(n, k).and_then(|v| v.parse::<u32>().ok()).unwrap_or(1).max(1);
    let mut usual: Vec<(u32, u32, &str)> = Vec::new();
    let mut at = 0u32;
    for c in cols {
        let end = at.saturating_add(times(c, "number-columns-repeated"));
        if let Some(s) = attr(c, "default-cell-style-name").filter(|s| maps.contains_key(*s)) {
            usual.push((at, end.min(MAX_COLS), s));
        }
        at = end;
    }
    let mut areas: BTreeMap<String, Vec<Rect>> = BTreeMap::new();
    let mut row = 0u32;
    for r in rows {
        let last = row.saturating_add(times(r, "number-rows-repeated")).min(MAX_ROWS);
        if row >= MAX_ROWS {
            break;
        }
        let mut col = 0u32;
        let mut runs: Vec<Rect> = Vec::new();
        let mut names: Vec<&str> = Vec::new();
        for c in r.children().filter(|c| matches!(c.tag_name().name(), "table-cell" | "covered-table-cell")) {
            let end = col.saturating_add(times(c, "number-columns-repeated")).min(MAX_COLS);
            if col >= MAX_COLS {
                break;
            }
            let own = attr(c, "style-name").or_else(|| attr(r, "default-cell-style-name"));
            let parts: Vec<(u32, u32, &str)> = match own {
                Some(s) => vec![(col, end, s)],
                None => usual.iter().map(|u| (u.0.max(col), u.1.min(end), u.2)).filter(|u| u.0 < u.1).collect(),
            };
            for (a, b, s) in parts {
                if !maps.contains_key(s) {
                    continue;
                }
                let piece = Rect::new(row, a, last - 1, b - 1);
                match runs.last_mut().filter(|x| names.last() == Some(&s) && x.c2 + 1 == a) {
                    Some(x) => x.c2 = piece.c2,
                    None => {
                        runs.push(piece);
                        names.push(s);
                    }
                }
            }
            col = end;
        }
        for (r, s) in runs.into_iter().zip(names) {
            join(areas.entry(s.to_string()).or_default(), r);
        }
        row = last;
    }
    for (name, areas) in areas {
        for m in &maps[&name] {
            let mut r = Rule { range: areas[0], also: areas[1..].to_vec(), style: m.style.clone(), ..Default::default() };
            if !rule_of(&mut r, &m.condition) {
                continue;
            }
            if let Some((br, bc)) = m.base.filter(|b| *b != (r.range.r1, r.range.c1)) {
                for v in r.values.iter_mut().filter(|v| v.starts_with('=')) {
                    let Ok(mut e) = formula::parse(&v[1..]) else { continue };
                    if formula::adjust::offset_relative(&mut e, r.range.r1 as i64 - br as i64, r.range.c1 as i64 - bc as i64) {
                        *v = format!("={}", formula::print(&e));
                    }
                }
            }
            sheet.conditional.push(r);
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::addr::Rect;

    #[test]
    fn rules_in_the_style_of_a_cell() {
        // A flat file as other programs write it: the rules stand in the cell's own style.
        let xml = r##"<?xml version="1.0"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet" office:version="1.2">
<office:styles><style:style style:name="Hot" style:family="table-cell"><style:table-cell-properties fo:background-color="#ff0000"/></style:style><style:style style:name="Cold" style:family="table-cell"><style:table-cell-properties fo:background-color="#0000ff"/></style:style></office:styles>
<office:automatic-styles><style:style style:name="ce1" style:family="table-cell"><style:map style:condition="cell-content()&gt;5" style:apply-style-name="Hot" style:base-cell-address="S.A1"/><style:map style:condition="cell-content-is-between(1,2)" style:apply-style-name="Cold" style:base-cell-address="S.A1"/></style:style>
<style:style style:name="ce2" style:family="table-cell"><style:map style:condition="is-true-formula([.A1]=7)" style:apply-style-name="Cold" style:base-cell-address="S.B1"/></style:style></office:automatic-styles>
<office:body><office:spreadsheet><table:table table:name="S"><table:table-column table:number-columns-repeated="2"/>
<table:table-row><table:table-cell table:style-name="ce1" office:value-type="float" office:value="7"/><table:table-cell/></table:table-row>
<table:table-row><table:table-cell table:style-name="ce1" office:value-type="float" office:value="1"/><table:table-cell table:style-name="ce2" office:value-type="float" office:value="3"/></table:table-row>
</table:table></office:spreadsheet></office:body></office:document>"##;
        let wb = crate::api::load("a.fods", xml.as_bytes(), "en").unwrap();
        let c = &wb.doc.sheets[0].conditional;
        let seen: Vec<_> = c.iter().map(|r| (r.kind.as_str(), r.op.as_deref(), r.values.clone(), r.range, r.style.as_ref().and_then(|s| s.fill.clone()))).collect();
        assert_eq!(seen[0], ("cellIs", Some("greater"), vec!["5".to_string()], Rect::new(0, 0, 1, 0), Some("#ff0000".into())));
        assert_eq!(seen[1], ("cellIs", Some("between"), vec!["1".to_string(), "2".into()], Rect::new(0, 0, 1, 0), Some("#0000ff".into())));
        // B1 looks at A1, so B2 looks at A2.
        assert_eq!(seen[2], ("expression", None, vec!["=A2=7".to_string()], Rect::new(1, 1, 1, 1), Some("#0000ff".into())));
    }
}
