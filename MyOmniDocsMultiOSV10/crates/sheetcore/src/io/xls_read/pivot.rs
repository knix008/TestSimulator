//! Reads the pivot tables of a workbook: their views on the sheets and the sources they summarise, with the groups
//! and formulas in them. Data that is not in the workbook comes from the records of the cache.

use super::{area_of, chars_at, decode, Fctx, NameRec};
use crate::addr::Rect;
use crate::dates;
use crate::io::ods_features::a1_sheet;
use crate::io::xls_lite::{cfb_stream, err_of, f64_at, records, u16_at};
use crate::io::xls_write::pivot::{NEXT, PREVIOUS, SHOW, SUBTOTALS, UNITS};
use crate::io::pivot_records::{missing, Records};
use crate::model::{Doc, Pivot, PivotCalc, PivotField, PivotFilter, PivotGroup, PivotGroupItem, PivotStyle, PivotTop, PivotValue, Styles};
use crate::pivot::data::{all_items, Limits};
use crate::pivot::{calc, engine::Engine, func_caption, item_cmp, item_text};
use crate::value::Value;
use std::collections::HashMap;

type Rec<'a> = (usize, u16, &'a [u8]);

/// The data values standing as a field of their own on an axis.
const DATA_FIELD: u16 = 0xFFFE;

/// Where the data of a cache comes from.
#[derive(Default)]
struct Source {
    /// As the pivot table names it.
    text: String,
    fields: Vec<Field>,
    groups: Vec<PivotGroup>,
    calc: Vec<PivotCalc>,
    records: Records,
}

struct Field {
    name: String,
    /// The items pivot tables refer to by number, and which of them are calculated.
    items: Vec<Value>,
    made: Vec<bool>,
    /// Made by choosing items of another field.
    chosen: bool,
}

impl Field {
    fn text(&self, k: usize) -> Option<String> {
        self.items.get(k).map(item_text)
    }
}

/// A text with a 16-bit length, and where it ends.
fn xl_text(d: &[u8], at: usize) -> (String, usize) {
    let (n, wide) = (u16_at(d, at) as usize, d.get(at + 2).copied().unwrap_or(0) & 1 != 0);
    (chars_at(d, at + 3, n, wide), at + 3 + if wide { n * 2 } else { n })
}

/// The value of an item record.
fn value(t: u16, d: &[u8]) -> Option<Value> {
    Some(match t {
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
        _ => return None,
    })
}

/// A field of the stream as its records say it.
#[derive(Default)]
struct Raw {
    name: String,
    flags: u16,
    base: usize,
    groups: Vec<Value>,
    group_count: usize,
    atoms: Vec<Value>,
    atom_count: usize,
    /// The group of every item of the base.
    map: Vec<usize>,
    /// SXRNG and its start, end and step.
    range: Option<(u16, Vec<f64>)>,
    dates: bool,
}

/// The records of a cache: `listed` has the items by number, record by record, `loose` the other values one after
/// the other; the first `width` fields are those of the data.
fn stored(raw: &[Raw], width: usize, listed: &[&[u8]], loose: &[Value]) -> Records {
    let data = &raw[..width.min(raw.len())];
    let by_number = |f: &Raw| f.flags & 1 != 0;
    let others = data.iter().filter(|f| !by_number(f)).count();
    let n = if listed.is_empty() { loose.len().checked_div(others).unwrap_or(0) } else { listed.len() };
    let mut loose = loose.iter();
    let rows = (0..n).map(|r| {
        let d = listed.get(r).copied().unwrap_or_default();
        let mut at = 0;
        let row = data.iter().map(|f| {
            if !by_number(f) {
                return loose.next().cloned().unwrap_or_default();
            }
            let wide = f.flags & 0x0200 != 0;
            let k = if wide { u16_at(d, at) as usize } else { d.get(at).copied().unwrap_or(0xFF) as usize };
            at += 1 + wide as usize;
            f.atoms.get(k).cloned().unwrap_or_default()
        });
        row.collect()
    });
    let rows = rows.collect();
    Records { names: data.iter().map(|f| f.name.clone()).collect(), dates: data.iter().map(|f| f.dates).collect(), rows }
}

/// A formula with the fields or items its names stand for, and the item it is for.
#[derive(Default)]
struct Formula {
    tokens: Vec<u8>,
    names: Vec<(usize, Option<usize>)>,
    item: Option<(usize, usize)>,
}

impl Formula {
    /// The formula's text, when every name is known.
    fn text(&self, fx: &Fctx, name: &dyn Fn(usize, Option<usize>) -> Option<String>) -> Option<String> {
        let mut t = decode(&self.tokens, &[], (0, 0), fx)?;
        for (i, (f, k)) in self.names.iter().enumerate() {
            t = t.replace(&format!("pvx_{i}_"), &calc::quote(&name(*f, *k)?));
        }
        Some(format!("={t}"))
    }
}

/// The fields of a cache stream, with the groups and formulas in them.
fn fields(stream: &[u8], fx: &Fctx) -> Source {
    let mut raw: Vec<Raw> = Vec::new();
    // Formulas of items stand before the fields, that of a calculated field follows its name.
    let mut items: Vec<Formula> = Vec::new();
    let mut made: HashMap<usize, Formula> = HashMap::new();
    let (mut width, mut total) = (0, usize::MAX);
    let (mut listed, mut loose): (Vec<&[u8]>, Vec<Value>) = Default::default();
    for (_, t, d) in records(stream) {
        let open = match raw.len().checked_sub(1) {
            Some(i) => made.get_mut(&i),
            None => items.last_mut(),
        };
        match t {
            0x00C7 => raw.push(Raw { name: xl_text(d, 14).0, flags: u16_at(d, 0), base: u16_at(d, 4) as usize, group_count: u16_at(d, 8) as usize, atom_count: u16_at(d, 12) as usize, ..Default::default() }),
            0x00C6 => (width, total) = (u16_at(d, 10) as usize, u16_at(d, 12) as usize),
            0x00C8 => listed.push(d),
            0x000A => break,
            0x00F9 => {
                let n = u16_at(d, 0) as usize;
                let f = Formula { tokens: d.get(4..4 + n).unwrap_or_default().to_vec(), ..Default::default() };
                match raw.len() {
                    0 => items.push(f),
                    n => {
                        made.insert(n - 1, f);
                    }
                }
            }
            0x00F6 => {
                if let Some(f) = open {
                    f.names.push((u16_at(d, 2) as usize, None));
                }
            }
            0x00F8 => {
                if let Some(n) = open.and_then(|f| f.names.last_mut()) {
                    *n = (u16_at(d, 0) as usize, Some(u16_at(d, 2) as usize));
                }
            }
            0x00F2 => {
                if let Some(f) = open {
                    f.item = Some(((u16_at(d, 2) & 0x03FF) as usize, 0));
                }
            }
            0x00F5 => {
                if let Some(i) = open.and_then(|f| f.item.as_mut()) {
                    i.1 = u16_at(d, 0) as usize;
                }
            }
            0x00D8 => {
                if let Some(f) = raw.last_mut() {
                    f.range = Some((u16_at(d, 0), Vec::new()));
                }
            }
            0x00D9 => {
                if let Some(f) = raw.last_mut() {
                    f.map.extend(d.chunks_exact(2).map(|c| u16_at(c, 0) as usize));
                }
            }
            _ => {
                let n = raw.len();
                let (Some(v), Some(f)) = (value(t, d), raw.last_mut()) else { continue };
                if !listed.is_empty() {
                    loose.push(v);
                } else if f.groups.len() < f.group_count {
                    f.groups.push(v);
                } else if let Some((_, r)) = f.range.as_mut().filter(|r| r.1.len() < 3) {
                    r.push(v.as_num().unwrap_or(0.0));
                } else if f.atoms.len() < f.atom_count {
                    f.dates |= t == 0x00CE;
                    f.atoms.push(v);
                } else if n >= total {
                    loose.push(v);
                }
            }
        }
    }
    for (k, f) in raw.iter_mut().filter(|f| f.flags & 1 == 0).enumerate() {
        f.dates |= f.flags & 0x0800 != 0 && loose.get(k).is_none_or(|v| !matches!(v, Value::Str(_)));
    }
    let mut s = Source { records: stored(&raw, width, &listed, &loose), ..Default::default() };
    for f in &raw {
        let grouped = f.group_count > 0;
        let items = if grouped { f.groups.clone() } else { f.atoms.clone() };
        s.fields.push(Field { name: f.name.clone(), made: vec![false; items.len()], items, chosen: grouped && f.range.is_none() });
    }
    let base_of = |i: usize| Some(raw[i].base).filter(|b| *b < raw.len()).unwrap_or(i);
    // Ranges first: chosen items may stand on them.
    for (i, f) in raw.iter().enumerate() {
        let Some((bits, r)) = f.range.as_ref().filter(|r| r.1.len() == 3) else { continue };
        let by = UNITS[(bits >> 2 & 7) as usize];
        let number = by == "number";
        let (start, step) = (r[0], r[2]);
        let end = if number { r[1] } else { (r[1] - 1.0).ceil().max(start) };
        let whole = start.fract() == 0.0 && step.fract() == 0.0 && raw[base_of(i)].atoms.iter().all(|v| v.as_num().is_none_or(|n| n.fract() == 0.0));
        // Groups are known by their place: the names of months differ from language to language.
        for (v, t) in s.fields[i].items.iter_mut().zip(all_items(by, &Limits { start, end, step, whole, ..Default::default() })) {
            if matches!(v, Value::Str(_)) {
                *v = Value::Str(t);
            }
        }
        s.groups.push(PivotGroup {
            name: f.name.clone(),
            field: raw[base_of(i)].name.clone(),
            by: by.into(),
            start: (bits & 1 == 0).then_some(start),
            end: (bits & 2 == 0).then_some(end),
            step: (number || (by == "days" && step > 1.0)).then_some(step),
            groups: Vec::new(),
        });
    }
    for (i, f) in raw.iter().enumerate().filter(|(i, _)| s.fields[*i].chosen) {
        let base = base_of(i);
        let mut g = PivotGroup { name: f.name.clone(), field: raw[base].name.clone(), by: "items".into(), ..Default::default() };
        for k in 0..s.fields[i].items.len() {
            let name = s.fields[i].text(k).unwrap_or_default();
            let items: Vec<String> = f.map.iter().enumerate().filter(|(_, x)| **x == k).filter_map(|(b, _)| s.fields[base].text(b)).collect();
            // An item on its own is no group.
            if !items.is_empty() && !(items.len() == 1 && items[0] == name) {
                g.groups.push(PivotGroupItem { name, items });
            }
        }
        s.groups.push(g);
    }
    for (i, f) in raw.iter().enumerate().filter(|(_, f)| f.flags & 0x8000 != 0) {
        let formula = made.get(&i).and_then(|x| x.text(fx, &|f, _| raw.get(f).map(|f| f.name.clone()))).unwrap_or_default();
        s.calc.push(PivotCalc { name: f.name.clone(), formula, field: String::new() });
    }
    for x in &items {
        let Some((f, k)) = x.item else { continue };
        let formula = x.text(fx, &|f, k| s.fields.get(f)?.text(k?)).unwrap_or_default();
        let Some(field) = s.fields.get_mut(f) else { continue };
        if let (Some(m), Some(name)) = (field.made.get_mut(k), field.items.get(k).map(item_text)) {
            *m = true;
            s.calc.push(PivotCalc { name, formula, field: field.name.clone() });
        }
    }
    s
}

/// The sources listed in the globals (no text: not cells of this workbook).
fn sources(file: &[u8], globals: &[Rec], names: &[NameRec], fx: &Fctx) -> Vec<Source> {
    let mut out: Vec<Source> = Vec::new();
    for &(_, t, d) in globals {
        match t {
            0x00D5 => {
                let stream = cfb_stream(file, &[&format!("{:04X}", u16_at(d, 0))]).unwrap_or_default();
                out.push(fields(&stream, fx));
            }
            0x0051 => {
                let Some(s) = out.last_mut() else { continue };
                let (name, _) = xl_text(d, 6);
                let b = |i: usize| d.get(i).copied().unwrap_or(0) as u32;
                let r = Rect::new(u16_at(d, 0) as u32, b(4), u16_at(d, 2) as u32, b(5));
                // "This workbook" and the sheet; a path or another file starts differently.
                if let Some(sheet) = name.strip_prefix('\u{2}') {
                    s.text = format!("{}!{}", a1_sheet(sheet), r.a1());
                }
            }
            0x0052 => {
                // A named range of this workbook (no file name follows).
                let Some(s) = out.last_mut() else { continue };
                let (name, end) = xl_text(d, 0);
                let named = names.iter().find(|n| n.name.eq_ignore_ascii_case(&name) && area_of(&n.rgce, fx).is_some());
                if let (Some(n), 0) = (named, u16_at(d, end)) {
                    s.text = decode(&n.rgce, &[], (0, 0), fx).unwrap_or_default().replace('$', "");
                }
            }
            _ => {}
        }
    }
    out
}

fn function(n: u16) -> Option<&'static str> {
    SUBTOTALS.get(n as usize).copied()
}

/// Puts the pivot tables of every sheet back; `sheets` gives the records of each.
pub(super) fn read(file: &[u8], globals: &[Rec], sheets: &[&[Rec]], names: &[NameRec], fx: &Fctx, formats: &HashMap<u16, String>, doc: &mut Doc, styles: &mut Styles) {
    if sheets.iter().all(|s| s.iter().all(|r| r.1 != 0x00B0)) {
        return;
    }
    let mut sources = sources(file, globals, names, fx);
    for s in &mut sources {
        if missing(doc, 0, &s.text) {
            s.text = std::mem::take(&mut s.records).place(doc, styles).unwrap_or_default();
        }
    }
    let mut n = 0;
    for (si, recs) in sheets.iter().enumerate() {
        let mut at = 0;
        while let Some(k) = recs[at..].iter().position(|r| r.1 == 0x00B0).map(|k| at + k) {
            let end = recs[k + 1..].iter().position(|r| r.1 == 0x00B0).map_or(recs.len(), |e| k + 1 + e);
            at = end;
            let Some(mut p) = view(&recs[k..end], &sources, formats) else { continue };
            // A table that cannot be worked out again from the cells stays the cells it shows.
            if Engine::new(doc, si, &p, false).is_err() {
                continue;
            }
            n += 1;
            p.id = format!("pivot{n}");
            doc.sheet_mut(si).pivots.push(p);
        }
    }
}

/// A field of a view.
#[derive(Default)]
struct Seen {
    name: String,
    caption: String,
    items: Vec<Entry>,
    /// The bits of the subtotal functions, and those of SXVDEX with what it sorts and ranks by.
    subtotals: u16,
    extended: u32,
    sort_by: u16,
    top_by: u16,
}

struct Entry {
    item: usize,
    text: Option<String>,
    hidden: bool,
    folded: bool,
    made: bool,
}

impl Seen {
    /// The items shown, when some are hidden.
    fn shown(&self) -> Option<Vec<String>> {
        self.items.iter().any(|i| i.hidden).then(|| self.items.iter().filter(|i| !i.hidden).filter_map(|i| i.text.clone()).collect())
    }

    /// The subtotal functions chosen.
    fn functions(&self) -> Vec<String> {
        let mut v: Vec<String> = if self.subtotals & 1 != 0 { vec!["auto".into()] } else { Vec::new() };
        v.extend(SUBTOTALS.iter().enumerate().filter(|(k, _)| self.subtotals & (2 << k) != 0).map(|(_, s)| s.to_string()));
        v
    }
}

/// One pivot table from its SXVIEW record and those after it.
fn view(recs: &[Rec], sources: &[Source], formats: &HashMap<u16, String>) -> Option<Pivot> {
    let d = recs[0].2;
    let w = |i: usize| u16_at(d, i);
    let wide = |d: &[u8], i: usize| d.get(i).copied().unwrap_or(0) & 1 != 0;
    let optional = |d: &[u8], len: usize, at: usize| match u16_at(d, len) {
        0xFFFF => String::new(),
        n => chars_at(d, at + 1, n as usize, wide(d, at)),
    };
    let source = sources.get(w(14) as usize).filter(|s| !s.text.is_empty())?;
    let (row_count, col_count, page_count, flags) = (w(24), w(26), w(28), w(36));
    let mut p = Pivot { name: chars_at(d, 45, w(40) as usize, wide(d, 44)), source: source.text.clone(), groups: source.groups.clone(), calc: source.calc.clone(), row_totals: flags & 1 != 0, col_totals: flags & 2 != 0, ..Default::default() };
    let mut fields: Vec<Seen> = Vec::new();
    let mut axes: Vec<Vec<u16>> = Vec::new();
    let mut pages: Vec<(u16, u16)> = Vec::new();
    let mut values: Vec<&[u8]> = Vec::new();
    let mut compact = false;
    for &(_, t, d) in &recs[1..] {
        match t {
            0x00B1 => {
                let caption = optional(d, 8, 10);
                let name = source.fields.get(fields.len()).map(|f| f.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| caption.clone());
                fields.push(Seen { caption: if caption == name { String::new() } else { caption }, name, subtotals: u16_at(d, 4), ..Default::default() });
            }
            0x00B2 if u16_at(d, 0) == 0 => {
                let i = fields.len().checked_sub(1)?;
                let (bits, item) = (u16_at(d, 2), u16_at(d, 4) as usize);
                let of = source.fields.get(i);
                let mut text = of.and_then(|f| f.text(item));
                // A group made by hand is called as the table calls it.
                let named = optional(d, 6, 8);
                if let (true, Some(old), Some(g)) = (!named.is_empty() && of.is_some_and(|f| f.chosen), text.clone(), p.groups.iter_mut().find(|g| g.name == fields[i].name)) {
                    if let Some(g) = g.groups.iter_mut().find(|x| x.name == old) {
                        g.name = named.clone();
                        text = Some(named);
                    }
                }
                let made = of.is_some_and(|f| f.made.get(item) == Some(&true));
                fields[i].items.push(Entry { item, text, hidden: bits & 1 != 0, folded: bits & 2 != 0, made });
            }
            0x0100 => {
                let f = fields.last_mut()?;
                f.extended = u16_at(d, 0) as u32 | (u16_at(d, 2) as u32) << 16;
                (f.sort_by, f.top_by) = (u16_at(d, 4), u16_at(d, 6));
            }
            0x00B4 => axes.push(d.chunks_exact(2).map(|c| u16_at(c, 0)).collect()),
            0x00B6 => pages.extend(d.chunks_exact(6).map(|c| (u16_at(c, 0), u16_at(c, 2)))),
            0x00C5 => values.push(d),
            0x00F1 => {
                let options = u16_at(d, 16);
                let mut at = 24;
                let mut next = |len: usize| {
                    let t = optional(d, len, at);
                    if u16_at(d, len) != 0xFFFF {
                        at += 1 + u16_at(d, len) as usize * if wide(d, at) { 2 } else { 1 };
                    }
                    t
                };
                let (error, empty) = (next(2), next(4));
                p.error_text = if options & 0x20 != 0 { error } else { String::new() };
                p.empty_text = if options & 0x40 != 0 { empty } else { String::new() };
            }
            // What newer programs add: the table style, and whether labels share a column.
            0x0864 if d.get(4..6) == Some(&[0x00, 0x1E]) => {
                let (bits, n) = (u16_at(d, 12), u16_at(d, 14) as usize);
                let name = chars_at(d, 16, n, true);
                let on = |b: u16| bits & b != 0;
                let style = PivotStyle { name, row_stripes: on(4), col_stripes: on(8), row_headers: on(16), col_headers: on(32) };
                p.style = Some(style).filter(|s| !s.name.is_empty() && *s != PivotStyle { name: "PivotStyleLight16".into(), ..Default::default() });
            }
            0x0864 if d.get(4..6) == Some(&[0x17, 0x19]) => compact |= u16_at(d, 6) & 8 != 0,
            _ => {}
        }
    }
    let mut axes = axes.into_iter();
    let mut take = |n: u16| if n > 0 { axes.next().unwrap_or_default() } else { Vec::new() };
    let (mut rows, mut cols) = (take(row_count), take(col_count));
    for (on_rows, list) in [(true, &mut rows), (false, &mut cols)] {
        if let Some(at) = list.iter().position(|f| *f == DATA_FIELD) {
            list.remove(at);
            if values.len() > 1 {
                p.values_on_rows = on_rows;
                p.values_at = (at < list.len()).then_some(at);
            }
        }
    }
    let get = |f: u16| fields.get(f as usize);
    let names = |list: &[u16]| -> Option<Vec<String>> { list.iter().map(|f| get(*f).map(|f| f.name.clone())).collect() };
    (p.rows, p.cols) = (names(&rows)?, names(&cols)?);

    // The form of the labels is that of the first row field.
    if let Some(f) = rows.first().or(cols.first()).and_then(|f| get(*f)) {
        p.form = if f.extended & 1 << 21 == 0 { "" } else if compact { "compact" } else { "outline" }.into();
        p.blank_rows = f.extended & 1 << 22 != 0;
        p.subtotals_top = !p.form.is_empty() && f.extended & 1 << 23 != 0;
    }
    // Only outer fields have subtotals, whatever the file says of the innermost.
    let outer: Vec<u16> = [&rows, &cols].into_iter().flat_map(|l| l.iter().take(l.len().saturating_sub(1)).copied()).collect();
    p.subtotals = outer.first().or(rows.first()).or(cols.first()).and_then(|f| get(*f)).is_none_or(|f| !f.functions().is_empty());
    let usual: Vec<String> = if p.subtotals { vec!["auto".into()] } else { Vec::new() };
    for (i, f) in fields.iter().enumerate() {
        let mut set = PivotField { field: f.name.clone(), caption: f.caption.clone(), ..Default::default() };
        set.collapsed = f.items.iter().filter(|x| x.folded).filter_map(|x| x.text.clone()).collect();
        let on_axis = rows.iter().chain(&cols).any(|x| *x as usize == i);
        if f.extended & 1 << 9 != 0 {
            set.sort = if f.extended & 1 << 10 != 0 { "asc" } else { "desc" }.into();
            set.sort_by = Some(f.sort_by as usize).filter(|b| *b < values.len());
        } else if on_axis {
            let real: Vec<usize> = f.items.iter().filter(|x| !x.made).map(|x| x.item).collect();
            let ranged = p.groups.iter().any(|g| g.name == f.name && g.by != "items");
            let all = &source.fields.get(i)?.items;
            // Groups made by hand stand by the names the table gives them.
            let named = source.fields[i].chosen;
            let text = |k: usize| match f.items.iter().find(|x| named && x.item == k).and_then(|x| x.text.clone()) {
                Some(t) if all.get(k).is_some_and(|v| matches!(v, Value::Str(_))) => Value::Str(t),
                _ => all.get(k).cloned().unwrap_or_default(),
            };
            if !real.windows(2).all(|w| if ranged { w[0] < w[1] } else { item_cmp(&text(w[0]), &text(w[1])).is_le() }) {
                set.sort = "manual".into();
                set.order = f.items.iter().filter_map(|x| x.text.clone()).collect();
            }
        }
        if f.extended & 1 << 11 != 0 && (f.top_by as usize) < values.len() {
            set.top = Some(PivotTop { n: (f.extended >> 24) as f64, kind: "items".into(), bottom: f.extended & 1 << 12 == 0, by: f.top_by as usize });
        }
        if outer.contains(&(i as u16)) && f.functions() != usual {
            set.subtotals = Some(f.functions());
        }
        if set != (PivotField { field: f.name.clone(), ..Default::default() }) {
            p.fields.push(set);
        }
    }

    for (f, item) in &pages {
        let f = get(*f)?;
        let items = match f.items.get(*item as usize) {
            Some(e) => Some(vec![e.text.clone()?]),
            None => f.shown(),
        };
        p.filters.push(PivotFilter { field: f.name.clone(), items, ..Default::default() });
    }
    for f in rows.iter().chain(&cols).filter_map(|f| get(*f)) {
        if let Some(items) = f.shown() {
            p.filters.push(PivotFilter { field: f.name.clone(), items: Some(items), ..Default::default() });
        }
    }
    for d in values {
        let f = get(u16_at(d, 0))?;
        let func = function(u16_at(d, 2))?.to_string();
        let caption = optional(d, 12, 14).trim_end().to_string();
        let default = [true, false].iter().any(|ko| func_caption(&func, &f.name, *ko) == caption);
        let mut v = PivotValue { field: f.name.clone(), func, name: if default { String::new() } else { caption }, ..Default::default() };
        let df = u16_at(d, 4) as usize;
        v.show_as = SHOW.get(df)?.to_string();
        if let Some(base) = get(u16_at(d, 6)).filter(|_| (1..=4).contains(&df)) {
            v.base_field = base.name.clone();
            if df < 4 {
                v.base_item = match u16_at(d, 8) {
                    PREVIOUS => "@previous".into(),
                    NEXT => "@next".into(),
                    k => base.items.get(k as usize).and_then(|x| x.text.clone()).unwrap_or_default(),
                };
            }
        }
        let fmt = u16_at(d, 10);
        if let Some(code) = formats.get(&fmt).cloned().or_else(|| crate::io::xlsx::builtin_format(fmt as u32).map(str::to_string)).filter(|_| fmt > 0) {
            let percent = !matches!(v.show_as.as_str(), "" | "diff" | "running" | "index");
            if !(percent && code == "0.00%") && code != "General" {
                v.num_fmt = code;
            }
        }
        p.values.push(v);
    }
    // The view starts below the report filters and the empty row under them.
    let above = if page_count > 0 { page_count as u32 + 1 } else { 0 };
    (p.r, p.c) = ((w(0) as u32).saturating_sub(above), w(4) as u32);
    p.range = Some(Rect::new(p.r, p.c, w(2) as u32, w(6) as u32));
    Some(p)
}
