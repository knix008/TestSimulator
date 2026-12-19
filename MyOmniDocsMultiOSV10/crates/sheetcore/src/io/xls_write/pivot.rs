//! Pivot tables: the records of their view on the sheet (SXVIEW and what follows it), the globals that say where the
//! data comes from, and one stream per source in the `_SX_DB_CUR` storage with the fields, items and records.

use super::{chars, long_string, rec, utf16, w16, w32, w8, wf64, XLS_COLS, XLS_ROWS};
use crate::addr::Rect;
use crate::dates;
use crate::model::{Doc, Pivot, Styles};
use crate::numfmt;
use crate::pivot::{self, item_text, Kind};
use crate::value::Value;
use std::collections::HashMap;

/// The storage of the pivot cache streams.
pub(crate) const STORAGE: &str = "_SX_DB_CUR";
/// The most items a field on an axis can have.
const MAX_ITEMS: usize = 32_000;

type ItemKey = (u8, String);

fn item_key(v: &Value) -> ItemKey {
    let kind = match v {
        Value::Num(_) => 0,
        Value::Str(_) => 1,
        Value::Bool(_) => 2,
        Value::Err(_) => 3,
        Value::Empty => 4,
    };
    (kind, item_text(v))
}

/// One field of a source with its distinct values in the order they appear.
struct Field {
    name: String,
    items: Vec<Value>,
    index: HashMap<ItemKey, usize>,
    /// Its numbers are dates.
    dates: bool,
    /// More values than an axis can have: the records hold the values themselves.
    inline: bool,
}

struct Cache {
    sheet: usize,
    rect: Rect,
    fields: Vec<Field>,
    stream: Vec<u8>,
}

/// The sources of every pivot table in the workbook.
pub(super) struct Caches {
    list: Vec<Cache>,
    /// Per sheet and pivot table: the source it uses, or none when it cannot be written.
    of: Vec<Vec<Option<usize>>>,
}

pub(super) fn caches(doc: &Doc, styles: &Styles) -> Caches {
    let mut list: Vec<Cache> = Vec::new();
    let mut of = Vec::new();
    for (si, sheet) in doc.sheets.iter().enumerate() {
        let mut row = Vec::new();
        for p in &sheet.pivots {
            let Ok(src) = pivot::source(doc, si, &p.source) else {
                row.push(None);
                continue;
            };
            if src.rect.r2 >= XLS_ROWS || src.rect.c2 >= XLS_COLS || src.fields.len() > 255 {
                row.push(None);
                continue;
            }
            let i = match list.iter().position(|c| c.sheet == src.sheet && c.rect == src.rect) {
                Some(i) => i,
                None => {
                    list.push(cache(doc, styles, src, list.len() as u16 + 1));
                    list.len() - 1
                }
            };
            row.push(usable(p, &list[i]).then_some(i));
        }
        of.push(row);
    }
    Caches { list, of }
}

fn field_of(c: &Cache, name: &str) -> Option<usize> {
    c.fields.iter().position(|f| f.name == name).or_else(|| c.fields.iter().position(|f| f.name.eq_ignore_ascii_case(name)))
}

/// Every field the table names exists, and those on an axis have their items listed.
fn usable(p: &Pivot, c: &Cache) -> bool {
    let axis = p.rows.iter().chain(&p.cols).chain(p.filters.iter().map(|f| &f.field));
    axis.map(|n| field_of(c, n)).all(|i| i.is_some_and(|i| !c.fields[i].inline)) && p.values.iter().all(|v| field_of(c, &v.field).is_some())
}

fn cache(doc: &Doc, styles: &Styles, src: pivot::Source, id: u16) -> Cache {
    let sheet = &doc.sheets[src.sheet];
    let mut fields = Vec::new();
    for (i, name) in src.fields.iter().enumerate() {
        let mut f = Field { name: name.chars().take(255).collect(), items: Vec::new(), index: HashMap::new(), dates: false, inline: false };
        for r in &src.records {
            let k = item_key(&r[i]);
            if !f.index.contains_key(&k) {
                f.index.insert(k, f.items.len());
                f.items.push(r[i].clone());
            }
        }
        f.inline = f.items.len() > MAX_ITEMS;
        // A column of dates: every number in it has a date format.
        let c = src.rect.c1 + i as u32;
        let mut nums = sheet.cells_in(Rect::new(src.rect.r1 + 1, c, src.rect.r2, c)).filter(|(_, _, x)| matches!(x.value, Value::Num(_))).peekable();
        f.dates = nums.peek().is_some() && nums.all(|(_, _, x)| matches!(x.value, Value::Num(n) if n >= 0.0) && numfmt::is_date_format(styles.num_fmt(x.style)));
        fields.push(f);
    }
    let mut out = Vec::new();
    // SXDB: the records are stored, refreshing is allowed and is done when the file is opened.
    let mut d = Vec::new();
    w32(&mut d, src.records.len() as u32);
    for v in [id, 0x0025, 0x1FFF, fields.len() as u16, fields.len() as u16, src.records.len().min(0xFFFF) as u16, 1, 0xFFFF] {
        w16(&mut d, v);
    }
    rec(&mut out, 0x00C6, &d);
    let mut d = Vec::new();
    wf64(&mut d, 36526.0);
    w32(&mut d, 0);
    rec(&mut out, 0x0122, &d);
    for f in &fields {
        field_records(&mut out, f);
    }
    for r in &src.records {
        let mut d = Vec::new();
        for (f, v) in fields.iter().zip(r).filter(|(f, _)| !f.inline) {
            let i = f.index.get(&item_key(v)).copied().unwrap_or(0);
            if f.items.len() > 255 {
                w16(&mut d, i as u16);
            } else {
                w8(&mut d, i as u8);
            }
        }
        if fields.iter().any(|f| !f.inline) {
            rec(&mut out, 0x00C8, &d);
        }
        for (f, v) in fields.iter().zip(r).filter(|(f, _)| f.inline) {
            item(&mut out, v, f.dates);
        }
    }
    rec(&mut out, 0x000A, &[]);
    Cache { sheet: src.sheet, rect: src.rect, fields, stream: out }
}

/// SXFDB, SXFDBTYPE and the items of a field.
fn field_records(out: &mut Vec<u8>, f: &Field) {
    let number = f.items.iter().any(|v| matches!(v, Value::Num(_)));
    let whole = f.items.iter().all(|v| !matches!(v, Value::Num(n) if n.fract() != 0.0));
    let other = f.items.iter().any(|v| !matches!(v, Value::Num(_)));
    let mut flags: u16 = match (number, f.dates, other) {
        (true, true, false) => 0x0900,
        (true, true, true) => 0x0D80,
        (true, false, false) => 0x0520,
        (true, false, true) => 0x05A0,
        (false, ..) => 0x0480,
    };
    if number && !f.dates && !whole {
        flags |= 0x0040;
    }
    if !f.inline {
        flags |= 1;
        if f.items.len() > 255 {
            flags |= 0x0200;
        }
    }
    let listed = if f.inline { 0 } else { f.items.len() as u16 };
    let mut d = Vec::new();
    for v in [flags, 0, 0, listed, 0, 0, listed] {
        w16(&mut d, v);
    }
    long_string(&mut d, &f.name);
    rec(out, 0x00C7, &d);
    rec(out, 0x01BB, &[0, 0]);
    if !f.inline {
        for v in &f.items {
            item(out, v, f.dates);
        }
    }
}

fn item(out: &mut Vec<u8>, v: &Value, dates_field: bool) {
    let mut d = Vec::new();
    match v {
        Value::Num(n) if dates_field => {
            let (y, m, day) = dates::ymd(*n);
            let (h, mi, s, _) = dates::hms(*n);
            // Times without a date are day 0 of January 1900.
            let (y, m, day) = if *n < 1.0 { (1900, 1, 0) } else { (y, m, day) };
            w16(&mut d, y as u16);
            w16(&mut d, m as u16);
            for x in [day as u8, h as u8, mi as u8, s as u8] {
                w8(&mut d, x);
            }
            rec(out, 0x00CE, &d);
        }
        Value::Num(n) if n.fract() == 0.0 && n.abs() <= 32767.0 => {
            w16(&mut d, *n as i16 as u16);
            rec(out, 0x00CC, &d);
        }
        Value::Num(n) => {
            wf64(&mut d, *n);
            rec(out, 0x00C9, &d);
        }
        Value::Bool(b) => rec(out, 0x00CA, &[u8::from(*b), 0]),
        Value::Err(e) => rec(out, 0x00CB, &[super::err_code(*e), 0]),
        Value::Str(s) => {
            let s: String = s.chars().take(255).collect();
            long_string(&mut d, &s);
            rec(out, 0x00CD, &d);
        }
        Value::Empty => rec(out, 0x00CF, &[]),
    }
}

impl Caches {
    /// The cache streams: name and bytes.
    pub(super) fn streams(&self) -> Vec<(String, &[u8])> {
        self.list.iter().enumerate().map(|(i, c)| (format!("{:04X}", i + 1), c.stream.as_slice())).collect()
    }

    /// The records of the workbook globals: each cache's stream and the cells it was made from.
    pub(super) fn globals(&self, out: &mut Vec<u8>, names: &[String]) {
        for (i, c) in self.list.iter().enumerate() {
            rec(out, 0x00D5, &(i as u16 + 1).to_le_bytes());
            rec(out, 0x00E3, &[1, 0]); // the source is a range
            let mut d = Vec::new();
            w16(&mut d, c.rect.r1 as u16);
            w16(&mut d, c.rect.r2 as u16);
            w8(&mut d, c.rect.c1 as u8);
            w8(&mut d, c.rect.c2 as u8);
            // "This workbook", then the sheet's name.
            let units = utf16(&format!("\u{2}{}", names[c.sheet]));
            let (b, f) = chars(&units);
            w16(&mut d, units.len() as u16);
            w8(&mut d, f);
            d.extend_from_slice(&b);
            d.extend(std::iter::repeat_n(0, 1 + f as usize));
            rec(out, 0x0051, &d);
        }
    }

    /// The pivot tables of sheet `si`.
    pub(super) fn views(&self, out: &mut Vec<u8>, doc: &Doc, si: usize, ko: bool) {
        for (p, c) in doc.sheets[si].pivots.iter().zip(&self.of[si]) {
            if let Some(c) = c {
                view(out, doc, si, p, *c as u16, &self.list[*c], ko);
            }
        }
    }
}

const ROW: u16 = 1;
const COLUMN: u16 = 2;
const PAGE: u16 = 4;
const DATA: u16 = 8;
/// The data values stand as a field of their own on an axis.
const DATA_FIELD: u16 = 0xFFFE;
const ALL_ITEMS: u16 = 0x7FFD;

/// A text without its length in front, after a list of lengths.
fn no_cch(d: &mut Vec<u8>, s: &str) {
    let (b, f) = chars(&utf16(s));
    w8(d, f);
    d.extend_from_slice(&b);
}

fn function_number(func: &str) -> u16 {
    match func {
        "count" => 1,
        "average" => 2,
        "max" => 3,
        "min" => 4,
        "product" => 5,
        "countNums" => 6,
        "stdDev" => 7,
        "stdDevp" => 8,
        "var" => 9,
        "varp" => 10,
        _ => 0,
    }
}

fn view(out: &mut Vec<u8>, doc: &Doc, si: usize, p: &Pivot, cache_index: u16, c: &Cache, ko: bool) {
    let Ok(lay) = pivot::layout(doc, si, p, ko) else { return };
    let at = |n: &String| field_of(c, n);
    let rows: Vec<usize> = p.rows.iter().filter_map(at).collect();
    let cols: Vec<usize> = p.cols.iter().filter_map(at).collect();
    let pages: Vec<(usize, &Option<Vec<String>>)> = pivot::page_filters(p).into_iter().filter_map(|i| Some((at(&p.filters[i].field)?, &p.filters[i].items))).collect();
    let values: Vec<usize> = p.values.iter().filter_map(|v| at(&v.field)).collect();
    let multi = values.len() > 1;
    // Where the parts of the table stand.
    let top = p.r + if pages.is_empty() { 0 } else { pages.len() as u32 + 1 };
    let header = if cols.is_empty() { 0 } else { cols.len() as u32 + u32::from(multi) };
    let first_data = top + header + 1;
    let label_cols = rows.len().max(1) as u32;
    let last = (p.r + lay.rows.max(1) - 1, p.c + lay.cols.max(1) - 1);
    if last.0 >= XLS_ROWS || last.1 >= XLS_COLS {
        return;
    }
    // The items of each field on an axis, in the order they are shown.
    let sorted: Vec<Vec<usize>> = c
        .fields
        .iter()
        .enumerate()
        .map(|(i, f)| {
            if !(rows.contains(&i) || cols.contains(&i) || pages.iter().any(|x| x.0 == i)) {
                return Vec::new();
            }
            let mut v: Vec<usize> = (0..f.items.len()).collect();
            v.sort_by(|a, b| pivot::item_cmp(&f.items[*a], &f.items[*b]));
            v
        })
        .collect();
    let place = |field: usize, shown: &Value| -> u16 {
        let f = &c.fields[field];
        let t = item_text(shown);
        let k = sorted[field].iter().position(|&i| item_text(&f.items[i]) == t).or_else(|| sorted[field].iter().position(|&i| f.items[i].is_empty()));
        k.unwrap_or(0) as u16
    };
    let (row_lines, col_lines) = lines(p, &lay, Frame { top: top - p.r, first_data: first_data - p.r, label_cols, rows: &rows, cols: &cols, values: values.len() }, &place);

    let name = if p.name.is_empty() { format!("PivotTable{}", cache_index + 1) } else { p.name.chars().take(255).collect() };
    let data_name = if ko { "값" } else { "Values" };
    let dim_col = cols.len() as u16 + u16::from(multi);
    let mut d = Vec::new();
    for v in [top, last.0, p.c, last.1] {
        w16(&mut d, v as u16);
    }
    w16(&mut d, first_data as u16 - dim_col.min(first_data as u16)); // the first row of the column items
    w16(&mut d, first_data as u16);
    w16(&mut d, (p.c + label_cols) as u16);
    w16(&mut d, cache_index);
    w16(&mut d, 0);
    w16(&mut d, if multi { COLUMN } else { ROW });
    w16(&mut d, 0xFFFF);
    for v in [c.fields.len() as u16, rows.len() as u16, dim_col, pages.len() as u16, values.len() as u16, row_lines.len() as u16, col_lines.len() as u16] {
        w16(&mut d, v);
    }
    w16(&mut d, u16::from(p.row_totals) | u16::from(p.col_totals) << 1 | 0x0208); // automatic format, widths follow
    w16(&mut d, 1);
    w16(&mut d, utf16(&name).len() as u16);
    w16(&mut d, utf16(data_name).len() as u16);
    no_cch(&mut d, &name);
    no_cch(&mut d, data_name);
    rec(out, 0x00B0, &d);
    for (i, f) in c.fields.iter().enumerate() {
        let on_rows = rows.contains(&i);
        let on_page = pages.iter().find(|x| x.0 == i);
        let axis = if on_rows { ROW } else if cols.contains(&i) { COLUMN } else if on_page.is_some() { PAGE } else { 0 };
        let subtotal = on_rows && p.subtotals;
        let items = &sorted[i];
        let mut d = Vec::new();
        for v in [axis | if values.contains(&i) { DATA } else { 0 }, u16::from(subtotal), u16::from(subtotal), items.len() as u16 + u16::from(subtotal), 0xFFFF] {
            w16(&mut d, v);
        }
        rec(out, 0x00B1, &d);
        // Items a filter leaves out are hidden, unless a page field shows just one.
        let shown = p.filters.iter().find(|x| at(&x.field) == Some(i)).and_then(|x| x.items.as_ref());
        let single = on_page.is_some() && shown.is_some_and(|l| l.len() == 1);
        for &k in items {
            let hidden = !single && shown.is_some_and(|l| !l.contains(&item_text(&f.items[k])));
            let words = [0, u16::from(hidden), k as u16, 0xFFFF];
            rec(out, 0x00B2, &words.iter().flat_map(|x: &u16| x.to_le_bytes()).collect::<Vec<_>>());
        }
        if subtotal {
            rec(out, 0x00B2, &[1, 0, 0, 0, 0xFF, 0xFF, 0xFF, 0xFF]);
        }
        // SXVDEX: may be dragged anywhere, sorted ascending, no "top items" filter.
        let mut d = Vec::new();
        w32(&mut d, 0x0A00_141E);
        for v in [0xFFFF, 0xFFFF, 0, 0xFFFF, 0, 0, 0, 0] {
            w16(&mut d, v);
        }
        rec(out, 0x0100, &d);
    }
    let axis = |out: &mut Vec<u8>, fields: &[usize], data: bool| {
        let mut d = Vec::new();
        for &f in fields {
            w16(&mut d, f as u16);
        }
        if data {
            w16(&mut d, DATA_FIELD);
        }
        if !d.is_empty() {
            rec(out, 0x00B4, &d);
        }
    };
    axis(out, &rows, false);
    axis(out, &cols, multi);
    let mut several = false;
    if !pages.is_empty() {
        let mut d = Vec::new();
        for (f, items) in &pages {
            let one = items.as_ref().filter(|l| l.len() == 1).and_then(|l| sorted[*f].iter().position(|&i| item_text(&c.fields[*f].items[i]) == l[0]));
            several |= one.is_none() && items.is_some();
            w16(&mut d, *f as u16);
            w16(&mut d, one.map_or(ALL_ITEMS, |i| i as u16));
            w16(&mut d, 0xFFFF);
        }
        rec(out, 0x00B6, &d);
    }
    for (v, &f) in p.values.iter().zip(&values) {
        let caption = if v.name.trim().is_empty() { pivot::func_caption(&v.func, &c.fields[f].name, ko) } else { v.name.clone() };
        let caption: String = caption.chars().take(255).collect();
        let mut d = Vec::new();
        for x in [f as u16, function_number(&v.func), 0, 0, 0, 0, utf16(&caption).len() as u16] {
            w16(&mut d, x);
        }
        no_cch(&mut d, &caption);
        rec(out, 0x00C5, &d);
    }
    if !row_lines.is_empty() || !col_lines.is_empty() {
        for (list, width) in [(&row_lines, rows.len()), (&col_lines, dim_col as usize)] {
            let mut d = Vec::new();
            for l in list {
                for v in [l.same, l.kind, l.count, l.flags] {
                    w16(&mut d, v);
                }
                for i in 0..width {
                    w16(&mut d, l.items.get(i).copied().unwrap_or(0));
                }
            }
            rec(out, 0x00B5, &d);
        }
    }
    let mut d = Vec::new();
    let on_page = !pages.is_empty();
    for v in [0, 0xFFFF, 0xFFFF, 0xFFFF, 0, if on_page { pages.len() as u16 } else { 0 }, u16::from(on_page), 0, 0x004F | if several { 0x80 } else { 0 }, 0xFFFF, 0xFFFF, 0xFFFF] {
        w16(&mut d, v);
    }
    rec(out, 0x00F1, &d); // SXEX
    let mut d = Vec::new();
    for v in [0x0802, 0, 1, 1] {
        w16(&mut d, v); // QSISXTAG: a pivot table, may be refreshed
    }
    w32(&mut d, 1);
    d.extend_from_slice(&[0, 0, 0x10, 0]);
    long_string(&mut d, &name);
    w16(&mut d, 0);
    rec(out, 0x0802, &d);
    let mut d = Vec::new();
    w16(&mut d, 0x0810);
    d.extend_from_slice(&[0; 6]);
    w32(&mut d, 0x20); // captions repeat on every printed page
    w16(&mut d, 1);
    long_string(&mut d, "");
    rec(out, 0x0810, &d);
}

/// One line of the row or the column area.
struct Line {
    /// How many items at the start are the same as in the line before.
    same: u16,
    /// 0 data, 1 subtotal, 13 grand total.
    kind: u16,
    count: u16,
    flags: u16,
    items: Vec<u16>,
}

/// Where the parts of the laid-out table are, relative to its top-left cell.
struct Frame<'a> {
    top: u32,
    first_data: u32,
    label_cols: u32,
    rows: &'a [usize],
    cols: &'a [usize],
    values: usize,
}

const SUBTOTAL: u16 = 0x0200;
const GRAND: u16 = 0x0800;
const DATA_ON_AXIS: u16 = 0x1000;

/// The lines of the row and the column area, read off the laid-out cells.
fn lines(p: &Pivot, lay: &pivot::Layout, f: Frame, place: &dyn Fn(usize, &Value) -> u16) -> (Vec<Line>, Vec<Line>) {
    let cell: HashMap<(u32, u32), (&Value, Kind)> = lay.cells.iter().map(|(r, c, v, k, _)| ((*r, *c), (v, *k))).collect();
    let mut rows = Vec::new();
    let mut now: Vec<u16> = vec![0; f.rows.len()];
    let grand_row = (p.col_totals || f.rows.is_empty()).then(|| lay.rows.saturating_sub(1));
    for r in f.first_data..lay.rows {
        if Some(r) == grand_row {
            rows.push(Line { same: 0, kind: 13, count: 1, flags: GRAND, items: Vec::new() });
            continue;
        }
        let total = (0..f.rows.len()).find(|li| matches!(cell.get(&(r, *li as u32)), Some((_, Kind::TotalLabel))));
        if let Some(li) = total {
            rows.push(Line { same: li as u16, kind: 1, count: li as u16 + 1, flags: SUBTOTAL, items: vec![now[li]] });
            continue;
        }
        let mut same = f.rows.len().saturating_sub(1);
        for (li, &field) in f.rows.iter().enumerate() {
            if let Some((v, _)) = cell.get(&(r, li as u32)) {
                now[li] = place(field, v);
                same = same.min(li);
            }
        }
        rows.push(Line { same: same as u16, kind: 0, count: now.len() as u16, flags: 0, items: now[same..].to_vec() });
    }
    let mut cols = Vec::new();
    let multi = f.values > 1;
    let width = lay.cols.saturating_sub(f.label_cols);
    if f.cols.is_empty() {
        for j in 0..f.values.max(1) {
            cols.push(Line { same: 0, kind: 0, count: u16::from(multi), flags: if multi { DATA_ON_AXIS | (j as u16) << 1 } else { 0 }, items: if multi { vec![j as u16] } else { Vec::new() } });
        }
        return (rows, cols);
    }
    let nv = f.values.max(1) as u32;
    let totals = if p.row_totals && f.values > 0 { nv } else { 0 };
    let mut now: Vec<u16> = vec![0; f.cols.len() + usize::from(multi)];
    for k in 0..width {
        let j = (k % nv) as u16;
        if k >= width.saturating_sub(totals) {
            cols.push(Line { same: 0, kind: 13, count: 1, flags: GRAND | if multi { DATA_ON_AXIS | 1 | j << 1 } else { 0 }, items: if multi { vec![j] } else { Vec::new() } });
            continue;
        }
        let mut same = now.len() - 1;
        for (li, &field) in f.cols.iter().enumerate() {
            if let Some((v, Kind::Header)) = cell.get(&(f.top + li as u32, f.label_cols + k)) {
                now[li] = place(field, v);
                same = same.min(li);
            }
        }
        let mut flags = 0;
        if multi {
            *now.last_mut().expect("data item") = j;
            flags = DATA_ON_AXIS | j << 1;
        }
        if k == 0 {
            same = 0;
        }
        cols.push(Line { same: same as u16, kind: 0, count: now.len() as u16, flags, items: now[same..].to_vec() });
    }
    (rows, cols)
}
