//! OpenDocument forms of pivot tables (data pilot tables), scenarios (scenario tables) and the
//! actions a protected sheet still allows. Used by `ods.rs` when it writes and reads.

use super::ods::range_address_to_a1;
use crate::addr::{cell_name, Rect};
use crate::model::{At, Doc, Pivot, PivotFilter, PivotValue, Scenario, Sheet, SheetProtection};
use crate::pivot;
use crate::util::{attr, child, children, xml_escape, Node};
use crate::value::{num_text, Value};
use std::collections::HashSet;
use std::fmt::Write as _;

/// A sheet name as written inside an OpenDocument cell address.
fn of_sheet(name: &str) -> String {
    format!("'{}'", name.replace('\'', "''"))
}

/// A range in OpenDocument address form: `'Sheet1'.A1:'Sheet1'.D20`.
pub(crate) fn of_range(sheet: &str, r: Rect) -> String {
    let s = of_sheet(sheet);
    if r.r1 == r.r2 && r.c1 == r.c2 {
        format!("{s}.{}", cell_name(r.r1, r.c1))
    } else {
        format!("{s}.{}:{s}.{}", cell_name(r.r1, r.c1), cell_name(r.r2, r.c2))
    }
}

/// A sheet name as it appears before "!" in a reference (quoted only when needed).
fn a1_sheet(name: &str) -> String {
    if !name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '.') && !name.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        name.to_string()
    } else {
        format!("'{}'", name.replace('\'', "''"))
    }
}

/// An OpenDocument range address → (sheet, rect).
pub(crate) fn read_range(addr: &str) -> Option<(Option<String>, Rect)> {
    let a1 = range_address_to_a1(addr);
    let (sheet, cells) = match a1.rfind('!') {
        Some(i) => {
            let s = a1[..i].trim();
            let s = if s.len() >= 2 && s.starts_with('\'') && s.ends_with('\'') { s[1..s.len() - 1].replace("''", "'") } else { s.to_string() };
            (Some(s), a1[i + 1..].to_string())
        }
        None => (None, a1.clone()),
    };
    Some((sheet, Rect::parse(&cells.replace('$', ""))?))
}

fn yes_no(b: bool) -> &'static str {
    if b {
        "true"
    } else {
        "false"
    }
}

// ───────────────────────── protection

/// The `table-protection` element: the actions a protected sheet still allows.
/// The selection flags are the standard ones, insert / delete use the common extension
/// attributes, and the rest are kept in our own namespace.
pub(crate) fn protection_xml(p: &SheetProtection) -> String {
    format!(
        "<loext:table-protection loext:select-protected-cells=\"{}\" loext:select-unprotected-cells=\"{}\" loext:insert-columns=\"{}\" loext:insert-rows=\"{}\" loext:delete-columns=\"{}\" loext:delete-rows=\"{}\" omni:format-cells=\"{}\" omni:format-columns=\"{}\" omni:format-rows=\"{}\" omni:insert-hyperlinks=\"{}\" omni:sort=\"{}\" omni:auto-filter=\"{}\" omni:pivot-tables=\"{}\" omni:objects=\"{}\" omni:scenarios=\"{}\"/>",
        yes_no(p.select_locked),
        yes_no(p.select_unlocked),
        yes_no(p.insert_columns),
        yes_no(p.insert_rows),
        yes_no(p.delete_columns),
        yes_no(p.delete_rows),
        yes_no(p.format_cells),
        yes_no(p.format_columns),
        yes_no(p.format_rows),
        yes_no(p.insert_hyperlinks),
        yes_no(p.sort),
        yes_no(p.auto_filter),
        yes_no(p.pivot_tables),
        yes_no(p.objects),
        yes_no(p.scenarios),
    )
}

/// Reads the allowed actions from a `table-protection` child of a table (either prefix).
pub(crate) fn read_protection(table: Node, p: &mut SheetProtection) {
    let Some(n) = child(table, "table-protection") else { return };
    let flag = |name: &str, default: bool| attr(n, name).map_or(default, |v| v == "true" || v == "1");
    p.select_locked = flag("select-protected-cells", p.select_locked);
    p.select_unlocked = flag("select-unprotected-cells", p.select_unlocked);
    p.insert_columns = flag("insert-columns", p.insert_columns);
    p.insert_rows = flag("insert-rows", p.insert_rows);
    p.delete_columns = flag("delete-columns", p.delete_columns);
    p.delete_rows = flag("delete-rows", p.delete_rows);
    p.format_cells = flag("format-cells", p.format_cells);
    p.format_columns = flag("format-columns", p.format_columns);
    p.format_rows = flag("format-rows", p.format_rows);
    p.insert_hyperlinks = flag("insert-hyperlinks", p.insert_hyperlinks);
    p.sort = flag("sort", p.sort);
    p.auto_filter = flag("auto-filter", p.auto_filter);
    p.pivot_tables = flag("pivot-tables", p.pivot_tables);
    p.objects = flag("objects", p.objects);
    p.scenarios = flag("scenarios", p.scenarios);
}

// ───────────────────────── scenarios

/// The hidden table style scenario tables use.
pub(crate) const SCENARIO_STYLE: &str = "taScenario";

pub(crate) fn scenario_style_xml() -> String {
    format!("<style:style style:name=\"{SCENARIO_STYLE}\" style:family=\"table\" style:master-page-name=\"Default\"><style:table-properties table:display=\"false\"/></style:style>")
}

/// One scenario as a scenario table placed right after its sheet: a hidden table with a
/// `table:scenario` element and the scenario's values in the changing cells.
/// `taken` holds the table names in use (scenario tables need their own).
pub(crate) fn scenario_table(sheet: &Sheet, sc: &Scenario, taken: &mut HashSet<String>) -> String {
    let mut name = sc.name.clone();
    let mut n = 2;
    while name.is_empty() || taken.contains(&name.to_lowercase()) {
        name = format!("{}_{}{}", sheet.name, if sc.name.is_empty() { "Scenario" } else { &sc.name }, n);
        n += 1;
    }
    taken.insert(name.to_lowercase());
    let ranges: Vec<String> = sc.cells.iter().map(|a| of_range(&sheet.name, Rect::new(a.r, a.c, a.r, a.c))).collect();
    let mut x = String::new();
    let _ = write!(
        x,
        "<table:table table:name=\"{}\" table:style-name=\"{SCENARIO_STYLE}\"><table:scenario table:scenario-ranges=\"{}\" table:is-active=\"false\" table:display-border=\"true\" table:copy-back=\"true\" table:copy-styles=\"true\" table:copy-formulas=\"true\" table:comment=\"{}\" omni:name=\"{}\"/>",
        xml_escape(&name),
        xml_escape(&ranges.join(" ")),
        xml_escape(&sc.comment),
        xml_escape(&sc.name)
    );
    // The values at their places.
    let mut cells: Vec<(u32, u32, &str)> = sc.cells.iter().zip(&sc.values).map(|(a, v)| (a.r, a.c, v.as_str())).collect();
    cells.sort_by_key(|&(r, c, _)| (r, c));
    cells.dedup_by_key(|&mut (r, c, _)| (r, c));
    let cols = cells.iter().map(|&(_, c, _)| c + 1).max().unwrap_or(1);
    x.push_str(&format!("<table:table-column table:number-columns-repeated=\"{cols}\"/>"));
    let mut row = 0u32;
    let mut i = 0;
    while i < cells.len() {
        let r = cells[i].0;
        if r > row {
            let _ = write!(x, "<table:table-row table:number-rows-repeated=\"{}\"><table:table-cell table:number-columns-repeated=\"{cols}\"/></table:table-row>", r - row);
        }
        x.push_str("<table:table-row>");
        let mut col = 0u32;
        while i < cells.len() && cells[i].0 == r {
            let (_, c, v) = cells[i];
            if c > col {
                let _ = write!(x, "<table:table-cell table:number-columns-repeated=\"{}\"/>", c - col);
            }
            match v.trim().parse::<f64>() {
                Ok(f) if f.is_finite() && !v.trim().is_empty() => {
                    let _ = write!(x, "<table:table-cell office:value-type=\"float\" office:value=\"{}\"><text:p>{}</text:p></table:table-cell>", num_text(f), xml_escape(v));
                }
                _ => {
                    let _ = write!(x, "<table:table-cell office:value-type=\"string\"><text:p>{}</text:p></table:table-cell>", xml_escape(v));
                }
            }
            col = c + 1;
            i += 1;
        }
        if col < cols {
            let _ = write!(x, "<table:table-cell table:number-columns-repeated=\"{}\"/>", cols - col);
        }
        x.push_str("</table:table-row>");
        row = r + 1;
    }
    if cells.is_empty() {
        x.push_str("<table:table-row><table:table-cell/></table:table-row>");
    }
    x.push_str("</table:table>");
    x
}

/// A scenario read from a scenario table (`values` is that table read as a sheet).
pub(crate) fn read_scenario(table: Node, values: &Sheet) -> Option<Scenario> {
    let sc = child(table, "scenario")?;
    let name = attr(sc, "name").filter(|n| !n.is_empty()).or_else(|| attr(table, "name")).unwrap_or("Scenario").to_string();
    let mut cells = Vec::new();
    let mut vals = Vec::new();
    for token in attr(sc, "scenario-ranges").unwrap_or("").split_whitespace() {
        let Some((_, rect)) = read_range(token) else { continue };
        for r in rect.r1..=rect.r2 {
            for c in rect.c1..=rect.c2 {
                cells.push(At { r, c });
                let text = match values.get(r, c) {
                    Some(cell) => match &cell.value {
                        Value::Str(s) => s.clone(),
                        Value::Num(n) => num_text(*n),
                        Value::Empty => String::new(),
                        _ => cell.input.clone(),
                    },
                    None => String::new(),
                };
                vals.push(text);
            }
        }
    }
    Some(Scenario { name, comment: attr(sc, "comment").unwrap_or("").to_string(), cells, values: vals })
}

// ───────────────────────── pivot tables

fn func_of(f: &str) -> &'static str {
    match f {
        "count" => "count",
        "average" => "average",
        "min" => "min",
        "max" => "max",
        "product" => "product",
        _ => "sum",
    }
}

fn func_from(f: &str) -> String {
    match f {
        "count" | "countnums" => "count",
        "average" => "average",
        "min" => "min",
        "max" => "max",
        "product" => "product",
        _ => "sum",
    }
    .into()
}

/// `<table:data-pilot-tables>` for every pivot table of the workbook (empty when there are none).
pub(crate) fn pivots_xml(doc: &Doc) -> String {
    let mut x = String::new();
    for (si, sheet) in doc.sheets.iter().enumerate() {
        for p in &sheet.pivots {
            let Some((src_si, src)) = pivot::resolve(doc, si, &p.source) else { continue };
            let (fields, items) = pivot::fields(doc, si, &p.source).unwrap_or_default();
            let all_items = |f: &str| -> Vec<String> {
                fields.iter().position(|x| x.eq_ignore_ascii_case(f)).and_then(|i| items.get(i).cloned()).unwrap_or_default()
            };
            let target = p.range.unwrap_or(Rect::new(p.r, p.c, p.r, p.c));
            let grand = match (p.row_totals, p.col_totals) {
                (true, true) => "both",
                (true, false) => "row",
                (false, true) => "column",
                (false, false) => "none",
            };
            let _ = write!(
                x,
                "<table:data-pilot-table table:name=\"{}\" table:target-range-address=\"{}\" table:grand-total=\"{grand}\" table:application-data=\"\" omni:id=\"{}\" omni:subtotals=\"{}\"><table:source-cell-range table:cell-range-address=\"{}\"/>",
                xml_escape(&p.name),
                xml_escape(&of_range(&sheet.name, target)),
                xml_escape(&p.id),
                yes_no(p.subtotals),
                xml_escape(&of_range(&doc.sheets[src_si].name, src))
            );
            let filter_of = |f: &str| p.filters.iter().find(|x| x.field.eq_ignore_ascii_case(f));
            let members = |f: &str| -> String {
                let Some(shown) = filter_of(f).and_then(|x| x.items.as_ref()) else { return String::new() };
                let mut list = all_items(f);
                for s in shown {
                    if !list.contains(s) {
                        list.push(s.clone());
                    }
                }
                let mut m = String::from("<table:data-pilot-members>");
                for it in &list {
                    let _ = write!(m, "<table:data-pilot-member table:name=\"{}\" table:display=\"{}\"/>", xml_escape(it), yes_no(shown.contains(it)));
                }
                m.push_str("</table:data-pilot-members>");
                m
            };
            let level = |f: &str, sub: bool| -> String {
                let subs = if sub { "<table:data-pilot-subtotals><table:data-pilot-subtotal table:function=\"auto\"/></table:data-pilot-subtotals>" } else { "" };
                format!("<table:data-pilot-level table:show-empty=\"false\">{subs}{}</table:data-pilot-level>", members(f))
            };
            for (i, f) in p.rows.iter().enumerate() {
                // Only the outer row fields carry subtotals.
                let sub = p.subtotals && i + 1 < p.rows.len();
                let _ = write!(x, "<table:data-pilot-field table:source-field-name=\"{}\" table:orientation=\"row\" table:function=\"auto\">{}</table:data-pilot-field>", xml_escape(f), level(f, sub));
            }
            for f in &p.cols {
                let _ = write!(x, "<table:data-pilot-field table:source-field-name=\"{}\" table:orientation=\"column\" table:function=\"auto\">{}</table:data-pilot-field>", xml_escape(f), level(f, false));
            }
            for f in &p.filters {
                let on_axis = p.rows.iter().chain(&p.cols).any(|a| a.eq_ignore_ascii_case(&f.field));
                if on_axis {
                    continue;
                }
                let selected = match &f.items {
                    Some(v) if v.len() == 1 => format!(" table:selected-page=\"{}\"", xml_escape(&v[0])),
                    _ => String::new(),
                };
                let _ = write!(
                    x,
                    "<table:data-pilot-field table:source-field-name=\"{}\" table:orientation=\"page\" table:function=\"auto\"{selected}>{}</table:data-pilot-field>",
                    xml_escape(&f.field),
                    level(&f.field, false)
                );
            }
            for v in &p.values {
                let caption = if v.name.is_empty() { String::new() } else { format!(" omni:caption=\"{}\"", xml_escape(&v.name)) };
                let _ = write!(
                    x,
                    "<table:data-pilot-field table:source-field-name=\"{}\" table:orientation=\"data\" table:function=\"{}\"{caption}/>",
                    xml_escape(&v.field),
                    func_of(&v.func)
                );
            }
            if p.values.len() > 1 {
                x.push_str("<table:data-pilot-field table:source-field-name=\"\" table:is-data-layout-field=\"true\" table:orientation=\"column\"/>");
            }
            x.push_str("</table:data-pilot-table>");
        }
    }
    if x.is_empty() {
        x
    } else {
        format!("<table:data-pilot-tables>{x}</table:data-pilot-tables>")
    }
}

/// Reads the data pilot tables into the pivots of the sheets they are on.
pub(crate) fn read_pivots(root: Node, sheets: &mut [Sheet]) {
    let Some(list) = root.descendants().find(|n| n.is_element() && n.tag_name().name() == "data-pilot-tables") else { return };
    let mut n = 0;
    for t in children(list, "data-pilot-table") {
        let Some((Some(host), target)) = attr(t, "target-range-address").and_then(read_range) else { continue };
        let Some(si) = sheets.iter().position(|s| s.name == host) else { continue };
        let Some((src_sheet, src)) = child(t, "source-cell-range").and_then(|s| attr(s, "cell-range-address")).and_then(read_range) else { continue };
        let source = match src_sheet {
            Some(s) => format!("{}!{}", a1_sheet(&s), src.a1()),
            None => src.a1(),
        };
        n += 1;
        let mut p = Pivot {
            id: attr(t, "id").filter(|v| !v.is_empty()).map(str::to_string).unwrap_or_else(|| format!("pivot{n}")),
            name: attr(t, "name").unwrap_or("").to_string(),
            source,
            r: target.r1,
            c: target.c1,
            range: Some(target),
            ..Default::default()
        };
        let grand = attr(t, "grand-total").unwrap_or("both");
        p.row_totals = matches!(grand, "both" | "row");
        p.col_totals = matches!(grand, "both" | "column");
        let mut any_sub = false;
        let mut page = Vec::new();
        let mut axis_filters = Vec::new();
        for f in children(t, "data-pilot-field") {
            if attr(f, "is-data-layout-field") == Some("true") {
                continue;
            }
            let name = attr(f, "source-field-name").unwrap_or("").to_string();
            let lvl = child(f, "data-pilot-level");
            if lvl.and_then(|l| child(l, "data-pilot-subtotals")).is_some_and(|s| children(s, "data-pilot-subtotal").next().is_some()) {
                any_sub = true;
            }
            let members: Vec<(String, bool)> = lvl
                .and_then(|l| child(l, "data-pilot-members"))
                .map(|m| children(m, "data-pilot-member").map(|x| (attr(x, "name").unwrap_or("").to_string(), attr(x, "display") != Some("false"))).collect())
                .unwrap_or_default();
            let shown = if members.iter().any(|m| !m.1) { Some(members.iter().filter(|m| m.1).map(|m| m.0.clone()).collect::<Vec<_>>()) } else { None };
            match attr(f, "orientation") {
                Some("row") => {
                    p.rows.push(name.clone());
                    if let Some(items) = shown {
                        axis_filters.push(PivotFilter { field: name, items: Some(items) });
                    }
                }
                Some("column") => {
                    p.cols.push(name.clone());
                    if let Some(items) = shown {
                        axis_filters.push(PivotFilter { field: name, items: Some(items) });
                    }
                }
                Some("page") => {
                    let items = match attr(f, "selected-page") {
                        Some(sel) => Some(vec![sel.to_string()]),
                        None => shown,
                    };
                    page.push(PivotFilter { field: name, items });
                }
                Some("data") => p.values.push(PivotValue {
                    field: name,
                    func: func_from(attr(f, "function").unwrap_or("sum")),
                    name: attr(f, "caption").unwrap_or("").to_string(),
                }),
                _ => {}
            }
        }
        p.filters = page.into_iter().chain(axis_filters).collect();
        p.subtotals = match attr(t, "subtotals") {
            Some(v) => v == "true",
            None => any_sub || p.rows.len() < 2,
        };
        sheets[si].pivots.push(p);
    }
}
