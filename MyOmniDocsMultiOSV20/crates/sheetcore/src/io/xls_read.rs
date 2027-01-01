//! The BIFF8 (.xls) reader used on every platform: values, formulas (decoded from their tokens), styles, sheet
//! layout (widths, heights, hidden lines, outline, frozen panes, zoom, gridlines, tab colour), merges, defined names,
//! hyperlinks, conditional formats, data validation, the auto-filter, sheet and workbook protection, pictures, shapes,
//! form controls, notes (`objects`), charts, pivot tables
//! and, from the stream `xls_extras` keeps, what the format has no records for.
//! Files in older BIFF versions are left to the fallback readers.

use super::xls_draw;
use super::xls_lite::{cfb_stream, err_of, f64_at, records, rk, u16_at, u32_at, unicode_string, Segs};
use super::xls_write::{DEFAULT_PALETTE, FUNCS};
use super::{input_for_value, Loaded};
use crate::addr::{col_name, Rect};
use crate::model::{
    BookProtection, BorderSide, Borders, Chart, DefName, Doc, Filter, Password, Rule, Sheet, SheetProtection, Style, Styles, Validation,
};
use crate::value::Value;
use serde_json::{json, Value as Json};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

mod cf12;
mod chart;
mod objects;
mod outline;
mod pivot;

type Rec<'a> = (usize, u16, &'a [u8]);

/// The bound kind of a sheet that is one chart.
const CHART_SHEET: u8 = 2;

// ───────────────────────── globals

struct FontRec {
    name: String,
    twips: u16,
    italic: bool,
    strike: bool,
    bold: bool,
    /// 1 one line, 2 two, 0x21 and 0x22 the same for accounting.
    underline: u8,
    /// 1 raised, 2 lowered.
    vert: u8,
    color: u16,
}

#[derive(Clone, Copy, Default)]
struct XfRec {
    font: u16,
    fmt: u16,
    flags: u16,
    align: u8,
    rot: u8,
    indent: u8,
    b1: u32,
    b2: u32,
    fill: u16,
}

struct NameRec {
    grbit: u16,
    itab: u16,
    name: String,
    rgce: Vec<u8>,
}

/// A supporting book: this workbook, the add-in functions, or another file with what was last read of it.
#[derive(Default)]
struct Book {
    own: bool,
    path: String,
    sheets: Vec<String>,
    /// External names (or add-in functions).
    names: Vec<String>,
    cells: Vec<(usize, u32, u32, Value)>,
    /// The sheet the cached cells that follow belong to.
    at: usize,
}

impl Book {
    /// The file name, for another workbook.
    fn book(&self) -> Option<&str> {
        Some(crate::links::file_name(&self.path)).filter(|p| !p.is_empty())
    }

    /// SUPBOOK: the number of sheets, the encoded path, the sheet names.
    fn other(d: &[u8]) -> Book {
        let n = u16_at(d, 0) as usize;
        let mut b = Book::default();
        if d.len() <= 4 {
            return b;
        }
        let mut p = 2;
        let text = |p: &mut usize| {
            let cch = u16_at(d, *p) as usize;
            let wide = d.get(*p + 2).copied().unwrap_or(0) & 1 != 0;
            let s = chars_at(d, *p + 3, cch, wide);
            *p += 3 + if wide { cch * 2 } else { cch };
            s
        };
        // 1 starts an encoded path: 1 + letter is a drive, 2 the same drive, 3 a folder, 4 the folder above.
        let raw = text(&mut p);
        let mut it = raw.chars().peekable();
        while let Some(c) = it.next() {
            match c {
                '\u{1}' if b.path.is_empty() && it.peek() != Some(&'\u{1}') => {}
                '\u{1}' => match it.next() {
                    Some('@') => b.path.push_str("\\\\"),
                    Some(d) => b.path.push_str(&format!("{d}:\\")),
                    None => {}
                },
                '\u{2}' | '\u{6}' | '\u{7}' | '\u{8}' => {}
                '\u{3}' => b.path.push('\\'),
                '\u{4}' => b.path.push_str("..\\"),
                '\u{5}' => {
                    it.next(); // the length of an address that follows as it is
                }
                c => b.path.push(c),
            }
        }
        for _ in 0..n {
            if p >= d.len() {
                break;
            }
            b.sheets.push(text(&mut p));
        }
        b
    }

    /// CRN: a run of cached cells in one row.
    fn cached(&mut self, d: &[u8]) {
        let (last, first, row) = (d.first().copied().unwrap_or(0) as u32, d.get(1).copied().unwrap_or(0) as u32, u16_at(d, 2) as u32);
        let mut p = 4;
        for c in first..=last {
            let v = match d.get(p) {
                Some(1) => Value::Num(f64_at(d, p + 1)),
                Some(2) => {
                    let cch = u16_at(d, p + 1) as usize;
                    let wide = d.get(p + 3).copied().unwrap_or(0) & 1 != 0;
                    let s = chars_at(d, p + 4, cch, wide);
                    p += 4 + if wide { cch * 2 } else { cch };
                    self.cells.push((self.at, row, c, Value::Str(s)));
                    continue;
                }
                Some(4) => Value::Bool(d.get(p + 1) == Some(&1)),
                Some(0x10) => Value::Err(err_of(d.get(p + 1).copied().unwrap_or(0x2A))),
                Some(_) => Value::Empty,
                None => return,
            };
            p += 9;
            self.cells.push((self.at, row, c, v));
        }
    }

    fn link(&self) -> Option<crate::links::Link> {
        let mut l = crate::links::Link { book: self.book()?.to_string(), target: self.path.clone(), ..Default::default() };
        l.sheets = self.sheets.iter().map(|n| crate::links::LinkSheet { name: n.clone(), ..Default::default() }).collect();
        for (s, r, c, v) in self.cells.iter().filter(|x| !x.3.is_empty()) {
            if let Some(s) = l.sheets.get_mut(*s) {
                s.cells.insert(crate::addr::cell_name(*r, *c), v.to_json());
            }
        }
        Some(l)
    }
}

/// Cells with array formulas: sheet, row, column.
pub(crate) type Arrays = HashSet<(usize, u32, u32)>;

/// What formulas need to turn tokens back into text.
struct Fctx<'a> {
    sheets: &'a [String],
    /// EXTERNSHEET entries: (supporting book, first sheet, last sheet).
    externs: &'a [(u16, u16, u16)],
    books: &'a [Book],
    names: &'a [String],
}

struct Palette([u32; 56]);

impl Palette {
    fn hex(&self, icv: u16) -> Option<String> {
        let rgb = match icv {
            0..=7 => [0x000000, 0xFFFFFF, 0xFF0000, 0x00FF00, 0x0000FF, 0xFFFF00, 0xFF00FF, 0x00FFFF][icv as usize],
            8..=63 => self.0[icv as usize - 8],
            _ => return None,
        };
        Some(format!("#{rgb:06x}"))
    }
}

/// Reads an .xls file. Errors (not a BIFF8 workbook) leave the file to the fallback readers.
pub fn read(bytes: &[u8]) -> Result<Loaded, String> {
    let (mut loaded, arrays) = read_parts(bytes)?;
    if !super::xls_extras::restore(bytes, &mut loaded) {
        crate::links::mark_older(&mut loaded.doc, &arrays);
    }
    Ok(loaded)
}

/// What the workbook stream itself says, without the parts stored beside it.
#[cfg(test)]
pub(crate) fn read_plain(bytes: &[u8]) -> Result<Loaded, String> {
    read_parts(bytes).map(|x| x.0)
}

/// The same with the cells that hold array formulas.
pub(crate) fn read_parts(bytes: &[u8]) -> Result<(Loaded, Arrays), String> {
    let stream = cfb_stream(bytes, &["Workbook", "Book"]).map_err(|e| format!("not a readable xls file: {e}"))?;
    let recs = records(&stream);
    match recs.first() {
        Some(&(_, 0x0809, d)) if u16_at(d, 0) == 0x0600 => {}
        _ => return Err("not a BIFF8 workbook".into()),
    }
    let mut fonts: Vec<FontRec> = Vec::new();
    let mut formats: HashMap<u16, String> = HashMap::new();
    let mut xfs: Vec<XfRec> = Vec::new();
    let mut pal = Palette(DEFAULT_PALETTE);
    let mut bound: Vec<(usize, bool, String, u8)> = Vec::new();
    let mut sst: Vec<(String, Vec<(u16, u16)>)> = Vec::new();
    let mut name_recs: Vec<NameRec> = Vec::new();
    let mut externs: Vec<(u16, u16, u16)> = Vec::new();
    let mut books: Vec<Book> = Vec::new();
    let mut date1904 = false;
    let mut active_tab = 0usize;
    let (mut book_protect, mut book_windows, mut book_hash) = (false, false, 0u16);
    let mut k = 1;
    let mut globals_end = recs.len();
    while k < recs.len() {
        let (_, t, d) = recs[k];
        match t {
            0x000A => {
                globals_end = k;
                break;
            }
            0x0022 => date1904 = u16_at(d, 0) == 1,
            0x003D => active_tab = u16_at(d, 10) as usize,
            0x0012 => book_protect = u16_at(d, 0) == 1,
            0x0019 => book_windows = u16_at(d, 0) == 1,
            0x0013 => book_hash = u16_at(d, 0),
            0x0031 => fonts.push(FontRec {
                twips: u16_at(d, 0),
                italic: u16_at(d, 2) & 0x02 != 0,
                strike: u16_at(d, 2) & 0x08 != 0,
                color: u16_at(d, 4),
                bold: u16_at(d, 6) >= 700,
                underline: d.get(10).copied().unwrap_or(0),
                vert: d.get(8).copied().unwrap_or(0),
                name: short_string(d, 14),
            }),
            0x041E => {
                formats.insert(u16_at(d, 0), unicode_string(d, 2, true));
            }
            0x00E0 => xfs.push(XfRec {
                font: u16_at(d, 0),
                fmt: u16_at(d, 2),
                flags: u16_at(d, 4),
                align: d.get(6).copied().unwrap_or(0),
                rot: d.get(7).copied().unwrap_or(0),
                indent: d.get(8).copied().unwrap_or(0),
                b1: u32_at(d, 10),
                b2: u32_at(d, 14),
                fill: u16_at(d, 18),
            }),
            0x0092 => {
                let n = (u16_at(d, 0) as usize).min(56);
                for i in 0..n {
                    let at = 2 + i * 4;
                    if let Some(b) = d.get(at..at + 3) {
                        pal.0[i] = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
                    }
                }
            }
            0x0085 => bound.push((u32_at(d, 0) as usize, d.get(4).copied().unwrap_or(0) & 3 != 0, short_string(d, 6), d.get(5).copied().unwrap_or(0))),
            0x01AE => {
                // SUPBOOK: this workbook (0x0401), an add-in (0x3A01) or another file.
                let own = d.len() == 4 && u16_at(d, 2) == 0x0401;
                books.push(if own { Book { own, ..Default::default() } } else { Book::other(d) });
            }
            0x0059 => {
                if let Some(b) = books.last_mut() {
                    b.at = u16_at(d, 2) as usize;
                }
            }
            0x005A => {
                if let Some(b) = books.last_mut() {
                    b.cached(d);
                }
            }
            0x0023 => {
                if let Some(b) = books.last_mut() {
                    b.names.push(short_string(d, 6));
                }
            }
            0x0017 => {
                for i in 0..u16_at(d, 0) as usize {
                    let at = 2 + i * 6;
                    externs.push((u16_at(d, at), u16_at(d, at + 2), u16_at(d, at + 4)));
                }
            }
            0x0018 => {
                let grbit = u16_at(d, 0);
                let cch = d.get(3).copied().unwrap_or(0) as usize;
                let cce = u16_at(d, 4) as usize;
                let itab = u16_at(d, 8);
                let wide = d.get(14).copied().unwrap_or(0) & 1 != 0;
                let start = 15;
                let end = start + if wide { cch * 2 } else { cch };
                let name = chars_at(d, start, cch, wide);
                let rgce = d.get(end..(end + cce).min(d.len())).unwrap_or(&[]).to_vec();
                let name = if grbit & 0x20 != 0 { builtin_name(name.chars().next().map(|c| c as u32).unwrap_or(0xFF)) } else { name };
                name_recs.push(NameRec { grbit, itab, name, rgce });
            }
            0x00FC => {
                let mut segs = vec![d];
                let mut j = k + 1;
                while j < recs.len() && recs[j].1 == 0x003C {
                    segs.push(recs[j].2);
                    j += 1;
                }
                let count = u32_at(d, 4) as usize;
                let mut s = Segs { segs, seg: 0, pos: 8.min(d.len()) };
                for _ in 0..count {
                    if s.at_end() {
                        break;
                    }
                    sst.push(s.rich_string());
                }
                k = j - 1;
            }
            _ => {}
        }
        k += 1;
    }
    let blips = xls_draw::read_blips(&recs[..globals_end.min(recs.len())]);
    let files = xls_draw::files_in(bytes);
    // Worksheets only; the active tab counts every sheet.
    let all_names: Vec<String> = bound.iter().map(|b| b.2.clone()).collect();
    let name_list: Vec<String> = name_recs.iter().map(|n| n.name.clone()).collect();
    let fx = Fctx { sheets: &all_names, externs: &externs, books: &books, names: &name_list };
    let mut styles = Styles::default();
    let mut st = StyleCx { fonts: &fonts, formats: &formats, xfs: &xfs, pal: &pal, cache: HashMap::new() };
    let shift = if date1904 { 1462.0 } else { 0.0 };
    let mut arrays = Arrays::new();
    let mut sheets: Vec<Sheet> = Vec::new();
    let mut tab_of: Vec<Option<usize>> = Vec::new();
    // The records of each sheet, and the charts with where they stand.
    let mut parts: Vec<&[Rec]> = Vec::new();
    let mut charts: Vec<ReadChart> = Vec::new();
    let chart_cx = chart::ChartCx { fx: &fx, formats: &formats, tabs: bound.iter().map(|b| b.2.clone()).collect() };
    for (pos, hidden, name, kind) in &bound {
        let start = recs.binary_search_by_key(pos, |r| r.0).ok();
        if *kind != 0 {
            // A sheet that is one chart becomes a sheet with that chart.
            if let (CHART_SHEET, Some(start)) = (*kind, start) {
                if let Some(chart) = chart::read(&recs[start + 1..sheet_end(&recs, start)], &chart_cx) {
                    tab_of.push(Some(sheets.len()));
                    charts.push(ReadChart { home: sheets.len(), at: [20.0, 20.0, 900.0, 560.0], chart });
                    let mut sheet = Sheet::new(name);
                    sheet.hidden = *hidden;
                    sheet.make_chart_sheet();
                    chart_sheet_page(&recs[start + 1..sheet_end(&recs, start)], &mut sheet, &pal);
                    parts.push(&[]);
                    sheets.push(sheet);
                    continue;
                }
            }
            tab_of.push(None);
            continue;
        }
        tab_of.push(Some(sheets.len()));
        let mut sheet = Sheet::new(name);
        sheet.hidden = *hidden;
        let part = start.map_or(&[][..], |s| &recs[s + 1..sheet_end(&recs, s)]);
        sheet.misc.code_name = super::xls_macro::code_name(part);
        let mut own = Vec::new();
        let drawn = read_sheet(part, &mut sheet, &fx, &mut st, &mut styles, &sst, shift, &blips, &files, &mut own);
        arrays.extend(own.into_iter().map(|(r, c)| (sheets.len(), r, c)));
        for c in drawn {
            if let Some(mut chart) = chart::read(c.recs, &chart_cx) {
                if !c.anchor.is_empty() {
                    chart.extra.insert("anchor".into(), json!(c.anchor));
                }
                if !c.alt.is_empty() {
                    chart.extra.insert("alt".into(), json!(c.alt));
                }
                if let Some(m) = c.action {
                    chart.extra.insert("macro".into(), json!(m));
                }
                charts.push(ReadChart { home: sheets.len(), at: c.at, chart });
            }
        }
        parts.push(part);
        sheets.push(sheet);
    }
    place_charts(charts, &mut sheets);
    // Defined names and auto-filter ranges.
    let mut names = Vec::new();
    for n in &name_recs {
        if n.grbit & 0x20 != 0 {
            if matches!(n.name.as_str(), "Print_Area" | "Print_Titles") && n.itab > 0 {
                if let (Some(Some(si)), Some(text)) = (tab_of.get(n.itab as usize - 1), decode(&n.rgce, &[], (0, 0), &fx)) {
                    crate::pagesetup::apply_name_to(&mut sheets[*si], &n.name, &text);
                }
            }
            if n.name == "_FilterDatabase" && n.itab > 0 {
                if let (Some(Some(si)), Some(range)) = (tab_of.get(n.itab as usize - 1), area_of(&n.rgce, &fx)) {
                    let s = &mut sheets[*si];
                    let columns = std::mem::take(&mut s.filter.get_or_insert_with(|| Filter { range, columns: Default::default() }).columns);
                    s.filter = Some(Filter { range, columns });
                }
            }
            continue;
        }
        // (Bit 3: a procedure of the macros.)
        if n.grbit & 0x09 != 0 || n.name.starts_with("_xl") || n.name.is_empty() {
            continue;
        }
        if let Some(text) = decode(&n.rgce, &[], (0, 0), &fx) {
            let scope = tab_of.get((n.itab as usize).wrapping_sub(1)).copied().flatten().map(|si| sheets[si].name.clone());
            names.push(DefName::new(&n.name, &text).scoped(scope));
        }
    }
    // Filters whose range came only from the sheet: the AUTOFILTER columns are offsets into it.
    for s in &mut sheets {
        if let Some(f) = &mut s.filter {
            let base = f.range.c1;
            let cols = std::mem::take(&mut f.columns);
            f.columns = cols.into_iter().map(|(k, v)| (k.parse::<u32>().map(|o| (base + o).to_string()).unwrap_or(k), v)).collect();
        }
        // Rows of the auto-filter that are hidden are the filter's, not the user's: they come back from the criteria.
        if let Some(f) = s.filter.as_ref().filter(|f| !f.columns.is_empty()) {
            let (a, b) = (f.range.r1 + 1, f.range.r2);
            s.hidden_rows.retain(|r| *r < a || *r > b);
        }
    }
    if sheets.is_empty() {
        sheets.push(Sheet::new("Sheet1"));
    }
    let active = tab_of.get(active_tab).copied().flatten().unwrap_or(0).min(sheets.len() - 1);
    let protection = book_protect.then(|| BookProtection {
        password: if book_hash != 0 { Password { hash: Some(format!("{book_hash:04X}")), ..Default::default() } } else { Password::default() },
        structure: true,
        windows: book_windows,
    });
    if let (Some(code), Some(first)) = (super::xls_macro::code_name(&recs[..globals_end.min(recs.len())]), sheets.first_mut()) {
        first.misc.book.get_or_insert_with(Default::default).code_name = Some(code);
    }
    let links: Vec<crate::links::Link> = books.iter().filter(|b| !b.own).filter_map(Book::link).collect();
    if let Some(first) = sheets.first_mut().filter(|_| !links.is_empty()) {
        first.misc.book.get_or_insert_with(Default::default).links = links;
    }
    // The change history; its sheets go by the numbers of RRTABID.
    let tabs = recs[..globals_end.min(recs.len())].iter().find(|r| r.1 == 0x013D).map_or(&[][..], |r| r.2);
    let tab_name = |id: u16| tabs.chunks_exact(2).position(|c| u16_at(c, 0) == id).and_then(|i| all_names.get(i)).cloned();
    let formula = |d: &[u8], at: (u32, u32)| {
        let end = 2 + u16_at(d, 0) as usize;
        decode(d.get(2..end)?, d.get(end..)?, at, &fx)
    };
    if let (Some(found), Some(first)) = (super::xls_revisions::read(bytes, &tab_name, &formula), sheets.first_mut()) {
        first.misc.book.get_or_insert_with(Default::default).changes = Some(found);
    }
    let sheets = sheets.into_iter().map(Arc::new).collect();
    let mut doc = Doc { sheets, names, props: super::xls_props::read(bytes), active, protection };
    pivot::read(bytes, &recs[..globals_end.min(recs.len())], &parts, &name_recs, &fx, &formats, &mut doc, &mut styles);
    Ok((Loaded { doc, styles }, arrays))
}

/// Where the records of the sheet that starts at `start` end (its EOF; charts in it have their own BOF … EOF).
fn sheet_end(recs: &[Rec], start: usize) -> usize {
    let mut depth = 0;
    let mut end = start + 1;
    while end < recs.len() {
        match recs[end].1 {
            0x0809 => depth += 1,
            0x000A if depth == 0 => break,
            0x000A => depth -= 1,
            _ => {}
        }
        end += 1;
    }
    end
}

/// A chart as it was read.
struct ReadChart {
    /// The sheet it stands on.
    home: usize,
    /// Its place there in px.
    at: [f64; 4],
    chart: Chart,
}

/// Puts the charts on their sheets.
/// The page, the protection and the tab colour of a chart sheet.
fn chart_sheet_page(recs: &[Rec], sheet: &mut Sheet, pal: &Palette) {
    for (_, t, d) in recs {
        match t {
            0x0014 | 0x0015 | 0x0026..=0x0029 | 0x0083 | 0x0084 | 0x00A1 => {
                crate::pagefiles::xls_read_record(*t, d, sheet);
            }
            0x0012 if u16_at(d, 0) == 1 => sheet.protection = Some(crate::model::SheetProtection { objects: true, ..Default::default() }),
            0x0063 => {
                if let Some(p) = &mut sheet.protection {
                    p.objects = u16_at(d, 0) != 1;
                }
            }
            0x0013 => {
                if let Some(p) = &mut sheet.protection {
                    p.password = Password { hash: Some(format!("{:04X}", u16_at(d, 0))), ..Default::default() };
                }
            }
            0x0862 if u32_at(d, 12) >= 20 => sheet.color = pal.hex((u32_at(d, 16) & 0x7F) as u16),
            _ => {}
        }
    }
}

fn place_charts(charts: Vec<ReadChart>, sheets: &mut [Sheet]) {
    for (n, ReadChart { home, at, mut chart }) in charts.into_iter().enumerate() {
        chart.id = format!("c{}", n + 1);
        [chart.x, chart.y, chart.w, chart.h] = at;
        sheets[home].charts.push(chart);
    }
}

fn builtin_name(code: u32) -> String {
    match code {
        0x00 => "Consolidate_Area",
        0x01 => "Auto_Open",
        0x02 => "Auto_Close",
        0x03 => "Extract",
        0x04 => "Database",
        0x05 => "Criteria",
        0x06 => "Print_Area",
        0x07 => "Print_Titles",
        0x08 => "Recorder",
        0x09 => "Data_Form",
        0x0A => "Auto_Activate",
        0x0B => "Auto_Deactivate",
        0x0C => "Sheet_Title",
        0x0D => "_FilterDatabase",
        _ => "_Builtin",
    }
    .to_string()
}

/// Characters at `at`: `cch` of them, one or two bytes each.
fn chars_at(d: &[u8], at: usize, cch: usize, wide: bool) -> String {
    if wide {
        let units: Vec<u16> = (0..cch).map(|i| u16_at(d, at + i * 2)).collect();
        String::from_utf16_lossy(&units)
    } else {
        d.get(at..(at + cch).min(d.len())).unwrap_or(&[]).iter().map(|&b| b as char).collect()
    }
}

/// ShortXLUnicodeString: 8-bit length, flags, characters.
fn short_string(d: &[u8], at: usize) -> String {
    let cch = d.get(at).copied().unwrap_or(0) as usize;
    let wide = d.get(at + 1).copied().unwrap_or(0) & 1 != 0;
    chars_at(d, at + 2, cch, wide)
}

// ───────────────────────── styles

struct StyleCx<'a> {
    fonts: &'a [FontRec],
    formats: &'a HashMap<u16, String>,
    xfs: &'a [XfRec],
    pal: &'a Palette,
    cache: HashMap<u16, u32>,
}

fn border_name(v: u32) -> Option<&'static str> {
    Some(match v {
        1 => "thin",
        2 => "medium",
        3 => "dashed",
        4 => "dotted",
        5 => "thick",
        6 => "double",
        7 => "hair",
        8 => "mediumDashed",
        9 => "dashDot",
        10 => "mediumDashDot",
        11 => "dashDotDot",
        12 => "mediumDashDotDot",
        13 => "slantDashDot",
        _ => return None,
    })
}

fn font_look(st: &mut Style, f: &FontRec, pal: &Palette) {
    st.bold = f.bold.then_some(true);
    st.italic = f.italic.then_some(true);
    st.underline = (f.underline != 0).then_some(true);
    st.underline_kind = match f.underline {
        2 => Some("double".into()),
        0x21 => Some("accounting".into()),
        0x22 => Some("doubleAccounting".into()),
        _ => None,
    };
    st.vert = match f.vert {
        1 => Some("super".into()),
        2 => Some("sub".into()),
        _ => None,
    };
    st.strike = f.strike.then_some(true);
    st.color = pal.hex(f.color);
}

impl StyleCx<'_> {
    /// A font as a complete look.
    fn look(&self, i: u16) -> Style {
        let mut st = Style::default();
        if let Some(f) = self.font(i) {
            st.font = Some(f.name.clone());
            st.size = Some(f.twips as f64 / 20.0);
            font_look(&mut st, f, self.pal);
        }
        st
    }

    fn font(&self, i: u16) -> Option<&FontRec> {
        let i = i as usize;
        self.fonts.get(if i >= 4 { i - 1 } else { i })
    }

    fn style_of(&mut self, styles: &mut Styles, ixfe: u16) -> u32 {
        if let Some(&s) = self.cache.get(&ixfe) {
            return s;
        }
        let s = match self.xfs.get(ixfe as usize) {
            Some(x) => {
                let st = self.style(x);
                if st == Style::default() {
                    0
                } else {
                    styles.add(st)
                }
            }
            None => 0,
        };
        self.cache.insert(ixfe, s);
        s
    }

    fn style(&self, x: &XfRec) -> Style {
        let mut st = Style::default();
        let base = self.font(0);
        if let Some(f) = self.font(x.font) {
            if base.map(|b| b.name != f.name).unwrap_or(true) {
                st.font = Some(f.name.clone());
            }
            if base.map(|b| b.twips != f.twips).unwrap_or(true) {
                st.size = Some(f.twips as f64 / 20.0);
            }
            font_look(&mut st, f, &self.pal);
        }
        let code = self.formats.get(&x.fmt).cloned().or_else(|| crate::io::xlsx::builtin_format(x.fmt as u32).map(str::to_string));
        st.num_fmt = code.filter(|c| c != "General");
        st.h_align = match x.align & 7 {
            1 => Some("left"),
            2 => Some("center"),
            3 => Some("right"),
            4 => Some("fill"),
            5 => Some("justify"),
            6 => Some("centerAcross"),
            7 => Some("distributed"),
            _ => None,
        }
        .map(str::to_string);
        st.wrap = (x.align & 8 != 0).then_some(true);
        st.v_align = match (x.align >> 4) & 7 {
            0 => Some("top"),
            1 => Some("middle"),
            3 => Some("justify"),
            4 => Some("distributed"),
            _ => None,
        }
        .map(str::to_string);
        st.rotate = match x.rot {
            0 => None,
            255 => Some(255.0),
            r @ 1..=90 => Some(r as f64),
            r => Some(-((r as f64) - 90.0)),
        };
        let indent = x.indent & 0x0F;
        st.indent = (indent > 0).then_some(indent as f64);
        st.shrink = (x.indent & 0x10 != 0).then_some(true);
        st.read_order = match x.indent >> 6 {
            1 => Some("ltr".into()),
            2 => Some("rtl".into()),
            _ => None,
        };
        st.locked = (x.flags & 1 == 0).then_some(false);
        st.hidden = (x.flags & 2 != 0).then_some(true);
        let side = |style: u32, color: u32| -> Option<BorderSide> {
            border_name(style).map(|s| BorderSide { style: s.into(), color: self.pal.hex(color as u16) })
        };
        let (b1, b2) = (x.b1, x.b2);
        let diag = (b1 >> 30) & 3;
        let dstyle = (b2 >> 21) & 0x0F;
        let dcolor = (b2 >> 14) & 0x7F;
        let borders = Borders {
            left: side(b1 & 0x0F, (b1 >> 16) & 0x7F),
            right: side((b1 >> 4) & 0x0F, (b1 >> 23) & 0x7F),
            top: side((b1 >> 8) & 0x0F, b2 & 0x7F),
            bottom: side((b1 >> 12) & 0x0F, (b2 >> 7) & 0x7F),
            diag_down: if diag & 1 != 0 { side(dstyle, dcolor) } else { None },
            diag_up: if diag & 2 != 0 { side(dstyle, dcolor) } else { None },
        };
        if borders != Borders::default() {
            st.border = Some(borders);
        }
        let fls = ((b2 >> 26) & 0x3F) as usize;
        if fls > 1 && fls < crate::looks::PATTERNS.len() {
            st.fill = self.pal.hex((x.fill >> 7) & 0x7F);
            st.pattern = Some(crate::model::Pattern { kind: crate::looks::PATTERNS[fls].into(), color: self.pal.hex(x.fill & 0x7F) });
        } else if fls != 0 {
            st.fill = self.pal.hex(x.fill & 0x7F).or_else(|| self.pal.hex((x.fill >> 7) & 0x7F));
        }
        st
    }
}

// ───────────────────────── sheets

/// Reads a sheet from its records (between its BOF and its EOF); gives the charts in it back.
#[allow(clippy::too_many_arguments)]
fn read_sheet<'a, 'r>(
    part: &'r [Rec<'a>],
    sheet: &mut Sheet,
    fx: &Fctx,
    st: &mut StyleCx,
    styles: &mut Styles,
    sst: &[(String, Vec<(u16, u16)>)],
    shift: f64,
    blips: &[xls_draw::Blip],
    files: &HashMap<u32, Vec<u8>>,
    arrays: &mut Vec<(u32, u32)>,
) -> Vec<objects::ChartAt<'a, 'r>> {
    let body: Vec<Rec> = {
        let mut out = Vec::new();
        let mut depth = 0;
        for &r in part {
            match r.1 {
                0x0809 => depth += 1,
                0x000A if depth > 0 => depth -= 1,
                _ if depth == 0 => out.push(r),
                _ => {}
            }
        }
        out
    };
    // Shared and array formulas, by their first cell.
    let mut shared: HashMap<(u16, u16), (Vec<u8>, Vec<u8>)> = HashMap::new();
    // Rows and columns an array formula fills.
    let mut sizes: HashMap<(u16, u16), (u32, u32)> = HashMap::new();
    for &(_, t, d) in &body {
        let (r, c) = (u16_at(d, 0), d.get(4).copied().unwrap_or(0) as u16);
        match t {
            0x04BC => {
                let cce = u16_at(d, 8) as usize;
                let rgce = d.get(10..(10 + cce).min(d.len())).unwrap_or(&[]).to_vec();
                let rgcb = d.get((10 + cce).min(d.len())..).unwrap_or(&[]).to_vec();
                shared.insert((r, c), (rgce, rgcb));
            }
            0x0221 => {
                let cce = u16_at(d, 12) as usize;
                let rgce = d.get(14..(14 + cce).min(d.len())).unwrap_or(&[]).to_vec();
                let rgcb = d.get((14 + cce).min(d.len())..).unwrap_or(&[]).to_vec();
                shared.entry((r, c)).or_insert((rgce, rgcb));
                let size = (u16_at(d, 2).saturating_sub(r) as u32 + 1, d.get(5).copied().unwrap_or(0) as u32 - (c as u32).min(d.get(5).copied().unwrap_or(0) as u32) + 1);
                sizes.insert((r, c), size);
                arrays.push((r as u32, c as u32));
            }
            _ => {}
        }
    }
    let put = |st: &mut StyleCx, sheet: &mut Sheet, styles: &mut Styles, r: u16, c: u16, ixfe: u16, v: Value| {
        let style = st.style_of(styles, ixfe);
        let v = match v {
            Value::Num(n) if shift != 0.0 && crate::numfmt::is_date_format(styles.num_fmt(style)) => Value::Num(n + shift),
            v => v,
        };
        let input = input_for_value(&v, styles.num_fmt(style));
        let cell = sheet.cells.entry((r as u32, c as u32)).or_default();
        cell.input = input;
        cell.value = v;
        cell.style = style;
    };
    let mut pending: Option<(u16, u16)> = None;
    let mut protected = false;
    let mut hash = 0u16;
    let (mut scen_locked, mut obj_locked) = (false, false);
    let mut enhanced: Option<u32> = None;
    let mut frozen = false;
    let mut rules = cf12::Rules::default();
    let mut i = 0;
    while i < body.len() {
        let (_, t, d) = body[i];
        let (r, c, x) = (u16_at(d, 0), u16_at(d, 2), u16_at(d, 4));
        match t {
            0x0203 => put(st, sheet, styles, r, c, x, Value::Num(f64_at(d, 6))),
            0x027E => put(st, sheet, styles, r, c, x, Value::Num(rk(u32_at(d, 6)))),
            0x00BD => {
                let n = d.len().saturating_sub(6) / 6;
                for k in 0..n {
                    let at = 4 + k * 6;
                    put(st, sheet, styles, r, c + k as u16, u16_at(d, at), Value::Num(rk(u32_at(d, at + 2))));
                }
            }
            0x00FD => {
                let (s, runs) = sst.get(u32_at(d, 6) as usize).cloned().unwrap_or_default();
                let len = s.encode_utf16().count() as u32;
                put(st, sheet, styles, r, c, x, Value::Str(s));
                if let Some(cell) = sheet.cells.get_mut(&(r as u32, c as u32)).filter(|_| !runs.is_empty()) {
                    let base = styles.get(cell.style).clone();
                    let runs = runs.iter().map(|&(at, f)| crate::looks::Run { at: at as u32, style: crate::looks::part(&base, &st.look(f)) }).collect();
                    cell.rich = crate::looks::tidy(runs, len);
                }
            }
            0x0204 => put(st, sheet, styles, r, c, x, Value::Str(unicode_string(d, 6, true))),
            0x0205 => {
                let v = if d.get(7).copied() == Some(1) { Value::Err(err_of(d[6])) } else { Value::Bool(d.get(6).copied() == Some(1)) };
                put(st, sheet, styles, r, c, x, v);
            }
            0x0201 => {
                let s = st.style_of(styles, x);
                if s != 0 || sheet.base_style(r as u32, c as u32) != 0 {
                    sheet.cells.entry((r as u32, c as u32)).or_default().style = s;
                }
            }
            0x00BE => {
                let n = d.len().saturating_sub(6) / 2;
                for k in 0..n {
                    let s = st.style_of(styles, u16_at(d, 4 + k * 2));
                    if s != 0 || sheet.base_style(r as u32, (c + k as u16) as u32) != 0 {
                        sheet.cells.entry((r as u32, (c + k as u16) as u32)).or_default().style = s;
                    }
                }
            }
            0x0006 => {
                if u16_at(d, 12) == 0xFFFF {
                    match d.get(6).copied() {
                        Some(0) => {
                            // The STRING record that follows gives the text.
                            put(st, sheet, styles, r, c, x, Value::Str(String::new()));
                            pending = Some((r, c));
                        }
                        Some(1) => put(st, sheet, styles, r, c, x, Value::Bool(d.get(8).copied() == Some(1))),
                        Some(2) => put(st, sheet, styles, r, c, x, Value::Err(err_of(d.get(8).copied().unwrap_or(0)))),
                        _ => put(st, sheet, styles, r, c, x, Value::Str(String::new())),
                    }
                } else {
                    put(st, sheet, styles, r, c, x, Value::Num(f64_at(d, 6)));
                }
                let cce = u16_at(d, 20) as usize;
                let rgce = d.get(22..(22 + cce).min(d.len())).unwrap_or(&[]);
                let rgcb = d.get((22 + cce).min(d.len())..).unwrap_or(&[]);
                let text = match rgce.first() {
                    // Another cell of an array formula shows what its first cell says.
                    Some(0x01) if (u16_at(rgce, 1), u16_at(rgce, 3)) != (r, c) && sizes.contains_key(&(u16_at(rgce, 1), u16_at(rgce, 3))) => {
                        let cell = sheet.cells.entry((r as u32, c as u32)).or_default();
                        cell.input.clear();
                        cell.spill_from = Some((u16_at(rgce, 1) as u32, u16_at(rgce, 3) as u32));
                        None
                    }
                    Some(0x01) => {
                        let key = (u16_at(rgce, 1), u16_at(rgce, 3));
                        shared.get(&key).and_then(|(t, b)| decode(t, b, (r as u32, c as u32), fx))
                    }
                    Some(0x02) => None, // a data table result keeps its value
                    _ => decode(rgce, rgcb, (r as u32, c as u32), fx),
                };
                if let Some(text) = text {
                    if let Ok(expr) = crate::formula::parse(&text) {
                        let cell = sheet.cells.entry((r as u32, c as u32)).or_default();
                        cell.input = format!("={}", crate::formula::print(&expr));
                        cell.formula = Some(Arc::new(expr));
                        cell.spill_size = sizes.get(&(r, c)).copied().filter(|(h, w)| h * w > 1);
                    }
                }
            }
            0x0207 => {
                if let Some((r, c)) = pending.take() {
                    let mut segs = vec![d];
                    let mut j = i + 1;
                    while j < body.len() && body[j].1 == 0x003C {
                        segs.push(body[j].2);
                        j += 1;
                    }
                    let mut s = Segs { segs, seg: 0, pos: 0 };
                    let text = s.string();
                    if let Some(cell) = sheet.cells.get_mut(&(r as u32, c as u32)) {
                        cell.value = Value::Str(text);
                    }
                    i = j - 1;
                }
            }
            0x00E5 => {
                for k in 0..u16_at(d, 0) as usize {
                    let at = 2 + k * 8;
                    sheet.merges.push(Rect::new(u16_at(d, at) as u32, u16_at(d, at + 4) as u32, u16_at(d, at + 2) as u32, u16_at(d, at + 6) as u32));
                }
            }
            0x0055 => sheet.default_col_width = (u16_at(d, 0) as f64 * 7.0 + 5.0).round(),
            0x0225 => {
                let h = (u16_at(d, 2) as f64 / 15.0).round();
                if h > 0.0 {
                    sheet.default_row_height = h;
                }
            }
            0x007D => {
                let (first, last, width, flags) = (u16_at(d, 0), u16_at(d, 2).min(255), u16_at(d, 4), u16_at(d, 8));
                let px = (width as f64 / 256.0 * 7.0 + 5.0).round();
                let look = st.style_of(styles, u16_at(d, 6));
                if look != 0 {
                    sheet.col_styles.extend((first..=last).map(|c| (c as u32, look)));
                }
                // A plain run to the last column is the default width of the columns without their own.
                if last == 255 && flags & 0x1703 == 0 && last - first > 16 {
                    sheet.default_col_width = px;
                    i += 1;
                    continue;
                }
                for col in first..=last {
                    let col = col as u32;
                    if flags & 1 != 0 {
                        sheet.hidden_cols.insert(col);
                    }
                    if flags & 2 != 0 || (px - sheet.default_col_width).abs() > 1.0 {
                        sheet.col_widths.insert(col, px);
                    }
                    let level = ((flags >> 8) & 7) as u8;
                    if level > 0 {
                        sheet.col_levels.insert(col, level);
                    }
                    if flags & 0x1000 != 0 {
                        sheet.collapsed_cols.insert(col);
                    }
                }
            }
            0x0208 => {
                let flags = u16_at(d, 12);
                let r = r as u32;
                if flags & 0x20 != 0 {
                    sheet.hidden_rows.insert(r);
                }
                if flags & 0x40 != 0 {
                    sheet.row_heights.insert(r, ((u16_at(d, 6) & 0x7FFF) as f64 / 15.0).round());
                }
                if flags & 0x80 != 0 {
                    let look = st.style_of(styles, u16_at(d, 14) & 0xFFF);
                    if look != 0 || !sheet.col_styles.is_empty() {
                        sheet.row_styles.insert(r, look);
                    }
                }
                let level = (flags & 7) as u8;
                if level > 0 {
                    sheet.row_levels.insert(r, level);
                }
                if flags & 0x10 != 0 {
                    sheet.collapsed_rows.insert(r);
                }
            }
            0x0081 => {
                sheet.summary_below = u16_at(d, 0) & 0x40 != 0;
                sheet.summary_right = u16_at(d, 0) & 0x80 != 0;
                crate::pagefiles::xls_read_record(t, d, sheet);
            }
            0x023E => {
                sheet.gridlines = u16_at(d, 0) & 0x02 != 0;
                frozen = u16_at(d, 0) & 0x08 != 0;
                sheet.misc.view.headings = u16_at(d, 0) & 0x04 != 0;
                sheet.misc.view.zeros = u16_at(d, 0) & 0x10 != 0;
                sheet.misc.view.rtl = u16_at(d, 0) & 0x40 != 0;
            }
            0x0041 => {
                if frozen {
                    sheet.freeze = (u16_at(d, 2) as u32, u16_at(d, 0) as u32);
                }
            }
            0x00A0 => {
                let (n, den) = (u16_at(d, 0) as f64, u16_at(d, 2) as f64);
                if n > 0.0 && den > 0.0 {
                    sheet.zoom = n / den;
                }
            }
            0x0012 => protected = u16_at(d, 0) == 1,
            0x0013 => hash = u16_at(d, 0),
            0x00DD => scen_locked = u16_at(d, 0) == 1,
            0x0063 => obj_locked = u16_at(d, 0) == 1,
            0x0867 => {
                if u16_at(d, 12) == 2 {
                    enhanced = Some(u32_at(d, 19));
                }
            }
            0x0862 => {
                if u32_at(d, 12) >= 20 {
                    sheet.color = st.pal.hex((u32_at(d, 16) & 0x7F) as u16);
                }
            }
            0x01B8 => link_record(sheet, d),
            0x01B0 => {
                let count = u16_at(d, 0) as usize;
                let mut j = i + 1;
                let mut list = Vec::new();
                while j < body.len() && list.len() < count {
                    if body[j].1 == 0x01B1 {
                        list.push(body[j].2);
                    } else if body[j].1 != 0x003C {
                        break;
                    }
                    j += 1;
                }
                rules.classic(d, &list, fx, st.pal);
                i = j - 1;
            }
            0x0879 => rules.head12(d),
            0x087A => rules.cf12(d, fx, st.pal),
            0x087B => rules.extend(d),
            0x01BE => {
                if let Some(v) = dv_rule(d, fx) {
                    sheet.validation.extend(v);
                }
            }
            0x009D => {
                // The range comes from the sheet's _FilterDatabase name; until then a placeholder.
                if sheet.filter.is_none() {
                    sheet.filter = Some(Filter { range: Rect::new(0, 0, 0, u16_at(d, 0).saturating_sub(1) as u32), columns: Default::default() });
                }
            }
            0x009E => {
                if let Some(crit) = filter_column(d) {
                    let f = sheet.filter.get_or_insert_with(|| Filter { range: Rect::new(0, 0, 0, 0), columns: Default::default() });
                    f.columns.insert(u16_at(d, 0).to_string(), crit);
                }
            }
            _ => {
                crate::pagefiles::xls_read_record(t, d, sheet);
            }
        }
        i += 1;
    }
    if protected {
        let mut p = SheetProtection::default();
        if hash != 0 {
            p.password = Password { hash: Some(format!("{hash:04X}")), ..Default::default() };
        }
        p.scenarios = !scen_locked;
        p.objects = !obj_locked;
        if let Some(f) = enhanced {
            let on = |b: u32| f & b != 0;
            p.objects = on(0x0001);
            p.scenarios = on(0x0002);
            p.format_cells = on(0x0004);
            p.format_columns = on(0x0008);
            p.format_rows = on(0x0010);
            p.insert_columns = on(0x0020);
            p.insert_rows = on(0x0040);
            p.insert_hyperlinks = on(0x0080);
            p.delete_columns = on(0x0100);
            p.delete_rows = on(0x0200);
            p.select_locked = on(0x0400);
            p.sort = on(0x0800);
            p.auto_filter = on(0x1000);
            p.pivot_tables = on(0x2000);
            p.select_unlocked = on(0x4000);
        }
        sheet.protection = Some(p);
    }
    sheet.conditional = rules.finish();
    objects::read(part, &objects::ObjCx { fx, fonts: st.fonts, pal: st.pal, blips, files }, sheet)
}

fn ref8_at(d: &[u8], at: usize) -> Rect {
    Rect::new(u16_at(d, at) as u32, u16_at(d, at + 4) as u32, u16_at(d, at + 2) as u32, u16_at(d, at + 6) as u32)
}

// ───────────────────────── hyperlinks

fn utf16_at(d: &[u8], at: usize, units: usize) -> String {
    let v: Vec<u16> = (0..units).map(|i| u16_at(d, at + i * 2)).take_while(|&u| u != 0).collect();
    String::from_utf16_lossy(&v)
}

/// Where a hyperlink object (its class id, version, flags and parts) leads.
fn link_target(d: &[u8]) -> Option<String> {
    let flags = u32_at(d, 20);
    let mut p = 24;
    let counted = |p: &mut usize| -> String {
        let n = u32_at(d, *p) as usize;
        let s = utf16_at(d, *p + 4, n);
        *p += 4 + n * 2;
        s
    };
    if flags & 0x14 == 0x14 {
        counted(&mut p);
    }
    if flags & 0x80 != 0 {
        counted(&mut p);
    }
    let mut url = String::new();
    if flags & 0x01 != 0 {
        if flags & 0x100 != 0 {
            url = counted(&mut p);
        } else {
            let clsid = d.get(p..p + 16).unwrap_or(&[]);
            p += 16;
            if clsid.first() == Some(&0xE0) {
                let n = u32_at(d, p) as usize;
                url = utf16_at(d, p + 4, n / 2);
                p += 4 + n;
            } else if clsid.first() == Some(&0x03) {
                // A file: up-level count, then the 8-bit path.
                let up = u16_at(d, p) as usize;
                let n = u32_at(d, p + 2) as usize;
                let path: String = d.get(p + 6..(p + 6 + n).min(d.len())).unwrap_or(&[]).iter().take_while(|&&b| b != 0).map(|&b| b as char).collect();
                url = format!("{}{}", "../".repeat(up), path);
                p = d.len();
            } else {
                p = d.len();
            }
        }
    }
    let mut loc = String::new();
    if flags & 0x08 != 0 && p < d.len() {
        loc = counted(&mut p);
    }
    match (url.is_empty(), loc.is_empty()) {
        (false, true) => Some(url),
        (false, false) => Some(format!("{url}#{loc}")),
        (true, false) => Some(format!("#{loc}")),
        (true, true) => None,
    }
}

fn link_record(sheet: &mut Sheet, d: &[u8]) {
    let range = ref8_at(d, 0);
    let Some(link) = link_target(d.get(8..).unwrap_or(&[])) else { return };
    for r in range.r1..=range.r2.min(range.r1 + 10_000) {
        for c in range.c1..=range.c2 {
            sheet.cell_mut(r, c).link = Some(link.clone());
        }
    }
}

// ───────────────────────── conditional formats and validation

/// A rule value from its formula text: a number or text stays plain, anything else is a formula.
fn value_text(text: &str) -> String {
    let t = text.trim();
    if t.parse::<f64>().is_ok() {
        return t.to_string();
    }
    if t.len() >= 2 && t.starts_with('"') && t.ends_with('"') && !t[1..t.len() - 1].replace("\"\"", "").contains('"') {
        return t[1..t.len() - 1].replace("\"\"", "\"");
    }
    format!("={t}")
}

fn cf_rule(d: &[u8], range: &Rect, fx: &Fctx, pal: &Palette) -> Option<Rule> {
    let (ct, cp) = (d.first().copied()?, d.get(1).copied()?);
    let (cce1, cce2) = (u16_at(d, 2) as usize, u16_at(d, 4) as usize);
    let flags = u32_at(d, 6);
    let flags2 = u16_at(d, 10);
    let mut p = 12;
    let mut style = Style::default();
    if flags & 0x0200_0000 != 0 {
        if flags2 & 1 != 0 {
            p += u16_at(d, p) as usize;
        } else {
            p += 2;
        }
    }
    if flags & 0x0400_0000 != 0 {
        let f = d.get(p..p + 118)?;
        let opts = u32_at(f, 68);
        let unmod = u32_at(f, 88);
        if unmod & 0x02 == 0 {
            style.italic = Some(opts & 0x02 != 0);
        }
        if unmod & 0x80 == 0 {
            style.strike = Some(opts & 0x80 != 0);
        }
        if u32_at(f, 100) == 0 {
            style.bold = Some(u16_at(f, 72) >= 700);
        }
        if u32_at(f, 96) == 0 {
            style.underline = Some(f[76] != 0);
        }
        let color = u32_at(f, 80);
        if color != 0xFFFF_FFFF {
            style.color = pal.hex(color as u16);
        }
        p += 118;
    }
    if flags & 0x0800_0000 != 0 {
        p += 8;
    }
    if flags & 0x1000_0000 != 0 {
        p += 8;
    }
    if flags & 0x2000_0000 != 0 {
        let fls = u16_at(d, p) >> 10;
        let colors = u16_at(d, p + 2);
        if fls != 0 {
            style.fill = pal.hex((colors >> 7) & 0x7F).or_else(|| pal.hex(colors & 0x7F));
        }
        p += 4;
    }
    if flags & 0x4000_0000 != 0 {
        p += 2;
    }
    let t1 = d.get(p..p + cce1)?;
    let t2 = d.get(p + cce1..p + cce1 + cce2).unwrap_or(&[]);
    let base = (range.r1, range.c1);
    let f1 = decode(t1, &[], base, fx)?;
    let mut values = vec![];
    let (kind, op) = match ct {
        1 => {
            let op = match cp {
                1 => "between",
                2 => "notBetween",
                3 => "equal",
                4 => "notEqual",
                5 => "greater",
                6 => "less",
                7 => "greaterOrEqual",
                _ => "lessOrEqual",
            };
            values.push(value_text(&f1));
            if cp <= 2 && !t2.is_empty() {
                values.push(value_text(&decode(t2, &[], base, fx)?));
            }
            ("cellIs", Some(op.to_string()))
        }
        2 => {
            values.push(format!("={f1}"));
            ("expression", None)
        }
        _ => return None,
    };
    Some(Rule { range: *range, kind: kind.into(), op, values, style: Some(style), ..Default::default() })
}

fn dv_rule(d: &[u8], fx: &Fctx) -> Option<Vec<Validation>> {
    let flags = u32_at(d, 0);
    let mut p = 4;
    let mut strings = Vec::new();
    for _ in 0..4 {
        let cch = u16_at(d, p) as usize;
        let wide = d.get(p + 2).copied().unwrap_or(0) & 1 != 0;
        strings.push(chars_at(d, p + 3, cch, wide).replace('\0', ""));
        p += 3 + if wide { cch * 2 } else { cch };
    }
    let cce1 = u16_at(d, p) as usize;
    let t1 = d.get(p + 4..p + 4 + cce1)?;
    p += 4 + cce1;
    let cce2 = u16_at(d, p) as usize;
    let t2 = d.get(p + 4..p + 4 + cce2).unwrap_or(&[]);
    p += 4 + cce2;
    let ranges: Vec<Rect> = (0..u16_at(d, p) as usize).map(|k| ref8_at(d, p + 2 + k * 8)).collect();
    let kind = match flags & 0x0F {
        1 => "whole",
        2 => "decimal",
        3 => "list",
        4 => "date",
        5 => "time",
        6 => "textLength",
        7 => "custom",
        _ => "any",
    };
    let op = match (flags >> 20) & 0x0F {
        1 => "notBetween",
        2 => "equal",
        3 => "notEqual",
        4 => "greater",
        5 => "less",
        6 => "greaterOrEqual",
        7 => "lessOrEqual",
        _ => "between",
    };
    let base = ranges.first().map(|r| (r.r1, r.c1)).unwrap_or((0, 0));
    let mut list = Vec::new();
    let mut values = Vec::new();
    if kind == "list" && flags & 0x80 != 0 && t1.first() == Some(&0x17) {
        list = short_string(t1, 1).split('\0').map(str::to_string).collect();
    } else if !t1.is_empty() {
        let v = decode(t1, &[], base, fx)?;
        values.push(if kind == "custom" || kind == "list" { format!("={v}") } else { value_text(&v) });
        if !t2.is_empty() {
            values.push(value_text(&decode(t2, &[], base, fx)?));
        }
    }
    let has_op = !matches!(kind, "list" | "custom" | "any");
    let mut extra = serde_json::Map::new();
    let mut put = |k: &str, v: Json| {
        extra.insert(k.into(), v);
    };
    for (k, t) in [("promptTitle", &strings[0]), ("errorTitle", &strings[1])] {
        if !t.is_empty() {
            put(k, json!(t));
        }
    }
    match (flags >> 4) & 7 {
        1 => put("errorStyle", json!("warning")),
        2 => put("errorStyle", json!("information")),
        _ => {}
    }
    for (k, is) in [("noDropdown", flags & 0x200 != 0), ("noError", flags & 1 << 19 == 0), ("noPrompt", !strings[2].is_empty() && flags & 1 << 18 == 0)] {
        if is {
            put(k, json!(true));
        }
    }
    Some(
        ranges
            .into_iter()
            .map(|range| Validation {
                range,
                extra: extra.clone(),
                kind: kind.into(),
                op: has_op.then(|| op.to_string()),
                values: values.clone(),
                list: list.clone(),
                allow_blank: flags & 0x100 != 0,
                prompt: strings[2].clone(),
                error: strings[3].clone(),
                ..Default::default()
            })
            .collect(),
    )
}

// ───────────────────────── auto-filter

fn filter_column(d: &[u8]) -> Option<Json> {
    let grbit = u16_at(d, 2);
    let or = grbit & 3 == 1;
    let mut strings_at = 24;
    let mut conds = Vec::new();
    for k in 0..2 {
        let p = 4 + k * 10;
        let vt = *d.get(p)?;
        let sign = d.get(p + 1).copied().unwrap_or(2);
        let op = match sign {
            1 => "<",
            3 => "<=",
            4 => ">",
            5 => "<>",
            6 => ">=",
            _ => "=",
        };
        match vt {
            4 => conds.push((op.to_string(), json!(f64_at(d, p + 2)))),
            2 => conds.push((op.to_string(), json!(rk(u32_at(d, p + 2))))),
            6 => {
                let cch = d.get(p + 6).copied().unwrap_or(0) as usize;
                let wide = d.get(strings_at).copied().unwrap_or(0) & 1 != 0;
                let s = chars_at(d, strings_at + 1, cch, wide);
                strings_at += 1 + if wide { cch * 2 } else { cch };
                let (op, val) = match (op, s.strip_prefix('*'), s.strip_suffix('*')) {
                    ("=", Some(rest), _) if rest.ends_with('*') && rest.len() > 1 => ("contains", rest[..rest.len() - 1].to_string()),
                    ("<>", Some(rest), _) if rest.ends_with('*') && rest.len() > 1 => ("notContains", rest[..rest.len() - 1].to_string()),
                    ("=", Some(rest), _) => ("endsWith", rest.to_string()),
                    ("=", None, Some(head)) => ("beginsWith", head.to_string()),
                    _ => (op, s.clone()),
                };
                conds.push((op.to_string(), json!(val)));
            }
            8 => conds.push((op.to_string(), if d.get(p + 3) == Some(&0) { json!(d.get(p + 2) == Some(&1)) } else { json!(null) })),
            0x0C => conds.push(("blank".into(), json!(null))),
            0x0E => conds.push(("notBlank".into(), json!(null))),
            _ => {}
        }
    }
    if conds.is_empty() {
        return None;
    }
    // Equal values joined by OR are a value list.
    if (or || conds.len() == 1) && conds.iter().all(|(op, _)| op == "=" || op == "blank") {
        let vals: Vec<Json> = conds.iter().map(|(op, v)| if op == "blank" { json!("") } else { v.clone() }).map(|v| if let Some(n) = v.as_f64() { json!(crate::value::num_text(n)) } else { v }).collect();
        return Some(json!({ "values": vals }));
    }
    let mut out = json!({ "op": conds[0].0, "value": conds[0].1 });
    if let Some((op2, v2)) = conds.get(1) {
        out["op2"] = json!(op2);
        out["value2"] = v2.clone();
        out["or"] = json!(or);
    }
    Some(out)
}

/// The area of a defined name's formula (a 3-D reference).
fn area_of(rgce: &[u8], _fx: &Fctx) -> Option<Rect> {
    let t = *rgce.first()?;
    match t & 0x1F | 0x20 {
        0x3B => Some(Rect::new(u16_at(rgce, 3) as u32, (u16_at(rgce, 7) & 0xFF) as u32, u16_at(rgce, 5) as u32, (u16_at(rgce, 9) & 0xFF) as u32)),
        0x3A => {
            let (r, c) = (u16_at(rgce, 3) as u32, (u16_at(rgce, 5) & 0xFF) as u32);
            Some(Rect::new(r, c, r, c))
        }
        _ => None,
    }
}

// ───────────────────────── formulas

/// Precedence of a piece of formula text (higher binds tighter).
const ATOM: u8 = 9;

fn quote_sheet(name: &str) -> String {
    let plain = !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.') && !name.starts_with(|c: char| c.is_ascii_digit());
    if plain {
        name.to_string()
    } else {
        format!("'{}'", name.replace('\'', "''"))
    }
}

fn cell_text(row: u32, col: u32, row_rel: bool, col_rel: bool) -> String {
    format!("{}{}{}{}", if col_rel { "" } else { "$" }, col_name(col), if row_rel { "" } else { "$" }, row + 1)
}

/// A reference's row and column from the tokens; relative ones in shared formulas (`n`) are offsets from `base`.
fn ref_parts(row: u16, colf: u16, base: (u32, u32), n: bool) -> (u32, u32, bool, bool) {
    let row_rel = colf & 0x8000 != 0;
    let col_rel = colf & 0x4000 != 0;
    let col = colf & 0x00FF;
    let r = if n && row_rel { (base.0 as i64 + row as i16 as i64).rem_euclid(65_536) as u32 } else { row as u32 };
    let c = if n && col_rel { (base.1 as i64 + col as u8 as i8 as i64).rem_euclid(256) as u32 } else { col as u32 };
    (r, c, row_rel, col_rel)
}

fn area_text(r1: (u32, u32, bool, bool), r2: (u32, u32, bool, bool)) -> String {
    if r1.0 == 0 && r2.0 == 65_535 {
        return format!("{}{}:{}{}", if r1.3 { "" } else { "$" }, col_name(r1.1), if r2.3 { "" } else { "$" }, col_name(r2.1));
    }
    if r1.1 == 0 && r2.1 == 255 {
        return format!("{}{}:{}{}", if r1.2 { "" } else { "$" }, r1.0 + 1, if r2.2 { "" } else { "$" }, r2.0 + 1);
    }
    format!("{}:{}", cell_text(r1.0, r1.1, r1.2, r1.3), cell_text(r2.0, r2.1, r2.2, r2.3))
}

fn sheet_prefix(ixti: u16, fx: &Fctx) -> Option<String> {
    let &(book, first, last) = fx.externs.get(ixti as usize)?;
    let b = fx.books.get(book as usize)?;
    if !b.own {
        let s = |i: u16| b.sheets.get(i as usize);
        let name = if first == last { s(first)?.clone() } else { format!("{}:{}", s(first)?, s(last)?) };
        return Some(crate::formula::print_sheet_prefix(&format!("[{}]{name}", b.book()?)));
    }
    if first >= 0xFFFE {
        return Some("#REF!".into());
    }
    let a = fx.sheets.get(first as usize)?;
    if first == last {
        Some(format!("{}!", quote_sheet(a)))
    } else {
        Some(crate::formula::print_sheet_prefix(&format!("{a}:{}", fx.sheets.get(last as usize)?)))
    }
}

fn func_of(idx: u16) -> Option<(&'static str, i8)> {
    FUNCS.iter().find(|f| f.1 == idx).map(|f| (f.0, f.2))
}

fn array_constant(rgcb: &[u8], p: &mut usize) -> Option<String> {
    let cols = *rgcb.get(*p)? as usize + 1;
    let rows = u16_at(rgcb, *p + 1) as usize + 1;
    *p += 3;
    let mut out = String::from("{");
    for r in 0..rows {
        if r > 0 {
            out.push(';');
        }
        for c in 0..cols {
            if c > 0 {
                out.push(',');
            }
            let t = *rgcb.get(*p)?;
            *p += 1;
            match t {
                0x01 => {
                    out.push_str(&crate::value::num_text(f64_at(rgcb, *p)));
                    *p += 8;
                }
                0x02 => {
                    let cch = u16_at(rgcb, *p) as usize;
                    let wide = rgcb.get(*p + 2).copied().unwrap_or(0) & 1 != 0;
                    let s = chars_at(rgcb, *p + 3, cch, wide);
                    *p += 3 + if wide { cch * 2 } else { cch };
                    out.push_str(&format!("\"{}\"", s.replace('"', "\"\"")));
                }
                0x04 => {
                    out.push_str(if rgcb.get(*p) == Some(&1) { "TRUE" } else { "FALSE" });
                    *p += 8;
                }
                0x10 => {
                    out.push_str(&err_of(*rgcb.get(*p)?).text());
                    *p += 8;
                }
                _ => *p += 8,
            }
        }
    }
    out.push('}');
    Some(out)
}

/// The formula text of BIFF8 tokens, or None when a token is not understood.
fn decode(rgce: &[u8], rgcb: &[u8], base: (u32, u32), fx: &Fctx) -> Option<String> {
    let mut st: Vec<(String, u8)> = Vec::new();
    let mut p = 0;
    let mut cb = 0;
    let wrap = |s: &(String, u8), min: u8| if s.1 < min { format!("({})", s.0) } else { s.0.clone() };
    while p < rgce.len() {
        let t = rgce[p];
        p += 1;
        match t {
            0x03..=0x11 => {
                let b = st.pop()?;
                let a = st.pop()?;
                let (op, prec) = match t {
                    0x03 => ("+", 3),
                    0x04 => ("-", 3),
                    0x05 => ("*", 4),
                    0x06 => ("/", 4),
                    0x07 => ("^", 5),
                    0x08 => ("&", 2),
                    0x09 => ("<", 1),
                    0x0A => ("<=", 1),
                    0x0B => ("=", 1),
                    0x0C => (">=", 1),
                    0x0D => (">", 1),
                    0x0E => ("<>", 1),
                    0x0F => (" ", 8),
                    0x10 => (",", 8),
                    _ => (":", 8),
                };
                let text = format!("{}{}{}", wrap(&a, prec), op, wrap(&b, prec + 1));
                st.push((if t == 0x10 { format!("({text})") } else { text }, if t == 0x10 { ATOM } else { prec }));
            }
            0x12 | 0x13 => {
                let a = st.pop()?;
                st.push((format!("{}{}", if t == 0x12 { "+" } else { "-" }, wrap(&a, 7)), 7));
            }
            0x14 => {
                let a = st.pop()?;
                st.push((format!("{}%", wrap(&a, 6)), 6));
            }
            0x15 => {
                let a = st.pop()?;
                st.push((format!("({})", a.0), ATOM));
            }
            0x16 => st.push((String::new(), ATOM)),
            0x17 => {
                let cch = *rgce.get(p)? as usize;
                let wide = rgce.get(p + 1).copied().unwrap_or(0) & 1 != 0;
                let s = chars_at(rgce, p + 2, cch, wide);
                p += 2 + if wide { cch * 2 } else { cch };
                st.push((format!("\"{}\"", s.replace('"', "\"\"")), ATOM));
            }
            0x18 if rgce.get(p) == Some(&0x1D) => {
                // A name of a pivot table's formula: its place in the list that follows the formula.
                let i = u16_at(rgce, p + 1);
                p += 5;
                st.push((format!("pvx_{i}_"), ATOM));
            }
            0x19 => {
                let kind = *rgce.get(p)?;
                let data = u16_at(rgce, p + 1) as usize;
                p += 3;
                if kind & 0x04 != 0 {
                    p += (data + 1) * 2;
                }
                if kind & 0x10 != 0 {
                    let a = st.pop()?;
                    st.push((format!("SUM({})", a.0), ATOM));
                }
            }
            0x1C => {
                st.push((err_of(*rgce.get(p)?).text().to_string(), ATOM));
                p += 1;
            }
            0x1D => {
                st.push((if rgce.get(p) == Some(&1) { "TRUE" } else { "FALSE" }.into(), ATOM));
                p += 1;
            }
            0x1E => {
                st.push((u16_at(rgce, p).to_string(), ATOM));
                p += 2;
            }
            0x1F => {
                st.push((crate::value::num_text(f64_at(rgce, p)), ATOM));
                p += 8;
            }
            0x20..=0x7F => {
                let base_t = (t & 0x1F) | 0x20;
                match base_t {
                    0x20 => {
                        p += 7;
                        st.push((array_constant(rgcb, &mut cb)?, ATOM));
                    }
                    0x21 => {
                        let (name, argc) = func_of(u16_at(rgce, p))?;
                        p += 2;
                        let argc = argc.max(0) as usize;
                        let args = st.split_off(st.len().checked_sub(argc)?);
                        st.push((format!("{name}({})", args.iter().map(|a| a.0.clone()).collect::<Vec<_>>().join(",")), ATOM));
                    }
                    0x22 => {
                        let argc = (*rgce.get(p)? & 0x7F) as usize;
                        let idx = u16_at(rgce, p + 1) & 0x7FFF;
                        p += 3;
                        let mut args = st.split_off(st.len().checked_sub(argc)?);
                        let name = if idx == 255 {
                            if args.is_empty() {
                                return None;
                            }
                            let n = args.remove(0).0;
                            n.trim_start_matches("_xlfn.").trim_start_matches("_xlws.").to_string()
                        } else {
                            func_of(idx)?.0.to_string()
                        };
                        st.push((format!("{name}({})", args.iter().map(|a| a.0.clone()).collect::<Vec<_>>().join(",")), ATOM));
                    }
                    0x23 => {
                        let i = u16_at(rgce, p) as usize;
                        p += 4;
                        st.push((fx.names.get(i.checked_sub(1)?)?.clone(), ATOM));
                    }
                    0x24 | 0x2C => {
                        let parts = ref_parts(u16_at(rgce, p), u16_at(rgce, p + 2), base, base_t == 0x2C);
                        p += 4;
                        st.push((cell_text(parts.0, parts.1, parts.2, parts.3), ATOM));
                    }
                    0x25 | 0x2D => {
                        let n = base_t == 0x2D;
                        let a = ref_parts(u16_at(rgce, p), u16_at(rgce, p + 4), base, n);
                        let b = ref_parts(u16_at(rgce, p + 2), u16_at(rgce, p + 6), base, n);
                        p += 8;
                        st.push((area_text(a, b), ATOM));
                    }
                    0x26..=0x28 => p += 6,
                    0x29 | 0x2E | 0x2F => p += 2,
                    0x2A => {
                        p += 4;
                        st.push(("#REF!".into(), ATOM));
                    }
                    0x2B => {
                        p += 8;
                        st.push(("#REF!".into(), ATOM));
                    }
                    0x39 => {
                        let ixti = u16_at(rgce, p) as usize;
                        let i = u16_at(rgce, p + 2) as usize;
                        p += 6;
                        let &(book, _, _) = fx.externs.get(ixti)?;
                        let b = fx.books.get(book as usize)?;
                        // A name of this workbook: a macro, most likely.
                        let n = if b.own { fx.names } else { &b.names }.get(i.checked_sub(1)?)?.clone();
                        let n = if b.own || b.book().is_none() { n } else { format!("[{}]!{n}", b.book()?) };
                        st.push((n, ATOM));
                    }
                    0x3A => {
                        let pre = sheet_prefix(u16_at(rgce, p), fx)?;
                        let parts = ref_parts(u16_at(rgce, p + 2), u16_at(rgce, p + 4), base, false);
                        p += 6;
                        st.push((if pre == "#REF!" { pre } else { format!("{pre}{}", cell_text(parts.0, parts.1, parts.2, parts.3)) }, ATOM));
                    }
                    0x3B => {
                        let pre = sheet_prefix(u16_at(rgce, p), fx)?;
                        let a = ref_parts(u16_at(rgce, p + 2), u16_at(rgce, p + 6), base, false);
                        let b = ref_parts(u16_at(rgce, p + 4), u16_at(rgce, p + 8), base, false);
                        p += 10;
                        st.push((if pre == "#REF!" { pre } else { format!("{pre}{}", area_text(a, b)) }, ATOM));
                    }
                    0x3C => {
                        p += 6;
                        st.push(("#REF!".into(), ATOM));
                    }
                    0x3D => {
                        p += 10;
                        st.push(("#REF!".into(), ATOM));
                    }
                    _ => return None,
                }
            }
            _ => return None,
        }
    }
    if st.len() == 1 {
        st.pop().map(|s| s.0)
    } else {
        None
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use crate::workbook::Workbook;
    use crate::model::Note;
    use serde_json::json;

    fn rich_book() -> Workbook {
        let mut wb = Workbook::new("en");
        wb.doc.sheets.push(Arc::new(Sheet::new("Data 2")));
        let inputs = [
            (0, 0, 0, "Region"),
            (0, 0, 1, "Sales"),
            (0, 1, 0, "East"),
            (0, 1, 1, "10"),
            (0, 2, 0, "West"),
            (0, 2, 1, "20"),
            (0, 3, 0, "North"),
            (0, 3, 1, "30"),
            (0, 4, 1, "=SUM(B2:B4)"),
            (0, 5, 1, "=Total*2"),
            (0, 6, 1, "='Data 2'!A1+1"),
            (0, 7, 1, "=IF(B2>5,\"big\",\"small\")&\"!\""),
            (0, 8, 1, "=-(B2+B3)*B4^2"),
            (0, 9, 1, "=VLOOKUP(\"West\",A2:B4,2,FALSE)"),
            (1, 0, 0, "41"),
        ];
        for (s, r, c, i) in inputs {
            wb.set_input(s, r, c, i).unwrap();
        }
        wb.doc.names.push(DefName::new("Total", "Sheet1!$B$5"));
        let bold = wb.styles.add(Style { bold: Some(true), italic: Some(true), color: Some("#c00000".into()), fill: Some("#ffe699".into()), num_fmt: Some("#,##0.00".into()), h_align: Some("center".into()), wrap: Some(true), locked: Some(false), ..Default::default() });
        {
            let s = wb.doc.sheet_mut(0);
            s.cell_mut(1, 1).style = bold;
            s.cell_mut(1, 0).note = Some(Note { author: "Kim".into(), text: "첫 번째 메모".into() });
            s.cell_mut(2, 0).link = Some("https://example.com/x".into());
            s.cell_mut(3, 0).link = Some("#'Data 2'!A1".into());
            s.conditional.push(Rule { range: Rect::new(1, 1, 3, 1), kind: "cellIs".into(), op: Some("greater".into()), values: vec!["15".into()], style: Some(Style { color: Some("#ff0000".into()), bold: Some(true), fill: Some("#ffc7ce".into()), ..Default::default() }), ..Default::default() });
            s.conditional.push(Rule { range: Rect::new(1, 1, 3, 1), kind: "cellIs".into(), op: Some("between".into()), values: vec!["1".into(), "=$B$2".into()], style: Some(Style { italic: Some(true), ..Default::default() }), ..Default::default() });
            s.conditional.push(Rule { range: Rect::new(1, 0, 3, 0), kind: "expression".into(), values: vec!["=$B2>15".into()], style: Some(Style { fill: Some("#c6efce".into()), ..Default::default() }), ..Default::default() });
            s.conditional.push(Rule { range: Rect::new(1, 0, 3, 0), kind: "textContains".into(), values: vec!["es".into()], style: Some(Style { underline: Some(true), ..Default::default() }), ..Default::default() });
            s.validation.push(Validation { range: Rect::new(1, 0, 9, 0), kind: "list".into(), list: vec!["East".into(), "West".into(), "North".into()], allow_blank: true, prompt: "Pick one".into(), error: "Not in the list".into(), ..Default::default() });
            s.validation.push(Validation { range: Rect::new(1, 2, 9, 2), kind: "whole".into(), op: Some("between".into()), values: vec!["1".into(), "100".into()], ..Default::default() });
            s.validation.push(Validation { range: Rect::new(1, 3, 9, 3), kind: "custom".into(), values: vec!["=LEN(D2)<5".into()], ..Default::default() });
            s.validation.push(Validation { range: Rect::new(1, 4, 9, 4), kind: "list".into(), values: vec!["=$A$2:$A$4".into()], ..Default::default() });
            let mut cols = std::collections::BTreeMap::new();
            cols.insert("0".to_string(), json!({ "values": ["East", "West"] }));
            cols.insert("1".to_string(), json!({ "op": ">", "value": 5, "op2": "<", "value2": 25, "or": false }));
            s.filter = Some(Filter { range: Rect::new(0, 0, 3, 1), columns: cols });
            s.protection = Some(SheetProtection { password: crate::protect::password_of("pw"), sort: true, format_cells: true, select_locked: false, ..Default::default() });
            s.row_levels.insert(5, 1);
            s.row_levels.insert(6, 1);
            s.collapsed_rows.insert(7);
            s.hidden_rows.extend([5, 6]);
            s.col_levels.insert(3, 2);
            s.col_widths.insert(0, 140.0);
            s.row_heights.insert(2, 36.0);
            s.freeze = (1, 1);
            s.zoom = 1.25;
            s.gridlines = false;
            s.color = Some("#00b050".into());
            s.merges.push(Rect::new(12, 0, 13, 2));
            s.summary_below = false;
        }
        wb.doc.sheet_mut(1).hidden = true;
        wb.doc.protection = Some(BookProtection { password: crate::protect::password_of("book"), structure: true, windows: false });
        wb.recalc_all();
        wb
    }

    fn back(wb: &Workbook) -> Loaded {
        let bytes = crate::io::xls_write::write(wb).unwrap();
        read_plain(&bytes).unwrap()
    }

    #[test]
    fn values_formulas_and_names_come_back() {
        let wb = rich_book();
        let l = back(&wb);
        let s = &l.doc.sheets[0];
        assert_eq!(l.doc.sheets.len(), 2);
        assert_eq!(l.doc.sheets[1].name, "Data 2");
        assert!(l.doc.sheets[1].hidden);
        assert_eq!(s.value(1, 0), &Value::Str("East".into()));
        assert_eq!(s.value(4, 1), &Value::Num(60.0));
        let input = |r, c| s.cells.get(&(r, c)).map(|c| c.input.clone()).unwrap_or_default();
        assert_eq!(input(4, 1), "=SUM(B2:B4)");
        assert_eq!(input(5, 1), "=Total*2");
        assert_eq!(input(6, 1), "='Data 2'!A1+1");
        assert_eq!(input(7, 1), "=IF(B2>5,\"big\",\"small\")&\"!\"");
        assert_eq!(input(8, 1), "=-(B2+B3)*B4^2");
        assert_eq!(input(9, 1), "=VLOOKUP(\"West\",A2:B4,2,FALSE)");
        assert_eq!(s.value(7, 1), &Value::Str("big!".into()));
        assert_eq!(l.doc.names.len(), 1);
        assert_eq!(l.doc.names[0].name, "Total");
        assert_eq!(l.doc.names[0].refers, "Sheet1!$B$5");
        // The workbook recalculates to the same results.
        let mut wb2 = Workbook::from_doc(l.doc, l.styles, "en");
        wb2.recalc_all();
        assert_eq!(wb2.doc.sheets[0].value(5, 1), &Value::Num(120.0));
        assert_eq!(wb2.doc.sheets[0].value(6, 1), &Value::Num(42.0));
    }

    #[test]
    fn styles_and_layout_come_back() {
        let wb = rich_book();
        let l = back(&wb);
        let s = &l.doc.sheets[0];
        let st = &l.styles.list[s.cells[&(1, 1)].style as usize];
        assert_eq!(st.bold, Some(true));
        assert_eq!(st.italic, Some(true));
        assert_eq!(st.color.as_deref(), Some("#c00000"));
        assert_eq!(st.fill.as_deref(), Some("#ffe699"));
        assert_eq!(st.num_fmt.as_deref(), Some("#,##0.00"));
        assert_eq!(st.h_align.as_deref(), Some("center"));
        assert_eq!(st.wrap, Some(true));
        assert_eq!(st.locked, Some(false));
        assert_eq!(s.col_widths.get(&0), Some(&140.0));
        assert_eq!(s.row_heights.get(&2), Some(&36.0));
        assert_eq!(s.freeze, (1, 1));
        assert!((s.zoom - 1.25).abs() < 1e-9);
        assert!(!s.gridlines);
        assert_eq!(s.color.as_deref(), Some("#00b050"));
        assert_eq!(s.merges, vec![Rect::new(12, 0, 13, 2)]);
        assert_eq!(s.row_levels.get(&5), Some(&1));
        assert_eq!(s.col_levels.get(&3), Some(&2));
        assert!(s.collapsed_rows.contains(&7));
        assert!(s.hidden_rows.contains(&5) && s.hidden_rows.contains(&6));
        assert!(!s.summary_below);
    }

    #[test]
    fn notes_links_rules_and_validation_come_back() {
        let wb = rich_book();
        let l = back(&wb);
        let s = &l.doc.sheets[0];
        let note = s.cells[&(1, 0)].note.clone().unwrap();
        assert_eq!((note.author.as_str(), note.text.as_str()), ("Kim", "첫 번째 메모"));
        assert_eq!(s.cells[&(2, 0)].link.as_deref(), Some("https://example.com/x"));
        assert_eq!(s.cells[&(3, 0)].link.as_deref(), Some("#'Data 2'!A1"));
        assert_eq!(s.conditional.len(), 4);
        let r0 = &s.conditional[0];
        assert_eq!((r0.kind.as_str(), r0.op.as_deref(), r0.values.clone()), ("cellIs", Some("greater"), vec!["15".to_string()]));
        let st = r0.style.clone().unwrap();
        assert_eq!((st.color.as_deref(), st.bold, st.fill.as_deref()), (Some("#ff0000"), Some(true), Some("#ffc7ce")));
        assert_eq!(s.conditional[1].values, vec!["1".to_string(), "=$B$2".to_string()]);
        assert_eq!(s.conditional[1].style.clone().unwrap().italic, Some(true));
        assert_eq!((s.conditional[2].kind.as_str(), s.conditional[2].values[0].as_str()), ("expression", "=$B2>15"));
        assert_eq!((s.conditional[3].kind.as_str(), s.conditional[3].values[0].as_str()), ("textContains", "es"));
        assert_eq!(s.validation.len(), 4);
        let v = &s.validation[0];
        assert_eq!((v.kind.as_str(), v.list.clone(), v.allow_blank, v.prompt.as_str(), v.error.as_str()), ("list", vec!["East".to_string(), "West".into(), "North".into()], true, "Pick one", "Not in the list"));
        assert_eq!((s.validation[1].op.as_deref(), s.validation[1].values.clone()), (Some("between"), vec!["1".to_string(), "100".into()]));
        assert_eq!(s.validation[2].values, vec!["=LEN(D2)<5".to_string()]);
        assert_eq!(s.validation[3].values, vec!["=$A$2:$A$4".to_string()]);
    }

    #[test]
    fn filter_and_protection_come_back() {
        let wb = rich_book();
        let l = back(&wb);
        let s = &l.doc.sheets[0];
        let f = s.filter.clone().unwrap();
        assert_eq!(f.range, Rect::new(0, 0, 3, 1));
        assert_eq!(f.columns["0"], json!({ "values": ["East", "West"] }));
        assert_eq!(f.columns["1"], json!({ "op": ">", "value": 5.0, "op2": "<", "value2": 25.0, "or": false }));
        let p = s.protection.clone().unwrap();
        assert!(crate::protect::verify(&p.password, "pw") && !crate::protect::verify(&p.password, "no"));
        assert!(p.sort && p.format_cells && !p.select_locked && p.select_unlocked && !p.insert_rows);
        let bp = l.doc.protection.clone().unwrap();
        assert!(bp.structure && crate::protect::verify(&bp.password, "book"));
    }

    #[test]
    fn pictures_come_back() {
        let mut wb = rich_book();
        // A 1×1 PNG.
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        wb.doc.sheet_mut(0).images.push(crate::model::Image { id: "p".into(), x: 300.0, y: 40.0, w: 120.0, h: 80.0, src: png.into(), extra: Default::default() });
        let l = back(&wb);
        let imgs = &l.doc.sheets[0].images;
        assert_eq!(imgs.len(), 1);
        assert!(imgs[0].src.starts_with("data:image/png;base64,"));
        assert!((imgs[0].x - 300.0).abs() < 2.0 && (imgs[0].w - 120.0).abs() < 2.0, "{:?}", (imgs[0].x, imgs[0].y, imgs[0].w, imgs[0].h));
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn the_fixtures_formulas_match_the_desktop_reader() {
        for f in ["tests/fixtures/book.xls", "tests/fixtures/sample.xls", "../docscore/tests/fixtures/excel.xls"] {
            let Ok(bytes) = std::fs::read(f) else { continue };
            let ours = read(&bytes).unwrap();
            let other = crate::io::xls::read(&bytes).unwrap();
            for (a, b) in ours.doc.sheets.iter().zip(&other.doc.sheets) {
                for (k, cell) in &b.cells {
                    if cell.formula.is_some() {
                        let mine = a.cells.get(k).map(|c| c.input.clone()).unwrap_or_default();
                        assert_eq!(mine.replace(' ', ""), cell.input.replace(' ', ""), "{f} {} {:?}", a.name, k);
                    }
                }
            }
        }
    }

    #[test]
    fn the_fixtures_read_like_the_other_readers() {
        for f in ["tests/fixtures/book.xls", "tests/fixtures/sample.xls", "../docscore/tests/fixtures/excel.xls"] {
            let Ok(bytes) = std::fs::read(f) else { continue };
            let ours = read(&bytes).unwrap_or_else(|e| panic!("{f}: {e}"));
            let lite = crate::io::xls_lite::read(&bytes).unwrap();
            assert_eq!(ours.doc.sheets.len(), lite.doc.sheets.len(), "{f}");
            for (a, b) in ours.doc.sheets.iter().zip(&lite.doc.sheets) {
                assert_eq!(a.name, b.name, "{f}");
                for (k, cell) in &b.cells {
                    let mine = a.cells.get(k).map(|c| c.value.clone()).unwrap_or(Value::Empty);
                    assert_eq!(mine, cell.value, "{f} {} {:?}", a.name, k);
                }
            }
        }
    }
}
