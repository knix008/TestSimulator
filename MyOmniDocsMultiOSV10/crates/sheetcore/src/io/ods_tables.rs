//! OpenDocument database ranges: formatted tables (and the sheet filter range) both ways. The standard
//! attributes carry the range, the header row and the filter buttons; the rest of a table (style, total
//! row, calculated columns, filters) rides along in our own namespace so our files keep everything.

use super::ods_features::{of_range, read_range};
use super::ods_rules::{filter_xml, read_filter};
use crate::model::{Filter, Sheet, Table};
use crate::util::{attr, xml_escape, Node};
use std::fmt::Write as _;

/// The `table:database-ranges` element (empty when there is nothing to write).
pub(crate) fn database_ranges_xml(sheets: &[std::sync::Arc<Sheet>]) -> String {
    let mut x = String::new();
    for (si, s) in sheets.iter().enumerate() {
        if let Some(f) = &s.filter {
            let (filter, own) = filter_xml(&f.columns, f.range.c1);
            let _ = write!(
                x,
                "<table:database-range table:name=\"__Anonymous_Sheet_DB__{si}\" table:target-range-address=\"{}\" table:contains-header=\"true\" table:display-filter-buttons=\"true\"{own}>{filter}</table:database-range>",
                xml_escape(&of_range(&s.name, f.range))
            );
        }
        for t in &s.tables {
            let json = serde_json::to_string(t).unwrap_or_default();
            let _ = write!(
                x,
                "<table:database-range table:name=\"{}\" table:target-range-address=\"{}\" table:contains-header=\"{}\" table:display-filter-buttons=\"{}\" omni:table=\"{}\"/>",
                xml_escape(&t.name),
                xml_escape(&of_range(&s.name, t.range)),
                t.header,
                t.header && t.filter_button,
                xml_escape(&json)
            );
        }
    }
    if x.is_empty() {
        x
    } else {
        format!("<table:database-ranges>{x}</table:database-ranges>")
    }
}

/// Reads the database ranges into tables and sheet filters.
pub(crate) fn read_database_ranges(root: Node, sheets: &mut [Sheet]) {
    let Some(list) = root.descendants().find(|n| n.is_element() && n.tag_name().name() == "database-ranges") else { return };
    for d in list.children().filter(|n| n.is_element() && n.tag_name().name() == "database-range") {
        let Some((Some(host), range)) = attr(d, "target-range-address").and_then(read_range) else { continue };
        let Some(si) = sheets.iter().position(|s| s.name == host) else { continue };
        let name = attr(d, "name").unwrap_or("");
        let header = attr(d, "contains-header") != Some("false");
        let buttons = attr(d, "display-filter-buttons") == Some("true");
        let ours = d.attributes().find(|a| a.name() == "table" && a.namespace().is_some_and(|ns| !ns.contains("opendocument"))).map(|a| a.value());
        if let Some(t) = ours.and_then(|j| serde_json::from_str::<Table>(j).ok()) {
            sheets[si].tables.push(Table { range, ..t });
            continue;
        }
        if name.starts_with("__Anonymous_Sheet_DB__") || name.is_empty() {
            if buttons && sheets[si].filter.is_none() {
                sheets[si].filter = Some(Filter { range, columns: read_filter(d, range.c1) });
            }
            continue;
        }
        if !crate::tables::valid_name(name) || sheets.iter().any(|s| s.tables.iter().any(|t| t.name.eq_ignore_ascii_case(name))) {
            continue;
        }
        let t = Table { name: name.to_string(), range, header, filter_button: buttons, style: "None".into(), banded_rows: false, ..Default::default() };
        if t.range.rows() > t.header as u32 {
            sheets[si].tables.push(t);
        }
    }
}
