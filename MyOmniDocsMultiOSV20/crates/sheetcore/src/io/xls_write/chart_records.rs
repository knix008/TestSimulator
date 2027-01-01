//! The records BIFF8 charts are made of: frames, text objects, axes, data formats and the cached series data.

use super::{chars, rec, short_string, w16, w32, w8, wf64, Externs, Palette, XLS_COLS, XLS_ROWS};
use crate::addr::Rect;
use crate::io::xlsx::Series;
use serde_json::Value as Json;

pub(super) fn text<'a>(o: Option<&'a Json>, k: &str) -> Option<&'a str> {
    o.and_then(|v| v.get(k)).and_then(|v| v.as_str()).filter(|t| !t.is_empty())
}
pub(super) fn num(o: Option<&Json>, k: &str) -> Option<f64> {
    o.and_then(|v| v.get(k)).and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|t| t.trim().parse().ok()))).filter(|n| n.is_finite())
}
pub(super) fn flag(o: Option<&Json>, k: &str) -> bool {
    o.and_then(|v| v.get(k)).and_then(|v| v.as_bool()).unwrap_or(false)
}

pub(super) fn begin(out: &mut Vec<u8>) {
    rec(out, 0x1033, &[]);
}
pub(super) fn end(out: &mut Vec<u8>) {
    rec(out, 0x1034, &[]);
}

/// A record of 16-bit numbers.
pub(super) fn words(out: &mut Vec<u8>, kind: u16, v: &[u16]) {
    let d: Vec<u8> = v.iter().flat_map(|x| x.to_le_bytes()).collect();
    rec(out, kind, &d);
}

/// A colour as the records want it: red, green, blue, 0 and the palette index of the same colour.
pub(super) fn color(pal: &mut Palette, hex: &str) -> Option<(u32, u16)> {
    let icv = pal.index(hex)?;
    let c = pal.colors[icv as usize - 8];
    Some(((c >> 16) & 0xFF | c & 0xFF00 | (c & 0xFF) << 16, icv))
}

// ───────────────────────── lines and fills

#[derive(Clone, Copy)]
pub(super) enum Line {
    Auto,
    None,
    /// Colour, palette index, weight (-1 hairline, 0 thin, 1 medium, 2 thick).
    Solid(u32, u16, i16),
}

pub(super) fn line_format(out: &mut Vec<u8>, l: Line, axis_on: bool) {
    let (rgb, lns, we, grbit, icv) = match l {
        Line::Auto => (0, 0, -1i16, 1, 0x4D),
        Line::None => (0, 5, -1, 0, 0x4D),
        Line::Solid(rgb, icv, we) => (rgb, 0, we, 0, icv),
    };
    let mut d = Vec::new();
    w32(&mut d, rgb);
    w16(&mut d, lns);
    w16(&mut d, we as u16);
    w16(&mut d, grbit | if axis_on { 4 } else { 0 });
    w16(&mut d, icv);
    rec(out, 0x1007, &d);
}

#[derive(Clone, Copy)]
pub(super) enum Fill {
    Auto,
    None,
    Solid(u32, u16),
}

pub(super) fn area_format(out: &mut Vec<u8>, f: Fill) {
    let (fore, fls, grbit, icv) = match f {
        Fill::Auto => (0x00FF_FFFF, 1, 1, 0x4E),
        Fill::None => (0x00FF_FFFF, 0, 0, 0x4E),
        Fill::Solid(rgb, icv) => (rgb, 1, 0, icv),
    };
    let mut d = Vec::new();
    w32(&mut d, fore);
    w32(&mut d, 0);
    for v in [fls, grbit, icv, 0x4D] {
        w16(&mut d, v);
    }
    rec(out, 0x100A, &d);
}

pub(super) fn frame(out: &mut Vec<u8>, line: Line, fill: Fill) {
    words(out, 0x1032, &[0, 2]);
    begin(out);
    line_format(out, line, false);
    area_format(out, fill);
    end(out);
}

pub(super) fn pos(out: &mut Vec<u8>, modes: (u16, u16), at: [u16; 4]) {
    words(out, 0x104F, &[modes.0, modes.1, at[0], 0, at[1], 0, at[2], 0, at[3], 0]);
}

// ───────────────────────── links to cells

/// What a BRAI record links to.
pub(super) enum Link {
    /// Nothing given: made up by the program.
    Auto,
    /// Literal values (in the series data, or the text record that follows).
    Literal,
    Cells(Vec<u8>),
}

pub(super) fn brai(out: &mut Vec<u8>, id: u8, link: &Link, ifmt: Option<u16>) {
    let mut d = Vec::new();
    w8(&mut d, id);
    w8(&mut d, match link {
        Link::Auto => 0,
        Link::Literal => 1,
        Link::Cells(_) => 2,
    });
    w16(&mut d, u16::from(ifmt.is_some()));
    w16(&mut d, ifmt.unwrap_or(0));
    let rgce: &[u8] = if let Link::Cells(t) = link { t } else { &[] };
    w16(&mut d, rgce.len() as u16);
    d.extend_from_slice(rgce);
    rec(out, 0x1051, &d);
}

/// The tokens of an absolute reference to cells of sheet `si`; None outside the format's sheet size.
pub(super) fn cells_ref(ext: &mut Externs, si: usize, r: &Rect) -> Option<Vec<u8>> {
    if r.r2 >= XLS_ROWS || r.c2 >= XLS_COLS {
        return None;
    }
    let mut t = Vec::new();
    let x = ext.get(si as u16);
    let one = r.area() == 1;
    w8(&mut t, if one { 0x3A } else { 0x3B });
    w16(&mut t, x);
    for v in if one { vec![r.r1, r.c1] } else { vec![r.r1, r.r2, r.c1, r.c2] } {
        w16(&mut t, v as u16);
    }
    Some(t)
}

// ───────────────────────── text

/// What a data label shows.
#[derive(Clone, Copy, Default)]
pub(super) struct Shows {
    pub value: bool,
    pub category: bool,
    pub series: bool,
    pub percent: bool,
}

impl Shows {
    /// The bits of a Text record.
    pub fn bits(&self) -> u16 {
        let both = self.category && self.percent;
        u16::from(self.value) << 2 | u16::from(both) << 11 | u16::from(self.percent) << 12 | u16::from(self.category) << 14
    }
    /// The bits of an AttachedLabel record.
    pub fn attached(&self) -> u16 {
        let both = self.category && self.percent;
        u16::from(self.value) | u16::from(self.percent) << 1 | u16::from(both) << 2 | u16::from(self.category) << 4 | u16::from(self.series) << 6
    }
    /// Whether the plain label records cannot say this (a series name, or the value next to something else).
    pub fn extended(&self) -> bool {
        self.series || (self.value && (self.category || self.percent))
    }
}

#[derive(Default)]
pub(super) struct Label<'a> {
    pub flags: u16,
    pub font: u16,
    pub rotated: bool,
    /// Where a data label stands (0 = automatic).
    pub dlp: u16,
    pub ifmt: Option<u16>,
    pub text: Option<&'a str>,
    /// What the text belongs to: kind, series, point.
    pub link: Option<(u16, u16, u16)>,
    pub extended: Option<Shows>,
}

/// A Text record and what belongs to it.
pub(super) fn attached_label(out: &mut Vec<u8>, l: &Label) {
    let mut d = Vec::new();
    w8(&mut d, 2); // centred both ways
    w8(&mut d, 2);
    w16(&mut d, 1); // transparent background
    w32(&mut d, 0);
    for v in [-37i32, -60, 0, 0] {
        w32(&mut d, v as u32);
    }
    for v in [l.flags, 0x4D, l.dlp, if l.rotated { 90 } else { 0 }] {
        w16(&mut d, v);
    }
    rec(out, 0x1025, &d);
    begin(out);
    pos(out, (2, 2), [0; 4]);
    words(out, 0x1026, &[l.font]);
    brai(out, 0, &Link::Literal, l.ifmt);
    if let Some(t) = l.text {
        series_text(out, t);
    }
    if let Some((kind, a, b)) = l.link {
        words(out, 0x1027, &[kind, a, b]);
    }
    if let Some(s) = l.extended {
        let mut d = Vec::new();
        w16(&mut d, 0x086B);
        d.extend_from_slice(&[0; 10]);
        w16(&mut d, u16::from(s.series) | u16::from(s.category) << 1 | u16::from(s.value) << 2 | u16::from(s.percent) << 3);
        w16(&mut d, 2);
        d.extend_from_slice(&[0, b',', b' ']); // what stands between the parts
        rec(out, 0x086B, &d);
    }
    end(out);
}

pub(super) fn series_text(out: &mut Vec<u8>, t: &str) {
    let mut d = vec![0, 0];
    short_string(&mut d, t);
    rec(out, 0x100D, &d);
}

/// The title of the chart (link 1), the value axis (2) or the category axis (3).
pub(super) fn title(out: &mut Vec<u8>, t: &str, font: u16, rotated: bool, link: u16) {
    attached_label(out, &Label { flags: 0x0081, font, rotated, text: Some(t), link: Some((link, 0, 0)), ..Default::default() });
}

/// ChartFrtInfo: which ranges of newer record numbers the chart uses.
pub(super) fn future_info(out: &mut Vec<u8>) {
    words(out, 0x0850, &[0x0850, 0, 0x0A0A, 3, 0x0850, 0x085A, 0x0861, 0x0861, 0x086A, 0x086B]);
}

/// A label whose parts only the newer label records can say.
pub(super) fn extended_label(out: &mut Vec<u8>, l: &Label) {
    let mut d = Vec::new();
    w16(&mut d, 0x086A);
    d.extend_from_slice(&[0; 10]);
    rec(out, 0x086A, &d);
    words(out, 0x0854, &[0x0854, 0, 0x0012, 0, 0, 0]); // StartObject: an extended label
    attached_label(out, l);
    words(out, 0x0855, &[0x0855, 0, 0x0012, 0, 0, 0]);
}

// ───────────────────────── axes

pub(super) struct AxisLook<'a> {
    pub o: Option<&'a Json>,
    pub gridlines: bool,
    pub shown: bool,
    pub font: u16,
    pub ifmt: Option<u16>,
}

fn axis_head(out: &mut Vec<u8>, kind: u16) {
    words(out, 0x101D, &[kind, 0, 0, 0, 0, 0, 0, 0, 0]);
    begin(out);
}

/// The number format, ticks, font and lines every axis ends with.
fn axis_tail(out: &mut Vec<u8>, look: &AxisLook, pal: &mut Palette) {
    if let Some(i) = look.ifmt {
        words(out, 0x104E, &[i]);
    }
    let mut d = vec![if look.shown { 2 } else { 0 }, 0, if look.shown { 3 } else { 0 }, 1];
    d.extend_from_slice(&[0; 20]);
    for v in [0x0023, 0x4D, 0] {
        w16(&mut d, v); // automatic colour, background and rotation
    }
    rec(out, 0x101E, &d);
    words(out, 0x1026, &[look.font]);
    words(out, 0x1021, &[0]);
    line_format(out, if look.shown { Line::Auto } else { Line::None }, look.shown);
    if look.gridlines {
        words(out, 0x1021, &[1]);
        let l = color(pal, "#d9d9d9").map(|(c, i)| Line::Solid(c, i, -1)).unwrap_or(Line::Auto);
        line_format(out, l, false);
    }
    end(out);
}

/// A category axis (`kind` 0) or a series axis (2).
pub(super) fn category_axis(out: &mut Vec<u8>, kind: u16, look: &AxisLook, between: bool, crossed_at_max: bool, pal: &mut Palette) {
    axis_head(out, kind);
    words(out, 0x1020, &[1, 1, 1, u16::from(between) | u16::from(crossed_at_max) << 1 | u16::from(flag(look.o, "reverse")) << 2]);
    if kind == 0 {
        words(out, 0x1062, &[0, 0, 1, 0, 1, 0, 0, 0, 0x00EF]); // everything automatic
    }
    axis_tail(out, look, pal);
}

pub(super) fn value_axis(out: &mut Vec<u8>, kind: u16, look: &AxisLook, pal: &mut Palette) {
    axis_head(out, kind);
    let o = look.o;
    let log = o.and_then(|v| v.get("log")).is_some_and(|l| l.as_bool() == Some(true) || l.as_f64().is_some_and(|b| b >= 2.0));
    // On a logarithmic axis the scale's numbers are kept as their logarithms.
    let scaled = |v: Option<f64>| if log { v.filter(|x| *x > 0.0).map(f64::log10) } else { v };
    let (min, max, major) = (scaled(num(o, "min")), scaled(num(o, "max")), scaled(num(o, "major").filter(|v| *v > 0.0)));
    let mut d = Vec::new();
    for v in [min, max, major, None, None] {
        wf64(&mut d, v.unwrap_or(0.0));
    }
    let auto = |v: Option<f64>, bit: u16| if v.is_none() { bit } else { 0 };
    w16(&mut d, auto(min, 1) | auto(max, 2) | auto(major, 4) | 8 | 0x10 | u16::from(log) << 5 | u16::from(flag(o, "reverse")) << 6 | 0x0100);
    rec(out, 0x101F, &d);
    axis_tail(out, look, pal);
}

// ───────────────────────── series

/// One series to write: its links and cached values.
pub(super) struct Ser<'a> {
    pub name: &'a str,
    pub name_ref: Option<Link>,
    pub cats: Option<(&'a Series, Link)>,
    pub vals: Link,
    pub cached: Vec<Option<f64>>,
    pub sizes: Option<(Link, Vec<Option<f64>>)>,
    pub points: usize,
}

/// The categories as numbers, when every one is a number.
fn numeric_cats(s: &Series) -> Option<&[Option<f64>]> {
    s.cat_nums.as_deref().filter(|n| !n.is_empty() && n.iter().all(|x| x.is_some()))
}

/// The Series record and its four links.
pub(super) fn series_head(out: &mut Vec<u8>, s: &Ser) {
    let numeric = s.cats.as_ref().is_some_and(|(c, _)| numeric_cats(c).is_some());
    let n = s.points.min(32000) as u16;
    words(out, 0x1003, &[if numeric { 1 } else { 3 }, 1, n, n, 1, if s.sizes.is_some() { n } else { 0 }]);
    begin(out);
    brai(out, 0, s.name_ref.as_ref().unwrap_or(&Link::Literal), None);
    if !s.name.is_empty() {
        series_text(out, s.name);
    }
    brai(out, 1, &s.vals, None);
    brai(out, 2, s.cats.as_ref().map(|(_, l)| l).unwrap_or(&Link::Auto), None);
    brai(out, 3, s.sizes.as_ref().map(|(l, _)| l).unwrap_or(&Link::Literal), None);
}

/// The look of a series or of one point of it.
#[derive(Default)]
pub(super) struct Look {
    pub line: Option<Line>,
    pub fill: Option<Fill>,
    pub explode: u16,
    pub smooth: bool,
    /// Marker kind (0 none, 6 short line, 8 circle) and colour (none = automatic).
    pub marker: Option<(u16, Option<(u32, u16)>)>,
    pub labels: Option<Shows>,
}

/// DataFormat for a point (0xFFFF = the whole series).
pub(super) fn data_format(out: &mut Vec<u8>, point: u16, series: u16, look: &Look) {
    words(out, 0x1006, &[point, series, series, 0]);
    begin(out);
    if look.line.is_some() || look.fill.is_some() || look.explode > 0 {
        line_format(out, look.line.unwrap_or(Line::Auto), false);
        area_format(out, look.fill.unwrap_or(Fill::Auto));
        words(out, 0x100B, &[look.explode]);
    }
    if look.smooth {
        words(out, 0x105D, &[1]);
    }
    if let Some((kind, c)) = look.marker {
        let mut d = Vec::new();
        let (rgb, icv) = c.unwrap_or((0, 0x4D));
        w32(&mut d, rgb);
        w32(&mut d, rgb);
        let grbit = if kind == 0 { 0x0030 } else { u16::from(c.is_none()) };
        for v in [kind, grbit, icv, icv] {
            w16(&mut d, v);
        }
        w32(&mut d, 100); // 5 points
        rec(out, 0x1009, &d);
    }
    if let Some(s) = look.labels {
        words(out, 0x100C, &[s.attached()]);
    }
    end(out);
}

/// The cached values: DIMENSIONS, then the values, the categories and the bubble sizes of every series.
pub(super) fn series_data(out: &mut Vec<u8>, data: &[Ser]) {
    let points = data.iter().map(|s| s.cached.len()).max().unwrap_or(0).min(32000);
    let mut d = Vec::new();
    w32(&mut d, 0);
    w32(&mut d, points as u32);
    for v in [0, data.len() as u16, 0] {
        w16(&mut d, v);
    }
    rec(out, 0x0200, &d);
    let at = |r: usize, c: usize| -> Vec<u8> { [r as u16, c as u16, 0].iter().flat_map(|x| x.to_le_bytes()).collect() };
    let numbers = |out: &mut Vec<u8>, c: usize, vals: &[Option<f64>]| {
        for (r, v) in vals.iter().take(points).enumerate() {
            if let Some(v) = v.filter(|v| v.is_finite()) {
                let mut d = at(r, c);
                wf64(&mut d, v);
                rec(out, 0x0203, &d);
            }
        }
    };
    words(out, 0x1065, &[1]);
    for (c, s) in data.iter().enumerate() {
        numbers(out, c, &s.cached);
    }
    words(out, 0x1065, &[2]);
    for (c, s) in data.iter().enumerate() {
        let Some((sr, Link::Cells(_) | Link::Literal)) = &s.cats else { continue };
        if let Some(nums) = numeric_cats(sr) {
            numbers(out, c, nums);
            continue;
        }
        for (r, t) in sr.cats.iter().take(points).enumerate() {
            let mut d = at(r, c);
            let units: Vec<u16> = t.encode_utf16().take(255).collect();
            let (b, f) = chars(&units);
            w16(&mut d, units.len() as u16);
            w8(&mut d, f);
            d.extend_from_slice(&b);
            rec(out, 0x0204, &d);
        }
    }
    words(out, 0x1065, &[3]);
    for (c, s) in data.iter().enumerate() {
        if let Some((_, v)) = &s.sizes {
            numbers(out, c, v);
        }
    }
}
