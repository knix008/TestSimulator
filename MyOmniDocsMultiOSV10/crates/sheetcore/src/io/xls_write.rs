//! BIFF8 (.xls) writer: a workbook stream inside a compound file.
//!
//! Written: sheets (names, hidden state), cell values, formulas as RPN tokens (with
//! their cached results; a formula that cannot be expressed in the format keeps only
//! its value), fonts, fills, borders, alignment, number formats, cell protection,
//! merges, column widths, row heights, hidden rows and columns, outline levels,
//! frozen panes, zoom, gridlines, and sheet / workbook protection; `feat` adds defined names,
//! the auto-filter, conditional formats, data validation, hyperlinks, tab colours and the
//! actions a protected sheet allows, and `xls_draw` pictures, notes and chart pictures.

use crate::addr::Rect;
use crate::formula::{BinOp, CRef, Expr, RefExpr};
use crate::model::{BorderSide, Sheet, Style, Styles};
use crate::value::{ErrKind, Value};
use crate::workbook::Workbook;
use std::collections::{BTreeMap, BTreeSet, HashMap};

mod feat;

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

// ───────────────────────── compound file

const FREESECT: u32 = 0xFFFF_FFFF;
const ENDOFCHAIN: u32 = 0xFFFF_FFFE;
const FATSECT: u32 = 0xFFFF_FFFD;
const DIFSECT: u32 = 0xFFFF_FFFC;
const SECTOR: usize = 512;
const MINI: usize = 64;
const CUTOFF: usize = 4096;

/// FAT and DIFAT sector counts for `content` sectors of data.
fn fat_sizes(content: usize) -> (usize, usize) {
    let mut fat: usize = 1;
    loop {
        let difat = if fat > 109 { (fat - 109).div_ceil(127) } else { 0 };
        if fat * 128 >= content + fat + difat {
            return (fat, difat);
        }
        fat += 1;
    }
}

fn dir_entry(out: &mut Vec<u8>, name: &str, kind: u8, child: u32, start: u32, size: u32) {
    let mut e = vec![0u8; 128];
    if !name.is_empty() {
        let units = utf16(name);
        for (i, u) in units.iter().enumerate() {
            e[i * 2..i * 2 + 2].copy_from_slice(&u.to_le_bytes());
        }
        e[0x40..0x42].copy_from_slice(&(((units.len() + 1) * 2) as u16).to_le_bytes());
        e[0x42] = kind;
        e[0x43] = 1; // black
    }
    e[0x44..0x48].copy_from_slice(&FREESECT.to_le_bytes());
    e[0x48..0x4C].copy_from_slice(&FREESECT.to_le_bytes());
    e[0x4C..0x50].copy_from_slice(&child.to_le_bytes());
    if !name.is_empty() {
        e[0x74..0x78].copy_from_slice(&start.to_le_bytes());
        e[0x78..0x7C].copy_from_slice(&size.to_le_bytes());
    }
    out.extend_from_slice(&e);
}

/// A compound file holding one stream, "Workbook".
pub(crate) fn compound_file(stream: &[u8]) -> Vec<u8> {
    let big = stream.len() >= CUTOFF;
    let mut fat: Vec<u32> = Vec::new();
    let mut body: Vec<u8> = Vec::new();
    let chain = |fat: &mut Vec<u32>, n: usize| -> u32 {
        let start = fat.len() as u32;
        for i in 0..n {
            fat.push(if i + 1 == n { ENDOFCHAIN } else { start + i as u32 + 1 });
        }
        if n == 0 {
            ENDOFCHAIN
        } else {
            start
        }
    };
    let pad = |v: &mut Vec<u8>, to: usize| {
        let n = v.len().div_ceil(to) * to;
        v.resize(n, 0);
    };
    // Data sectors.
    let (root_start, root_size, wb_start, minifat_start, minifat_count);
    if big {
        let n = stream.len().div_ceil(SECTOR);
        wb_start = chain(&mut fat, n);
        body.extend_from_slice(stream);
        pad(&mut body, SECTOR);
        root_start = ENDOFCHAIN;
        root_size = 0;
        minifat_start = ENDOFCHAIN;
        minifat_count = 0;
    } else {
        let minis = stream.len().div_ceil(MINI).max(1);
        let mut ministream = stream.to_vec();
        ministream.resize(minis * MINI, 0);
        let n = ministream.len().div_ceil(SECTOR);
        root_start = chain(&mut fat, n);
        root_size = ministream.len() as u32;
        body.extend_from_slice(&ministream);
        pad(&mut body, SECTOR);
        wb_start = 0;
        let mut minifat: Vec<u8> = Vec::new();
        for i in 0..minis {
            w32(&mut minifat, if i + 1 == minis { ENDOFCHAIN } else { i as u32 + 1 });
        }
        let pad_to = minifat.len().div_ceil(SECTOR) * SECTOR;
        while minifat.len() < pad_to {
            w32(&mut minifat, FREESECT);
        }
        minifat_count = minifat.len() / SECTOR;
        minifat_start = chain(&mut fat, minifat_count);
        body.extend_from_slice(&minifat);
    }
    // Directory: the root and the stream (one sector of four entries).
    let dir_start = chain(&mut fat, 1);
    dir_entry(&mut body, "Root Entry", 5, 1, root_start, root_size);
    dir_entry(&mut body, "Workbook", 2, FREESECT, wb_start, stream.len() as u32);
    dir_entry(&mut body, "", 0, FREESECT, 0, 0);
    dir_entry(&mut body, "", 0, FREESECT, 0, 0);
    // Allocation tables.
    let (nfat, ndifat) = fat_sizes(fat.len());
    let fat_first = fat.len() as u32;
    fat.extend(std::iter::repeat_n(FATSECT, nfat));
    let difat_first = fat.len() as u32;
    fat.extend(std::iter::repeat_n(DIFSECT, ndifat));
    fat.resize(nfat * 128, FREESECT);
    for x in &fat {
        w32(&mut body, *x);
    }
    let fat_secs: Vec<u32> = (0..nfat as u32).map(|i| fat_first + i).collect();
    for d in 0..ndifat {
        let part: Vec<u32> = fat_secs.iter().skip(109 + d * 127).take(127).copied().collect();
        for i in 0..127 {
            w32(&mut body, part.get(i).copied().unwrap_or(FREESECT));
        }
        w32(&mut body, if d + 1 == ndifat { ENDOFCHAIN } else { difat_first + d as u32 + 1 });
    }
    // Header.
    let mut h = Vec::with_capacity(SECTOR);
    h.extend_from_slice(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
    h.extend_from_slice(&[0; 16]);
    w16(&mut h, 0x003E);
    w16(&mut h, 0x0003);
    w16(&mut h, 0xFFFE);
    w16(&mut h, 9);
    w16(&mut h, 6);
    h.extend_from_slice(&[0; 6]);
    w32(&mut h, 0);
    w32(&mut h, nfat as u32);
    w32(&mut h, dir_start);
    w32(&mut h, 0);
    w32(&mut h, CUTOFF as u32);
    w32(&mut h, minifat_start);
    w32(&mut h, minifat_count as u32);
    w32(&mut h, if ndifat > 0 { difat_first } else { ENDOFCHAIN });
    w32(&mut h, ndifat as u32);
    for i in 0..109 {
        w32(&mut h, fat_secs.get(i).copied().unwrap_or(FREESECT));
    }
    h.extend_from_slice(&body);
    h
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
    underline: bool,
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

fn style_tables(styles: &Styles, pal: &mut Palette) -> StyleTables {
    let default_font = Font {
        name: DEFAULT_FONT.into(),
        twips: (DEFAULT_SIZE * 20.0) as u16,
        bold: false,
        italic: false,
        underline: false,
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
        let font = Font {
            name: st.font.clone().unwrap_or_else(|| DEFAULT_FONT.into()),
            twips: (st.size.unwrap_or(DEFAULT_SIZE).clamp(1.0, 409.0) * 20.0).round() as u16,
            bold: st.bold == Some(true),
            italic: st.italic == Some(true),
            underline: st.underline == Some(true),
            strike: st.strike == Some(true),
            color: st.color.as_deref().and_then(|c| pal.index(c)).unwrap_or(0x7FFF),
        };
        let fi = match t.fonts.iter().position(|f| *f == font) {
            Some(i) => i,
            None => {
                t.fonts.push(font);
                t.fonts.len() - 1
            }
        };
        // Font index 4 does not exist in the format: records from the fifth on count from 5.
        let font = if fi == 0 { 0 } else { fi as u16 + 4 };
        let code = st.num_fmt.clone().unwrap_or_else(|| "General".into());
        let fmt = match builtin_id(&code) {
            Some(id) => id,
            None => match t.formats.iter().find(|(_, c)| *c == code) {
                Some((id, _)) => *id,
                None => {
                    let id = 164 + t.formats.len() as u16;
                    t.formats.push((id, code));
                    id
                }
            },
        };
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
            indent: st.indent.unwrap_or(0.0).clamp(0.0, 15.0) as u8,
            borders,
            diag,
            fill,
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
    w8(&mut d, x.indent & 0x0F);
    w8(&mut d, if style { 0 } else { 0xFC });
    let [l, r, t, b] = x.borders;
    let mut b1: u32 = (l.0 as u32) | (r.0 as u32) << 4 | (t.0 as u32) << 8 | (b.0 as u32) << 12;
    b1 |= ((l.1 & 0x7F) as u32) << 16 | ((r.1 & 0x7F) as u32) << 23 | ((x.diag.2 & 3) as u32) << 30;
    w32(&mut d, b1);
    let fls: u32 = if x.fill.is_some() { 1 } else { 0 };
    let b2: u32 = ((t.1 & 0x7F) as u32) | ((b.1 & 0x7F) as u32) << 7 | ((x.diag.1 & 0x7F) as u32) << 14 | ((x.diag.0 & 0x0F) as u32) << 21 | fls << 26;
    w32(&mut d, b2);
    let fore = x.fill.unwrap_or(64);
    w16(&mut d, (fore & 0x7F) | (65 << 7));
    rec(out, 0x00E0, &d);
}

// ───────────────────────── strings

/// The shared string table, written with the rule that a string's header never splits
/// and character data that runs on starts its CONTINUE with a fresh flags byte.
#[derive(Default)]
struct Sst {
    list: Vec<String>,
    index: HashMap<String, u32>,
    total: u32,
}

impl Sst {
    fn add(&mut self, s: &str) -> u32 {
        self.total += 1;
        if let Some(&i) = self.index.get(s) {
            return i;
        }
        let i = self.list.len() as u32;
        self.list.push(s.to_string());
        self.index.insert(s.to_string(), i);
        i
    }

    /// Writes SST + CONTINUE and EXTSST at the end of `out` (whose length is the stream position).
    fn write(&self, out: &mut Vec<u8>) {
        let mut segs: Vec<Vec<u8>> = vec![Vec::new()];
        w32(&mut segs[0], self.total);
        w32(&mut segs[0], self.list.len() as u32);
        let dsst = (self.list.len().div_ceil(128)).max(8);
        let mut marks: Vec<(usize, usize)> = Vec::new();
        for (i, s) in self.list.iter().enumerate() {
            let units = utf16(s);
            let wide = units.iter().any(|&u| u > 0xFF);
            let cs = if wide { 2 } else { 1 };
            if MAX_REC - segs.last().map_or(0, |s| s.len()) < 3 + cs {
                segs.push(Vec::new());
            }
            if i % dsst == 0 {
                marks.push((segs.len() - 1, segs.last().map_or(0, |s| s.len())));
            }
            let seg = segs.last_mut().expect("segment");
            w16(seg, units.len() as u16);
            w8(seg, wide as u8);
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
    sheets: Vec<u16>,
}

impl Externs {
    fn get(&mut self, sheet: u16) -> u16 {
        match self.sheets.iter().position(|&s| s == sheet) {
            Some(i) => i as u16,
            None => {
                self.sheets.push(sheet);
                (self.sheets.len() - 1) as u16
            }
        }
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
                let si = self.names.iter().position(|n| n.eq_ignore_ascii_case(name))?;
                Some(self.ext.get(si as u16))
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
                    BinOp::Range => return None,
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
    doc: &'a crate::model::Doc,
    si: usize,
    charts: &'a [super::xls_draw::ChartPicture],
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
    let cols_max = cols.iter().copied().filter(|&c| c < XLS_COLS).max();
    for c in cols.into_iter().filter(|&c| c < XLS_COLS) {
        let mut d = Vec::new();
        w16(&mut d, c as u16);
        w16(&mut d, c as u16);
        w16(&mut d, px_to_width(sheet.col_width(c)));
        w16(&mut d, XF_BASE);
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
            w16(&mut d, f);
            w16(&mut d, XF_BASE);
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
    let objects = super::xls_draw::sheet_objects(cx.doc, cx.si, cx.charts);
    out.extend_from_slice(&objects.drawing);
    out.extend_from_slice(&objects.notes);
    // Window.
    let mut grbit: u16 = 0x0004 | 0x0010 | 0x0020 | 0x0080;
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
    feat::conditional(&mut out, sheet, &fx, ext, pal);
    feat::links(&mut out, sheet);
    feat::validation(&mut out, sheet, &fx, ext);
    feat::tab_color(&mut out, cx.tab_color);
    feat::allowed_actions(&mut out, sheet);
    rec(&mut out, 0x000A, &[]);
    out
}

fn write_value(out: &mut Vec<u8>, r: u32, c: u32, xf: u16, v: &Value, sst: &mut Sst, styled: bool) {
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
            w32(&mut d, sst.add(&s));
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
    let Some(tokens) = tokens else {
        write_value(out, r, c, xf, &cell.value, sst, cell.style != 0);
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
    if let Some(s) = text {
        let mut d = Vec::new();
        long_string(&mut d, &s);
        rec(out, 0x0207, &d);
    }
}

// ───────────────────────── the book

/// Writes the workbook as a BIFF8 .xls file.
pub fn write(wb: &Workbook) -> Result<Vec<u8>, String> {
    write_with(wb, &[])
}

/// Writes the workbook; `charts` holds pictures of charts made by the page, written in the charts' place.
pub fn write_with(wb: &Workbook, charts: &[super::xls_draw::ChartPicture]) -> Result<Vec<u8>, String> {
    if wb.doc.sheets.iter().any(|s| !s.tables.is_empty()) {
        // Tables become plain ranges with their look and an auto-filter.
        let mut flat = Workbook::from_doc(wb.doc.clone(), wb.styles.clone(), &wb.lang);
        crate::tables::flatten_for_export(&mut flat);
        return write_with(&flat, charts);
    }
    let doc = &wb.doc;
    if doc.sheets.is_empty() {
        return Err("no sheets".into());
    }
    let mut pal = Palette::new();
    let tables = style_tables(&wb.styles, &mut pal);
    let names: Vec<String> = doc.sheets.iter().map(|s| s.name.chars().take(31).collect()).collect();
    let mut sst = Sst::default();
    let mut ext = Externs::default();
    let defined: Vec<String> = doc.names.iter().map(|n| n.name.clone()).collect();
    let tab_colors: Vec<Option<u16>> = doc.sheets.iter().map(|s| s.color.as_deref().and_then(|c| pal.index(c))).collect();
    let sheet_streams: Vec<Vec<u8>> = doc
        .sheets
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let cx = SheetCtx { doc, si: i, charts, names: &names, defined: &defined, xf_count: tables.xfs.len(), active: i == doc.active, tab_color: tab_colors[i] };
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
        w16(&mut d, 0);
        w8(&mut d, f.underline as u8);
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
    let base = Xf { font: 0, fmt: 0, locked: true, hidden: false, halign: 0, wrap: false, valign: 2, rot: 0, indent: 0, borders: [(0, 0); 4], diag: (0, 0, 0), fill: None };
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
    u16_rec(&mut g, 0x0160, 1); // USESELFS
    let mut patches = Vec::new();
    for (i, s) in doc.sheets.iter().enumerate() {
        let mut d = Vec::new();
        w32(&mut d, 0);
        w8(&mut d, s.hidden as u8);
        w8(&mut d, 0);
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
        for &s in &ext.sheets {
            w16(&mut d, 0);
            w16(&mut d, s);
            w16(&mut d, s);
        }
        rec(&mut g, 0x0017, &d); // EXTERNSHEET
    }
    g.extend_from_slice(&name_recs);
    g.extend_from_slice(&super::xls_draw::globals(doc, charts));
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
    Ok(compound_file(&g))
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
    fn fat_and_difat_sizes() {
        assert_eq!(fat_sizes(1), (1, 0));
        assert_eq!(fat_sizes(127), (1, 0));
        assert_eq!(fat_sizes(128), (2, 0));
        // 109 FAT sectors are the most the header lists.
        let (f, d) = fat_sizes(109 * 128 - 109);
        assert_eq!((f, d), (109, 0));
        let (f, d) = fat_sizes(109 * 128);
        assert!(f > 109 && d == 1);
        for n in [1usize, 500, 13_952, 20_000, 40_000] {
            let (f, d) = fat_sizes(n);
            assert!(f * 128 >= n + f + d);
            assert!(d == 0 || (f - 109).div_ceil(127) == d);
        }
    }

    /// A stream big enough to need DIFAT sectors reads back whole.
    #[test]
    fn big_stream_uses_difat() {
        let stream: Vec<u8> = (0..(130 * 128 * 512)).map(|i: usize| (i % 251) as u8).collect();
        let file = compound_file(&stream);
        let u32_at = |i: usize| u32::from_le_bytes(file[i..i + 4].try_into().unwrap());
        assert!(u32_at(0x48) >= 1, "DIFAT sectors");
        let sector = |n: u32| &file[(n as usize + 1) * 512..(n as usize + 2) * 512];
        let mut fat_secs: Vec<u32> = (0..109).map(|i| u32_at(0x4C + i * 4)).filter(|&s| s < 0xFFFF_FFFA).collect();
        let mut difat = u32_at(0x44);
        while difat < 0xFFFF_FFFA {
            let s = sector(difat);
            for i in 0..127 {
                let v = u32::from_le_bytes(s[i * 4..i * 4 + 4].try_into().unwrap());
                if v < 0xFFFF_FFFA {
                    fat_secs.push(v);
                }
            }
            difat = u32::from_le_bytes(s[508..512].try_into().unwrap());
        }
        assert_eq!(fat_secs.len(), u32_at(0x2C) as usize);
        let fat: Vec<u32> = fat_secs.iter().flat_map(|&s| sector(s).chunks_exact(4).map(|c| u32::from_le_bytes(c.try_into().unwrap())).collect::<Vec<_>>()).collect();
        // The directory's second entry is the stream.
        let dir = sector(u32_at(0x30));
        let start = u32::from_le_bytes(dir[128 + 0x74..128 + 0x78].try_into().unwrap());
        let size = u32::from_le_bytes(dir[128 + 0x78..128 + 0x7C].try_into().unwrap()) as usize;
        assert_eq!(size, stream.len());
        let mut out = Vec::new();
        let mut s = start;
        while s < 0xFFFF_FFFA {
            out.extend_from_slice(sector(s));
            s = fat[s as usize];
        }
        out.truncate(size);
        assert!(out == stream);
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
