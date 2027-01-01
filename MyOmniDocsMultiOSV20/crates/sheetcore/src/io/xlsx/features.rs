//! xlsx parts for outlines, protection, scenarios, sparklines, data tables and pivot tables.

use crate::addr::{cell_name, parse_cell, Rect};
use crate::model::{At, BookProtection, DataTable, Password, Scenario, Sheet, SheetProtection, SparkGroup, Sparkline};
use crate::util::{attr, child, children, xml_escape, Node};
use std::fmt::Write as _;

pub(crate) const SPARK_EXT_URI: &str = "{05C60535-1F16-4fd2-B633-F4F36F0B64E0}";
// Namespace URIs fixed by the format.
pub(crate) const NS_X14: &str = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
pub(crate) const NS_XM: &str = "http://schemas.microsoft.com/office/excel/2006/main";
pub(crate) const CT_PIVOT_TABLE: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml";
pub(crate) const CT_PIVOT_DEF: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml";
pub(crate) const CT_PIVOT_RECORDS: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheRecords+xml";

fn flag(n: Node, name: &str) -> Option<bool> {
    attr(n, name).map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
}

/// A sheet name as it appears before "!" in a reference.
pub(crate) fn quote_sheet(name: &str) -> String {
    if !name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '.') && !name.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        name.to_string()
    } else {
        format!("'{}'", name.replace('\'', "''"))
    }
}

/// "Sheet!A1:B2" / "'My sheet'!A1" → (sheet, "A1:B2").
pub(crate) fn split_ref(text: &str) -> (Option<String>, String) {
    match text.rfind('!') {
        Some(i) => {
            let s = text[..i].trim();
            let s = if s.len() >= 2 && s.starts_with('\'') && s.ends_with('\'') { s[1..s.len() - 1].replace("''", "'") } else { s.to_string() };
            (Some(s), text[i + 1..].to_string())
        }
        None => (None, text.to_string()),
    }
}

// ───────────────────────── protection

/// "HashValue" → "hashValue" (sheets) or "workbookHashValue" (books).
fn pkey(prefix: &str, s: &str) -> String {
    if prefix.is_empty() {
        format!("{}{}", s[..1].to_lowercase(), &s[1..])
    } else {
        format!("{prefix}{s}")
    }
}

pub(super) fn password_attrs(p: &Password, legacy: &str, prefix: &str) -> String {
    let mut x = String::new();
    if let Some(h) = &p.hash {
        let _ = write!(x, " {legacy}=\"{}\"", xml_escape(h));
    }
    if let (Some(alg), Some(v)) = (&p.algorithm, &p.hash_value) {
        let _ = write!(x, " {}=\"{}\" {}=\"{}\"", pkey(prefix, "AlgorithmName"), xml_escape(alg), pkey(prefix, "HashValue"), xml_escape(v));
        if let Some(s) = &p.salt_value {
            let _ = write!(x, " {}=\"{}\"", pkey(prefix, "SaltValue"), xml_escape(s));
        }
        if let Some(n) = p.spin_count {
            let _ = write!(x, " {}=\"{n}\"", pkey(prefix, "SpinCount"));
        }
    }
    x
}

pub(super) fn read_password(n: Node, legacy: &str, prefix: &str) -> Password {
    let get = |k: &str| attr(n, k).map(String::from);
    let key = |s: &str| pkey(prefix, s);
    Password {
        hash: get(legacy).filter(|h| !h.is_empty()),
        algorithm: get(&key("AlgorithmName")),
        hash_value: get(&key("HashValue")),
        salt_value: get(&key("SaltValue")),
        spin_count: attr(n, &key("SpinCount")).and_then(|v| v.parse().ok()),
    }
}

/// `<sheetProtection>`: the file lists what is *prohibited*.
pub(crate) fn sheet_protection_xml(p: &SheetProtection) -> String {
    let mut x = String::from("<sheetProtection");
    x.push_str(&password_attrs(&p.password, "password", ""));
    x.push_str(" sheet=\"1\"");
    if !p.objects {
        x.push_str(" objects=\"1\"");
    }
    if !p.scenarios {
        x.push_str(" scenarios=\"1\"");
    }
    // Attributes whose default is "prohibited": written as 0 when allowed.
    for (name, allowed) in [
        ("formatCells", p.format_cells),
        ("formatColumns", p.format_columns),
        ("formatRows", p.format_rows),
        ("insertColumns", p.insert_columns),
        ("insertRows", p.insert_rows),
        ("insertHyperlinks", p.insert_hyperlinks),
        ("deleteColumns", p.delete_columns),
        ("deleteRows", p.delete_rows),
        ("sort", p.sort),
        ("autoFilter", p.auto_filter),
        ("pivotTables", p.pivot_tables),
    ] {
        if allowed {
            let _ = write!(x, " {name}=\"0\"");
        }
    }
    if !p.select_locked {
        x.push_str(" selectLockedCells=\"1\"");
    }
    if !p.select_unlocked {
        x.push_str(" selectUnlockedCells=\"1\"");
    }
    x.push_str("/>");
    x
}

/// The protection of a chart sheet: its contents and its objects.
pub(crate) fn chart_sheet_protection_xml(p: &SheetProtection) -> String {
    format!("<sheetProtection{} content=\"1\"{}/>", password_attrs(&p.password, "password", ""), if p.objects { "" } else { " objects=\"1\"" })
}

pub(crate) fn read_sheet_protection(n: Node) -> Option<SheetProtection> {
    if flag(n, "sheet") != Some(true) && flag(n, "content") != Some(true) {
        return None;
    }
    let prohibited = |k: &str| flag(n, k).unwrap_or(true);
    Some(SheetProtection {
        password: read_password(n, "password", ""),
        select_locked: flag(n, "selectLockedCells") != Some(true),
        select_unlocked: flag(n, "selectUnlockedCells") != Some(true),
        format_cells: !prohibited("formatCells"),
        format_columns: !prohibited("formatColumns"),
        format_rows: !prohibited("formatRows"),
        insert_columns: !prohibited("insertColumns"),
        insert_rows: !prohibited("insertRows"),
        insert_hyperlinks: !prohibited("insertHyperlinks"),
        delete_columns: !prohibited("deleteColumns"),
        delete_rows: !prohibited("deleteRows"),
        sort: !prohibited("sort"),
        auto_filter: !prohibited("autoFilter"),
        pivot_tables: !prohibited("pivotTables"),
        objects: flag(n, "objects") != Some(true),
        scenarios: flag(n, "scenarios") != Some(true),
    })
}

pub(crate) fn book_protection_xml(p: &BookProtection) -> String {
    let mut x = String::from("<workbookProtection");
    x.push_str(&password_attrs(&p.password, "workbookPassword", "workbook"));
    if p.structure {
        x.push_str(" lockStructure=\"1\"");
    }
    if p.windows {
        x.push_str(" lockWindows=\"1\"");
    }
    x.push_str("/>");
    x
}

pub(crate) fn read_book_protection(n: Node) -> Option<BookProtection> {
    let structure = flag(n, "lockStructure") == Some(true);
    let windows = flag(n, "lockWindows") == Some(true);
    if !structure && !windows {
        return None;
    }
    Some(BookProtection { password: read_password(n, "workbookPassword", "workbook"), structure, windows })
}

// ───────────────────────── scenarios

pub(crate) fn scenarios_xml(list: &[Scenario]) -> String {
    if list.is_empty() {
        return String::new();
    }
    let mut x = String::from("<scenarios>");
    for s in list {
        let n = s.cells.len().min(s.values.len());
        let _ = write!(x, "<scenario name=\"{}\" count=\"{n}\"", xml_escape(&s.name));
        if !s.comment.is_empty() {
            let _ = write!(x, " comment=\"{}\"", xml_escape(&s.comment));
        }
        x.push('>');
        for i in 0..n {
            let _ = write!(x, "<inputCells r=\"{}\" val=\"{}\"/>", cell_name(s.cells[i].r, s.cells[i].c), xml_escape(&s.values[i]));
        }
        x.push_str("</scenario>");
    }
    x.push_str("</scenarios>");
    x
}

pub(crate) fn read_scenarios(n: Node) -> Vec<Scenario> {
    children(n, "scenario")
        .map(|s| {
            let mut sc = Scenario {
                name: attr(s, "name").unwrap_or("").to_string(),
                comment: attr(s, "comment").unwrap_or("").to_string(),
                cells: Vec::new(),
                values: Vec::new(),
            };
            for ic in children(s, "inputCells") {
                if let Some((r, c)) = attr(ic, "r").and_then(parse_cell) {
                    sc.cells.push(At { r, c });
                    sc.values.push(attr(ic, "val").unwrap_or("").to_string());
                }
            }
            sc
        })
        .collect()
}

// ───────────────────────── sparklines

fn spark_color(tag: &str, c: &str) -> String {
    let hex = c.trim_start_matches('#');
    let hex = if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) { hex.to_uppercase() } else { "000000".into() };
    format!("<x14:{tag} rgb=\"FF{hex}\"/>")
}

/// The worksheet `<ext>` with the sparkline groups (empty when there are none).
pub(crate) fn sparklines_ext(sheet: &Sheet) -> String {
    let groups: Vec<&SparkGroup> = sheet.sparklines.iter().filter(|g| !g.items.is_empty()).collect();
    if groups.is_empty() {
        return String::new();
    }
    let mut x = format!("<ext uri=\"{SPARK_EXT_URI}\" xmlns:x14=\"{NS_X14}\"><x14:sparklineGroups xmlns:xm=\"{NS_XM}\">");
    for g in groups {
        let word = |k: &str| g.extra.get(k).and_then(|v| v.as_str()).filter(|v| !v.is_empty());
        let number = |k: &str| g.extra.get(k).and_then(|v| v.as_f64());
        let set = |k: &str| g.extra.get(k).and_then(|v| v.as_bool()).unwrap_or(false);
        x.push_str("<x14:sparklineGroup");
        for (name, key) in [("manualMax", "max"), ("manualMin", "min")] {
            if let Some(v) = number(key).filter(|_| word(&format!("{key}Type")) == Some("custom")) {
                let _ = write!(x, " {name}=\"{v}\"");
            }
        }
        if let Some(w) = number("weight") {
            let _ = write!(x, " lineWeight=\"{w}\"");
        }
        if word("dateAxis").is_some() {
            x.push_str(" dateAxis=\"1\"");
        }
        let _ = write!(x, " displayEmptyCellsAs=\"{}\"", word("empty").unwrap_or("gap"));
        for (name, key) in [("displayXAxis", "axis"), ("displayHidden", "hiddenData"), ("rightToLeft", "rtl")] {
            if set(key) {
                let _ = write!(x, " {name}=\"1\"");
            }
        }
        for side in ["min", "max"] {
            if let Some(how) = word(&format!("{side}Type")).filter(|h| matches!(*h, "group" | "custom")) {
                let _ = write!(x, " {side}AxisType=\"{how}\"");
            }
        }
        match g.kind.as_str() {
            "column" => x.push_str(" type=\"column\""),
            "winLoss" | "stacked" => x.push_str(" type=\"stacked\""),
            _ => {}
        }
        for (name, on) in [("markers", g.markers), ("high", g.high), ("low", g.low), ("first", g.first), ("last", g.last), ("negative", g.negative)] {
            if on {
                let _ = write!(x, " {name}=\"1\"");
            }
        }
        x.push('>');
        let extra = |k: &str, d: &str| g.extra.get(k).and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| d.to_string());
        x.push_str(&spark_color("colorSeries", &g.color));
        x.push_str(&spark_color("colorNegative", &g.negative_color));
        x.push_str(&spark_color("colorAxis", &extra("axisColor", "#000000")));
        x.push_str(&spark_color("colorMarkers", &g.marker_color));
        x.push_str(&spark_color("colorFirst", &extra("firstColor", &g.marker_color)));
        x.push_str(&spark_color("colorLast", &extra("lastColor", &g.marker_color)));
        x.push_str(&spark_color("colorHigh", &extra("highColor", &g.marker_color)));
        x.push_str(&spark_color("colorLow", &extra("lowColor", &g.marker_color)));
        let full = |data: &str| {
            let data = data.replace('$', "");
            match split_ref(&data) {
                (Some(_), _) => data.clone(),
                (None, r) => format!("{}!{r}", quote_sheet(&sheet.name)),
            }
        };
        if let Some(d) = word("dateAxis") {
            let _ = write!(x, "<xm:f>{}</xm:f>", xml_escape(&full(d)));
        }
        x.push_str("<x14:sparklines>");
        for it in &g.items {
            let f = full(&it.data);
            let _ = write!(x, "<x14:sparkline><xm:f>{}</xm:f><xm:sqref>{}</xm:sqref></x14:sparkline>", xml_escape(&f), cell_name(it.r, it.c));
        }
        x.push_str("</x14:sparklines></x14:sparklineGroup>");
    }
    x.push_str("</x14:sparklineGroups></ext>");
    x
}

fn read_color(g: Node, tag: &str) -> Option<String> {
    let rgb = attr(child(g, tag)?, "rgb")?;
    let hex = rgb.trim_start_matches('#');
    let hex = if hex.len() == 8 { &hex[2..] } else { hex };
    Some(format!("#{}", hex.to_lowercase()))
}

pub(crate) fn read_sparklines(ws: Node) -> Vec<SparkGroup> {
    let mut out = Vec::new();
    let Some(ext_lst) = child(ws, "extLst") else { return out };
    for ext in children(ext_lst, "ext") {
        for groups in children(ext, "sparklineGroups") {
            for g in children(groups, "sparklineGroup") {
                let mut sg: SparkGroup = serde_json::from_value(serde_json::json!({})).unwrap_or_default();
                sg.kind = match attr(g, "type") {
                    Some("column") => "column".into(),
                    Some("stacked") => "winLoss".into(),
                    _ => "line".into(),
                };
                let on = |k: &str| flag(g, k) == Some(true);
                sg.markers = on("markers");
                sg.high = on("high");
                sg.low = on("low");
                sg.first = on("first");
                sg.last = on("last");
                sg.negative = on("negative");
                if let Some(c) = read_color(g, "colorSeries") {
                    sg.color = c;
                }
                if let Some(c) = read_color(g, "colorNegative") {
                    sg.negative_color = c;
                }
                if let Some(c) = read_color(g, "colorMarkers") {
                    sg.marker_color = c;
                }
                for (tag, key) in [("colorAxis", "axisColor"), ("colorFirst", "firstColor"), ("colorLast", "lastColor"), ("colorHigh", "highColor"), ("colorLow", "lowColor")] {
                    if let Some(c) = read_color(g, tag) {
                        let default = if key == "axisColor" { "#000000".to_string() } else { sg.marker_color.clone() };
                        if c != default {
                            sg.extra.insert(key.into(), serde_json::Value::String(c));
                        }
                    }
                }
                for (name, key) in [("displayXAxis", "axis"), ("displayHidden", "hiddenData"), ("rightToLeft", "rtl")] {
                    if on(name) {
                        sg.extra.insert(key.into(), true.into());
                    }
                }
                if let Some(e) = attr(g, "displayEmptyCellsAs").filter(|e| *e != "gap").or(attr(g, "displayEmptyCellsAs").is_none().then_some("zero")) {
                    sg.extra.insert("empty".into(), e.into());
                }
                let number = |k: &str| attr(g, k).and_then(|v| v.parse::<f64>().ok());
                if let Some(w) = number("lineWeight").filter(|w| *w != 0.75) {
                    sg.extra.insert("weight".into(), w.into());
                }
                for (side, name, limit) in [("min", "minAxisType", "manualMin"), ("max", "maxAxisType", "manualMax")] {
                    if let Some(how) = attr(g, name).filter(|h| matches!(*h, "group" | "custom")) {
                        sg.extra.insert(format!("{side}Type"), how.into());
                        if let Some(v) = number(limit) {
                            sg.extra.insert(side.into(), v.into());
                        }
                    }
                }
                if let Some(d) = child(g, "f").and_then(|n| n.text()).filter(|_| on("dateAxis")) {
                    sg.extra.insert("dateAxis".into(), d.replace('$', "").into());
                }
                if let Some(list) = child(g, "sparklines") {
                    for s in children(list, "sparkline") {
                        let f = child(s, "f").and_then(|n| n.text()).unwrap_or("").replace('$', "");
                        let Some(sq) = child(s, "sqref").and_then(|n| n.text()) else { continue };
                        let Some((r, c)) = parse_cell(sq.trim()) else { continue };
                        sg.items.push(Sparkline { r, c, data: f });
                    }
                }
                if !sg.items.is_empty() {
                    out.push(sg);
                }
            }
        }
    }
    out
}

// ───────────────────────── data tables

/// The `<f t="dataTable">` of a table and the cell that carries it.
pub(crate) fn data_table_f(t: &DataTable) -> Option<((u32, u32), String)> {
    let res = t.results()?;
    let a = |x: &At| cell_name(x.r, x.c);
    let attrs = match (&t.row_input, &t.col_input) {
        (Some(ri), Some(ci)) => format!(" dt2D=\"1\" dtr=\"1\" r1=\"{}\" r2=\"{}\"", a(ri), a(ci)),
        (Some(ri), None) => format!(" dtr=\"1\" r1=\"{}\"", a(ri)),
        (None, Some(ci)) => format!(" dtr=\"0\" r1=\"{}\"", a(ci)),
        (None, None) => return None,
    };
    Some(((res.r1, res.c1), format!("<f t=\"dataTable\" ref=\"{}\"{attrs}/>", res.a1())))
}

pub(crate) fn read_data_table(f: Node) -> Option<DataTable> {
    let res = attr(f, "ref").and_then(Rect::parse)?;
    if res.r1 == 0 || res.c1 == 0 {
        return None;
    }
    let cell = |k: &str| attr(f, k).and_then(parse_cell).map(|(r, c)| At { r, c });
    let range = Rect::new(res.r1 - 1, res.c1 - 1, res.r2, res.c2);
    let (row_input, col_input) = if flag(f, "dt2D") == Some(true) {
        (cell("r1"), cell("r2"))
    } else if flag(f, "dtr") == Some(true) {
        (cell("r1"), None)
    } else {
        (None, cell("r1"))
    };
    Some(DataTable { range, row_input, col_input })
}

// ───────────────────────── pivot tables

/// Rows of page fields (and the blank row after them) above the pivot's body.
pub(crate) fn page_rows(page_fields: usize) -> u32 {
    if page_fields > 0 {
        page_fields as u32 + 1
    } else {
        0
    }
}
