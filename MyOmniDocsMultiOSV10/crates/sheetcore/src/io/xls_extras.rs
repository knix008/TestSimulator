//! What a workbook has that BIFF8 cannot say (sparklines, slicers, import queries, tables, the newer functions, more
//! rows than 65,536, colours beyond the 56 of the palette, …), kept in a stream of our own in the compound file.
//! Other programs ignore streams they do not know.
//!
//! What goes in is not a list of features: the finished file is read back by the ordinary reader and compared with
//! the workbook; every part that differs is stored as it really is. A workbook the format can say whole gets no stream.
//!
//! **When the parts are put back.** The stream starts with the SHA-256 of the workbook stream, of the pivot cache
//! streams and of the change history it was written with. On reading, the same sum is made of the file's streams, and the parts are used only
//! when the two are equal. A program that changes anything in the workbook writes a new workbook stream (even when it
//! copies streams it does not know), so the sum no longer fits and the file is read as that program left it: nothing
//! it changed is ever overwritten with what the workbook used to have. The document properties are outside the sum,
//! because they are stored, and may be edited, outside the workbook stream.

use super::xls_lite::{cfb_stream, records, u16_at};
use super::{xls_read, Loaded};
use crate::model::{Cell, Doc, Image, Sheet, Style, Styles};
use crate::value::{ErrKind, Value};
use crate::Workbook;
use serde_json::{json, Map, Value as Json};
use std::collections::{BTreeSet, HashMap};
use std::io::{Read, Write};
use std::sync::Arc;

/// The name of the stream.
pub(crate) const STREAM: &str = "OmniSheetParts";
const MAGIC: &[u8; 8] = b"OMNIPRT1";
/// Pictures and charts keep their place to this many px in the file itself.
const PLACE: f64 = 1.5;

/// The sum of everything in the file that says what the workbook holds.
fn fingerprint(file: &[u8]) -> Option<Vec<u8>> {
    let mut all = cfb_stream(file, &["Workbook"]).ok()?;
    let mut caches = Vec::new();
    for (_, t, d) in records(&all) {
        match t {
            0x00D5 => caches.push(format!("{:04X}", u16_at(d, 0))),
            0x000A => break,
            _ => {}
        }
    }
    for c in caches {
        all.extend_from_slice(&cfb_stream(file, &[&c]).ok()?);
    }
    all.extend(cfb_stream(file, &[super::xls_revisions::LOG]).unwrap_or_default());
    Some(crate::protect::sha256(&all))
}

/// The stream for a workbook and the file written of it; None when the file says everything.
pub(crate) fn make(wb: &Workbook, file: &[u8]) -> Result<Option<Vec<u8>>, String> {
    let (plain, arrays) = xls_read::read_parts(file)?;
    let parts = match differences(&wb.doc, &wb.styles, &plain) {
        Some(p) => p,
        // Formulas mean what they say, not what the older rule makes of them.
        None if crate::links::mark_older(&mut wb.doc.clone(), &arrays) => json!({ "exact": true }),
        None => return Ok(None),
    };
    let sum = fingerprint(file).ok_or("the workbook stream cannot be read back")?;
    let mut out = MAGIC.to_vec();
    out.extend_from_slice(&sum);
    let mut z = flate2::write::ZlibEncoder::new(out, flate2::Compression::default());
    z.write_all(&serde_json::to_vec(&parts).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    z.finish().map(Some).map_err(|e| e.to_string())
}

/// The stream of `file` with the sum of the workbook as it is in there now (the macro host marks the
/// workbook after it was written; nothing the stream speaks of changes by that).
pub(crate) fn resealed(file: &[u8]) -> Option<Vec<u8>> {
    let mut data = cfb_stream(file, &[STREAM]).ok().filter(|d| d.starts_with(MAGIC) && d.len() >= 40)?;
    data[8..40].copy_from_slice(&fingerprint(file)?);
    Some(data)
}

/// Puts the stored parts of `file` back into what was read from it, if the workbook is the one they belong to.
pub(crate) fn restore(file: &[u8], loaded: &mut Loaded) -> bool {
    let Ok(data) = cfb_stream(file, &[STREAM]) else { return false };
    let Some(rest) = data.strip_prefix(MAGIC) else { return false };
    if rest.len() < 32 || fingerprint(file).as_deref() != Some(&rest[..32]) {
        return false;
    }
    let mut text = Vec::new();
    if flate2::read::ZlibDecoder::new(&rest[32..]).take(1 << 30).read_to_end(&mut text).is_err() {
        return false;
    }
    let Ok(parts) = serde_json::from_slice::<Json>(&text) else { return false };
    apply(&parts, loaded);
    true
}

// ───────────────────────── finding what differs

fn to<T: serde::Serialize>(v: &T) -> Json {
    serde_json::to_value(v).unwrap_or(Json::Null)
}

/// The parts of a sheet but its cells, by their names in the page's JSON.
fn fields(s: &Sheet) -> Map<String, Json> {
    let mut plain = s.clone();
    // These carry values for the page in that JSON; here only what they are.
    let (charts, tables, slicers) = (std::mem::take(&mut plain.charts), std::mem::take(&mut plain.tables), std::mem::take(&mut plain.slicers));
    let images = std::mem::take(&mut plain.images);
    let misc = std::mem::take(&mut plain.misc);
    plain.cells.clear();
    let mut m = crate::json::sheet_meta(&[], &plain, &Styles::default());
    for k in ["rows", "cols", "filteredRows", "images", "controls", "threads", "cameras", "queries", "bookMisc", "view", "colStyles", "rowStyles"] {
        m.remove(k);
    }
    m.insert("charts".into(), to(&charts));
    m.insert("tables".into(), to(&tables));
    m.insert("slicers".into(), to(&slicers));
    let misc = crate::misc::SheetMisc { view: misc.view.clone().closed(), ..misc };
    m.insert("misc".into(), to(&misc));
    m.entry("solver").or_insert(Json::Null);
    drop(images); // compared on their own: their data is large
    m
}

fn near(a: &Image, b: &Image) -> bool {
    a.src == b.src && a.extra == b.extra && [(a.x, b.x), (a.y, b.y), (a.w, b.w), (a.h, b.h)].iter().all(|(p, q)| (p - q).abs() <= PLACE)
}

/// The pictures of a sheet, when the file does not have them all in their places; data the file has is referred to.
fn images(a: &Sheet, b: &Sheet) -> Option<Json> {
    if a.images.len() == b.images.len() && a.images.iter().zip(&b.images).all(|(x, y)| near(x, y)) {
        return None;
    }
    let list = a
        .images
        .iter()
        .map(|i| {
            let mut j = to(i);
            if let (Some(k), Some(o)) = (b.images.iter().position(|x| x.src == i.src), j.as_object_mut()) {
                o.insert("src".into(), json!(k));
            }
            j
        })
        .collect();
    Some(Json::Array(list))
}

/// How data of a shape that the file has itself is referred to: its place among the data of the sheet's shapes.
const HAD: &str = "data:#";

/// Calls `f` for every text of a value that is data.
fn each_data(v: &mut Json, f: &mut dyn FnMut(&mut String)) {
    match v {
        Json::String(s) if s.starts_with("data:") => f(s),
        Json::Array(a) => a.iter_mut().for_each(|x| each_data(x, f)),
        Json::Object(m) => m.values_mut().for_each(|x| each_data(x, f)),
        _ => {}
    }
}

fn data_of(shapes: &Json) -> Vec<String> {
    let mut out = Vec::new();
    each_data(&mut shapes.clone(), &mut |s| out.push(s.clone()));
    out
}

fn value_json(v: &Value) -> Json {
    match v {
        Value::Empty => Json::Null,
        Value::Num(n) if n.is_finite() => json!({ "n": n }),
        Value::Num(_) => json!({ "e": ErrKind::Num.text() }),
        Value::Str(s) => json!({ "s": s }),
        Value::Bool(b) => json!({ "b": b }),
        Value::Err(e) => json!({ "e": e.text() }),
    }
}

fn value_of(j: &Json) -> Value {
    if let Some(n) = j.get("n").and_then(Json::as_f64) {
        Value::Num(n)
    } else if let Some(s) = j.get("s").and_then(Json::as_str) {
        Value::Str(s.to_string())
    } else if let Some(b) = j.get("b").and_then(Json::as_bool) {
        Value::Bool(b)
    } else if let Some(e) = j.get("e").and_then(Json::as_str) {
        Value::Err(ErrKind::parse(e).unwrap_or(ErrKind::Value))
    } else {
        Value::Empty
    }
}

/// What is different in a cell.
fn cell(a: &Cell, b: &Cell) -> Map<String, Json> {
    let mut m = Map::new();
    let literal = a.formula.is_none() && b.formula.is_none() && a.value == b.value && a.spill_from.is_none();
    if a.input != b.input && !(literal && !a.input.is_empty() && !b.input.is_empty()) {
        m.insert("i".into(), json!(a.input));
    }
    if a.value != b.value {
        m.insert("v".into(), value_json(&a.value));
    }
    if a.note != b.note {
        m.insert("n".into(), to(&a.note));
    }
    if a.link != b.link {
        m.insert("l".into(), json!(a.link));
    }
    if a.spill_from != b.spill_from {
        m.insert("p".into(), json!(a.spill_from));
    }
    if a.spill_size != b.spill_size {
        m.insert("z".into(), json!(a.spill_size));
    }
    if a.rich != b.rich {
        m.insert("t".into(), a.rich.as_ref().map_or(Json::Null, |r| json!(**r)));
    }
    m
}

/// The styles that have to be stored, in the order they are first used.
#[derive(Default)]
struct Looks<'a> {
    list: Vec<&'a Style>,
    at: HashMap<u32, usize>,
    same: HashMap<(u32, u32), bool>,
}

fn differences(doc: &Doc, styles: &Styles, plain: &Loaded) -> Option<Json> {
    let mut book = Map::new();
    if doc.sheets.len() != plain.doc.sheets.len() {
        return None; // cannot be: every sheet is written
    }
    if doc.names != plain.doc.names {
        book.insert("names".into(), crate::json::names_json(doc));
    }
    if doc.active != plain.doc.active {
        book.insert("active".into(), json!(doc.active));
    }
    if doc.protection != plain.doc.protection {
        book.insert("protection".into(), to(&doc.protection));
    }
    let mut looks = Looks::default();
    let mut sheets = Map::new();
    for (si, (a, b)) in doc.sheets.iter().zip(&plain.doc.sheets).enumerate() {
        let mut m = Map::new();
        let (mut fa, fb) = (fields(a), fields(b));
        // Rows a filter hides come back from the filter; the file only says that they are hidden.
        let hidden: BTreeSet<u32> = b.hidden_rows.difference(&a.filtered_rows).copied().collect();
        if a.hidden_rows == hidden {
            fa.remove("hiddenRows");
        }
        for (k, mut v) in fa {
            if fb.get(&k) != Some(&v) {
                if k == "shapes" {
                    let has = fb.get(&k).map(data_of).unwrap_or_default();
                    each_data(&mut v, &mut |t| {
                        if let Some(i) = has.iter().position(|d| d == t) {
                            *t = format!("{HAD}{i}");
                        }
                    });
                }
                m.insert(k, v);
            }
        }
        if let Some(list) = images(a, b) {
            m.insert("images".into(), list);
        }
        sheet_cells(a, b, styles, &plain.styles, &mut looks, &mut m);
        if !m.is_empty() {
            sheets.insert(si.to_string(), Json::Object(m));
        }
    }
    if !sheets.is_empty() {
        book.insert("sheets".into(), Json::Object(sheets));
    }
    if !looks.list.is_empty() {
        book.insert("styles".into(), Json::Array(looks.list.iter().map(to).collect()));
    }
    (!book.is_empty()).then_some(Json::Object(book))
}

fn sheet_cells<'a>(a: &Sheet, b: &Sheet, sa: &'a Styles, sb: &Styles, looks: &mut Looks<'a>, m: &mut Map<String, Json>) {
    let none = Cell::default();
    let mut cells = Vec::new();
    // Runs of cells with the same style: [style, row, first column, last column].
    let mut runs: Vec<[u32; 4]> = Vec::new();
    for (&(r, c), x) in &a.cells {
        let y = b.cells.get(&(r, c)).unwrap_or(&none);
        let d = cell(x, y);
        if !d.is_empty() {
            cells.push(json!([r, c, d]));
        }
        if !*looks.same.entry((x.style, y.style)).or_insert_with(|| sa.get(x.style) == sb.get(y.style)) {
            let k = *looks.at.entry(x.style).or_insert_with(|| {
                looks.list.push(sa.get(x.style));
                looks.list.len() - 1
            }) as u32;
            match runs.last_mut() {
                Some(l) if l[0] == k && l[1] == r && l[3] + 1 == c => l[3] = c,
                _ => runs.push([k, r, c, c]),
            }
        }
    }
    // Whole columns and rows: [style, first, last].
    for (key, a, b) in [("colLooks", &a.col_styles, &b.col_styles), ("rowLooks", &a.row_styles, &b.row_styles)] {
        let mut runs: Vec<[u32; 3]> = Vec::new();
        for (&at, &x) in a {
            let y = b.get(&at).copied();
            if y.is_some_and(|y| *looks.same.entry((x, y)).or_insert_with(|| sa.get(x) == sb.get(y))) {
                continue;
            }
            let k = *looks.at.entry(x).or_insert_with(|| {
                looks.list.push(sa.get(x));
                looks.list.len() - 1
            }) as u32;
            match runs.last_mut() {
                Some(l) if l[0] == k && l[2] + 1 == at => l[2] = at,
                _ => runs.push([k, at, at]),
            }
        }
        if !runs.is_empty() {
            m.insert(key.into(), json!(runs));
        }
    }
    let gone: Vec<(u32, u32)> = b.cells.iter().filter(|(k, x)| !x.is_blank() && !a.cells.contains_key(k)).map(|(k, _)| *k).collect();
    if !cells.is_empty() {
        m.insert("cells".into(), Json::Array(cells));
    }
    if !runs.is_empty() {
        m.insert("looks".into(), json!(runs));
    }
    if !gone.is_empty() {
        m.insert("gone".into(), json!(gone));
    }
}

// ───────────────────────── putting it back

fn apply(parts: &Json, loaded: &mut Loaded) {
    let Loaded { doc, styles } = loaded;
    if let Some(a) = parts.get("names").and_then(Json::as_array) {
        doc.names = a.iter().filter_map(crate::json::name_from).collect();
    }
    if let Some(a) = parts.get("active").and_then(Json::as_u64) {
        doc.active = (a as usize).min(doc.sheets.len() - 1);
    }
    if let Some(p) = parts.get("protection") {
        doc.protection = serde_json::from_value(p.clone()).ok();
    }
    let list = parts.get("styles").and_then(Json::as_array);
    let looks: Vec<u32> = list.into_iter().flatten().map(|s| styles.add(serde_json::from_value(s.clone()).unwrap_or_default())).collect();
    for (si, j) in parts.get("sheets").and_then(Json::as_object).into_iter().flatten() {
        let Some(si) = si.parse::<usize>().ok().filter(|i| *i < doc.sheets.len()) else { continue };
        let s = doc.sheet_mut(si);
        put_fields(j, s);
        put_cells(j, s, &looks);
        for r in &s.conditional {
            crate::ops::register_rule_style(styles, r);
        }
    }
}

/// The sheet anew from what was read with the stored parts laid over it.
fn put_fields(j: &Json, s: &mut Sheet) {
    let Some(stored) = j.as_object() else { return };
    let mut all = fields(s);
    let had = if stored.contains_key("shapes") { all.get("shapes").map(data_of).unwrap_or_default() } else { Vec::new() };
    all.extend(stored.iter().filter(|(k, _)| !matches!(k.as_str(), "cells" | "looks" | "gone" | "colLooks" | "rowLooks")).map(|(k, v)| (k.clone(), v.clone())));
    if let Some(shapes) = all.get_mut("shapes").filter(|_| !had.is_empty()) {
        each_data(shapes, &mut |t| {
            if let Some(d) = t.strip_prefix(HAD).and_then(|k| had.get(k.parse::<usize>().ok()?)) {
                *t = d.clone();
            }
        });
    }
    if let Some(Json::Object(misc)) = all.remove("misc") {
        all.extend(misc);
    }
    if let Some(list) = all.get_mut("images").and_then(Json::as_array_mut) {
        for o in list.iter_mut().filter_map(Json::as_object_mut) {
            if let Some(i) = o.get("src").and_then(Json::as_u64).and_then(|k| s.images.get(k as usize)) {
                o.insert("src".into(), json!(i.src));
            }
        }
    }
    let mut n = crate::json::sheet_fields(&Json::Object(all));
    if !stored.contains_key("images") {
        n.images = std::mem::take(&mut s.images);
    }
    n.cells = std::mem::take(&mut s.cells);
    n.col_styles = std::mem::take(&mut s.col_styles);
    n.row_styles = std::mem::take(&mut s.row_styles);
    n.filtered_rows = std::mem::take(&mut s.filtered_rows);
    *s = n;
}

fn put_cells(j: &Json, s: &mut Sheet, looks: &[u32]) {
    fn at(v: &Json) -> Option<(u32, u32)> {
        Some((u32::try_from(v.get(0)?.as_u64()?).ok()?, u32::try_from(v.get(1)?.as_u64()?).ok()?))
    }
    let list = |k: &str| j.get(k).and_then(Json::as_array).into_iter().flatten();
    for k in list("gone").filter_map(at) {
        s.cells.remove(&k);
    }
    for e in list("cells") {
        let (Some((r, c)), Some(d)) = (at(e), e.get(2)) else { continue };
        let x = s.cell_mut(r, c);
        if let Some(i) = d.get("i").and_then(Json::as_str) {
            x.input = i.to_string();
            x.formula = i.strip_prefix('=').and_then(|f| crate::formula::parse(f).ok()).map(Arc::new);
        }
        if let Some(v) = d.get("v") {
            x.value = value_of(v);
        }
        if let Some(n) = d.get("n") {
            x.note = serde_json::from_value(n.clone()).ok();
        }
        if let Some(l) = d.get("l") {
            x.link = l.as_str().map(String::from);
        }
        if let Some(p) = d.get("p") {
            x.spill_from = at(p);
        }
        if let Some(t) = d.get("t") {
            x.rich = serde_json::from_value::<Vec<crate::looks::Run>>(t.clone()).ok().map(Arc::new);
        }
        if let Some(p) = d.get("z") {
            x.spill_size = at(p);
        }
    }
    for (key, lines, end) in [("colLooks", &mut s.col_styles, crate::addr::MAX_COLS), ("rowLooks", &mut s.row_styles, crate::addr::MAX_ROWS)] {
        for l in list(key) {
            let n: Vec<u32> = l.as_array().into_iter().flatten().filter_map(|v| v.as_u64().map(|x| x as u32)).collect();
            let (&[k, first, last], true) = (&n[..], n.len() == 3) else { continue };
            let Some(&style) = looks.get(k as usize) else { continue };
            lines.extend((first..=last.min(end - 1)).map(|i| (i, style)));
        }
    }
    for l in list("looks") {
        let n: Vec<u32> = l.as_array().into_iter().flatten().filter_map(|v| v.as_u64().map(|x| x as u32)).collect();
        let (&[k, r, c1, c2], true) = (&n[..], n.len() == 4) else { continue };
        let Some(&style) = looks.get(k as usize) else { continue };
        for c in c1..=c2.min(c1.saturating_add(20_000)) {
            s.cell_mut(r, c).style = style;
        }
    }
}
