//! The fonts the engine knows: names, widths, outlines. The window hands them over as files; every width in a
//! layout comes from here, so the screen, the printer and a PDF file agree.
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;
use ttf_parser::{name_id, Face};

pub struct FontData {
    pub id: usize,
    pub family: String,
    pub names: Vec<String>,
    pub bold: bool,
    pub italic: bool,
    pub weight: u16,
    pub data: Arc<Vec<u8>>,
    pub index: u32,
    pub upem: f32,
    pub ascent: f32,
    pub descent: f32,
    adv: RefCell<HashMap<char, Option<f32>>>,
}
impl FontData {
    pub fn face(&self) -> Face<'_> {
        Face::parse(&self.data, self.index).expect("the font was read before")
    }
    /// The advance of a letter for size 1; none when the font does not have it.
    pub fn advance(&self, c: char) -> Option<f32> {
        if let Some(v) = self.adv.borrow().get(&c) {
            return *v;
        }
        let f = self.face();
        // Hangul text is dense: read a whole neighbourhood at once.
        let base = c as u32 & !0x7F;
        let mut m = self.adv.borrow_mut();
        for x in (base..base + 128).filter_map(char::from_u32) {
            let v = f.glyph_index(x).filter(|g| g.0 != 0).and_then(|g| f.glyph_hor_advance(g)).map(|a| a as f32 / self.upem);
            m.insert(x, v);
        }
        m.get(&c).copied().flatten()
    }
}

#[derive(Default)]
pub struct Book {
    pub fonts: Vec<Arc<FontData>>,
    by_name: HashMap<String, Vec<usize>>,
    found: HashMap<(String, bool, bool), Option<usize>>,
    fallback: HashMap<(char, bool), Option<usize>>,
    widths: HashMap<(String, bool), HashMap<char, f32>>,
    /// Grows with each new font: layouts made before are out of date.
    pub stamp: u64,
}
thread_local! {
    static BOOK: RefCell<Book> = RefCell::new(Book::default());
}
pub fn with<R>(f: impl FnOnce(&mut Book) -> R) -> R {
    BOOK.with(|b| f(&mut b.borrow_mut()))
}
pub fn get(id: usize) -> Option<Arc<FontData>> {
    with(|b| b.fonts.get(id).cloned())
}
pub fn stamp() -> u64 {
    with(|b| b.stamp)
}

fn key(name: &str) -> String {
    name.chars().filter(|c| !c.is_whitespace() && *c != '-' && *c != '_').flat_map(char::to_lowercase).collect()
}

/// Fonts that stand in for one another, best first. The last resort is the serif or the sans-serif of the program.
const ALIKE: [&[&str]; 9] = [
    &["함초롬바탕", "HCR Batang", "한컴바탕", "함초롬바탕 확장", "바탕", "Batang", "신명조", "한양신명조", "HY신명조", "휴먼명조", "명조", "바탕체", "BatangChe", "궁서", "Gungsuh", "나눔명조", "NanumMyeongjo", "Noto Serif KR", "HY견명조", "견명조", "신명 중명조", "신명 신명조", "윤명조", "문체부 바탕체", "KoPub바탕체", "KoPubWorld바탕체"],
    &["함초롬돋움", "HCR Dotum", "한컴돋움", "돋움", "Dotum", "맑은 고딕", "Malgun Gothic", "굴림", "Gulim", "돋움체", "DotumChe", "굴림체", "GulimChe", "한양중고딕", "중고딕", "HY중고딕", "HY견고딕", "견고딕", "휴먼고딕", "나눔고딕", "NanumGothic", "나눔바른고딕", "한컴 윤고딕 230", "한컴 윤고딕 240", "Noto Sans KR", "KoPub돋움체", "문체부 돋움체", "HY헤드라인M", "신명 중고딕", "신명 태고딕"],
    &["Times New Roman", "Times", "Liberation Serif", "Cambria", "Georgia", "Garamond"],
    &["Arial", "Helvetica", "Liberation Sans", "Calibri", "Segoe UI", "Tahoma", "Verdana"],
    &["Courier New", "Consolas", "Liberation Mono", "D2Coding", "나눔고딕코딩", "NanumGothicCoding"],
    &["Symbol", "Segoe UI Symbol"],
    &["Wingdings", "Segoe UI Symbol"],
    &["HancomEQN", "HYhwpEQ", "Cambria Math", "Latin Modern Math"],
    &["궁서체", "궁서", "Gungsuh", "GungsuhChe"],
];
/// Is this the name of a font whose plain letters are as heavy as bold ones?
fn is_heavy(name: &str) -> bool {
    let k = key(name);
    ["견명조", "견고딕", "태명조", "태고딕", "헤드라인", "black", "heavy", "extrabold"].iter().any(|s| k.contains(s))
}
/// Is this the name of a font with serifs?
pub fn is_serif(name: &str) -> bool {
    let k = key(name);
    ["바탕", "명조", "batang", "myeongjo", "serif", "times", "궁서", "cambria", "georgia", "garamond", "gungsuh"].iter().any(|s| k.contains(s)) && !k.contains("sans")
}

impl Book {
    /// Adds the fonts of a file: their numbers.
    pub fn add(&mut self, data: Vec<u8>, only: Option<u32>) -> Vec<usize> {
        let n = ttf_parser::fonts_in_collection(&data).unwrap_or(1);
        let data = Arc::new(data);
        let mut out = vec![];
        for index in (0..n).filter(|i| only.is_none_or(|o| o == *i)) {
            let Ok(f) = Face::parse(&data, index) else { continue };
            let mut names: Vec<String> = vec![];
            for r in f.names() {
                if [name_id::FAMILY, name_id::TYPOGRAPHIC_FAMILY, name_id::FULL_NAME].contains(&r.name_id) {
                    let s = r.to_string().or_else(|| (r.platform_id == ttf_parser::PlatformId::Macintosh).then(|| r.name.iter().map(|b| *b as char).collect()));
                    if let Some(s) = s.filter(|s| !s.is_empty()) {
                        if !names.contains(&s) {
                            names.push(s);
                        }
                    }
                }
            }
            let Some(family) = names.first().cloned() else { continue };
            if let Some(old) = self.fonts.iter().find(|x| x.names == names && x.bold == f.is_bold() && x.italic == f.is_italic()) {
                out.push(old.id);
                continue;
            }
            let upem = f.units_per_em() as f32;
            let id = self.fonts.len();
            for k in &names {
                self.by_name.entry(key(k)).or_default().push(id);
            }
            self.fonts.push(Arc::new(FontData {
                id, family, names, bold: f.is_bold(), italic: f.is_italic(), weight: f.weight().to_number(), upem,
                ascent: f.ascender() as f32 / upem, descent: f.descender() as f32 / upem, data: data.clone(), index, adv: Default::default(),
            }));
            out.push(id);
        }
        self.found.clear();
        self.fallback.clear();
        self.widths.clear();
        self.stamp += 1;
        out
    }
    /// Families, for the font lists of the window.
    pub fn list(&self) -> Vec<String> {
        let mut v: Vec<String> = self.fonts.iter().map(|f| f.names.iter().find(|n| !n.is_ascii()).unwrap_or(&f.family).clone()).collect();
        v.sort();
        v.dedup();
        v
    }
    pub fn has(&self, name: &str) -> bool {
        self.by_name.contains_key(&key(name))
    }
    fn named(&self, name: &str, bold: bool, italic: bool) -> Option<usize> {
        let list = self.by_name.get(&key(name))?;
        list.iter().copied().min_by_key(|i| {
            let f = &self.fonts[*i];
            (f.bold != bold) as u8 * 2 + (f.italic != italic) as u8
        })
    }
    /// The font for a name, or the nearest there is.
    pub fn find(&mut self, name: &str, bold: bool, italic: bool) -> Option<usize> {
        let k = (name.to_string(), bold, italic);
        if let Some(v) = self.found.get(&k) {
            return *v;
        }
        let mut v = self.named(name, bold, italic);
        // For a heavy font that is not here a bold one stands in.
        let bold = bold || is_heavy(name);
        if v.is_none() {
            let me = key(name);
            for group in ALIKE.iter().filter(|g| g.iter().any(|n| key(n) == me)) {
                v = v.or_else(|| group.iter().find_map(|n| self.named(n, bold, italic)));
            }
        }
        v = v.or_else(|| self.stand_in(is_serif(name), bold, italic));
        self.found.insert(k, v);
        v
    }
    fn stand_in(&self, serif: bool, bold: bool, italic: bool) -> Option<usize> {
        let (a, b) = if serif { (0, 1) } else { (1, 0) };
        [a, b].iter().flat_map(|g| ALIKE[*g].iter()).find_map(|n| self.named(n, bold, italic)).or(if self.fonts.is_empty() { None } else { Some(0) })
    }
    /// The font a letter is drawn with: the one asked for, or any that has the letter.
    pub fn pick(&mut self, name: &str, bold: bool, italic: bool, c: char) -> Option<(usize, f32)> {
        let first = self.find(name, bold, italic)?;
        if let Some(a) = self.fonts[first].advance(c) {
            return Some((first, a));
        }
        let serif = is_serif(name);
        if let Some(v) = self.fallback.get(&(c, serif)) {
            return v.and_then(|i| Some((i, self.fonts[i].advance(c)?)));
        }
        let mut order: Vec<usize> = [serif, !serif].iter().flat_map(|s| ALIKE[!*s as usize].iter()).filter_map(|n| self.named(n, bold, italic)).collect();
        order.extend(0..self.fonts.len());
        let v = order.into_iter().find(|i| self.fonts[*i].advance(c).is_some());
        self.fallback.insert((c, serif), v);
        v.and_then(|i| Some((i, self.fonts[i].advance(c)?)))
    }
    /// The names to try, best first, for a font that is not here: what the window should look for.
    pub fn wishes(name: &str) -> Vec<String> {
        let me = key(name);
        let mut out = vec![name.to_string()];
        for g in ALIKE.iter().filter(|g| g.iter().any(|n| key(n) == me)) {
            out.extend(g.iter().map(|s| s.to_string()));
        }
        if out.len() == 1 {
            out.extend(ALIKE[!is_serif(name) as usize].iter().map(|s| s.to_string()));
        }
        out
    }
}

/// The width a letter must have when the font asked for is not here but its measures are known.
fn known_width(name: &str, bold: bool, c: char) -> Option<f32> {
    use crate::metrics::{METRICS, SYMBOLS};
    let me = key(name);
    let find = |n: &str| METRICS.iter().find(|m| m.name.strip_suffix('*').map_or(!bold && key(m.name) == key(n), |b| bold && key(b) == key(n))).or(METRICS.iter().find(|m| key(m.name) == key(n)));
    let m = find(name).or_else(|| match () {
        _ if key("HCR Batang") == me || me.starts_with("함초롬바탕") || me == "한컴바탕" => find("함초롬바탕"),
        _ if key("HCR Dotum") == me || me.starts_with("함초롬돋움") || me == "한컴돋움" => find("함초롬돋움"),
        _ if me == "malgungothic" => find("맑은 고딕"),
        _ if me == "batang" || me == "gungsuh" => find("바탕"),
        _ if me == "dotum" || me == "gulim" => find("돋움"),
        _ if ["times", "liberationserif"].contains(&&me[..]) => find("Times New Roman"),
        _ if ["helvetica", "liberationsans"].contains(&&me[..]) => find("Arial"),
        _ if ["명조", "궁서", "바탕"].iter().any(|k| me.contains(k)) => find("바탕"),
        _ if ["고딕", "돋움", "굴림", "헤드라인", "그래픽", "샘물", "옛체", "필기"].iter().any(|k| me.contains(k)) && !me.contains("나눔") => find("돋움"),
        _ => None,
    })?;
    let v = match c as u32 {
        32..=126 => m.ascii[c as usize - 32],
        0xAC00..=0xD7A3 | 0x3131..=0x318E => m.hangul,
        0x4E00..=0x9FFF | 0xF900..=0xFAFF => m.hanja,
        _ => m.symbols[SYMBOLS.binary_search(&c).ok()?],
    };
    (v > 0).then_some(v as f32 / 1000.0)
}
/// Lines of boxes: thin, thick, double, thin again.
pub const LINES: [char; 44] = [
    '┌', '┬', '┐', '├', '┼', '┤', '└', '┴', '┘', '─', '│', '┏', '┳', '┓', '┣', '╋', '┫', '┗', '┻', '┛', '━', '┃',
    '╔', '╦', '╗', '╠', '╬', '╣', '╚', '╩', '╝', '═', '║', '┌', '┬', '┐', '├', '┼', '┤', '└', '┴', '┘', '─', '│',
];
/// What stands for a letter of the private areas, where its font is not here: the old symbol font
/// (U+F020 …) and the symbols of HWP (U+F0000 …).
pub fn symbol(c: char) -> Option<char> {
    let n = c as u32;
    let digit = |at: u32| char::from_u32(0x2460 + n - at);
    Some(match n {
        0xF06C => '●', 0xF06E => '■', 0xF071 => '❑', 0xF075 => '◆', 0xF076 => '❖', 0xF09E | 0xF0A0 => '·', 0xF09F => '•', 0xF0A7 => '▪', 0xF0A8 => '◻',
        0xF0D8 => '➢', 0xF0E0 => '→', 0xF0E8 => '➔', 0xF0F2 => '⇩', 0xF0FC => '✓', 0xF0FE => '☑',
        // The old spelling of the name of the letters.
        0xF53A => '한',
        0xF003B => '/', 0xF00DA => '예', 0xF0288 => '⓪', 0xF0289..=0xF0291 => digit(0xF0289)?, 0xF02B1..=0xF02B9 => digit(0xF02B1)?, 0xF02EF => '⋄', 0xF03A0 => '⏎', 0xF03C5 => '❏',
        0xF0806..=0xF0831 => LINES[n as usize - 0xF0806],
        0xF0854 => '『', 0xF0855 => '』',
        0xF0000..=0xF0FFF => '▪',
        _ => return None,
    })
}
/// The font a letter is drawn with, its width there, and the width it takes.
pub fn choose(name: &str, bold: bool, italic: bool, c: char) -> Option<(usize, f32, f32)> {
    // No font has the letter: the window may still find one.
    pick_known(name, bold, italic, c).or_else(|| { let w = known_width(name, bold, c).unwrap_or(if (c as u32) < 0x1100 { 0.5 } else { 1.0 }); Some((MISSING, w, w)) })
}
/// The number that stands for "none of ours".
pub const MISSING: usize = u16::MAX as usize;
fn pick_known(name: &str, bold: bool, italic: bool, c: char) -> Option<(usize, f32, f32)> {
    with(|b| {
        let (f, own) = b.pick(name, bold, italic, c)?;
        if b.has(name) {
            return Some((f, own, own));
        }
        let k = (name.to_string(), bold);
        let row = b.widths.entry(k).or_default();
        let w = *row.entry(c).or_insert_with(|| known_width(name, bold, c).unwrap_or(own));
        Some((f, own, w))
    })
}

/// One font of a collection as a file of its own.
pub fn single(f: &FontData) -> Vec<u8> {
    let d = &f.data;
    if !d.starts_with(b"ttcf") {
        return d.to_vec();
    }
    let u32_at = |i: usize| u32::from_be_bytes(d[i..i + 4].try_into().unwrap()) as usize;
    let at = u32_at(12 + f.index as usize * 4);
    let n = u16::from_be_bytes([d[at + 4], d[at + 5]]) as usize;
    let head = 12 + n * 16;
    let mut out = d[at..at + head].to_vec();
    for i in 0..n {
        let r = at + 12 + i * 16;
        let (from, len) = (u32_at(r + 8), u32_at(r + 12));
        let here = out.len() as u32;
        out[12 + i * 16 + 8..12 + i * 16 + 12].copy_from_slice(&here.to_be_bytes());
        out.extend(d.get(from..from + len).unwrap_or(&[]));
        out.resize(out.len().div_ceil(4) * 4, 0);
    }
    out
}

/// One step of an outline; y grows downwards, size 1.
#[derive(Clone, Copy, Debug)]
pub enum Seg {
    M(f32, f32),
    L(f32, f32),
    C(f32, f32, f32, f32, f32, f32),
    Z,
}
struct Pen {
    out: Vec<Seg>,
    k: f32,
    at: (f32, f32),
}
impl ttf_parser::OutlineBuilder for Pen {
    fn move_to(&mut self, x: f32, y: f32) {
        self.at = (x * self.k, -y * self.k);
        self.out.push(Seg::M(self.at.0, self.at.1));
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.at = (x * self.k, -y * self.k);
        self.out.push(Seg::L(self.at.0, self.at.1));
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (a, q, b) = (self.at, (x1 * self.k, -y1 * self.k), (x * self.k, -y * self.k));
        let t = 2.0 / 3.0;
        self.out.push(Seg::C(a.0 + t * (q.0 - a.0), a.1 + t * (q.1 - a.1), b.0 + t * (q.0 - b.0), b.1 + t * (q.1 - b.1), b.0, b.1));
        self.at = b;
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let k = self.k;
        self.at = (x * k, -y * k);
        self.out.push(Seg::C(x1 * k, -y1 * k, x2 * k, -y2 * k, x * k, -y * k));
    }
    fn close(&mut self) {
        self.out.push(Seg::Z);
    }
}
pub fn outline(f: &FontData, c: char) -> Vec<Seg> {
    let face = f.face();
    let mut p = Pen { out: vec![], k: 1.0 / f.upem, at: (0.0, 0.0) };
    if let Some(g) = face.glyph_index(c) {
        face.outline_glyph(g, &mut p);
    }
    p.out
}
