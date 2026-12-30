//! Writes drawing lists as a PDF file. Letters stay letters: each font goes in with the shapes that are used.
use crate::font::{self, Seg};
use crate::model::Bin;
use crate::paint::{Op, Paint};
use crate::picture;
use flate2::{write::ZlibEncoder, Compression};
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;
use std::io::Write as _;
use std::rc::Rc;
use subsetter::GlyphRemapper;

/// One drawing on a sheet: where it goes and the part of the sheet it may cover.
pub struct Part {
    pub m: [f64; 6],
    pub clip: Option<[f64; 4]>,
    pub ops: Rc<Vec<Op>>,
}
pub struct Sheet {
    /// Size in 1/7200 inch.
    pub w: f64,
    pub h: f64,
    pub parts: Vec<Part>,
}
pub enum Target {
    Web(String),
    /// Sheet and height on it.
    Page(usize, f64),
}
#[derive(Default)]
pub struct Extras {
    pub title: String,
    pub author: String,
    pub subject: String,
    pub keywords: String,
    /// Level (0 = top), title, sheet, height.
    pub outline: Vec<(usize, String, usize, f64)>,
    /// Sheet, box (left, top, right, bottom), target.
    pub links: Vec<(usize, [f64; 4], Target)>,
}

struct UsedFont {
    map: GlyphRemapper,
    /// New glyph number → letter, width in thousandths.
    seen: BTreeMap<u16, (char, f32)>,
    paths: bool,
}
struct File {
    out: Vec<u8>,
    at: Vec<usize>,
}
impl File {
    fn reserve(&mut self) -> usize {
        self.at.push(0);
        self.at.len()
    }
    fn put(&mut self, id: usize, body: &str) {
        self.at[id - 1] = self.out.len();
        let _ = write!(self.out, "{id} 0 obj\n{body}\nendobj\n");
    }
    fn add(&mut self, body: &str) -> usize {
        let id = self.reserve();
        self.put(id, body);
        id
    }
    fn stream(&mut self, id: usize, dict: &str, data: &[u8], pack: bool) {
        self.at[id - 1] = self.out.len();
        let packed = if pack { deflate(data) } else { data.to_vec() };
        let f = if pack { " /Filter /FlateDecode" } else { "" };
        let _ = write!(self.out, "{id} 0 obj\n<< {dict}{f} /Length {} >>\nstream\n", packed.len());
        self.out.extend(packed);
        self.out.extend(b"\nendstream\nendobj\n");
    }
}
fn deflate(d: &[u8]) -> Vec<u8> {
    let mut z = ZlibEncoder::new(vec![], Compression::new(6));
    let _ = z.write_all(d);
    z.finish().unwrap_or_default()
}
/// A number without needless digits.
fn n(v: f64) -> String {
    let mut s = format!("{:.3}", v);
    while s.ends_with('0') {
        s.pop();
    }
    if s.ends_with('.') {
        s.pop();
    }
    if s == "-0" { "0".into() } else { s }
}
fn text(s: &str) -> String {
    let mut o = String::from("<FEFF");
    for u in s.encode_utf16() {
        let _ = write!(o, "{u:04X}");
    }
    o + ">"
}
fn rgb(c: u32) -> [f64; 3] {
    [c & 255, c >> 8 & 255, c >> 16 & 255].map(|v| v as f64 / 255.0)
}
fn color(c: u32, word: &str) -> String {
    let [r, g, b] = rgb(c);
    if r == g && g == b {
        return format!("{} {}\n", n(r), if word == "rg" { "g" } else { "G" });
    }
    format!("{} {} {} {word}\n", n(r), n(g), n(b))
}
fn path(o: &mut String, p: &[Seg]) {
    let f = |v: f32| n(v as f64);
    for s in p {
        let _ = match *s {
            Seg::M(x, y) => writeln!(o, "{} {} m", f(x), f(y)),
            Seg::L(x, y) => writeln!(o, "{} {} l", f(x), f(y)),
            Seg::C(a, b, c, d, x, y) => writeln!(o, "{} {} {} {} {} {} c", f(a), f(b), f(c), f(d), f(x), f(y)),
            Seg::Z => writeln!(o, "h"),
        };
    }
}

struct Maker<'a> {
    file: File,
    bins: &'a [Bin],
    fonts: BTreeMap<u16, (usize, UsedFont)>,
    images: HashMap<(u16, i8, i8, u8), Option<(usize, bool)>>,
    states: BTreeMap<u8, usize>,
    shades: Vec<usize>,
}

impl Maker<'_> {
    fn letters(&mut self, o: &mut String, f: u16, m: &[f32; 4], list: &[(char, f32, f32)]) {
        let Some(data) = font::get(f as usize) else { return };
        let face = data.face();
        if !self.fonts.contains_key(&f) {
            let raw = face.raw_face();
            let paths = [b"glyf", b"CFF "].iter().all(|t| raw.table(ttf_parser::Tag::from_bytes(t)).is_none());
            let id = self.file.reserve();
            self.fonts.insert(f, (id, UsedFont { map: GlyphRemapper::new(), seen: BTreeMap::new(), paths }));
        }
        let u = &mut self.fonts.get_mut(&f).unwrap().1;
        if u.paths {
            for (c, x, y) in list {
                let v: Vec<Seg> = font::outline(&data, *c).iter().map(|s| {
                    let g = |a: f32, b: f32| (m[0] * a + m[1] * b + x, m[2] * a + m[3] * b + y);
                    match *s {
                        Seg::M(a, b) => { let p = g(a, b); Seg::M(p.0, p.1) }
                        Seg::L(a, b) => { let p = g(a, b); Seg::L(p.0, p.1) }
                        Seg::C(a, b, c, d, e, h) => { let (p, q, r) = (g(a, b), g(c, d), g(e, h)); Seg::C(p.0, p.1, q.0, q.1, r.0, r.1) }
                        Seg::Z => Seg::Z,
                    }
                }).collect();
                path(o, &v);
            }
            o.push_str("f\n");
            return;
        }
        let _ = writeln!(o, "BT /F{f} 1 Tf");
        let uu = (m[0] * m[0] + m[2] * m[2]).max(1e-9);
        let (mut at, mut pen, mut open) = ((0f32, 0f32), 0f32, false);
        for (c, x, y) in list {
            let Some(g) = face.glyph_index(*c) else { continue };
            let new = u.map.remap(g.0);
            let w = face.glyph_hor_advance(g).unwrap_or(0) as f32 / data.upem;
            u.seen.entry(new).or_insert((*c, w * 1000.0));
            let (dx, dy) = (x - at.0, y - at.1);
            let t = (dx * m[0] + dy * m[2]) / uu;
            let off = (dx - t * m[0]).abs() + (dy - t * m[2]).abs();
            if !open || off > 0.6 || (t - pen).abs() > 60.0 {
                if open {
                    o.push_str(">] TJ\n");
                }
                let _ = write!(o, "{} {} {} {} {} {} Tm [<", n(m[0] as f64), n(m[2] as f64), n(-m[1] as f64), n(-m[3] as f64), n(*x as f64), n(*y as f64));
                (at, pen, open) = ((*x, *y), 0.0, true);
            } else if ((t - pen) * 1000.0).abs() >= 1.0 {
                let k = ((t - pen) * 1000.0).round();
                let _ = write!(o, "> {} <", n(-k as f64));
                pen += k / 1000.0;
            }
            let _ = write!(o, "{new:04X}");
            pen += w;
        }
        if open {
            o.push_str(">] TJ\n");
        }
        o.push_str("ET\n");
    }
    fn state(&mut self, alpha: u8) -> String {
        if !self.states.contains_key(&alpha) {
            let v = n(1.0 - alpha as f64 / 255.0);
            let id = self.file.add(&format!("<< /Type /ExtGState /ca {v} /CA {v} >>"));
            self.states.insert(alpha, id);
        }
        format!("/G{alpha} gs\n")
    }
    fn image(&mut self, bin: u16, look: (i8, i8, u8)) -> Option<(usize, bool)> {
        let k = (bin, look.0, look.1, look.2);
        if let Some(v) = self.images.get(&k) {
            return *v;
        }
        let v = self.make_image(bin, look);
        self.images.insert(k, v);
        v
    }
    fn make_image(&mut self, bin: u16, look: (i8, i8, u8)) -> Option<(usize, bool)> {
        let d = &self.bins.get((bin as usize).checked_sub(1)?)?.data;
        if look == (0, 0, 0) && picture::kind(d) == "jpg" {
            if let (Some((w, h)), Some(n @ (1 | 3))) = (crate::util::image_size(d), jpeg_parts(d)) {
                let id = self.file.reserve();
                let space = if n == 1 { "/DeviceGray" } else { "/DeviceRGB" };
                self.file.stream(id, &format!("/Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace {space} /BitsPerComponent 8 /Filter /DCTDecode"), d, false);
                return Some((id, false));
            }
        }
        let mut p = picture::decode(d)?;
        if look != (0, 0, 0) {
            picture::look(&mut p, look.0, look.1, look.2);
        }
        let (w, h) = p.dimensions();
        let clear = p.pixels().any(|q| q.0[3] < 255);
        let grey = p.pixels().all(|q| q.0[0] == q.0[1] && q.0[1] == q.0[2]);
        let id = self.file.reserve();
        let mut mask = String::new();
        if clear {
            let a: Vec<u8> = p.pixels().map(|q| q.0[3]).collect();
            let m = self.file.reserve();
            self.file.stream(m, &format!("/Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceGray /BitsPerComponent 8"), &a, true);
            mask = format!(" /SMask {m} 0 R");
        }
        // Each row says how it differs from the one above: packs much better.
        let k = if grey { 1 } else { 3 };
        let mut data = Vec::with_capacity((w as usize * k + 1) * h as usize);
        let mut above = vec![0u8; w as usize * k];
        for row in p.rows() {
            data.push(2);
            for (x, q) in row.enumerate() {
                for i in 0..k {
                    let a = &mut above[x * k + i];
                    data.push(q.0[i].wrapping_sub(*a));
                    *a = q.0[i];
                }
            }
        }
        let space = if grey { "/DeviceGray" } else { "/DeviceRGB" };
        self.file.stream(id, &format!("/Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace {space} /BitsPerComponent 8{mask} /DecodeParms << /Predictor 15 /Colors {k} /Columns {w} >>"), &data, true);
        Some((id, false))
    }
    fn shade(&mut self, geo: String, kind: u8, stops: &[(f32, u32)]) -> usize {
        let one = |a: u32, b: u32| {
            let (p, q) = (rgb(a).map(n).join(" "), rgb(b).map(n).join(" "));
            format!("<< /FunctionType 2 /Domain [0 1] /C0 [{p}] /C1 [{q}] /N 1 >>")
        };
        let mut s = stops.to_vec();
        if s.len() < 2 {
            let c = s.first().map_or(0, |v| v.1);
            s = vec![(0.0, c), (1.0, c)];
        }
        s[0].0 = 0.0;
        s.last_mut().unwrap().0 = 1.0;
        let func = if s.len() == 2 {
            one(s[0].1, s[1].1)
        } else {
            let parts: Vec<String> = s.windows(2).map(|w| one(w[0].1, w[1].1)).collect();
            let bounds: Vec<String> = s[1..s.len() - 1].iter().map(|v| n(v.0 as f64)).collect();
            format!("<< /FunctionType 3 /Domain [0 1] /Functions [{}] /Bounds [{}] /Encode [{}] >>", parts.join(" "), bounds.join(" "), "0 1 ".repeat(parts.len()).trim())
        };
        let id = self.file.add(&format!("<< /ShadingType {kind} /ColorSpace /DeviceRGB /Coords [{geo}] /Function {func} /Extend [true true] >>"));
        self.shades.push(id);
        id
    }
    fn ops(&mut self, o: &mut String, ops: &[Op]) {
        let mut depth = 0;
        for op in ops {
            match op {
                Op::Clip(p) => {
                    o.push_str("q\n");
                    path(o, p);
                    o.push_str("W n\n");
                    depth += 1;
                }
                Op::Restore => {
                    if depth > 0 {
                        o.push_str("Q\n");
                        depth -= 1;
                    }
                }
                Op::Glyphs { font, m, color: c, alpha, bold, list } => {
                    let q = *alpha > 0 || *bold > 0.0;
                    if q {
                        o.push_str("q\n");
                    }
                    if *alpha > 0 {
                        o.push_str(&self.state(*alpha));
                    }
                    if *bold > 0.0 {
                        let _ = write!(o, "2 Tr {} w {}", n(*bold as f64), color(*c, "RG"));
                    }
                    o.push_str(&color(*c, "rg"));
                    self.letters(o, *font, m, list);
                    if q {
                        o.push_str("Q\n");
                    }
                }
                Op::Fill { path: p, paint, alpha } => {
                    let flat = matches!(paint, Paint::Solid(_)) && *alpha == 0;
                    if !flat {
                        o.push_str("q\n");
                    }
                    if *alpha > 0 {
                        o.push_str(&self.state(*alpha));
                    }
                    match paint {
                        Paint::Solid(c) => {
                            o.push_str(&color(*c, "rg"));
                            path(o, p);
                            o.push_str("f*\n");
                        }
                        Paint::Linear(g, s) => {
                            let id = self.shade(g.map(|v| n(v as f64)).join(" "), 2, s);
                            path(o, p);
                            let _ = writeln!(o, "W* n /S{id} sh");
                        }
                        Paint::Radial(g, s) => {
                            let (x, y, r) = (n(g[0] as f64), n(g[1] as f64), n(g[2] as f64));
                            let id = self.shade(format!("{x} {y} 0 {x} {y} {r}"), 3, s);
                            path(o, p);
                            let _ = writeln!(o, "W* n /S{id} sh");
                        }
                    }
                    if !flat {
                        o.push_str("Q\n");
                    }
                }
                Op::Stroke { path: p, color: c, width, dash, alpha } => {
                    if *alpha > 0 {
                        o.push_str("q\n");
                        o.push_str(&self.state(*alpha));
                    }
                    let _ = write!(o, "{} w {}", n(*width as f64), color(*c, "RG"));
                    if !dash.is_empty() {
                        let _ = writeln!(o, "[{}] 0 d", dash.iter().map(|v| n(*v as f64)).collect::<Vec<_>>().join(" "));
                    }
                    path(o, p);
                    o.push_str("S\n");
                    if !dash.is_empty() {
                        o.push_str("[] 0 d\n");
                    }
                    if *alpha > 0 {
                        o.push_str("Q\n");
                    }
                }
                Op::Image { bin, m, crop, alpha, bright, contrast, effect } => {
                    let Some((id, _)) = self.image(*bin, (*bright, *contrast, *effect)) else { continue };
                    o.push_str("q\n");
                    if *alpha > 0 {
                        o.push_str(&self.state(*alpha));
                    }
                    let m = m.map(|v| v as f64);
                    let at = |x: f64, y: f64| format!("{} {}", n(m[0] * x + m[1] * y + m[2]), n(m[3] * x + m[4] * y + m[5]));
                    if *crop != [0.0, 0.0, 1.0, 1.0] {
                        let _ = writeln!(o, "{} m {} l {} l {} l h W n", at(0.0, 0.0), at(1.0, 0.0), at(1.0, 1.0), at(0.0, 1.0));
                    }
                    // Picture space has its origin at the bottom left; the crop decides how far the whole reaches.
                    let c = crop.map(|v| v as f64);
                    let (sx, sy) = (1.0 / (c[2] - c[0]), 1.0 / (c[3] - c[1]));
                    let (x0, y0) = (-c[0] * sx, (1.0 - c[1]) * sy);
                    let _ = writeln!(o, "{} {} {} {} {} cm /I{id} Do Q", n(m[0] * sx), n(m[3] * sx), n(-m[1] * sy), n(-m[4] * sy), at(x0, y0));
                }
            }
        }
        o.push_str(&"Q\n".repeat(depth));
    }
    fn font_objects(&mut self) {
        for (f, (id, u)) in std::mem::take(&mut self.fonts) {
            let Some(data) = font::get(f as usize) else { continue };
            if u.paths || u.seen.is_empty() {
                self.file.put(id, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
                continue;
            }
            let face = data.face();
            let ps = face.names().into_iter().find(|n| n.name_id == ttf_parser::name_id::POST_SCRIPT_NAME).and_then(|n| n.to_string()).unwrap_or_else(|| "Font".into());
            let ps: String = ps.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
            let name = format!("{}+{ps}", (0..6).map(|i| (b'A' + ((f as usize + 7) * (i * 11 + 3) % 26) as u8) as char).collect::<String>());
            let cff = face.raw_face().table(ttf_parser::Tag::from_bytes(b"CFF ")).is_some();
            let Ok(sub) = subsetter::subset(&data.data, data.index, &u.map) else {
                self.file.put(id, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
                continue;
            };
            let prog = self.file.reserve();
            if cff {
                let body = table(&sub, b"CFF ").unwrap_or(&sub);
                self.file.stream(prog, "/Subtype /CIDFontType0C", body, true);
            } else {
                self.file.stream(prog, &format!("/Length1 {}", sub.len()), &sub, true);
            }
            let k = 1000.0 / data.upem as f64;
            let b = face.global_bounding_box();
            let desc = self.file.add(&format!(
                "<< /Type /FontDescriptor /FontName /{name} /Flags {} /FontBBox [{} {} {} {}] /ItalicAngle {} /Ascent {} /Descent {} /CapHeight {} /StemV {} /{} {prog} 0 R >>",
                4 + 64 * data.italic as u8,
                n(b.x_min as f64 * k), n(b.y_min as f64 * k), n(b.x_max as f64 * k), n(b.y_max as f64 * k),
                n(face.italic_angle() as f64),
                n(face.ascender() as f64 * k), n(face.descender() as f64 * k),
                n(face.capital_height().unwrap_or(face.ascender()) as f64 * k),
                if data.bold { 140 } else { 80 },
                if cff { "FontFile3" } else { "FontFile2" },
            ));
            let mut w = String::new();
            for (g, (_, a)) in &u.seen {
                let _ = write!(w, "{g} [{}] ", n(*a as f64));
            }
            let cid = self.file.add(&format!(
                "<< /Type /Font /Subtype /{} /BaseFont /{name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor {desc} 0 R /DW 1000 /W [{w}]{} >>",
                if cff { "CIDFontType0" } else { "CIDFontType2" },
                if cff { "" } else { " /CIDToGIDMap /Identity" },
            ));
            let mut c = String::from("/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Letters def /CMapType 2 def\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n");
            for part in u.seen.iter().collect::<Vec<_>>().chunks(100) {
                let _ = writeln!(c, "{} beginbfchar", part.len());
                for (g, (ch, _)) in part {
                    let mut b = [0u16; 2];
                    let hex: String = ch.encode_utf16(&mut b).iter().map(|u| format!("{u:04X}")).collect();
                    let _ = writeln!(c, "<{g:04X}> <{hex}>");
                }
                c.push_str("endbfchar\n");
            }
            c.push_str("endcmap CMapName currentdict /CMap defineresource pop end end\n");
            let uni = self.file.reserve();
            self.file.stream(uni, "", c.as_bytes(), true);
            self.file.put(id, &format!("<< /Type /Font /Subtype /Type0 /BaseFont /{name} /Encoding /Identity-H /DescendantFonts [{cid} 0 R] /ToUnicode {uni} 0 R >>"));
        }
    }
}
fn table<'a>(d: &'a [u8], tag: &[u8; 4]) -> Option<&'a [u8]> {
    let count = u16::from_be_bytes([*d.get(4)?, *d.get(5)?]) as usize;
    (0..count).find_map(|i| {
        let r = d.get(12 + i * 16..28 + i * 16)?;
        let v = |i: usize| u32::from_be_bytes(r[i..i + 4].try_into().unwrap()) as usize;
        (&r[..4] == tag).then(|| d.get(v(8)..v(8) + v(12)))?
    })
}
fn jpeg_parts(d: &[u8]) -> Option<u8> {
    let mut i = 2;
    while i + 9 < d.len() {
        if d[i] != 0xFF {
            return None;
        }
        let k = d[i + 1];
        if matches!(k, 0xC0..=0xC2) {
            return Some(d[i + 9]);
        }
        i += if k == 0xFF { 1 } else { 2 + u16::from_be_bytes([d[i + 2], d[i + 3]]) as usize };
    }
    None
}

pub fn write(sheets: &[Sheet], bins: &[Bin], extras: &Extras) -> Vec<u8> {
    let mut k = Maker {
        file: File { out: b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n".to_vec(), at: vec![] },
        bins,
        fonts: BTreeMap::new(),
        images: HashMap::new(),
        states: BTreeMap::new(),
        shades: vec![],
    };
    let (root, tree, res) = (k.file.reserve(), k.file.reserve(), k.file.reserve());
    let pages: Vec<usize> = sheets.iter().map(|_| k.file.reserve()).collect();
    for (i, s) in sheets.iter().enumerate() {
        crate::util::progress(crate::util::Stage::Pages, i, sheets.len());
        let mut o = format!("0.01 0 0 -0.01 0 {} cm\n", n(s.h / 100.0));
        for p in &s.parts {
            o.push_str("q\n");
            if let Some(c) = p.clip {
                let _ = writeln!(o, "{} {} {} {} re W n", n(c[0]), n(c[1]), n(c[2] - c[0]), n(c[3] - c[1]));
            }
            let m = p.m;
            if m != crate::model::IDENTITY {
                let f = |v: f64| { let s = format!("{v:.6}"); s.trim_end_matches('0').trim_end_matches('.').to_string() };
                let _ = writeln!(o, "{} {} {} {} {} {} cm", f(m[0]), f(m[3]), f(m[1]), f(m[4]), n(m[2]), n(m[5]));
            }
            k.ops(&mut o, &p.ops);
            o.push_str("Q\n");
        }
        let body = k.file.reserve();
        k.file.stream(body, "", o.as_bytes(), true);
        let mut notes = String::new();
        for (_, r, t) in extras.links.iter().filter(|l| l.0 == i) {
            let act = match t {
                Target::Web(u) => format!("/A << /S /URI /URI ({}) >>", u.chars().map(|c| match c { '(' | ')' | '\\' => format!("\\{c}"), c if c.is_ascii_graphic() => c.to_string(), c => c.to_string().bytes().map(|b| format!("%{b:02X}")).collect() }).collect::<String>()),
                Target::Page(p, y) if *p < pages.len() => format!("/Dest [{} 0 R /XYZ 0 {} null]", pages[*p], n((sheets[*p].h - y) / 100.0)),
                Target::Page(..) => continue,
            };
            let _ = write!(notes, "<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [{} {} {} {}] {act} >> ", n(r[0] / 100.0), n((s.h - r[3]) / 100.0), n(r[2] / 100.0), n((s.h - r[1]) / 100.0));
        }
        if !notes.is_empty() {
            notes = format!(" /Annots [{notes}]");
        }
        k.file.put(pages[i], &format!("<< /Type /Page /Parent {tree} 0 R /MediaBox [0 0 {} {}] /Resources {res} 0 R /Contents {body} 0 R{notes} >>", n(s.w / 100.0), n(s.h / 100.0)));
    }
    let refs = |list: Vec<(String, usize)>| list.iter().map(|(a, b)| format!("/{a} {b} 0 R")).collect::<Vec<_>>().join(" ");
    let dict = format!(
        "<< /Font << {} >> /XObject << {} >> /ExtGState << {} >> /Shading << {} >> >>",
        refs(k.fonts.iter().map(|(f, v)| (format!("F{f}"), v.0)).collect()),
        refs(k.images.values().flatten().map(|v| (format!("I{}", v.0), v.0)).collect()),
        refs(k.states.iter().map(|(a, id)| (format!("G{a}"), *id)).collect()),
        refs(k.shades.iter().map(|id| (format!("S{id}"), *id)).collect()),
    );
    k.file.put(res, &dict);
    k.font_objects();
    let kids = pages.iter().map(|p| format!("{p} 0 R")).collect::<Vec<_>>().join(" ");
    k.file.put(tree, &format!("<< /Type /Pages /Count {} /Kids [{kids}] >>", pages.len()));
    // Bookmarks: a list with levels becomes a tree of first, last, next and previous.
    let mut marks = String::new();
    let list: Vec<_> = extras.outline.iter().filter(|o| o.2 < pages.len()).collect();
    if !list.is_empty() {
        let top = k.file.reserve();
        let ids: Vec<usize> = list.iter().map(|_| k.file.reserve()).collect();
        let mut up: Vec<Option<usize>> = vec![];
        let mut stack: Vec<usize> = vec![];
        for (i, o) in list.iter().enumerate() {
            while stack.last().is_some_and(|p| list[*p].0 >= o.0) {
                stack.pop();
            }
            up.push(stack.last().copied());
            stack.push(i);
        }
        let below = |p: Option<usize>| (0..list.len()).filter(|i| up[*i] == p).collect::<Vec<_>>();
        let ends = |v: &[usize]| v.first().map_or(String::new(), |f| format!(" /First {} 0 R /Last {} 0 R", ids[*f], ids[*v.last().unwrap()]));
        let tops = below(None);
        for (i, o) in list.iter().enumerate() {
            let peers = below(up[i]);
            let at = peers.iter().position(|p| *p == i).unwrap();
            let kids = below(Some(i));
            let mut s = format!("<< /Title {} /Parent {} 0 R /Dest [{} 0 R /XYZ 0 {} null]{}", text(&o.1), up[i].map_or(top, |p| ids[p]), pages[o.2], n((sheets[o.2].h - o.3) / 100.0), ends(&kids));
            if !kids.is_empty() {
                let _ = write!(s, " /Count {}", kids.len());
            }
            if at > 0 {
                let _ = write!(s, " /Prev {} 0 R", ids[peers[at - 1]]);
            }
            if let Some(q) = peers.get(at + 1) {
                let _ = write!(s, " /Next {} 0 R", ids[*q]);
            }
            k.file.put(ids[i], &(s + " >>"));
        }
        k.file.put(top, &format!("<< /Type /Outlines /Count {}{} >>", tops.len(), ends(&tops)));
        marks = format!(" /Outlines {top} 0 R /PageMode /UseOutlines");
    }
    k.file.put(root, &format!("<< /Type /Catalog /Pages {tree} 0 R{marks} /ViewerPreferences << /DisplayDocTitle true >> >>"));
    let info = k.file.add(&format!("<< /Title {} /Author {} /Subject {} /Keywords {} /Creator (MyHangulDocs) /Producer (MyHangulDocs) >>", text(&extras.title), text(&extras.author), text(&extras.subject), text(&extras.keywords)));
    let File { mut out, at } = k.file;
    let start = out.len();
    let _ = write!(out, "xref\n0 {}\n0000000000 65535 f \n", at.len() + 1);
    for a in &at {
        let _ = write!(out, "{a:010} 00000 n \n");
    }
    let _ = write!(out, "trailer\n<< /Size {} /Root {root} 0 R /Info {info} 0 R >>\nstartxref\n{start}\n%%EOF\n", at.len() + 1);
    out
}
