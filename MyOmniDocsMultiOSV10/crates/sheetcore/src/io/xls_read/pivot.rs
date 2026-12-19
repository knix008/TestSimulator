//! Reads the pivot tables of a workbook: their views on the sheets and the sources they summarise.

use super::{area_of, chars_at, decode, Fctx, NameRec};
use crate::addr::Rect;
use crate::dates;
use crate::io::xls_lite::{cfb_stream, err_of, f64_at, records, u16_at};
use crate::io::xlsx::abs_ref;
use crate::model::{Doc, Pivot, PivotFilter, PivotValue};
use crate::pivot::item_text;
use crate::value::Value;

type Rec<'a> = (usize, u16, &'a [u8]);

/// The data values standing as a field of their own on an axis.
const DATA_FIELD: u16 = 0xFFFE;

/// Where the data of a cache comes from.
struct Source {
    /// As the pivot table names it.
    text: String,
    fields: Vec<Field>,
}

struct Field {
    name: String,
    /// The texts of its items.
    items: Vec<String>,
}

/// A text with a 16-bit length, and where it ends.
fn xl_text(d: &[u8], at: usize) -> (String, usize) {
    let (n, wide) = (u16_at(d, at) as usize, d.get(at + 2).copied().unwrap_or(0) & 1 != 0);
    (chars_at(d, at + 3, n, wide), at + 3 + if wide { n * 2 } else { n })
}

/// The fields of a cache stream.
fn fields(stream: &[u8]) -> Vec<Field> {
    let mut out: Vec<Field> = Vec::new();
    for (_, t, d) in records(stream) {
        let item = match t {
            0x00C7 => {
                out.push(Field { name: xl_text(d, 14).0, items: Vec::new() });
                continue;
            }
            0x00C8 | 0x000A => break, // the records follow
            0x00C9 => Value::Num(f64_at(d, 0)),
            0x00CA => Value::Bool(u16_at(d, 0) != 0),
            0x00CB => Value::Err(err_of(d.first().copied().unwrap_or(0))),
            0x00CC => Value::Num(u16_at(d, 0) as i16 as f64),
            0x00CD => Value::Str(xl_text(d, 0).0),
            0x00CE => {
                let b = |i: usize| d.get(i).copied().unwrap_or(0) as f64;
                let (y, m, day) = (u16_at(d, 0) as i64, u16_at(d, 2) as i64, b(4) as i64);
                let date = if day == 0 { 0.0 } else { dates::serial(y, m, day).unwrap_or(0.0) };
                Value::Num(date + (b(5) * 3600.0 + b(6) * 60.0 + b(7)) / 86400.0)
            }
            0x00CF => Value::Empty,
            _ => continue,
        };
        if let Some(f) = out.last_mut() {
            f.items.push(item_text(&item));
        }
    }
    out
}

/// The sources listed in the globals (None: not cells of this workbook).
fn sources(file: &[u8], globals: &[Rec], names: &[NameRec], fx: &Fctx) -> Vec<Option<Source>> {
    let mut out: Vec<Source> = Vec::new();
    for &(_, t, d) in globals {
        match t {
            0x00D5 => {
                let stream = cfb_stream(file, &[&format!("{:04X}", u16_at(d, 0))]).unwrap_or_default();
                out.push(Source { text: String::new(), fields: fields(&stream) });
            }
            0x0051 => {
                let Some(s) = out.last_mut() else { continue };
                let (name, _) = xl_text(d, 6);
                let b = |i: usize| d.get(i).copied().unwrap_or(0) as u32;
                let r = Rect::new(u16_at(d, 0) as u32, b(4), u16_at(d, 2) as u32, b(5));
                // "This workbook" and the sheet; a path or another file starts differently.
                if let Some(sheet) = name.strip_prefix('\u{2}') {
                    s.text = abs_ref(sheet, &r);
                }
            }
            0x0052 => {
                // A named range of this workbook (no file name follows).
                let Some(s) = out.last_mut() else { continue };
                let (name, end) = xl_text(d, 0);
                let named = names.iter().find(|n| n.name.eq_ignore_ascii_case(&name) && area_of(&n.rgce, fx).is_some());
                if let (Some(n), 0) = (named, u16_at(d, end)) {
                    s.text = decode(&n.rgce, &[], (0, 0), fx).unwrap_or_default();
                }
            }
            _ => {}
        }
    }
    out.into_iter().map(|s| Some(s).filter(|s| !s.text.is_empty())).collect()
}

fn function(n: u16) -> Option<&'static str> {
    ["sum", "count", "average", "max", "min", "product", "countNums", "stdDev", "stdDevp", "var", "varp"].get(n as usize).copied()
}

/// Puts the pivot tables of every sheet back; `sheets` gives the records of each.
pub(super) fn read(file: &[u8], globals: &[Rec], sheets: &[&[Rec]], names: &[NameRec], fx: &Fctx, doc: &mut Doc) {
    if sheets.iter().all(|s| s.iter().all(|r| r.1 != 0x00B0)) {
        return;
    }
    let sources = sources(file, globals, names, fx);
    let mut n = 0;
    for (si, recs) in sheets.iter().enumerate() {
        let mut at = 0;
        while let Some(k) = recs[at..].iter().position(|r| r.1 == 0x00B0).map(|k| at + k) {
            let end = recs[k + 1..].iter().position(|r| r.1 == 0x00B0).map_or(recs.len(), |e| k + 1 + e);
            at = end;
            let Some(mut p) = view(&recs[k..end], &sources) else { continue };
            // Every field must be a column of the cells: grouped and calculated fields are not.
            let Ok(src) = crate::pivot::source(doc, si, &p.source) else { continue };
            let mut used = p.rows.iter().chain(&p.cols).chain(p.values.iter().map(|v| &v.field)).chain(p.filters.iter().map(|f| &f.field));
            if !used.all(|f| src.fields.contains(f)) {
                continue;
            }
            n += 1;
            p.id = format!("pivot{n}");
            doc.sheet_mut(si).pivots.push(p);
        }
    }
}

/// A field of a view.
struct Seen {
    name: String,
    /// The text of each item, and whether it is hidden.
    items: Vec<(Option<String>, bool)>,
    subtotal: bool,
}

impl Seen {
    /// The items shown, when some are hidden.
    fn shown(&self) -> Option<Vec<String>> {
        self.items.iter().any(|i| i.1).then(|| self.items.iter().filter(|i| !i.1).filter_map(|i| i.0.clone()).collect())
    }
}

/// One pivot table from its SXVIEW record and those after it. None for layouts the page does not have.
fn view(recs: &[Rec], sources: &[Option<Source>]) -> Option<Pivot> {
    let d = recs[0].2;
    let w = |i: usize| u16_at(d, i);
    let wide = |d: &[u8], i: usize| d.get(i).copied().unwrap_or(0) & 1 != 0;
    let source = sources.get(w(14) as usize)?.as_ref()?;
    let (row_count, col_count, page_count, flags) = (w(24), w(26), w(28), w(36));
    let mut fields: Vec<Seen> = Vec::new();
    let mut axes: Vec<Vec<u16>> = Vec::new();
    let mut pages: Vec<(u16, u16)> = Vec::new();
    let mut values: Vec<(u16, &str, String)> = Vec::new();
    for &(_, t, d) in &recs[1..] {
        match t {
            0x00B1 => {
                let n = u16_at(d, 8);
                let name = match source.fields.get(fields.len()) {
                    Some(f) if !f.name.is_empty() => f.name.clone(),
                    _ if n != 0xFFFF => chars_at(d, 11, n as usize, wide(d, 10)),
                    _ => String::new(),
                };
                fields.push(Seen { name, items: Vec::new(), subtotal: u16_at(d, 4) & 1 != 0 });
            }
            0x00B2 if u16_at(d, 0) == 0 => {
                let field = fields.len().checked_sub(1)?;
                let text = source.fields.get(field).and_then(|f| f.items.get(u16_at(d, 4) as usize)).cloned();
                fields[field].items.push((text, u16_at(d, 2) & 1 != 0));
            }
            0x00B4 => axes.push(d.chunks_exact(2).map(|c| u16_at(c, 0)).collect()),
            0x00B6 => pages.extend(d.chunks_exact(6).map(|c| (u16_at(c, 0), u16_at(c, 2)))),
            0x00C5 => {
                let n = u16_at(d, 12);
                let caption = if n == 0xFFFF { String::new() } else { chars_at(d, 15, n as usize, wide(d, 14)) };
                values.push((u16_at(d, 0), function(u16_at(d, 2))?, caption));
            }
            _ => {}
        }
    }
    let mut axes = axes.into_iter();
    let mut take = |n: u16| if n > 0 { axes.next().unwrap_or_default() } else { Vec::new() };
    let (rows, cols) = (take(row_count), take(col_count));
    if values.len() > 1 && cols.last() != Some(&DATA_FIELD) {
        return None; // the values stand under one another, or outside the columns
    }
    let names = |list: &[u16]| -> Option<Vec<String>> { list.iter().filter(|f| **f != DATA_FIELD).map(|f| fields.get(*f as usize).map(|f| f.name.clone())).collect() };
    let mut filters = Vec::new();
    for (f, item) in &pages {
        let f = fields.get(*f as usize)?;
        let items = match f.items.get(*item as usize) {
            Some((text, _)) => Some(vec![text.clone()?]),
            None => f.shown(),
        };
        filters.push(PivotFilter { field: f.name.clone(), items });
    }
    for f in rows.iter().chain(&cols).filter_map(|f| fields.get(*f as usize)) {
        if let Some(items) = f.shown() {
            filters.push(PivotFilter { field: f.name.clone(), items: Some(items) });
        }
    }
    // The view starts below the report filters and the empty row under them.
    let above = if page_count > 0 { page_count as u32 + 1 } else { 0 };
    let (top, left) = ((w(0) as u32).saturating_sub(above), w(4) as u32);
    Some(Pivot {
        id: String::new(),
        name: chars_at(d, 45, w(40) as usize, wide(d, 44)),
        source: source.text.clone(),
        r: top,
        c: left,
        subtotals: rows.first().and_then(|f| fields.get(*f as usize)).is_none_or(|f| f.subtotal),
        rows: names(&rows)?,
        cols: names(&cols)?,
        values: values
            .into_iter()
            .map(|(f, func, caption)| Some(PivotValue { field: fields.get(f as usize)?.name.clone(), func: func.into(), name: caption }))
            .collect::<Option<_>>()?,
        filters,
        row_totals: flags & 1 != 0,
        col_totals: flags & 2 != 0,
        range: Some(Rect::new(top, left, w(2) as u32, w(6) as u32)),
        extra: Default::default(),
    })
}
