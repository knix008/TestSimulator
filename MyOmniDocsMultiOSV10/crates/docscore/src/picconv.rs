//! Pictures a web view cannot show, turned into some that it can: drawings recorded as calls (WMF,
//! EMF) become SVG, scans (TIFF) and old bitmaps (PCX) become PNG, and a PostScript picture its
//! preview, or a box that says what it is. The documents keep the file itself beside this.

use crate::util::{data_url, html_escape};
use std::fmt::Write as _;
use std::io::{Cursor, Write as _};

/// What to show for a picture file, with a name for it; nothing when the file can be shown as it is.
pub fn shown(bytes: &[u8], name: &str) -> Option<(Vec<u8>, String)> {
    let stem = name.rsplit_once('.').map_or(name, |(s, _)| s);
    let svg = |s: String| (s.into_bytes(), format!("{stem}.svg"));
    let png = |b: Vec<u8>| (b, format!("{stem}.png"));
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match bytes {
        [0xd7, 0xcd, 0xc6, 0x9a, ..] => wmf(bytes).map(svg),
        [0x01 | 0x02, 0x00, 0x09, 0x00, ..] => wmf(bytes).map(svg),
        [0x01, 0x00, 0x00, 0x00, ..] if bytes.get(40..44) == Some(b" EMF") => emf(bytes).map(svg),
        [b'I', b'I', 0x2a, 0x00, ..] | [b'M', b'M', 0x00, 0x2a, ..] => tiff(bytes).map(png),
        // (Plain pixels: many times the size of the same as PNG.)
        [b'B', b'M', ..] if bytes.len() > 40_000 => bmp(bytes).map(png),
        [0x0a, 0x00..=0x05, 0x01, ..] => pcx(bytes).map(png),
        [0xc5, 0xd0, 0xd3, 0xc6, ..] => {
            let part = |at: usize| bytes.get(u32_at(bytes, at)? as usize..)?.get(..u32_at(bytes, at + 4)? as usize).filter(|p| !p.is_empty());
            part(12).and_then(wmf).map(svg).or_else(|| part(20).and_then(tiff).map(png)).or_else(|| part(4).map(|p| svg(postscript(p))))
        }
        [b'%', b'!', ..] => Some(svg(postscript(bytes))),
        // (Packed ones, as other programs put them into their files.)
        [0x1f, 0x8b, ..] if matches!(ext.as_str(), "wmz" | "emz" | "wmf" | "emf" | "svgz") => {
            let mut plain = Vec::new();
            std::io::Read::read_to_end(&mut std::io::Read::take(flate2::read::GzDecoder::new(bytes), 200 << 20), &mut plain).ok()?;
            shown(&plain, &format!("{stem}.{}", if ext == "svgz" { "svg" } else { "wmf" })).or_else(|| (ext == "svgz").then(|| (plain, format!("{stem}.svg"))))
        }
        // (A bitmap without its file header.)
        [0x28, 0x00, 0x00, 0x00, ..] => bitmap_file(bytes).map(|b| (b, format!("{stem}.bmp"))),
        _ => None,
    }
}

fn u16_at(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?))
}
fn i16_at(b: &[u8], at: usize) -> f64 {
    u16_at(b, at).map_or(0.0, |v| f64::from(v as i16))
}
fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}
fn i32_at(b: &[u8], at: usize) -> f64 {
    u32_at(b, at).map_or(0.0, |v| f64::from(v as i32))
}
fn f32_at(b: &[u8], at: usize) -> f64 {
    u32_at(b, at).map_or(0.0, |v| f64::from(f32::from_bits(v)))
}

/// A bitmap as the system keeps one in memory, with the header of a file before it.
pub fn bitmap_file(dib: &[u8]) -> Option<Vec<u8>> {
    let head = u32_at(dib, 0)? as usize;
    let (bits, used, pack) = if head == 12 { (u16_at(dib, 10)?, 0, 0) } else { (u16_at(dib, 14)?, u32_at(dib, 32)? as usize, u32_at(dib, 16)?) };
    if !(12..=200).contains(&head) || !matches!(bits, 1 | 2 | 4 | 8 | 16 | 24 | 32) {
        return None;
    }
    let colors = if used > 0 && used <= 256 { used } else if bits <= 8 { 1 << bits } else { 0 };
    let start = 14 + head + colors * if head == 12 { 3 } else { 4 } + if pack == 3 && head == 40 { 12 } else { 0 };
    if start - 14 > dib.len() {
        return None;
    }
    let mut out = b"BM".to_vec();
    out.extend(((14 + dib.len()) as u32).to_le_bytes());
    out.extend([0; 4]);
    out.extend((start as u32).to_le_bytes());
    out.extend(dib);
    Some(out)
}

/// A PNG file. `kind` 0 grey, 2 red-green-blue, 6 with transparency; a byte for each.
pub fn png(w: usize, h: usize, kind: u8, data: &[u8]) -> Option<Vec<u8>> {
    let row = w * match kind { 0 => 1, 2 => 3, _ => 4 };
    if w == 0 || h == 0 || data.len() < row * h {
        return None;
    }
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::new(4));
    for line in data.chunks_exact(row).take(h) {
        z.write_all(&[0]).ok()?;
        z.write_all(line).ok()?;
    }
    let packed = z.finish().ok()?;
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut chunk = |name: &[u8; 4], body: &[u8]| {
        out.extend((body.len() as u32).to_be_bytes());
        let mut sum = flate2::Crc::new();
        sum.update(name);
        sum.update(body);
        out.extend(name);
        out.extend(body);
        out.extend(sum.sum().to_be_bytes());
    };
    let mut head = (w as u32).to_be_bytes().to_vec();
    head.extend((h as u32).to_be_bytes());
    head.extend([8, kind, 0, 0, 0]);
    chunk(b"IHDR", &head);
    chunk(b"IDAT", &packed);
    chunk(b"IEND", &[]);
    Some(out)
}

/// An unpacked bitmap file.
pub fn bmp(b: &[u8]) -> Option<Vec<u8>> {
    let (start, head, w, h) = (u32_at(b, 10)? as usize, u32_at(b, 14)? as usize, i32_at(b, 18), i32_at(b, 22));
    let bits = u16_at(b, 28)? as usize;
    if head < 40 || u32_at(b, 30)? != 0 || !(1.0..=30000.0).contains(&w) || !(1.0..=30000.0).contains(&h.abs()) || !matches!(bits, 1 | 4 | 8 | 24 | 32) {
        return None;
    }
    let (w, down, h) = (w as usize, h < 0.0, h.abs() as usize);
    let row = (w * bits).div_ceil(32) * 4;
    let data = b.get(start..).filter(|d| d.len() >= row * h)?;
    let map = b.get(14 + head..start).unwrap_or(&[]);
    let gray = bits <= 8 && map.chunks_exact(4).all(|c| c[0] == c[1] && c[1] == c[2]);
    let mut out = Vec::with_capacity(w * h * if gray { 1 } else { 3 });
    for y in 0..h {
        let line = &data[row * if down { y } else { h - 1 - y }..][..row];
        match bits {
            24 => line.chunks_exact(3).take(w).for_each(|p| out.extend([p[2], p[1], p[0]])),
            32 => line.chunks_exact(4).take(w).for_each(|p| out.extend([p[2], p[1], p[0]])),
            _ => {
                for x in 0..w {
                    let at = x * bits;
                    let v = (line[at / 8] >> (8 - bits - at % 8)) as usize & ((1 << bits) - 1);
                    let c = map.get(v * 4..v * 4 + 3).unwrap_or(&[0, 0, 0]);
                    if gray { out.push(c[0]) } else { out.extend([c[2], c[1], c[0]]) }
                }
            }
        }
    }
    png(w, h, if gray { 0 } else { 2 }, &out)
}

/// What the decoder does not know, said another way: "all rows in one strip" by a number without an
/// end, and colours by number (read as greys; true: the numbers stand for colours).
fn plain_tiff(bytes: &[u8]) -> (std::borrow::Cow<'_, [u8]>, bool) {
    let big = bytes.first() == Some(&b'M');
    let n = |at: usize, len: usize| bytes.get(at..at + len).map(|b| b.iter().enumerate().fold(0u32, |v, (i, x)| if big { v << 8 | u32::from(*x) } else { v | u32::from(*x) << (8 * i) }));
    let dir = n(4, 4).unwrap_or(0) as usize;
    let entries = n(dir, 2).unwrap_or(0) as usize;
    let entry = |tag: u32| (0..entries).map(|i| dir + 2 + i * 12).find(|at| n(*at, 2) == Some(tag));
    let value = |at: usize| if n(at + 2, 2) == Some(3) { n(at + 8, 2) } else { n(at + 8, 4) }.unwrap_or(0);
    let mut out = std::borrow::Cow::Borrowed(bytes);
    if let (Some(height), Some(rows)) = (entry(257).map(value), entry(278)) {
        if n(rows + 2, 2) == Some(4) && value(rows) > height {
            out.to_mut()[rows + 8..rows + 12].copy_from_slice(&if big { height.to_be_bytes() } else { height.to_le_bytes() });
        }
    }
    let numbered = entry(262).filter(|at| value(*at) == 3);
    if let Some(at) = numbered {
        out.to_mut()[at + 8..at + 10].copy_from_slice(&if big { 1u16.to_be_bytes() } else { 1u16.to_le_bytes() });
    }
    (out, numbered.is_some())
}

fn tiff(bytes: &[u8]) -> Option<Vec<u8>> {
    use tiff::decoder::{Decoder, DecodingResult, Limits};
    use tiff::ColorType;
    let mut limits = Limits::default();
    limits.decoding_buffer_size = 400 << 20;
    let (bytes, numbered) = plain_tiff(bytes);
    let mut d = Decoder::new(Cursor::new(&bytes[..])).ok()?.with_limits(limits);
    let (w, h) = d.dimensions().ok()?;
    let (w, h) = (w as usize, h as usize);
    let kind = d.colortype().ok()?;
    let map = d.get_tag_u16_vec(tiff::tags::Tag::ColorMap).ok();
    let white_is_zero = d.get_tag_u32(tiff::tags::Tag::PhotometricInterpretation).ok() == Some(0);
    let data: Vec<u8> = match d.read_image().ok()? {
        DecodingResult::U8(v) => v,
        DecodingResult::U16(v) => v.into_iter().map(|v| (v >> 8) as u8).collect(),
        DecodingResult::F32(v) => v.into_iter().map(|v| (v.clamp(0.0, 1.0) * 255.0) as u8).collect(),
        _ => return None,
    };
    let (bits, parts) = match kind {
        ColorType::Gray(b) => (b.min(8) as usize, 1),
        ColorType::GrayA(_) => (8, 2),
        ColorType::RGB(_) | ColorType::YCbCr(_) | ColorType::Lab(_) => (8, 3),
        ColorType::RGBA(_) | ColorType::CMYK(_) => (8, 4),
        ColorType::CMYKA(_) => (8, 5),
        ColorType::Multiband { num_samples, .. } => (8, num_samples as usize),
        _ => return None,
    };
    let row = (w * parts * bits).div_ceil(8);
    if data.len() < row * h {
        return None;
    }
    let mut out = Vec::with_capacity(w * h * 4);
    let top = (1u32 << bits) - 1;
    let gray_is_flipped = white_is_zero && bits < 8;
    for line in data.chunks_exact(row).take(h) {
        for x in 0..w {
            if parts == 1 {
                let at = x * bits;
                let v = u32::from(line[at / 8]) >> (8 - bits - at % 8) & top;
                match &map {
                    Some(map) if numbered => {
                        let n = map.len() / 3;
                        let c = |k: usize| map.get(k * n + v as usize).map_or(0, |c| (c >> 8) as u8);
                        out.extend([c(0), c(1), c(2), 255]);
                    }
                    _ => {
                        let g = (v * 255 / top) as u8;
                        let g = if gray_is_flipped { 255 - g } else { g };
                        out.extend([g, g, g, 255]);
                    }
                }
                continue;
            }
            let p = &line[x * parts..(x + 1) * parts];
            match kind {
                ColorType::GrayA(_) => out.extend([p[0], p[0], p[0], p[1]]),
                ColorType::RGBA(_) => out.extend(p),
                ColorType::CMYK(_) | ColorType::CMYKA(_) => {
                    let ink = |k: usize| (u32::from(255 - p[k]) * u32::from(255 - p[3]) / 255) as u8;
                    out.extend([ink(0), ink(1), ink(2), 255]);
                }
                _ if parts >= 3 => out.extend([p[0], p[1], p[2], 255]),
                _ => out.extend([p[0], p[0], p[0], 255]),
            }
        }
    }
    png(w, h, 6, &out)
}

fn pcx(b: &[u8]) -> Option<Vec<u8>> {
    let (version, bits, planes, row) = (b[1], *b.get(3)? as usize, *b.get(65)? as usize, u16_at(b, 66)? as usize);
    let (w, h) = ((i16_at(b, 8) - i16_at(b, 4)) as usize + 1, (i16_at(b, 10) - i16_at(b, 6)) as usize + 1);
    if !matches!(bits, 1 | 2 | 4 | 8) || !(1..=4).contains(&planes) || w > 20000 || h > 20000 || row * 8 < w * bits {
        return None;
    }
    let (want, mut data, mut at) = (row * planes * h, Vec::new(), 128);
    while data.len() < want {
        let Some(&v) = b.get(at) else { break };
        at += 1;
        if v >= 0xc0 {
            let n = (v & 0x3f) as usize;
            data.extend(std::iter::repeat_n(b.get(at).copied().unwrap_or(0), n));
            at += 1;
        } else {
            data.push(v);
        }
    }
    data.resize(want, 0);
    let far = b.len().checked_sub(769).filter(|p| b[*p] == 12 && version == 5).map(|p| &b[p + 1..]);
    let color = |v: usize| -> [u8; 3] {
        if bits * planes == 1 {
            return [if v == 1 { 255 } else { 0 }; 3];
        }
        let map = if bits == 8 { far } else { b.get(16..64) };
        match map.and_then(|m| m.get(v * 3..v * 3 + 3)) {
            Some(c) => [c[0], c[1], c[2]],
            None => [v as u8; 3],
        }
    };
    let mut out = Vec::with_capacity(w * h * 3);
    for y in 0..h {
        let line = &data[y * row * planes..(y + 1) * row * planes];
        for x in 0..w {
            if bits == 8 && planes >= 3 {
                out.extend([line[x], line[row + x], line[row * 2 + x]]);
                continue;
            }
            let at = x * bits;
            let v = (0..planes).fold(0, |v, p| v | ((line[p * row + at / 8] as usize >> (8 - bits - at % 8)) & ((1 << bits) - 1)) << (p * bits));
            out.extend(color(v));
        }
    }
    png(w, h, 2, &out)
}

/// A box of the size a PostScript picture says it has, with its title.
fn postscript(b: &[u8]) -> String {
    let head = String::from_utf8_lossy(&b[..b.len().min(20000)]).replace('\r', "\n");
    let after = |key: &str| head.lines().find_map(|l| l.strip_prefix(key)).map(str::trim);
    let side: Vec<f64> = after("%%BoundingBox:").unwrap_or("").split_whitespace().filter_map(|v| v.parse().ok()).collect();
    let (w, h) = match side[..] {
        [x0, y0, x1, y1] if x1 > x0 && y1 > y0 => (x1 - x0, y1 - y0),
        _ => (200.0, 120.0),
    };
    let title = after("%%Title:").unwrap_or("").trim_matches(['(', ')']);
    let label: String = if title.is_empty() { "EPS".into() } else { format!("EPS · {}", title.chars().take(40).collect::<String>()) };
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{w}pt" height="{h}pt" viewBox="0 0 {w} {h}"><rect x="0.5" y="0.5" width="{}" height="{}" fill="#f7f7f7" stroke="#a0a0a0"/><text x="{}" y="{}" font-family="sans-serif" font-size="{}" fill="#505050" text-anchor="middle">{}</text></svg>"##,
        w - 1.0,
        h - 1.0,
        w / 2.0,
        h / 2.0,
        (h / 6.0).clamp(4.0, 12.0),
        html_escape(&label)
    )
}

// ---- Recorded drawings ----

type Point = [f64; 2];

#[derive(Clone)]
enum Tool {
    Pen { color: String, width: f64, dash: &'static str, cap: &'static str, join: &'static str },
    Brush(String),
    Font { height: f64, width: f64, turn: f64, bold: bool, italic: bool, under: bool, strike: bool, face: String, set: u8 },
    Other,
}

#[derive(Clone)]
struct State {
    pen: Tool,
    brush: Tool,
    font: Tool,
    ink: String,
    paper: String,
    solid_back: bool,
    align: u32,
    winding: bool,
    win: [f64; 4],
    view: [f64; 4],
    world: [f64; 6],
    at: Point,
    spacing: f64,
    /// What may be drawn on: a box, holes in it, an outline.
    clip: Option<[f64; 4]>,
    holes: Vec<[f64; 4]>,
    clip_path: String,
}

struct Canvas {
    s: State,
    saved: Vec<State>,
    tools: Vec<Option<Tool>>,
    out: String,
    defs: String,
    /// The clip the open group has, and its number.
    open: Option<String>,
    clips: Vec<String>,
    pictures: usize,
    path: Option<String>,
    done: String,
    marks: usize,
}

fn nice(v: f64) -> f64 {
    let v = (v * 100.0).round() / 100.0;
    if v.is_finite() { if v == 0.0 { 0.0 } else { v } } else { 0.0 }
}

const UNIT: [f64; 6] = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

impl Canvas {
    fn new() -> Self {
        let pen = Tool::Pen { color: "#000000".into(), width: 0.0, dash: "", cap: "round", join: "round" };
        let font = Tool::Font { height: 0.0, width: 0.0, turn: 0.0, bold: false, italic: false, under: false, strike: false, face: String::new(), set: 0 };
        let s = State {
            pen,
            brush: Tool::Brush("#ffffff".into()),
            font,
            ink: "#000000".into(),
            paper: "#ffffff".into(),
            solid_back: true,
            align: 0,
            winding: false,
            win: [0.0, 0.0, 1.0, 1.0],
            view: [0.0, 0.0, 1.0, 1.0],
            world: UNIT,
            at: [0.0, 0.0],
            spacing: 0.0,
            clip: None,
            holes: Vec::new(),
            clip_path: String::new(),
        };
        Canvas { s, saved: Vec::new(), tools: Vec::new(), out: String::new(), defs: String::new(), open: None, clips: Vec::new(), pictures: 0, path: None, done: String::new(), marks: 0 }
    }
    fn scale(&self) -> (f64, f64) {
        let part = |a: f64, b: f64| if b == 0.0 { 1.0 } else { a / b };
        (part(self.s.view[2], self.s.win[2]), part(self.s.view[3], self.s.win[3]))
    }
    fn map(&self, p: Point) -> Point {
        let w = &self.s.world;
        let q = [p[0] * w[0] + p[1] * w[2] + w[4], p[0] * w[1] + p[1] * w[3] + w[5]];
        let (sx, sy) = self.scale();
        [(q[0] - self.s.win[0]) * sx + self.s.view[0], (q[1] - self.s.win[1]) * sy + self.s.view[1]]
    }
    /// How much longer a length gets.
    fn grow(&self) -> f64 {
        let w = &self.s.world;
        let (sx, sy) = self.scale();
        (sx * sy * (w[0] * w[3] - w[1] * w[2])).abs().sqrt()
    }
    fn say(&self, p: Point) -> String {
        let q = self.map(p);
        format!("{} {}", nice(q[0]), nice(q[1]))
    }
    fn mapped(&self, x0: f64, y0: f64, x1: f64, y1: f64) -> [f64; 4] {
        let (a, b) = (self.map([x0, y0]), self.map([x1, y1]));
        [a[0].min(b[0]), a[1].min(b[1]), a[0].max(b[0]), a[1].max(b[1])]
    }

    /// The marks that cut an element, for the clip now in force.
    fn cut(&mut self) -> String {
        if self.s.clip.is_none() && self.s.holes.is_empty() && self.s.clip_path.is_empty() {
            return String::new();
        }
        let mut body = String::new();
        let [x0, y0, x1, y1] = self.s.clip.unwrap_or([-1e5, -1e5, 1e5, 1e5]);
        let _ = write!(body, r##"<rect x="{}" y="{}" width="{}" height="{}" fill="#fff"/>"##, nice(x0), nice(y0), nice((x1 - x0).max(0.0)), nice((y1 - y0).max(0.0)));
        for h in self.s.holes.iter().filter(|h| h[0] < x1 && h[2] > x0 && h[1] < y1 && h[3] > y0) {
            let _ = write!(body, r#"<rect x="{}" y="{}" width="{}" height="{}"/>"#, nice(h[0]), nice(h[1]), nice(h[2] - h[0]), nice(h[3] - h[1]));
        }
        let plain = !body.contains("/><rect");
        let kind = if plain { "clipPath" } else { "mask" };
        let key = format!("{kind}{body}{}", self.s.clip_path);
        let n = self.clips.iter().position(|c| *c == key).unwrap_or_else(|| {
            let n = self.clips.len();
            let mut outer = String::new();
            if !self.s.clip_path.is_empty() {
                let _ = write!(self.defs, r#"<clipPath id="p{n}"><path d="{}"/></clipPath>"#, self.s.clip_path);
                outer = format!(r#" clip-path="url(#p{n})""#);
            }
            let size = if plain { "" } else { r#" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000""# };
            if !plain && !outer.is_empty() {
                let _ = write!(self.defs, r#"<mask id="c{n}"{size}><g{outer}>{body}</g></mask>"#);
            } else {
                let _ = write!(self.defs, r#"<{kind} id="c{n}"{size}{outer}>{body}</{kind}>"#);
            }
            self.clips.push(key);
            n
        });
        if plain { format!(r#" clip-path="url(#c{n})""#) } else { format!(r#" mask="url(#c{n})""#) }
    }
    fn close(&mut self) {
        if self.open.take().is_some_and(|c| !c.is_empty()) {
            self.out.push_str("</g>");
        }
    }
    fn put(&mut self, mark: &str) {
        self.marks += 1;
        if self.out.len() > 60 << 20 {
            return;
        }
        let cut = self.cut();
        if self.open.as_ref() != Some(&cut) {
            self.close();
            if !cut.is_empty() {
                let _ = write!(self.out, "<g{cut}>");
            }
            self.open = Some(cut);
        }
        self.out.push_str(mark);
    }
    fn stroke(&self) -> String {
        let Tool::Pen { color, width, dash, cap, join } = &self.s.pen else { return r#" stroke="none""#.into() };
        if color.is_empty() {
            return r#" stroke="none""#.into();
        }
        let wide = width * self.grow();
        let mut out = format!(r#" stroke="{color}""#);
        let thin = wide <= 0.0;
        let _ = if thin { write!(out, r#" vector-effect="non-scaling-stroke""#) } else { write!(out, r#" stroke-width="{}""#, nice(wide).max(0.01)) };
        if !dash.is_empty() {
            let one = if thin { 1.0 } else { wide };
            let runs: Vec<String> = dash.split(' ').filter_map(|d| d.parse::<f64>().ok()).map(|d| nice(d * one).to_string()).collect();
            let _ = write!(out, r#" stroke-dasharray="{}""#, runs.join(" "));
        }
        let _ = write!(out, r#" stroke-linecap="{cap}" stroke-linejoin="{join}""#);
        out
    }
    fn fill(&self) -> String {
        match &self.s.brush {
            Tool::Brush(c) if !c.is_empty() => format!(r#" fill="{c}"{}"#, if self.s.winding { "" } else { r#" fill-rule="evenodd""# }),
            _ => r#" fill="none""#.into(),
        }
    }
    /// An outline, drawn with the pen and the brush, or added to the path being gathered.
    fn shape(&mut self, d: &str, filled: bool, lined: bool) {
        if d.is_empty() {
            return;
        }
        if let Some(path) = &mut self.path {
            path.push_str(d);
            return;
        }
        let fill = if filled { self.fill() } else { r#" fill="none""#.into() };
        let line = if lined { self.stroke() } else { String::new() };
        if fill.contains("none") && (line.is_empty() || line.contains("none")) {
            return;
        }
        self.put(&format!(r#"<path d="{d}"{fill}{line}/>"#));
    }
    fn poly(&self, pts: &[Point], close: bool) -> String {
        let mut d = String::new();
        for (i, p) in pts.iter().enumerate() {
            d.push(if i == 0 { 'M' } else { 'L' });
            d.push_str(&self.say(*p));
        }
        if close && !pts.is_empty() {
            d.push('Z');
        }
        d
    }
    fn curves(&self, pts: &[Point], go_on: bool) -> String {
        let mut d = String::new();
        let rest = if go_on { pts } else { pts.split_first().map(|(p, r)| { let _ = write!(d, "M{}", self.say(*p)); r }).unwrap_or(&[]) };
        for c in rest.chunks_exact(3) {
            let _ = write!(d, "C{} {} {}", self.say(c[0]), self.say(c[1]), self.say(c[2]));
        }
        d
    }
    /// A part of an ellipse in a box, against the clock from one direction to another.
    fn arc(&self, [x0, y0, x1, y1]: [f64; 4], from: f64, sweep: f64, start: char) -> String {
        let (cx, cy, rx, ry) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0, (x1 - x0) / 2.0, (y1 - y0) / 2.0);
        let steps = ((sweep.abs() / std::f64::consts::FRAC_PI_2).ceil() as usize).max(1);
        let step = sweep / steps as f64;
        let k = 4.0 / 3.0 * (step / 4.0).tan();
        let on = |a: f64| [cx + rx * a.cos(), cy - ry * a.sin()];
        let mut d = format!("{start}{}", self.say(on(from)));
        for i in 0..steps {
            let (a, b) = (from + step * i as f64, from + step * (i + 1) as f64);
            let (p, q) = (on(a), on(b));
            let c1 = [p[0] - rx * k * a.sin(), p[1] - ry * k * a.cos()];
            let c2 = [q[0] + rx * k * b.sin(), q[1] + ry * k * b.cos()];
            let _ = write!(d, "C{} {} {}", self.say(c1), self.say(c2), self.say(q));
        }
        d
    }
    fn part_of_ellipse(&mut self, r: [f64; 4], a: Point, b: Point, kind: u8) {
        let (cx, cy) = ((r[0] + r[2]) / 2.0, (r[1] + r[3]) / 2.0);
        let (rx, ry) = ((r[2] - r[0]).abs().max(1e-6), (r[3] - r[1]).abs().max(1e-6));
        let dir = |p: Point| (-(p[1] - cy) / ry).atan2((p[0] - cx) / rx);
        let (from, mut sweep) = (dir(a), dir(b) - dir(a));
        if sweep <= 0.0 {
            sweep += std::f64::consts::TAU;
        }
        let mut d = self.arc(r, from, sweep, 'M');
        if kind == 1 {
            let _ = write!(d, "L{}", self.say([cx, cy]));
        }
        if kind > 0 {
            d.push('Z');
        }
        self.shape(&d, kind > 0, true);
    }
    fn round_rect(&mut self, r: [f64; 4], w: f64, h: f64) {
        use std::f64::consts::{FRAC_PI_2, PI};
        let (w, h) = (w.abs().min((r[2] - r[0]).abs()), h.abs().min((r[3] - r[1]).abs()));
        let (x0, x1, y0, y1) = (r[0].min(r[2]), r[0].max(r[2]), r[1].min(r[3]), r[1].max(r[3]));
        let d = [
            self.arc([x1 - w, y0, x1, y0 + h], 0.0, FRAC_PI_2, 'M'),
            self.arc([x0, y0, x0 + w, y0 + h], FRAC_PI_2, FRAC_PI_2, 'L'),
            self.arc([x0, y1 - h, x0 + w, y1], PI, FRAC_PI_2, 'L'),
            self.arc([x1 - w, y1 - h, x1, y1], PI + FRAC_PI_2, FRAC_PI_2, 'L'),
            "Z".into(),
        ]
        .concat();
        self.shape(&d, true, true);
    }
    fn clip_in(&mut self, r: [f64; 4]) {
        let c = self.s.clip.unwrap_or([-1e5, -1e5, 1e5, 1e5]);
        self.s.clip = Some([c[0].max(r[0]), c[1].max(r[1]), c[2].min(r[2]), c[3].min(r[3])]);
    }
    fn clip_out(&mut self, r: [f64; 4]) {
        if !self.s.holes.contains(&r) && self.s.holes.len() < 4000 {
            self.s.holes.push(r);
        }
    }
    fn unclip(&mut self) {
        self.s.clip = None;
        self.s.holes.clear();
        self.s.clip_path.clear();
    }
    fn restore(&mut self, n: i32) {
        let keep = if n < 0 { self.saved.len().checked_sub(n.unsigned_abs() as usize) } else { Some(n.max(1) as usize - 1) };
        if let Some(keep) = keep.filter(|k| *k < self.saved.len()) {
            self.saved.truncate(keep + 1);
            self.s = self.saved.pop().unwrap_or_else(|| self.s.clone());
        }
    }
    fn select(&mut self, tool: Tool) {
        match tool {
            Tool::Pen { .. } => self.s.pen = tool,
            Tool::Brush(_) => self.s.brush = tool,
            Tool::Font { .. } => self.s.font = tool,
            Tool::Other => {}
        }
    }
    /// A tool the system always has.
    fn stock(&mut self, n: u32) {
        let pen = |c: &str| Tool::Pen { color: c.into(), width: 0.0, dash: "", cap: "round", join: "round" };
        let tool = match n {
            0 => Tool::Brush("#ffffff".into()),
            1 => Tool::Brush("#c0c0c0".into()),
            2 => Tool::Brush("#808080".into()),
            3 => Tool::Brush("#404040".into()),
            4 => Tool::Brush("#000000".into()),
            5 => Tool::Brush(String::new()),
            6 => pen("#ffffff"),
            7 => pen("#000000"),
            8 => pen(""),
            _ => return,
        };
        self.select(tool);
    }
    fn make(&mut self, at: Option<usize>, tool: Tool) {
        let at = at.unwrap_or_else(|| self.tools.iter().position(Option::is_none).unwrap_or(self.tools.len())).min(1 << 16);
        if at >= self.tools.len() {
            self.tools.resize(at + 1, None);
        }
        self.tools[at] = Some(tool);
    }
    /// A brush of lines: which way they run, and their colour.
    fn hatch(&mut self, kind: u32, ink: &str) -> String {
        let d = match kind {
            0 => "M0 4H8",
            1 => "M4 0V8",
            2 => "M0 0L8 8",
            3 => "M0 8L8 0",
            4 => "M0 4H8M4 0V8",
            _ => "M0 0L8 8M0 8L8 0",
        };
        let id = format!("h{kind}{}", ink.trim_start_matches('#'));
        if !self.defs.contains(&format!("\"{id}\"")) {
            let k = nice((self.s.view[2].abs() / 600.0).max(0.1));
            let _ = write!(self.defs, r#"<pattern id="{id}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="scale({k})"><path d="{d}" stroke="{ink}" fill="none"/></pattern>"#);
        }
        format!("url(#{id})")
    }
    /// A raster operation as a way to mix a picture with what is under it.
    fn picture(&mut self, dib: &[u8], to: [f64; 4], from: Option<[f64; 4]>, whole: (f64, f64), op: u32) {
        let mix = match op {
            0x0088_00c6 => "multiply",
            0x00ee_0086 | 0x00bb_0226 => "screen",
            0x0066_0046 => "difference",
            0x0055_0009 | 0x00aa_0029 => return,
            _ => "",
        };
        let Some(file) = bitmap_file(dib) else { return };
        self.pictures += 1;
        if self.pictures > 3000 {
            return;
        }
        let (a, b) = (self.map([to[0], to[1]]), self.map([to[2], to[3]]));
        let (x, y, w, h) = (a[0].min(b[0]), a[1].min(b[1]), (b[0] - a[0]).abs(), (b[1] - a[1]).abs());
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        let href = data_url(&file, "part.bmp");
        let (fx, fy) = (b[0] < a[0], b[1] < a[1]);
        let turn = if fx || fy { format!(r#" transform="translate({} {}) scale({} {})""#, if fx { nice(2.0 * x + w) } else { 0.0 }, if fy { nice(2.0 * y + h) } else { 0.0 }, if fx { -1 } else { 1 }, if fy { -1 } else { 1 }) } else { String::new() };
        let style = if mix.is_empty() { String::new() } else { format!(r#" style="mix-blend-mode:{mix}""#) };
        let image = |x: f64, y: f64, w: f64, h: f64, more: &str| format!(r#"<image x="{}" y="{}" width="{}" height="{}" preserveAspectRatio="none" href="{href}"{more}/>"#, nice(x), nice(y), nice(w), nice(h));
        let part = from.filter(|f| f[2] > 0.0 && f[3] > 0.0 && (f[0] > 0.5 || f[1] > 0.5 || f[2] < whole.0 - 0.5 || f[3] < whole.1 - 0.5));
        let mark = match part {
            Some(f) => format!(
                r#"<svg x="{}" y="{}" width="{}" height="{}" viewBox="{} {} {} {}" preserveAspectRatio="none"{style}>{}</svg>"#,
                nice(x),
                nice(y),
                nice(w),
                nice(h),
                nice(f[0]),
                nice(f[1]),
                nice(f[2]),
                nice(f[3]),
                image(0.0, 0.0, whole.0, whole.1, "")
            ),
            None => image(x, y, w, h, &format!("{turn}{style}")),
        };
        if mix.is_empty() {
            self.put(&mark);
        } else {
            // (Mixing works only outside a cut group.)
            let cut = self.cut();
            self.close();
            self.marks += 1;
            let _ = if cut.is_empty() { write!(self.out, "{mark}") } else { write!(self.out, "<g{cut}{style}>{}</g>", mark.replace(&style, "")) };
        }
    }
    /// Letters at a place, with the widths they were given.
    fn text(&mut self, text: &str, at: Point, dx: &[f64], opaque: Option<[f64; 4]>) {
        if let Some(r) = opaque {
            let [x0, y0, x1, y1] = self.mapped(r[0], r[1], r[2], r[3]);
            let mark = format!(r#"<rect x="{}" y="{}" width="{}" height="{}" fill="{}"/>"#, nice(x0), nice(y0), nice(x1 - x0), nice(y1 - y0), self.s.paper);
            self.put(&mark);
        }
        let Tool::Font { height, width, turn, bold, italic, under, strike, face, .. } = self.s.font.clone() else { return };
        let shown: String = text.trim_end_matches(['\0', '\r', '\n']).into();
        if shown.trim().is_empty() && !under {
            return;
        }
        let (sx, sy) = self.scale();
        let w = &self.s.world;
        let (gx, gy) = (sx.abs() * w[0].hypot(w[1]), sy.abs() * w[2].hypot(w[3]));
        // (A positive height is that of the whole line, a negative one that of the letters.)
        let size = match height {
            h if h < 0.0 => -h * gy,
            h if h > 0.0 => h * gy / 1.2,
            _ => 12.0 * gy.max(0.01),
        };
        let from = if self.s.align & 1 == 1 { self.s.at } else { at };
        let p = self.map(from);
        let total: f64 = dx.iter().sum::<f64>() * gx;
        let anchor = match self.s.align & 6 {
            6 => "middle",
            2 => "end",
            _ => "start",
        };
        let down = match self.s.align & 24 {
            24 => 0.0,
            8 => -0.2 * size,
            _ => 0.86 * size,
        };
        let mut mark = format!(r#"<text font-size="{}" fill="{}""#, nice(size), self.s.ink);
        if !face.is_empty() {
            let _ = write!(mark, r#" font-family="{}, sans-serif""#, html_escape(&format!("'{}'", face.replace('\'', ""))));
        }
        if bold {
            mark.push_str(r#" font-weight="bold""#);
        }
        if italic {
            mark.push_str(r#" font-style="italic""#);
        }
        if under || strike {
            let _ = write!(mark, r#" text-decoration="{}{}""#, if under { "underline " } else { "" }, if strike { "line-through" } else { "" });
        }
        let angle = -turn - w[1].atan2(w[0]).to_degrees() * if sy < 0.0 { 1.0 } else { -1.0 };
        let count = shown.chars().count();
        let spot = |x: f64| format!(r#" transform="translate({} {}){}""#, nice(x), nice(p[1]), if angle.abs() > 0.05 { format!(" rotate({})", nice(angle)) } else { String::new() });
        if total > 0.0 && dx.len() >= count && count > 1 {
            // Every letter where it was measured to stand.
            let shift = match anchor { "middle" => -total / 2.0, "end" => -total, _ => 0.0 };
            let mut x = shift;
            let xs: Vec<String> = dx.iter().take(count).map(|d| { let s = nice(x).to_string(); x += d * gx; s }).collect();
            let _ = write!(mark, r#"{} x="{}" y="{}""#, spot(p[0]), xs.join(" "), nice(down));
        } else {
            let _ = write!(mark, r#"{} y="{}" text-anchor="{anchor}""#, spot(p[0]), nice(down));
            if width > 0.0 && size > 0.0 && count > 0 && shown.is_ascii() {
                let _ = write!(mark, r#" textLength="{}" lengthAdjust="spacingAndGlyphs""#, nice(width * gx * count as f64));
            }
        }
        let _ = write!(mark, r#" xml:space="preserve">{}</text>"#, html_escape(&shown));
        self.put(&mark);
        if self.s.align & 1 == 1 {
            let wide = if dx.is_empty() { size * 0.5 * count as f64 / gx.max(1e-9) } else { dx.iter().sum() };
            self.s.at[0] += wide;
        }
    }
    fn finish(mut self, view: [f64; 4], size: (f64, f64)) -> Option<String> {
        self.close();
        if self.marks == 0 {
            return None;
        }
        let defs = if self.defs.is_empty() { String::new() } else { format!("<defs>{}</defs>", self.defs) };
        Some(format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="{}pt" height="{}pt" viewBox="{} {} {} {}" preserveAspectRatio="none">{defs}{}</svg>"#,
            nice(size.0),
            nice(size.1),
            nice(view[0]),
            nice(view[1]),
            nice(view[2]),
            nice(view[3]),
            self.out
        ))
    }
}

fn color(b: &[u8], at: usize) -> String {
    b.get(at..at + 3).map_or_else(|| "#000000".into(), |c| format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]))
}
fn pen(style: u32, width: f64, color: String) -> Tool {
    Tool::Pen {
        color: if style & 15 == 5 { String::new() } else { color },
        width,
        dash: match style & 15 {
            1 => "6 3",
            2 => "2 2",
            3 => "6 2 2 2",
            4 => "6 2 2 2 2 2",
            _ => "",
        },
        cap: match style >> 8 & 15 {
            1 => "square",
            2 => "butt",
            _ => "round",
        },
        join: match style >> 12 & 15 {
            1 => "bevel",
            2 => "miter",
            _ => "round",
        },
    }
}

/// Bytes of a drawing's text, in the code its font's set says.
fn letters(bytes: &[u8], font: &Tool) -> String {
    let (set, face) = match font {
        Tool::Font { set, face, .. } => (*set, face.to_ascii_lowercase()),
        _ => (0, String::new()),
    };
    if set == 2 && face.contains("symbol") {
        return bytes.iter().map(|b| symbol(*b)).collect();
    }
    let code = match set {
        128 => encoding_rs::SHIFT_JIS,
        129 | 130 => encoding_rs::EUC_KR,
        134 => encoding_rs::GBK,
        136 => encoding_rs::BIG5,
        161 => encoding_rs::WINDOWS_1253,
        204 => encoding_rs::WINDOWS_1251,
        238 => encoding_rs::WINDOWS_1250,
        // (Most of these files come from Korean systems, whatever the font says.)
        _ if bytes.iter().any(|b| *b >= 0x80) && !encoding_rs::EUC_KR.decode(bytes).2 => encoding_rs::EUC_KR,
        _ => encoding_rs::WINDOWS_1252,
    };
    code.decode(bytes).0.into_owned()
}

/// The Greek letters and signs of the old symbol font.
fn symbol(b: u8) -> char {
    const UPPER: &str = "ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ";
    const LOWER: &str = "αβχδεφγηιϕκλμνοπθρστυϖωξψζ";
    const HIGH: &str = "ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪ 〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭";
    let of = |s: &str, n: u8| s.chars().nth(n as usize);
    match b {
        b'A'..=b'Z' => of(UPPER, b - b'A'),
        b'a'..=b'z' => of(LOWER, b - b'a'),
        0xa1..=0xfe => of(HIGH, b - 0xa1),
        b'"' => Some('∀'),
        b'$' => Some('∃'),
        b'\'' => Some('∋'),
        b'*' => Some('∗'),
        b'-' => Some('−'),
        b'@' => Some('≅'),
        b'\\' => Some('∴'),
        b'^' => Some('⊥'),
        b'~' => Some('∼'),
        _ => None,
    }
    .unwrap_or(b as char)
}

// ---- The older kind: 16-bit calls ----

fn wmf(file: &[u8]) -> Option<String> {
    let mut b = file;
    let mut frame = None;
    if u32_at(b, 0) == Some(0x9ac6_cdd7) {
        let inch = i16_at(b, 14).max(1.0);
        frame = Some(([i16_at(b, 6), i16_at(b, 8), i16_at(b, 10), i16_at(b, 12)], inch));
        b = b.get(22..)?;
    }
    let mut c = Canvas::new();
    let mut at = u16_at(b, 2)? as usize * 2;
    if at != 18 {
        return None;
    }
    let mut first: Option<[f64; 2]> = None;
    let mut bounds = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    if let Some(([x0, y0, x1, y1], _)) = frame {
        c.s.win = [x0, y0, x1 - x0, y1 - y0];
        c.s.view = [0.0, 0.0, (x1 - x0).abs(), (y1 - y0).abs()];
    }
    while let (Some(size), Some(call)) = (u32_at(b, at), u16_at(b, at + 4)) {
        let size = size as usize * 2;
        if size < 6 || call == 0 {
            break;
        }
        let r = b.get(at + 6..(at + size).min(b.len())).unwrap_or(&[]);
        at += size;
        let v = |i: usize| i16_at(r, i * 2);
        let points = |from: usize, n: usize| -> Vec<Point> { (0..n.min(r.len() / 4 + 1)).map(|i| [i16_at(r, from + i * 4), i16_at(r, from + i * 4 + 2)]).collect() };
        let rect = |i: usize| [v(i + 3), v(i + 2), v(i + 1), v(i)];
        match call {
            0x001e => c.saved.push(c.s.clone()),
            0x0127 => c.restore(v(0) as i32),
            0x020b => (c.s.win[0], c.s.win[1]) = (v(1), v(0)),
            0x020c => {
                (c.s.win[2], c.s.win[3]) = (v(1), v(0));
                if first.is_none() && v(0) != 0.0 && v(1) != 0.0 {
                    first = Some([v(1), v(0)]);
                    if frame.is_none() {
                        c.s.view = [0.0, 0.0, v(1).abs(), v(0).abs()];
                        c.saved.iter_mut().for_each(|s| s.view = [0.0, 0.0, v(1).abs(), v(0).abs()]);
                    }
                }
            }
            0x020f => {
                c.s.win[0] += v(1);
                c.s.win[1] += v(0);
            }
            0x0410 if v(0) != 0.0 && v(2) != 0.0 => {
                c.s.win[2] = c.s.win[2] * v(3) / v(2).max(1.0);
                c.s.win[3] = c.s.win[3] * v(1) / v(0).max(1.0);
            }
            0x0106 => c.s.winding = v(0) == 2.0,
            0x0102 => c.s.solid_back = v(0) == 2.0,
            0x0209 => c.s.ink = color(r, 0),
            0x0201 => c.s.paper = color(r, 0),
            0x012e => c.s.align = v(0) as u32,
            0x0108 => c.s.spacing = v(0),
            0x02fa => {
                let style = u16_at(r, 0).unwrap_or(0);
                c.make(None, pen(style.into(), v(1), color(r, 6)));
            }
            0x02fc => {
                let ink = color(r, 2);
                let t = Tool::Brush(match u16_at(r, 0) { Some(1) => String::new(), Some(2) => c.hatch(v(3) as u32, &ink), _ => ink });
                c.make(None, t);
            }
            0x0142 => {
                let t = Tool::Brush(average(r.get(4..).unwrap_or(&[])));
                c.make(None, t);
            }
            0x02fb => {
                let face = r.get(18..).unwrap_or(&[]);
                let face = &face[..face.iter().position(|b| *b == 0).unwrap_or(face.len())];
                let set = r.get(13).copied().unwrap_or(0);
                let name = encoding_rs::EUC_KR.decode(face).0.into_owned();
                c.make(None, Tool::Font { height: v(0), width: v(1), turn: v(2) / 10.0, bold: v(4) >= 600.0, italic: r.get(10).is_some_and(|b| *b != 0), under: r.get(11).is_some_and(|b| *b != 0), strike: r.get(12).is_some_and(|b| *b != 0), face: name, set });
            }
            0x00f7 | 0x06ff | 0x01f9 | 0x0149 => c.make(None, Tool::Other),
            0x012d => {
                if let Some(Some(tool)) = c.tools.get(v(0) as usize).cloned() {
                    c.select(tool);
                }
            }
            0x01f0 => {
                if let Some(slot) = c.tools.get_mut(v(0) as usize) {
                    *slot = None;
                }
            }
            0x012c => c.unclip(),
            0x0415 | 0x0416 => {
                let [x0, y0, x1, y1] = rect(0);
                let m = c.mapped(x0, y0, x1, y1);
                if call == 0x0415 { c.clip_out(m) } else { c.clip_in(m) }
            }
            0x0214 => c.s.at = [v(1), v(0)],
            0x0213 => {
                let to = [v(1), v(0)];
                let d = c.poly(&[c.s.at, to], false);
                c.shape(&d, false, true);
                c.s.at = to;
            }
            0x041b | 0x0418 => {
                let [x0, y0, x1, y1] = rect(0);
                let d = if call == 0x041b { c.poly(&[[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true) } else { c.arc([x0, y0, x1, y1], 0.0, std::f64::consts::TAU, 'M') + "Z" };
                c.shape(&d, true, true);
            }
            0x061c => c.round_rect(rect(2), v(1), v(0)),
            0x0817 | 0x081a | 0x0830 => c.part_of_ellipse(rect(4), [v(3), v(2)], [v(1), v(0)], match call { 0x081a => 1, 0x0830 => 2, _ => 0 }),
            0x0325 | 0x0324 => {
                let d = c.poly(&points(2, v(0).max(0.0) as usize), call == 0x0324);
                c.shape(&d, call == 0x0324, true);
            }
            0x0538 => {
                let n = v(0).max(0.0) as usize;
                let (mut from, mut d) = (2 + n * 2, String::new());
                for i in 0..n {
                    let count = v(1 + i).max(0.0) as usize;
                    d.push_str(&c.poly(&points(from, count), true));
                    from += count * 4;
                }
                c.shape(&d, true, true);
            }
            0x041f => {
                let p = c.mapped(v(3), v(2), v(3) + 1.0, v(2) + 1.0);
                let mark = format!(r#"<rect x="{}" y="{}" width="{}" height="{}" fill="{}"/>"#, nice(p[0]), nice(p[1]), nice(p[2] - p[0]), nice(p[3] - p[1]), color(r, 0));
                c.put(&mark);
            }
            0x061d => {
                let op = u32_at(r, 0).unwrap_or(0);
                block(&mut c, [v(5), v(4), v(5) + v(3), v(4) + v(2)], op);
            }
            0x0521 => {
                let n = v(0).max(0.0) as usize;
                let text = letters(r.get(2..2 + n).unwrap_or(&[]), &c.s.font);
                let from = 2 + n.div_ceil(2) * 2;
                c.text(&text, [i16_at(r, from + 2), i16_at(r, from)], &[], None);
            }
            0x0a32 => {
                let (n, how) = (v(2).max(0.0) as usize, u16_at(r, 6).unwrap_or(0));
                let boxed = how & 6 != 0;
                let from = if boxed { 16 } else { 8 };
                let raw = r.get(from..(from + n).min(r.len())).unwrap_or(&[]);
                let text = letters(raw, &c.s.font);
                let tail = from + n.div_ceil(2) * 2;
                let mut dx: Vec<f64> = (0..n).take_while(|i| tail + i * 2 + 2 <= r.len()).map(|i| i16_at(r, tail + i * 2)).collect();
                // (A width for each byte: two make a wide letter.)
                if dx.len() == n && text.chars().count() != n {
                    let (mut i, mut joined) = (0, Vec::new());
                    for ch in text.chars() {
                        let wide = if (ch as u32) < 0x80 { 1 } else { 2 };
                        joined.push(dx[i.min(n)..(i + wide).min(n)].iter().sum());
                        i += wide;
                    }
                    dx = joined;
                }
                let back = (how & 2 != 0).then(|| [v(4), v(5), v(6), v(7)]);
                c.text(&text, [v(1), v(0)], &dx, back);
            }
            0x0940 | 0x0b41 | 0x0f43 | 0x0d33 | 0x0922 | 0x0b23 => {
                let op = u32_at(r, 0).unwrap_or(0);
                // (Where the picture starts, and its part and place; without a picture it is only a fill.)
                let (dib, src, dst) = match call {
                    0x0940 if r.len() > 20 => (16, [v(3), v(2), v(5), v(4)], [v(7), v(6), v(5), v(4)]),
                    0x0940 => (0, [0.0; 4], [v(8), v(7), v(6), v(5)]),
                    0x0b41 if r.len() > 24 => (20, [v(5), v(4), v(3), v(2)], [v(9), v(8), v(7), v(6)]),
                    0x0b41 => (0, [0.0; 4], [v(10), v(9), v(8), v(7)]),
                    0x0f43 => (22, [v(6), v(5), v(4), v(3)], [v(10), v(9), v(8), v(7)]),
                    0x0d33 => (18, [0.0; 4], [v(8), v(7), v(5), v(6)]),
                    _ => continue,
                };
                let to = [dst[0], dst[1], dst[0] + dst[2], dst[1] + dst[3]];
                if dib == 0 {
                    block(&mut c, to, op);
                    continue;
                }
                let data = r.get(dib..).unwrap_or(&[]);
                let whole = dib_size(data);
                let from = (call != 0x0d33).then(|| [src[0], src[1].max(0.0), src[2].abs(), src[3].abs()]);
                c.picture(data, to, from, whole, if call == 0x0d33 { 0x00cc_0020 } else { op });
            }
            _ => {}
        }
        let w = &c.s.win;
        if frame.is_none() && first.is_none() {
            bounds = [bounds[0].min(w[0]), bounds[1].min(w[1]), bounds[2].max(w[2]), bounds[3].max(w[3])];
        }
    }
    let (view, size) = match (frame, first) {
        (Some(([x0, y0, x1, y1], inch)), _) => {
            let (w, h) = ((x1 - x0).abs().max(1.0), (y1 - y0).abs().max(1.0));
            ([0.0, 0.0, w, h], (w * 72.0 / inch, h * 72.0 / inch))
        }
        (None, Some([w, h])) => ([0.0, 0.0, w.abs(), h.abs()], (w.abs() * 72.0 / 1440.0, h.abs() * 72.0 / 1440.0)),
        _ => ([0.0, 0.0, 1000.0, 1000.0], (200.0, 200.0)),
    };
    let size = if size.0.min(size.1) < 4.0 { (size.0 * 15.0, size.1 * 15.0) } else { size };
    c.finish(view, size)
}

/// A filled box, by what the operation says.
fn block(c: &mut Canvas, [x0, y0, x1, y1]: [f64; 4], op: u32) {
    let keep = (c.s.brush.clone(), c.s.pen.clone());
    match op {
        0x0000_0042 => c.s.brush = Tool::Brush("#000000".into()),
        0x00ff_0062 => c.s.brush = Tool::Brush("#ffffff".into()),
        0x00f0_0021 => {}
        _ => return,
    }
    let d = c.poly(&[[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true);
    c.shape(&d, true, false);
    (c.s.brush, c.s.pen) = keep;
}

fn dib_size(dib: &[u8]) -> (f64, f64) {
    if u32_at(dib, 0) == Some(12) { (i16_at(dib, 4), i16_at(dib, 6)) } else { (i32_at(dib, 4), i32_at(dib, 8).abs()) }
}

/// The middle colour of a small pattern (which a fill then has).
fn average(dib: &[u8]) -> String {
    let Some(head) = u32_at(dib, 0).filter(|h| *h >= 40) else { return "#c0c0c0".into() };
    let bits = u16_at(dib, 14).unwrap_or(0);
    let map = head as usize;
    if bits != 1 {
        return "#c0c0c0".into();
    }
    let data = dib.get(map + 8..).unwrap_or(&[]);
    let rows = data.chunks(4).map(|r| r[0].count_ones()).sum::<u32>();
    let share = f64::from(rows) / (data.len().div_ceil(4).max(1) * 8) as f64;
    let c = |k: usize, n: usize| dib.get(map + k * 4 + n).copied().unwrap_or(0) as f64;
    let mix = |n: usize| (c(1, n) * share + c(0, n) * (1.0 - share)).round() as u8;
    format!("#{:02x}{:02x}{:02x}", mix(2), mix(1), mix(0))
}

// ---- The newer kind: 32-bit calls ----

fn emf(b: &[u8]) -> Option<String> {
    let edge = [i32_at(b, 8), i32_at(b, 12), i32_at(b, 16), i32_at(b, 20)];
    let frame = [i32_at(b, 24), i32_at(b, 28), i32_at(b, 32), i32_at(b, 36)];
    let (dots, mm) = ([i32_at(b, 72), i32_at(b, 76)], [i32_at(b, 80).max(1.0), i32_at(b, 84).max(1.0)]);
    let mut c = Canvas::new();
    let mut fixed = true;
    let mut at = 0;
    while let (Some(call), Some(size)) = (u32_at(b, at), u32_at(b, at + 4)) {
        let size = size as usize;
        if size < 8 || call == 14 {
            break;
        }
        let r = b.get(at..(at + size).min(b.len())).unwrap_or(&[]);
        at += size;
        let v = |i: usize| i32_at(r, 8 + i * 4);
        let long = |from: usize, n: usize| -> Vec<Point> { (0..n.min(r.len() / 8 + 1)).map(|i| [i32_at(r, from + i * 8), i32_at(r, from + i * 8 + 4)]).collect() };
        let short = |from: usize, n: usize| -> Vec<Point> { (0..n.min(r.len() / 4 + 1)).map(|i| [i16_at(r, from + i * 4), i16_at(r, from + i * 4 + 2)]).collect() };
        let matrix = |from: usize| [0, 1, 2, 3, 4, 5].map(|i| f32_at(r, from + i * 4));
        let n = v(4).max(0.0) as usize;
        match call {
            9 if !fixed => (c.s.win[2], c.s.win[3]) = (v(0), v(1)),
            10 => (c.s.win[0], c.s.win[1]) = (v(0), v(1)),
            11 if !fixed => (c.s.view[2], c.s.view[3]) = (v(0), v(1)),
            12 => (c.s.view[0], c.s.view[1]) = (v(0), v(1)),
            17 => {
                // (Dots, parts of a millimetre or an inch, or free.)
                let mode = v(0) as u32;
                fixed = mode < 7;
                let per = match mode { 2 => 10.0, 3 => 100.0, 4 => 254.0 / 10.0, 5 => 2540.0 / 10.0, 6 => 1440.0 / 25.4, _ => 0.0 };
                let (sx, sy) = if per > 0.0 { (dots[0] / mm[0] / per, -dots[1] / mm[1] / per) } else { (1.0, 1.0) };
                if fixed {
                    (c.s.win[2], c.s.win[3], c.s.view[2], c.s.view[3]) = (1.0, 1.0, sx, sy);
                }
            }
            31 if v(2) != 0.0 && v(1) != 0.0 && v(3) != 0.0 => (c.s.view[2], c.s.view[3]) = (c.s.view[2] * v(0) / v(1), c.s.view[3] * v(2) / v(3)),
            32 if v(2) != 0.0 && v(1) != 0.0 && v(3) != 0.0 => (c.s.win[2], c.s.win[3]) = (c.s.win[2] * v(0) / v(1), c.s.win[3] * v(2) / v(3)),
            33 => c.saved.push(c.s.clone()),
            34 => c.restore(v(0) as i32),
            35 => c.s.world = matrix(8),
            36 => {
                let (m, w) = (matrix(8), c.s.world);
                let times = |a: [f64; 6], b: [f64; 6]| [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
                c.s.world = match u32_at(r, 32) { Some(1) => UNIT, Some(2) => times(m, w), Some(3) => times(w, m), _ => m };
            }
            18 => c.s.solid_back = v(0) == 2.0,
            19 => c.s.winding = v(0) == 2.0,
            22 => c.s.align = v(0) as u32,
            24 => c.s.ink = color(r, 8),
            25 => c.s.paper = color(r, 8),
            27 => {
                c.s.at = [v(0), v(1)];
                let d = format!("M{}", c.say(c.s.at));
                if let Some(p) = &mut c.path {
                    p.push_str(&d);
                }
            }
            54 => {
                let to = [v(0), v(1)];
                let d = if c.path.is_some() { format!("L{}", c.say(to)) } else { c.poly(&[c.s.at, to], false) };
                c.shape(&d, false, true);
                c.s.at = to;
            }
            29 => {
                let m = c.mapped(v(0), v(1), v(2), v(3));
                c.clip_out(m);
            }
            30 => {
                let m = c.mapped(v(0), v(1), v(2), v(3));
                c.clip_in(m);
            }
            75 => {
                // (A region of boxes, in dots; their hull, when it is put in place or cuts further.)
                if v(0) == 0.0 || u32_at(r, 12) == Some(5) {
                    c.unclip();
                }
                if v(0) >= 16.0 + 32.0 {
                    c.clip_in([i32_at(r, 32), i32_at(r, 36), i32_at(r, 40), i32_at(r, 44)]);
                }
            }
            59 => c.path = Some(String::new()),
            60 => c.done = c.path.take().unwrap_or_default(),
            61 => {
                if let Some(p) = &mut c.path {
                    p.push('Z');
                }
            }
            62..=64 => {
                let d = std::mem::take(&mut c.done);
                c.shape(&d, call != 64, call != 62);
            }
            67 => {
                let d = std::mem::take(&mut c.done);
                if v(0) == 5.0 {
                    c.unclip();
                }
                c.s.clip_path = d;
            }
            68 => c.path = None,
            37 => {
                let k = u32_at(r, 8).unwrap_or(0);
                if k & 0x8000_0000 != 0 {
                    c.stock(k & 0xff);
                } else if let Some(Some(tool)) = c.tools.get(k as usize).cloned() {
                    c.select(tool);
                }
            }
            40 => {
                if let Some(slot) = c.tools.get_mut(v(0) as usize) {
                    *slot = None;
                }
            }
            38 => c.make(Some(v(0) as usize), pen(v(1) as u32, v(2), color(r, 24))),
            95 => c.make(Some(v(0) as usize), pen(u32_at(r, 28).unwrap_or(0), if u32_at(r, 28).unwrap_or(0) & 0x10000 == 0 { 0.0 } else { i32_at(r, 32) }, color(r, 40))),
            39 => {
                let ink = color(r, 16);
                let t = Tool::Brush(match u32_at(r, 12) { Some(1) => String::new(), Some(2) => c.hatch(v(3) as u32, &ink), _ => ink });
                c.make(Some(v(0) as usize), t);
            }
            93 | 94 => {
                let t = Tool::Brush(average(r.get(u32_at(r, 16).unwrap_or(0) as usize..).unwrap_or(&[])));
                c.make(Some(v(0) as usize), t);
            }
            82 => {
                let face: Vec<u16> = (0..32).map_while(|i| u16_at(r, 40 + i * 2)).take_while(|u| *u != 0).collect();
                c.make(Some(v(0) as usize), Tool::Font { height: v(1), width: v(2), turn: v(3) / 10.0, bold: v(5) >= 600.0, italic: r.get(32).is_some_and(|b| *b != 0), under: r.get(33).is_some_and(|b| *b != 0), strike: r.get(34).is_some_and(|b| *b != 0), face: String::from_utf16_lossy(&face), set: r.get(35).copied().unwrap_or(0) });
            }
            43 => {
                let d = c.poly(&[[v(0), v(1)], [v(2), v(1)], [v(2), v(3)], [v(0), v(3)]], true);
                c.shape(&d, true, true);
            }
            42 => {
                let d = c.arc([v(0), v(1), v(2), v(3)], 0.0, std::f64::consts::TAU, 'M') + "Z";
                c.shape(&d, true, true);
            }
            44 => c.round_rect([v(0), v(1), v(2), v(3)], v(4), v(5)),
            45 | 55 => c.part_of_ellipse([v(0), v(1), v(2), v(3)], [v(4), v(5)], [v(6), v(7)], 0),
            46 => c.part_of_ellipse([v(0), v(1), v(2), v(3)], [v(4), v(5)], [v(6), v(7)], 2),
            47 => c.part_of_ellipse([v(0), v(1), v(2), v(3)], [v(4), v(5)], [v(6), v(7)], 1),
            // Runs of points: long or short numbers.
            2..=6 | 85..=89 => {
                let small = call >= 85;
                let pts = if small { short(28, n) } else { long(28, n) };
                let kind = if small { call - 83 } else { call };
                let d = match kind {
                    2 => c.curves(&pts, false),
                    3 | 4 => c.poly(&pts, kind == 3),
                    5 => if c.path.is_some() { c.curves(&pts, true) } else { let mut p = vec![c.s.at]; p.extend(&pts); c.curves(&p, false) },
                    _ => if c.path.is_some() { c.poly(&pts, false).replace('M', "L") } else { let mut p = vec![c.s.at]; p.extend(&pts); c.poly(&p, false) },
                };
                if kind >= 5 {
                    c.s.at = pts.last().copied().unwrap_or(c.s.at);
                }
                c.shape(&d, kind == 3, true);
            }
            7 | 8 | 90 | 91 => {
                let (small, close) = (call >= 90, matches!(call, 8 | 91));
                let (mut from, mut d) = (32 + n * 4, String::new());
                for i in 0..n.min(r.len() / 4) {
                    let count = u32_at(r, 32 + i * 4).unwrap_or(0) as usize;
                    let pts = if small { short(from, count) } else { long(from, count) };
                    d.push_str(&c.poly(&pts, close));
                    from = from.saturating_add(count.saturating_mul(if small { 4 } else { 8 }));
                }
                c.shape(&d, close, true);
            }
            56 | 92 => {
                let pts = if call == 92 { short(28, n) } else { long(28, n) };
                let kinds = r.get(28 + n.saturating_mul(if call == 92 { 4 } else { 8 })..).unwrap_or(&[]);
                let (mut d, mut i) = (if c.path.is_some() { String::new() } else { format!("M{}", c.say(c.s.at)) }, 0);
                while let (Some(p), Some(k)) = (pts.get(i), kinds.get(i)) {
                    if k & 6 == 4 && i + 2 < pts.len() {
                        let _ = write!(d, "C{} {} {}", c.say(*p), c.say(pts[i + 1]), c.say(pts[i + 2]));
                        i += 2;
                    } else {
                        let _ = write!(d, "{}{}", if k & 6 == 6 { 'M' } else { 'L' }, c.say(*p));
                    }
                    if kinds.get(i).is_some_and(|k| k & 1 == 1) {
                        d.push('Z');
                    }
                    i += 1;
                }
                c.s.at = pts.last().copied().unwrap_or(c.s.at);
                c.shape(&d, false, true);
            }
            15 => {
                let p = c.mapped(v(0), v(1), v(0) + 1.0, v(1) + 1.0);
                let mark = format!(r#"<rect x="{}" y="{}" width="{}" height="{}" fill="{}"/>"#, nice(p[0]), nice(p[1]), nice(p[2] - p[0]), nice(p[3] - p[1]), color(r, 16));
                c.put(&mark);
            }
            83 | 84 => {
                let (at, count, off, how) = ([i32_at(r, 36), i32_at(r, 40)], u32_at(r, 44).unwrap_or(0) as usize, u32_at(r, 48).unwrap_or(0) as usize, u32_at(r, 52).unwrap_or(0));
                let count = count.min(r.len());
                // (Numbers of shapes instead of letters cannot be read.)
                let text = if how & 0x10 != 0 {
                    String::new()
                } else if call == 84 {
                    String::from_utf16_lossy(&(0..count).map_while(|i| u16_at(r, off + i * 2)).collect::<Vec<_>>())
                } else {
                    letters(r.get(off..off + count).unwrap_or(&[]), &c.s.font)
                };
                let widths = u32_at(r, 72).unwrap_or(0) as usize;
                let step = if how & 0x2000 != 0 { 2 } else { 1 };
                let dx: Vec<f64> = if widths > 0 { (0..count).take_while(|i| widths + i * 4 * step + 4 <= r.len()).map(|i| i32_at(r, widths + i * 4 * step)).collect() } else { Vec::new() };
                let back = (how & 2 != 0).then(|| [i32_at(r, 56), i32_at(r, 60), i32_at(r, 64), i32_at(r, 68)]);
                c.text(&text, at, &dx, back);
            }
            76 | 77 | 81 | 114 => {
                let to = if call == 81 { [i32_at(r, 24), i32_at(r, 28), i32_at(r, 24) + i32_at(r, 72), i32_at(r, 28) + i32_at(r, 76)] } else { [i32_at(r, 24), i32_at(r, 28), i32_at(r, 24) + i32_at(r, 32), i32_at(r, 28) + i32_at(r, 36)] };
                let (op, src, head) = match call {
                    81 => (u32_at(r, 68), [i32_at(r, 32), i32_at(r, 36), i32_at(r, 40), i32_at(r, 44)], 48),
                    77 | 114 => (u32_at(r, 40), [i32_at(r, 44), i32_at(r, 48), i32_at(r, 100), i32_at(r, 104)], 84),
                    _ => (u32_at(r, 40), [i32_at(r, 44), i32_at(r, 48), i32_at(r, 32), i32_at(r, 36)], 84),
                };
                let op = if call == 114 { 0x00cc_0020 } else { op.unwrap_or(0) };
                let part = |i: usize| r.get(u32_at(r, head + i)? as usize..)?.get(..u32_at(r, head + i + 4)? as usize);
                match (part(0), part(8)) {
                    (Some(info), Some(bits)) if !info.is_empty() && !bits.is_empty() => {
                        let dib = [info, bits].concat();
                        let whole = dib_size(&dib);
                        c.picture(&dib, to, Some([src[0], src[1], src[2].abs(), src[3].abs()]), whole, op);
                    }
                    _ => block(&mut c, to, op),
                }
            }
            _ => {}
        }
    }
    let size = ((frame[2] - frame[0]).abs() * 72.0 / 2540.0, (frame[3] - frame[1]).abs() * 72.0 / 2540.0);
    // (The frame in dots: the drawing with the room round it.)
    let (kx, ky) = (dots[0] / mm[0] / 100.0, dots[1] / mm[1] / 100.0);
    let view = if size.0 > 0.0 && size.1 > 0.0 && kx > 0.0 && ky > 0.0 { [frame[0] * kx, frame[1] * ky, (frame[2] - frame[0]) * kx, (frame[3] - frame[1]) * ky] } else { [edge[0], edge[1], (edge[2] - edge[0]).max(1.0), (edge[3] - edge[1]).max(1.0)] };
    c.finish(view, if size.0 > 0.0 && size.1 > 0.0 { size } else { (view[2] * 0.75, view[3] * 0.75) })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(out: &mut Vec<u8>, n: u16, v: &[i16]) {
        out.extend(((3 + v.len()) as u32).to_le_bytes());
        out.extend(n.to_le_bytes());
        v.iter().for_each(|v| out.extend(v.to_le_bytes()));
    }

    #[test]
    fn recorded_calls_become_a_drawing() {
        let mut b = vec![1, 0, 9, 0, 0, 3];
        b.extend([0; 12]);
        call(&mut b, 0x020b, &[0, 0]);
        call(&mut b, 0x020c, &[500, 1000]);
        call(&mut b, 0x02fc, &[0, 0x00ff, 0, 0]);
        call(&mut b, 0x012d, &[0]);
        call(&mut b, 0x0416, &[400, 800, 10, 20]);
        call(&mut b, 0x041b, &[200, 300, 50, 100]);
        call(&mut b, 0x0521, &[2, i16::from_le_bytes(*b"Hi"), 40, 30]);
        call(&mut b, 0, &[]);
        let (svg, name) = shown(&b, "a.wmf").unwrap();
        let svg = String::from_utf8(svg).unwrap();
        assert_eq!(name, "a.svg");
        assert!(svg.contains(r#"viewBox="0 0 1000 500""#), "{svg}");
        assert!(svg.contains(r##"<path d="M100 50L300 50L300 200L100 200Z" fill="#ff0000""##), "{svg}");
        assert!(svg.contains(">Hi</text>") && svg.contains("clipPath"), "{svg}");
        assert!(roxmltree::Document::parse(&svg).is_ok());
    }

    #[test]
    fn scans_and_old_bitmaps_become_png() {
        // A picture of two by two: one strip, red-green-blue.
        let mut t = b"II*\0\x08\0\0\0".to_vec();
        let tags: [(u16, u16, u32, u32); 9] = [(256, 3, 1, 2), (257, 3, 1, 2), (258, 3, 1, 8), (259, 3, 1, 1), (262, 3, 1, 1), (273, 4, 1, 122), (277, 3, 1, 1), (278, 3, 1, 2), (279, 4, 1, 4)];
        t.extend((tags.len() as u16).to_le_bytes());
        for (tag, kind, n, v) in tags {
            t.extend(tag.to_le_bytes());
            t.extend(kind.to_le_bytes());
            t.extend(n.to_le_bytes());
            t.extend(v.to_le_bytes());
        }
        t.extend([0; 4]);
        assert_eq!(t.len(), 122);
        t.extend([0, 255, 128, 64]);
        let (png, name) = shown(&t, "scan.tif").unwrap();
        assert!(png.starts_with(b"\x89PNG") && name == "scan.png");

        let mut p = vec![0x0a, 5, 1, 1, 0, 0, 0, 0, 7, 0, 0, 0];
        p.resize(128, 0);
        p[65] = 1;
        p[66] = 1;
        p.push(0x55);
        assert!(shown(&p, "x.pcx").unwrap().0.starts_with(b"\x89PNG"));
        assert!(shown(b"\x89PNG\r\n\x1a\n", "a.png").is_none());
        assert!(String::from_utf8(shown(b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 90 40\n%%Title: (Leaf)\n", "a.eps").unwrap().0).unwrap().contains("EPS · Leaf"));
        // Broken ones do not stop the reading.
        for n in 0..t.len() {
            let _ = shown(&t[..n], "cut.tif");
        }
    }
}
