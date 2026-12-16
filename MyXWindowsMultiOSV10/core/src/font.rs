//! Server-side ("core") fonts: the bundled bitmap fonts (PCF) and the system's outline fonts under X names.
use ab_glyph::{Font as _, FontVec, PxScale, ScaleFont};
use std::cell::RefCell;
use std::collections::HashMap;
use std::io::Read;
use std::rc::Rc;

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Metrics {
    pub lsb: i32,
    pub rsb: i32,
    pub width: i32,
    pub ascent: i32,
    pub descent: i32,
}

impl Metrics {
    pub fn blank(&self) -> bool {
        *self == Metrics::default()
    }
}

pub struct Glyph {
    pub m: Metrics,
    /// One byte per pixel, (rsb - lsb) wide.
    pub bits: Vec<u8>,
}

/// The characters of a bitmap font by Unicode code point (or by position, for symbol fonts).
struct Pcf {
    glyphs: HashMap<u16, Rc<Glyph>>,
    default: u16,
    ascent: i32,
    descent: i32,
    props: Vec<(String, Prop)>,
}

#[derive(Clone)]
pub enum Prop {
    Int(i32),
    Str(String),
}

pub struct Font {
    pub name: String,
    pub ascent: i32,
    pub descent: i32,
    pub default: u16,
    pub min: Metrics,
    pub max: Metrics,
    /// First and last column, first and last row.
    pub range: (u8, u8, u8, u8),
    pub props: Vec<(String, Prop)>,
    pub all_exist: bool,
    table: Vec<Metrics>,
    body: Body,
}

enum Body {
    Bitmap { pcf: Rc<Pcf>, map: fn(u16) -> u16 },
    Outline { face: Rc<FontVec>, scale: PxScale, map: fn(u16) -> u16, cache: RefCell<HashMap<u16, Rc<Glyph>>> },
}

/// What a font is built from, before its character table is measured.
struct Plan {
    name: String,
    ascent: i32,
    descent: i32,
    default: u16,
    two_byte: bool,
    props: Vec<(String, Prop)>,
}

impl Font {
    /// The metrics of a character; none for one the font does not have.
    pub fn metrics(&self, ch: u16) -> Option<Metrics> {
        let (lo, hi, r0, r1) = self.range;
        let (row, col) = ((ch >> 8) as u8, ch as u8);
        if col < lo || col > hi || row < r0 || row > r1 {
            return None;
        }
        let i = (row - r0) as usize * (hi as usize - lo as usize + 1) + (col - lo) as usize;
        self.table.get(i).filter(|m| !m.blank()).copied()
    }
    pub fn table(&self) -> &[Metrics] {
        &self.table
    }
    /// The glyph that is drawn for a character (the default character's when it is missing).
    pub fn glyph(&self, ch: u16) -> Option<Rc<Glyph>> {
        let ch = if self.metrics(ch).is_some() { ch } else { self.default };
        let m = self.metrics(ch)?;
        match &self.body {
            Body::Bitmap { pcf, map } => pcf.glyphs.get(&map(ch)).cloned(),
            Body::Outline { face, scale, map, cache } => {
                if let Some(g) = cache.borrow().get(&ch) {
                    return Some(g.clone());
                }
                let (w, h) = (m.rsb - m.lsb, m.ascent + m.descent);
                let mut bits = vec![0u8; (w * h).max(0) as usize];
                let id = face.glyph_id(char::from_u32(map(ch) as u32)?);
                if let Some(o) = face.outline_glyph(id.with_scale(*scale)) {
                    let b = o.px_bounds();
                    let (ox, oy) = (b.min.x as i32 - m.lsb, b.min.y as i32 + m.ascent);
                    o.draw(|x, y, c| {
                        let (x, y) = (x as i32 + ox, y as i32 + oy);
                        if c >= 0.45 && x >= 0 && y >= 0 && x < w && y < h {
                            bits[(y * w + x) as usize] = 1;
                        }
                    });
                }
                let g = Rc::new(Glyph { m, bits });
                cache.borrow_mut().insert(ch, g.clone());
                Some(g)
            }
        }
    }
    /// Width and bounds of a text: (ascent, descent, width, left, right).
    pub fn extents(&self, text: &[u16]) -> (i32, i32, i32, i32, i32) {
        let (mut a, mut d, mut w, mut l, mut r) = (i32::MIN, i32::MIN, 0, i32::MAX, i32::MIN);
        for ch in text {
            let Some(m) = self.metrics(*ch).or_else(|| self.metrics(self.default)) else { continue };
            a = a.max(m.ascent);
            d = d.max(m.descent);
            l = l.min(w + m.lsb);
            r = r.max(w + m.rsb);
            w += m.width;
        }
        if a == i32::MIN {
            (0, 0, 0, 0, 0)
        } else {
            (a, d, w, l, r)
        }
    }
    fn build(p: Plan, body: Body, get: impl Fn(u16) -> Option<Metrics>) -> Font {
        let last = if p.two_byte { 0xffffu32 } else { 0xff };
        let found: Vec<(u16, Metrics)> = (0..=last).filter_map(|c| get(c as u16).map(|m| (c as u16, m))).collect();
        let (mut lo, mut hi, mut r0, mut r1) = (255u8, 0u8, 255u8, 0u8);
        for (c, _) in &found {
            lo = lo.min(*c as u8);
            hi = hi.max(*c as u8);
            r0 = r0.min((c >> 8) as u8);
            r1 = r1.max((c >> 8) as u8);
        }
        if found.is_empty() {
            (lo, hi, r0, r1) = (0, 0, 0, 0);
        }
        let cols = hi as usize - lo as usize + 1;
        let mut table = vec![Metrics::default(); cols * (r1 as usize - r0 as usize + 1)];
        let first = found.first().map(|f| f.1).unwrap_or_default();
        let (mut min, mut max) = (first, first);
        for (c, m) in &found {
            table[((c >> 8) as usize - r0 as usize) * cols + (*c as u8 - lo) as usize] = *m;
            let f = |g: fn(i32, i32) -> i32, a: &Metrics| Metrics {
                lsb: g(a.lsb, m.lsb),
                rsb: g(a.rsb, m.rsb),
                width: g(a.width, m.width),
                ascent: g(a.ascent, m.ascent),
                descent: g(a.descent, m.descent),
            };
            min = f(i32::min, &min);
            max = f(i32::max, &max);
        }
        let all_exist = found.len() == table.len();
        Font { name: p.name, ascent: p.ascent, descent: p.descent, default: p.default, min, max, range: (lo, hi, r0, r1), props: p.props, all_exist, table, body }
    }
}

// ---------------------------------------------------------------- PCF files

fn parse_pcf(gz: &[u8]) -> Option<Pcf> {
    let mut d = Vec::new();
    flate2::read::GzDecoder::new(gz).read_to_end(&mut d).ok()?;
    let le = |o: usize| -> Option<u32> { Some(u32::from_le_bytes(d.get(o..o + 4)?.try_into().ok()?)) };
    if d.get(0..4)? != b"\x01fcp" {
        return None;
    }
    let mut tables = HashMap::new();
    for i in 0..le(4)? as usize {
        tables.insert(le(8 + i * 16)?, le(8 + i * 16 + 12)? as usize);
    }
    // Each table starts with its own format word, always little-endian.
    let open = |t: u32| -> Option<(usize, u32)> {
        let o = *tables.get(&t)?;
        Some((o + 4, le(o)?))
    };
    let u32at = |o: usize, f: u32| -> Option<u32> {
        let b: [u8; 4] = d.get(o..o + 4)?.try_into().ok()?;
        Some(if f & 4 != 0 { u32::from_be_bytes(b) } else { u32::from_le_bytes(b) })
    };
    let i16at = |o: usize, f: u32| -> Option<i32> {
        let b: [u8; 2] = d.get(o..o + 2)?.try_into().ok()?;
        Some(if f & 4 != 0 { i16::from_be_bytes(b) } else { i16::from_le_bytes(b) } as i32)
    };
    let (o, f) = open(1)?;
    let n = u32at(o, f)? as usize;
    let strings = o + 4 + n * 9 + (4 - n % 4) % 4 + 4;
    let text = |at: u32| -> Option<String> {
        let s = d.get(strings + at as usize..)?;
        Some(s[..s.iter().position(|b| *b == 0)?].iter().map(|b| *b as char).collect())
    };
    let mut props = Vec::new();
    for i in 0..n {
        let p = o + 4 + i * 9;
        let v = u32at(p + 5, f)?;
        props.push((text(u32at(p, f)?)?, if d[p + 4] != 0 { Prop::Str(text(v)?) } else { Prop::Int(v as i32) }));
    }
    let (o, f) = open(4)?;
    let mut ms = Vec::new();
    if f & 0x100 != 0 {
        for i in 0..i16at(o, f)? as u16 as usize {
            let b = d.get(o + 2 + i * 5..o + 7 + i * 5)?;
            let v = |k: usize| b[k] as i32 - 0x80;
            ms.push(Metrics { lsb: v(0), rsb: v(1), width: v(2), ascent: v(3), descent: v(4) });
        }
    } else {
        for i in 0..u32at(o, f)? as usize {
            let v = |k: usize| i16at(o + 4 + i * 12 + k * 2, f);
            ms.push(Metrics { lsb: v(0)?, rsb: v(1)?, width: v(2)?, ascent: v(3)?, descent: v(4)? });
        }
    }
    let (o, f) = open(8)?;
    let n = u32at(o, f)? as usize;
    let data = o + 4 + n * 4 + 16;
    let (pad, unit) = (1usize << (f & 3), 1usize << (f >> 4 & 3));
    let mut glyphs = Vec::new();
    for (i, m) in ms.iter().enumerate().take(n) {
        let at = data + u32at(o + 4 + i * 4, f)? as usize;
        let (w, h) = ((m.rsb - m.lsb).max(0) as usize, (m.ascent + m.descent).max(0) as usize);
        let stride = w.div_ceil(8).div_ceil(pad) * pad;
        let mut bits = vec![0u8; w * h];
        for y in 0..h {
            for x in 0..w {
                let mut byte = y * stride + x / 8;
                // Byte order inside the scanline unit, when it differs from the bit order.
                if (f & 4 != 0) != (f & 8 != 0) {
                    byte ^= unit - 1;
                }
                let b = *d.get(at + byte)?;
                bits[y * w + x] = if f & 8 != 0 { b >> (7 - x % 8) & 1 } else { b >> (x % 8) & 1 };
            }
        }
        glyphs.push(Rc::new(Glyph { m: *m, bits }));
    }
    let (o, f) = open(32)?;
    let v = |k: usize| i16at(o + k * 2, f);
    let (c0, c1, r0, r1, default) = (v(0)?, v(1)?, v(2)?, v(3)?, v(4)? as u16);
    let mut map = HashMap::new();
    let mut at = o + 10;
    for r in r0..=r1 {
        for c in c0..=c1 {
            let g = i16at(at, f)? as u16;
            at += 2;
            if g != 0xffff {
                map.insert((r << 8 | c) as u16, glyphs.get(g as usize)?.clone());
            }
        }
    }
    let (o, f) = open(2).or_else(|| open(256))?;
    Some(Pcf { glyphs: map, default, ascent: u32at(o + 8, f)? as i32, descent: u32at(o + 12, f)? as i32, props })
}

macro_rules! fonts {
    ($($n:literal),*) => { &[$(($n, include_bytes!(concat!("../assets/fonts/", $n, ".pcf.gz")))),*] };
}
static FILES: &[(&str, &[u8])] = fonts!(
    "6x13", "4x6", "5x7", "5x8", "6x9", "6x10", "6x12", "6x13B", "6x13O", "7x13", "7x13B", "7x13O", "7x14", "7x14B", "8x13", "8x13B", "8x13O", "9x15", "9x15B", "9x18",
    "9x18B", "10x20", "18x18ko", "cursor", "nil2"
);

fn same(c: u16) -> u16 {
    c
}
fn latin9(c: u16) -> u16 {
    match c {
        0xa4 => 0x20ac,
        0xa6 => 0x160,
        0xa8 => 0x161,
        0xb4 => 0x17d,
        0xb8 => 0x17e,
        0xbc => 0x152,
        0xbd => 0x153,
        0xbe => 0x178,
        c => c,
    }
}

/// The characters of the Symbol encoding from 0x20 and from 0xa0 on.
const SYMBOL: [&str; 2] = [
    " !∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼",
    "€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪\0〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭",
];
fn symbol(c: u16) -> u16 {
    let (row, at) = match c {
        0x20..=0x7e => (0, c - 0x20),
        0xa0..=0xfe => (1, c - 0xa0),
        _ => return 0,
    };
    SYMBOL[row].chars().nth(at as usize).map_or(0, |c| c as u16)
}

/// X family names and the system fonts that stand in for them, in order of preference.
const FAMILIES: &[(&str, &str, &str, &[&str])] = &[
    ("adobe", "helvetica", "p", &["Arial", "Helvetica", "Liberation Sans", "DejaVu Sans"]),
    ("adobe", "times", "p", &["Times New Roman", "Times", "Liberation Serif", "DejaVu Serif"]),
    ("adobe", "courier", "m", &["Courier New", "Courier", "Liberation Mono", "DejaVu Sans Mono"]),
    ("adobe", "new century schoolbook", "p", &["Georgia", "Times New Roman", "Liberation Serif"]),
    ("adobe", "symbol", "p", &["Lucida Sans Unicode", "Segoe UI Symbol", "Apple Symbols", "DejaVu Sans"]),
    ("b&h", "lucida", "p", &["Lucida Sans Unicode", "Lucida Grande", "DejaVu Sans"]),
    ("b&h", "lucidatypewriter", "m", &["Lucida Console", "Monaco", "DejaVu Sans Mono"]),
    ("bitstream", "charter", "p", &["Cambria", "Georgia", "Liberation Serif"]),
];
const SIZES: &[i32] = &[8, 10, 11, 12, 14, 17, 18, 20, 24, 25, 34];

struct Entry {
    name: String,
    file: usize,
    map: fn(u16) -> u16,
    two_byte: bool,
}

pub struct Fonts {
    entries: Vec<Entry>,
    parsed: Vec<Option<Rc<Pcf>>>,
    open: HashMap<String, std::rc::Weak<Font>>,
    db: Option<fontdb::Database>,
    faces: HashMap<fontdb::ID, Rc<FontVec>>,
    outlines: Vec<String>,
}

const ALIASES: &[(&str, &str)] = &[
    ("fixed", "-misc-fixed-medium-r-semicondensed--13-120-75-75-c-60-iso8859-1"),
    ("6x13bold", "-misc-fixed-bold-r-semicondensed--13-120-75-75-c-60-iso8859-1"),
    ("7x13bold", "-misc-fixed-bold-r-normal--13-120-75-75-c-70-iso8859-1"),
    ("7x14bold", "-misc-fixed-bold-r-normal--14-130-75-75-c-70-iso8859-1"),
    ("8x13bold", "-misc-fixed-bold-r-normal--13-120-75-75-c-80-iso8859-1"),
    ("9x15bold", "-misc-fixed-bold-r-normal--15-140-75-75-c-90-iso8859-1"),
    ("variable", "-adobe-helvetica-bold-r-normal--12-120-75-75-p-0-iso8859-1"),
];

/// Matches an X font pattern (`*` any text, `?` any character), both in lower case.
pub fn matches(pat: &[u8], s: &[u8]) -> bool {
    let (mut p, mut i, mut star) = (0, 0, None);
    while i < s.len() {
        if p < pat.len() && pat[p] == b'*' {
            star = Some((p, i));
            p += 1;
        } else if p < pat.len() && (pat[p] == b'?' || pat[p] == s[i]) {
            p += 1;
            i += 1;
        } else if let Some((sp, si)) = star {
            p = sp + 1;
            i = si + 1;
            star = Some((sp, si + 1));
        } else {
            return false;
        }
    }
    pat[p..].iter().all(|c| *c == b'*')
}

/// Files that can be opened by their short name (6x13).
fn short(i: usize) -> bool {
    FILES[i].0.contains('x') && FILES[i].0 != "18x18ko"
}

impl Default for Fonts {
    fn default() -> Self {
        Self::new()
    }
}

impl Fonts {
    pub fn new() -> Self {
        let mut f = Fonts { entries: vec![], parsed: FILES.iter().map(|_| None).collect(), open: HashMap::new(), db: None, faces: HashMap::new(), outlines: vec![] };
        for (i, (file, _)) in FILES.iter().enumerate() {
            let pcf = f.pcf(i);
            let name = pcf.props.iter().find_map(|(k, v)| match v {
                Prop::Str(s) if k == "FONT" && s.starts_with('-') => Some(s.to_lowercase()),
                _ => None,
            });
            let name = name.unwrap_or(file.to_string());
            if let Some(base) = name.strip_suffix("iso10646-1") {
                if short(i) {
                    f.entries.push(Entry { name: format!("{base}iso8859-1"), file: i, map: same, two_byte: false });
                    f.entries.push(Entry { name: format!("{base}iso8859-15"), file: i, map: latin9, two_byte: false });
                }
                f.entries.push(Entry { name: name.clone(), file: i, map: same, two_byte: true });
            } else {
                f.entries.push(Entry { name: file.to_string(), file: i, map: same, two_byte: false });
                if name != *file {
                    f.entries.push(Entry { name, file: i, map: same, two_byte: false });
                }
            }
        }
        f
    }
    fn pcf(&mut self, i: usize) -> Rc<Pcf> {
        self.parsed[i].get_or_insert_with(|| Rc::new(parse_pcf(FILES[i].1).expect("bundled font"))).clone()
    }
    fn db(&mut self) -> &fontdb::Database {
        self.db.get_or_insert_with(|| {
            let mut db = fontdb::Database::new();
            db.load_system_fonts();
            db
        })
    }
    /// The names of the outline fonts at the usual sizes, and their scalable (size 0) names.
    fn outline_names(&mut self) -> &[String] {
        if self.outlines.is_empty() {
            for (foundry, family, spacing, _) in FAMILIES {
                for weight in ["medium", "bold"] {
                    for slant in ["r", "o", "i"] {
                        for px in SIZES.iter().chain([&0]) {
                            let sets: &[&str] = if *family == "symbol" { &["adobe-fontspecific"] } else { &["iso8859-1", "iso10646-1"] };
                            for cs in sets {
                                let res = if *px == 0 { 0 } else { 75 };
                                self.outlines.push(format!("-{foundry}-{family}-{weight}-{slant}-normal--{px}-{}-{res}-{res}-{spacing}-0-{cs}", px * 10));
                            }
                        }
                    }
                }
            }
        }
        &self.outlines
    }
    pub fn list(&mut self, pattern: &str, max: usize) -> Vec<String> {
        let p = pattern.to_lowercase();
        let hit = |n: &str| matches(p.as_bytes(), n.as_bytes());
        let mut out: Vec<String> = self.entries.iter().map(|e| e.name.clone()).filter(|n| hit(n)).collect();
        out.extend(ALIASES.iter().map(|a| a.0.to_string()).filter(|n| hit(n)));
        out.extend((0..FILES.len()).filter(|i| short(*i)).map(|i| FILES[i].0.to_lowercase()).filter(|n| hit(n)));
        if out.len() < max {
            out.extend(self.outline_names().iter().filter(|n| hit(n)).cloned());
        }
        out.truncate(max);
        out
    }
    pub fn open(&mut self, name: &str) -> Option<Rc<Font>> {
        let key = name.to_lowercase();
        if let Some(f) = self.open.get(&key).and_then(|w| w.upgrade()) {
            return Some(f);
        }
        let want = ALIASES.iter().find(|a| a.0 == key).map(|a| a.1.to_string()).unwrap_or(key.clone());
        let file = (0..FILES.len()).find(|i| short(*i) && FILES[*i].0.eq_ignore_ascii_case(&want));
        let index = match file {
            Some(i) => self.entries.iter().position(|e| e.file == i),
            None => self.entries.iter().position(|e| matches(want.as_bytes(), e.name.as_bytes())),
        };
        let font = match index {
            Some(i) => {
                let e = &self.entries[i];
                let (file, map, two_byte, name) = (e.file, e.map, e.two_byte, e.name.clone());
                let pcf = self.pcf(file);
                let mut props = pcf.props.clone();
                props.iter_mut().filter(|p| p.0 == "FONT").for_each(|p| p.1 = Prop::Str(name.clone()));
                let default = if pcf.default <= 255 || two_byte { pcf.default } else { 0 };
                let plan = Plan { name, ascent: pcf.ascent, descent: pcf.descent, default, two_byte, props };
                Font::build(plan, Body::Bitmap { pcf: pcf.clone(), map }, |c| pcf.glyphs.get(&map(c)).map(|g| g.m))
            }
            None => self.outline(&want)?,
        };
        let font = Rc::new(font);
        self.open.retain(|_, w| w.strong_count() > 0);
        self.open.insert(key, Rc::downgrade(&font));
        Some(font)
    }
    /// An outline font for an X name such as -*-helvetica-medium-r-normal--14-*-*-*-*-*-iso8859-1.
    fn outline(&mut self, pattern: &str) -> Option<Font> {
        let full = self.outline_names().iter().find(|n| matches(pattern.as_bytes(), n.as_bytes())).cloned();
        let mut f: Vec<String> = full.as_deref().unwrap_or(pattern).split('-').skip(1).map(String::from).collect();
        if f.len() != 14 {
            return None;
        }
        let size = |v: i32| Some(v).filter(|v| (2..=500).contains(v));
        let points = || f[7].parse::<i32>().ok().map(|p| (p * f[9].parse().unwrap_or(75).max(50) + 360) / 720);
        let px = f[6].parse().ok().and_then(size).or_else(|| points().and_then(size)).unwrap_or(12);
        let (bold, slant) = (f[2].contains("bold"), f[3] == "i" || f[3] == "o");
        let (two_byte, map): (bool, fn(u16) -> u16) = match (f[12].as_str(), f[13].as_str()) {
            ("adobe", "fontspecific") => (false, symbol),
            ("iso8859", "1" | "*") | ("*", "1" | "*") => (false, same),
            ("iso10646", _) => (true, same),
            _ => return None,
        };
        let known = FAMILIES.iter().find(|k| matches(f[1].as_bytes(), k.1.as_bytes()));
        let names: Vec<String> = known.map(|k| k.3.iter().map(|s| s.to_string()).collect()).unwrap_or_else(|| vec![f[1].clone()]);
        let id = {
            let db = self.db();
            let installed = |n: &String| db.faces().flat_map(|f| &f.families).find(|f| f.0.eq_ignore_ascii_case(n)).map(|f| f.0.clone());
            let names: Vec<String> = names.iter().filter_map(installed).collect();
            let families: Vec<fontdb::Family> = names.iter().map(|n| fontdb::Family::Name(n)).collect();
            db.query(&fontdb::Query {
                families: &families,
                weight: if bold { fontdb::Weight::BOLD } else { fontdb::Weight::NORMAL },
                style: if slant { fontdb::Style::Italic } else { fontdb::Style::Normal },
                ..Default::default()
            })?
        };
        let face = match self.faces.get(&id) {
            Some(f) => f.clone(),
            None => {
                let face = Rc::new(self.db().with_face_data(id, |d, i| FontVec::try_from_vec_and_index(d.to_vec(), i).ok())??);
                self.faces.insert(id, face.clone());
                face
            }
        };
        let scale = PxScale::from(px as f32 * face.height_unscaled() / face.units_per_em().unwrap_or(1000.0));
        let s = face.as_scaled(scale);
        let measure = |c: u16| -> Option<Metrics> {
            let id = face.glyph_id(char::from_u32(map(c) as u32)?);
            if id.0 == 0 {
                return None;
            }
            let width = (s.h_advance(id).round() as i32).max(1);
            Some(match face.outline_glyph(id.with_scale(scale)) {
                Some(o) => {
                    let b = o.px_bounds();
                    Metrics { lsb: b.min.x as i32, rsb: b.max.x as i32, width, ascent: -b.min.y as i32, descent: b.max.y as i32 }
                }
                None => Metrics { width, ..Default::default() },
            })
        };
        let set = [(6, px.to_string()), (7, (px * 10).to_string()), (8, "75".into()), (9, "75".into()), (11, "0".into())];
        set.into_iter().for_each(|(i, v)| f[i] = v);
        if f[12] != "adobe" {
            (f[12], f[13]) = (if two_byte { "iso10646" } else { "iso8859" }.into(), "1".into());
        }
        for (i, d) in [(0, "misc"), (2, "medium"), (3, "r"), (4, "normal"), (5, ""), (10, "p")] {
            if f[i] == "*" {
                f[i] = known.filter(|_| i == 0).map(|k| k.0).unwrap_or(d).into();
            }
        }
        let name = format!("-{}", f.join("-"));
        let text = |k: &str, v: &str| (k.to_string(), Prop::Str(v.to_string()));
        let int = |k: &str, v: i32| (k.to_string(), Prop::Int(v));
        let props = vec![text("FONT", &name), text("FAMILY_NAME", &f[1]), int("PIXEL_SIZE", px), int("POINT_SIZE", px * 10), int("RESOLUTION_X", 75), int("RESOLUTION_Y", 75)];
        let plan = Plan { name, ascent: s.ascent().round() as i32, descent: (-s.descent()).round() as i32, default: 0, two_byte, props };
        Some(Font::build(plan, Body::Outline { face: face.clone(), scale, map, cache: RefCell::default() }, measure))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn patterns() {
        assert!(matches(b"-*-fixed-*-iso8859-1", b"-misc-fixed-medium-r-iso8859-1"));
        assert!(matches(b"6x1?", b"6x13") && !matches(b"6x1?", b"6x1"));
        assert!(matches(b"*", b"") && !matches(b"a*b", b"ac"));
    }
    #[test]
    fn symbol_encoding() {
        // Ends of both rows and a few in between, from the encoding's definition.
        assert_eq!([0x61, 0x70, 0x7e, 0xb9, 0xd6, 0xf2, 0xfe].map(|c| char::from_u32(symbol(c) as u32).unwrap()), ['α', 'π', '∼', '≠', '√', '∫', '⎭']);
    }
    #[test]
    fn bundled_fonts() {
        let mut f = Fonts::new();
        let fixed = f.open("fixed").unwrap();
        assert_eq!((fixed.ascent, fixed.descent), (11, 2));
        assert_eq!(fixed.extents(&[b'H' as u16, b'i' as u16]).2, 12);
        assert!(fixed.glyph(b'A' as u16).unwrap().bits.contains(&1));
        assert!(f.open("cursor").unwrap().glyph(68).is_some());
        assert!(f.open("nil2").is_some() && f.open("no-such-font").is_none());
        for i in (0..FILES.len()).filter(|i| short(*i)) {
            assert!(f.open(FILES[i].0).is_some(), "{}", FILES[i].0);
        }
        let ko = f.open("-misc-fixed-*-ko-18-*-iso10646-1").unwrap();
        assert!(ko.glyph(0xd55c).is_some(), "a Korean syllable");
        assert!(f.list("*fixed*iso10646-1", 100).len() > 20);
    }
    #[cfg(windows)]
    #[test]
    fn system_fonts_under_x_names() {
        let mut f = Fonts::new();
        let h = f.open("-*-helvetica-medium-r-normal--14-*-*-*-*-*-iso8859-1").unwrap();
        assert!((10..=18).contains(&h.ascent), "{}", h.ascent);
        assert!(h.extents(&[b'W' as u16]).2 > h.extents(&[b'i' as u16]).2);
        assert!(h.glyph(b'W' as u16).unwrap().bits.iter().filter(|b| **b == 1).count() > 10);
    }
}
