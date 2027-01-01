//! Writes a PDF from pages laid out elsewhere (the word processor's pages in the browser): text at the
//! places the layout gave every word, with the fonts it was laid out in embedded as subsets, and lines,
//! boxes and pictures. The text is real text: it can be selected, searched and copied.
//!
//! `pdf.compose { pages, fonts, images, outline, meta, lang }`; lengths are points, y goes down from the
//! top of the page:
//!
//! - `fonts: [{ faces: ["PostScriptName", …], bold, italic }]`: the faces (registered with `pdf.fontAdd`)
//!   in the order they are tried for a character; `bold` and `italic` are imitated when the face is not.
//! - `images: [{ data (base64), kind }]`
//! - `pages: [{ width, height, ops, links }]`, `links: [{ x, y, w, h, uri } | { …, page, top }]`
//! - ops, drawn in order:
//!   - `{ op: "text", font, size, color, y (baseline), words: [[text, x, width], …], hidden, angle, alpha }`
//!   - `{ op: "rect", x, y, w, h, fill, stroke, line, round, alpha }`
//!   - `{ op: "line", x1, y1, x2, y2, w, color, dash: "dashed" | "dotted" }`
//!   - `{ op: "ellipse", x, y, w, h, fill, stroke, line }`
//!   - `{ op: "image", image, x, y, w, h, alpha }`
//! - `outline: [{ title, level, page, top }]`
//!
//! Hidden text (and characters no face has) is written with a font of no pictures: nothing shows, but
//! the text is found and copied. The page draws what is seen there itself.

use crate::content::{n, parse_color, rgb_op};
use crate::fonts::{embed, named};
use crate::images::image_object;
use crate::obj::{flate_stream, name, nums, text, Dict, Model, Obj};
use crate::sfnt::Face;
use base64::Engine as _;
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Arc;

struct Font {
    faces: Vec<usize>,
    bold: bool,
    italic: bool,
}

/// The faces used, with the glyphs shown of each.
#[derive(Default)]
struct Faces {
    list: Vec<(Arc<Face>, BTreeMap<u16, char>)>,
}

impl Faces {
    fn index(&mut self, face: Arc<Face>) -> usize {
        if let Some(i) = self.list.iter().position(|(f, _)| Arc::ptr_eq(f, &face)) {
            return i;
        }
        self.list.push((face, BTreeMap::new()));
        self.list.len() - 1
    }
}

/// The font without pictures: one code for every character it was asked for.
#[derive(Default)]
struct Plain {
    codes: BTreeMap<char, u16>,
}

impl Plain {
    fn code(&mut self, c: char) -> u16 {
        let next = self.codes.len() as u16 + 1;
        *self.codes.entry(c).or_insert(next)
    }

    /// A composite font whose program is missing on purpose: its text is never painted.
    fn write(&self, m: &mut Model) -> u32 {
        let desc = m.add(
            Dict::new()
                .with("Type", name("FontDescriptor"))
                .with("FontName", name("OmniPlain"))
                .with("Flags", 4)
                .with("FontBBox", nums(&[0.0, -200.0, 1000.0, 900.0]))
                .with("ItalicAngle", 0)
                .with("Ascent", 900)
                .with("Descent", -200)
                .with("CapHeight", 700)
                .with("StemV", 80),
        );
        let cid = m.add(
            Dict::new()
                .with("Type", name("Font"))
                .with("Subtype", name("CIDFontType2"))
                .with("BaseFont", name("OmniPlain"))
                .with("CIDSystemInfo", Dict::new().with("Registry", Obj::Str(b"Adobe".to_vec())).with("Ordering", Obj::Str(b"Identity".to_vec())).with("Supplement", 0))
                .with("FontDescriptor", Obj::Ref(desc))
                .with("CIDToGIDMap", name("Identity"))
                .with("DW", 500),
        );
        let map: BTreeMap<u16, char> = self.codes.iter().map(|(&c, &code)| (code, c)).collect();
        let to_unicode = m.add(flate_stream(Dict::new(), crate::fonts::to_unicode(&map).as_bytes()));
        m.add(
            Dict::new()
                .with("Type", name("Font"))
                .with("Subtype", name("Type0"))
                .with("BaseFont", name("OmniPlain"))
                .with("Encoding", name("Identity-H"))
                .with("DescendantFonts", Obj::Array(vec![Obj::Ref(cid)]))
                .with("ToUnicode", Obj::Ref(to_unicode)),
        )
    }
}

fn num(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).filter(|x| x.is_finite()).unwrap_or(0.0)
}

fn color(v: &Value, key: &str) -> Option<[f64; 3]> {
    v.get(key).and_then(Value::as_str).and_then(parse_color)
}

/// What a page's drawing needs besides the drawing itself.
#[derive(Default)]
struct Used {
    faces: std::collections::BTreeSet<usize>,
    plain: bool,
    images: std::collections::BTreeSet<usize>,
    alphas: Vec<u32>,
}

struct Writer {
    fonts: Vec<Font>,
    faces: Faces,
    plain: Plain,
    plain_used: bool,
    images: usize,
}

impl Writer {
    /// One character: the font it is written with (None: the plain one), its code and its width (1/1000 em).
    fn glyph(&self, font: Option<&Font>, c: char) -> Option<(usize, u16, f64)> {
        let font = font?;
        for &i in &font.faces {
            let face = &self.faces.list[i].0;
            let g = face.gid(c);
            if g != 0 {
                return Some((i, g, face.width(g)));
            }
        }
        // White space needs no picture, only a width.
        None
    }

    fn text(&mut self, out: &mut String, op: &Value, height: f64, used: &mut Used) -> Result<(), String> {
        let size = num(op, "size");
        let Some(words) = op.get("words").and_then(Value::as_array).filter(|w| !w.is_empty() && size > 0.01) else { return Ok(()) };
        let hidden = op.get("hidden").and_then(Value::as_bool).unwrap_or(false);
        let index = op.get("font").and_then(Value::as_u64).map(|i| i as usize);
        if let Some(i) = index.filter(|&i| i >= self.fonts.len()) {
            return Err(format!("font {i} is not in fonts"));
        }
        let font = if hidden { None } else { index.map(|i| &self.fonts[i]) };
        let (bold, italic) = font.map(|f| (f.bold, f.italic)).unwrap_or_default();
        let fill = color(op, "color").unwrap_or([0.0; 3]);
        let base = height - num(op, "y");
        let angle = num(op, "angle").to_radians();
        out.push_str("BT ");
        out.push_str(&rgb_op(fill, false));
        out.push('\n');
        // What is set now: (the font (None: plain), upright or slanted, bolder by a line round the letters).
        let mut set: Option<(Option<usize>, bool, bool)> = None;
        for (w, word) in words.iter().enumerate() {
            let s = word.get(0).and_then(Value::as_str).unwrap_or("");
            let x = word.get(1).and_then(Value::as_f64).unwrap_or(0.0);
            let width = word.get(2).and_then(Value::as_f64).unwrap_or(0.0);
            let last = w + 1 == words.len();
            let glyphs: Vec<(Option<usize>, u16, f64, char)> = s
                .chars()
                .map(|c| match self.glyph(font, c) {
                    Some((face, g, w)) => (Some(face), g, w, c),
                    None => (None, 0, 500.0, c),
                })
                .collect();
            if glyphs.is_empty() {
                continue;
            }
            let natural: f64 = glyphs.iter().map(|g| g.2).sum::<f64>() * size / 1000.0;
            // The layout's width is the word's: the difference (kerning, letter spacing) is shared out.
            let each = if width > 0.0 { (width - natural) / glyphs.len() as f64 } else { 0.0 };
            let each = if each.abs() < size * 0.0005 { 0.0 } else { each };
            // Text without pictures is stretched as a whole: its letters stay side by side.
            let plain = glyphs.iter().all(|g| g.0.is_none());
            let wide = if plain && width > 0.0 { (width / natural).clamp(0.05, 20.0) } else { 1.0 };
            let each = if plain { 0.0 } else { each };
            let mut at = x;
            let mut i = 0;
            while i < glyphs.len() {
                let face = glyphs[i].0;
                let mut end = i;
                while end < glyphs.len() && glyphs[end].0 == face {
                    end += 1;
                }
                let (slant, stroke) = match face {
                    Some(f) => {
                        let f = &self.faces.list[f].0;
                        (italic && !f.italic, bold && f.weight < 600)
                    }
                    None => (false, false),
                };
                if set != Some((face, slant, stroke)) {
                    match face {
                        Some(f) => {
                            used.faces.insert(f);
                            out.push_str(&format!("/F{f} {} Tf ", n(size)));
                        }
                        None => {
                            used.plain = true;
                            self.plain_used = true;
                            out.push_str(&format!("/FP {} Tf ", n(size)));
                        }
                    }
                    out.push_str(match (face, stroke) {
                        (None, _) => "3 Tr\n",
                        (_, true) => "2 Tr ",
                        _ => "0 Tr\n",
                    });
                    if stroke {
                        out.push_str(&format!("{} {} w\n", rgb_op(fill, true), n(size / 30.0)));
                    }
                    set = Some((face, slant, stroke));
                }
                if face.is_none() {
                    out.push_str(&format!("{} Tz ", n(wide * 100.0)));
                }
                let skew = if slant { 0.21 } else { 0.0 };
                let (sin, cos) = angle.sin_cos();
                let (tx, ty) = if angle == 0.0 { (at, base) } else { turned(words, at, base, sin, cos) };
                out.push_str(&format!("{} {} {} {} {} {} Tm [<", n(cos), n(-sin), n(skew * cos + sin), n(cos - skew * sin), n(tx), n(ty)));
                for (k, &(_, g, w, c)) in glyphs[i..end].iter().enumerate() {
                    let code = match face {
                        Some(f) => {
                            self.faces.list[f].1.entry(g).or_insert(c);
                            g
                        }
                        None => self.plain.code(c),
                    };
                    if k > 0 && each != 0.0 {
                        out.push_str(&format!("> {} <", n(-each * 1000.0 / size)));
                    }
                    out.push_str(&format!("{code:04X}"));
                    at += w * size / 1000.0 * if face.is_none() { wide } else { 1.0 } + each;
                }
                // The space to the next word (its place is set by the word): words stay apart in copied text.
                if end == glyphs.len() && !last {
                    let space = match face {
                        Some(f) => {
                            let g = self.faces.list[f].0.gid(' ');
                            if g != 0 {
                                self.faces.list[f].1.entry(g).or_insert(' ');
                            }
                            g
                        }
                        None => self.plain.code(' '),
                    };
                    if space != 0 {
                        out.push_str(&format!("{space:04X}"));
                    }
                }
                out.push_str(">] TJ\n");
                if face.is_none() {
                    out.push_str("100 Tz\n");
                }
                i = end;
            }
        }
        out.push_str("ET\n");
        Ok(())
    }

    fn op(&mut self, out: &mut String, op: &Value, height: f64, used: &mut Used) -> Result<(), String> {
        let alpha = op.get("alpha").and_then(Value::as_f64).unwrap_or(1.0).clamp(0.0, 1.0);
        let faded = alpha < 0.999;
        if faded {
            let key = (alpha * 1000.0).round() as u32;
            if !used.alphas.contains(&key) {
                used.alphas.push(key);
            }
            out.push_str(&format!("q /G{key} gs\n"));
        }
        match op.get("op").and_then(Value::as_str).unwrap_or("") {
            "text" => self.text(out, op, height, used)?,
            kind @ ("rect" | "ellipse") => {
                let (x, y, w, h) = (num(op, "x"), num(op, "y"), num(op, "w"), num(op, "h"));
                let fill = color(op, "fill");
                let stroke = color(op, "stroke").filter(|_| num(op, "line") > 0.0);
                if fill.is_none() && stroke.is_none() {
                    return Ok(());
                }
                if let Some(c) = fill {
                    out.push_str(&rgb_op(c, false));
                    out.push('\n');
                }
                if let Some(c) = stroke {
                    out.push_str(&format!("{} {} w\n", rgb_op(c, true), n(num(op, "line"))));
                }
                let bottom = height - y - h;
                let round = num(op, "round").min(w / 2.0).min(h / 2.0);
                if kind == "ellipse" {
                    corners(out, x, bottom, w, h, w / 2.0, h / 2.0);
                } else if round > 0.0 {
                    corners(out, x, bottom, w, h, round, round);
                } else {
                    out.push_str(&format!("{} {} {} {} re ", n(x), n(bottom), n(w), n(h)));
                }
                out.push_str(match (fill, stroke) {
                    (Some(_), Some(_)) => "B\n",
                    (Some(_), None) => "f\n",
                    _ => "S\n",
                });
            }
            "line" => {
                let w = num(op, "w").max(0.05);
                let dash = match op.get("dash").and_then(Value::as_str).unwrap_or("") {
                    "dashed" => format!("[{} {}] 0 d 0 J", n(w * 3.0), n(w * 3.0)),
                    "dotted" => format!("[0 {}] 0 d 1 J", n(w * 2.0)),
                    _ => "[] 0 d 0 J".into(),
                };
                out.push_str(&format!(
                    "{} {} w {dash} {} {} m {} {} l S\n",
                    rgb_op(color(op, "color").unwrap_or([0.0; 3]), true),
                    n(w),
                    n(num(op, "x1")),
                    n(height - num(op, "y1")),
                    n(num(op, "x2")),
                    n(height - num(op, "y2"))
                ));
                if !dash.starts_with("[]") {
                    out.push_str("[] 0 d 0 J\n");
                }
            }
            "image" => {
                let i = op.get("image").and_then(Value::as_u64).ok_or("image op without image")? as usize;
                if i >= self.images {
                    return Err(format!("image {i} is not in images"));
                }
                used.images.insert(i);
                let (x, y, w, h) = (num(op, "x"), num(op, "y"), num(op, "w"), num(op, "h"));
                out.push_str(&format!("q {} 0 0 {} {} {} cm /Im{i} Do Q\n", n(w), n(h), n(x), n(height - y - h)));
            }
            other => return Err(format!("unknown drawing \"{other}\"")),
        }
        if faded {
            out.push_str("Q\n");
        }
        Ok(())
    }
}

/// A place along turned text: the text turns round the start of its first word.
fn turned(words: &[Value], at: f64, base: f64, sin: f64, cos: f64) -> (f64, f64) {
    let x0 = words[0].get(1).and_then(Value::as_f64).unwrap_or(0.0);
    (x0 + (at - x0) * cos, base - (at - x0) * sin)
}

/// The path of a box with rounded corners (an ellipse when they meet).
fn corners(out: &mut String, x: f64, y: f64, w: f64, h: f64, rx: f64, ry: f64) {
    const K: f64 = 0.552_284_75;
    let (kx, ky) = (rx * (1.0 - K), ry * (1.0 - K));
    let (r, t) = (x + w, y + h);
    out.push_str(&format!("{} {} m {} {} l ", n(x + rx), n(y), n(r - rx), n(y)));
    let mut curve = |p: [f64; 6]| out.push_str(&format!("{} {} {} {} {} {} c ", n(p[0]), n(p[1]), n(p[2]), n(p[3]), n(p[4]), n(p[5])));
    curve([r - kx, y, r, y + ky, r, y + ry]);
    curve([r, t - ry, r, t - ky, r - rx + (rx - kx), t]);
    curve([r - rx, t, r - rx, t, r - rx, t]);
    curve([x + rx, t, x + rx, t, x + rx, t]);
    curve([x + kx, t, x, t - ky, x, t - ry]);
    curve([x, y + ry, x, y + ky, x + kx, y]);
    out.push_str("h ");
}

pub fn compose(args: &Value) -> Result<Model, String> {
    let pages = args.get("pages").and_then(Value::as_array).filter(|p| !p.is_empty()).ok_or("pages missing")?;
    let empty = Vec::new();
    let list = |key: &str| args.get(key).and_then(Value::as_array).unwrap_or(&empty);
    let mut m = crate::edit::empty_model();

    let mut faces = Faces::default();
    let mut fonts = Vec::new();
    for f in list("fonts") {
        let found: Vec<usize> = f.get("faces").and_then(Value::as_array).unwrap_or(&empty).iter().filter_map(Value::as_str).filter_map(named).map(|face| faces.index(face)).collect();
        let flag = |k: &str| f.get(k).and_then(Value::as_bool).unwrap_or(false);
        fonts.push(Font { faces: found, bold: flag("bold"), italic: flag("italic") });
    }
    let mut images = Vec::new();
    for (i, img) in list("images").iter().enumerate() {
        let data = img.get("data").and_then(Value::as_str).ok_or("images[].data missing")?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|e| e.to_string())?;
        let kind = img.get("kind").and_then(Value::as_str).unwrap_or("");
        images.push(image_object(&mut m, &bytes, kind).map_err(|e| format!("image {i}: {e}"))?.0);
    }

    let mut w = Writer { fonts, faces, plain: Plain::default(), plain_used: false, images: images.len() };
    let mut drawn = Vec::new();
    for (i, p) in pages.iter().enumerate() {
        let (pw, ph) = (num(p, "width").max(1.0), num(p, "height").max(1.0));
        let mut out = String::new();
        let mut used = Used::default();
        for op in p.get("ops").and_then(Value::as_array).unwrap_or(&empty) {
            w.op(&mut out, op, ph, &mut used).map_err(|e| format!("page {}: {e}", i + 1))?;
        }
        drawn.push((pw, ph, out, used));
    }

    // The fonts hold exactly the glyphs shown.
    let font_ids: Vec<u32> = w.faces.list.iter().map(|(face, need)| if need.is_empty() { 0 } else { embed(&mut m, face, need) }).collect();
    let plain = if w.plain_used { w.plain.write(&mut m) } else { 0 };
    for (pw, ph, out, used) in drawn {
        let mut fd = Dict::new();
        for f in &used.faces {
            fd.set(&format!("F{f}"), Obj::Ref(font_ids[*f]));
        }
        if used.plain {
            fd.set("FP", Obj::Ref(plain));
        }
        let mut xo = Dict::new();
        for i in &used.images {
            xo.set(&format!("Im{i}"), Obj::Ref(images[*i]));
        }
        let mut gs = Dict::new();
        for a in &used.alphas {
            let v = f64::from(*a) / 1000.0;
            gs.set(&format!("G{a}"), Dict::new().with("ca", v).with("CA", v));
        }
        let mut res = Dict::new();
        for (key, d) in [("Font", fd), ("XObject", xo), ("ExtGState", gs)] {
            if !d.0.is_empty() {
                res.set(key, d);
            }
        }
        let contents = m.add(flate_stream(Dict::new(), out.as_bytes()));
        let page = m.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, pw, ph])).with("Resources", res).with("Contents", Obj::Ref(contents)));
        m.pages.push(page);
    }
    m.sync_pages();

    let place = |m: &Model, v: &Value| -> Option<Obj> {
        let page = *m.pages.get(v.get("page")?.as_u64()? as usize)?;
        let height = m.rect(m.dict(page)?.get("MediaBox"))?[3];
        Some(Obj::Array(vec![Obj::Ref(page), name("XYZ"), Obj::Null, Obj::Real(height - num(v, "top")), Obj::Null]))
    };
    for (i, p) in pages.iter().enumerate() {
        let height = num(p, "height").max(1.0);
        let mut annots = Vec::new();
        for link in p.get("links").and_then(Value::as_array).unwrap_or(&empty) {
            let (x, y, lw, lh) = (num(link, "x"), num(link, "y"), num(link, "w"), num(link, "h"));
            let mut d = Dict::new()
                .with("Type", name("Annot"))
                .with("Subtype", name("Link"))
                .with("Rect", nums(&[x, height - y - lh, x + lw, height - y]))
                .with("Border", nums(&[0.0, 0.0, 0.0]));
            match link.get("uri").and_then(Value::as_str) {
                Some(uri) => d.set("A", Dict::new().with("S", name("URI")).with("URI", Obj::Str(uri.as_bytes().to_vec()))),
                None => match place(&m, link) {
                    Some(dest) => d.set("Dest", dest),
                    None => continue,
                },
            }
            annots.push(Obj::Ref(m.add(d)));
        }
        if !annots.is_empty() {
            let page = m.pages[i];
            if let Some(d) = m.dict_mut(page) {
                d.set("Annots", Obj::Array(annots));
            }
        }
    }
    bookmarks(&mut m, list("outline"), &place);
    if let Some(meta) = args.get("meta") {
        crate::meta::set(&mut m, meta);
    }
    if let Some(lang) = args.get("lang").and_then(Value::as_str).filter(|l| !l.is_empty()) {
        let root = m.root;
        if let Some(d) = m.dict_mut(root) {
            d.set("Lang", text(lang));
        }
    }
    Ok(m)
}

/// The headings as the document's bookmarks, each under the last one of a higher level.
fn bookmarks(m: &mut Model, items: &[Value], place: &dyn Fn(&Model, &Value) -> Option<Obj>) {
    if items.is_empty() {
        return;
    }
    let root = m.add(Dict::new().with("Type", name("Outlines")));
    let mut open: Vec<(u64, u32)> = vec![(0, root)];
    let mut children: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
    for item in items {
        let level = item.get("level").and_then(Value::as_u64).unwrap_or(1).max(1);
        while open.len() > 1 && open.last().is_some_and(|o| o.0 >= level) {
            open.pop();
        }
        let parent = open.last().map_or(root, |o| o.1);
        let mut d = Dict::new().with("Title", text(item.get("title").and_then(Value::as_str).unwrap_or(""))).with("Parent", Obj::Ref(parent));
        if let Some(dest) = place(m, item) {
            d.set("Dest", dest);
        }
        let id = m.add(d);
        children.entry(parent).or_default().push(id);
        open.push((level, id));
    }
    for (parent, kids) in &children {
        for (i, &kid) in kids.iter().enumerate() {
            if let Some(d) = m.dict_mut(kid) {
                if i > 0 {
                    d.set("Prev", Obj::Ref(kids[i - 1]));
                }
                if let Some(&next) = kids.get(i + 1) {
                    d.set("Next", Obj::Ref(next));
                }
            }
        }
        if let Some(d) = m.dict_mut(*parent) {
            d.set("First", Obj::Ref(kids[0]));
            d.set("Last", Obj::Ref(kids[kids.len() - 1]));
            d.set("Count", kids.len() as i64);
        }
    }
    let catalog = m.root;
    if let Some(d) = m.dict_mut(catalog) {
        d.set("Outlines", Obj::Ref(root));
    }
}
