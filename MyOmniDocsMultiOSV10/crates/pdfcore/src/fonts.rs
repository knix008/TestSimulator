//! Fonts for text the editor writes into a document.
//!
//! Text the standard sans font can show (its encoding covers Western European letters) is written
//! with it. Anything else (Korean, Chinese characters, Greek, …) is written with a font that has the
//! characters, embedded as a subset: a composite font (`Type0`, `Identity-H`) whose codes are glyph
//! numbers, with a `ToUnicode` map so the text stays searchable and copyable. When more text is added
//! later, the same embedded font grows to hold the new glyphs.
//!
//! Font files come from fonts registered with `pdf.fontAdd` (the web page passes one it can read) or
//! from a provider the host installs (the desktop app looks through the system's fonts).

use crate::content::{font_dict, lit, winansi};
use crate::obj::{flate_stream, name, Dict, Model, Obj};
use crate::sfnt::Face;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, OnceLock};

/// What a font is wanted for.
#[derive(Clone, Debug, Default)]
pub struct Query {
    /// Characters the font must have.
    pub chars: String,
    pub bold: bool,
    pub italic: bool,
    /// "sans", "serif", "mono" or empty for any.
    pub style: String,
    /// A family to prefer (e.g. the regular face's, for its bold).
    pub family: String,
    /// Advance widths (1/1000 em) to match: the face stands in for a font with these metrics.
    pub widths: Vec<(char, f32)>,
}

/// A font file and the face in it.
pub type FontFile = (Vec<u8>, u32);
type Provider = Box<dyn Fn(&Query) -> Option<FontFile> + Send + Sync>;

static PROVIDER: OnceLock<Provider> = OnceLock::new();
static FACES: Mutex<Vec<Arc<Face>>> = Mutex::new(Vec::new());
static FAILED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

#[cfg(not(target_arch = "wasm32"))]
fn system(q: &Query) -> Option<FontFile> {
    crate::sysfonts::find(q)
}

#[cfg(target_arch = "wasm32")]
fn system(_: &Query) -> Option<FontFile> {
    None
}

/// Install the host's font source (once; later calls are ignored).
pub fn set_provider(p: impl Fn(&Query) -> Option<FontFile> + Send + Sync + 'static) {
    let _ = PROVIDER.set(Box::new(p));
}

/// Add a font file (all its faces, or with `needed` only the faces that have those characters).
/// Returns the names of the faces kept.
pub fn register(data: Vec<u8>, needed: Option<&str>) -> Result<Vec<String>, String> {
    let data = Arc::new(data);
    let n = crate::sfnt::face_count(&data);
    let mut names = Vec::new();
    let mut parsed = false;
    let mut faces = FACES.lock().map_err(|_| "fonts poisoned")?;
    for i in 0..n.min(64) {
        if let Some(f) = Face::parse(data.clone(), i) {
            parsed = true;
            if needed.is_some_and(|s| !f.covers(s)) {
                continue;
            }
            names.push(f.ps_name.clone());
            if !faces.iter().any(|g| g.ps_name == f.ps_name) {
                faces.push(Arc::new(f));
            }
        }
    }
    if !parsed {
        return Err("not a TrueType or OpenType font".into());
    }
    Ok(names)
}

/// Whether some font for `chars` is at hand (registered or from the host).
pub fn available(chars: &str) -> bool {
    find(&Query { chars: chars.into(), ..Default::default() }).is_some()
}

fn style_of(f: &Face) -> &'static str {
    if f.fixed_pitch {
        "mono"
    } else if (11..=13).contains(&f.serif_style) {
        "sans"
    } else if (2..=10).contains(&f.serif_style) {
        "serif"
    } else {
        ""
    }
}

/// A face with every character of the query, the closest in weight, slant and style.
pub fn find(q: &Query) -> Option<Arc<Face>> {
    let score = |f: &Face| {
        let mut s = 0i32;
        s += if (f.weight >= 600) == q.bold { 4 } else { 0 };
        s += if f.italic == q.italic { 2 } else { 0 };
        s += if q.style.is_empty() || style_of(f) == q.style { 3 } else { 0 };
        s += if f.cff { 0 } else { 1 };
        s += if !q.family.is_empty() && crate::substitute::plain(&f.family) == crate::substitute::plain(&q.family) { 8 } else { 0 };
        s
    };
    if q.bold && q.family.is_empty() {
        // The bold of the family regular text would use.
        if let Some(reg) = find(&Query { bold: false, ..q.clone() }) {
            let fam = Query { family: reg.family.clone(), ..q.clone() };
            if let Some(b) = find(&fam) {
                return Some(b);
            }
        }
    }
    let known = {
        let faces = FACES.lock().ok()?;
        faces.iter().rev().filter(|f| f.covers(&q.chars)).max_by_key(|f| score(f)).cloned()
    };
    if let Some(b) = known.as_ref().filter(|b| q.widths.is_empty() && score(b) >= if q.family.is_empty() { 9 } else { 17 }) {
        return Some(b.clone());
    }
    let key = format!("{}|{}|{}|{}|{}", q.chars, q.bold, q.italic, q.style, q.family);
    if FAILED.lock().ok()?.contains(&key) {
        return known;
    }
    let found = match PROVIDER.get() {
        Some(p) => p(q),
        None => system(q),
    };
    let face = found.and_then(|(data, index)| Face::parse(Arc::new(data), index)).filter(|f| f.covers(&q.chars));
    let Some(face) = face.map(Arc::new) else {
        FAILED.lock().ok()?.insert(key);
        return known;
    };
    let mut faces = FACES.lock().ok()?;
    if let Some(f) = faces.iter().find(|f| f.ps_name == face.ps_name) {
        return Some(f.clone());
    }
    faces.push(face.clone());
    Some(face)
}

/// Text ready for a content stream.
#[derive(Clone, Debug)]
pub struct Shaped {
    /// The font object.
    pub font: u32,
    pub enc: Vec<u8>,
    /// Advance in 1/1000 em.
    pub w: f64,
    pub cid: bool,
    /// Letters that join or run to the left: every glyph where it stands (shape.rs), and the text.
    pub placed: Option<(Vec<crate::shape::Placed>, String)>,
}

impl Shaped {
    /// The instructions that show it at a font size, inside a text object with the font set.
    pub fn paint(&self, size: f64) -> String {
        let Some((glyphs, says)) = &self.placed else { return format!("{} Tj", self.show()) };
        let actual: String = std::iter::once(0xFEFF).chain(says.encode_utf16()).map(|u| format!("{u:04X}")).collect();
        let mut s = format!("/Span <</ActualText <{actual}>>> BDC [");
        let (mut pen, mut up) = (0.0, 0.0);
        for g in glyphs {
            if (g.y - up).abs() > 0.5 {
                up = g.y;
                s += &format!("] TJ {} Ts [", crate::content::n(up * size / 1000.0));
            }
            if (g.x - pen).abs() > 0.5 {
                s += &crate::content::n(pen - g.x);
            }
            s += &format!("<{:04X}>", g.gid);
            pen = g.x + g.adv;
        }
        if (self.w - pen).abs() > 0.5 {
            s += &crate::content::n(pen - self.w);
        }
        s += "] TJ ";
        if up != 0.0 {
            s += "0 Ts ";
        }
        s + "EMC"
    }

    /// The string operand (`(…)` or `<…>`).
    fn show(&self) -> String {
        if self.cid {
            let mut s = String::with_capacity(self.enc.len() * 2 + 2);
            s.push('<');
            for b in &self.enc {
                s += &format!("{b:02X}");
            }
            s.push('>');
            s
        } else {
            lit(&self.enc)
        }
    }
    /// Width at a font size, in points.
    pub fn width(&self, size: f64) -> f64 {
        self.w * size / 1000.0
    }
}

/// Whether the standard font shows every character of `s`.
pub fn standard_can_show(s: &str) -> bool {
    winansi(s).iter().zip(s.chars()).all(|(&b, c)| b != b'?' || c == '?')
}

/// Shapes text for one operation: reuses the font objects it made.
pub struct Writer {
    bold: bool,
    std: Option<u32>,
    uni: Vec<(Arc<Face>, u32)>,
}

const MARK: &str = "OmniFace";

impl Writer {
    pub fn new(bold: bool) -> Writer {
        Writer { bold, std: None, uni: Vec::new() }
    }

    /// Use an existing standard font object.
    pub fn with_standard(mut self, font: u32) -> Writer {
        self.std = Some(font);
        self
    }

    /// The standard font object (made on first use).
    pub fn standard(&mut self, m: &mut Model) -> u32 {
        *self.std.get_or_insert_with(|| m.add(font_dict(self.bold)))
    }

    /// Encode `s` with the standard font when it can show it, else with an embedded font that has the
    /// characters (the standard font with `?` for unknown characters when no such font is at hand).
    pub fn shape(&mut self, m: &mut Model, s: &str) -> Shaped {
        if standard_can_show(s) {
            return self.standard_shape(m, s);
        }
        let face = self
            .uni
            .iter()
            .find(|(f, _)| f.covers(s))
            .map(|(f, _)| f.clone())
            .or_else(|| find(&Query { chars: s.into(), bold: self.bold, ..Default::default() }))
            .or_else(|| {
                // No font has every character: one with the first the standard font lacks.
                let c = s.chars().find(|c| !standard_can_show(&c.to_string()))?;
                find(&Query { chars: c.to_string(), bold: self.bold, ..Default::default() })
            });
        match face {
            Some(f) => self.shape_with(m, &f, s),
            None => self.standard_shape(m, s),
        }
    }

    fn standard_shape(&mut self, m: &mut Model, s: &str) -> Shaped {
        let font = self.standard(m);
        let enc = winansi(s);
        let w = crate::content::width(&enc, self.bold);
        Shaped { font, enc, w, cid: false, placed: None }
    }

    /// Encode with a given face, adding the glyphs to its embedded font.
    pub fn shape_with(&mut self, m: &mut Model, face: &Arc<Face>, s: &str) -> Shaped {
        self.shape_toward(m, face, s, None)
    }

    /// The same for a piece of a line whose way (to the left?) is known.
    pub fn shape_toward(&mut self, m: &mut Model, face: &Arc<Face>, s: &str, left: Option<bool>) -> Shaped {
        if left == Some(true) || crate::shape::needed(s) {
            if let Some((glyphs, w)) = crate::shape::place(face, s, left) {
                let mut need: BTreeMap<u16, String> = BTreeMap::new();
                for g in glyphs.iter().filter(|g| g.gid != 0) {
                    let had = need.entry(g.gid).or_default();
                    if had.is_empty() || (!g.text.is_empty() && g.text.len() < had.len()) {
                        had.clone_from(&g.text);
                    }
                }
                let font = self.embedded(m, face, &need);
                let enc = glyphs.iter().flat_map(|g| g.gid.to_be_bytes()).collect();
                return Shaped { font, enc, w, cid: true, placed: Some((glyphs, s.to_string())) };
            }
        }
        let mut enc = Vec::with_capacity(s.len() * 2);
        let mut w = 0.0;
        let mut need = BTreeMap::new();
        for c in s.chars() {
            let g = face.gid(c);
            enc.extend_from_slice(&g.to_be_bytes());
            w += face.width(g);
            if g != 0 {
                need.insert(g, c.to_string());
            }
        }
        let font = self.embedded(m, face, &need);
        Shaped { font, enc, w, cid: true, placed: None }
    }

    /// The face's font in the document, with these glyphs in it.
    fn embedded(&mut self, m: &mut Model, face: &Arc<Face>, need: &BTreeMap<u16, String>) -> u32 {
        let font = match self.uni.iter().find(|(f, _)| Arc::ptr_eq(f, face)) {
            Some((_, id)) => *id,
            None => {
                let id = find_embedded(m, face).unwrap_or_else(|| new_embedded(m, face));
                self.uni.push((face.clone(), id));
                id
            }
        };
        grow(m, font, face, need);
        font
    }
}

/// The registered face with this PostScript name.
pub(crate) fn named(ps_name: &str) -> Option<Arc<Face>> {
    FACES.lock().ok()?.iter().find(|f| f.ps_name == ps_name).cloned()
}

/// The characters of `s` none of these registered faces has (each once).
pub(crate) fn uncovered(faces: &[&str], s: &str) -> String {
    let faces: Vec<Arc<Face>> = faces.iter().filter_map(|f| named(f)).collect();
    let missing: BTreeSet<char> = s.chars().filter(|c| !c.is_whitespace() && !c.is_control() && !faces.iter().any(|f| f.gid(*c) != 0)).collect();
    missing.into_iter().collect()
}

/// Embeds a face with exactly these glyphs; returns the font object.
pub(crate) fn embed(m: &mut Model, face: &Face, need: &BTreeMap<u16, char>) -> u32 {
    let font = new_embedded(m, face);
    grow(m, font, face, &need.iter().map(|(g, c)| (*g, c.to_string())).collect());
    font
}

fn face_key(face: &Face) -> String {
    format!("{}|{}|{}", face.ps_name, face.weight, face.italic as u8)
}

fn find_embedded(m: &Model, face: &Face) -> Option<u32> {
    let key = face_key(face);
    let mut ids: Vec<u32> = m
        .objs
        .iter()
        .filter(|(_, o)| o.as_dict().is_some_and(|d| d.is_type("Subtype", "Type0") && d.get(MARK).and_then(|v| v.as_str_bytes()) == Some(key.as_bytes())))
        .map(|(&id, _)| id)
        .collect();
    ids.sort();
    ids.first().copied()
}

fn tag_for(key: &str) -> String {
    // Six capital letters derived from the face, as subset names need.
    let mut h: u32 = 2166136261;
    for b in key.bytes() {
        h = (h ^ b as u32).wrapping_mul(16777619);
    }
    (0..6).map(|i| (b'A' + ((h >> (i * 5)) % 26) as u8) as char).collect()
}

fn new_embedded(m: &mut Model, face: &Face) -> u32 {
    let key = face_key(face);
    let base = format!("{}+{}", tag_for(&key), face.ps_name);
    let k = 1000.0 / face.units as f64;
    let sc = |v: i16| (v as f64 * k).round();
    let mut flags = 4; // symbolic
    if face.fixed_pitch {
        flags |= 1;
    }
    if (2..=10).contains(&face.serif_style) {
        flags |= 2;
    }
    if face.italic {
        flags |= 64;
    }
    let desc = m.add(
        Dict::new()
            .with("Type", name("FontDescriptor"))
            .with("FontName", name(&base))
            .with("Flags", flags as i64)
            .with("FontBBox", crate::obj::nums(&face.bbox.map(sc)))
            .with("ItalicAngle", face.italic_angle)
            .with("Ascent", sc(face.ascent))
            .with("Descent", sc(face.descent))
            .with("CapHeight", sc(face.cap_height))
            .with("StemV", if face.weight >= 600 { 120 } else { 80 }),
    );
    let cid = m.add(
        Dict::new()
            .with("Type", name("Font"))
            .with("Subtype", name("CIDFontType2"))
            .with("BaseFont", name(&base))
            .with(
                "CIDSystemInfo",
                Dict::new().with("Registry", Obj::Str(b"Adobe".to_vec())).with("Ordering", Obj::Str(b"Identity".to_vec())).with("Supplement", 0),
            )
            .with("FontDescriptor", Obj::Ref(desc))
            .with("DW", 1000)
            .with("W", Obj::Array(vec![]))
            .with("CIDToGIDMap", name("Identity")),
    );
    m.add(
        Dict::new()
            .with("Type", name("Font"))
            .with("Subtype", name("Type0"))
            .with("BaseFont", name(&base))
            .with("Encoding", name("Identity-H"))
            .with("DescendantFonts", Obj::Array(vec![Obj::Ref(cid)]))
            .with(MARK, Obj::Str(key.into_bytes())),
    )
}

/// Glyphs (and their characters) the embedded font already holds, from its widths and its ToUnicode map.
fn held(m: &Model, font: u32) -> BTreeMap<u16, String> {
    let mut out = BTreeMap::new();
    // (The widths list them all: a mark may say nothing by itself.)
    let cid = m.dict(font).and_then(|d| m.rarray(d.get("DescendantFonts"))).and_then(|a| a.first()).and_then(|o| m.rdict(o));
    let mut first = None;
    for o in cid.and_then(|d| m.rarray(d.get("W"))).map(|a| a.as_slice()).unwrap_or_default() {
        match (o, first) {
            (Obj::Int(g), _) => first = Some(*g),
            (Obj::Array(w), Some(g)) => out.extend((0..w.len() as i64).map(|k| ((g + k) as u16, String::new()))),
            _ => {}
        }
    }
    if let Some(tu) = m.dict(font).and_then(|d| d.get("ToUnicode")).map(|o| m.resolve(o)).and_then(crate::cstream::decoded) {
        out.extend(crate::cstream::parse_tounicode(&tu).into_iter().map(|(k, v)| (k as u16, v)));
    }
    out
}

/// Make the embedded font hold `need` as well as what it had.
fn grow(m: &mut Model, font: u32, face: &Face, need: &BTreeMap<u16, String>) {
    let mut all = held(m, font);
    let had_file = m.dict(font).is_some_and(|d| d.contains("ToUnicode"));
    if had_file && need.iter().all(|(g, t)| all.get(g).is_some_and(|had| t.is_empty() || !had.is_empty())) {
        return;
    }
    for (&g, t) in need {
        let had = all.entry(g).or_default();
        if had.is_empty() {
            had.clone_from(t);
        }
    }
    let gids: BTreeSet<u16> = all.keys().copied().collect();
    let program = face.subset(&gids, None);
    let file = flate_stream(Dict::new().with("Length1", program.len() as i64), &program);
    // Widths, grouped in runs of consecutive glyphs.
    let mut w: Vec<Obj> = Vec::new();
    let mut run: Vec<Obj> = Vec::new();
    let mut start = None;
    let mut prev = 0u16;
    for &g in &gids {
        if start.is_some() && g != prev + 1 {
            w.push(Obj::Int(start.unwrap_or(0) as i64));
            w.push(Obj::Array(std::mem::take(&mut run)));
            start = None;
        }
        if start.is_none() {
            start = Some(g);
        }
        run.push(Obj::Int(face.width(g).round() as i64));
        prev = g;
    }
    if let Some(s) = start {
        w.push(Obj::Int(s as i64));
        w.push(Obj::Array(run));
    }
    let tu = unicode_map(all.iter().map(|(g, t)| (*g, t.clone())));
    let tu_stream = flate_stream(Dict::new(), tu.as_bytes());
    let cid = m.dict(font).and_then(|d| m.rarray(d.get("DescendantFonts"))).and_then(|a| a.first()).and_then(|o| o.as_ref_id());
    let desc = cid.and_then(|c| m.dict(c)).and_then(|d| d.get("FontDescriptor")).and_then(|o| o.as_ref_id());
    let file_id = m.add(file);
    let tu_id = m.add(tu_stream);
    if let Some(d) = desc.and_then(|id| m.dict_mut(id)) {
        d.remove("FontFile2");
        d.remove("FontFile3");
        d.set("FontFile2", Obj::Ref(file_id));
    }
    if let Some(d) = cid.and_then(|id| m.dict_mut(id)) {
        d.set("W", Obj::Array(w));
    }
    if let Some(d) = m.dict_mut(font) {
        d.set("ToUnicode", Obj::Ref(tu_id));
    }
}

pub(crate) fn to_unicode(map: &BTreeMap<u16, char>) -> String {
    unicode_map(map.iter().map(|(g, c)| (*g, c.to_string())))
}

/// What the codes of a font say (those that say nothing by themselves are left out).
fn unicode_map(map: impl Iterator<Item = (u16, String)>) -> String {
    let mut s = String::from(
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n",
    );
    let entries: Vec<(u16, String)> = map.filter(|e| !e.1.is_empty()).collect();
    for chunk in entries.chunks(100) {
        s += &format!("{} beginbfchar\n", chunk.len());
        for (g, c) in chunk {
            let hex: String = c.encode_utf16().map(|x| format!("{x:04X}")).collect();
            s += &format!("<{:04X}> <{hex}>\n", g);
        }
        s += "endbfchar\n";
    }
    s += "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n";
    s
}

/// Greedy wrap of `text` to `max_w` points; words longer than a line break between characters.
pub fn wrap(text: &str, size: f64, max_w: f64, measure: &mut dyn FnMut(&str) -> f64) -> Vec<String> {
    let mut lines = Vec::new();
    for para in text.split('\n') {
        let mut line = String::new();
        for word in para.split(' ') {
            let candidate = if line.is_empty() { word.to_string() } else { format!("{line} {word}") };
            if measure(&candidate) * size / 1000.0 <= max_w || line.is_empty() && measure(word) * size / 1000.0 <= max_w {
                line = candidate;
                continue;
            }
            if !line.is_empty() {
                lines.push(std::mem::take(&mut line));
            }
            // A word wider than the line: split between characters.
            for c in word.chars() {
                let cand = format!("{line}{c}");
                if !line.is_empty() && measure(&cand) * size / 1000.0 > max_w {
                    lines.push(std::mem::take(&mut line));
                    line.push(c);
                } else {
                    line = cand;
                }
            }
        }
        lines.push(line);
    }
    lines
}

/// A resource name for `font` on a page (the one already there when the page has it).
pub fn page_font(m: &mut Model, page: u32, font: u32) -> String {
    let res = m.dict(page).and_then(|d| d.get("Resources")).and_then(|o| m.rdict(o));
    if let Some(fd) = res.and_then(|r| r.get("Font")).and_then(|o| m.rdict(o)) {
        if let Some((k, _)) = fd.0.iter().find(|(_, v)| v.as_ref_id() == Some(font)) {
            return String::from_utf8_lossy(k).into_owned();
        }
    }
    crate::edit::add_resource(m, page, "Font", "OmniF", Obj::Ref(font))
}

/// Font resources for a form XObject: each shaped font under its own name.
#[derive(Default)]
pub struct FormFonts {
    pub names: Vec<(u32, String)>,
}

impl FormFonts {
    /// Names fonts F1, F2 …; `fixed` names one font itself (e.g. the form's standard font "Helv").
    pub fn with(font: u32, fixed: &str) -> FormFonts {
        FormFonts { names: vec![(font, fixed.to_string())] }
    }

    pub fn name(&mut self, font: u32) -> String {
        if let Some((_, n)) = self.names.iter().find(|(f, _)| *f == font) {
            return n.clone();
        }
        let n = format!("F{}", self.names.len() + 1);
        self.names.push((font, n.clone()));
        n
    }
    pub fn dict(&self) -> Dict {
        let mut d = Dict::new();
        for (f, n) in &self.names {
            d.set(n, Obj::Ref(*f));
        }
        d
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subsets_keep_glyphs_and_metrics() {
        let Some(face) = find(&Query { chars: "Hello 한글".into(), ..Default::default() }) else {
            eprintln!("no font with Hangul on this computer; skipped");
            return;
        };
        let chars: Vec<char> = "Hello 한글".chars().collect();
        let gids: BTreeSet<u16> = chars.iter().map(|&c| face.gid(c)).collect();
        let map: BTreeMap<char, u16> = chars.iter().map(|&c| (c, face.gid(c))).collect();
        let sub = face.subset(&gids, Some(&map));
        assert!(sub.len() < 1_000_000, "subset is {} bytes", sub.len());
        let back = Face::parse(Arc::new(sub), 0).expect("the subset reads back");
        for &c in &chars {
            assert_eq!(back.gid(c), face.gid(c), "{c}");
            assert_eq!(back.advance(back.gid(c)), face.advance(face.gid(c)), "{c}");
        }
        // Text written into a document with it reads back.
        let mut m = crate::edit::empty_model();
        let mut w = Writer::new(false);
        let s = w.shape(&mut m, "한글 Hello");
        assert!(s.cid);
        assert_eq!(s.enc.len(), 2 * "한글 Hello".chars().count());
        let held = held(&m, s.font);
        assert!(held.values().any(|c| c == "한") && held.values().any(|c| c == "H"));
        // Plain Western text keeps the standard font.
        assert!(!w.shape(&mut m, "Café").cid);
    }
}
