//! Drawing shapes on sheets: shapes, text boxes, lines, pictures in groups, diagrams, equations, ink
//! and decorative text. They are the presentation's elements (points, 72 an inch) with what a sheet
//! adds: how they follow the cells, and a cell their text shows.
//!
//! Everything that floats over the cells (also charts, pictures and slicers) moves with them here.

use crate::model::{Doc, Image, Sheet};
use crate::Workbook;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value as Json};
use slidecore::model::{El, Para, Run, TextBody};
use std::collections::{BTreeMap, BTreeSet};

/// Points a pixel (96 an inch).
pub const PT: f64 = 0.75;

/// How the link of a shape or picture begins when a click runs a macro.
pub const MACRO: &str = "#macro=";

fn is_zero(v: &f64) -> bool {
    *v == 0.0
}
fn is_false(v: &bool) -> bool {
    !*v
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Shape {
    /// The element; its box is in points from the sheet's top left corner.
    #[serde(flatten)]
    pub el: El,
    /// "" moves and sizes with the cells, "oneCell" only moves, "absolute" stays.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub anchor: String,
    /// The cell whose content is the text ("=Sheet1!$A$1").
    #[serde(skip_serializing_if = "String::is_empty")]
    pub text_link: String,
    /// Order over the cells among shapes and pictures (equal: pictures first, then list order).
    #[serde(skip_serializing_if = "is_zero")]
    pub z: f64,
    /// Not printed.
    #[serde(skip_serializing_if = "is_false")]
    pub no_print: bool,
    /// May be changed while the sheet is protected.
    #[serde(skip_serializing_if = "is_false")]
    pub unlocked: bool,
}

fn r2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// Pictures in cells as pictures over them, for a format that has none in cells. None when there are none.
pub fn float_cell_pictures(sheets: &[std::sync::Arc<Sheet>]) -> Option<Vec<std::sync::Arc<Sheet>>> {
    use crate::value::{image_parts, Value};
    let picture = |c: &crate::model::Cell| match &c.value {
        Value::Str(t) if c.formula.is_none() => image_parts(t).filter(|p| p.src.starts_with("data:")),
        _ => None,
    };
    if !sheets.iter().any(|s| s.cells.values().any(|c| picture(c).is_some())) {
        return None;
    }
    let one = |s: &std::sync::Arc<Sheet>| {
        let mut s = (**s).clone();
        let grid = Grid::of(&s);
        let found: Vec<_> = s.cells.iter().filter_map(|(at, c)| Some((*at, picture(c)?))).collect();
        for ((r, c), p) in found {
            let m = s.merges.iter().find(|m| m.r1 == r && m.c1 == c).copied();
            let (r2, c2) = m.map_or((r, c), |m| (m.r2, m.c2));
            let (x, y) = (grid.cols().start(c), grid.rows().start(r));
            let (w, h) = (grid.cols().start(c2 + 1) - x, grid.rows().start(r2 + 1) - y);
            // Fitted into the cell, in its middle.
            let (w, h) = ((w - 2.0).max(1.0), (h - 2.0).max(1.0));
            let size = crate::util::parse_data_url(&p.src).and_then(|(_, b)| slidecore::odp::image_size(&b)).filter(|s| p.sizing != 1 && s.0 > 0 && s.1 > 0);
            let (iw, ih) = size.map_or((w, h), |(iw, ih)| {
                let k = (w / iw as f64).min(h / ih as f64);
                (iw as f64 * k, ih as f64 * k)
            });
            let mut extra = serde_json::Map::new();
            extra.insert("alt".into(), json!(p.alt));
            let n = s.images.len() + 1;
            s.images.push(Image { id: format!("cell{n}"), src: p.src, x: self::r2(x + 1.0 + (w - iw) / 2.0), y: self::r2(y + 1.0 + (h - ih) / 2.0), w: self::r2(iw), h: self::r2(ih), extra });
            if let Some(cell) = s.cells.get_mut(&(r, c)) {
                cell.input.clear();
                cell.value = Value::Empty;
            }
        }
        std::sync::Arc::new(s)
    };
    Some(sheets.iter().map(one).collect())
}

// ───────────────────────── pictures as elements

/// A picture of the sheet as an element (its adjustments are in `extra` under the element's names).
pub fn image_el(im: &Image) -> El {
    let mut m = im.extra.clone();
    m.retain(|k, _| !matches!(k.as_str(), "anchor" | "z" | "noPrint" | "unlocked"));
    m.insert("id".into(), json!(im.id));
    m.insert("type".into(), json!("image"));
    for (k, v) in [("x", im.x), ("y", im.y), ("w", im.w), ("h", im.h)] {
        m.insert(k.into(), json!(v * PT));
    }
    m.insert("src".into(), json!(im.src));
    let mut el: El = serde_json::from_value(Json::Object(m)).unwrap_or_else(|_| El { id: im.id.clone(), src: Some(im.src.clone()), ..El::new("image", im.x * PT, im.y * PT, im.w * PT, im.h * PT) });
    if el.name.is_empty() {
        el.name = if im.id.is_empty() { "Picture".into() } else { im.id.clone() };
    }
    el
}

/// A picture element read from a file as a picture of the sheet (`anchor` as in `Shape`).
pub fn image_of(el: &El, id: String, anchor: &str) -> Image {
    let mut extra = match serde_json::to_value(el) {
        Ok(Json::Object(m)) => m,
        _ => Map::new(),
    };
    extra.retain(|k, v| !matches!(k.as_str(), "id" | "type" | "x" | "y" | "w" | "h" | "src" | "placeholder" | "anim") && !v.is_null());
    // A name the program made up.
    let made_up = el.name == id || el.name == "Picture" || el.name.strip_prefix('i').is_some_and(|n| n.parse::<u32>().is_ok()) || el.name.strip_prefix("Picture ").is_some_and(|n| n.parse::<u32>().is_ok());
    if made_up {
        extra.remove("name");
    }
    if anchor != "oneCell" {
        extra.insert("anchor".into(), json!(if anchor.is_empty() { "twoCell" } else { anchor }));
    }
    Image { id, x: r2(el.x / PT), y: r2(el.y / PT), w: r2(el.w / PT), h: r2(el.h / PT), src: el.src.clone().unwrap_or_default(), extra }
}

/// How a picture follows the cells, as `Shape::anchor` says it (pictures only move by default).
pub fn image_anchor(im: &Image) -> &str {
    match im.extra.get("anchor").and_then(Json::as_str) {
        Some("twoCell") => "",
        Some("absolute") => "absolute",
        _ => "oneCell",
    }
}

/// Pictures and shapes in the order they are drawn.
pub fn stack(sheet: &Sheet) -> Vec<Shape> {
    let mut v: Vec<Shape> = sheet
        .images
        .iter()
        .map(|im| Shape {
            el: image_el(im),
            anchor: image_anchor(im).to_string(),
            z: im.extra.get("z").and_then(Json::as_f64).unwrap_or(0.0),
            no_print: im.extra.get("noPrint").and_then(Json::as_bool).unwrap_or(false),
            unlocked: im.extra.get("unlocked").and_then(Json::as_bool).unwrap_or(false),
            ..Default::default()
        })
        .chain(sheet.shapes.iter().cloned())
        .collect();
    v.sort_by(|a, b| a.z.total_cmp(&b.z));
    v
}

/// Puts objects read from a file (in their order) on the sheet: pictures and shapes apart, with their
/// order kept when they are mixed.
pub fn unstack(sheet: &mut Sheet, list: Vec<Shape>) {
    let mixed = list.iter().skip_while(|s| s.el.kind == "image").any(|s| s.el.kind == "image");
    let mut ids = BTreeSet::new();
    let mut renamed: BTreeMap<String, String> = BTreeMap::new();
    let mut n = sheet.images.len();
    for (i, mut s) in list.into_iter().enumerate() {
        let z = if mixed { i as f64 } else { 0.0 };
        if s.el.kind == "image" {
            n += 1;
            let id = format!("i{n}");
            renamed.insert(s.el.id.clone(), id.clone());
            let mut im = image_of(&s.el, id, &s.anchor);
            for (k, v) in [("z", json!(z)), ("noPrint", json!(s.no_print)), ("unlocked", json!(s.unlocked))] {
                if v != json!(0.0) && v != json!(false) {
                    im.extra.insert(k.into(), v);
                }
            }
            sheet.images.push(im);
            continue;
        }
        s.z = z;
        s.el.walk_mut(&mut |e| {
            while e.id.is_empty() || !ids.insert(e.id.clone()) {
                e.id = format!("s{}", ids.len() + 1);
            }
        });
        sheet.shapes.push(s);
    }
    for s in &mut sheet.shapes {
        s.el.walk_mut(&mut |e| {
            for g in e.conn.iter_mut().flat_map(|c| [&mut c.start, &mut c.end]).flatten() {
                if let Some(id) = renamed.get(&g.id) {
                    g.id = id.clone();
                }
            }
        });
    }
}

// ───────────────────────── following the cells

/// The sizes of a sheet's rows and columns at one moment.
#[derive(Clone, PartialEq)]
pub struct Grid {
    cols: Axis,
    rows: Axis,
}

#[derive(Clone, PartialEq)]
pub struct Axis {
    default: f64,
    /// Sizes other than the default (hidden ones are 0).
    other: BTreeMap<u32, f64>,
    max: u32,
}

impl Axis {
    /// Where line `i` starts.
    pub fn start(&self, i: u32) -> f64 {
        i as f64 * self.default + self.other.range(..i).map(|(_, v)| v - self.default).sum::<f64>()
    }
    pub fn size(&self, i: u32) -> f64 {
        self.other.get(&i).copied().unwrap_or(self.default)
    }
    /// The line at `px` and how far into it (the last line of no size before it does not count).
    pub fn locate(&self, px: f64) -> (u32, f64) {
        let mut at = 0.0;
        let mut i = 0;
        for (&k, &v) in &self.other {
            if self.default > 0.0 {
                let n = ((px - at) / self.default).floor();
                if n < (k - i) as f64 {
                    let n = n.max(0.0) as u32;
                    return ((i + n).min(self.max - 1), (px - at - n as f64 * self.default).max(0.0));
                }
                at += (k - i) as f64 * self.default;
            }
            if px < at + v {
                return (k, (px - at).max(0.0));
            }
            at += v;
            i = k + 1;
        }
        if self.default <= 0.0 {
            return (i.min(self.max - 1), 0.0);
        }
        let n = ((px - at) / self.default).floor().clamp(0.0, (self.max - i.min(self.max - 1)) as f64) as u32;
        ((i + n).min(self.max - 1), (px - at - n as f64 * self.default).max(0.0))
    }
}

impl Grid {
    pub fn of(s: &Sheet) -> Grid {
        let axis = |default: f64, sizes: &BTreeMap<u32, f64>, hidden: &mut dyn Iterator<Item = &u32>, max: u32| {
            let mut other = sizes.clone();
            for &h in hidden {
                other.insert(h, 0.0);
            }
            other.retain(|k, v| *v != default && *k < max);
            Axis { default, other, max }
        };
        Grid {
            cols: axis(s.default_col_width, &s.col_widths, &mut s.hidden_cols.iter(), crate::addr::MAX_COLS),
            rows: axis(s.default_row_height, &s.row_heights, &mut s.hidden_rows.iter().chain(&s.filtered_rows), crate::addr::MAX_ROWS),
        }
    }
    pub fn cols(&self) -> &Axis {
        &self.cols
    }
    pub fn rows(&self) -> &Axis {
        &self.rows
    }
}

/// Rows or columns put in (n > 0) or taken out (n < 0) at `at`.
#[derive(Clone, Copy)]
pub struct Change {
    pub rows: bool,
    pub at: u32,
    pub n: i64,
}

/// Where a point of the old axis is on the new one.
fn moved(old: &Axis, new: &Axis, px: f64, change: Option<(u32, i64)>) -> f64 {
    let (i, off) = old.locate(px);
    let (i, off) = match change {
        Some((at, n)) if n > 0 && i >= at => (i as i64 + n, off),
        Some((at, n)) if n < 0 && i >= at => {
            if (i as i64) < at as i64 - n {
                (at as i64, 0.0)
            } else {
                (i as i64 + n, off)
            }
        }
        _ => (i as i64, off),
    };
    let i = i.clamp(0, new.max as i64 - 1) as u32;
    // Into a line by the same length, or to its end when it is shorter now.
    new.start(i) + off.min(new.size(i))
}

/// True when the sheet has anything over its cells.
pub fn has_objects(s: &Sheet) -> bool {
    !s.charts.is_empty() || !s.images.is_empty() || !s.shapes.is_empty() || !s.slicers.is_empty() || !s.misc.cameras.is_empty() || !s.misc.controls.is_empty()
}

/// Moves (and sizes) everything over the cells after the rows or columns changed from `old`.
pub fn follow(sheet: &mut Sheet, old: &Grid, change: Option<Change>) {
    follow_in(sheet, old, change, None);
}

/// The same when only the lines `band` of the other direction moved (cells inserted or deleted in a part of
/// the sheet): what lies wholly in them follows, the rest stays.
pub fn follow_in(sheet: &mut Sheet, old: &Grid, change: Option<Change>, band: Option<(u32, u32)>) {
    let new = Grid::of(sheet);
    if *old == new && change.is_none() {
        return;
    }
    let cc = change.filter(|c| !c.rows).map(|c| (c.at, c.n));
    let rc = change.filter(|c| c.rows).map(|c| (c.at, c.n));
    // → false: the cells under it are all gone.
    let place = |x: &mut f64, y: &mut f64, w: &mut f64, h: &mut f64, anchor: &str| -> bool {
        if anchor == "absolute" {
            return true;
        }
        if let (Some((lo, hi)), Some(c)) = (band, change) {
            let (axis, at, size) = if c.rows { (&old.cols, *x, *w) } else { (&old.rows, *y, *h) };
            if axis.locate(at).0 < lo || axis.locate((at + size - 0.01).max(at)).0 > hi {
                return true;
            }
        }
        let (x1, y1) = (moved(&old.cols, &new.cols, *x, cc), moved(&old.rows, &new.rows, *y, rc));
        if anchor == "oneCell" {
            (*x, *y) = (r2(x1), r2(y1));
            return true;
        }
        let (x2, y2) = (moved(&old.cols, &new.cols, *x + *w, cc), moved(&old.rows, &new.rows, *y + *h, rc));
        let gone = change.is_some_and(|c| c.n < 0) && ((*w > 1.0 && x2 - x1 < 0.5) || (*h > 1.0 && y2 - y1 < 0.5));
        (*x, *y, *w, *h) = (r2(x1), r2(y1), r2((x2 - x1).max(0.0)), r2((y2 - y1).max(0.0)));
        !gone
    };
    let anchor_of = |extra: &Map<String, Json>, d: &'static str| match extra.get("anchor").and_then(Json::as_str) {
        Some("absolute") => "absolute",
        Some("oneCell") => "oneCell",
        Some("twoCell") => "",
        _ => d,
    };
    sheet.charts.retain_mut(|c| {
        let a = anchor_of(&c.extra, "");
        place(&mut c.x, &mut c.y, &mut c.w, &mut c.h, a)
    });
    sheet.images.retain_mut(|i| {
        let a = anchor_of(&i.extra, "oneCell");
        place(&mut i.x, &mut i.y, &mut i.w, &mut i.h, a)
    });
    for s in &mut sheet.slicers {
        place(&mut s.x, &mut s.y, &mut s.w, &mut s.h, "oneCell");
    }
    for c in &mut sheet.misc.cameras {
        place(&mut c.x, &mut c.y, &mut c.w, &mut c.h, "oneCell");
    }
    for c in &mut sheet.misc.controls {
        place(&mut c.x, &mut c.y, &mut c.w, &mut c.h, "oneCell");
    }
    sheet.shapes.retain_mut(|s| {
        let (mut x, mut y, mut w, mut h) = cell_box(&s.el);
        let was = (x, y, w, h);
        // A line may have no width or height: that is not a deleted one.
        if !place(&mut x, &mut y, &mut w, &mut h, &s.anchor) {
            return false;
        }
        if (x, y, w, h) != was {
            set_cell_box(&mut s.el, (x, y, w, h));
        }
        true
    });
}

/// The boxes (px) of everything over the cells that prints.
pub fn printed_boxes(s: &Sheet) -> Vec<(f64, f64, f64, f64)> {
    let off = |m: &Map<String, Json>| m.get("noPrint").and_then(Json::as_bool).unwrap_or(false);
    let mut v: Vec<_> = s.charts.iter().filter(|c| !off(&c.extra)).map(|c| (c.x, c.y, c.w, c.h)).collect();
    v.extend(s.images.iter().filter(|i| !off(&i.extra)).map(|i| (i.x, i.y, i.w, i.h)));
    v.extend(s.slicers.iter().map(|o| (o.x, o.y, o.w, o.h)));
    v.extend(s.misc.cameras.iter().map(|o| (o.x, o.y, o.w, o.h)));
    v.extend(s.shapes.iter().filter(|s| !s.no_print).map(|s| cell_box(&s.el)));
    v
}

/// Whether an element is turned so far that its anchor is the box turned a quarter.
fn turned(rot: f64) -> bool {
    let r = rot.rem_euclid(180.0);
    (45.0..135.0).contains(&r)
}

/// The box a shape holds on to the cells with, in px: its own, or — turned on its side — the box turned a quarter.
pub fn cell_box(el: &El) -> (f64, f64, f64, f64) {
    let (x, y, w, h) = (el.x / PT, el.y / PT, el.w / PT, el.h / PT);
    if turned(el.rot) {
        (x + w / 2.0 - h / 2.0, y + h / 2.0 - w / 2.0, h, w)
    } else {
        (x, y, w, h)
    }
}

/// Puts the shape into that box (a group with everything in it).
pub fn set_cell_box(el: &mut El, b: (f64, f64, f64, f64)) {
    let (mut x, mut y, mut w, mut h) = b;
    if turned(el.rot) {
        (x, y, w, h) = (x + w / 2.0 - h / 2.0, y + h / 2.0 - w / 2.0, h, w);
    }
    let to = [x * PT, y * PT, w * PT, h * PT];
    if !el.children.is_empty() {
        let (kx, ky) = (if el.w > 0.01 { to[2] / el.w } else { 1.0 }, if el.h > 0.01 { to[3] / el.h } else { 1.0 });
        let from = (el.x, el.y);
        for c in &mut el.children {
            c.walk_mut(&mut |e| {
                (e.x, e.y, e.w, e.h) = (r2(to[0] + (e.x - from.0) * kx), r2(to[1] + (e.y - from.1) * ky), r2(e.w * kx), r2(e.h * ky));
            });
        }
    }
    (el.x, el.y, el.w, el.h) = (r2(to[0]), r2(to[1]), r2(to[2]), r2(to[3]));
}

// ───────────────────────── ops

/// { op: "shapes", sheet, set: [shape…], remove: [id…], order: [id…] }: shapes put in (or over the one with
/// the same id), taken out, and the order of the list.
pub fn apply_op(sheet: &mut Sheet, op: &Json) -> Result<(), String> {
    let ids = |k: &str| -> Vec<String> { op.get(k).and_then(Json::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default() };
    for v in op.get("set").and_then(Json::as_array).into_iter().flatten() {
        let s: Shape = serde_json::from_value(v.clone()).map_err(|e| format!("bad shape: {e}"))?;
        if s.el.id.is_empty() {
            return Err("bad shape: no id".into());
        }
        match sheet.shapes.iter_mut().find(|x| x.el.id == s.el.id) {
            Some(x) => *x = s,
            None => sheet.shapes.push(s),
        }
    }
    let gone = ids("remove");
    sheet.shapes.retain(|s| !gone.contains(&s.el.id));
    let order = ids("order");
    if !order.is_empty() {
        sheet.shapes.sort_by_key(|s| order.iter().position(|id| *id == s.el.id).unwrap_or(usize::MAX));
    }
    Ok(())
}

/// Whether the shapes an op touches may all be changed on a protected sheet.
pub fn all_unlocked(sheet: &Sheet, op: &Json) -> bool {
    let free = |id: Option<&str>| id.is_some_and(|id| sheet.shapes.iter().any(|s| s.el.id == id && s.unlocked));
    let set = op.get("set").and_then(Json::as_array);
    let gone = op.get("remove").and_then(Json::as_array);
    set.into_iter().flatten().all(|v| free(v.get("id").and_then(Json::as_str))) && gone.into_iter().flatten().all(|v| free(v.as_str())) && set.is_some_and(|s| !s.is_empty())
}

// ───────────────────────── text from a cell

/// What the linked cell shows.
pub fn link_text(wb: &Workbook, si: usize, link: &str) -> Option<String> {
    let (s, r) = crate::pivot::resolve(&wb.doc, si, link.trim_start_matches('='))?;
    Some(wb.display(s, r.r1, r.c1))
}

/// A shape with the linked cell's text in its first run's look.
pub fn with_link_text(wb: &Workbook, si: usize, s: &Shape) -> El {
    let mut el = s.el.clone();
    if s.text_link.is_empty() {
        return el;
    }
    let Some(text) = link_text(wb, si, &s.text_link) else { return el };
    let mut body = el.text.take().unwrap_or_else(|| TextBody { v_align: "middle".into(), ..Default::default() });
    let mut para = body.paragraphs.first().cloned().unwrap_or_else(|| Para { align: "center".into(), ..Default::default() });
    let run = para.runs.first().cloned().unwrap_or_else(|| Run { size: 11.0, ..Default::default() });
    para.runs = vec![Run { text, link: None, ..run }];
    body.paragraphs = vec![para];
    el.text = Some(body);
    el
}

/// The sheet theme as the presentation's (scheme colours and fonts of shapes).
pub fn slide_theme(doc: &Doc) -> slidecore::model::Theme {
    let mut t = slidecore::themes::default_theme();
    let own = crate::misc::book(doc).and_then(|b| b.theme.clone()).unwrap_or_else(crate::misc::gallery::default_theme);
    // The workbook's list has the light colours first.
    for (slot, c) in ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"].iter().zip(&own.colors) {
        t.colors.set(slot, c.clone());
    }
    (t.fonts.major, t.fonts.major_latin) = (own.major.clone(), own.major.clone());
    (t.fonts.minor, t.fonts.minor_latin) = (own.minor.clone(), own.minor.clone());
    t
}

#[cfg(test)]
#[path = "shapes_tests.rs"]
pub(crate) mod tests;
