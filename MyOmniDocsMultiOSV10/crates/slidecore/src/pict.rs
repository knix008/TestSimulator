//! PICT: drawings recorded as calls of the classic QuickDraw library, shown as SVG. Both versions of the format,
//! with or without the 512 empty bytes a file begins with: lines, rectangles, round ones, ovals, arcs, polygons,
//! regions, text, bit and pixel maps of every depth, packed or not, and pictures another codec made (JPEG, PNG).

use crate::util::{b64_encode, esc as xml_escape};
use std::collections::{BTreeSet, HashMap};
use std::fmt::Write as _;

/// Drawings larger than this are cut off; damaged counts cannot eat the memory.
const MOST: usize = 64 << 20;
const PIXELS: usize = 64 << 20;

struct In<'a> {
    d: &'a [u8],
    at: usize,
}

impl<'a> In<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let part = self.d.get(self.at..self.at.checked_add(n)?)?;
        self.at += n;
        Some(part)
    }
    fn u8(&mut self) -> Option<u8> {
        self.take(1).map(|b| b[0])
    }
    fn u16(&mut self) -> Option<u16> {
        self.take(2).map(|b| u16::from_be_bytes([b[0], b[1]]))
    }
    fn i16(&mut self) -> Option<f64> {
        self.u16().map(|v| f64::from(v as i16))
    }
    fn u32(&mut self) -> Option<u32> {
        self.take(4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    }
    /// A number with 16 bits behind the point.
    fn fixed(&mut self) -> Option<f64> {
        self.u32().map(|v| f64::from(v as i32) / 65536.0)
    }
    /// Top, left, bottom, right.
    fn rect(&mut self) -> Option<Rect> {
        Some(Rect { t: self.i16()?, l: self.i16()?, b: self.i16()?, r: self.i16()? })
    }
    /// Down, across.
    fn point(&mut self) -> Option<(f64, f64)> {
        let y = self.i16()?;
        Some((self.i16()?, y))
    }
}

#[derive(Clone, Copy, Default, PartialEq, Debug)]
struct Rect {
    t: f64,
    l: f64,
    b: f64,
    r: f64,
}

impl Rect {
    fn w(&self) -> f64 {
        self.r - self.l
    }
    fn h(&self) -> f64 {
        self.b - self.t
    }
    fn path(&self) -> String {
        format!("M{} {}H{}V{}H{}Z", self.l, self.t, self.r, self.b, self.l)
    }
}

/// What a pen or a fill paints with.
#[derive(Clone, PartialEq)]
enum Ink {
    /// Eight rows of eight dots in the front and the back colour.
    Dots([u8; 8]),
    Color(String),
    /// Tiled picture: width, height, data URL.
    Tile(f64, f64, String),
}

const BLACK: Ink = Ink::Dots([0xFF; 8]);
const WHITE: Ink = Ink::Dots([0; 8]);

/// A shape the "same" calls draw again.
#[derive(Clone)]
enum Shape {
    Rect(Rect),
    Round(Rect, f64, f64),
    Oval(Rect),
    Arc(Rect, f64, f64),
    Poly(Vec<(f64, f64)>),
    Region(String),
}

struct Draw {
    out: String,
    defs: String,
    inks: HashMap<String, usize>,
    clips: HashMap<String, usize>,
    frame: Rect,
    front: String,
    back: String,
    pen: Ink,
    fill: Ink,
    ground: Ink,
    pen_size: (f64, f64),
    pen_mode: u16,
    at: (f64, f64),
    origin: (f64, f64),
    oval: (f64, f64),
    clip: Option<String>,
    font: u16,
    fonts: HashMap<u16, String>,
    face: u8,
    size: f64,
    extra: f64,
    text_at: (f64, f64),
    ratio: (f64, f64),
    last: [Option<Shape>; 6],
    drawn: usize,
}

fn rgb(r: u16, g: u16, b: u16) -> String {
    format!("#{:02x}{:02x}{:02x}", r >> 8, g >> 8, b >> 8)
}

/// The eight colours of the first version.
fn old_color(v: u32) -> Option<&'static str> {
    Some(match v {
        33 => "#000000",
        30 => "#ffffff",
        205 => "#dd0806",
        341 => "#008011",
        409 => "#0000d4",
        273 => "#02abea",
        137 => "#f20884",
        69 => "#fcf305",
        _ => return None,
    })
}

/// The fonts every system of that time had, by number.
fn font_name(id: u16) -> &'static str {
    match id {
        0 => "Chicago",
        2 => "New York",
        4 => "Monaco",
        5 => "Venice",
        6 => "London",
        7 => "Athens",
        8 => "San Francisco",
        11 => "Cairo",
        13 => "Zapf Dingbats",
        14 => "Bookman",
        16 => "Palatino",
        18 => "Zapf Chancery",
        20 => "Times",
        21 => "Helvetica",
        22 => "Courier",
        23 => "Symbol",
        33 => "Avant Garde",
        34 => "New Century Schoolbook",
        _ => "Geneva",
    }
}

/// The text encoding of a font: each script of the system has 512 numbers.
fn page(font: u16) -> &'static encoding_rs::Encoding {
    match font.checked_sub(16384).map(|n| n / 512 + 1) {
        Some(1) => encoding_rs::SHIFT_JIS,
        Some(2) => encoding_rs::BIG5,
        Some(3) => encoding_rs::EUC_KR,
        Some(7) => encoding_rs::X_MAC_CYRILLIC,
        Some(25) => encoding_rs::GBK,
        _ => encoding_rs::MACINTOSH,
    }
}

impl Draw {
    fn new(frame: Rect) -> Draw {
        Draw {
            out: String::new(),
            defs: String::new(),
            inks: HashMap::new(),
            clips: HashMap::new(),
            frame,
            front: "#000000".into(),
            back: "#ffffff".into(),
            pen: BLACK,
            fill: BLACK,
            ground: WHITE,
            pen_size: (1.0, 1.0),
            pen_mode: 8,
            at: (0.0, 0.0),
            origin: (0.0, 0.0),
            oval: (0.0, 0.0),
            clip: None,
            font: 0,
            fonts: HashMap::new(),
            face: 0,
            size: 12.0,
            extra: 0.0,
            text_at: (0.0, 0.0),
            ratio: (1.0, 1.0),
            last: Default::default(),
            drawn: 0,
        }
    }

    /// An ink as a paint of SVG.
    fn paint(&mut self, ink: &Ink) -> String {
        let (key, body) = match ink {
            Ink::Color(c) => return c.clone(),
            Ink::Dots(d) if *d == [0xFF; 8] => return self.front.clone(),
            Ink::Dots(d) if *d == [0; 8] => return self.back.clone(),
            Ink::Dots(d) => {
                let mut path = String::new();
                for (y, row) in d.iter().enumerate() {
                    for x in (0..8).filter(|x| row & (0x80 >> x) != 0) {
                        let _ = write!(path, "M{x} {y}h1v1h-1z");
                    }
                }
                let (f, b) = (&self.front, &self.back);
                (format!("{d:?}{f}{b}"), format!(" width=\"8\" height=\"8\"><path d=\"M0 0h8v8h-8z\" fill=\"{b}\"/><path d=\"{path}\" fill=\"{f}\"/>"))
            }
            Ink::Tile(w, h, src) => (src.clone(), format!(" width=\"{w}\" height=\"{h}\"><image width=\"{w}\" height=\"{h}\" href=\"{src}\"/>")),
        };
        let n = self.inks.len();
        let id = *self.inks.entry(key).or_insert(n);
        if id == n {
            let _ = write!(self.defs, "<pattern id=\"pi{id}\" patternUnits=\"userSpaceOnUse\"{body}</pattern>");
        }
        format!("url(#pi{id})")
    }

    fn put(&mut self, xml: &str) {
        self.drawn += 1;
        let mut open = String::new();
        if self.origin != (0.0, 0.0) {
            let _ = write!(open, " transform=\"translate({} {})\"", -self.origin.0, -self.origin.1);
        }
        if let Some(c) = &self.clip {
            let n = self.clips.len();
            let id = *self.clips.entry(c.clone()).or_insert(n);
            if id == n {
                let _ = write!(self.defs, "<clipPath id=\"pc{id}\"><path d=\"{c}\"/></clipPath>");
            }
            let _ = write!(open, " clip-path=\"url(#pc{id})\"");
        }
        if open.is_empty() {
            self.out.push_str(xml);
        } else {
            let _ = write!(self.out, "<g{open}>{xml}</g>");
        }
    }

    /// The pen's paint for the mode it draws in: a pattern in reverse, or the back colour.
    fn pen_paint(&mut self) -> String {
        let ink = match (self.pen_mode & 0x3F, &self.pen) {
            (11, _) => WHITE,
            (12..=15, Ink::Dots(d)) => Ink::Dots(d.map(|b| !b)),
            (_, p) => p.clone(),
        };
        self.paint(&ink)
    }

    fn line(&mut self, to: (f64, f64)) {
        let from = std::mem::replace(&mut self.at, to);
        let (w, h) = self.pen_size;
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        // The pen hangs to the right of the line and below it.
        let (dx, dy) = (w / 2.0, h / 2.0);
        let ink = self.pen_paint();
        let width = if from.0 == to.0 { w } else if from.1 == to.1 { h } else { (w + h) / 2.0 };
        let cap = if from == to || width <= 1.0 { "square" } else { "round" };
        // (A line without length is a dot.)
        let end = if from == to { to.0 + 0.01 } else { to.0 };
        self.put(&format!("<path d=\"M{} {}L{} {}\" fill=\"none\" stroke=\"{ink}\" stroke-width=\"{width}\" stroke-linecap=\"{cap}\"/>", from.0 + dx, from.1 + dy, end + dx, to.1 + dy));
    }

    /// Verbs: 0 frame, 1 paint, 2 erase, 3 invert, 4 fill.
    fn shape(&mut self, verb: u8, s: &Shape) {
        let (w, h) = self.pen_size;
        let frame = verb == 0;
        if frame && (w <= 0.0 || h <= 0.0) {
            return;
        }
        // A frame lies inside its box.
        let half = if frame { (w / 2.0, h / 2.0) } else { (0.0, 0.0) };
        let inset = |r: &Rect| {
            let (x, y) = (half.0.min(r.w() / 2.0), half.1.min(r.h() / 2.0));
            Rect { t: r.t + y, l: r.l + x, b: r.b - y, r: r.r - x }
        };
        let body = match s {
            Shape::Rect(r) | Shape::Round(r, ..) | Shape::Oval(r) | Shape::Arc(r, ..) if r.w() <= 0.0 || r.h() <= 0.0 => return,
            Shape::Rect(r) => format!("<path d=\"{}\"", inset(r).path()),
            Shape::Round(r, ow, oh) => {
                let q = inset(r);
                format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" rx=\"{}\" ry=\"{}\"", q.l, q.t, q.w(), q.h(), (ow / 2.0).min(q.w() / 2.0).max(0.0), (oh / 2.0).min(q.h() / 2.0).max(0.0))
            }
            Shape::Oval(r) => {
                let q = inset(r);
                format!("<ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\"", (q.l + q.r) / 2.0, (q.t + q.b) / 2.0, q.w() / 2.0, q.h() / 2.0)
            }
            Shape::Arc(r, start, turn) => {
                let q = inset(r);
                let (cx, cy, rx, ry) = ((q.l + q.r) / 2.0, (q.t + q.b) / 2.0, q.w() / 2.0, q.h() / 2.0);
                if turn.abs() >= 360.0 {
                    format!("<ellipse cx=\"{cx}\" cy=\"{cy}\" rx=\"{rx}\" ry=\"{ry}\"")
                } else {
                    // From twelve o'clock, with the clock.
                    let on = |a: f64| (cx + rx * a.to_radians().sin(), cy - ry * a.to_radians().cos());
                    let (p, z) = (on(*start), on(start + turn));
                    let arc = format!("A{rx} {ry} 0 {} {} {:.3} {:.3}", u8::from(turn.abs() > 180.0), u8::from(*turn > 0.0), z.0, z.1);
                    if frame { format!("<path d=\"M{:.3} {:.3}{arc}\"", p.0, p.1) } else { format!("<path d=\"M{cx} {cy}L{:.3} {:.3}{arc}Z\"", p.0, p.1) }
                }
            }
            Shape::Poly(list) => {
                let points: Vec<String> = list.iter().map(|p| format!("{} {}", p.0 + half.0, p.1 + half.1)).collect();
                format!("<path d=\"M{}{}\"", points.join("L"), if frame { "" } else { "Z" })
            }
            Shape::Region(path) => format!("<path d=\"{path}\""),
        };
        let look = match verb {
            0 => format!(" fill=\"none\" stroke=\"{}\" stroke-width=\"{}\"", self.pen_paint(), (w + h) / 2.0),
            1 => format!(" fill=\"{}\"", self.pen_paint()),
            2 => format!(" fill=\"{}\"", self.paint(&self.ground.clone())),
            3 => " fill=\"#fff\" style=\"mix-blend-mode:difference\"".to_string(),
            _ => format!(" fill=\"{}\"", self.paint(&self.fill.clone())),
        };
        self.put(&format!("{body}{look}/>"));
    }

    fn text(&mut self, bytes: &[u8]) {
        let name = self.fonts.get(&self.font).cloned().unwrap_or_else(|| font_name(self.font).into());
        let text: String = page(self.font).decode_without_bom_handling(bytes).0.chars().filter(|c| !c.is_control()).collect();
        if text.trim().is_empty() {
            return;
        }
        let has = |bit: u8| self.face & bit != 0;
        let mut look = String::new();
        if has(1) {
            look.push_str(" font-weight=\"bold\"");
        }
        if has(2) {
            look.push_str(" font-style=\"italic\"");
        }
        if has(4) {
            look.push_str(" text-decoration=\"underline\"");
        }
        let gap = self.extra + if has(32) { -1.0 } else if has(64) { 1.0 } else { 0.0 };
        if gap != 0.0 {
            let _ = write!(look, " letter-spacing=\"{gap}\"");
        }
        // Letters as outlines only.
        if has(8) {
            let _ = write!(look, " fill=\"{}\" stroke=\"{}\" stroke-width=\"0.5\"", self.back, self.front);
        } else {
            let _ = write!(look, " fill=\"{}\"", self.front);
        }
        let (x, y) = self.text_at;
        let place = if self.ratio == (1.0, 1.0) { format!(" x=\"{x}\" y=\"{y}\"") } else { format!(" transform=\"translate({x} {y}) scale({} {})\"", self.ratio.0, self.ratio.1) };
        let size = if self.size > 0.0 { self.size } else { 12.0 };
        let generic = match name.as_str() {
            "Times" | "New York" | "Palatino" | "Bookman" | "New Century Schoolbook" => "serif",
            "Courier" | "Monaco" => "monospace",
            _ => "sans-serif",
        };
        self.put(&format!("<text{place} font-family=\"{}, {generic}\" font-size=\"{size}\"{look} xml:space=\"preserve\">{}</text>", xml_escape(&name), xml_escape(&text)));
    }

    fn image(&mut self, to: Rect, src: &str, clip: Option<String>) {
        let old = self.clip.clone();
        // (The map's own region counts where nothing else cuts.)
        if clip.is_some() && old.is_none() {
            self.clip = clip;
        }
        self.put(&format!("<image x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\" href=\"{src}\"/>", to.l, to.t, to.w(), to.h()));
        self.clip = old;
    }
}

/// A region as a path: its box, or bands of the stretches between the crossings of each row.
fn region(i: &mut In) -> Option<(Rect, String)> {
    let size = i.u16()? as usize;
    let mut d = In { d: i.take(size.checked_sub(2)?)?, at: 0 };
    let bounds = d.rect()?;
    if size <= 10 {
        return Some((bounds, bounds.path()));
    }
    let mut on: BTreeSet<i32> = BTreeSet::new();
    let mut path = String::new();
    let mut above = None;
    while let Some(y) = d.u16().filter(|y| *y != 0x7FFF).map(|y| f64::from(y as i16)) {
        if let Some(top) = above {
            let list: Vec<i32> = on.iter().copied().collect();
            for p in list.chunks_exact(2) {
                path.push_str(&Rect { t: top, l: f64::from(p[0]), b: y, r: f64::from(p[1]) }.path());
            }
        }
        while let Some(x) = d.u16().filter(|x| *x != 0x7FFF).map(|x| i32::from(x as i16)) {
            if !on.remove(&x) {
                on.insert(x);
            }
        }
        above = Some(y);
    }
    Some((bounds, if path.is_empty() { bounds.path() } else { path }))
}

fn poly(i: &mut In) -> Option<Vec<(f64, f64)>> {
    let size = i.u16()? as usize;
    let mut d = In { d: i.take(size.checked_sub(2)?)?, at: 8 };
    Some(std::iter::from_fn(|| d.point()).collect())
}

/// Runs of `unit` bytes: a count and as many units, or a count below zero and one unit to repeat.
fn unpack(d: &[u8], unit: usize, len: usize) -> Vec<u8> {
    let (mut out, mut i) = (Vec::with_capacity(len), 0);
    while i < d.len() && out.len() < len {
        let n = d[i] as i8;
        i += 1;
        if n >= 0 {
            let end = (i + (n as usize + 1) * unit).min(d.len());
            out.extend_from_slice(&d[i..end]);
            i = end;
        } else if n != -128 {
            let Some(u) = d.get(i..i + unit) else { break };
            (0..1 - i32::from(n)).for_each(|_| out.extend_from_slice(u));
            i += unit;
        }
    }
    out.resize(len, 0);
    out
}

/// How a pixel map lies in the file.
struct Map {
    row: usize,
    bounds: Rect,
    pack: u16,
    bits: usize,
    parts: usize,
    /// More than one bit for a dot, or colours of its own.
    deep: bool,
}

fn map_head(i: &mut In, row: u16) -> Option<Map> {
    let bounds = i.rect()?;
    let mut m = Map { row: usize::from(row & 0x3FFF), bounds, pack: 0, bits: 1, parts: 1, deep: row & 0x8000 != 0 };
    if m.deep {
        i.u16()?;
        m.pack = i.u16()?;
        i.take(4 + 8 + 2)?;
        m.bits = usize::from(i.u16()?);
        m.parts = usize::from(i.u16()?);
        i.take(2 + 4 + 4 + 4)?;
    }
    Some(m)
}

fn colors(i: &mut In) -> Option<Vec<[u8; 3]>> {
    i.u32()?;
    let flags = i.u16()?;
    let n = usize::from(i.u16()?.wrapping_add(1));
    let mut out = vec![[0u8; 3]; 256];
    for k in 0..n {
        let d = i.take(8)?;
        // Device tables count along, the others say which colour it is.
        let at = if flags & 0x8000 != 0 { k } else { usize::from(d[0]) << 8 | usize::from(d[1]) };
        if let Some(c) = out.get_mut(at) {
            *c = [d[2], d[4], d[6]];
        }
    }
    Some(out)
}

/// The pixels of a map, as red, green, blue and how much they cover.
fn pixels(i: &mut In, m: &Map, table: &[[u8; 3]], packed: bool) -> Option<Vec<u8>> {
    let (w, h) = (m.bounds.w(), m.bounds.h());
    if w < 1.0 || h < 1.0 || w * h > PIXELS as f64 || !matches!(m.bits, 1 | 2 | 4 | 8 | 16 | 24 | 32) {
        return None;
    }
    let (w, h) = (w as usize, h as usize);
    let direct = m.bits >= 16;
    let pack = match m.pack {
        0 if m.bits == 16 => 3,
        0 if m.bits == 32 => 4,
        p => p,
    };
    let raw = m.row < 8 || (direct && pack == 1) || (!direct && !packed);
    let parts = m.parts.clamp(3, 4);
    let mut out = Vec::new();
    for _ in 0..h {
        let line = if raw {
            i.take(m.row)?.to_vec()
        } else if direct && pack == 2 {
            i.take(w * 3)?.to_vec()
        } else {
            let n = if m.row > 250 { usize::from(i.u16()?) } else { usize::from(i.u8()?) };
            let d = i.take(n)?;
            match (direct, m.bits) {
                (true, 16) => unpack(d, 2, m.row),
                (true, _) => unpack(d, 1, w * parts),
                _ => unpack(d, 1, m.row),
            }
        };
        for x in 0..w {
            let px = |at: usize| line.get(at).copied().unwrap_or(0);
            let c = match m.bits {
                16 => {
                    let v = u16::from(px(x * 2)) << 8 | u16::from(px(x * 2 + 1));
                    let five = |s: u16| ((v >> s & 31) * 255 / 31) as u8;
                    [five(10), five(5), five(0)]
                }
                _ if direct && raw => [px(x * 4 + 1), px(x * 4 + 2), px(x * 4 + 3)],
                _ if direct && pack == 2 => [px(x * 3), px(x * 3 + 1), px(x * 3 + 2)],
                // One part after the other, the covering (if any) first.
                _ if direct => {
                    let k = (parts - 3) * w;
                    [px(k + x), px(k + w + x), px(k + 2 * w + x)]
                }
                bits => {
                    let at = x * bits;
                    let v = usize::from(px(at / 8) >> (8 - bits - at % 8)) & ((1 << bits) - 1);
                    table.get(v).copied().unwrap_or([0; 3])
                }
            };
            out.extend([c[0], c[1], c[2], 255]);
        }
    }
    Some(out)
}

fn parts_of(color: &str) -> [u8; 3] {
    crate::util::rgb(color).map_or([0; 3], |c| [c.0, c.1, c.2])
}

/// A bit or pixel map and where it goes.
fn bitmap(i: &mut In, dr: &mut Draw, op: u16) -> Option<()> {
    let (direct, packed, cut) = (op & 2 != 0, op & 8 != 0, op & 1 != 0);
    if direct {
        i.u32()?;
    }
    let row = i.u16()?;
    let m = map_head(i, row)?;
    let table = if !direct && m.deep { colors(i)? } else { vec![parts_of(&dr.back), parts_of(&dr.front)] };
    let (from, to, mode) = (i.rect()?, i.rect()?, i.u16()?);
    let clip = if cut { Some(region(i)?.1) } else { None };
    let mut px = pixels(i, &m, &table, packed)?;
    let (w, h) = (m.bounds.w() as usize, m.bounds.h() as usize);
    // Modes that leave the white, or the back colour, out.
    let clear = match mode & 0x3F {
        1 if !direct => Some([255, 255, 255]),
        36 => Some(parts_of(&dr.back)),
        _ => None,
    };
    if let Some(c) = clear {
        px.chunks_exact_mut(4).filter(|p| p[..3] == c).for_each(|p| p[3] = 0);
    }
    // Only the part that is asked for.
    let edge = |v: f64, most: usize| v.clamp(0.0, most as f64) as usize;
    let (x1, x2) = (edge(from.l - m.bounds.l, w), edge(from.r - m.bounds.l, w));
    let (y1, y2) = (edge(from.t - m.bounds.t, h), edge(from.b - m.bounds.t, h));
    if x2 <= x1 || y2 <= y1 || to.w() <= 0.0 || to.h() <= 0.0 {
        return Some(());
    }
    let kind = if clear.is_some() { 6 } else { 2 };
    let mut part = Vec::with_capacity((x2 - x1) * (y2 - y1) * 4);
    for y in y1..y2 {
        for p in px[(y * w + x1) * 4..(y * w + x2) * 4].chunks_exact(4) {
            part.extend_from_slice(&p[..if kind == 6 { 4 } else { 3 }]);
        }
    }
    let png = docscore::picconv::png(x2 - x1, y2 - y1, kind, &part)?;
    dr.image(to, &format!("data:image/png;base64,{}", b64_encode(&png)), clip);
    Some(())
}

/// A pattern in colours.
fn pattern(i: &mut In) -> Option<Ink> {
    let kind = i.u16()?;
    let dots: [u8; 8] = i.take(8)?.try_into().ok()?;
    if kind == 2 {
        return Some(Ink::Color(rgb(i.u16()?, i.u16()?, i.u16()?)));
    }
    if kind != 1 {
        return Some(Ink::Dots(dots));
    }
    let row = i.u16()?;
    let m = map_head(i, row | 0x8000)?;
    let table = colors(i)?;
    let px = pixels(i, &m, &table, true)?;
    let (w, h) = (m.bounds.w(), m.bounds.h());
    let png = docscore::picconv::png(w as usize, h as usize, 6, &px)?;
    Some(Ink::Tile(w, h, format!("data:image/png;base64,{}", b64_encode(&png))))
}

/// A picture another codec made: JPEG and PNG go in as they are.
fn codec(d: &[u8], dr: &mut Draw) -> Option<()> {
    let mut i = In { d, at: 2 };
    let mut m = [0.0; 9];
    for v in &mut m {
        *v = i.fixed()?;
    }
    let matte = i.u32()? as usize;
    i.take(8 + 2)?;
    let from = i.rect()?;
    i.u32()?;
    let mask = i.u32()? as usize;
    if matte > 0 {
        let size = i.u32()? as usize;
        i.take(size.checked_sub(4)?.checked_add(matte)?)?;
    }
    i.take(mask)?;
    let head = i.at;
    let size = i.u32()? as usize;
    let word = |at: usize| d.get(head + at..head + at + 2).map(|b| f64::from(u16::from_be_bytes([b[0], b[1]])));
    let (w, h) = (word(32)?, word(34)?);
    let file = d.get(head.checked_add(size)?..)?;
    let kind = if file.starts_with(&[0xFF, 0xD8]) {
        "image/jpeg"
    } else if file.starts_with(b"\x89PNG") {
        "image/png"
    } else if file.starts_with(b"GIF8") {
        "image/gif"
    } else {
        return None;
    };
    let (w, h) = if from.w() > 0.0 && from.h() > 0.0 { (from.w(), from.h()) } else { (w, h) };
    let one = |v: f64| if v == 0.0 { 1.0 } else { v };
    let (l, t) = (m[6] + from.l * one(m[0]), m[7] + from.t * one(m[4]));
    let to = Rect { t, l, b: t + h * one(m[4]), r: l + w * one(m[0]) };
    dr.image(to, &format!("data:{kind};base64,{}", b64_encode(file)), None);
    Some(())
}

/// One call. None: the data ends or makes no sense, or the drawing is over.
fn call(op: u16, i: &mut In, dr: &mut Draw) -> Option<()> {
    match op {
        0x01 => {
            let (bounds, path) = region(i)?;
            let o = dr.origin;
            let f = Rect { t: dr.frame.t + o.1, l: dr.frame.l + o.0, b: dr.frame.b + o.1, r: dr.frame.r + o.0 };
            let all = path == bounds.path() && bounds.l <= f.l && bounds.t <= f.t && bounds.r >= f.r && bounds.b >= f.b;
            dr.clip = (!all).then_some(path);
        }
        0x02 => dr.ground = Ink::Dots(i.take(8)?.try_into().ok()?),
        0x09 => dr.pen = Ink::Dots(i.take(8)?.try_into().ok()?),
        0x0A => dr.fill = Ink::Dots(i.take(8)?.try_into().ok()?),
        0x12 => dr.ground = pattern(i)?,
        0x13 => dr.pen = pattern(i)?,
        0x14 => dr.fill = pattern(i)?,
        0x03 => dr.font = i.u16()?,
        0x04 => dr.face = i.u8()?,
        0x05 | 0x15 | 0xA0 => {
            i.u16()?;
        }
        0x06 => {
            i.u32()?;
        }
        0x07 => dr.pen_size = i.point()?,
        0x08 => dr.pen_mode = i.u16()?,
        0x0B => dr.oval = i.point()?,
        0x0C => {
            let (dx, dy) = (i.i16()?, i.i16()?);
            dr.origin = (dr.origin.0 + dx, dr.origin.1 + dy);
        }
        0x0D => dr.size = i.i16()?,
        0x0E | 0x0F => {
            let c = i.u32()?;
            if let Some(c) = old_color(c) {
                *if op == 0x0E { &mut dr.front } else { &mut dr.back } = c.into();
            }
        }
        0x10 => {
            let (n, d) = (i.point()?, i.point()?);
            let part = |a: f64, b: f64| if a > 0.0 && b > 0.0 { a / b } else { 1.0 };
            dr.ratio = (part(n.0, d.0), part(n.1, d.1));
        }
        0x16 => dr.extra = i.i16()? / 256.0,
        0x1A => dr.front = rgb(i.u16()?, i.u16()?, i.u16()?),
        0x1B => dr.back = rgb(i.u16()?, i.u16()?, i.u16()?),
        0x1D | 0x1F => {
            i.take(6)?;
        }
        0x20 => {
            dr.at = i.point()?;
            let to = i.point()?;
            dr.line(to);
        }
        0x21 => {
            let to = i.point()?;
            dr.line(to);
        }
        0x22 | 0x23 => {
            if op == 0x22 {
                dr.at = i.point()?;
            }
            let (dx, dy) = (f64::from(i.u8()? as i8), f64::from(i.u8()? as i8));
            dr.line((dr.at.0 + dx, dr.at.1 + dy));
        }
        0x28..=0x2B => {
            if op == 0x28 {
                dr.text_at = i.point()?;
            }
            if op & 1 != 0 {
                dr.text_at.0 += f64::from(i.u8()?);
            }
            if op >= 0x2A {
                dr.text_at.1 += f64::from(i.u8()?);
            }
            let n = usize::from(i.u8()?);
            let t = i.take(n)?;
            dr.text(t);
        }
        0x2C => {
            let n = usize::from(i.u16()?);
            let d = i.take(n)?;
            if let Some(name) = d.get(2).and_then(|n| d.get(3..3 + usize::from(*n))) {
                let id = u16::from_be_bytes([d[0], d[1]]);
                dr.fonts.insert(id, page(id).decode_without_bom_handling(name).0.into_owned());
            }
        }
        0x24..=0x27 | 0x2D..=0x2F | 0x92..=0x97 | 0x9C..=0x9F | 0xA2..=0xAF => {
            let n = usize::from(i.u16()?);
            i.take(n)?;
        }
        0x30..=0x8F => {
            let (verb, kind, same) = ((op & 7) as u8, usize::from((op >> 4) - 3), op & 8 != 0);
            let s = if same {
                match dr.last[kind].clone() {
                    Some(Shape::Arc(r, ..)) => Some(Shape::Arc(r, i.i16()?, i.i16()?)),
                    None if kind == 3 => {
                        i.u32()?;
                        None
                    }
                    old => old,
                }
            } else {
                Some(match kind {
                    0 => Shape::Rect(i.rect()?),
                    1 => Shape::Round(i.rect()?, dr.oval.0, dr.oval.1),
                    2 => Shape::Oval(i.rect()?),
                    3 => Shape::Arc(i.rect()?, i.i16()?, i.i16()?),
                    4 => Shape::Poly(poly(i)?),
                    _ => Shape::Region(region(i)?.1),
                })
            };
            if let Some(s) = s {
                if verb < 5 && !matches!(&s, Shape::Poly(l) if l.len() < 2) {
                    dr.shape(verb, &s);
                }
                dr.last[kind] = Some(s);
            }
        }
        0x90 | 0x91 | 0x98..=0x9B => bitmap(i, dr, op)?,
        0xA1 => {
            i.u16()?;
            let n = usize::from(i.u16()?);
            i.take(n)?;
        }
        0xFF => return None,
        0xD0..=0xFE | 0x8100..=0xFFFF => {
            let n = i.u32()? as usize;
            let d = i.take(n)?;
            if op == 0x8200 {
                codec(d, dr);
            }
        }
        0x0100..=0x7FFF => {
            i.take(usize::from(op >> 8) * 2)?;
        }
        _ => {}
    }
    Some(())
}

/// Where the drawing begins, when the bytes are one: its version stands right behind the frame.
fn start(b: &[u8]) -> Option<usize> {
    [0usize, 512].into_iter().find(|at| matches!(b.get(at + 10..at + 14), Some([0x00, 0x11, 0x02, 0xFF] | [0x11, 0x01, ..])))
}

pub fn is(b: &[u8]) -> bool {
    start(b).is_some()
}

/// The drawing without the empty bytes of a file.
pub fn plain(b: &[u8]) -> &[u8] {
    start(b).and_then(|at| b.get(at..)).unwrap_or(b)
}

/// The box of a drawing in points: left, top, right, bottom.
pub fn frame(b: &[u8]) -> Option<[i32; 4]> {
    let f = In { d: plain(b), at: 2 }.rect()?;
    Some([f.l as i32, f.t as i32, f.r as i32, f.b as i32])
}

/// The drawing as SVG; None when nothing of it can be read.
pub fn svg(b: &[u8]) -> Option<String> {
    let at = start(b)?;
    let mut i = In { d: b.get(at..)?, at: 2 };
    let frame = i.rect()?;
    let two = i.d.get(10) == Some(&0);
    i.at += if two { 4 } else { 2 };
    // Version 2 says after its head in which units it counts: those of the frame, or finer ones.
    let mut space = frame;
    if two && i.d.get(i.at..i.at + 4) == Some(&[0x0C, 0x00, 0xFF, 0xFE]) {
        let r = In { d: i.d, at: i.at + 14 }.rect()?;
        if r.w() > 0.0 && r.h() > 0.0 {
            space = r;
        }
    }
    if space.w() <= 0.0 || space.h() <= 0.0 {
        return None;
    }
    let mut dr = Draw::new(space);
    while dr.out.len() < MOST {
        if two {
            i.at += i.at & 1;
        }
        let Some(op) = (if two { i.u16() } else { i.u8().map(u16::from) }) else { break };
        if call(op, &mut i, &mut dr).is_none() {
            break;
        }
    }
    if dr.drawn == 0 {
        return None;
    }
    let (w, h) = if frame.w() > 0.0 && frame.h() > 0.0 { (frame.w(), frame.h()) } else { (space.w(), space.h()) };
    let defs = if dr.defs.is_empty() { String::new() } else { format!("<defs>{}</defs>", dr.defs) };
    Some(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}pt\" height=\"{h}pt\" viewBox=\"{} {} {} {}\">{defs}{}</svg>",
        space.l,
        space.t,
        space.w(),
        space.h(),
        dr.out
    ))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn words(v: &[i32]) -> Vec<u8> {
        v.iter().flat_map(|n| (*n as i16).to_be_bytes()).collect()
    }
    /// A drawing of version 2: a frame of 200 × 100 and the calls, each padded to an even length.
    pub(crate) fn file(calls: &[(u16, Vec<u8>)]) -> Vec<u8> {
        let mut b = words(&[0, 0, 0, 100, 200, 0x11, 0x02FF, 0x0C00]);
        b.extend([0xFF; 4]);
        b.extend([0; 20]);
        for (op, d) in calls {
            b.extend(op.to_be_bytes());
            b.extend(d);
            if d.len() % 2 == 1 {
                b.push(0);
            }
        }
        b.extend([0, 0xFF]);
        b
    }

    #[test]
    fn lines_boxes_text_and_regions() {
        let text = [&words(&[50, 20])[..], &[5], b"Caf\x8e!"].concat();
        // An L: rows 10 to 20 from 10 to 30, rows 20 to 30 from 10 to 20.
        let region = words(&[38, 10, 10, 30, 30, 10, 10, 30, 0x7FFF, 20, 20, 30, 0x7FFF, 30, 10, 20, 0x7FFF, 0x7FFF, 0]);
        let b = file(&[
            (0x1A, words(&[0x7FFF, 0, 0])),
            (0x07, words(&[2, 2])),
            (0x20, words(&[10, 10, 10, 60])),
            (0x30, words(&[20, 20, 40, 60])),
            (0x0A, vec![0xAA, 0x55, 0xAA, 0x55, 0xAA, 0x55, 0xAA, 0x55]),
            (0x54, words(&[20, 70, 40, 90])),
            (0x5C, vec![]),
            (0x61, words(&[0, 100, 40, 140, 0, 90])),
            (0x2C, [&words(&[9, 99])[..], &[6], b"Optima"].concat()),
            (0x03, words(&[99])),
            (0x04, vec![3]),
            (0x0D, words(&[18])),
            (0x28, text),
            (0x2B, [&[4u8, 20, 2][..], b"ab"].concat()),
            (0x81, region),
            (0x70, words(&[18, 0, 0, 9, 9, 0, 0, 9, 9])),
        ]);
        let s = svg(&b).unwrap();
        assert!(s.contains("viewBox=\"0 0 200 100\"") && s.contains("M11 11L61 11") && s.contains("stroke-width=\"2\""), "{s}");
        assert!(s.contains("M21 21H59V39H21Z") && s.matches("<ellipse").count() == 2 && s.contains("<pattern id=\"pi0\""), "{s}");
        assert!(s.contains("A20 20 0 0 1 140.000 20.000Z"), "{s}");
        assert!(s.contains("font-family=\"Optima, sans-serif\" font-size=\"18\" font-weight=\"bold\" font-style=\"italic\" fill=\"#7f0000\"") && s.contains(">Café!</text>"), "{s}");
        assert!(s.contains("x=\"24\" y=\"70\""), "{s}");
        assert!(s.contains("M10 10H30V20H10ZM10 20H20V30H10Z"), "{s}");
        roxmltree::Document::parse(&s).unwrap();
        // The same with the empty bytes of a file before it.
        assert_eq!(svg(&[vec![0; 512], b].concat()).unwrap(), s);
    }

    fn shown(b: &[u8]) -> Vec<u8> {
        let s = svg(b).unwrap();
        let at = s.find("href=\"").unwrap() + 6;
        crate::util::parse_data_url(&s[at..at + s[at..].find('"').unwrap()]).unwrap().1
    }

    /// The bytes of a PNG this program made, without the byte before each row.
    fn inside(png: &[u8], row: usize) -> Vec<u8> {
        use std::io::Read;
        let at = png.windows(4).position(|w| w == b"IDAT").unwrap();
        let mut out = Vec::new();
        flate2::read::ZlibDecoder::new(&png[at + 4..]).read_to_end(&mut out).unwrap();
        out.chunks(row + 1).flat_map(|l| l[1..].to_vec()).collect()
    }

    #[test]
    fn pixel_maps() {
        let place = words(&[0, 0, 2, 8, 0, 0, 20, 80, 0]);
        // One bit, two rows of one byte, never packed (a row is short).
        let bits = [&words(&[1, 0, 0, 2, 8])[..], &place, &[0x0F, 0xF0]].concat();
        let (w, k) = ([255u8; 12], [0u8; 12]);
        assert_eq!(inside(&shown(&file(&[(0x98, bits)])), 24), [&w[..], &k, &k, &w].concat());
        // Eight bits with a table, packed: a row of the second colour, then half and half.
        let table = words(&[0, 0, 0, 1, 0, -1, 0, 0, 1, 0, 0, -1]);
        let head = |row: i32, kind: i32, bits: i32, parts: i32| [&words(&[row | 0x8000, 0, 0, 2, 8, 0, kind, 0, 0, 72, 0, 72, 0, 16, bits, parts, 8])[..], &[0u8; 12]].concat();
        let eight = [&head(8, 0, 8, 1)[..], &table, &place, &[2, 0xF9, 1, 4, 0xFD, 0, 0xFD, 1]].concat();
        let out = inside(&shown(&file(&[(0x98, eight)])), 24);
        assert_eq!((&out[..3], &out[24..27], &out[45..48]), (&[0, 0, 255][..], &[255, 0, 0][..], &[0, 0, 255][..]));
        // Sixteen bits in runs of words, and thirty-two in runs of parts.
        let direct = |h: Vec<u8>, rows: &[u8]| [&[0, 0, 0, 0xFF][..], &h, &place, rows].concat();
        let out = inside(&shown(&file(&[(0x9A, direct(head(16, 3, 16, 3), &[3, 0xF9, 0x7C, 0, 3, 0xF9, 0, 0x1F]))])), 24);
        assert_eq!((&out[..3], &out[24..27]), (&[255, 0, 0][..], &[0, 0, 255][..]));
        let row = [6, 0xF9, 0, 0xF9, 128, 0xF9, 64];
        let out = inside(&shown(&file(&[(0x9A, direct(head(32, 4, 32, 3), &[row, row].concat()))])), 24);
        assert_eq!(&out[21..27], &[0, 128, 64, 0, 128, 64]);
    }

    #[test]
    fn a_photo_inside() {
        let jpeg = [0xFF, 0xD8, 0xFF, 0xD9];
        let mut d = words(&[0]);
        for v in [2.0f64, 0.0, 0.0, 0.0, 2.0, 0.0, 10.0, 5.0, 1.0] {
            d.extend(((v * 65536.0) as i32).to_be_bytes());
        }
        d.extend([0u8; 4 + 8 + 2]);
        d.extend(words(&[0, 0, 30, 40]));
        d.extend([0; 8]);
        let mut desc = vec![0u8; 86];
        desc[3] = 86;
        desc[4..8].copy_from_slice(b"jpeg");
        d.extend(desc);
        d.extend(jpeg);
        let b = file(&[(0x8200, [&(d.len() as u32).to_be_bytes()[..], &d].concat())]);
        assert_eq!(shown(&b), jpeg);
        assert!(svg(&b).unwrap().contains("x=\"10\" y=\"5\" width=\"80\" height=\"60\""));
    }

    #[test]
    fn the_first_version_and_damaged_files() {
        // Calls of one byte, without padding.
        let mut b = words(&[0, 0, 0, 50, 50]);
        b.extend([0x11, 1, 0x0E, 0, 0, 0, 205, 0x31]);
        b.extend(words(&[5, 5, 20, 20]));
        b.push(0xFF);
        assert!(svg(&b).unwrap().contains("M5 5H20V20H5Z\" fill=\"#dd0806\""));
        assert!(svg(b"nothing").is_none() && svg(&[]).is_none());
        // Every byte of a good file in turn as something else: read as far as it goes, never a crash.
        let good = file(&[
            (0x98, [&words(&[1, 0, 0, 2, 8])[..], &words(&[0, 0, 2, 8, 0, 0, 20, 80, 0]), &[0x0F, 0xF0]].concat()),
            (0x81, words(&[14, 0, 0, 9, 9, 1, 1])),
            (0x70, words(&[14, 0, 0, 9, 9, 1, 1])),
            (0x2C, words(&[4, 1, 0x7F00])),
            (0x68, words(&[1, 2])),
        ]);
        for at in 0..good.len() {
            for v in [0u8, 1, 0x7F, 0x80, 0xFF] {
                let mut bad = good.clone();
                bad[at] = v;
                let _ = svg(&bad);
            }
            let _ = svg(&good[..at]);
        }
    }
}
