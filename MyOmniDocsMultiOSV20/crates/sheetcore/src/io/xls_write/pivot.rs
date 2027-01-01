//! Pivot tables: the records of their view on the sheet (SXVIEW and what follows it), the globals that say where the
//! data comes from, and one stream per source in the `_SX_DB_CUR` storage with the fields, groups, formulas, items and
//! records. What the format has no words for (label and value filters, the compact form, the newer ways to show values,
//! timelines …) is kept by `xls_extras`.

use super::{chars, encode_formula, format_index, long_string, rec, utf16, w16, w32, w8, wf64, Externs, XLS_COLS, XLS_ROWS};
use crate::dates;
use crate::io::xlsx::pivot_plan;
use crate::model::{Doc, Pivot, PivotField, Styles};
use crate::pivot::cache::{Cache, CacheField, Origin};
use crate::pivot::layout::{self, Level, Line, LineKind};
use crate::pivot::{self, calc, engine::{Engine, ANY}, item_text};
use crate::value::Value;

/// The storage of the pivot cache streams.
pub(crate) const STORAGE: &str = "_SX_DB_CUR";
/// The most items a field on an axis can have.
const MAX_ITEMS: usize = 32_000;
/// The units of date groups, by their number in the file.
pub(crate) const UNITS: [&str; 8] = ["number", "seconds", "minutes", "hours", "days", "months", "quarters", "years"];
/// Subtotal functions in the order of their bits, after the automatic one.
pub(crate) const SUBTOTALS: [&str; 11] = ["sum", "count", "average", "max", "min", "product", "countNums", "stdDev", "stdDevp", "var", "varp"];
/// The numbers of the same functions on a line of the table.
const LINE_KINDS: [u16; 11] = [2, 3, 5, 6, 7, 8, 4, 9, 10, 11, 12];
/// Ways to show values by their number in the file.
pub(crate) const SHOW: [&str; 9] = ["", "diff", "pctOf", "pctDiff", "running", "row", "col", "grand", "index"];
/// "The item before" and "the item after" as the base item.
pub(crate) const PREVIOUS: u16 = 0x7FFB;
pub(crate) const NEXT: u16 = 0x7FFC;

/// One pivot table that can be written.
struct Table {
    index: usize,
    cache: usize,
    name: String,
    /// The number format of each value.
    formats: Vec<u16>,
}

/// The sources of every pivot table in the workbook.
pub(super) struct Caches {
    list: Vec<(Cache, Vec<u8>)>,
    /// The tables of each sheet.
    of: Vec<Vec<Table>>,
}

/// The records need a source that fits the format and formulas it can hold.
fn cache_stream(c: &Cache, id: u16) -> Option<Vec<u8>> {
    let src = &c.data.src;
    if src.rect.r2 >= XLS_ROWS || src.rect.c2 >= XLS_COLS || c.fields.len() > 255 {
        return None;
    }
    stream(c, id)
}

pub(super) fn caches(doc: &Doc, styles: &Styles, formats: &mut Vec<(u16, String)>) -> Caches {
    let (planned, caches) = pivot_plan(doc, styles, &|_, _| Vec::new());
    let mut place: Vec<Option<usize>> = Vec::new();
    let mut list: Vec<(Cache, Vec<u8>)> = Vec::new();
    for c in caches {
        let s = cache_stream(&c, list.len() as u16 + 1);
        place.push(s.as_ref().map(|_| list.len()));
        list.extend(s.map(|s| (c, s)));
    }
    let mut of: Vec<Vec<Table>> = doc.sheets.iter().map(|_| Vec::new()).collect();
    for t in planned {
        let p = &doc.sheets[t.sheet].pivots[t.index];
        let Some(k) = place[t.cache - 1].filter(|k| usable(p, &list[*k].0)) else { continue };
        let formats = p
            .values
            .iter()
            .map(|v| {
                let percent = !matches!(v.show_as.as_str(), "" | "diff" | "running" | "rankAsc" | "rankDesc" | "index");
                match if v.num_fmt.is_empty() && percent { "0.00%" } else { v.num_fmt.as_str() } {
                    "" | "General" => 0,
                    f => format_index(formats, f),
                }
            })
            .collect();
        of[t.sheet].push(Table { index: t.index, cache: k, name: t.name.chars().take(255).collect(), formats });
    }
    Caches { list, of }
}

/// Every field the table names exists, and those on an axis have their items listed.
fn usable(p: &Pivot, c: &Cache) -> bool {
    let axis = p.rows.iter().chain(&p.cols).chain(p.filters.iter().map(|f| &f.field));
    axis.map(|n| c.find(n)).all(|i| i.is_some_and(|i| c.fields[i].items.len() <= MAX_ITEMS && !matches!(c.fields[i].origin, Origin::Calc(_)))) && p.values.iter().all(|v| c.find(&v.field).is_some())
}

/// The values of a source column are dates.
fn dated(c: &Cache, f: &CacheField, col: usize) -> bool {
    f.date && c.data.src.records.iter().all(|r| !matches!(r[col], Value::Num(n) if n < 0.0))
}

fn stream(c: &Cache, id: u16) -> Option<Vec<u8>> {
    let src = &c.data.src;
    let mut out = Vec::new();
    // SXDB: the records are stored, refreshing is allowed and is done when the file is opened.
    let mut d = Vec::new();
    w32(&mut d, src.records.len() as u32);
    for v in [id, 0x0025, 0x1FFF, src.fields.len() as u16, c.fields.len() as u16, src.records.len().min(0xFFFF) as u16, 1, 0xFFFF] {
        w16(&mut d, v);
    }
    rec(&mut out, 0x00C6, &d);
    let items: Vec<(usize, usize)> = c.fields.iter().enumerate().flat_map(|(i, f)| f.items.iter().enumerate().filter(|(_, it)| it.formula.is_some()).map(move |(k, _)| (i, k))).collect();
    let mut d = Vec::new();
    wf64(&mut d, 36526.0);
    w32(&mut d, items.len() as u32);
    rec(&mut out, 0x0122, &d);
    for (i, k) in items {
        calculated_item(&mut out, c, i, k)?;
    }
    for i in 0..c.fields.len() {
        field_records(&mut out, c, i)?;
    }
    let at: Vec<std::collections::HashMap<String, usize>> = c.fields.iter().map(|f| f.shared.iter().enumerate().map(|(i, v)| (key(v), i)).collect()).collect();
    for r in &src.records {
        let mut d = Vec::new();
        for (f, v) in r.iter().enumerate().filter(|(f, _)| listed(&c.fields[*f])) {
            let i = at[f].get(&key(v)).copied().unwrap_or(0);
            if atoms(&c.fields[f]) > 255 {
                w16(&mut d, i as u16);
            } else {
                w8(&mut d, i as u8);
            }
        }
        if !d.is_empty() {
            rec(&mut out, 0x00C8, &d);
        }
        for (f, v) in r.iter().enumerate().filter(|(f, _)| !listed(&c.fields[*f])) {
            item(&mut out, v, dated(c, &c.fields[f], f));
        }
    }
    rec(&mut out, 0x000A, &[]);
    Some(out)
}

/// A value among the items: 1, "1" and TRUE are different ones.
fn key(v: &Value) -> String {
    let kind = match v {
        Value::Num(_) => 'n',
        Value::Str(_) => 's',
        Value::Bool(_) => 'b',
        Value::Err(_) => 'e',
        Value::Empty => 'm',
    };
    format!("{kind}{}", item_text(v))
}

/// The different values of the column are listed with the field; otherwise the records hold the values themselves.
fn listed(f: &CacheField) -> bool {
    !f.shared.is_empty() && f.shared.len() <= MAX_ITEMS
}

/// How many items stand with a source column: its values and, when it is not grouped, its calculated items.
fn atoms(f: &CacheField) -> usize {
    if !listed(f) {
        return 0;
    }
    f.shared.len() + if f.group.is_none() { f.items.iter().filter(|i| i.formula.is_some()).count() } else { 0 }
}

/// SxFmla with the names it uses; `names` are the places they stand for: (field, item).
fn formula(out: &mut Vec<u8>, compiled: &calc::Compiled, names: &[(usize, Option<usize>)], made: &dyn Fn(usize, usize) -> bool) -> Option<()> {
    let rgce = encode_formula(&compiled.expr, &[], &[], &mut Externs::default())?;
    let mut d = Vec::new();
    w16(&mut d, rgce.len() as u16);
    w16(&mut d, names.len() as u16);
    d.extend_from_slice(&rgce);
    rec(out, 0x00F9, &d);
    for (field, it) in names {
        let mut d = Vec::new();
        for v in [if it.is_some() { 2 } else { 0 }, if it.is_some() { 0xFFFF } else { *field as u16 }, 0xFFFF, u16::from(it.is_some())] {
            w16(&mut d, v);
        }
        rec(out, 0x00F6, &d);
        if let Some(k) = it {
            let mut d = Vec::new();
            for v in [*field as u16, *k as u16, 0, u16::from(made(*field, *k))] {
                w16(&mut d, v);
            }
            rec(out, 0x00F8, &d);
        }
    }
    Some(())
}

/// The formula of an item, and the item it belongs to.
fn calculated_item(out: &mut Vec<u8>, c: &Cache, i: usize, k: usize) -> Option<()> {
    let f = &c.fields[i];
    // The format has no calculated items among ranges.
    if f.group.is_some_and(|g| c.groups[g].by != "items") {
        return None;
    }
    let names: Vec<String> = f.items.iter().map(|i| i.text.clone()).collect();
    let compiled = calc::compile(f.items[k].formula.as_deref()?, &names, Some(&f.name)).ok()?;
    let used: Vec<(usize, Option<usize>)> = compiled.used.iter().map(|u| (i, Some(*u))).collect();
    formula(out, &compiled, &used, &|f, k| c.fields[f].items[k].formula.is_some())?;
    // PIVOTRULE: the cells of one item of the cache field.
    let mut d = vec![0, 0xFF];
    for v in [0x4220, 0, 1] {
        w16(&mut d, v);
    }
    rec(out, 0x00F0, &d);
    let mut d = Vec::new();
    for v in [0, i as u16 | 0x0400, 1, 1] {
        w16(&mut d, v);
    }
    rec(out, 0x00F2, &d);
    rec(out, 0x00F5, &(k as u16).to_le_bytes());
    let mut d = Vec::new();
    for v in [0, i as u16] {
        w16(&mut d, v);
    }
    rec(out, 0x0103, &d);
    Some(())
}

/// SXFDB, SXFDBTYPE, the groups or formula of a field, and its items.
fn field_records(out: &mut Vec<u8>, c: &Cache, i: usize) -> Option<()> {
    let f = &c.fields[i];
    let by = c.by(f);
    let none: Vec<Value> = Vec::new();
    let (column, date) = match f.origin {
        Origin::Source(col) => (Some(col), dated(c, f, col)),
        _ => (None, false),
    };
    // Chosen items can only make a field of their own.
    if column.is_some() && by == "items" {
        return None;
    }
    let vals: Vec<&Value> = column.map_or_else(|| none.iter().collect(), |col| c.data.src.records.iter().map(|r| &r[col]).collect());
    let ranged = !by.is_empty() && by != "items";
    let number = vals.iter().any(|v| matches!(v, Value::Num(_)));
    let whole = vals.iter().all(|v| !matches!(v, Value::Num(n) if n.fract() != 0.0));
    let other = vals.iter().any(|v| !matches!(v, Value::Num(_)));
    let blank_only = vals.iter().all(|v| matches!(v, Value::Num(_) | Value::Empty));
    let mut flags: u16 = match (number, date, other) {
        _ if column.is_none() => 0,
        (true, true, false) => 0x0900,
        (true, true, true) => 0x0D80,
        (true, false, false) => 0x0520,
        (true, false, true) => 0x05A0,
        (false, ..) => 0x0480,
    };
    if number && !date && !whole {
        flags |= 0x0040;
    }
    if ranged {
        // Ranges of dates only stand on dates and blanks, those of numbers on numbers.
        if by == "number" {
            flags |= 0x0020;
        } else if column.is_some() && !(date && blank_only) {
            return None;
        } else {
            flags = flags & !0x04A0 | 0x0900;
        }
        flags |= 0x0010;
    }
    if matches!(f.origin, Origin::Calc(_)) {
        flags = 0x8000;
    } else if f.parent.is_some() {
        flags |= 0x0008;
    }
    let count = atoms(f);
    if count > 0 || by == "items" {
        flags |= 1;
    }
    if count > 255 {
        flags |= 0x0200;
    }
    let groups = if by.is_empty() { 0 } else { f.items.len() };
    let base = if by.is_empty() { 0xFFFF } else { f.base.unwrap_or(i) as u16 };
    let mut d = Vec::new();
    for v in [flags, f.parent.map_or(0xFFFF, |p| p as u16), base, groups.max(count) as u16, groups as u16, if by == "items" { f.discrete.len() as u16 } else { 0 }, count as u16] {
        w16(&mut d, v);
    }
    long_string(&mut d, &f.name.chars().take(255).collect::<String>());
    rec(out, 0x00C7, &d);
    rec(out, 0x01BB, &[0, 0]);
    if let Origin::Calc(k) = f.origin {
        let mut names = c.data.src.fields.clone();
        names.extend(c.calc.iter().filter(|x| x.field.is_empty()).map(|x| x.name.clone()));
        let compiled = calc::compile(&c.calc[k].formula, &names, None).ok()?;
        let used: Vec<(usize, Option<usize>)> = compiled.used.iter().map(|u| c.find(&names[*u]).map(|f| (f, None))).collect::<Option<_>>()?;
        return formula(out, &compiled, &used, &|_, _| false);
    }
    if groups > 0 {
        f.items.iter().for_each(|i| item(out, &i.value, false));
    }
    if ranged {
        let l = &f.limits;
        let unit = UNITS.iter().position(|u| *u == by)? as u16;
        rec(out, 0x00D8, &(u16::from(l.auto_start) | u16::from(l.auto_end) << 1 | unit << 2).to_le_bytes());
        if unit == 0 {
            [l.start, l.end, l.step].iter().for_each(|n| rec(out, 0x00C9, &n.to_le_bytes()));
        } else {
            // The last day itself belongs to the groups: the file has the one after it.
            item(out, &Value::Num(l.start), true);
            item(out, &Value::Num(l.end + 1.0), true);
            rec(out, 0x00CC, &(l.step.max(1.0) as u16).to_le_bytes());
        }
    } else if by == "items" {
        rec(out, 0x00D9, &f.discrete.iter().flat_map(|x| (*x as u16).to_le_bytes()).collect::<Vec<_>>());
    }
    if count > 0 {
        f.shared.iter().for_each(|v| item(out, v, date));
        if f.group.is_none() {
            f.items.iter().filter(|i| i.formula.is_some()).for_each(|i| item(out, &i.value, false));
        }
    }
    Some(())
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
        self.list.iter().enumerate().map(|(i, c)| (format!("{:04X}", i + 1), c.1.as_slice())).collect()
    }

    /// The records of the workbook globals: each cache's stream and the cells it was made from.
    pub(super) fn globals(&self, out: &mut Vec<u8>, names: &[String]) {
        for (i, (c, _)) in self.list.iter().enumerate() {
            let src = &c.data.src;
            rec(out, 0x00D5, &(i as u16 + 1).to_le_bytes());
            rec(out, 0x00E3, &[1, 0]); // the source is a range
            let mut d = Vec::new();
            w16(&mut d, src.rect.r1 as u16);
            w16(&mut d, src.rect.r2 as u16);
            w8(&mut d, src.rect.c1 as u8);
            w8(&mut d, src.rect.c2 as u8);
            // "This workbook", then the sheet's name.
            let units = utf16(&format!("\u{2}{}", names[src.sheet]));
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
        for t in &self.of[si] {
            view(out, doc, si, t, &self.list[t.cache].0, ko);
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

/// The length of a text that may be missing.
fn cch(s: &str) -> u16 {
    if s.is_empty() {
        0xFFFF
    } else {
        utf16(s).len() as u16
    }
}

fn short(s: &str) -> String {
    s.chars().take(255).collect()
}

fn function_number(func: &str) -> u16 {
    SUBTOTALS.iter().position(|f| *f == func).unwrap_or(0) as u16
}

fn view(out: &mut Vec<u8>, doc: &Doc, si: usize, t: &Table, c: &Cache, ko: bool) {
    let p = &doc.sheets[si].pivots[t.index];
    let Ok(e) = Engine::new(doc, si, p, ko) else { return };
    let lay = layout::place(&e, None, ko);
    let at = |n: &String| c.find(n);
    let rows: Vec<usize> = p.rows.iter().filter_map(at).collect();
    let cols: Vec<usize> = p.cols.iter().filter_map(at).collect();
    let pages: Vec<(usize, &Option<Vec<String>>)> = pivot::page_filters(p).into_iter().filter_map(|i| Some((at(&p.filters[i].field)?, &p.filters[i].items))).collect();
    let values: Vec<usize> = p.values.iter().filter_map(|v| at(&v.field)).collect();
    let multi = values.len() > 1;
    let set_of = |i: usize| -> PivotField { p.fields.iter().find(|f| at(&f.field) == Some(i)).cloned().unwrap_or_default() };
    // Where the parts of the table stand.
    let top = p.r + lay.head;
    let first_data = p.r + lay.first_row;
    let last = (p.r + lay.rows.max(1) - 1, p.c + lay.cols.max(1) - 1);
    if last.0 >= XLS_ROWS || last.1 >= XLS_COLS {
        return;
    }
    // The items of each field on an axis, in the order they are listed.
    let order: Vec<Vec<usize>> = c
        .fields
        .iter()
        .enumerate()
        .map(|(i, f)| {
            if !(rows.contains(&i) || cols.contains(&i) || pages.iter().any(|x| x.0 == i)) {
                return Vec::new();
            }
            let set = set_of(i);
            let mut v: Vec<usize> = (0..f.items.len()).collect();
            if set.sort == "manual" {
                v.sort_by_key(|k| set.order.iter().position(|o| *o == f.items[*k].text).unwrap_or(usize::MAX));
            }
            v
        })
        .collect();
    let place = |i: usize, text: &str| c.fields[i].at(text).and_then(|k| order[i].iter().position(|x| *x == k)).map(|k| k as u16);
    let entry = |l: &Level, line: &Line| -> u16 {
        match l {
            Level::Field(f) if line.a[*f] != ANY => c.find(&e.axis[*f].name).and_then(|i| place(i, &e.axis[*f].items[line.a[*f] as usize].text)).unwrap_or(0x7FFF),
            Level::Values => line.value.map_or(0x7FFF, |j| j as u16),
            _ => 0x7FFF,
        }
    };
    let row_lines = lines(&lay.row_levels, &lay.row_lines, multi, &entry);
    let col_lines = lines(&lay.col_levels, &lay.col_lines, multi, &entry);

    let data_name = if ko { "값" } else { "Values" };
    let (dim_row, dim_col) = (lay.row_levels.len() as u16, lay.col_levels.len() as u16);
    let mut d = Vec::new();
    for v in [top, last.0, p.c, last.1] {
        w16(&mut d, v as u16);
    }
    w16(&mut d, first_data as u16 - dim_col.min(first_data as u16)); // the first row of the column items
    w16(&mut d, first_data as u16);
    w16(&mut d, (p.c + lay.first_col) as u16);
    w16(&mut d, t.cache as u16);
    w16(&mut d, 0);
    w16(&mut d, if multi && !p.values_on_rows { COLUMN } else { ROW });
    w16(&mut d, p.values_at.filter(|_| multi).map_or(0xFFFF, |x| x as u16));
    for v in [c.fields.len() as u16, dim_row, dim_col, pages.len() as u16, values.len() as u16, row_lines.len() as u16, col_lines.len() as u16] {
        w16(&mut d, v);
    }
    w16(&mut d, u16::from(p.row_totals) | u16::from(p.col_totals) << 1 | 0x0208); // automatic format, widths follow
    w16(&mut d, 1);
    w16(&mut d, utf16(&t.name).len() as u16);
    w16(&mut d, utf16(data_name).len() as u16);
    no_cch(&mut d, &t.name);
    no_cch(&mut d, data_name);
    rec(out, 0x00B0, &d);
    for (i, f) in c.fields.iter().enumerate() {
        let set = set_of(i);
        let (on_rows, on_cols) = (rows.contains(&i), cols.contains(&i));
        let on_page = pages.iter().find(|x| x.0 == i);
        let axis = if on_rows { ROW } else if on_cols { COLUMN } else if on_page.is_some() { PAGE } else { 0 };
        // The automatic subtotal stands alone.
        let auto = matches!(&set.subtotals, Some(l) if l.iter().any(|x| x == "auto")) || (set.subtotals.is_none() && p.subtotals);
        let funcs: Vec<usize> = if auto { Vec::new() } else { (0..SUBTOTALS.len()).filter(|k| set.subtotals.iter().flatten().any(|x| x == SUBTOTALS[*k])).collect() };
        let subs = u16::from(auto) + funcs.len() as u16;
        let bits = u16::from(auto) | funcs.iter().fold(0, |b, k| b | 2 << k);
        let items = &order[i];
        let mut d = Vec::new();
        for v in [axis | if values.contains(&i) { DATA } else { 0 }, subs, bits, if axis == 0 { 0 } else { items.len() as u16 + subs }, cch(&set.caption)] {
            w16(&mut d, v);
        }
        if !set.caption.is_empty() {
            no_cch(&mut d, &short(&set.caption));
        }
        rec(out, 0x00B1, &d);
        // Items a filter leaves out are hidden, unless a page field shows just one.
        let shown = p.filters.iter().find(|x| at(&x.field) == Some(i)).and_then(|x| x.items.as_ref());
        let single = on_page.is_some() && shown.is_some_and(|l| l.len() == 1);
        for &k in items {
            let it = &f.items[k];
            let hidden = !single && shown.is_some_and(|l| !l.contains(&it.text));
            let folded = set.collapsed.contains(&it.text);
            let words = [0, u16::from(hidden) | u16::from(folded) << 1 | u16::from(it.formula.is_some()) << 3, k as u16, 0xFFFF];
            rec(out, 0x00B2, &words.iter().flat_map(|x: &u16| x.to_le_bytes()).collect::<Vec<_>>());
        }
        if axis != 0 {
            for kind in auto.then_some(1).into_iter().chain(funcs.iter().map(|k| *k as u8 + 2)) {
                rec(out, 0x00B2, &[kind, 0, 0, 0, 0xFF, 0xFF, 0xFF, 0xFF]);
            }
        }
        rec(out, 0x0100, &extended(p, &set, matches!(f.origin, Origin::Calc(_))));
    }
    for (levels, list) in [(&lay.row_levels, &rows), (&lay.col_levels, &cols)] {
        let mut it = list.iter();
        let d: Vec<u8> = levels.iter().flat_map(|l| if *l == Level::Values { DATA_FIELD } else { it.next().map_or(0, |i| *i as u16) }.to_le_bytes()).collect();
        if !d.is_empty() {
            rec(out, 0x00B4, &d);
        }
    }
    let mut several = false;
    if !pages.is_empty() {
        let mut d = Vec::new();
        for (f, items) in &pages {
            let one = items.as_ref().filter(|l| l.len() == 1).and_then(|l| place(*f, &l[0]));
            several |= one.is_none() && items.is_some();
            w16(&mut d, *f as u16);
            w16(&mut d, one.unwrap_or(ALL_ITEMS));
            w16(&mut d, 0xFFFF);
        }
        rec(out, 0x00B6, &d);
    }
    let mut captions: Vec<String> = Vec::new();
    for ((v, &f), fmt) in p.values.iter().zip(&values).zip(&t.formats) {
        // Captions are unique, and not a field's name.
        let stem = if v.name.trim().is_empty() { pivot::func_caption(&v.func, &c.fields[f].name, ko) } else { v.name.clone() };
        let mut caption = short(&stem);
        let mut n = 2;
        while captions.iter().any(|x| x.eq_ignore_ascii_case(&caption)) {
            caption = format!("{}{n}", stem.chars().take(250).collect::<String>());
            n += 1;
        }
        captions.push(caption.clone());
        if c.find(&caption).is_some() {
            caption.push(' ');
        }
        let df = SHOW.iter().position(|s| *s == v.show_as).unwrap_or(0) as u16;
        let base = c.find(&v.base_field).filter(|_| (1..=4).contains(&df));
        let to = match v.base_item.as_str() {
            _ if !(1..=3).contains(&df) => 0,
            "@next" => NEXT,
            "@previous" | "" => PREVIOUS,
            text => base.and_then(|b| place(b, text)).unwrap_or(PREVIOUS),
        };
        let mut d = Vec::new();
        for x in [f as u16, function_number(&v.func), df, base.unwrap_or(0) as u16, to, *fmt, utf16(&caption).len() as u16] {
            w16(&mut d, x);
        }
        no_cch(&mut d, &caption);
        rec(out, 0x00C5, &d);
    }
    if !row_lines.is_empty() || !col_lines.is_empty() {
        for l in [&row_lines, &col_lines] {
            rec(out, 0x00B5, &l.iter().flatten().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>());
        }
    }
    let mut d = Vec::new();
    let on_page = !pages.is_empty();
    let (error, empty) = (short(&p.error_text), short(&p.empty_text));
    let options = 0x004F | u16::from(!error.is_empty()) << 5 | if several { 0x80 } else { 0 };
    for v in [0, cch(&error), cch(&empty), 0xFFFF, 0, if on_page { pages.len() as u16 } else { 0 }, u16::from(on_page), 0, options, 0xFFFF, 0xFFFF, 0xFFFF] {
        w16(&mut d, v);
    }
    [&error, &empty].iter().filter(|s| !s.is_empty()).for_each(|s| no_cch(&mut d, s));
    rec(out, 0x00F1, &d); // SXEX
    let mut d = Vec::new();
    for v in [0x0802, 0, 1, 1] {
        w16(&mut d, v); // QSISXTAG: a pivot table, may be refreshed
    }
    w32(&mut d, 1);
    d.extend_from_slice(&[0, 0, 0x10, 0]);
    long_string(&mut d, &t.name);
    w16(&mut d, 0);
    rec(out, 0x0802, &d);
    let mut d = Vec::new();
    w16(&mut d, 0x0810);
    d.extend_from_slice(&[0; 6]);
    w32(&mut d, 0x20 | if p.form.is_empty() { 0 } else { 4 }); // captions repeat on every printed page; outline form
    w16(&mut d, 1);
    long_string(&mut d, "");
    rec(out, 0x0810, &d);
    if let Some(s) = p.style.as_ref().filter(|s| !s.name.is_empty()) {
        style(out, &t.name, s);
    }
}

/// SXVDEX: where a field may go, how it is sorted and which items it shows, and the form of its labels.
fn extended(p: &Pivot, set: &PivotField, calculated: bool) -> Vec<u8> {
    let mut flags: u32 = if calculated { 0x2010 } else { 0x001E };
    let sorted = matches!(set.sort.as_str(), "asc" | "desc") || (set.sort_by.is_some() && set.sort != "manual");
    flags |= u32::from(sorted) << 9 | u32::from(set.sort != "desc") << 10;
    let top = set.top.as_ref().filter(|t| t.kind == "items" && (1.0..=255.0).contains(&t.n) && t.by < p.values.len());
    flags |= u32::from(top.is_some()) << 11 | u32::from(top.is_none_or(|t| !t.bottom)) << 12;
    flags |= u32::from(!p.form.is_empty()) << 21 | u32::from(p.blank_rows) << 22 | u32::from(p.subtotals_top || p.form.is_empty()) << 23;
    flags |= top.map_or(10, |t| t.n as u32) << 24;
    let mut d = Vec::new();
    w32(&mut d, flags);
    let by = set.sort_by.filter(|b| sorted && *b < p.values.len()).map_or(0xFFFF, |b| b as u16);
    for v in [by, top.map_or(0xFFFF, |t| t.by as u16), 0, 0xFFFF, 0, 0, 0, 0] {
        w16(&mut d, v);
    }
    d
}

/// The table style, in the records that newer programs add (SXADDL).
fn style(out: &mut Vec<u8>, name: &str, s: &crate::model::PivotStyle) {
    let mut add = |kind: u8, data: &[u8]| {
        let mut d = vec![0x64, 0x08, 0, 0, 0, kind];
        d.extend_from_slice(data);
        rec(out, 0x0864, &d);
    };
    let mut id = Vec::new();
    w32(&mut id, utf16(name).len() as u32);
    w16(&mut id, 0);
    long_string(&mut id, name);
    add(0x00, &id);
    add(0x02, &[1, 0x41, 0, 0, 0, 0]);
    let mut d = vec![0; 6];
    let flags = 3 | u16::from(s.row_stripes) << 2 | u16::from(s.col_stripes) << 3 | u16::from(s.row_headers) << 4 | u16::from(s.col_headers) << 5;
    w16(&mut d, flags);
    let units = if s.name == "None" { Vec::new() } else { utf16(&short(&s.name)) };
    w16(&mut d, units.len() as u16);
    units.iter().for_each(|u| w16(&mut d, *u));
    add(0x1E, &d);
    add(0x01, &[2, 0, 0, 0, 0, 0]);
    add(0x01, &[0xFF, 0, 0, 0, 0, 0]);
    add(0xFF, &[0; 6]);
}

const SUBTOTAL: u16 = 0x0200;
const GRAND: u16 = 0x0800;
const DATA_ON_AXIS: u16 = 0x1000;

/// The lines of an axis as words: how much is the same as in the line before, the kind, the count of entries, the
/// flags, and the place of the item at each depth.
fn lines(levels: &[Level], list: &[Line], multi: bool, entry: &dyn Fn(&Level, &Line) -> u16) -> Vec<Vec<u16>> {
    if levels.is_empty() {
        return vec![vec![0; 4]];
    }
    // Where the values stand among the fields of this axis.
    let values = levels.iter().position(|l| *l == Level::Values).filter(|_| multi);
    let mut before: Vec<u16> = Vec::new();
    list.iter()
        .map(|l| {
            let on_axis = if values.is_some() { DATA_ON_AXIS | (l.value.unwrap_or(0) as u16) << 1 } else { 0 };
            let (same, kind, count, flags, items) = match l.kind {
                LineKind::Blank => (0, 14, 1, 0, vec![0; levels.len()]),
                LineKind::Grand => (0, 13, 1, GRAND | SUBTOTAL | on_axis | u16::from(values.is_some()), vec![0; levels.len()]),
                _ => {
                    let count = (l.level + 1).min(levels.len());
                    let items: Vec<u16> = levels.iter().enumerate().map(|(i, x)| if i < count { entry(x, l) } else { 0x7FFF }).collect();
                    let sub = l.kind == LineKind::Sub;
                    let same = if sub { count - 1 } else { items.iter().zip(&before).take(count - 1).take_while(|(a, b)| a == b).count() };
                    let kind = match &l.func {
                        _ if !sub => 0,
                        None => 1,
                        Some(f) => SUBTOTALS.iter().position(|x| x == f).map_or(1, |k| LINE_KINDS[k]),
                    };
                    // The value's name belongs to the subtotal when the values stand further in.
                    let named = sub && values.is_some_and(|v| same < v);
                    (same, kind, count, if sub { SUBTOTAL } else { 0 } | on_axis | u16::from(named), items)
                }
            };
            let mut w = vec![same as u16, kind, count as u16, flags];
            w.extend_from_slice(&items);
            before = items;
            w
        })
        .collect()
}
