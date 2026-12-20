//! BIFF8 (.xls) writer: a workbook stream inside a compound file.
//!
//! Written: sheets (names, hidden state), cell values, formulas as RPN tokens (with
//! their cached results; a formula that cannot be expressed in the format keeps only
//! its value), fonts, fills, borders, alignment, number formats, cell protection,
//! merges, column widths, row heights, hidden rows and columns, outline levels,
//! frozen panes, zoom, gridlines, and sheet / workbook protection; `feat` adds defined names,
//! the auto-filter, conditional formats, data validation, hyperlinks, tab colours and the
//! actions a protected sheet allows; `xls_draw` the objects over the cells; `shapes` shapes and
//! pictures; `controls` form controls; `chart` the charts;
//! `cf12` colour scales, data bars and icon sets; `pivot` the pivot tables and their caches. What the format has no
//! records for goes into a stream of its own (`xls_extras`).

use super::xls_cfb::{self, Stream};
use super::xls_draw::{hold_of, Area, ChartForm, Object, Place, Plan};
use crate::addr::Rect;
use crate::formula::{BinOp, CRef, Expr, RefExpr};
use crate::model::{BorderSide, Sheet, Style, Styles};
use crate::value::{ErrKind, Value};
use crate::workbook::Workbook;
use std::collections::{BTreeMap, BTreeSet, HashMap};

mod cf12;
pub(crate) mod controls;
pub(crate) mod shapes;
pub(crate) mod chart;
mod chart_records;
mod feat;
pub(crate) mod pivot;

pub(crate) use cf12::{ICON_SETS, TEXT_OPS};

const XLS_ROWS: u32 = 65_536;
const XLS_COLS: u32 = 256;
/// The largest record body.
const MAX_REC: usize = 8224;
const DEFAULT_FONT: &str = "Arial";
const DEFAULT_SIZE: f64 = 11.0;
/// The first cell XF (after the 15 style XFs).
const XF_BASE: u16 = 15;

// ───────────────────────── little-endian helpers

fn w8(v: &mut Vec<u8>, x: u8) {
    v.push(x);
}
fn w16(v: &mut Vec<u8>, x: u16) {
    v.extend_from_slice(&x.to_le_bytes());
}
fn w32(v: &mut Vec<u8>, x: u32) {
    v.extend_from_slice(&x.to_le_bytes());
}
fn wf64(v: &mut Vec<u8>, x: f64) {
    v.extend_from_slice(&x.to_le_bytes());
}

/// Appends one record (bodies over the limit go on in CONTINUE records).
fn rec(out: &mut Vec<u8>, kind: u16, data: &[u8]) {
    let mut chunks = data.chunks(MAX_REC);
    let first = chunks.next().unwrap_or(&[]);
    w16(out, kind);
    w16(out, first.len() as u16);
    out.extend_from_slice(first);
    for c in chunks {
        w16(out, 0x003C);
        w16(out, c.len() as u16);
        out.extend_from_slice(c);
    }
}

fn utf16(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// Character bytes and the high-byte flag: one byte per character when every one fits.
fn chars(units: &[u16]) -> (Vec<u8>, u8) {
    if units.iter().all(|&u| u <= 0xFF) {
        (units.iter().map(|&u| u as u8).collect(), 0)
    } else {
        (units.iter().flat_map(|u| u.to_le_bytes()).collect(), 1)
    }
}

/// XLUnicodeString (16-bit length).
fn long_string(v: &mut Vec<u8>, s: &str) {
    let units = utf16(s);
    let (b, f) = chars(&units);
    w16(v, units.len() as u16);
    w8(v, f);
    v.extend_from_slice(&b);
}

/// ShortXLUnicodeString (8-bit length).
fn short_string(v: &mut Vec<u8>, s: &str) {
    let units: Vec<u16> = utf16(s).into_iter().take(255).collect();
    let (b, f) = chars(&units);
    w8(v, units.len() as u8);
    w8(v, f);
    v.extend_from_slice(&b);
}

// ───────────────────────── colours

pub(crate) const DEFAULT_PALETTE: [u32; 56] = [
    0x000000, 0xFFFFFF, 0xFF0000, 0x00FF00, 0x0000FF, 0xFFFF00, 0xFF00FF, 0x00FFFF, 0x800000, 0x008000, 0x000080, 0x808000, 0x800080, 0x008080,
    0xC0C0C0, 0x808080, 0x9999FF, 0x993366, 0xFFFFCC, 0xCCFFFF, 0x660066, 0xFF8080, 0x0066CC, 0xCCCCFF, 0x000080, 0xFF00FF, 0xFFFF00, 0x00FFFF,
    0x800080, 0x800000, 0x008080, 0x0000FF, 0x00CCFF, 0xCCFFFF, 0xCCFFCC, 0xFFFF99, 0x99CCFF, 0xFF99CC, 0xCC99FF, 0xFFCC99, 0x3366FF, 0x33CCCC,
    0x99CC00, 0xFFCC00, 0xFF9900, 0xFF6600, 0x666699, 0x969696, 0x003366, 0x339966, 0x003300, 0x333300, 0x993300, 0x993366, 0x333399, 0x333333,
];

/// The colour table: exact matches first, then free slots are taken over for new colours,
/// then the nearest colour.
struct Palette {
    colors: [u32; 56],
    used: [bool; 56],
    changed: bool,
}

impl Palette {
    fn new() -> Palette {
        Palette { colors: DEFAULT_PALETTE, used: [false; 56], changed: false }
    }

    fn index(&mut self, hex: &str) -> Option<u16> {
        let h = hex.trim().trim_start_matches('#');
        let rgb = match h.len() {
            6 => u32::from_str_radix(h, 16).ok()?,
            8 => u32::from_str_radix(&h[2..], 16).ok()?,
            3 => {
                let v = u32::from_str_radix(h, 16).ok()?;
                let (r, g, b) = ((v >> 8) & 0xF, (v >> 4) & 0xF, v & 0xF);
                (r * 17) << 16 | (g * 17) << 8 | (b * 17)
            }
            _ => return None,
        };
        if let Some(i) = self.colors.iter().position(|&c| c == rgb) {
            self.used[i] = true;
            return Some(8 + i as u16);
        }
        // Keep the eight basic colours; take over unused slots from the end.
        if let Some(i) = (8..56).rev().find(|&i| !self.used[i]) {
            self.colors[i] = rgb;
            self.used[i] = true;
            self.changed = true;
            return Some(8 + i as u16);
        }
        let dist = |c: u32| {
            let d = |s: u32| ((rgb >> s) & 0xFF) as i64 - ((c >> s) & 0xFF) as i64;
            d(16) * d(16) + d(8) * d(8) + d(0) * d(0)
        };
        let i = (0..56).min_by_key(|&i| dist(self.colors[i])).unwrap_or(0);
        Some(8 + i as u16)
    }
}

// ───────────────────────── styles

#[derive(Clone, PartialEq)]
struct Font {
    name: String,
    twips: u16,
    bold: bool,
    italic: bool,
    underline: u8,
    vert: u8,
    strike: bool,
    color: u16,
}

struct Xf {
    font: u16,
    fmt: u16,
    locked: bool,
    hidden: bool,
    halign: u8,
    wrap: bool,
    valign: u8,
    rot: u8,
    indent: u8,
    borders: [(u8, u16); 4], // left, right, top, bottom
    diag: (u8, u16, u8),     // style, colour, flags (1 down, 2 up)
    fill: Option<u16>,
    /// The number of the pattern and its colour.
    pattern: Option<(u8, u16)>,
}

struct StyleTables {
    fonts: Vec<Font>,
    formats: Vec<(u16, String)>,
    xfs: Vec<Xf>,
}

fn border_style(s: &str) -> u8 {
    match s {
        "thin" => 1,
        "medium" => 2,
        "dashed" => 3,
        "dotted" => 4,
        "thick" => 5,
        "double" => 6,
        "hair" => 7,
        "mediumDashed" => 8,
        "dashDot" => 9,
        "mediumDashDot" => 10,
        "dashDotDot" => 11,
        "mediumDashDotDot" => 12,
        "slantDashDot" => 13,
        "none" | "" => 0,
        _ => 1,
    }
}

fn builtin_id(code: &str) -> Option<u16> {
    (0..=49u32).find(|&i| crate::io::xlsx::builtin_format(i) == Some(code)).map(|i| i as u16)
}

/// The index of a number format: a built-in one, one already listed, or a new one.
fn format_index(formats: &mut Vec<(u16, String)>, code: &str) -> u16 {
    if let Some(id) = builtin_id(code) {
        return id;
    }
    if let Some((id, _)) = formats.iter().find(|(_, c)| c == code) {
        return *id;
    }
    let id = 164 + formats.len() as u16;
    formats.push((id, code.to_string()));
    id
}

impl StyleTables {
    /// The index of a style's font, listed when it is new.
    fn font(&mut self, st: &Style, pal: &mut Palette) -> u16 {
        let font = Font {
            name: st.font.clone().unwrap_or_else(|| DEFAULT_FONT.into()),
            twips: (st.size.unwrap_or(DEFAULT_SIZE).clamp(1.0, 409.0) * 20.0).round() as u16,
            bold: st.bold == Some(true),
            italic: st.italic == Some(true),
            underline: match (st.underline == Some(true), st.underline_kind.as_deref()) {
                (false, _) => 0,
                (_, Some("double")) => 2,
                (_, Some("accounting")) => 0x21,
                (_, Some("doubleAccounting")) => 0x22,
                _ => 1,
            },
            vert: match st.vert.as_deref() {
                Some("super") => 1,
                Some("sub") => 2,
                _ => 0,
            },
            strike: st.strike == Some(true),
            color: st.color.as_deref().and_then(|c| pal.index(c)).unwrap_or(0x7FFF),
        };
        let fi = match self.fonts.iter().position(|f| *f == font) {
            Some(i) => i,
            None => {
                self.fonts.push(font);
                self.fonts.len() - 1
            }
        };
        // Font index 4 does not exist in the format: records from the fifth on count from 5.
        if fi == 0 { 0 } else { fi as u16 + 4 }
    }
}

fn style_tables(styles: &Styles, pal: &mut Palette) -> StyleTables {
    let default_font = Font {
        name: DEFAULT_FONT.into(),
        twips: (DEFAULT_SIZE * 20.0) as u16,
        bold: false,
        italic: false,
        underline: 0,
        vert: 0,
        strike: false,
        color: 0x7FFF,
    };
    let mut t = StyleTables { fonts: vec![default_font], formats: Vec::new(), xfs: Vec::new() };
    let side = |s: &Option<BorderSide>, pal: &mut Palette| -> (u8, u16) {
        match s {
            Some(b) if border_style(&b.style) > 0 => (border_style(&b.style), b.color.as_deref().and_then(|c| pal.index(c)).unwrap_or(8)),
            _ => (0, 0),
        }
    };
    for st in styles.list.iter().take(4000) {
        let st: &Style = st;
        let font = t.font(st, pal);
        let code = st.num_fmt.clone().unwrap_or_else(|| "General".into());
        let fmt = format_index(&mut t.formats, &code);
        let halign = match st.h_align.as_deref() {
            Some("left") => 1,
            Some("center") => 2,
            Some("right") => 3,
            Some("fill") => 4,
            Some("justify") => 5,
            Some("centerAcross") => 6,
            Some("distributed") => 7,
            _ => 0,
        };
        let valign = match st.v_align.as_deref() {
            Some("top") => 0,
            Some("middle") | Some("center") => 1,
            Some("justify") => 3,
            Some("distributed") => 4,
            _ => 2,
        };
        let rot = match st.rotate {
            Some(r) => {
                if r >= 255.0 {
                    255
                } else if r < 0.0 {
                    (90.0 - r.max(-90.0)) as u8
                } else {
                    r.min(90.0) as u8
                }
            }
            None => 0,
        };
        let b = st.border.clone().unwrap_or_default();
        let borders = [side(&b.left, pal), side(&b.right, pal), side(&b.top, pal), side(&b.bottom, pal)];
        let (down, up) = (side(&b.diag_down, pal), side(&b.diag_up, pal));
        let diag = if down.0 > 0 || up.0 > 0 {
            let main = if down.0 > 0 { down } else { up };
            (main.0, main.1, (down.0 > 0) as u8 | ((up.0 > 0) as u8) << 1)
        } else {
            (0, 0, 0)
        };
        let fill = st.fill.as_deref().filter(|f| !f.is_empty() && *f != "none").and_then(|f| pal.index(f));
        t.xfs.push(Xf {
            font,
            fmt,
            locked: st.locked != Some(false),
            hidden: st.hidden == Some(true),
            halign,
            wrap: st.wrap == Some(true),
            valign,
            rot,
            indent: st.indent.unwrap_or(0.0).clamp(0.0, 15.0) as u8
                | if st.shrink == Some(true) { 0x10 } else { 0 }
                | match st.read_order.as_deref() {
                    Some("ltr") => 0x40,
                    Some("rtl") => 0x80,
                    _ => 0,
                },
            borders,
            diag,
            fill,
            pattern: st.pattern.as_ref().and_then(|p| {
                let n = crate::looks::PATTERNS.iter().position(|k| *k == p.kind).filter(|n| *n > 1)?;
                Some((n as u8, p.color.as_deref().and_then(|c| pal.index(c)).unwrap_or(64)))
            }),
        });
    }
    t
}

fn xf_record(out: &mut Vec<u8>, x: &Xf, style: bool) {
    let mut d = Vec::with_capacity(20);
    w16(&mut d, x.font);
    w16(&mut d, x.fmt);
    let mut flags: u16 = 0;
    if x.locked {
        flags |= 1;
    }
    if x.hidden {
        flags |= 2;
    }
    if style {
        flags |= 4 | 0xFFF0;
    }
    w16(&mut d, flags);
    w8(&mut d, x.halign | (x.wrap as u8) << 3 | x.valign << 4);
    w8(&mut d, x.rot);
    w8(&mut d, x.indent);
    w8(&mut d, if style { 0 } else { 0xFC });
    let [l, r, t, b] = x.borders;
    let mut b1: u32 = (l.0 as u32) | (r.0 as u32) << 4 | (t.0 as u32) << 8 | (b.0 as u32) << 12;
    b1 |= ((l.1 & 0x7F) as u32) << 16 | ((r.1 & 0x7F) as u32) << 23 | ((x.diag.2 & 3) as u32) << 30;
    w32(&mut d, b1);
    let fls: u32 = x.pattern.map_or(x.fill.is_some() as u32, |p| p.0 as u32);
    let b2: u32 = ((t.1 & 0x7F) as u32) | ((b.1 & 0x7F) as u32) << 7 | ((x.diag.1 & 0x7F) as u32) << 14 | ((x.diag.0 & 0x0F) as u32) << 21 | fls << 26;
    w32(&mut d, b2);
    let (fore, back) = match x.pattern {
        Some((_, c)) => (c, x.fill.unwrap_or(65)),
        None => (x.fill.unwrap_or(64), 65),
    };
    w16(&mut d, (fore & 0x7F) | (back & 0x7F) << 7);
    rec(out, 0x00E0, &d);
}

// ───────────────────────── strings

/// Where a part with a font of its own begins, and the font.
type Runs = Vec<(u16, u16)>;

/// The shared string table, written with the rule that a string's header never splits
/// and character data that runs on starts its CONTINUE with a fresh flags byte.
#[derive(Default)]
struct Sst {
    list: Vec<(String, Runs)>,
    index: HashMap<(String, Runs), u32>,
    total: u32,
}

impl Sst {
    fn add(&mut self, s: &str, runs: &[(u16, u16)]) -> u32 {
        self.total += 1;
        let key = (s.to_string(), runs.to_vec());
        if let Some(&i) = self.index.get(&key) {
            return i;
        }
        let i = self.list.len() as u32;
        self.list.push(key.clone());
        self.index.insert(key, i);
        i
    }

    /// Writes SST + CONTINUE and EXTSST at the end of `out` (whose length is the stream position).
    fn write(&self, out: &mut Vec<u8>) {
        let mut segs: Vec<Vec<u8>> = vec![Vec::new()];
        w32(&mut segs[0], self.total);
        w32(&mut segs[0], self.list.len() as u32);
        let dsst = (self.list.len().div_ceil(128)).max(8);
        let mut marks: Vec<(usize, usize)> = Vec::new();
        for (i, (s, runs)) in self.list.iter().enumerate() {
            let units = utf16(s);
            let wide = units.iter().any(|&u| u > 0xFF);
            let cs = if wide { 2 } else { 1 };
            if MAX_REC - segs.last().map_or(0, |s| s.len()) < 5 + cs {
                segs.push(Vec::new());
            }
            if i % dsst == 0 {
                marks.push((segs.len() - 1, segs.last().map_or(0, |s| s.len())));
            }
            let seg = segs.last_mut().expect("segment");
            w16(seg, units.len() as u16);
            w8(seg, wide as u8 | if runs.is_empty() { 0 } else { 8 });
            if !runs.is_empty() {
                w16(seg, runs.len() as u16);
            }
            let mut rest: &[u16] = &units;
            loop {
                let seg = segs.last_mut().expect("segment");
                let room = (MAX_REC - seg.len()) / cs;
                let n = room.min(rest.len());
                for &u in &rest[..n] {
                    if wide {
                        w16(seg, u);
                    } else {
                        w8(seg, u as u8);
                    }
                }
                rest = &rest[n..];
                if rest.is_empty() {
                    break;
                }
                let mut next = Vec::new();
                w8(&mut next, wide as u8);
                segs.push(next);
            }
            for &(at, font) in runs {
                if MAX_REC - segs.last().map_or(0, |s| s.len()) < 4 {
                    segs.push(Vec::new());
                }
                let seg = segs.last_mut().expect("segment");
                w16(seg, at);
                w16(seg, font);
            }
        }
        let mut starts = Vec::new();
        for (k, s) in segs.iter().enumerate() {
            starts.push(out.len());
            w16(out, if k == 0 { 0x00FC } else { 0x003C });
            w16(out, s.len() as u16);
            out.extend_from_slice(s);
        }
        let mut ext = Vec::new();
        w16(&mut ext, dsst as u16);
        for (seg, off) in marks {
            w32(&mut ext, (starts[seg] + 4 + off) as u32);
            w16(&mut ext, (4 + off) as u16);
            w16(&mut ext, 0);
        }
        rec(out, 0x00FF, &ext);
    }
}

// ───────────────────────── formulas

/// Built-in function numbers: (name, index, fixed argument count or -1 for a variable count).
pub(crate) const FUNCS: &[(&str, u16, i8)] = &[
    ("COUNT", 0, -1), ("IF", 1, -1), ("ISNA", 2, 1), ("ISERROR", 3, 1), ("SUM", 4, -1), ("AVERAGE", 5, -1), ("MIN", 6, -1),
    ("MAX", 7, -1), ("ROW", 8, -1), ("COLUMN", 9, -1), ("NA", 10, 0), ("NPV", 11, -1), ("STDEV", 12, -1), ("DOLLAR", 13, -1),
    ("FIXED", 14, -1), ("SIN", 15, 1), ("COS", 16, 1), ("TAN", 17, 1), ("ATAN", 18, 1), ("PI", 19, 0), ("SQRT", 20, 1),
    ("EXP", 21, 1), ("LN", 22, 1), ("LOG10", 23, 1), ("ABS", 24, 1), ("INT", 25, 1), ("SIGN", 26, 1), ("ROUND", 27, 2),
    ("LOOKUP", 28, -1), ("INDEX", 29, -1), ("REPT", 30, 2), ("MID", 31, 3), ("LEN", 32, 1), ("VALUE", 33, 1), ("AND", 36, -1),
    ("OR", 37, -1), ("NOT", 38, 1), ("MOD", 39, 2), ("DCOUNT", 40, 3), ("DSUM", 41, 3), ("DAVERAGE", 42, 3), ("DMIN", 43, 3),
    ("DMAX", 44, 3), ("DSTDEV", 45, 3), ("VAR", 46, -1), ("DVAR", 47, 3), ("TEXT", 48, 2), ("LINEST", 49, -1), ("TREND", 50, -1),
    ("LOGEST", 51, -1), ("GROWTH", 52, -1), ("PV", 56, -1), ("FV", 57, -1), ("NPER", 58, -1), ("PMT", 59, -1), ("RATE", 60, -1),
    ("MIRR", 61, 3), ("IRR", 62, -1), ("RAND", 63, 0), ("MATCH", 64, -1), ("DATE", 65, 3), ("TIME", 66, 3), ("DAY", 67, 1),
    ("MONTH", 68, 1), ("YEAR", 69, 1), ("WEEKDAY", 70, -1), ("HOUR", 71, 1), ("MINUTE", 72, 1), ("SECOND", 73, 1), ("NOW", 74, 0),
    ("AREAS", 75, 1), ("ROWS", 76, 1), ("COLUMNS", 77, 1), ("OFFSET", 78, -1), ("SEARCH", 82, -1), ("TRANSPOSE", 83, 1),
    ("TYPE", 86, 1), ("ATAN2", 97, 2), ("ASIN", 98, 1), ("ACOS", 99, 1), ("CHOOSE", 100, -1), ("HLOOKUP", 101, -1),
    ("VLOOKUP", 102, -1), ("ISREF", 105, 1), ("LOG", 109, -1), ("CHAR", 111, 1), ("LOWER", 112, 1), ("UPPER", 113, 1),
    ("PROPER", 114, 1), ("LEFT", 115, -1), ("RIGHT", 116, -1), ("EXACT", 117, 2), ("TRIM", 118, 1), ("REPLACE", 119, 4),
    ("SUBSTITUTE", 120, -1), ("CODE", 121, 1), ("FIND", 124, -1), ("CELL", 125, -1), ("ISERR", 126, 1), ("ISTEXT", 127, 1),
    ("ISNUMBER", 128, 1), ("ISBLANK", 129, 1), ("T", 130, 1), ("N", 131, 1), ("DATEVALUE", 140, 1), ("TIMEVALUE", 141, 1),
    ("SLN", 142, 3), ("SYD", 143, 4), ("DDB", 144, -1), ("INDIRECT", 148, -1), ("CLEAN", 162, 1), ("MDETERM", 163, 1),
    ("MINVERSE", 164, 1), ("MMULT", 165, 2), ("IPMT", 167, -1), ("PPMT", 168, -1), ("COUNTA", 169, -1), ("PRODUCT", 183, -1),
    ("FACT", 184, 1), ("DPRODUCT", 189, 3), ("ISNONTEXT", 190, 1), ("STDEVP", 193, -1), ("VARP", 194, -1), ("DSTDEVP", 195, 3),
    ("DVARP", 196, 3), ("TRUNC", 197, -1), ("ISLOGICAL", 198, 1), ("DCOUNTA", 199, 3), ("ROUNDUP", 212, 2), ("ROUNDDOWN", 213, 2),
    ("RANK", 216, -1), ("ADDRESS", 219, -1), ("DAYS360", 220, -1), ("TODAY", 221, 0), ("VDB", 222, -1), ("MEDIAN", 227, -1),
    ("SUMPRODUCT", 228, -1), ("SINH", 229, 1), ("COSH", 230, 1), ("TANH", 231, 1), ("ASINH", 232, 1), ("ACOSH", 233, 1),
    ("ATANH", 234, 1), ("DGET", 235, 3), ("INFO", 244, 1), ("DB", 247, -1), ("FREQUENCY", 252, 2), ("ERROR.TYPE", 261, 1),
    ("AVEDEV", 269, -1), ("BETADIST", 270, -1), ("GAMMALN", 271, 1), ("BETAINV", 272, -1), ("BINOMDIST", 273, 4),
    ("CHIDIST", 274, 2), ("CHIINV", 275, 2), ("COMBIN", 276, 2), ("CONFIDENCE", 277, 3), ("CRITBINOM", 278, 3), ("EVEN", 279, 1),
    ("EXPONDIST", 280, 3), ("FDIST", 281, 3), ("FINV", 282, 3), ("FISHER", 283, 1), ("FISHERINV", 284, 1), ("FLOOR", 285, 2),
    ("GAMMADIST", 286, 4), ("GAMMAINV", 287, 3), ("CEILING", 288, 2), ("HYPGEOMDIST", 289, 4), ("LOGNORMDIST", 290, 3),
    ("LOGINV", 291, 3), ("NEGBINOMDIST", 292, 3), ("NORMDIST", 293, 4), ("NORMSDIST", 294, 1), ("NORMINV", 295, 3),
    ("NORMSINV", 296, 1), ("STANDARDIZE", 297, 3), ("ODD", 298, 1), ("PERMUT", 299, 2), ("POISSON", 300, 3), ("TDIST", 301, 3),
    ("WEIBULL", 302, 4), ("SUMXMY2", 303, 2), ("SUMX2MY2", 304, 2), ("SUMX2PY2", 305, 2), ("CHITEST", 306, 2), ("CORREL", 307, 2),
    ("COVAR", 308, 2), ("FORECAST", 309, 3), ("FTEST", 310, 2), ("INTERCEPT", 311, 2), ("PEARSON", 312, 2), ("RSQ", 313, 2),
    ("STEYX", 314, 2), ("SLOPE", 315, 2), ("TTEST", 316, 4), ("PROB", 317, -1), ("DEVSQ", 318, -1), ("GEOMEAN", 319, -1),
    ("HARMEAN", 320, -1), ("SUMSQ", 321, -1), ("KURT", 322, -1), ("SKEW", 323, -1), ("ZTEST", 324, -1), ("LARGE", 325, 2),
    ("SMALL", 326, 2), ("QUARTILE", 327, 2), ("PERCENTILE", 328, 2), ("PERCENTRANK", 329, -1), ("MODE", 330, -1),
    ("TRIMMEAN", 331, 2), ("TINV", 332, 2), ("CONCATENATE", 336, -1), ("POWER", 337, 2), ("RADIANS", 342, 1), ("DEGREES", 343, 1),
    ("SUBTOTAL", 344, -1), ("SUMIF", 345, -1), ("COUNTIF", 346, 2), ("COUNTBLANK", 347, 1), ("ISPMT", 350, 4), ("DATEDIF", 351, 3),
    ("ROMAN", 354, -1), ("HYPERLINK", 359, -1), ("AVERAGEA", 361, -1), ("MAXA", 362, -1), ("MINA", 363, -1), ("STDEVPA", 364, -1),
    ("VARPA", 365, -1), ("STDEVA", 366, -1), ("VARA", 367, -1),
    ("ASC", 214, 1), ("DBCS", 215, 1), ("BAHTTEXT", 368, 1),
];

fn err_code(e: ErrKind) -> u8 {
    match e {
        ErrKind::Null => 0x00,
        ErrKind::Div0 => 0x07,
        ErrKind::Value => 0x0F,
        ErrKind::Ref => 0x17,
        ErrKind::Name => 0x1D,
        ErrKind::Num => 0x24,
        ErrKind::NA => 0x2A,
        ErrKind::Spill | ErrKind::Calc | ErrKind::Circ => 0x0F,
    }
}

/// Sheet references of the book (EXTERNSHEET entries, one per referenced sheet).
#[derive(Default)]
struct Externs {
    /// First and last sheet.
    sheets: Vec<(u16, u16)>,
    /// The macros objects run; their names follow those of the workbook (so many: `named`).
    macros: Vec<String>,
    named: usize,
}

impl Externs {
    fn get(&mut self, sheet: u16) -> u16 {
        self.span(sheet, sheet)
    }
    fn span(&mut self, a: u16, b: u16) -> u16 {
        let k = (a.min(b), a.max(b));
        match self.sheets.iter().position(|&s| s == k) {
            Some(i) => i as u16,
            None => {
                self.sheets.push(k);
                (self.sheets.len() - 1) as u16
            }
        }
    }
    /// The tokens that name a macro of this workbook.
    fn action(&mut self, name: &str) -> Vec<u8> {
        if name.is_empty() || name.encode_utf16().count() > 255 {
            return Vec::new();
        }
        let i = self.macros.iter().position(|m| m.eq_ignore_ascii_case(name)).unwrap_or_else(|| {
            self.macros.push(name.to_string());
            self.macros.len() - 1
        });
        let mut d = vec![0x39];
        // (The workbook itself, no sheet of it.)
        w16(&mut d, self.span(0xFFFE, 0xFFFE));
        w32(&mut d, (self.named + i + 1) as u32);
        d
    }
}

struct Enc<'a> {
    names: &'a [String],
    /// The defined names, in NAME record order (a tName token holds the 1-based index).
    defined: &'a [String],
    ext: &'a mut Externs,
    /// References without a sheet get this sheet as 3-D references (defined names must use them).
    force3d: Option<u16>,
    out: Vec<u8>,
}

fn col_field(col: u32, c: &CRef) -> u16 {
    let mut v = col as u16;
    if !c.col_abs {
        v |= 0x4000;
    }
    if !c.row_abs {
        v |= 0x8000;
    }
    v
}

impl Enc<'_> {
    fn reference(&mut self, r: &RefExpr, reference_class: bool) -> Option<()> {
        if r.invalid {
            return None;
        }
        let ixti = match &r.sheet {
            Some(name) => {
                let at = |t: &str| self.names.iter().position(|n| n.eq_ignore_ascii_case(t)).map(|i| i as u16);
                match name.split_once(':') {
                    Some((a, b)) => {
                        let (a, b) = (at(a)?, at(b)?);
                        Some(self.ext.span(a, b))
                    }
                    None => {
                        let i = at(name)?;
                        Some(self.ext.get(i))
                    }
                }
            }
            None => self.force3d.map(|s| self.ext.get(s)),
        };
        let a = r.a;
        let area = r.b.is_some() || a.row.is_none() || a.col.is_none();
        let b = r.b.unwrap_or(a);
        let row = |c: &CRef, last: bool| -> Option<u32> {
            match c.row {
                Some(v) if v < XLS_ROWS => Some(v),
                Some(_) => None,
                None => Some(if last { XLS_ROWS - 1 } else { 0 }),
            }
        };
        let col = |c: &CRef, last: bool| -> Option<u32> {
            match c.col {
                Some(v) if v < XLS_COLS => Some(v),
                Some(_) => None,
                None => Some(if last { XLS_COLS - 1 } else { 0 }),
            }
        };
        let class = if reference_class { 0x20 } else { 0x40 };
        let o = &mut self.out;
        if !area {
            let (rr, cc) = (row(&a, false)?, col(&a, false)?);
            match ixti {
                Some(x) => {
                    w8(o, 0x1A | class);
                    w16(o, x);
                }
                None => w8(o, 0x04 | class),
            }
            w16(o, rr as u16);
            w16(o, col_field(cc, &a));
        } else {
            let (r1, r2, c1, c2) = (row(&a, false)?, row(&b, true)?, col(&a, false)?, col(&b, true)?);
            match ixti {
                Some(x) => {
                    w8(o, 0x1B | class);
                    w16(o, x);
                }
                None => w8(o, 0x05 | class),
            }
            w16(o, r1 as u16);
            w16(o, r2 as u16);
            w16(o, col_field(c1, &a));
            w16(o, col_field(c2, &b));
        }
        Some(())
    }

    fn area(&mut self, op: &BinOp, a: &Expr, b: &Expr) -> Option<()> {
        for x in [a, b] {
            match x {
                Expr::Bin(o @ (BinOp::Range | BinOp::Union | BinOp::Isect), a, b) => self.area(o, a, b)?,
                Expr::Ref(_) | Expr::Name(_) | Expr::Func(..) | Expr::Paren(_) | Expr::Table(_) => self.expr(x, true)?,
                _ => return None,
            }
        }
        w8(&mut self.out, match op {
            BinOp::Range => 0x11,
            BinOp::Union => 0x10,
            _ => 0x0F,
        });
        Some(())
    }

    fn expr(&mut self, e: &Expr, in_args: bool) -> Option<()> {
        match e {
            Expr::Num(n) => {
                if n.fract() == 0.0 && *n >= 0.0 && *n <= 65535.0 {
                    w8(&mut self.out, 0x1E);
                    w16(&mut self.out, *n as u16);
                } else {
                    w8(&mut self.out, 0x1F);
                    wf64(&mut self.out, *n);
                }
            }
            Expr::Str(s) => {
                if s.encode_utf16().count() > 255 {
                    return None;
                }
                w8(&mut self.out, 0x17);
                short_string(&mut self.out, s);
            }
            Expr::Bool(b) => {
                w8(&mut self.out, 0x1D);
                w8(&mut self.out, *b as u8);
            }
            Expr::Err(k) => {
                w8(&mut self.out, 0x1C);
                w8(&mut self.out, err_code(*k));
            }
            Expr::Ref(r) => self.reference(r, in_args)?,
            Expr::Table(t) => self.reference(t.bound.as_ref()?, in_args)?,
            Expr::Missing => w8(&mut self.out, 0x16),
            Expr::Paren(x) => {
                self.expr(x, in_args)?;
                w8(&mut self.out, 0x15);
            }
            Expr::Neg(x) => {
                self.expr(x, false)?;
                w8(&mut self.out, 0x13);
            }
            Expr::Plus(x) => {
                self.expr(x, false)?;
                w8(&mut self.out, 0x12);
            }
            Expr::Percent(x) => {
                self.expr(x, false)?;
                w8(&mut self.out, 0x14);
            }
            // The format knows the rule of the older programs: a range where one value is wanted is one cell of it.
            Expr::At(x) if !in_args && matches!(**x, Expr::Ref(_) | Expr::Name(_)) => self.expr(x, false)?,
            Expr::At(_) => return None,
            Expr::Bin(op @ (BinOp::Range | BinOp::Union | BinOp::Isect), a, b) => {
                // The parts of a made-up range go in a group of their own.
                let outer = std::mem::take(&mut self.out);
                let ok = self.area(op, a, b);
                let inner = std::mem::replace(&mut self.out, outer);
                ok?;
                w8(&mut self.out, if in_args { 0x29 } else { 0x49 });
                w16(&mut self.out, inner.len() as u16);
                self.out.extend(inner);
            }
            Expr::Bin(op, a, b) => {
                let code = match op {
                    BinOp::Add => 0x03,
                    BinOp::Sub => 0x04,
                    BinOp::Mul => 0x05,
                    BinOp::Div => 0x06,
                    BinOp::Pow => 0x07,
                    BinOp::Concat => 0x08,
                    BinOp::Lt => 0x09,
                    BinOp::Le => 0x0A,
                    BinOp::Eq => 0x0B,
                    BinOp::Ge => 0x0C,
                    BinOp::Gt => 0x0D,
                    BinOp::Ne => 0x0E,
                    BinOp::Range | BinOp::Union | BinOp::Isect => return None,
                };
                self.expr(a, false)?;
                self.expr(b, false)?;
                w8(&mut self.out, code);
            }
            Expr::Func(name, args) => {
                let &(_, idx, fixed) = FUNCS.iter().find(|f| f.0 == name.as_str())?;
                if args.len() > 30 {
                    return None;
                }
                for a in args {
                    self.expr(a, true)?;
                }
                if fixed >= 0 && args.len() == fixed as usize {
                    w8(&mut self.out, 0x41);
                    w16(&mut self.out, idx);
                } else {
                    w8(&mut self.out, 0x42);
                    w8(&mut self.out, args.len() as u8);
                    w16(&mut self.out, idx);
                }
            }
            // A name in the formula of a pivot table (see pivot/calc.rs): its place in the list after the formula.
            Expr::Name(n) if self.defined.is_empty() && n.to_lowercase().starts_with("pvx_") => {
                let i: u32 = n[4..].trim_end_matches('_').parse().ok()?;
                w8(&mut self.out, 0x18);
                w8(&mut self.out, 0x1D);
                w32(&mut self.out, i);
            }
            Expr::Name(n) => {
                let i = self.defined.iter().position(|d| d.eq_ignore_ascii_case(n))?;
                w8(&mut self.out, 0x23 | if in_args { 0x20 } else { 0x40 });
                w16(&mut self.out, i as u16 + 1);
                w16(&mut self.out, 0);
            }
            Expr::Spill(_) | Expr::Call(..) | Expr::Array(_) => return None,
        }
        Some(())
    }
}

/// The formula's tokens, or None when the format cannot hold it.
fn encode_formula(e: &Expr, names: &[String], defined: &[String], ext: &mut Externs) -> Option<Vec<u8>> {
    encode_with(e, names, defined, ext, None, false)
}

/// `force3d`: the sheet for references without one (defined names); `top_ref`: the result is a reference
/// (defined names, list sources) rather than a value.
fn encode_with(e: &Expr, names: &[String], defined: &[String], ext: &mut Externs, force3d: Option<u16>, top_ref: bool) -> Option<Vec<u8>> {
    let mark = ext.sheets.len();
    let mut enc = Enc { names, defined, ext, force3d, out: Vec::new() };
    let ok = enc.expr(e, top_ref).is_some() && enc.out.len() <= 1800;
    let out = enc.out;
    if !ok {
        // Sheets referenced only by a formula that was not written are not listed.
        ext.sheets.truncate(mark);
        return None;
    }
    Some(out)
}

// ───────────────────────── sheets

fn px_to_width(px: f64) -> u16 {
    (((px - 5.0).max(0.0) / 7.0) * 256.0).round().clamp(0.0, 65535.0) as u16
}

fn px_to_twips(px: f64) -> u16 {
    (px * 15.0).round().clamp(0.0, 8189.0) as u16
}

fn xf_of(style: u32, count: usize) -> u16 {
    if (style as usize) < count {
        XF_BASE + style as u16
    } else {
        XF_BASE
    }
}

fn bof(out: &mut Vec<u8>, kind: u16) {
    let mut d = Vec::new();
    w16(&mut d, 0x0600);
    w16(&mut d, kind);
    w16(&mut d, 0x0DBB);
    w16(&mut d, 0x07CC);
    w32(&mut d, 0);
    w32(&mut d, 0x0006);
    rec(out, 0x0809, &d);
}

fn u16_rec(out: &mut Vec<u8>, kind: u16, v: u16) {
    rec(out, kind, &v.to_le_bytes());
}

fn hash_of(p: &crate::model::Password) -> u16 {
    p.hash.as_deref().and_then(|h| u16::from_str_radix(h.trim(), 16).ok()).unwrap_or(0)
}

struct SheetCtx<'a> {
    /// The font runs of texts, by sheet and cell.
    rich: &'a HashMap<(usize, u32, u32), Runs>,
    doc: &'a crate::model::Doc,
    si: usize,
    /// First cells of the array formulas written so far.
    arrays: std::cell::RefCell<std::collections::HashSet<(u32, u32)>>,
    plan: &'a super::xls_draw::Plan,
    caches: &'a pivot::Caches,
    ko: bool,
    names: &'a [String],
    defined: &'a [String],
    xf_count: usize,
    active: bool,
    tab_color: Option<u16>,
}

fn write_sheet(sheet: &Sheet, cx: &SheetCtx, sst: &mut Sst, ext: &mut Externs, pal: &mut Palette) -> Vec<u8> {
    let mut out = Vec::new();
    bof(&mut out, 0x0010);
    // Calculation settings.
    u16_rec(&mut out, 0x000D, 1); // CALCMODE: automatic
    u16_rec(&mut out, 0x000C, 100); // CALCCOUNT
    u16_rec(&mut out, 0x000F, 1); // REFMODE: A1
    u16_rec(&mut out, 0x0011, 0); // ITERATION
    rec(&mut out, 0x0010, &0.001f64.to_le_bytes()); // DELTA
    u16_rec(&mut out, 0x005F, 1); // SAVERECALC
    u16_rec(&mut out, 0x002A, u16::from(sheet.page.headings)); // PRINTHEADERS
    u16_rec(&mut out, 0x002B, u16::from(sheet.page.gridlines)); // PRINTGRIDLINES
    u16_rec(&mut out, 0x0082, 1); // GRIDSET
    // Outline gutters.
    let row_lv = sheet.row_levels.values().copied().max().unwrap_or(0).min(7) as u16;
    let col_lv = sheet.col_levels.values().copied().max().unwrap_or(0).min(7) as u16;
    let mut g = Vec::new();
    w16(&mut g, if row_lv > 0 { 12 * (row_lv + 1) + 5 } else { 0 });
    w16(&mut g, if col_lv > 0 { 12 * (col_lv + 1) + 5 } else { 0 });
    w16(&mut g, if row_lv > 0 { row_lv + 1 } else { 0 });
    w16(&mut g, if col_lv > 0 { col_lv + 1 } else { 0 });
    rec(&mut out, 0x0080, &g);
    let mut d = Vec::new();
    w16(&mut d, 0);
    w16(&mut d, px_to_twips(sheet.default_row_height));
    rec(&mut out, 0x0225, &d); // DEFAULTROWHEIGHT
    let mut wsbool: u16 = 0x0401;
    if sheet.summary_below {
        wsbool |= 0x40;
    }
    if sheet.summary_right {
        wsbool |= 0x80;
    }
    u16_rec(&mut out, 0x0081, wsbool | crate::pagefiles::xls_fit_flag(sheet));
    // Page breaks, header, footer, centering, margins and SETUP (PRINTHEADERS / PRINTGRIDLINES went above).
    for (id, b) in crate::pagefiles::xls_records(sheet).into_iter().skip(2) {
        rec(&mut out, id, &b);
    }
    // Protection.
    if let Some(p) = &sheet.protection {
        u16_rec(&mut out, 0x0012, 1);
        u16_rec(&mut out, 0x00DD, (!p.scenarios) as u16); // SCENPROTECT
        u16_rec(&mut out, 0x0063, (!p.objects) as u16); // OBJPROTECT
        let h = hash_of(&p.password);
        if h != 0 {
            u16_rec(&mut out, 0x0013, h);
        }
    }
    u16_rec(&mut out, 0x0055, ((sheet.default_col_width - 5.0).max(0.0) / 7.0).round().max(1.0) as u16); // DEFCOLWIDTH
    // Columns.
    let mut cols: BTreeSet<u32> = sheet.col_widths.keys().copied().collect();
    cols.extend(sheet.hidden_cols.iter().copied());
    cols.extend(sheet.col_levels.keys().copied());
    cols.extend(sheet.collapsed_cols.iter().copied());
    cols.extend(sheet.col_styles.keys().copied());
    let cols_max = cols.iter().copied().filter(|&c| c < XLS_COLS).max();
    for c in cols.into_iter().filter(|&c| c < XLS_COLS) {
        let mut d = Vec::new();
        w16(&mut d, c as u16);
        w16(&mut d, c as u16);
        w16(&mut d, px_to_width(sheet.col_width(c)));
        w16(&mut d, sheet.col_styles.get(&c).map_or(XF_BASE, |s| xf_of(*s, cx.xf_count)));
        let mut f: u16 = 0;
        if sheet.hidden_cols.contains(&c) {
            f |= 1;
        }
        if sheet.col_widths.contains_key(&c) {
            f |= 2; // user set
        }
        f |= (sheet.col_levels.get(&c).copied().unwrap_or(0).min(7) as u16) << 8;
        if sheet.collapsed_cols.contains(&c) {
            f |= 0x1000;
        }
        w16(&mut d, f);
        w16(&mut d, 0);
        rec(&mut out, 0x007D, &d);
    }
    // The columns after the last listed one at the exact default width (DEFCOLWIDTH is in whole characters).
    let next = cols_max.map_or(0, |c| c + 1);
    if next < XLS_COLS {
        let mut d = Vec::new();
        w16(&mut d, next as u16);
        w16(&mut d, (XLS_COLS - 1) as u16);
        w16(&mut d, px_to_width(sheet.default_col_width));
        w16(&mut d, XF_BASE);
        w16(&mut d, 0);
        w16(&mut d, 0);
        rec(&mut out, 0x007D, &d);
    }
    feat::auto_filter(&mut out, sheet);
    // Dimensions.
    let cells: Vec<(&(u32, u32), &crate::model::Cell)> = sheet.cells.iter().filter(|((r, c), _)| *r < XLS_ROWS && *c < XLS_COLS).collect();
    let (mut r1, mut r2, mut c1, mut c2) = (u32::MAX, 0u32, u32::MAX, 0u32);
    for ((r, c), _) in &cells {
        r1 = r1.min(*r);
        r2 = r2.max(*r + 1);
        c1 = c1.min(*c);
        c2 = c2.max(*c + 1);
    }
    if cells.is_empty() {
        (r1, c1) = (0, 0);
    }
    let mut d = Vec::new();
    w32(&mut d, r1);
    w32(&mut d, r2);
    w16(&mut d, c1 as u16);
    w16(&mut d, c2 as u16);
    w16(&mut d, 0);
    rec(&mut out, 0x0200, &d);
    // Rows and cells in blocks of 32 rows.
    let mut by_row: BTreeMap<u32, Vec<(u32, &crate::model::Cell)>> = BTreeMap::new();
    for ((r, c), cell) in &cells {
        by_row.entry(*r).or_default().push((*c, cell));
    }
    let mut rows: BTreeSet<u32> = by_row.keys().copied().collect();
    rows.extend(sheet.row_heights.keys().copied());
    rows.extend(sheet.hidden_rows.iter().copied());
    rows.extend(sheet.filtered_rows.iter().copied());
    rows.extend(sheet.row_levels.keys().copied());
    rows.extend(sheet.collapsed_rows.iter().copied());
    rows.extend(sheet.row_styles.keys().copied());
    let rows: Vec<u32> = rows.into_iter().filter(|&r| r < XLS_ROWS).collect();
    let mut i = 0;
    while i < rows.len() {
        let block = rows[i] / 32;
        let mut j = i;
        while j < rows.len() && rows[j] / 32 == block {
            j += 1;
        }
        for &r in &rows[i..j] {
            let row_cells = by_row.get(&r);
            let (mic, mac) = row_cells.map_or((0, 0), |v| (v.first().map_or(0, |x| x.0), v.last().map_or(0, |x| x.0 + 1)));
            let mut d = Vec::new();
            w16(&mut d, r as u16);
            w16(&mut d, mic as u16);
            w16(&mut d, mac as u16);
            w16(&mut d, px_to_twips(sheet.row_height(r)));
            w16(&mut d, 0);
            w16(&mut d, 0);
            let mut f: u16 = 0x0100 | (sheet.row_levels.get(&r).copied().unwrap_or(0).min(7) as u16);
            if sheet.collapsed_rows.contains(&r) {
                f |= 0x10;
            }
            if sheet.hidden_rows.contains(&r) || sheet.filtered_rows.contains(&r) {
                f |= 0x20;
            }
            if sheet.row_heights.contains_key(&r) {
                f |= 0x40;
            }
            let look = sheet.row_styles.get(&r);
            if look.is_some() {
                f |= 0x80;
            }
            w16(&mut d, f);
            w16(&mut d, look.map_or(XF_BASE, |s| xf_of(*s, cx.xf_count)));
            rec(&mut out, 0x0208, &d);
        }
        for &r in &rows[i..j] {
            for &(c, cell) in by_row.get(&r).map(|v| v.as_slice()).unwrap_or(&[]) {
                write_cell(&mut out, r, c, cell, cx, sst, ext);
            }
        }
        i = j;
    }
    // Pictures, notes and charts, then the notes' NOTE records.
    let objects = super::xls_draw::sheet_objects(cx.doc, cx.si, cx.plan);
    out.extend_from_slice(&objects.drawing);
    out.extend_from_slice(&objects.notes);
    cx.caches.views(&mut out, cx.doc, cx.si, cx.ko);
    // Window.
    let mut grbit: u16 = 0x0020 | 0x0080;
    for (bit, on) in [(0x0004, sheet.misc.view.headings), (0x0010, sheet.misc.view.zeros), (0x0040, sheet.misc.view.rtl)] {
        grbit |= if on { bit } else { 0 };
    }
    if sheet.gridlines {
        grbit |= 0x0002;
    }
    let (fr, fc) = sheet.freeze;
    let frozen = (fr > 0 || fc > 0) && fr < XLS_ROWS && fc < XLS_COLS;
    if frozen {
        grbit |= 0x0008 | 0x0100;
    }
    if cx.active {
        grbit |= 0x0200 | 0x0400;
    }
    let mut d = Vec::new();
    w16(&mut d, grbit);
    w16(&mut d, 0);
    w16(&mut d, 0);
    w32(&mut d, 64);
    w16(&mut d, 0);
    w16(&mut d, 0);
    w32(&mut d, 0);
    rec(&mut out, 0x023E, &d);
    if (sheet.zoom - 1.0).abs() > 1e-6 {
        let mut d = Vec::new();
        w16(&mut d, (sheet.zoom * 100.0).round().clamp(10.0, 400.0) as u16);
        w16(&mut d, 100);
        rec(&mut out, 0x00A0, &d);
    }
    if frozen {
        let mut d = Vec::new();
        w16(&mut d, fc as u16);
        w16(&mut d, fr as u16);
        w16(&mut d, fr as u16);
        w16(&mut d, fc as u16);
        w16(&mut d, if fr > 0 && fc > 0 { 0 } else if fr > 0 { 2 } else { 1 });
        rec(&mut out, 0x0041, &d);
    }
    // Merges.
    let merges: Vec<Rect> = sheet.merges.iter().filter(|m| m.r1 < XLS_ROWS && m.c1 < XLS_COLS).map(|m| Rect::new(m.r1, m.c1, m.r2.min(XLS_ROWS - 1), m.c2.min(XLS_COLS - 1))).filter(|m| m.area() > 1).collect();
    for chunk in merges.chunks(1026) {
        let mut d = Vec::new();
        w16(&mut d, chunk.len() as u16);
        for m in chunk {
            w16(&mut d, m.r1 as u16);
            w16(&mut d, m.r2 as u16);
            w16(&mut d, m.c1 as u16);
            w16(&mut d, m.c2 as u16);
        }
        rec(&mut out, 0x00E5, &d);
    }
    let fx = feat::Fx { names: cx.names, defined: cx.defined };
    cf12::conditional(&mut out, sheet, &fx, ext, pal);
    feat::links(&mut out, sheet);
    feat::validation(&mut out, sheet, &fx, ext);
    code_name(&mut out, sheet.misc.code_name.as_deref());
    feat::tab_color(&mut out, cx.tab_color);
    feat::allowed_actions(&mut out, sheet);
    rec(&mut out, 0x000A, &[]);
    out
}

#[allow(clippy::too_many_arguments)]
fn write_value(out: &mut Vec<u8>, r: u32, c: u32, xf: u16, v: &Value, runs: &[(u16, u16)], sst: &mut Sst, styled: bool) {
    let mut d = Vec::new();
    w16(&mut d, r as u16);
    w16(&mut d, c as u16);
    w16(&mut d, xf);
    match v {
        Value::Num(n) if n.is_finite() => {
            wf64(&mut d, *n);
            rec(out, 0x0203, &d);
        }
        Value::Num(_) => {
            w8(&mut d, 0x24);
            w8(&mut d, 1);
            rec(out, 0x0205, &d);
        }
        Value::Str(s) => {
            let s: String = s.chars().take(32767).collect();
            w32(&mut d, sst.add(&s, runs));
            rec(out, 0x00FD, &d);
        }
        Value::Bool(b) => {
            w8(&mut d, *b as u8);
            w8(&mut d, 0);
            rec(out, 0x0205, &d);
        }
        Value::Err(e) => {
            w8(&mut d, err_code(*e));
            w8(&mut d, 1);
            rec(out, 0x0205, &d);
        }
        Value::Empty => {
            if styled {
                rec(out, 0x0201, &d);
            }
        }
    }
}

fn write_cell(out: &mut Vec<u8>, r: u32, c: u32, cell: &crate::model::Cell, cx: &SheetCtx, sst: &mut Sst, ext: &mut Externs) {
    let xf = xf_of(cell.style, cx.xf_count);
    let tokens = match (&cell.formula, cell.spill_from) {
        (Some(f), None) => encode_formula(f, cx.names, cx.defined, ext),
        _ => None,
    };
    // Array formulas: the cell points at itself, a record after it has the formula.
    let array = tokens.is_some().then(|| array_size(cell, cx)).flatten();
    let of = match (&tokens, cell.spill_from) {
        (None, Some(a)) if cell.formula.is_none() && cx.arrays.borrow().contains(&a) => Some(a),
        _ => None,
    };
    if array.is_some() {
        cx.arrays.borrow_mut().insert((r, c));
    }
    let body = tokens;
    let tokens = match (array.map(|_| (r, c)).or(of), &body) {
        (Some((r, c)), _) => {
            let mut t = vec![0x01];
            w16(&mut t, r as u16);
            w16(&mut t, c as u16);
            Some(t)
        }
        (None, b) => b.clone(),
    };
    let Some(tokens) = tokens else {
        write_value(out, r, c, xf, &cell.value, cx.rich.get(&(cx.si, r, c)).map_or(&[], Vec::as_slice), sst, cell.style != 0);
        return;
    };
    let mut d = Vec::new();
    w16(&mut d, r as u16);
    w16(&mut d, c as u16);
    w16(&mut d, xf);
    let mut text: Option<String> = None;
    match &cell.value {
        Value::Num(n) if n.is_finite() => wf64(&mut d, *n),
        Value::Num(_) => d.extend_from_slice(&[2, 0, 0x24, 0, 0, 0, 0xFF, 0xFF]),
        Value::Str(s) if !s.is_empty() => {
            d.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0xFF, 0xFF]);
            text = Some(crate::value::display_text(s).chars().take(32767).collect());
        }
        Value::Str(_) | Value::Empty => d.extend_from_slice(&[3, 0, 0, 0, 0, 0, 0xFF, 0xFF]),
        Value::Bool(b) => d.extend_from_slice(&[1, 0, *b as u8, 0, 0, 0, 0xFF, 0xFF]),
        Value::Err(e) => d.extend_from_slice(&[2, 0, err_code(*e), 0, 0, 0, 0xFF, 0xFF]),
    }
    w16(&mut d, 0x0002); // calculate on load
    w32(&mut d, 0);
    w16(&mut d, tokens.len() as u16);
    d.extend_from_slice(&tokens);
    rec(out, 0x0006, &d);
    if let (Some((h, w)), Some(b)) = (array, body) {
        let mut d = Vec::new();
        w16(&mut d, r as u16);
        w16(&mut d, (r + h - 1) as u16);
        w8(&mut d, c as u8);
        w8(&mut d, (c + w - 1) as u8);
        w16(&mut d, 0x0002);
        w32(&mut d, 0);
        w16(&mut d, b.len() as u16);
        d.extend_from_slice(&b);
        rec(out, 0x0221, &d);
    }
    if let Some(s) = text {
        let mut d = Vec::new();
        long_string(&mut d, &s);
        rec(out, 0x0207, &d);
    }
}

/// The cells an array formula fills (None: no array formula).
fn array_size(cell: &crate::model::Cell, cx: &SheetCtx) -> Option<(u32, u32)> {
    match cell.spill_size {
        Some((h, w)) if h * w > 1 && !matches!(cell.value, Value::Err(ErrKind::Spill)) => Some((h, w)),
        _ => crate::formula::legacy::needs_array(cell.formula.as_deref()?, &|n| crate::links::many_cells(cx.doc, cx.si, n)).then_some((1, 1)),
    }
}

/// CODENAME: the module of a macro project that stands behind a sheet or the workbook.
fn code_name(out: &mut Vec<u8>, name: Option<&str>) {
    if let Some(name) = name.filter(|n| !n.is_empty()) {
        let mut d = Vec::new();
        long_string(&mut d, &name.chars().take(31).collect::<String>());
        rec(out, 0x01BA, &d);
    }
}

// ───────────────────────── the book

/// Writes the workbook as a BIFF8 .xls file.
pub fn write(wb: &Workbook) -> Result<Vec<u8>, String> {
    write_with(wb, &[])
}

/// Writes the workbook; `charts` holds pictures of charts made by the page, used for the kinds the format lacks.
pub fn write_with(wb: &Workbook, charts: &[super::xls_draw::ChartPicture]) -> Result<Vec<u8>, String> {
    write_drawn(wb, charts, &[], &[])
}

/// The same with the pictures the page drew of the linked ranges (`cameras`), by sheet and id.
///
/// The compound file holds the workbook stream, the pivot caches, the document properties and, when the workbook
/// has parts the format cannot say, a stream of our own with those parts (see `xls_extras`).
/// `pictures`: PNG versions of the pictures the format has no form for; the originals go into our own stream.
pub fn write_drawn(wb: &Workbook, charts: &[super::xls_draw::ChartPicture], cameras: &[super::xls_draw::ChartPicture], pictures: &[super::xls_draw::ChartPicture]) -> Result<Vec<u8>, String> {
    let threads = super::ods_extras::with_thread_notes(wb);
    let threads = crate::shapes::float_cell_pictures(threads.as_deref().unwrap_or(&wb.doc.sheets)).or(threads);
    let book = if threads.is_some() || !pictures.is_empty() || wb.doc.sheets.iter().any(|s| !s.tables.is_empty()) {
        // Tables become plain ranges with their look and an auto-filter, threaded comments also notes.
        let mut flat = Workbook::from_doc(wb.doc.clone(), wb.styles.clone(), &wb.lang);
        if let Some(sheets) = threads {
            flat.doc.sheets = sheets;
        }
        for (si, id, src) in pictures {
            let at = flat.doc.sheets.get(*si).and_then(|s| s.images.iter().position(|i| i.id == *id && !super::xls_draw::can_hold(&i.src)));
            if let Some(k) = at {
                flat.doc.sheet_mut(*si).images[k].src = src.clone();
            }
        }
        crate::tables::flatten_for_export(&mut flat);
        biff(&flat, charts, cameras)?
    } else {
        biff(wb, charts, cameras)?
    };
    let mut streams = vec![Stream::root("Workbook", &book.stream)];
    let caches = book.caches.streams();
    streams.extend(caches.iter().map(|(name, data)| Stream { storage: Some(pivot::STORAGE), name: name.clone(), data }));
    let props = super::xls_props::write(&wb.doc.props);
    streams.extend(props.iter().map(|(name, data)| Stream::root(name, data)));
    let history = super::xls_revisions::write(&wb.doc, wb.tz_minutes);
    if let Some((log, users)) = &history {
        streams.push(Stream::root(super::xls_revisions::LOG, log));
        streams.push(Stream::root(super::xls_revisions::USERS, users));
    }
    let own = super::xls_extras::make(wb, &super::xls_draw::with_files(xls_cfb::write(&streams), &book.files)?)?;
    if let Some(own) = &own {
        streams.push(Stream::root(super::xls_extras::STREAM, own));
    }
    super::xls_draw::with_files(xls_cfb::write(&streams), &book.files)
}

/// The workbook stream and the sources of its pivot tables.
struct Book {
    stream: Vec<u8>,
    caches: pivot::Caches,
    /// The storages of the files put on sheets.
    files: Vec<Vec<u8>>,
}

/// How each chart of each sheet is written: as a chart, or as a picture where the format has no such chart.
fn chart_forms<'a>(wb: &Workbook, charts: &'a [super::xls_draw::ChartPicture], tables: &mut StyleTables, ext: &mut Externs, pal: &mut Palette) -> Vec<Vec<ChartForm<'a>>> {
    let mut fonts = None;
    let mut out = Vec::new();
    for (si, sheet) in wb.doc.sheets.iter().enumerate() {
        let mut forms = Vec::new();
        for c in &sheet.charts {
            let picture = charts.iter().find(|(s, id, _)| *s == si && *id == c.id).map(|x| x.2.as_str());
            if let (false, Some(p)) = (chart::has_form(&c.kind), picture) {
                forms.push(ChartForm::Picture(p));
                continue;
            }
            let fonts = *fonts.get_or_insert_with(|| chart::Fonts::add(tables));
            let mut cx = chart::ChartCx { book: &wb.doc.sheets, sheet, si, styles: &wb.styles, fonts, formats: &mut tables.formats, ext, pal };
            forms.push(match (chart::substream(c, &mut cx), picture) {
                (Some(s), _) => ChartForm::Records(s),
                (None, Some(p)) => ChartForm::Picture(p),
                (None, None) => ChartForm::Nothing,
            });
        }
        out.push(forms);
    }
    out
}

/// The objects over the cells of every sheet, in the order they are drawn: pictures and shapes, charts, linked
/// pictures, form controls, notes.
fn drawings(wb: &Workbook, forms: Vec<Vec<ChartForm>>, cameras: &[super::xls_draw::ChartPicture], fx: &feat::Fx, tables: &mut StyleTables, ext: &mut Externs, pal: &mut Palette) -> Plan {
    let mut cx = shapes::Cx { wb, fx, tables, ext, pal, plan: Plan::default(), last: 0 };
    for (si, (sheet, forms)) in wb.doc.sheets.iter().zip(forms).enumerate() {
        cx.last = 0;
        let mut list = cx.shapes(si);
        for (c, form) in sheet.charts.iter().zip(forms) {
            let anchor = c.extra.get("anchor").and_then(|a| a.as_str()).filter(|a| *a != "twoCell").unwrap_or("");
            let place = Place::Cells(Area { x: c.x, y: c.y, w: c.w, h: c.h }, hold_of(anchor));
            let mut o = match form {
                ChartForm::Records(r) => Object::chart(r, cx.id(), place),
                ChartForm::Picture(src) => match cx.plan.picture(src) {
                    Some(pib) => Object::picture(pib, cx.id(), place),
                    None => continue,
                },
                ChartForm::Nothing => continue,
            };
            o.props.text(0x0381, c.extra.get("alt").and_then(|a| a.as_str()).unwrap_or(""));
            o.action = cx.ext.action(c.extra.get("macro").and_then(|a| a.as_str()).unwrap_or(""));
            list.push(o);
        }
        for cam in &sheet.misc.cameras {
            let src = cameras.iter().find(|p| p.0 == si && p.1 == cam.id);
            list.extend(src.and_then(|p| cx.camera(cam, &p.2)));
        }
        list.extend(cx.controls(si));
        let next = cx.id();
        cx.plan.sheet(sheet, list, next);
    }
    cx.plan
}

/// A chart substream as a sheet of its own: with the sheet's page, protection, window and tab colour.
fn chart_sheet(records: Vec<u8>, sheet: &Sheet, active: bool, tab: Option<u16>) -> Vec<u8> {
    const PAGE: [u16; 9] = [0x0014, 0x0015, 0x0083, 0x0084, 0x0026, 0x0027, 0x0028, 0x0029, 0x00A1];
    let mut out = Vec::new();
    let mut at = 0;
    while at + 4 <= records.len() {
        let id = u16::from_le_bytes([records[at], records[at + 1]]);
        let next = at + 4 + u16::from_le_bytes([records[at + 2], records[at + 3]]) as usize;
        match id {
            _ if PAGE.contains(&id) => {}
            0x000A => {
                if let Some(p) = &sheet.protection {
                    u16_rec(&mut out, 0x0012, 1);
                    u16_rec(&mut out, 0x0063, (!p.objects) as u16);
                    let h = hash_of(&p.password);
                    if h != 0 {
                        u16_rec(&mut out, 0x0013, h);
                    }
                }
                let mut d = Vec::new();
                w16(&mut d, 0x00A0 | if active { 0x0600 } else { 0 });
                d.extend([0; 8]);
                rec(&mut out, 0x023E, &d); // WINDOW2
                out.extend_from_slice(&records[at..next.min(records.len())]);
            }
            _ => out.extend_from_slice(&records[at..next.min(records.len())]),
        }
        if id == 0x0809 {
            if let Some(c) = tab {
                feat::tab_color(&mut out, Some(c));
            }
            for (id, b) in crate::pagefiles::xls_chart_records(sheet) {
                rec(&mut out, id, &b);
            }
        }
        at = next;
    }
    out
}

fn biff(wb: &Workbook, charts: &[super::xls_draw::ChartPicture], cameras: &[super::xls_draw::ChartPicture]) -> Result<Book, String> {
    let doc = &wb.doc;
    if doc.sheets.is_empty() {
        return Err("no sheets".into());
    }
    let mut pal = Palette::new();
    let mut tables = style_tables(&wb.styles, &mut pal);
    let names: Vec<String> = doc.sheets.iter().map(|s| s.name.chars().take(31).collect()).collect();
    // Parts of texts with a look of their own: their fonts belong in the list too.
    let mut rich: HashMap<(usize, u32, u32), Runs> = HashMap::new();
    for (si, s) in doc.sheets.iter().enumerate() {
        for (&(r, c), cell) in s.cells.iter().filter(|(_, c)| c.rich.is_some()) {
            let Some(parts) = crate::looks::pieces(cell, &wb.styles) else { continue };
            let mut at = 0usize;
            let mut runs = Runs::new();
            for (t, look) in &parts {
                runs.push((at.min(32767) as u16, tables.font(look, &mut pal)));
                at += t.encode_utf16().count();
            }
            rich.insert((si, r, c), runs);
        }
    }
    let mut sst = Sst::default();
    let mut ext = Externs { named: feat::named(doc).count(), ..Default::default() };
    // A name of one sheet counts only with its sheet before it (other formulas cannot be told which is meant).
    let defined: Vec<String> = doc
        .names
        .iter()
        .map(|n| match &n.scope {
            Some(s) => format!("{}{}", crate::formula::print_sheet_prefix(s), n.name),
            None => n.name.clone(),
        })
        .collect();
    let tab_colors: Vec<Option<u16>> = doc.sheets.iter().map(|s| s.color.as_deref().and_then(|c| pal.index(c))).collect();
    let forms = chart_forms(wb, charts, &mut tables, &mut ext, &mut pal);
    // A sheet that is one chart is that chart's own stream, not a sheet with an object.
    let mut forms = forms;
    let mut whole: Vec<Option<Vec<u8>>> = vec![None; doc.sheets.len()];
    for (i, s) in doc.sheets.iter().enumerate() {
        if let (true, [ChartForm::Records(r)]) = (s.misc.view.chart, forms[i].as_mut_slice()) {
            whole[i] = Some(chart_sheet(std::mem::take(r), s, i == doc.active, tab_colors[i]));
            forms[i] = vec![ChartForm::Nothing];
        }
    }
    let is_chart: Vec<bool> = whole.iter().map(Option::is_some).collect();
    let plan = drawings(wb, forms, cameras, &feat::Fx { names: &names, defined: &defined }, &mut tables, &mut ext, &mut pal);
    let caches = pivot::caches(doc, &wb.styles, &mut tables.formats);
    let ko = wb.lang == "ko";
    let sheet_streams: Vec<Vec<u8>> = doc
        .sheets
        .iter()
        .enumerate()
        .map(|(i, s)| {
            if let Some(chart) = whole[i].take() {
                return chart;
            }
            let cx = SheetCtx { rich: &rich, doc, si: i, arrays: Default::default(), plan: &plan, caches: &caches, ko, names: &names, defined: &defined, xf_count: tables.xfs.len(), active: i == doc.active, tab_color: tab_colors[i] };
            write_sheet(s, &cx, &mut sst, &mut ext, &mut pal)
        })
        .collect();

    let mut g = Vec::new();
    bof(&mut g, 0x0005);
    u16_rec(&mut g, 0x00E1, 0x04B0); // INTERFACEHDR
    u16_rec(&mut g, 0x00C1, 0); // MMS
    rec(&mut g, 0x00E2, &[]); // INTERFACEEND
    let mut wa = Vec::new();
    long_string(&mut wa, "");
    wa.resize(112, 0x20);
    rec(&mut g, 0x005C, &wa); // WRITEACCESS
    u16_rec(&mut g, 0x0042, 1200); // CODEPAGE: UTF-16
    u16_rec(&mut g, 0x0161, 0); // DSF
    let tabs: Vec<u8> = (0..doc.sheets.len() as u16).flat_map(|i| (i + 1).to_le_bytes()).collect();
    rec(&mut g, 0x013D, &tabs); // RRTABID
    code_name(&mut g, crate::misc::book(doc).and_then(|b| b.code_name.as_deref()));
    // Workbook protection.
    let bp = doc.protection.as_ref();
    u16_rec(&mut g, 0x0019, bp.is_some_and(|p| p.windows) as u16); // WINDOWPROTECT
    u16_rec(&mut g, 0x0012, bp.is_some_and(|p| p.structure) as u16); // PROTECT
    u16_rec(&mut g, 0x0013, bp.map(|p| hash_of(&p.password)).unwrap_or(0)); // PASSWORD
    u16_rec(&mut g, 0x01AF, 0); // PROT4REV
    u16_rec(&mut g, 0x01BC, 0); // PROT4REVPASS
    let mut w = Vec::new();
    w16(&mut w, 0x0168);
    w16(&mut w, 0x001E);
    w16(&mut w, 0x4000);
    w16(&mut w, 0x2000);
    w16(&mut w, 0x0038);
    w16(&mut w, doc.active.min(doc.sheets.len() - 1) as u16);
    w16(&mut w, 0);
    w16(&mut w, 1);
    w16(&mut w, 0x0258);
    rec(&mut g, 0x003D, &w); // WINDOW1
    u16_rec(&mut g, 0x0040, 0); // BACKUP
    u16_rec(&mut g, 0x008D, 0); // HIDEOBJ
    u16_rec(&mut g, 0x0022, 0); // DATEMODE: 1900
    u16_rec(&mut g, 0x000E, 1); // PRECISION
    u16_rec(&mut g, 0x01B7, 0); // REFRESHALL
    u16_rec(&mut g, 0x00DA, 0); // BOOKBOOL
    // Fonts: the default four times (indices 0-3), then the rest from index 5.
    let font_rec = |g: &mut Vec<u8>, f: &Font| {
        let mut d = Vec::new();
        w16(&mut d, f.twips);
        w16(&mut d, (f.italic as u16) << 1 | (f.strike as u16) << 3);
        w16(&mut d, f.color);
        w16(&mut d, if f.bold { 700 } else { 400 });
        w16(&mut d, f.vert as u16);
        w8(&mut d, f.underline);
        w8(&mut d, 0);
        w8(&mut d, 1);
        w8(&mut d, 0);
        short_string(&mut d, &f.name);
        rec(g, 0x0031, &d);
    };
    for _ in 0..4 {
        font_rec(&mut g, &tables.fonts[0]);
    }
    for f in &tables.fonts[1..] {
        font_rec(&mut g, f);
    }
    for (id, code) in &tables.formats {
        let mut d = Vec::new();
        w16(&mut d, *id);
        long_string(&mut d, code);
        rec(&mut g, 0x041E, &d);
    }
    // Style XFs, then one cell XF per style.
    let base = Xf { font: 0, fmt: 0, locked: true, hidden: false, halign: 0, wrap: false, valign: 2, rot: 0, indent: 0, borders: [(0, 0); 4], diag: (0, 0, 0), fill: None, pattern: None };
    for _ in 0..15 {
        xf_record(&mut g, &base, true);
    }
    for x in &tables.xfs {
        xf_record(&mut g, x, false);
    }
    let mut d = Vec::new();
    w16(&mut d, 0x8000);
    w8(&mut d, 0);
    w8(&mut d, 0xFF);
    rec(&mut g, 0x0293, &d); // STYLE: Normal
    if pal.changed {
        let mut d = Vec::new();
        w16(&mut d, 56);
        for c in pal.colors {
            w8(&mut d, (c >> 16) as u8);
            w8(&mut d, (c >> 8) as u8);
            w8(&mut d, c as u8);
            w8(&mut d, 0);
        }
        rec(&mut g, 0x0092, &d);
    }
    caches.globals(&mut g, &names);
    u16_rec(&mut g, 0x0160, 1); // USESELFS
    let mut patches = Vec::new();
    for (i, s) in doc.sheets.iter().enumerate() {
        let mut d = Vec::new();
        w32(&mut d, 0);
        w8(&mut d, s.hidden as u8);
        w8(&mut d, if is_chart[i] { 2 } else { 0 });
        short_string(&mut d, &names[i]);
        patches.push(g.len() + 4);
        rec(&mut g, 0x0085, &d);
    }
    let mut d = Vec::new();
    w16(&mut d, 1);
    w16(&mut d, 82);
    rec(&mut g, 0x008C, &d); // COUNTRY
    // The names' formulas may add sheets to EXTERNSHEET, so they are made before it is written.
    let name_recs = feat::names(doc, &feat::Fx { names: &names, defined: &defined }, &mut ext);
    if !ext.sheets.is_empty() {
        let mut d = Vec::new();
        w16(&mut d, doc.sheets.len() as u16);
        w16(&mut d, 0x0401);
        rec(&mut g, 0x01AE, &d); // SUPBOOK: this workbook
        let mut d = Vec::new();
        w16(&mut d, ext.sheets.len() as u16);
        for &(a, b) in &ext.sheets {
            w16(&mut d, 0);
            w16(&mut d, a);
            w16(&mut d, b);
        }
        rec(&mut g, 0x0017, &d); // EXTERNSHEET
    }
    g.extend_from_slice(&name_recs);
    g.extend_from_slice(&super::xls_draw::globals(&plan));
    sst.write(&mut g);
    rec(&mut g, 0x000A, &[]);
    // Sheet offsets.
    let mut pos = g.len();
    for (i, s) in sheet_streams.iter().enumerate() {
        g[patches[i]..patches[i] + 4].copy_from_slice(&(pos as u32).to_le_bytes());
        pos += s.len();
    }
    for s in sheet_streams {
        g.extend_from_slice(&s);
    }
    Ok(Book { stream: g, caches, files: plan.files })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Borders, Style};

    fn book() -> Workbook {
        let mut wb = Workbook::new("en");
        wb.doc.sheets.push(std::sync::Arc::new(Sheet::new("Sheet2")));
        wb.doc.sheet_mut(0).name = "Sheet1".into();
        let inputs = [
            (0, 0, 0, "1"),
            (0, 1, 0, "2"),
            (0, 2, 0, "3.5"),
            (0, 0, 1, "hello"),
            (0, 1, 1, "안녕하세요"),
            (0, 2, 1, "TRUE"),
            (0, 3, 1, "#N/A"),
            (0, 3, 0, "=SUM(A1:A3)*2"),
            (0, 4, 0, "=IF(A1>1,\"y\",\"n\")"),
            (0, 5, 0, "=Sheet2!A1+1"),
            (0, 6, 0, "=ROUND(A3,0)&\"x\""),
            (0, 7, 0, "=-A1%"),
            (0, 8, 0, "=LAMBDA(x,x+1)(2)"),
            (1, 0, 0, "41"),
            (1, 1, 0, "=$A$1*2"),
        ];
        for (s, r, c, i) in inputs {
            wb.set_input(s, r, c, i).unwrap();
        }
        let bold = wb.styles.add(Style {
            bold: Some(true),
            fill: Some("#ffcc00".into()),
            color: Some("#123456".into()),
            num_fmt: Some("0.000".into()),
            h_align: Some("center".into()),
            border: Some(Borders { top: Some(BorderSide { style: "thick".into(), color: Some("#ff0000".into()) }), ..Default::default() }),
            ..Default::default()
        });
        {
            let s = wb.doc.sheet_mut(0);
            s.cell_mut(0, 0).style = bold;
            s.merges.push(Rect::new(10, 0, 11, 2));
            s.col_widths.insert(1, 120.0);
            s.row_heights.insert(2, 40.0);
            s.hidden_rows.insert(20);
            s.row_levels.insert(5, 1);
            s.freeze = (1, 1);
        }
        wb.recalc_all();
        wb
    }

    #[test]
    fn xls_round_trip_small_reader() {
        let wb = book();
        let bytes = write(&wb).unwrap();
        let back = crate::io::xls_lite::read(&bytes).unwrap();
        let names: Vec<&str> = back.doc.sheets.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["Sheet1", "Sheet2"]);
        let s = &back.doc.sheets[0];
        assert_eq!(s.value(0, 0), &Value::Num(1.0));
        assert_eq!(s.value(2, 0), &Value::Num(3.5));
        assert_eq!(s.value(0, 1), &Value::Str("hello".into()));
        assert_eq!(s.value(1, 1), &Value::Str("안녕하세요".into()));
        assert_eq!(s.value(2, 1), &Value::Bool(true));
        assert_eq!(s.value(3, 1), &Value::Err(ErrKind::NA));
        assert_eq!(s.value(3, 0), &Value::Num(13.0));
        assert_eq!(s.value(4, 0), &Value::Str("n".into()));
        assert_eq!(s.value(5, 0), &Value::Num(42.0));
        assert_eq!(s.value(6, 0), &Value::Str("4x".into()));
        assert_eq!(s.value(8, 0), &Value::Num(3.0));
        assert_eq!(s.merges, vec![Rect::new(10, 0, 11, 2)]);
        assert_eq!(s.col_widths.get(&1), Some(&120.0));
        assert_eq!(s.row_heights.get(&2), Some(&40.0));
        assert!(s.hidden_rows.contains(&20));
        assert_eq!(back.styles.num_fmt(s.get(0, 0).unwrap().style), "0.000");
        assert_eq!(back.doc.sheets[1].value(1, 0), &Value::Num(82.0));
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn xls_round_trip_full_reader() {
        let wb = book();
        let bytes = write(&wb).unwrap();
        let back = crate::io::xls::read(&bytes).unwrap();
        let s = &back.doc.sheets[0];
        assert_eq!(back.doc.sheets[1].name, "Sheet2");
        assert_eq!(s.value(1, 1), &Value::Str("안녕하세요".into()));
        assert_eq!(s.value(3, 0), &Value::Num(13.0));
        let f = |r, c| s.get(r, c).map(|x| x.input.replace('$', "")).unwrap_or_default();
        assert_eq!(f(3, 0), "=SUM(A1:A3)*2");
        assert_eq!(f(4, 0), "=IF(A1>1,\"y\",\"n\")");
        assert_eq!(f(5, 0), "=Sheet2!A1+1");
        assert_eq!(f(6, 0), "=ROUND(A3,0)&\"x\"");
        assert_eq!(f(7, 0), "=-A1%");
        // Not expressible in the format: the value only.
        assert!(s.get(8, 0).unwrap().formula.is_none());
        assert_eq!(s.value(8, 0), &Value::Num(3.0));
        assert_eq!(back.doc.sheets[1].get(1, 0).unwrap().input.replace('$', ""), "=A1*2");
        assert_eq!(s.merges, vec![Rect::new(10, 0, 11, 2)]);
    }

    #[test]
    fn long_strings_split_across_records() {
        let mut wb = Workbook::new("en");
        let long_ascii = "a".repeat(20_000);
        let long_wide = "가".repeat(9_000);
        wb.set_input(0, 0, 0, &long_ascii).unwrap();
        wb.set_input(0, 1, 0, &long_wide).unwrap();
        for i in 0..2000 {
            wb.set_input(0, 2 + i, 1, &format!("item {i} 항목")).unwrap();
        }
        let bytes = write(&wb).unwrap();
        let back = crate::io::xls_lite::read(&bytes).unwrap();
        let s = &back.doc.sheets[0];
        assert_eq!(s.value(0, 0), &Value::Str(long_ascii.clone()));
        assert_eq!(s.value(1, 0), &Value::Str(long_wide.clone()));
        assert_eq!(s.value(1999 + 2, 1), &Value::Str("item 1999 항목".into()));
        #[cfg(not(target_arch = "wasm32"))]
        {
            let full = crate::io::xls::read(&bytes).unwrap();
            assert_eq!(full.doc.sheets[0].value(1, 0), &Value::Str(long_wide));
            assert_eq!(full.doc.sheets[0].value(1000, 1), &Value::Str("item 998 항목".into()));
        }
    }

    #[test]
    fn protection_and_outline_records() {
        let mut wb = book();
        wb.doc.sheet_mut(0).protection = Some(crate::model::SheetProtection { password: crate::protect::password_of("pw"), ..Default::default() });
        wb.doc.protection = Some(crate::model::BookProtection { password: Default::default(), structure: true, windows: false });
        let bytes = write(&wb).unwrap();
        let back = crate::io::xls_lite::read(&bytes).unwrap();
        assert_eq!(back.doc.sheets.len(), 2);
        // Record scan: PASSWORD with the legacy hash is present.
        let h = u16::from_str_radix(&crate::protect::legacy_hash("pw"), 16).unwrap().to_le_bytes();
        let needle = [0x13, 0x00, 0x02, 0x00, h[0], h[1]];
        assert!(bytes.windows(6).any(|w| w == needle));
    }
}
