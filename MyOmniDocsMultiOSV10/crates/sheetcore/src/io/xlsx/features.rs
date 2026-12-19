//! xlsx parts for outlines, protection, scenarios, sparklines, data tables and pivot tables.

use super::*;
use crate::addr::{cell_name, parse_cell, Rect};
use crate::model::{At, BookProtection, DataTable, Doc, Password, Pivot, PivotFilter, PivotValue, Scenario, Sheet, SheetProtection, SparkGroup, Sparkline};
use crate::util::{attr, child, children, parse_xml, xml_escape, Node};
use crate::value::{num_text, Value};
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

fn password_attrs(p: &Password, legacy: &str, prefix: &str) -> String {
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

fn read_password(n: Node, legacy: &str, prefix: &str) -> Password {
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

pub(crate) fn read_sheet_protection(n: Node) -> Option<SheetProtection> {
    if flag(n, "sheet") != Some(true) {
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
        x.push_str("<x14:sparklineGroup displayEmptyCellsAs=\"gap\"");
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
        x.push_str("<x14:sparklines>");
        for it in &g.items {
            let data = it.data.replace('$', "");
            let f = match split_ref(&data) {
                (Some(_), _) => data.clone(),
                (None, r) => format!("{}!{r}", quote_sheet(&sheet.name)),
            };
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

/// The text a pivot item stands for.
pub(crate) fn item_text(v: &Value) -> String {
    match v {
        Value::Empty => String::new(),
        Value::Num(n) => num_text(*n),
        Value::Str(s) => s.clone(),
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
        Value::Err(e) => e.text().into(),
    }
}

fn find_field(fields: &[String], name: &str) -> Option<usize> {
    fields.iter().position(|f| f == name).or_else(|| fields.iter().position(|f| f.eq_ignore_ascii_case(name)))
}

fn func_caption(func: &str) -> &'static str {
    match func {
        "count" => "Count",
        "average" => "Average",
        "min" => "Min",
        "max" => "Max",
        _ => "Sum",
    }
}

fn subtotal_name(func: &str) -> &str {
    match func {
        "sum" | "count" | "average" | "min" | "max" | "product" | "countNums" | "stdDev" | "stdDevp" | "var" | "varp" => func,
        _ => "sum",
    }
}

/// Rows of page fields (and the blank row after them) above the pivot's body.
pub(crate) fn page_rows(page_fields: usize) -> u32 {
    if page_fields > 0 {
        page_fields as u32 + 1
    } else {
        0
    }
}

pub(crate) struct PivotParts {
    pub def: String,
    pub records: String,
    pub table: String,
    pub name: String,
    /// The slicer fields: (field, (item text, shown)).
    pub slicer_items: Vec<(String, Vec<(String, bool)>)>,
}

fn sort_items(items: &mut [Value]) {
    fn rank(v: &Value) -> u8 {
        match v {
            Value::Num(_) => 0,
            Value::Str(_) => 1,
            Value::Bool(_) => 2,
            Value::Err(_) => 3,
            Value::Empty => 4,
        }
    }
    items.sort_by(|a, b| {
        rank(a).cmp(&rank(b)).then_with(|| match (a, b) {
            (Value::Num(x), Value::Num(y)) => x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal),
            _ => item_text(a).to_lowercase().cmp(&item_text(b).to_lowercase()),
        })
    });
}

fn record_xml(v: &Value) -> String {
    match v {
        Value::Empty => "<m/>".into(),
        Value::Num(n) => format!("<n v=\"{}\"/>", num_text(*n)),
        Value::Str(s) => format!("<s v=\"{}\"/>", xml_escape(s)),
        Value::Bool(b) => format!("<b v=\"{}\"/>", u8::from(*b)),
        Value::Err(e) => format!("<e v=\"{}\"/>", e.text()),
    }
}

/// The three parts of one pivot table (None when its source cannot be found).
pub(crate) fn pivot_parts(doc: &Doc, home: &str, p: &Pivot, cache_id: usize, slicer_fields: &[String]) -> Option<PivotParts> {
    let (sname, r) = split_ref(&p.source.replace('$', ""));
    let sname = sname.unwrap_or_else(|| home.to_string());
    let src = doc.sheets.iter().find(|s| s.name == sname)?;
    let rect = Rect::parse(&r)?;
    let (rows, cols) = src.extent();
    let rect = Rect::new(rect.r1, rect.c1, rect.r2.min(rows.max(rect.r1 + 1) - 1).max(rect.r1), rect.c2.min(cols.max(rect.c1 + 1) - 1).max(rect.c1));
    let fields: Vec<String> = (rect.c1..=rect.c2)
        .enumerate()
        .map(|(i, c)| match item_text(src.value(rect.r1, c)) {
            t if t.is_empty() => format!("Column{}", i + 1),
            t => t,
        })
        .collect();
    let records: Vec<Vec<Value>> = (rect.r1 + 1..=rect.r2).map(|r| (rect.c1..=rect.c2).map(|c| src.value(r, c).clone()).collect()).collect();
    let row_ix: Vec<usize> = p.rows.iter().filter_map(|f| find_field(&fields, f)).collect();
    let col_ix: Vec<usize> = p.cols.iter().filter_map(|f| find_field(&fields, f)).collect();
    let page_ix: Vec<usize> = crate::pivot::page_filters(p).into_iter().filter_map(|i| find_field(&fields, &p.filters[i].field)).collect();
    // Fields whose items are listed though they are on no axis: slicers show or filter them.
    let listed: Vec<usize> = slicer_fields.iter().chain(p.filters.iter().map(|f| &f.field)).filter_map(|f| find_field(&fields, f)).collect();
    let data: Vec<(usize, &PivotValue)> = p.values.iter().filter_map(|v| find_field(&fields, &v.field).map(|i| (i, v))).collect();
    let axis = |i: usize| row_ix.contains(&i) || col_ix.contains(&i) || page_ix.contains(&i) || listed.contains(&i);
    // Shared items of the axis fields.
    let items: Vec<Vec<Value>> = (0..fields.len())
        .map(|i| {
            if !axis(i) {
                return Vec::new();
            }
            let mut list: Vec<Value> = Vec::new();
            for rec in &records {
                let v = &rec[i];
                if !list.iter().any(|x| x == v) {
                    list.push(v.clone());
                }
            }
            sort_items(&mut list);
            list
        })
        .collect();
    // Cache definition.
    let mut def = String::from(XML_HEAD_PIVOT);
    let _ = write!(
        def,
        "<pivotCacheDefinition xmlns=\"{NS_MAIN}\" xmlns:r=\"{NS_R}\" r:id=\"rId1\" refreshOnLoad=\"1\" createdVersion=\"6\" refreshedVersion=\"6\" minRefreshableVersion=\"3\" recordCount=\"{}\">\
         <cacheSource type=\"worksheet\"><worksheetSource ref=\"{}\" sheet=\"{}\"/></cacheSource><cacheFields count=\"{}\">",
        records.len(),
        rect.a1(),
        xml_escape(&sname),
        fields.len()
    );
    for (i, name) in fields.iter().enumerate() {
        let vals: Vec<&Value> = records.iter().map(|r| &r[i]).collect();
        let has_num = vals.iter().any(|v| matches!(v, Value::Num(_)));
        let has_str = vals.iter().any(|v| matches!(v, Value::Str(_) | Value::Bool(_) | Value::Err(_)));
        let has_blank = vals.iter().any(|v| matches!(v, Value::Empty));
        let mut a = String::new();
        if has_num {
            if !has_str {
                a.push_str(" containsSemiMixedTypes=\"0\" containsString=\"0\"");
            } else {
                a.push_str(" containsMixedTypes=\"1\"");
            }
            a.push_str(" containsNumber=\"1\"");
            if vals.iter().all(|v| match v {
                Value::Num(n) => n.fract() == 0.0,
                _ => true,
            }) {
                a.push_str(" containsInteger=\"1\"");
            }
            let nums: Vec<f64> = vals.iter().filter_map(|v| if let Value::Num(n) = v { Some(*n) } else { None }).collect();
            let (mn, mx) = nums.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &x| (a.min(x), b.max(x)));
            let _ = write!(a, " minValue=\"{}\" maxValue=\"{}\"", num_text(mn), num_text(mx));
        }
        if has_blank {
            a.push_str(" containsBlank=\"1\"");
        }
        let _ = write!(def, "<cacheField name=\"{}\" numFmtId=\"0\">", xml_escape(name));
        if items[i].is_empty() {
            let _ = write!(def, "<sharedItems{a}/>");
        } else {
            let _ = write!(def, "<sharedItems{a} count=\"{}\">", items[i].len());
            for v in &items[i] {
                def.push_str(&record_xml(v));
            }
            def.push_str("</sharedItems>");
        }
        def.push_str("</cacheField>");
    }
    let _ = write!(def, "</cacheFields><extLst><ext uri=\"{{725AE2AE-9491-48be-B2B4-4EB974FC3084}}\" xmlns:x14=\"{NS_X14}\"><x14:pivotCacheDefinition pivotCacheId=\"{cache_id}\"/></ext></extLst></pivotCacheDefinition>");
    // Records.
    let mut rec = String::from(XML_HEAD_PIVOT);
    let _ = write!(rec, "<pivotCacheRecords xmlns=\"{NS_MAIN}\" xmlns:r=\"{NS_R}\" count=\"{}\">", records.len());
    for r in &records {
        rec.push_str("<r>");
        for (i, v) in r.iter().enumerate() {
            if axis(i) {
                let x = items[i].iter().position(|it| it == v).unwrap_or(0);
                let _ = write!(rec, "<x v=\"{x}\"/>");
            } else {
                rec.push_str(&record_xml(v));
            }
        }
        rec.push_str("</r>");
    }
    rec.push_str("</pivotCacheRecords>");
    // Table definition.
    let range = p.range.unwrap_or(Rect::cell(p.r, p.c));
    let pr = page_rows(page_ix.len());
    let loc = if range.r2 >= range.r1 + pr { Rect::new(range.r1 + pr, range.c1, range.r2, range.c2) } else { Rect::cell(range.r1 + pr, range.c1) };
    let visible = |i: usize| -> Option<&Vec<String>> { p.filters.iter().find(|f| find_field(&fields, &f.field) == Some(i)).and_then(|f| f.items.as_ref()) };
    let name = if p.name.is_empty() { format!("PivotTable{cache_id}") } else { p.name.clone() };
    let mut t = String::from(XML_HEAD_PIVOT);
    let _ = write!(
        t,
        "<pivotTableDefinition xmlns=\"{NS_MAIN}\" name=\"{}\" cacheId=\"{cache_id}\" dataCaption=\"Values\" updatedVersion=\"6\" minRefreshableVersion=\"3\" \
         createdVersion=\"6\" useAutoFormatting=\"1\" itemPrintTitles=\"1\" indent=\"0\" compact=\"0\" compactData=\"0\" multipleFieldFilters=\"0\"{}{}>",
        xml_escape(&name),
        if p.row_totals { "" } else { " rowGrandTotals=\"0\"" },
        if p.col_totals { "" } else { " colGrandTotals=\"0\"" }
    );
    let header_rows = if col_ix.is_empty() && data.len() <= 1 { 1 } else { 2 };
    let _ = write!(
        t,
        "<location ref=\"{}\" firstHeaderRow=\"1\" firstDataRow=\"{header_rows}\" firstDataCol=\"{}\"{}/>",
        loc.a1(),
        row_ix.len().max(1),
        if page_ix.is_empty() { String::new() } else { format!(" rowPageCount=\"{}\" colPageCount=\"1\"", page_ix.len()) }
    );
    let _ = write!(t, "<pivotFields count=\"{}\">", fields.len());
    for (i, its) in items.iter().enumerate() {
        let mut a = String::new();
        if row_ix.contains(&i) {
            a.push_str(" axis=\"axisRow\"");
        } else if col_ix.contains(&i) {
            a.push_str(" axis=\"axisCol\"");
        } else if page_ix.contains(&i) {
            a.push_str(" axis=\"axisPage\"");
        }
        if data.iter().any(|(f, _)| *f == i) {
            a.push_str(" dataField=\"1\"");
        }
        let no_sub = row_ix.contains(&i) && !p.subtotals;
        if no_sub {
            a.push_str(" defaultSubtotal=\"0\"");
        }
        a.push_str(" compact=\"0\" outline=\"0\" showAll=\"0\"");
        if !axis(i) {
            let _ = write!(t, "<pivotField{a}/>");
            continue;
        }
        let shown = visible(i);
        if page_ix.contains(&i) && shown.is_some_and(|s| s.len() > 1) {
            a.push_str(" multipleItemSelectionAllowed=\"1\"");
        }
        let n = its.len() + usize::from(!no_sub);
        let _ = write!(t, "<pivotField{a}><items count=\"{n}\">");
        for (j, v) in its.iter().enumerate() {
            let hidden = shown.is_some_and(|s| !s.contains(&item_text(v)));
            let _ = write!(t, "<item x=\"{j}\"{}/>", if hidden { " h=\"1\"" } else { "" });
        }
        if !no_sub {
            t.push_str("<item t=\"default\"/>");
        }
        t.push_str("</items></pivotField>");
    }
    t.push_str("</pivotFields>");
    if !row_ix.is_empty() {
        let _ = write!(t, "<rowFields count=\"{}\">", row_ix.len());
        for i in &row_ix {
            let _ = write!(t, "<field x=\"{i}\"/>");
        }
        t.push_str("</rowFields>");
    }
    let mut cf: Vec<i64> = col_ix.iter().map(|&i| i as i64).collect();
    if data.len() > 1 {
        cf.push(-2);
    }
    if !cf.is_empty() {
        let _ = write!(t, "<colFields count=\"{}\">", cf.len());
        for i in &cf {
            let _ = write!(t, "<field x=\"{i}\"/>");
        }
        t.push_str("</colFields>");
    }
    if !page_ix.is_empty() {
        let _ = write!(t, "<pageFields count=\"{}\">", page_ix.len());
        for &i in &page_ix {
            let one = visible(i).filter(|s| s.len() == 1).and_then(|s| items[i].iter().position(|v| item_text(v) == s[0]));
            let _ = write!(t, "<pageField fld=\"{i}\"{} hier=\"-1\"/>", one.map(|j| format!(" item=\"{j}\"")).unwrap_or_default());
        }
        t.push_str("</pageFields>");
    }
    if !data.is_empty() {
        let _ = write!(t, "<dataFields count=\"{}\">", data.len());
        for (i, v) in &data {
            let caption = if v.name.is_empty() { format!("{} of {}", func_caption(&v.func), fields[*i]) } else { v.name.clone() };
            let _ = write!(
                t,
                "<dataField name=\"{}\" fld=\"{i}\" subtotal=\"{}\" baseField=\"0\" baseItem=\"0\"/>",
                xml_escape(&caption),
                subtotal_name(&v.func)
            );
        }
        t.push_str("</dataFields>");
    }
    t.push_str("<pivotTableStyleInfo name=\"PivotStyleLight16\" showRowHeaders=\"1\" showColHeaders=\"1\" showRowStripes=\"0\" showColStripes=\"0\" showLastColumn=\"1\"/>");
    t.push_str("</pivotTableDefinition>");
    let slicer_items = slicer_fields
        .iter()
        .filter_map(|f| find_field(&fields, f).map(|i| (f.clone(), i)))
        .map(|(f, i)| (f, items[i].iter().map(item_text).map(|s| (s.clone(), visible(i).is_none_or(|l| l.contains(&s)))).collect()))
        .collect();
    Some(PivotParts { def, records: rec, table: t, name, slicer_items })
}

const XML_HEAD_PIVOT: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";

fn shared_text(n: Node) -> String {
    let v = attr(n, "v").unwrap_or("");
    match n.tag_name().name() {
        "n" => v.parse::<f64>().map(num_text).unwrap_or_else(|_| v.to_string()),
        "b" => if v == "1" || v.eq_ignore_ascii_case("true") { "TRUE" } else { "FALSE" }.into(),
        "m" => String::new(),
        _ => v.to_string(),
    }
}

/// A pivot table read back from its definition and cache definition.
pub(crate) fn read_pivot(table_xml: &str, cache_xml: &str, n: usize) -> Option<Pivot> {
    let tx = parse_xml(table_xml).ok()?;
    let cx = parse_xml(cache_xml).ok()?;
    let t = tx.root_element();
    let c = cx.root_element();
    let ws = child(c, "cacheSource").and_then(|s| child(s, "worksheetSource"))?;
    let src_ref = attr(ws, "ref")?.replace('$', "");
    let source = match attr(ws, "sheet") {
        Some(s) => format!("{}!{src_ref}", quote_sheet(s)),
        None => src_ref,
    };
    let mut fields: Vec<String> = Vec::new();
    let mut shared: Vec<Vec<String>> = Vec::new();
    if let Some(cf) = child(c, "cacheFields") {
        for f in children(cf, "cacheField") {
            fields.push(attr(f, "name").unwrap_or("").to_string());
            shared.push(child(f, "sharedItems").map(|s| s.children().filter(|x| x.is_element()).map(shared_text).collect()).unwrap_or_default());
        }
    }
    let field = |i: i64| -> Option<String> { usize::try_from(i).ok().and_then(|i| fields.get(i).cloned()) };
    let loc = child(t, "location").and_then(|l| attr(l, "ref")).and_then(Rect::parse)?;
    // Pivot fields: hidden items and subtotals.
    let mut hidden: Vec<Option<Vec<String>>> = Vec::new();
    let mut no_sub: Vec<bool> = Vec::new();
    if let Some(pf) = child(t, "pivotFields") {
        for (i, f) in children(pf, "pivotField").enumerate() {
            no_sub.push(flag(f, "defaultSubtotal") == Some(false));
            let mut any_hidden = false;
            let mut vis = Vec::new();
            if let Some(items) = child(f, "items") {
                for it in children(items, "item") {
                    if attr(it, "t").is_some() {
                        continue;
                    }
                    let Some(x) = attr(it, "x").and_then(|v| v.parse::<usize>().ok()) else { continue };
                    let text = shared.get(i).and_then(|s| s.get(x)).cloned().unwrap_or_default();
                    if flag(it, "h") == Some(true) {
                        any_hidden = true;
                    } else {
                        vis.push(text);
                    }
                }
            }
            hidden.push(if any_hidden { Some(vis) } else { None });
        }
    }
    let ids = |tag: &str| -> Vec<i64> { child(t, tag).map(|n| children(n, "field").filter_map(|f| attr(f, "x")?.parse().ok()).collect()).unwrap_or_default() };
    let row_ix: Vec<i64> = ids("rowFields").into_iter().filter(|i| *i >= 0).collect();
    let col_ix: Vec<i64> = ids("colFields").into_iter().filter(|i| *i >= 0).collect();
    let mut filters = Vec::new();
    let mut page_count = 0;
    if let Some(pf) = child(t, "pageFields") {
        for p in children(pf, "pageField") {
            let Some(i) = attr(p, "fld").and_then(|v| v.parse::<usize>().ok()) else { continue };
            page_count += 1;
            let one = attr(p, "item").and_then(|v| v.parse::<usize>().ok()).and_then(|x| shared.get(i).and_then(|s| s.get(x)).cloned());
            let items = match one {
                Some(o) => Some(vec![o]),
                None => hidden.get(i).cloned().flatten(),
            };
            filters.push(PivotFilter { field: fields.get(i).cloned().unwrap_or_default(), items });
        }
    }
    for &i in row_ix.iter().chain(&col_ix) {
        if let Some(Some(vis)) = hidden.get(i as usize) {
            filters.push(PivotFilter { field: field(i).unwrap_or_default(), items: Some(vis.clone()) });
        }
    }
    // Hidden items of a field on no axis: a slicer filters it.
    let mut extra = serde_json::Map::new();
    let mut by_slicer = Vec::new();
    for (i, h) in hidden.iter().enumerate() {
        let Some(name) = field(i as i64) else { continue };
        if let Some(vis) = h.as_ref().filter(|_| !filters.iter().any(|f: &PivotFilter| f.field == name)) {
            by_slicer.push(serde_json::Value::String(name.clone()));
            filters.push(PivotFilter { field: name, items: Some(vis.clone()) });
        }
    }
    if !by_slicer.is_empty() {
        extra.insert("slicerFields".into(), serde_json::Value::Array(by_slicer));
    }
    let values = child(t, "dataFields")
        .map(|d| {
            children(d, "dataField")
                .filter_map(|f| {
                    let i: i64 = attr(f, "fld")?.parse().ok()?;
                    Some(PivotValue { field: field(i)?, func: attr(f, "subtotal").unwrap_or("sum").to_string(), name: attr(f, "name").unwrap_or("").to_string() })
                })
                .collect()
        })
        .unwrap_or_default();
    let pr = page_rows(page_count);
    let range = Rect::new(loc.r1.saturating_sub(pr), loc.c1, loc.r2, loc.c2);
    let subtotals = row_ix.first().is_none_or(|&i| !no_sub.get(i as usize).copied().unwrap_or(false));
    Some(Pivot {
        id: format!("pivot{n}"),
        name: attr(t, "name").unwrap_or("").to_string(),
        source,
        r: range.r1,
        c: range.c1,
        rows: row_ix.iter().filter_map(|&i| field(i)).collect(),
        cols: col_ix.iter().filter_map(|&i| field(i)).collect(),
        values,
        filters,
        row_totals: flag(t, "rowGrandTotals") != Some(false),
        col_totals: flag(t, "colGrandTotals") != Some(false),
        subtotals,
        range: Some(range),
        extra,
    })
}
