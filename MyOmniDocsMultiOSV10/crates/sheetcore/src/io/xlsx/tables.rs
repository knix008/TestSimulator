//! xlsx table parts (`xl/tables/tableN.xml`): writing and reading formatted tables.

use super::*;
use crate::addr::Rect;
use crate::formula;
use crate::model::{Style, Table, TableColumn};
use crate::util::{attr, child, children, parse_xml, xml_escape, Node};
use std::fmt::Write as _;

pub(crate) const CT_TABLE: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml";

/// A calculated column's formula as the file stores it (structured references with the table name).
fn file_text(f: &str, table: &str) -> String {
    match formula::parse(f.trim_start_matches('=')) {
        Ok(mut e) => {
            e.walk_mut(&mut |x| {
                if let formula::Expr::Table(t) = x {
                    if t.table.is_none() {
                        t.resolved = Some(table.to_string());
                    }
                }
            });
            super::write::file_formula(&e)
        }
        Err(_) => f.trim_start_matches('=').to_string(),
    }
}

/// The table part. `id` is unique in the workbook.
pub(crate) fn table_xml(t: &Table, id: usize, now: f64, dxf: &mut dyn FnMut(&Style) -> usize) -> String {
    let mut x = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n");
    let _ = write!(x, "<table xmlns=\"{NS_MAIN}\" id=\"{id}\" name=\"{n}\" displayName=\"{n}\" ref=\"{}\"", t.range.a1(), n = xml_escape(&t.name));
    if !t.header {
        x.push_str(" headerRowCount=\"0\"");
    }
    if t.totals {
        x.push_str(" totalsRowCount=\"1\"");
    } else {
        x.push_str(" totalsRowShown=\"0\"");
    }
    x.push('>');
    if t.header && t.filter_button {
        let fr = Rect::new(t.range.r1, t.range.c1, t.range.r2 - t.totals as u32, t.range.c2);
        let _ = write!(x, "<autoFilter ref=\"{}\"", fr.a1());
        if t.filter.is_empty() {
            x.push_str("/>");
        } else {
            x.push('>');
            x.push_str(&super::filters::write(&t.filter, t.range.c1, t.range.c2, now, dxf));
            x.push_str("</autoFilter>");
        }
    }
    let _ = write!(x, "<tableColumns count=\"{}\">", t.columns.len());
    for (i, c) in t.columns.iter().enumerate() {
        let _ = write!(x, "<tableColumn id=\"{}\" name=\"{}\"", i + 1, xml_escape(&c.name));
        if let Some(f) = &c.total {
            let _ = write!(x, " totalsRowFunction=\"{}\"", xml_escape(f));
        } else if let Some(l) = &c.total_label {
            let _ = write!(x, " totalsRowLabel=\"{}\"", xml_escape(l));
        }
        if c.formula.is_none() {
            x.push_str("/>");
            continue;
        }
        x.push('>');
        if let Some(f) = &c.formula {
            let _ = write!(x, "<calculatedColumnFormula>{}</calculatedColumnFormula>", xml_escape(&file_text(f, &t.name)));
        }
        x.push_str("</tableColumn>");
    }
    x.push_str("</tableColumns>");
    let b = |v: bool| if v { "1" } else { "0" };
    if t.style.is_empty() || t.style == "None" {
        let _ = write!(
            x,
            "<tableStyleInfo showFirstColumn=\"{}\" showLastColumn=\"{}\" showRowStripes=\"{}\" showColumnStripes=\"{}\"/>",
            b(t.first_col),
            b(t.last_col),
            b(t.banded_rows),
            b(t.banded_cols)
        );
    } else {
        let _ = write!(
            x,
            "<tableStyleInfo name=\"{}\" showFirstColumn=\"{}\" showLastColumn=\"{}\" showRowStripes=\"{}\" showColumnStripes=\"{}\"/>",
            xml_escape(&t.style),
            b(t.first_col),
            b(t.last_col),
            b(t.banded_rows),
            b(t.banded_cols)
        );
    }
    x.push_str("</table>");
    x
}

/// Reads a table part.
pub(crate) fn read_table(text: &str, dxfs: &[Style]) -> Option<Table> {
    let doc = parse_xml(text).ok()?;
    let root = doc.root_element();
    if root.tag_name().name() != "table" {
        return None;
    }
    let range = Rect::parse(attr(root, "ref")?)?;
    let name = attr(root, "displayName").or(attr(root, "name"))?.to_string();
    let header = attr(root, "headerRowCount") != Some("0");
    let totals = attr(root, "totalsRowCount").and_then(|v| v.parse::<u32>().ok()).unwrap_or(0) > 0;
    let mut t = Table { name, range, header, totals, ..Default::default() };
    if let Some(cols) = child(root, "tableColumns") {
        for c in children(cols, "tableColumn") {
            let mut col = TableColumn { name: attr(c, "name").unwrap_or("").to_string(), ..Default::default() };
            col.total = attr(c, "totalsRowFunction").filter(|f| *f != "none").map(str::to_string);
            col.total_label = attr(c, "totalsRowLabel").map(str::to_string);
            col.formula = child(c, "calculatedColumnFormula").and_then(|n| n.text()).map(|f| format!("={}", f.replace("_xlfn.", "")));
            t.columns.push(col);
        }
    }
    let on = |n: Node, k: &str, d: bool| attr(n, k).map(|v| v == "1" || v == "true").unwrap_or(d);
    match child(root, "tableStyleInfo") {
        Some(s) => {
            t.style = attr(s, "name").unwrap_or("None").to_string();
            t.first_col = on(s, "showFirstColumn", false);
            t.last_col = on(s, "showLastColumn", false);
            t.banded_rows = on(s, "showRowStripes", true);
            t.banded_cols = on(s, "showColumnStripes", false);
        }
        None => t.style = "None".into(),
    }
    match child(root, "autoFilter") {
        Some(af) => t.filter = super::filters::read(af, range.c1, dxfs),
        None => t.filter_button = false,
    }
    Some(t)
}
