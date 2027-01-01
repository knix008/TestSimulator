//! Workbook extras: named cell styles, document themes, form controls, threaded comments,
//! linked pictures (camera), external data queries, the accessibility checker and the
//! workbook inspector.
//!
//! Per-sheet data lives in `Sheet::misc`; workbook-level data (theme, named styles, extended
//! properties) lives in `Sheet::misc.book` of sheet 0 (moved back there after sheet moves).

pub mod api;
pub mod check;
pub mod gallery;
pub mod import;
pub mod ods;
mod ops;

#[cfg(test)]
mod tests;

pub use ops::{apply_op, handles};

use crate::addr::Rect;
use crate::formula::adjust::{adjust_ref, Shift};
use crate::formula::{self, Expr};
use crate::model::{Doc, Sheet, Style, Styles};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::collections::{BTreeMap, HashMap};

/// A document theme: 12 colours in the file order (lt1, dk1, lt2, dk2, accent1‥6, hlink,
/// folHlink) as "#rrggbb", and the headings (major) and body (minor) fonts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Theme {
    pub name: String,
    pub colors: Vec<String>,
    pub major: String,
    pub minor: String,
}

/// A named cell style. `parts` lists what applying it sets: number, alignment, font,
/// border, fill, protection.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedStyle {
    pub name: String,
    /// The file format's built-in style id (None for a custom style).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub builtin: Option<u32>,
    #[serde(default)]
    pub style: Style,
    #[serde(default = "all_parts")]
    pub parts: Vec<String>,
    /// Gallery group: good | data | titles | themed | number | custom.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
}

pub const PARTS: [&str; 6] = ["number", "alignment", "font", "border", "fill", "protection"];

fn all_parts() -> Vec<String> {
    PARTS.iter().map(|s| s.to_string()).collect()
}

/// A form control: a floating object linked to a cell.
/// kind: checkbox | option | dropdown | listbox | spin | scroll | button | label | group.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Control {
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub w: f64,
    #[serde(default)]
    pub h: f64,
    #[serde(default)]
    pub caption: String,
    /// The linked cell (`$A$1` or `Sheet1!$A$1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    /// The input range of a drop-down / list box.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub range: Option<String>,
    /// Option buttons with the same group work together.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<f64>,
    /// Drop-down lines shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lines: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub horizontal: Option<bool>,
    /// The state when there is no linked cell (checked = 1, selected index, value).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
    /// The macro a button runs (kept for the macro feature).
    #[serde(rename = "macro", default, skip_serializing_if = "Option::is_none")]
    pub macro_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alt: Option<String>,
    #[serde(flatten)]
    pub extra: Map<String, Json>,
}

/// A control with properties and events (kinds "axButton", "axText", …) rather than a form control.
pub fn is_activex(kind: &str) -> bool {
    kind.starts_with("ax")
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    pub id: String,
    #[serde(default)]
    pub author: String,
    /// ISO time ("2026-12-18T10:30:00").
    #[serde(default)]
    pub time: String,
    #[serde(default)]
    pub text: String,
}

/// A threaded comment on a cell (notes stay in `Cell::note`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    pub r: u32,
    pub c: u32,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub time: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub resolved: bool,
    #[serde(default)]
    pub replies: Vec<Reply>,
}

/// A linked picture: a floating live image of a range.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Camera {
    pub id: String,
    /// `Sheet1!A1:C5` (or `A1:C5` on its own sheet).
    pub source: String,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub w: f64,
    #[serde(default)]
    pub h: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alt: Option<String>,
}

/// An imported data range that can be refreshed.
/// kind: text | workbook | web. `options` are the import settings the page re-uses.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub kind: String,
    /// File path / file name / web address.
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub options: Json,
    /// Top-left cell of the imported range (on this sheet).
    pub r: u32,
    pub c: u32,
    #[serde(default)]
    pub rows: u32,
    #[serde(default)]
    pub cols: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refreshed: Option<String>,
}

/// Workbook-level extras (kept on sheet 0).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookMisc {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<Theme>,
    /// Custom named styles and modified built-in ones.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cell_styles: Vec<NamedStyle>,
    /// Extended document properties: subject, keywords, description, category, status,
    /// company, manager.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub props: BTreeMap<String, String>,
    /// The name of the workbook's module in a macro project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code_name: Option<String>,
    /// Workbooks the formulas read (links.rs).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<crate::links::Link>,
    /// How the workbook is calculated; None = the usual way.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calc: Option<Calc>,
    /// References are shown as R1C1.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub r1c1: bool,
    /// Named views (view.rs).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub views: Vec<crate::view::NamedView>,
    /// Recorded changes (changes.rs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub changes: Option<crate::changes::Changes>,
    /// Formulas of queries another program made (io/xlsx/mashup.rs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mashup: Option<Mashup>,
    /// XML maps: schemas whose elements are tied to cells (xmlmap.rs).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub xml_maps: Vec<crate::xmlmap::XmlMap>,
    /// Custom table and pivot styles and the default styles (calcx.rs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table_styles: Option<crate::calcx::StyleBook>,
}

/// The formulas, and what their file says about them (XML).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Mashup {
    pub section: String,
    #[serde(default)]
    pub permissions: String,
    #[serde(default)]
    pub metadata: String,
}

/// The calculation settings a file keeps.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Calc {
    /// auto | autoNoTable (data tables only when asked) | manual
    pub mode: String,
    /// Circular formulas are repeated instead of being an error.
    pub iterate: bool,
    pub max_iter: u32,
    pub max_change: f64,
    /// Numbers are stored as they are shown.
    pub as_shown: bool,
}

impl Default for Calc {
    fn default() -> Calc {
        Calc { mode: "auto".into(), iterate: false, max_iter: 100, max_change: 0.001, as_shown: false }
    }
}

/// The workbook's calculation settings.
pub fn calc(doc: &Doc) -> Calc {
    book(doc).and_then(|b| b.calc.clone()).unwrap_or_default()
}

impl BookMisc {
    pub fn is_empty(&self) -> bool {
        *self == BookMisc::default()
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetMisc {
    #[serde(default)]
    pub controls: Vec<Control>,
    #[serde(default)]
    pub threads: Vec<Thread>,
    #[serde(default)]
    pub cameras: Vec<Camera>,
    #[serde(default)]
    pub queries: Vec<Query>,
    #[serde(default, rename = "bookMisc", skip_serializing_if = "Option::is_none")]
    pub book: Option<BookMisc>,
    /// The name of the sheet's module in a macro project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code_name: Option<String>,
    /// Headings, zeros, direction, background, ranges open on a protected sheet (view.rs).
    #[serde(default, skip_serializing_if = "crate::view::SheetView::is_default")]
    pub view: crate::view::SheetView,
    /// Phonetic guides of cells and how they are shown (calcx.rs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phonetic: Option<crate::calcx::Phonetics>,
}

impl SheetMisc {
    /// Adds the keys to a sheet's JSON (`controls`, `threads`, `cameras`, `queries`, `bookMisc`).
    pub fn write_meta(&self, m: &mut Map<String, Json>) {
        if let Ok(Json::Object(o)) = serde_json::to_value(self) {
            m.extend(o);
        }
    }
    /// Reads them back from a sheet's JSON (unknown keys are ignored).
    pub fn from_sheet_json(sj: &Json) -> SheetMisc {
        let mut m = Map::new();
        for k in ["controls", "threads", "cameras", "queries", "bookMisc", "codeName", "view", "phonetic"] {
            if let Some(v) = sj.get(k) {
                m.insert(k.into(), v.clone());
            }
        }
        let mut s: SheetMisc = serde_json::from_value(Json::Object(m)).unwrap_or_default();
        s.view = s.view.closed();
        s
    }
}

// ───────────────────────── workbook-level data

pub fn book(doc: &Doc) -> Option<&BookMisc> {
    doc.sheets.first().and_then(|s| s.misc.book.as_ref())
}

pub fn book_mut(doc: &mut Doc) -> &mut BookMisc {
    doc.sheet_mut(0).misc.book.get_or_insert_with(BookMisc::default)
}

/// The workbook's theme (the default theme when none is set).
pub fn theme(doc: &Doc) -> Theme {
    book(doc).and_then(|b| b.theme.clone()).unwrap_or_else(gallery::default_theme)
}

/// Keeps workbook data on sheet 0 after sheets were moved, added or deleted (`saved` is the
/// workbook data before the batch, for when its sheet was deleted).
pub fn keep_book_on_first(doc: &mut Doc, saved: Option<BookMisc>) {
    if doc.sheets.is_empty() {
        return;
    }
    let elsewhere = doc.sheets.iter().skip(1).position(|s| s.misc.book.is_some()).map(|i| i + 1);
    if let Some(i) = elsewhere {
        let b = doc.sheet_mut(i).misc.book.take();
        if doc.sheets[0].misc.book.is_none() {
            doc.sheet_mut(0).misc.book = b;
        }
    } else if doc.sheets[0].misc.book.is_none() && saved.is_some() {
        doc.sheet_mut(0).misc.book = saved;
    }
}

// ───────────────────────── theme colours

/// "4:0.4" → (4, 0.4); "4" → (4, 0).
pub fn theme_ref(r: &str) -> Option<(usize, f64)> {
    let (i, t) = match r.split_once(':') {
        Some((i, t)) => (i, t.parse().ok()?),
        None => (r, 0.0),
    };
    let i: usize = i.trim().parse().ok()?;
    (i < 12).then_some((i, t))
}

/// The colour a theme reference stands for ("#rrggbb").
pub fn theme_color(theme: &Theme, r: &str) -> Option<String> {
    let (i, t) = theme_ref(r)?;
    let base = theme.colors.get(i)?.trim_start_matches('#').to_string();
    let hex = if t != 0.0 { crate::io::xlsx::tint(&base, t) } else { base };
    Some(format!("#{}", hex.to_lowercase()))
}

/// The style with its theme references resolved against `theme`.
pub fn resolve(style: &Style, theme: &Theme) -> Style {
    let mut s = style.clone();
    if let Some(c) = s.color_theme.as_deref().and_then(|r| theme_color(theme, r)) {
        s.color = Some(c);
    }
    if let Some(c) = s.fill_theme.as_deref().and_then(|r| theme_color(theme, r)) {
        s.fill = Some(c);
    }
    match s.font_theme.as_deref() {
        Some("major") => s.font = Some(theme.major.clone()),
        Some("minor") => s.font = Some(theme.minor.clone()),
        _ => {}
    }
    s
}

fn has_theme_refs(s: &Style) -> bool {
    s.color_theme.is_some() || s.fill_theme.is_some() || s.font_theme.is_some()
}

/// Re-resolves every style that follows the theme and moves cells to the new styles (styles
/// are never edited in place, so undo keeps working). Returns the changed cells.
pub fn retheme(doc: &mut Doc, styles: &mut Styles) -> Vec<(usize, u32, u32)> {
    let theme = theme(doc);
    let mut map: HashMap<u32, u32> = HashMap::new();
    let n = styles.list.len();
    for i in 0..n {
        let s = styles.list[i].clone();
        if !has_theme_refs(&s) {
            continue;
        }
        let r = resolve(&s, &theme);
        if r != s {
            map.insert(i as u32, styles.add(r));
        }
    }
    let mut changed = Vec::new();
    if !map.is_empty() {
        for si in 0..doc.sheets.len() {
            if !doc.sheets[si].cells.values().any(|c| map.contains_key(&c.style)) {
                continue;
            }
            let sheet = doc.sheet_mut(si);
            for (&(r, c), cell) in sheet.cells.iter_mut() {
                if let Some(&to) = map.get(&cell.style) {
                    cell.style = to;
                    changed.push((si, r, c));
                }
            }
        }
    }
    if book(doc).is_some_and(|b| b.cell_styles.iter().any(|n| has_theme_refs(&n.style))) {
        let b = book_mut(doc);
        for ns in &mut b.cell_styles {
            ns.style = resolve(&ns.style, &theme);
        }
    }
    changed
}

// ───────────────────────── named styles

/// A named style by name: the workbook's own (custom or modified) first, then the gallery.
pub fn named_style(doc: &Doc, name: &str) -> Option<NamedStyle> {
    let lower = name.to_lowercase();
    let theme = theme(doc);
    if let Some(ns) = book(doc).and_then(|b| b.cell_styles.iter().find(|s| s.name.to_lowercase() == lower)) {
        let mut ns = ns.clone();
        ns.style = resolve(&ns.style, &theme);
        return Some(ns);
    }
    gallery::builtin_styles(&theme).into_iter().find(|s| s.name.to_lowercase() == lower)
}

/// Every style the gallery shows: built-ins (with the workbook's changes) and custom ones.
pub fn all_styles(doc: &Doc) -> Vec<NamedStyle> {
    let theme = theme(doc);
    let own: Vec<NamedStyle> = book(doc).map(|b| b.cell_styles.clone()).unwrap_or_default();
    let mut out: Vec<NamedStyle> = gallery::builtin_styles(&theme)
        .into_iter()
        .map(|b| match own.iter().find(|o| o.name.eq_ignore_ascii_case(&b.name)) {
            Some(o) => NamedStyle { builtin: b.builtin, category: b.category.clone(), ..o.clone() },
            None => b,
        })
        .collect();
    for o in own {
        if !out.iter().any(|b| b.name.eq_ignore_ascii_case(&o.name)) {
            out.push(NamedStyle { category: Some("custom".into()), ..o });
        }
    }
    for s in &mut out {
        s.style = resolve(&s.style, &theme);
    }
    out
}

/// A cell style after applying a named style: the categories the named style includes are
/// replaced, the others kept.
pub fn apply_named(st: &Style, ns: &NamedStyle) -> Style {
    let mut out = st.clone();
    let s = &ns.style;
    for part in &ns.parts {
        match part.as_str() {
            "number" => out.num_fmt = s.num_fmt.clone(),
            "alignment" => {
                out.h_align = s.h_align.clone();
                out.v_align = s.v_align.clone();
                out.wrap = s.wrap;
                out.indent = s.indent;
                out.rotate = s.rotate;
                out.shrink = s.shrink;
                out.read_order = s.read_order.clone();
            }
            "font" => {
                out.font = s.font.clone();
                out.size = s.size;
                out.bold = s.bold;
                out.italic = s.italic;
                out.underline = s.underline;
                out.underline_kind = s.underline_kind.clone();
                out.vert = s.vert.clone();
                out.strike = s.strike;
                out.color = s.color.clone();
                out.color_theme = s.color_theme.clone();
                out.font_theme = s.font_theme.clone();
            }
            "border" => out.border = s.border.clone(),
            "fill" => {
                out.fill = s.fill.clone();
                out.fill_theme = s.fill_theme.clone();
                out.pattern = s.pattern.clone();
                out.gradient = s.gradient.clone();
            }
            "protection" => {
                out.locked = s.locked;
                out.hidden = s.hidden;
            }
            _ => {}
        }
    }
    out.style_name = if ns.name.eq_ignore_ascii_case("Normal") { None } else { Some(ns.name.clone()) };
    out
}

/// The style a named style is stored with (no cell name, no derived fields).
pub fn clean_style(s: &Style) -> Style {
    Style { style_name: None, ..s.clone() }
}

// ───────────────────────── references after row / column changes

fn shift_ref_text(v: &mut String, home: &str, shift: &Shift) -> bool {
    let body = v.trim_start_matches('=').to_string();
    if let Ok(Expr::Ref(mut r)) = formula::parse(&body) {
        if adjust_ref(&mut r, home, shift) {
            if r.invalid {
                return false;
            }
            *v = formula::print_ref(&r);
        }
    }
    true
}

/// Moves cell positions and range texts of controls, threads, cameras and queries.
pub fn shift_refs(sheet: &mut Sheet, home: &str, shift: &Shift) {
    if sheet.name == home {
        if let Some(ph) = &mut sheet.misc.phonetic {
            ph.cells.retain_mut(|p| match crate::ops::shift_rect(Rect::cell(p.r, p.c), home, shift) {
                Some(x) => {
                    p.r = x.r1;
                    p.c = x.c1;
                    true
                }
                None => false,
            });
        }
    }
    if sheet.misc == SheetMisc::default() || sheet.misc.controls.is_empty() && sheet.misc.threads.is_empty() && sheet.misc.cameras.is_empty() && sheet.misc.queries.is_empty() {
        return;
    }
    let m = &mut sheet.misc;
    for c in &mut m.controls {
        if let Some(l) = &mut c.link {
            if !shift_ref_text(l, home, shift) {
                c.link = None;
            }
        }
        if let Some(l) = &mut c.range {
            if !shift_ref_text(l, home, shift) {
                c.range = None;
            }
        }
    }
    for cam in &mut m.cameras {
        let _ = shift_ref_text(&mut cam.source, home, shift);
    }
    if sheet.name == home {
        m.threads.retain_mut(|t| match crate::ops::shift_rect(Rect::cell(t.r, t.c), home, shift) {
            Some(x) => {
                t.r = x.r1;
                t.c = x.c1;
                true
            }
            None => false,
        });
        for q in &mut m.queries {
            if let Some(x) = crate::ops::shift_rect(Rect::cell(q.r, q.c), home, shift) {
                q.r = x.r1;
                q.c = x.c1;
            }
        }
    }
}

/// Resolves a range text against a sheet: (sheet index, rectangle).
pub fn resolve_range(doc: &Doc, home: usize, text: &str) -> Option<(usize, Rect)> {
    let t = text.trim().trim_start_matches('=');
    let (sheet, addr) = match t.rsplit_once('!') {
        Some((s, a)) => (doc.sheet_index(s.trim_matches('\''))?, a),
        None => (home, t),
    };
    let addr = addr.replace('$', "");
    Rect::parse(&addr).map(|r| (sheet, r))
}

/// A short unique id with a prefix, not used in `taken`.
pub fn new_id(prefix: &str, taken: &[&str]) -> String {
    (1..).map(|n| format!("{prefix}{n}")).find(|id| !taken.contains(&id.as_str())).unwrap_or_default()
}
