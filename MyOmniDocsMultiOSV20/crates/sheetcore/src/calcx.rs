//! Workbook extras of the what-if and look group: merging scenarios from other sheets and workbooks,
//! the scenario pivot report, custom table and pivot styles (with the default styles) and phonetic
//! guides of cells (what PHONETIC returns). Ops: `scenarioMerge`, `scenarioPivot`, `customStyle`,
//! `phonetic`, `phoneticSettings`; methods: `sheet.customStyles`, `sheet.peekScenarios`.

use crate::addr::{cell_name, Rect};
use crate::model::{BorderSide, Borders, Doc, Scenario, Sheet, Style, Table};
use crate::ops::Effects;
use crate::value::Value;
use crate::workbook::Workbook;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};
use std::collections::BTreeMap;
use std::sync::Arc;

type Res<T> = Result<T, String>;

pub fn handles(kind: &str) -> bool {
    matches!(kind, "scenarioMerge" | "scenarioPivot" | "customStyle" | "phonetic" | "phoneticSettings")
}

pub const BOOK_METHODS: &[&str] = &["sheet.customStyles"];
pub const FREE_METHODS: &[&str] = &["sheet.peekScenarios"];

// ───────────────────────── custom table and pivot styles

/// How one part of a styled table looks.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StyleElement {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub bold: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub italic: bool,
    /// The colour of thin lines around (and, for the whole table, between) the cells of the part.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border: Option<String>,
}

impl StyleElement {
    fn is_empty(&self) -> bool {
        *self == StyleElement::default()
    }
}

/// A table or pivot style the user made: its parts by the file format's names.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomStyle {
    pub name: String,
    /// A pivot table style (else a table style).
    pub pivot: bool,
    pub elements: BTreeMap<String, StyleElement>,
}

/// The workbook's custom styles and its default styles for new tables and pivot tables.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StyleBook {
    pub styles: Vec<CustomStyle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_table: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_pivot: Option<String>,
}

/// The parts of a table style, painted in this order (later ones win).
pub const TABLE_ELEMENTS: &[&str] = &["wholeTable", "firstColumnStripe", "secondColumnStripe", "firstRowStripe", "secondRowStripe", "lastColumn", "firstColumn", "headerRow", "totalRow"];
/// The parts of a pivot table style.
pub const PIVOT_ELEMENTS: &[&str] = &["wholeTable", "firstRowStripe", "firstColumnStripe", "firstColumn", "headerRow", "firstSubtotalRow", "totalRow"];

pub fn style_book(doc: &Doc) -> Option<&StyleBook> {
    crate::misc::book(doc).and_then(|b| b.table_styles.as_ref())
}

/// A custom style by name (case-insensitive), of the given kind.
pub fn custom<'a>(doc: &'a Doc, name: &str, pivot: bool) -> Option<&'a CustomStyle> {
    style_book(doc)?.styles.iter().find(|s| s.pivot == pivot && s.name.eq_ignore_ascii_case(name))
}

/// The style new tables get.
pub fn default_table_style(doc: &Doc) -> String {
    style_book(doc).and_then(|b| b.default_table.clone()).unwrap_or_else(|| "TableStyleMedium2".into())
}

/// The style new pivot tables get (None: the program's own plain look).
pub fn default_pivot_style(doc: &Doc) -> Option<String> {
    style_book(doc).and_then(|b| b.default_pivot.clone())
}

fn el<'a>(s: &'a CustomStyle, k: &str) -> Option<&'a StyleElement> {
    s.elements.get(k).filter(|e| !e.is_empty())
}

/// The simple look of a custom table style (lines, the gallery's swatch) and its parts for the page.
pub fn table_look(s: &CustomStyle) -> crate::tables::Look {
    let f = |k: &str| el(s, k).and_then(|e| e.fill.clone());
    let b = |k: &str| el(s, k).and_then(|e| e.border.clone());
    crate::tables::Look {
        header_fill: f("headerRow"),
        header_color: el(s, "headerRow").and_then(|e| e.color.clone()),
        band: f("firstRowStripe"),
        band2: f("secondRowStripe"),
        col_band: f("firstColumnStripe"),
        body_color: el(s, "wholeTable").and_then(|e| e.color.clone()),
        total_fill: f("totalRow"),
        border: b("wholeTable"),
        header_border: b("headerRow"),
        total_border: b("totalRow"),
        emphasis_fill: f("firstColumn"),
    }
}

/// The parts of the table that cover cell (r, c), in painting order.
fn parts_at(t: &Table, r: u32, c: u32) -> Vec<&'static str> {
    let mut out = vec!["wholeTable"];
    if t.header_row() == Some(r) {
        out.push("headerRow");
        return out;
    }
    if t.totals_row() == Some(r) {
        out.push("totalRow");
        return out;
    }
    let Some(d) = t.data() else { return out };
    let (ri, ci) = (r - d.r1, c - t.range.c1);
    if t.banded_cols {
        out.push(if ci % 2 == 0 { "firstColumnStripe" } else { "secondColumnStripe" });
    }
    if t.banded_rows {
        out.push(if ri % 2 == 0 { "firstRowStripe" } else { "secondRowStripe" });
    }
    if t.last_col && c == t.range.c2 {
        out.push("lastColumn");
    }
    if t.first_col && c == t.range.c1 {
        out.push("firstColumn");
    }
    out
}

/// What a custom table style gives cell (r, c): fill, text colour, bold, italic.
pub fn custom_cell_look(t: &Table, s: &CustomStyle, r: u32, c: u32) -> (Option<String>, Option<String>, bool, bool) {
    let (mut fill, mut color, mut bold, mut italic) = (None, None, false, false);
    for k in parts_at(t, r, c) {
        if let Some(e) = el(s, k) {
            fill = e.fill.clone().or(fill);
            color = e.color.clone().or(color);
            bold |= e.bold;
            italic |= e.italic;
        }
    }
    (fill, color, bold, italic)
}

/// The JSON of a custom style for the page (with the look it paints and its gallery swatch).
fn style_json(s: &CustomStyle) -> Json {
    let mut v = serde_json::to_value(s).unwrap_or(Json::Null);
    if s.pivot {
        let f = |k: &str| el(s, k).and_then(|e| e.fill.clone());
        v["swatch"] = json!({ "name": s.name, "header": f("headerRow"), "headerText": el(s, "headerRow").and_then(|e| e.color.clone()), "body": f("wholeTable").or(f("firstRowStripe")), "sub": f("firstSubtotalRow"), "grand": f("totalRow"), "line": el(s, "wholeTable").and_then(|e| e.border.clone()).or(el(s, "headerRow").and_then(|e| e.border.clone())) });
    } else {
        let mut l = crate::tables::look_json(&table_look(s));
        l["elements"] = serde_json::to_value(&s.elements).unwrap_or(Json::Null);
        v["look"] = l;
    }
    v
}

/// A sheet's tables for the page: custom styles carry their parts so the page paints them.
pub fn tables_json(book: &[Arc<Sheet>], sheet: &Sheet) -> Json {
    let mut v = crate::tables::tables_json(sheet);
    let Some(sb) = book.first().and_then(|s| s.misc.book.as_ref()).and_then(|b| b.table_styles.as_ref()) else { return v };
    if let Json::Array(list) = &mut v {
        for (j, t) in list.iter_mut().zip(&sheet.tables) {
            if let Some(s) = sb.styles.iter().find(|s| !s.pivot && s.name.eq_ignore_ascii_case(&t.style)) {
                j["look"] = style_json(s)["look"].clone();
            }
        }
    }
    v
}

/// The pivot look of a custom style: (header fill, header text, body fill, body text, subtotal fill, grand fill,
/// grand text, stripe, line), and the boldness of the first column.
pub struct PivotColors {
    pub header_fill: Option<String>,
    pub header_color: Option<String>,
    pub body_fill: Option<String>,
    pub body_color: Option<String>,
    pub sub_fill: Option<String>,
    pub grand_fill: Option<String>,
    pub grand_color: Option<String>,
    pub stripe: Option<String>,
    pub line: Option<String>,
}

pub fn pivot_colors(s: &CustomStyle) -> PivotColors {
    let f = |k: &str| el(s, k).and_then(|e| e.fill.clone());
    let c = |k: &str| el(s, k).and_then(|e| e.color.clone());
    PivotColors {
        header_fill: f("headerRow"),
        header_color: c("headerRow"),
        body_fill: f("wholeTable"),
        body_color: c("wholeTable"),
        sub_fill: f("firstSubtotalRow"),
        grand_fill: f("totalRow"),
        grand_color: c("totalRow"),
        stripe: f("firstRowStripe").or(f("firstColumnStripe")),
        line: el(s, "wholeTable").and_then(|e| e.border.clone()).or(el(s, "headerRow").and_then(|e| e.border.clone())),
    }
}

fn clean_color(v: &Option<String>) -> Res<Option<String>> {
    match v.as_deref().map(str::trim) {
        None | Some("") => Ok(None),
        Some(t) if t.len() == 7 && t.starts_with('#') && t[1..].chars().all(|c| c.is_ascii_hexdigit()) => Ok(Some(t.to_lowercase())),
        Some(t) => Err(format!("invalid: {t} is not a colour (#rrggbb)")),
    }
}

/// `customStyle` { do: save | delete | default, style: {…}, name, old, pivot }.
fn custom_style_op(wb: &mut Workbook, op: &Json, fx: &mut Effects) -> Res<()> {
    let what = op.get("do").and_then(Json::as_str).unwrap_or("save");
    let mut pivot = op.get("pivot").and_then(Json::as_bool).unwrap_or(false);
    let mut sb = style_book(&wb.doc).cloned().unwrap_or_default();
    let mut renamed: Option<(String, String)> = None;
    let touched: String;
    match what {
        "save" => {
            let mut s: CustomStyle = serde_json::from_value(op.get("style").cloned().unwrap_or(Json::Null)).map_err(|e| format!("bad style: {e}"))?;
            s.name = s.name.trim().to_string();
            pivot = s.pivot;
            if s.name.is_empty() {
                return Err("invalid: a style needs a name".into());
            }
            let allowed = if s.pivot { PIVOT_ELEMENTS } else { TABLE_ELEMENTS };
            s.elements.retain(|k, e| allowed.contains(&k.as_str()) && !e.is_empty());
            for e in s.elements.values_mut() {
                e.fill = clean_color(&e.fill)?;
                e.color = clean_color(&e.color)?;
                e.border = clean_color(&e.border)?;
            }
            let builtin = ["TableStyle", "PivotStyle", "None"].iter().any(|p| s.name.starts_with(p)) && crate::tables::style_names().iter().any(|n| n.eq_ignore_ascii_case(&s.name));
            if builtin || s.name.eq_ignore_ascii_case("None") {
                return Err("invalid: a built-in style has this name".into());
            }
            let old = op.get("old").and_then(Json::as_str).map(str::to_string);
            let at = old.as_ref().and_then(|o| sb.styles.iter().position(|x| x.pivot == s.pivot && x.name.eq_ignore_ascii_case(o)));
            if sb.styles.iter().enumerate().any(|(i, x)| Some(i) != at && x.pivot == s.pivot && x.name.eq_ignore_ascii_case(&s.name)) {
                return Err("invalid: a style with this name already exists".into());
            }
            if let (Some(o), Some(_)) = (&old, at) {
                if !o.eq_ignore_ascii_case(&s.name) {
                    renamed = Some((o.clone(), s.name.clone()));
                }
            }
            touched = s.name.clone();
            match at {
                Some(i) => sb.styles[i] = s,
                None => sb.styles.push(s),
            }
        }
        "delete" => {
            let name = op.get("name").and_then(Json::as_str).ok_or("missing name")?;
            let before = sb.styles.len();
            sb.styles.retain(|x| !(x.pivot == pivot && x.name.eq_ignore_ascii_case(name)));
            if sb.styles.len() == before {
                return Err("invalid: there is no such style".into());
            }
            let slot = if pivot { &mut sb.default_pivot } else { &mut sb.default_table };
            if slot.as_ref().is_some_and(|d| d.eq_ignore_ascii_case(name)) {
                *slot = None;
            }
            // Tables with the style go back to the default one; pivot tables to the plain look.
            renamed = Some((name.to_string(), if pivot { String::new() } else { "TableStyleMedium2".into() }));
            touched = name.to_string();
        }
        "default" => {
            let name = op.get("name").and_then(Json::as_str).filter(|n| !n.is_empty()).map(str::to_string);
            if pivot {
                sb.default_pivot = name;
            } else {
                sb.default_table = name;
            }
            touched = String::new();
        }
        other => return Err(format!("bad customStyle do {other}")),
    }
    let empty = sb == StyleBook::default();
    crate::misc::book_mut(&mut wb.doc).table_styles = (!empty).then_some(sb);
    if let Some((from, to)) = renamed {
        for si in 0..wb.doc.sheets.len() {
            let s = wb.doc.sheet_mut(si);
            if !pivot {
                for t in s.tables.iter_mut().filter(|t| t.style.eq_ignore_ascii_case(&from)) {
                    t.style = to.clone();
                }
            } else {
                for p in s.pivots.iter_mut() {
                    if p.style.as_ref().is_some_and(|x| x.name.eq_ignore_ascii_case(&from)) {
                        if to.is_empty() {
                            p.style = None;
                        } else if let Some(x) = &mut p.style {
                            x.name = to.clone();
                        }
                    }
                }
            }
        }
    }
    // Pivot tables keep their look in their cells: those with the style are drawn again.
    if pivot {
        for si in 0..wb.doc.sheets.len() {
            for i in 0..wb.doc.sheets[si].pivots.len() {
                let name = wb.doc.sheets[si].pivots[i].style.as_ref().map(|s| s.name.clone());
                let hit = match &name {
                    Some(n) => touched.is_empty() || n.eq_ignore_ascii_case(&touched) || custom(&wb.doc, n, true).is_some(),
                    None => true,
                };
                if hit {
                    fx.changed.extend(crate::pivot::draw(wb, si, i)?);
                }
            }
        }
    }
    fx.full = true;
    Ok(())
}

/// The dxf look of a part.
fn element_style(e: &StyleElement, whole: bool) -> Style {
    let side = |c: &Option<String>| c.as_ref().map(|c| BorderSide { style: "thin".into(), color: Some(c.clone()) });
    let border = e.border.as_ref().map(|_| Borders { top: side(&e.border), bottom: side(&e.border), left: side(&e.border), right: side(&e.border), ..Default::default() });
    let _ = whole;
    Style { fill: e.fill.clone(), color: e.color.clone(), bold: e.bold.then_some(true), italic: e.italic.then_some(true), border, ..Default::default() }
}

/// The `<tableStyles>` element of styles.xml; `dxf` gives a look its number.
pub fn xlsx_table_styles(doc: &Doc, dxf: &mut dyn FnMut(&Style) -> usize) -> String {
    let esc = |t: &str| t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;");
    let sb = style_book(doc).cloned().unwrap_or_default();
    let def_t = sb.default_table.clone().unwrap_or_else(|| "TableStyleMedium2".into());
    let def_p = sb.default_pivot.clone().unwrap_or_else(|| "PivotStyleLight16".into());
    if sb.styles.is_empty() {
        return format!("<tableStyles count=\"0\" defaultTableStyle=\"{}\" defaultPivotStyle=\"{}\"/>", esc(&def_t), esc(&def_p));
    }
    let mut x = format!("<tableStyles count=\"{}\" defaultTableStyle=\"{}\" defaultPivotStyle=\"{}\">", sb.styles.len(), esc(&def_t), esc(&def_p));
    for s in &sb.styles {
        let parts: Vec<String> = s
            .elements
            .iter()
            .filter(|(_, e)| !e.is_empty())
            .map(|(k, e)| {
                let id = dxf(&element_style(e, k == "wholeTable"));
                format!("<tableStyleElement type=\"{k}\" dxfId=\"{id}\"/>")
            })
            .collect();
        let kind = if s.pivot { " table=\"0\"" } else { " pivot=\"0\"" };
        x.push_str(&format!("<tableStyle name=\"{}\"{kind} count=\"{}\">{}</tableStyle>", esc(&s.name), parts.len(), parts.concat()));
    }
    x.push_str("</tableStyles>");
    x
}

/// Reads `<tableStyles>` of styles.xml (`dxfs`: the differential looks read before).
pub fn read_xlsx_table_styles(styles_xml: &str, dxfs: &[Style], doc: &mut Doc) {
    let Ok(x) = roxmltree::Document::parse(styles_xml) else { return };
    let Some(ts) = x.root_element().children().find(|n| n.tag_name().name() == "tableStyles") else { return };
    let mut sb = StyleBook::default();
    for s in ts.children().filter(|n| n.tag_name().name() == "tableStyle") {
        let Some(name) = s.attribute("name") else { continue };
        let pivot = s.attribute("table") == Some("0");
        let allowed = if pivot { PIVOT_ELEMENTS } else { TABLE_ELEMENTS };
        let mut elements = BTreeMap::new();
        for e in s.children().filter(|n| n.tag_name().name() == "tableStyleElement") {
            let (Some(k), Some(d)) = (e.attribute("type"), e.attribute("dxfId").and_then(|v| v.parse::<usize>().ok()).and_then(|i| dxfs.get(i))) else { continue };
            if !allowed.contains(&k) {
                continue;
            }
            let border = d.border.as_ref().and_then(|b| [&b.top, &b.bottom, &b.left, &b.right].into_iter().flatten().find_map(|s| s.color.clone()));
            let el = StyleElement { fill: d.fill.clone(), color: d.color.clone(), bold: d.bold == Some(true), italic: d.italic == Some(true), border };
            if !el.is_empty() {
                elements.insert(k.to_string(), el);
            }
        }
        sb.styles.push(CustomStyle { name: name.to_string(), pivot, elements });
    }
    let has = |n: &str, pivot: bool| sb.styles.iter().any(|s| s.pivot == pivot && s.name == n);
    sb.default_table = ts.attribute("defaultTableStyle").filter(|n| *n != "TableStyleMedium2" && (has(n, false) || crate::tables::style_names().iter().any(|x| x == n))).map(str::to_string);
    sb.default_pivot = ts.attribute("defaultPivotStyle").filter(|n| has(n, true)).map(str::to_string);
    if sb != StyleBook::default() && !doc.sheets.is_empty() {
        crate::misc::book_mut(doc).table_styles = Some(sb);
    }
}

// ───────────────────────── scenarios

/// Adds scenarios to a sheet; names that are taken get " (2)", " (3)" ….
fn merge_into(wb: &mut Workbook, si: usize, list: Vec<Scenario>, from: &str) -> usize {
    let mut n = 0;
    for mut sc in list {
        if sc.cells.is_empty() || sc.cells.len() > 32 {
            continue;
        }
        sc.values.resize(sc.cells.len(), String::new());
        let taken = |s: &Sheet, name: &str| s.scenarios.iter().any(|x| x.name.eq_ignore_ascii_case(name));
        let base = sc.name.clone();
        let mut k = 2;
        while taken(&wb.doc.sheets[si], &sc.name) {
            sc.name = format!("{base} ({k})");
            k += 1;
        }
        if sc.comment.is_empty() && !from.is_empty() {
            sc.comment = from.to_string();
        }
        wb.doc.sheet_mut(si).scenarios.push(sc);
        n += 1;
    }
    n
}

fn scratch(wb: &Workbook) -> Workbook {
    let mut t = Workbook::from_doc(wb.doc.clone(), wb.styles.clone(), &wb.lang);
    t.now_ms = wb.now_ms;
    t.tz_minutes = wb.tz_minutes;
    t.seed = wb.seed;
    t
}

/// The value of each result cell under each scenario (and now).
pub fn scenario_results(wb: &Workbook, si: usize, results: &[(u32, u32)]) -> Vec<(String, Vec<Value>)> {
    let mut out = Vec::new();
    for sc in &wb.doc.sheets[si].scenarios {
        let mut t = scratch(wb);
        let mut keys = Vec::new();
        for (a, v) in sc.cells.iter().zip(&sc.values) {
            if t.set_input(si, a.r, a.c, v).is_ok() {
                keys.push((si, a.r, a.c));
            }
        }
        t.recalc(&keys);
        out.push((sc.name.clone(), results.iter().map(|&(r, c)| t.doc.sheets[si].value(r, c).clone()).collect()));
    }
    out
}

fn new_sheet_named(wb: &mut Workbook, at: usize, base: &str) -> usize {
    let mut name = base.to_string();
    let mut k = 2;
    while wb.doc.sheet_index(&name).is_some() {
        name = format!("{base} ({k})");
        k += 1;
    }
    wb.doc.sheets.insert(at, Arc::new(Sheet::new(&name)));
    wb.doc.active = at;
    at
}

/// The scenario pivot report: a new sheet with the results by scenario (its source block) and a pivot table
/// over it, the scenarios as rows and each result cell as a value.
fn scenario_pivot(wb: &mut Workbook, si: usize, results: &[(u32, u32)], fx: &mut Effects) -> Res<usize> {
    if wb.doc.sheets[si].scenarios.is_empty() {
        return Err("invalid: there are no scenarios on this sheet".into());
    }
    if results.is_empty() {
        return Err("invalid: give the result cells".into());
    }
    let ko = wb.lang.starts_with("ko");
    let per = scenario_results(wb, si, results);
    let changing: Vec<String> = {
        let mut v: Vec<(u32, u32)> = Vec::new();
        for sc in &wb.doc.sheets[si].scenarios {
            for a in &sc.cells {
                if !v.contains(&(a.r, a.c)) {
                    v.push((a.r, a.c));
                }
            }
        }
        v.iter().map(|&(r, c)| cell_name(r, c)).collect()
    };
    let field = changing.join(",");
    let heads: Vec<String> = {
        let mut seen: Vec<String> = Vec::new();
        results
            .iter()
            .map(|&(r, c)| {
                let mut h = cell_name(r, c);
                while seen.contains(&h) {
                    h.push('\'');
                }
                seen.push(h.clone());
                h
            })
            .collect()
    };
    let at = new_sheet_named(wb, si + 1, if ko { "시나리오 피벗 테이블" } else { "Scenario Pivot Table" });
    // The source block stands to the right of where the pivot table will be.
    let src_c = results.len() as u32 + 3;
    let put = |wb: &mut Workbook, r: u32, c: u32, v: &Value| -> Res<()> {
        let input = crate::io::input_for_value(v, "General");
        wb.set_input(at, r, c, &input)
    };
    put(wb, 0, src_c, &Value::Str(field.clone()))?;
    for (k, h) in heads.iter().enumerate() {
        put(wb, 0, src_c + 1 + k as u32, &Value::Str(h.clone()))?;
    }
    for (i, (name, vals)) in per.iter().enumerate() {
        put(wb, 1 + i as u32, src_c, &Value::Str(name.clone()))?;
        for (k, v) in vals.iter().enumerate() {
            put(wb, 1 + i as u32, src_c + 1 + k as u32, v)?;
        }
    }
    put(wb, 0, 0, &Value::Str(if ko { format!("결과 셀: {}", heads.join(", ")) } else { format!("Result cells: {}", heads.join(", ")) }))?;
    let src = Rect::new(0, src_c, per.len() as u32, src_c + results.len() as u32).a1();
    let values: Vec<Json> = heads.iter().map(|h| json!({ "field": h, "func": "sum", "name": h })).collect();
    let op = json!({ "op": "pivot", "sheet": at, "id": "", "pivot": { "source": src, "r": 2, "c": 0, "rows": [field], "values": values } });
    crate::ops::apply_op(wb, &op, fx)?;
    wb.doc.sheet_mut(at).col_widths.insert(0, 140.0);
    fx.full = true;
    Ok(at)
}

/// The scenarios a workbook file holds, by sheet: { sheets: [{ name, scenarios }] }.
fn peek_scenarios(args: &Json) -> Res<Json> {
    let name = args.get("name").and_then(Json::as_str).unwrap_or("book.xlsx");
    let data = crate::util::unb64(args.get("data").and_then(Json::as_str).ok_or("missing data")?)?;
    let wb = crate::misc::import::load(name, &data)?;
    let sheets: Vec<Json> = wb.doc.sheets.iter().map(|s| json!({ "name": s.name, "scenarios": s.scenarios })).collect();
    Ok(json!({ "sheets": sheets }))
}

// ───────────────────────── phonetic guides

/// A part of a cell's text and how it is read (`from`‥`to` are character positions, `to` not included).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PhoneticRun {
    pub from: u32,
    pub to: u32,
    pub text: String,
}

/// The phonetic guide of one cell; it holds while the cell's text is still `base`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Phonetic {
    pub r: u32,
    pub c: u32,
    pub base: String,
    pub runs: Vec<PhoneticRun>,
    /// Shown above the text.
    pub show: bool,
}

/// How the guides of a sheet are written and shown.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PhoneticSettings {
    /// hiragana | fullKatakana | halfKatakana | noConversion
    pub kind: String,
    /// left | center | distributed | noControl
    pub align: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    /// Points.
    pub size: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

impl Default for PhoneticSettings {
    fn default() -> Self {
        PhoneticSettings { kind: "fullKatakana".into(), align: "left".into(), font: None, size: 6.0, color: None }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Phonetics {
    pub settings: PhoneticSettings,
    pub cells: Vec<Phonetic>,
}

/// Hiragana ↔ katakana; half-width katakana for `halfKatakana`.
pub fn convert_kana(t: &str, kind: &str) -> String {
    match kind {
        "hiragana" => t.chars().map(|c| if ('\u{30A1}'..='\u{30F6}').contains(&c) { char::from_u32(c as u32 - 0x60).unwrap_or(c) } else { c }).collect(),
        "fullKatakana" => t.chars().map(|c| if ('\u{3041}'..='\u{3096}').contains(&c) { char::from_u32(c as u32 + 0x60).unwrap_or(c) } else { c }).collect(),
        "halfKatakana" => convert_kana(t, "fullKatakana").chars().map(half_kana).collect(),
        _ => t.to_string(),
    }
}

/// One full-width katakana as half-width (voiced ones take a second mark).
fn half_kana(c: char) -> String {
    const PLAIN: &str = "ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミムメモャヤュユョヨラリルレロヮワヰヱヲンヴ";
    const HALF: [&str; 84] = [
        "ｧ", "ｱ", "ｨ", "ｲ", "ｩ", "ｳ", "ｪ", "ｴ", "ｫ", "ｵ", "ｶ", "ｶﾞ", "ｷ", "ｷﾞ", "ｸ", "ｸﾞ", "ｹ", "ｹﾞ", "ｺ", "ｺﾞ", "ｻ", "ｻﾞ", "ｼ", "ｼﾞ", "ｽ", "ｽﾞ", "ｾ", "ｾﾞ", "ｿ", "ｿﾞ", "ﾀ", "ﾀﾞ", "ﾁ", "ﾁﾞ", "ｯ", "ﾂ", "ﾂﾞ", "ﾃ", "ﾃﾞ", "ﾄ", "ﾄﾞ", "ﾅ", "ﾆ",
        "ﾇ", "ﾈ", "ﾉ", "ﾊ", "ﾊﾞ", "ﾊﾟ", "ﾋ", "ﾋﾞ", "ﾋﾟ", "ﾌ", "ﾌﾞ", "ﾌﾟ", "ﾍ", "ﾍﾞ", "ﾍﾟ", "ﾎ", "ﾎﾞ", "ﾎﾟ", "ﾏ", "ﾐ", "ﾑ", "ﾒ", "ﾓ", "ｬ", "ﾔ", "ｭ", "ﾕ", "ｮ", "ﾖ", "ﾗ", "ﾘ", "ﾙ", "ﾚ", "ﾛ", "ﾜ", "ﾜ", "ｲ", "ｴ", "ｦ", "ﾝ", "ｳﾞ",
    ];
    match c {
        'ー' => "ｰ".into(),
        '・' => "･".into(),
        _ => PLAIN.chars().position(|x| x == c).map(|i| HALF[i].to_string()).unwrap_or_else(|| c.to_string()),
    }
}

/// The phonetic guide of a cell, when its text is still the one it was made for.
pub fn phonetic_of<'a>(sheet: &'a Sheet, r: u32, c: u32) -> Option<&'a Phonetic> {
    let ph = sheet.misc.phonetic.as_ref()?;
    let p = ph.cells.iter().find(|p| p.r == r && p.c == c)?;
    match sheet.value(r, c) {
        Value::Str(t) if *t == p.base => Some(p),
        _ => None,
    }
}

/// What PHONETIC gives for a cell: its text with the read parts in place of the characters they cover,
/// in the sheet's kana; the text itself without a guide.
pub fn phonetic_text(sheet: &Sheet, r: u32, c: u32) -> String {
    let text = match sheet.value(r, c) {
        Value::Str(t) => t.clone(),
        Value::Empty => return String::new(),
        v => return crate::value::display_text(&crate::io::input_for_value(v, "General")).into_owned(),
    };
    let Some(p) = phonetic_of(sheet, r, c) else { return text };
    let kind = sheet.misc.phonetic.as_ref().map(|x| x.settings.kind.clone()).unwrap_or_default();
    let chars: Vec<char> = text.chars().collect();
    let mut runs = p.runs.clone();
    runs.sort_by_key(|x| x.from);
    let mut out = String::new();
    let mut at = 0usize;
    for run in runs {
        let (from, to) = (run.from as usize, (run.to as usize).min(chars.len()));
        if from < at || from > chars.len() {
            continue;
        }
        out.extend(&chars[at..from]);
        out.push_str(&convert_kana(&run.text, &kind));
        at = to.max(from);
    }
    out.extend(&chars[at.min(chars.len())..]);
    out
}

fn phonetic_op(wb: &mut Workbook, op: &Json, fx: &mut Effects) -> Res<()> {
    let si = op.get("sheet").and_then(Json::as_u64).ok_or("missing sheet")? as usize;
    if si >= wb.doc.sheets.len() {
        return Err("no such sheet".into());
    }
    let ranges: Vec<Rect> = match op.get("ranges").and_then(Json::as_array) {
        Some(a) => a.iter().filter_map(crate::addr::rect_from_json).collect(),
        None => vec![Rect::cell(op.get("r").and_then(Json::as_u64).ok_or("missing r")? as u32, op.get("c").and_then(Json::as_u64).ok_or("missing c")? as u32)],
    };
    let show = op.get("show").and_then(Json::as_bool);
    let runs: Option<Vec<PhoneticRun>> = match op.get("runs") {
        Some(Json::Null) => Some(Vec::new()),
        Some(v) => Some(serde_json::from_value(v.clone()).map_err(|e| format!("bad runs: {e}"))?),
        None => None,
    };
    let text = op.get("text").and_then(Json::as_str);
    let sheet = &wb.doc.sheets[si];
    let mut cells = sheet.misc.phonetic.clone().unwrap_or_default();
    for rg in ranges {
        let rg = crate::ops::clip_to_used(sheet, rg);
        for r in rg.r1..=rg.r2 {
            for c in rg.c1..=rg.c2 {
                let base = match sheet.value(r, c) {
                    Value::Str(t) if sheet.get(r, c).is_some_and(|x| x.formula.is_none()) => t.clone(),
                    _ => continue,
                };
                let at = cells.cells.iter().position(|p| p.r == r && p.c == c);
                let mut p = at.map(|i| cells.cells[i].clone()).filter(|p| p.base == base).unwrap_or(Phonetic { r, c, base: base.clone(), runs: Vec::new(), show: at.is_some_and(|i| cells.cells[i].show) });
                if let Some(t) = text {
                    // One reading for the whole text.
                    p.runs = if t.trim().is_empty() { Vec::new() } else { vec![PhoneticRun { from: 0, to: base.chars().count() as u32, text: t.trim().to_string() }] };
                }
                if let Some(rs) = &runs {
                    let n = base.chars().count() as u32;
                    p.runs = rs.iter().filter(|x| x.from < x.to && x.to <= n && !x.text.is_empty()).cloned().collect();
                }
                if let Some(s) = show {
                    p.show = s;
                }
                match at {
                    Some(i) => cells.cells[i] = p,
                    None => cells.cells.push(p),
                }
                fx.changed.push((si, r, c));
            }
        }
    }
    cells.cells.retain(|p| !p.runs.is_empty() || p.show);
    let empty = cells == Phonetics::default();
    wb.doc.sheet_mut(si).misc.phonetic = (!empty).then_some(cells);
    fx.full = true;
    Ok(())
}

fn phonetic_settings_op(wb: &mut Workbook, op: &Json, fx: &mut Effects) -> Res<()> {
    let si = op.get("sheet").and_then(Json::as_u64).ok_or("missing sheet")? as usize;
    if si >= wb.doc.sheets.len() {
        return Err("no such sheet".into());
    }
    let mut s: PhoneticSettings = serde_json::from_value(op.get("settings").cloned().unwrap_or(Json::Null)).map_err(|e| format!("bad settings: {e}"))?;
    if !["hiragana", "fullKatakana", "halfKatakana", "noConversion"].contains(&s.kind.as_str()) {
        return Err(format!("invalid: unknown kind {}", s.kind));
    }
    if !["left", "center", "distributed", "noControl"].contains(&s.align.as_str()) {
        return Err(format!("invalid: unknown alignment {}", s.align));
    }
    s.size = s.size.clamp(1.0, 72.0);
    s.color = clean_color(&s.color)?;
    let mut ph = wb.doc.sheets[si].misc.phonetic.clone().unwrap_or_default();
    ph.settings = s;
    wb.doc.sheet_mut(si).misc.phonetic = (ph != Phonetics::default()).then_some(ph);
    // PHONETIC formulas give another kana now.
    let keys: Vec<_> = wb.doc.sheets[si].cells.keys().map(|&(r, c)| (si, r, c)).collect();
    fx.changed.extend(keys);
    fx.full = true;
    Ok(())
}

/// The shared-string body (inside <si>) of a cell with a phonetic guide, with `ph` shown; None without one.
pub fn xlsx_phonetic(sheet: &Sheet, r: u32, c: u32, text: &str) -> Option<(String, bool)> {
    let p = phonetic_of(sheet, r, c)?;
    let esc = |t: &str| t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let set = sheet.misc.phonetic.as_ref().map(|x| x.settings.clone()).unwrap_or_default();
    let mut x = format!("<t xml:space=\"preserve\">{}</t>", esc(text));
    for run in &p.runs {
        x.push_str(&format!("<rPh sb=\"{}\" eb=\"{}\"><t>{}</t></rPh>", run.from, run.to, esc(&run.text)));
    }
    let kind = if set.kind == "noConversion" { "noConversion".to_string() } else { set.kind.clone() };
    x.push_str(&format!("<phoneticPr fontId=\"0\" type=\"{kind}\" alignment=\"{}\"/>", set.align));
    Some((x, p.show))
}

/// The phonetic parts of each shared string (index → runs, settings), read from sharedStrings.xml.
pub fn xlsx_read_phonetics(sst: &str) -> BTreeMap<usize, (Vec<PhoneticRun>, Option<PhoneticSettings>)> {
    let mut out = BTreeMap::new();
    let Ok(x) = roxmltree::Document::parse(sst) else { return out };
    for (i, si) in x.root_element().children().filter(|n| n.tag_name().name() == "si").enumerate() {
        let runs: Vec<PhoneticRun> = si
            .children()
            .filter(|n| n.tag_name().name() == "rPh")
            .filter_map(|n| {
                let from = n.attribute("sb")?.parse().ok()?;
                let to = n.attribute("eb")?.parse().ok()?;
                let text: String = n.children().filter(|t| t.tag_name().name() == "t").filter_map(|t| t.text()).collect();
                (!text.is_empty()).then_some(PhoneticRun { from, to, text })
            })
            .collect();
        if runs.is_empty() {
            continue;
        }
        let set = si.children().find(|n| n.tag_name().name() == "phoneticPr").map(|n| PhoneticSettings {
            kind: n.attribute("type").unwrap_or("fullKatakana").to_string(),
            align: n.attribute("alignment").unwrap_or("left").to_string(),
            ..Default::default()
        });
        out.insert(i, (runs, set));
    }
    out
}

/// Gives a read cell its phonetic guide.
pub fn put_phonetic(sheet: &mut Sheet, r: u32, c: u32, base: &str, runs: &[PhoneticRun], set: Option<&PhoneticSettings>, show: bool) {
    let ph = sheet.misc.phonetic.get_or_insert_with(Phonetics::default);
    if let Some(s) = set {
        if ph.cells.is_empty() {
            ph.settings.kind = s.kind.clone();
            ph.settings.align = s.align.clone();
        }
    }
    ph.cells.retain(|p| (p.r, p.c) != (r, c));
    ph.cells.push(Phonetic { r, c, base: base.to_string(), runs: runs.to_vec(), show });
}

// ───────────────────────── ops and methods

pub fn apply_op(wb: &mut Workbook, kind: &str, op: &Json, fx: &mut Effects) -> Res<()> {
    let sheet = |op: &Json| -> Res<usize> { op.get("sheet").and_then(Json::as_u64).map(|v| v as usize).ok_or_else(|| "missing sheet".to_string()) };
    match kind {
        // From another sheet of this workbook (`from`: its index) or from a list (`scenarios`, another workbook's).
        "scenarioMerge" => {
            let si = sheet(op)?;
            if si >= wb.doc.sheets.len() {
                return Err("no such sheet".into());
            }
            let (list, from): (Vec<Scenario>, String) = match op.get("from").and_then(Json::as_u64) {
                Some(f) => {
                    let f = f as usize;
                    let s = wb.doc.sheets.get(f).ok_or("no such sheet")?;
                    if f == si {
                        return Err("invalid: choose another sheet".into());
                    }
                    (s.scenarios.clone(), s.name.clone())
                }
                None => (
                    serde_json::from_value(op.get("scenarios").cloned().unwrap_or(Json::Null)).map_err(|e| format!("bad scenarios: {e}"))?,
                    op.get("source").and_then(Json::as_str).unwrap_or("").to_string(),
                ),
            };
            if list.is_empty() {
                return Err("invalid: there are no scenarios to merge".into());
            }
            fx.count = Some(merge_into(wb, si, list, &from));
        }
        "scenarioPivot" => {
            let si = sheet(op)?;
            let results: Vec<(u32, u32)> = match op.get("results") {
                Some(Json::String(t)) => crate::whatif::parse_cells(t),
                Some(Json::Array(a)) => a.iter().filter_map(crate::addr::rect_from_json).map(|r| (r.r1, r.c1)).collect(),
                _ => Vec::new(),
            };
            scenario_pivot(wb, si, &results, fx)?;
        }
        "customStyle" => custom_style_op(wb, op, fx)?,
        "phonetic" => phonetic_op(wb, op, fx)?,
        "phoneticSettings" => phonetic_settings_op(wb, op, fx)?,
        other => return Err(format!("unknown op: {other}")),
    }
    Ok(())
}

pub fn call_book(method: &str, wb: &mut Workbook, _args: &Json) -> Res<Json> {
    match method {
        "sheet.customStyles" => {
            let sb = style_book(&wb.doc).cloned().unwrap_or_default();
            Ok(json!({
                "styles": sb.styles.iter().map(style_json).collect::<Vec<_>>(),
                "defaultTable": sb.default_table.unwrap_or_else(|| "TableStyleMedium2".into()),
                "defaultPivot": sb.default_pivot,
                "tableElements": TABLE_ELEMENTS, "pivotElements": PIVOT_ELEMENTS,
            }))
        }
        _ => Err(format!("unknown method: {method}")),
    }
}

pub fn call_free(method: &str, args: &Json) -> Res<Json> {
    match method {
        "sheet.peekScenarios" => peek_scenarios(args),
        _ => Err(format!("unknown method: {method}")),
    }
}

/// A scenario as `{ name, cells: "B1,B2", values }` for tests.
#[cfg(test)]
fn sc(name: &str, cells: &[(u32, u32)], values: &[&str]) -> Scenario {
    Scenario { name: name.into(), comment: String::new(), cells: cells.iter().map(|&(r, c)| crate::model::At { r, c }).collect(), values: values.iter().map(|v| v.to_string()).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(cells: &[(usize, u32, u32, &str)]) -> Workbook {
        let mut wb = Workbook::new("en");
        wb.doc.sheets.push(Arc::new(Sheet::new("Other")));
        for &(s, r, c, i) in cells {
            wb.set_input(s, r, c, i).unwrap();
        }
        wb.recalc_all();
        wb
    }
    fn run(wb: &mut Workbook, op: Json) -> Res<Effects> {
        crate::ops::apply(wb, &[op])
    }

    #[test]
    fn merge_and_pivot_report() {
        let mut wb = book(&[(0, 0, 0, "2"), (0, 0, 1, "3"), (0, 1, 0, "=A1*B1"), (0, 2, 0, "=A1+B1")]);
        wb.doc.sheet_mut(0).scenarios.push(sc("Low", &[(0, 0)], &["1"]));
        wb.doc.sheet_mut(1).scenarios.push(sc("Low", &[(0, 0)], &["5"]));
        wb.doc.sheet_mut(1).scenarios.push(sc("High", &[(0, 0), (0, 1)], &["10", "10"]));
        run(&mut wb, json!({ "op": "scenarioMerge", "sheet": 0, "from": 1 })).unwrap();
        let names: Vec<&str> = wb.doc.sheets[0].scenarios.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["Low", "Low (2)", "High"]);
        assert_eq!(wb.doc.sheets[0].scenarios[1].comment, "Other");
        // From another workbook: the page sends the list.
        run(&mut wb, json!({ "op": "scenarioMerge", "sheet": 0, "scenarios": [{ "name": "Far", "cells": [{ "r": 0, "c": 0 }], "values": ["7"] }], "source": "b.xlsx" })).unwrap();
        assert_eq!(wb.doc.sheets[0].scenarios.len(), 4);
        assert!(run(&mut wb, json!({ "op": "scenarioMerge", "sheet": 0, "from": 0 })).is_err());
        // The report: a new sheet with a pivot table of A2 and A3 by scenario.
        run(&mut wb, json!({ "op": "scenarioPivot", "sheet": 0, "results": "A2,A3" })).unwrap();
        let s = &wb.doc.sheets[1];
        assert_eq!(s.name, "Scenario Pivot Table");
        assert_eq!(s.pivots.len(), 1);
        let text = |r: u32, c: u32| crate::value::display_text(&crate::io::input_for_value(s.value(r, c), "General")).into_owned();
        // Rows are sorted: Far, High, Low, Low (2); A2 = A1*B1 under each.
        let mut found = BTreeMap::new();
        for r in 3..8 {
            found.insert(text(r, 0), (text(r, 1), text(r, 2)));
        }
        assert_eq!(found.get("High"), Some(&("100".to_string(), "20".to_string())), "{found:?}");
        assert_eq!(found.get("Low"), Some(&("3".to_string(), "4".to_string())));
        assert_eq!(found.get("Far"), Some(&("21".to_string(), "10".to_string())));
    }

    #[test]
    fn custom_table_and_pivot_styles() {
        let mut wb = book(&[(0, 0, 0, "Name"), (0, 0, 1, "Qty"), (0, 1, 0, "a"), (0, 1, 1, "1"), (0, 2, 0, "b"), (0, 2, 1, "2")]);
        let style = json!({ "name": "Mine", "elements": { "headerRow": { "fill": "#112233", "color": "#FFFFFF", "bold": true }, "firstRowStripe": { "fill": "#eeeeee" }, "wholeTable": { "border": "#000000" }, "bogus": { "fill": "#000000" } } });
        run(&mut wb, json!({ "op": "customStyle", "do": "save", "style": style })).unwrap();
        run(&mut wb, json!({ "op": "customStyle", "do": "default", "name": "Mine" })).unwrap();
        assert!(run(&mut wb, json!({ "op": "customStyle", "do": "save", "style": { "name": "TableStyleLight1" } })).is_err());
        assert!(run(&mut wb, json!({ "op": "customStyle", "do": "save", "style": { "name": "Bad", "elements": { "headerRow": { "fill": "red" } } } })).is_err());
        let s = custom(&wb.doc, "mine", false).unwrap().clone();
        assert_eq!(s.elements.len(), 3);
        assert_eq!(s.elements["headerRow"].color.as_deref(), Some("#ffffff"));
        // New tables take the default style; the page gets the parts.
        run(&mut wb, json!({ "op": "tableCreate", "sheet": 0, "range": { "r1": 0, "c1": 0, "r2": 2, "c2": 1 }, "headers": true })).unwrap();
        assert_eq!(wb.doc.sheets[0].tables[0].style, "Mine");
        let j = tables_json(&wb.doc.sheets, &wb.doc.sheets[0]);
        assert_eq!(j[0]["look"]["headerFill"], "#112233");
        assert_eq!(j[0]["look"]["elements"]["firstRowStripe"]["fill"], "#eeeeee");
        let t = wb.doc.sheets[0].tables[0].clone();
        assert_eq!(custom_cell_look(&t, &s, 0, 0), (Some("#112233".into()), Some("#ffffff".into()), true, false));
        assert_eq!(custom_cell_look(&t, &s, 1, 1).0.as_deref(), Some("#eeeeee"));
        // Saved and read back through xlsx.
        let bytes = crate::io::xlsx::write(&wb).unwrap();
        let back = crate::io::xlsx::read(&bytes).unwrap();
        let sb = style_book(&back.doc).unwrap();
        assert_eq!(sb.default_table.as_deref(), Some("Mine"));
        assert_eq!(sb.styles[0].elements["headerRow"], StyleElement { fill: Some("#112233".into()), color: Some("#ffffff".into()), bold: true, italic: false, border: None });
        assert_eq!(sb.styles[0].elements["wholeTable"].border.as_deref(), Some("#000000"));
        assert_eq!(back.doc.sheets[0].tables[0].style, "Mine");
        // Renaming follows into the tables; deleting gives them the default back.
        run(&mut wb, json!({ "op": "customStyle", "do": "save", "old": "Mine", "style": { "name": "Ours", "elements": { "headerRow": { "fill": "#445566" } } } })).unwrap();
        assert_eq!(wb.doc.sheets[0].tables[0].style, "Ours");
        run(&mut wb, json!({ "op": "customStyle", "do": "delete", "name": "Ours" })).unwrap();
        assert_eq!(wb.doc.sheets[0].tables[0].style, "TableStyleMedium2");
        // A pivot style colours the pivot table's cells.
        run(&mut wb, json!({ "op": "customStyle", "do": "save", "style": { "name": "PvMine", "pivot": true, "elements": { "headerRow": { "fill": "#abcdef" }, "totalRow": { "fill": "#fedcba" } } } })).unwrap();
        run(&mut wb, json!({ "op": "pivot", "sheet": 0, "id": "", "pivot": { "source": "A1:B3", "r": 0, "c": 4, "rows": ["Name"], "values": [{ "field": "Qty" }], "style": { "name": "PvMine" } } })).unwrap();
        let fill = |r: u32, c: u32| wb.styles.get(wb.doc.sheets[0].style_of(r, c)).fill.clone();
        assert_eq!(fill(0, 4).as_deref(), Some("#abcdef"));
        assert_eq!(fill(3, 4).as_deref(), Some("#fedcba"));
        // Changing the style draws the pivot table again.
        run(&mut wb, json!({ "op": "customStyle", "do": "save", "old": "PvMine", "style": { "name": "PvMine", "pivot": true, "elements": { "headerRow": { "fill": "#000001" } } } })).unwrap();
        let fill = |r: u32, c: u32| wb.styles.get(wb.doc.sheets[0].style_of(r, c)).fill.clone();
        assert_eq!(fill(0, 4).as_deref(), Some("#000001"));
    }

    #[test]
    fn phonetic_guides() {
        let mut wb = book(&[(0, 0, 0, "東京都"), (0, 0, 1, "=PHONETIC(A1)"), (0, 1, 0, "abc")]);
        run(&mut wb, json!({ "op": "phonetic", "sheet": 0, "r": 0, "c": 0, "runs": [{ "from": 0, "to": 2, "text": "とうきょう" }, { "from": 2, "to": 3, "text": "と" }], "show": true })).unwrap();
        assert_eq!(wb.doc.sheets[0].value(0, 1), &Value::Str("トウキョウト".into()));
        run(&mut wb, json!({ "op": "phoneticSettings", "sheet": 0, "settings": { "kind": "hiragana", "align": "center", "size": 7 } })).unwrap();
        assert_eq!(wb.doc.sheets[0].value(0, 1), &Value::Str("とうきょうと".into()));
        run(&mut wb, json!({ "op": "phoneticSettings", "sheet": 0, "settings": { "kind": "halfKatakana", "align": "left" } })).unwrap();
        assert_eq!(wb.doc.sheets[0].value(0, 1), &Value::Str("ﾄｳｷｮｳﾄ".into()));
        run(&mut wb, json!({ "op": "phoneticSettings", "sheet": 0, "settings": { "kind": "fullKatakana", "align": "left" } })).unwrap();
        // Through xlsx: the runs and the shown flag come back.
        let bytes = crate::io::xlsx::write(&wb).unwrap();
        let back = crate::io::xlsx::read(&bytes).unwrap();
        let ph = back.doc.sheets[0].misc.phonetic.as_ref().unwrap();
        assert_eq!(ph.cells[0].runs.len(), 2);
        assert!(ph.cells[0].show);
        assert_eq!(phonetic_text(&back.doc.sheets[0], 0, 0), "トウキョウト");
        // Inserting a row above moves the guide with its cell.
        run(&mut wb, json!({ "op": "insertRows", "sheet": 0, "at": 0, "count": 1 })).unwrap();
        assert_eq!(phonetic_text(&wb.doc.sheets[0], 1, 0), "トウキョウト");
        // A whole-text reading; another text drops the guide.
        run(&mut wb, json!({ "op": "phonetic", "sheet": 0, "r": 2, "c": 0, "text": "えーびーしー" })).unwrap();
        assert_eq!(phonetic_text(&wb.doc.sheets[0], 2, 0), "エービーシー");
        wb.set_input(0, 2, 0, "xyz").unwrap();
        assert_eq!(phonetic_text(&wb.doc.sheets[0], 2, 0), "xyz");
    }
}
