//! PDF files: pages as pictures, their words, and a PDF as an editable document.
use crate::convert::Build;
use crate::model::*;
use hayro::hayro_interpret::hayro_cmap::BfString;
use hayro::hayro_interpret::{font::Glyph, hayro_syntax::Pdf as File, *};
use image::RgbaImage;
use hayro::kurbo::{Affine, BezPath, PathEl, Rect, Shape as _};
use hayro::hayro_interpret::hayro_syntax::{object::{Array, Dict, MaybeRef, Name, Object, ObjectIdentifier}, page::Rotation};
use hayro::{render, vello_cpu::color::palette::css::WHITE, PixmapSettings, RenderCache, RenderSettings};
use crate::util::{progress, Stage};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

pub struct Pdf {
    pub file: File,
    words: RefCell<HashMap<usize, Rc<PageText>>>,
}
#[derive(Clone, Debug, Default)]
pub struct Letter {
    pub s: String,
    /// Left end of the base line, width, letter size; points from the top left corner.
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub size: f64,
    pub color: u32,
    pub font: Rc<Face>,
}
#[derive(Debug, Default, PartialEq)]
pub struct Face {
    pub name: String,
    pub bold: bool,
    pub italic: bool,
    pub serif: bool,
}
#[derive(Default, Debug)]
pub struct PageText {
    pub letters: Vec<Letter>,
    /// Drawn boxes and lines: x0, y0, x1, y1, colour, filled.
    pub marks: Vec<([f64; 4], u32, bool)>,
    /// Pictures: place, and the file when it was asked for.
    pub pictures: Vec<([f64; 4], Rc<Vec<u8>>)>,
}
/// A line of words.
#[derive(Clone, Debug)]
pub struct Row {
    pub letters: Vec<Letter>,
    pub x0: f64,
    pub x1: f64,
    pub y: f64,
    pub size: f64,
}
impl Row {
    pub fn text(&self) -> String { self.letters.iter().map(|l| l.s.as_str()).collect() }
}

#[derive(Default)]
struct Collect {
    out: PageText,
    faces: Vec<Rc<Face>>,
    pictures: bool,
    raw: Vec<([f64; 4], RgbaImage)>,
}
/// Files made so far, by what is in the picture: a logo on every page is packed once.
type Known = HashMap<[u8; 32], Rc<Vec<u8>>>;
fn color(p: &Paint) -> u32 {
    match p { Paint::Color(c) => { let c = c.to_rgba().to_rgba8(); rgb(c[0] as u32, c[1] as u32, c[2] as u32) } _ => 0x808080 }
}
impl<'a> Device<'a> for Collect {
    fn draw_path(&mut self, path: &BezPath, p: DrawProps<'a>, mode: &DrawMode) {
        if self.out.marks.len() > 60_000 || path.elements().len() > 400 { return }
        let path = p.transform * path.clone();
        let c = color(&p.paint);
        let straight = path.elements().iter().all(|e| !matches!(e, PathEl::QuadTo(..) | PathEl::CurveTo(..)));
        if !straight { return }
        if !matches!(mode, DrawMode::Stroke(_)) {
            // Each closed part on its own: many tables are one path.
            for part in path.elements().split_inclusive(|e| matches!(e, PathEl::ClosePath)) {
                let b = BezPath::from_vec(part.to_vec()).bounding_box();
                if b.width() >= 0.0 { self.out.marks.push(([b.x0, b.y0, b.x1, b.y1], c, true)) }
            }
        } else {
            let mut last = (0.0, 0.0);
            let mut first = last;
            for e in path.elements() {
                let mut line = |a: (f64, f64), b: (f64, f64)| self.out.marks.push(([a.0.min(b.0), a.1.min(b.1), a.0.max(b.0), a.1.max(b.1)], c, false));
                match e {
                    PathEl::MoveTo(q) => { last = (q.x, q.y); first = last }
                    PathEl::LineTo(q) => { line(last, (q.x, q.y)); last = (q.x, q.y) }
                    PathEl::ClosePath => { line(last, first); last = first }
                    _ => {}
                }
            }
        }
    }
    fn push_clip_path(&mut self, _: &ClipPath) {}
    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode, _: bool, _: bool) {}
    fn draw_glyph_run(&mut self, run: &font::GlyphRun<'_, 'a>, p: DrawProps<'a>, _: &DrawMode) {
        let c = color(&p.paint);
        for g in run.glyphs() {
            let m = p.transform * g.transform();
            let (mut s, mut w, mut face) = (match g.as_unicode() { Some(BfString::Char(c)) => c.to_string(), Some(BfString::String(s)) => s, None => String::new() }, 0.0, Face::default());
            let k = m.as_coeffs();
            // Outlines are drawn in thousandths of the letter size.
            let size = (k[2] * k[2] + k[3] * k[3]).sqrt() * 1000.0;
            match &**g {
                Glyph::Outline(o) => {
                    w = o.advance_width().unwrap_or(500.0) as f64 * (k[0] * k[0] + k[1] * k[1]).sqrt();
                    if let Some(f) = o.font_data() {
                        let n = f.postscript_name.clone().unwrap_or_default();
                        let n = n.split_once('+').map_or(n.clone(), |x| x.1.to_string());
                        let low = n.to_lowercase();
                        face = Face { bold: f.weight.is_some_and(|w| w >= 600) || low.contains("bold"), italic: f.is_italic || low.contains("italic") || low.contains("oblique"), serif: f.is_serif, name: n };
                    }
                }
                Glyph::Type3(t) => w += t.advance_width().unwrap_or(500.0) as f64 * k[0].abs(),
            }
            if s.is_empty() { s = char::from_u32(g.char_code()).filter(|c| c.is_ascii_graphic()).map(String::from).unwrap_or_default() }
            s.retain(|c| c >= ' ');
            if s.is_empty() || !size.is_finite() { continue }
            let font = match self.faces.iter().find(|f| ***f == face) { Some(f) => f.clone(), None => { let f = Rc::new(face); self.faces.push(f.clone()); f } };
            self.out.letters.push(Letter { s, x: k[4], y: k[5], w, size: size.clamp(1.0, 400.0), color: c, font });
        }
    }
    fn draw_image(&mut self, image: Image<'a, '_>, p: ImageDrawProps<'a>) {
        let b = p.transform.transform_rect_bbox(Rect::new(0.0, 0.0, image.width() as f64, image.height() as f64));
        let place = [b.x0, b.y0, b.x1, b.y1];
        if !self.pictures { self.out.pictures.push((place, Rc::default())); return }
        if let Image::Raster(r) = image {
            r.with_rgba(|d, alpha| {
                let (w, h) = (d.width(), d.height());
                let data: Vec<[u8; 3]> = match d { ImageData::Rgb(d) => d.data.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect(), ImageData::Luma(d) => d.data.iter().map(|v| [*v; 3]).collect() };
                let same = alpha.as_ref().is_some_and(|a| (a.width, a.height) == (w, h));
                let v: Vec<u8> = data.iter().enumerate().flat_map(|(i, c)| [c[0], c[1], c[2], if same { alpha.as_ref().unwrap().data[i] } else { 255 }]).collect();
                if let Some(p) = RgbaImage::from_raw(w, h, v) { self.raw.push((place, p)) }
            }, None);
        }
    }
    fn pop_clip(&mut self) {}
    fn pop_transparency_group(&mut self) {}
}

/// A text of the file's own dictionaries: UTF-16 or UTF-8 when it says so, else one byte a letter.
fn words_of(b: &[u8]) -> String {
    let wide = |b: &[u8], f: fn([u8; 2]) -> u16| String::from_utf16_lossy(&b.chunks_exact(2).map(|c| f([c[0], c[1]])).collect::<Vec<_>>());
    let s = match b {
        [0xFE, 0xFF, r @ ..] => wide(r, u16::from_be_bytes),
        [0xFF, 0xFE, r @ ..] => wide(r, u16::from_le_bytes),
        [0xEF, 0xBB, 0xBF, r @ ..] => String::from_utf8_lossy(r).into_owned(),
        _ => encoding_rs::WINDOWS_1252.decode_without_bom_handling(b).0.into_owned(),
    };
    s.split(|c: char| c.is_whitespace() || c.is_control()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}
/// What a name stands for in a tree of names.
fn in_names<'a>(d: &Dict<'a>, name: &[u8], deep: usize) -> Option<Object<'a>> {
    if deep > 20 { return None }
    if let Some(l) = d.get::<Array>("Names") {
        let v: Vec<Object> = l.iter::<Object>().collect();
        if let Some(p) = v.chunks_exact(2).find(|p| matches!(&p[0], Object::String(s) if s.as_bytes() == name)) { return Some(p[1].clone()) }
    }
    // Leaves say from which name to which they reach.
    d.get::<Array>("Kids")?.iter::<Dict>().filter(|k| k.get::<Array>("Limits").is_none_or(|l| {
        let v: Vec<Object> = l.iter::<Object>().collect();
        match (v.first(), v.get(1)) { (Some(Object::String(a)), Some(Object::String(b))) => a.as_bytes() <= name && name <= b.as_bytes(), _ => true }
    })).find_map(|k| in_names(&k, name, deep + 1))
}

impl Pdf {
    pub fn open(d: Vec<u8>, password: &str) -> Result<Pdf, String> {
        let r = if password.is_empty() { File::new(d) } else { File::new_with_password(d, password) };
        match r {
            Ok(file) => Ok(Pdf { file, words: Default::default() }),
            Err(hayro::hayro_syntax::LoadPdfError::Decryption(_)) => Err("password".into()),
            Err(_) => Err("the PDF file is damaged".into()),
        }
    }
    /// Pages in points.
    pub fn sizes(&self) -> Vec<(f32, f32)> { self.file.pages().iter().map(|p| p.render_dimensions()).collect() }
    /// A page as PNG; the scale is dots per point.
    pub fn draw(&self, page: usize, scale: f32) -> Option<Vec<u8>> {
        let p = self.file.pages().get(page)?;
        let (w, h) = p.render_dimensions();
        let scale = scale.clamp(0.05, 12.0).min(16000.0 / w.max(h).max(1.0));
        render(p, &RenderCache::new(), &InterpreterSettings::default(), &RenderSettings::default(), &PixmapSettings { x_scale: scale, y_scale: scale, bg_color: WHITE }).into_png().ok()
    }
    pub fn words(&self, page: usize) -> Rc<PageText> {
        if let Some(w) = self.words.borrow().get(&page) { return w.clone() }
        let mut t = self.read(page, None);
        let (w, h) = self.sizes()[page.min(self.file.pages().len().saturating_sub(1))];
        t.pictures = groups(&t.pictures.iter().map(|p| p.0).collect::<Vec<_>>()).into_iter().map(|g| (hull(g.iter().map(|i| t.pictures[*i].0), w as f64, h as f64), Rc::default())).filter(|p| big(&p.0)).collect();
        let r = Rc::new(t);
        self.words.borrow_mut().insert(page, r.clone());
        r
    }
    fn read(&self, page: usize, known: Option<&mut Known>) -> PageText {
        let Some(p) = self.file.pages().get(page) else { return PageText::default() };
        let (w, h) = p.render_dimensions();
        let cache = InterpreterCache::new();
        let m: Affine = p.initial_transform(true).to_kurbo();
        let mut c = Context::new(m, Rect::new(0.0, 0.0, w as f64, h as f64), &cache, p.xref(), InterpreterSettings::default());
        let mut out = Collect { pictures: known.is_some(), ..Default::default() };
        interpret_page(p, &mut c, &mut out);
        // Some programs draw each word as a picture with the real letters under it.
        let letters = std::mem::take(&mut out.out.letters);
        out.raw.retain(|r| !drawn_word(&r.0, &letters));
        out.out.pictures.retain(|r| !drawn_word(&r.0, &letters));
        out.out.letters = letters;
        if let Some(k) = known { out.out.pictures = pack(&out.raw, k, !out.out.letters.is_empty(), w as f64, h as f64) }
        out.out
    }
    /// The bookmarks: depth, title, and the page with the height on it (points from the top) when it is known.
    pub fn outline(&self) -> Vec<(usize, String, Option<(usize, Option<f64>)>)> {
        let mut out = vec![];
        let x = self.file.xref();
        let Some(root) = x.get::<Dict>(x.root_id()) else { return out };
        let Some(top) = root.get::<Dict>("Outlines") else { return out };
        let ids: HashMap<_, usize> = self.file.pages().iter().enumerate().filter_map(|(i, p)| Some((p.raw().obj_id()?, i))).collect();
        // Those still to come, the next on top. Damaged files may go in circles: the count ends them.
        let mut todo: Vec<(Dict, usize)> = top.get::<Dict>("First").map(|d| (d, 0)).into_iter().collect();
        while let Some((d, depth)) = todo.pop() {
            if out.len() >= 5000 { break }
            let title = d.get::<Object>("Title").and_then(|t| if let Object::String(s) = t { Some(words_of(s.as_bytes())) } else { None }).unwrap_or_default();
            let dest = d.get::<Object>("Dest").or_else(|| d.get::<Dict>("A").filter(|a| a.get::<Name>("S").is_some_and(|s| s.as_str() == "GoTo")).and_then(|a| a.get::<Object>("D")));
            out.push((depth, title, dest.and_then(|o| self.place(&root, &ids, o))));
            if let Some(n) = d.get::<Dict>("Next") { todo.push((n, depth)) }
            if let Some(n) = d.get::<Dict>("First").filter(|_| depth < 30) { todo.push((n, depth + 1)) }
        }
        out
    }
    /// The page a destination leads to: an array, or the name of one.
    fn place(&self, root: &Dict, ids: &HashMap<ObjectIdentifier, usize>, dest: Object) -> Option<(usize, Option<f64>)> {
        fn named(o: Object<'_>) -> Option<Array<'_>> { match o { Object::Array(a) => Some(a), Object::Dict(d) => d.get::<Array>("D"), _ => None } }
        let a = match dest {
            Object::Array(a) => a,
            Object::Name(n) => named(root.get::<Dict>("Dests")?.get::<Object>(n.as_str())?)?,
            Object::String(s) => named(in_names(&root.get::<Dict>("Names")?.get::<Dict>("Dests")?, s.as_bytes(), 0)?)?,
            _ => return None,
        };
        let v: Vec<MaybeRef<Object>> = a.raw_iter().collect();
        let page = match v.first()? { MaybeRef::Ref(r) => *ids.get(&(*r).into())?, MaybeRef::NotRef(Object::Number(n)) => usize::try_from(n.as_i64()).ok()?, _ => return None };
        let p = self.file.pages().get(page)?;
        let spot = match (v.get(1), v.get(2), v.get(3)) {
            (Some(MaybeRef::NotRef(Object::Name(n))), _, Some(MaybeRef::NotRef(Object::Number(y)))) if n.as_str() == "XYZ" => Some(y),
            (Some(MaybeRef::NotRef(Object::Name(n))), Some(MaybeRef::NotRef(Object::Number(y))), _) if matches!(n.as_str(), "FitH" | "FitBH") => Some(y),
            _ => None,
        };
        let y = spot.map(|y| p.intersected_crop_box().y1 as f64 - y.as_f64()).filter(|y| matches!(p.rotation(), Rotation::None) && *y > 0.0 && *y < p.render_dimensions().1 as f64);
        Some((page, y))
    }
    /// Where the pictures of a page stand.
    pub fn places(&self, page: usize) -> Vec<[f64; 4]> { self.words(page).pictures.iter().map(|p| p.0).collect() }
    pub fn rows(&self, page: usize) -> Vec<Row> { rows(&self.words(page).letters) }
    pub fn text(&self, page: usize) -> String { self.rows(page).iter().map(|r| r.text().trim_end().to_string() + "\n").collect() }
    /// Places where words stand: page and boxes.
    pub fn find(&self, s: &str) -> Vec<Value> {
        let want: Vec<char> = s.to_lowercase().chars().filter(|c| !c.is_whitespace()).collect();
        let mut out = vec![];
        if want.is_empty() { return out }
        for p in 0..self.file.pages().len() {
            for r in self.rows(p) {
                let v: Vec<(char, usize)> = r.letters.iter().enumerate().flat_map(|(i, l)| l.s.to_lowercase().chars().map(move |c| (c, i)).collect::<Vec<_>>()).filter(|c| !c.0.is_whitespace()).collect();
                let mut i = 0;
                while i + want.len() <= v.len() {
                    if v[i..i + want.len()].iter().zip(&want).all(|(a, b)| a.0 == *b) {
                        let (a, b) = (&r.letters[v[i].1], &r.letters[v[i + want.len() - 1].1]);
                        out.push(json!({ "page": p, "box": [a.x, r.y - r.size * 0.88, b.x + b.w - a.x, r.size * 1.15] }));
                        i += want.len();
                    } else { i += 1 }
                }
                if out.len() > 5000 { return out }
            }
        }
        out
    }
    /// An editable document: paragraphs, headings, tables, pictures.
    pub fn document(&self) -> Document {
        let sizes = self.sizes();
        let mut known = Known::new();
        let pages: Vec<PageText> = (0..sizes.len()).map(|i| { progress(Stage::Read, i, sizes.len()); self.read(i, Some(&mut known)) }).collect();
        // The size most letters have is the body's.
        let mut count: HashMap<i32, usize> = HashMap::new();
        for l in pages.iter().flat_map(|p| &p.letters) { *count.entry((l.size * 2.0).round() as i32).or_default() += 1 }
        let body = count.iter().max_by_key(|c| c.1).map_or(10.0, |c| *c.0 as f64 / 2.0);
        let mut heads: Vec<i32> = count.iter().filter(|c| *c.0 as f64 / 2.0 > body * 1.18 && *c.1 > 1).map(|c| *c.0).collect();
        heads.sort_by_key(|h| -h);
        heads.truncate(4);
        let mut b = Build::new();
        let mut page = PageDef::default();
        let mut numbered = false;
        if let Some((w, h)) = sizes.first() {
            let (w, h) = ((*w * 100.0) as i32, (*h * 100.0) as i32);
            page.attr = (w > h) as u32;
            (page.w, page.h) = (w.min(h), w.max(h));
            let ls = || pages.iter().zip(&sizes).filter(|p| p.1 == &sizes[0]).flat_map(|p| &p.0.letters);
            let edge = |mut v: Vec<f64>, at: f64| { v.sort_by(f64::total_cmp); v.get((v.len() as f64 * at) as usize).copied() };
            if let (Some(l), Some(r)) = (edge(ls().map(|l| l.x).collect(), 0.004), edge(ls().map(|l| l.x + l.w).collect(), 0.996)) {
                page.left = ((l * 100.0) as i32).clamp(1000, w / 3);
                page.right = (w - (r * 100.0) as i32).clamp(1000, w / 3);
            }
            let top = pages.iter().filter_map(|p| p.letters.iter().map(|l| l.y - l.size).min_by(f64::total_cmp)).min_by(f64::total_cmp).unwrap_or(60.0);
            (page.top, page.header) = (((top * 100.0) as i32).clamp(1000, h / 4), 0);
            (page.bottom, page.footer) = (2835, 1500);
            b.width = w - page.left - page.right;
        }
        let mut last_low = 1.0;
        for (n, p) in pages.iter().enumerate() {
            let (w, h) = (sizes[n].0 as f64, sizes[n].1 as f64);
            let tables = tables(&p.marks, w, h);
            let mut loose = vec![];
            let mut inside: Vec<Vec<Letter>> = vec![vec![]; tables.len()];
            for l in &p.letters {
                let (x, y) = (l.x + l.w / 2.0, l.y - l.size * 0.35);
                match tables.iter().position(|t| t.xs[0] <= x && x <= *t.xs.last().unwrap() && t.ys[0] <= y && y <= *t.ys.last().unwrap()) { Some(t) => inside[t].push(l.clone()), None => loose.push(l.clone()) }
            }
            let mut rows = columns(rows(&loose), w);
            rows.retain(|r| {
                let t = r.text();
                let t = t.trim().trim_matches(['-', '–', '—', ' ', '/']);
                let number = r.y > h * 0.9 && !t.is_empty() && t.chars().all(|c| c.is_ascii_digit());
                numbered |= number;
                !number
            });
            enum Part<'x> { Row(&'x Row), Table(usize), Picture(usize) }
            let mut parts: Vec<(f64, Part)> = rows.iter().map(|r| (r.y - r.size, Part::Row(r))).collect();
            let put = |parts: &mut Vec<(f64, Part)>, y: f64, v| { let i = parts.iter().position(|p| p.0 >= y).unwrap_or(parts.len()); parts.insert(i, (y, v)) };
            for (i, t) in tables.iter().enumerate() { put(&mut parts, t.ys[0], Part::Table(i)) }
            for (i, q) in p.pictures.iter().enumerate() { put(&mut parts, q.0[1], Part::Picture(i)) }
            let right = rows.iter().map(|r| r.x1).fold(0.0, f64::max);
            let left = rows.iter().map(|r| r.x0).fold(1e9, f64::min);
            // A page that ended early had a break after it.
            let mut fresh = n > 0 && last_low < 0.72;
            let mut before: Option<&Row> = None;
            last_low = parts.iter().map(|p| match &p.1 { Part::Row(r) => r.y, Part::Table(t) => *tables[*t].ys.last().unwrap(), Part::Picture(i) => pages[n].pictures[*i].0[3] }).fold(0.0, f64::max) / h;
            for (_, part) in &parts {
                match part {
                    Part::Row(r) => {
                        let gap = before.map_or(99.0, |q| (r.y - q.y) / r.size.max(q.size));
                        let same = before.is_some_and(|q| (q.size - r.size).abs() < 0.6 && q.x1 > right - r.size * 2.5 && gap > 0.2 && gap < 2.3 && r.x0 <= q.x0 + r.size * 0.6 && !starts(&r.text()));
                        if same && b.is_open() {
                            let end = b.para().text.last().map_or(' ', |u| u.c);
                            let spaced = before.is_some_and(|q| q.letters.iter().any(|l| l.s == " "));
                            if end != ' ' && !(spaced && end >= '\u{1100}') && end != '-' { b.words(" ", &Value::Null) }
                        } else {
                            let level = heads.iter().position(|h| *h == (r.size * 2.0).round() as i32).filter(|_| r.text().chars().count() < 70);
                            let mid = ((r.x0 - left) - (right - r.x1)).abs() < r.size * 1.5 && r.x0 - left > r.size * 3.0;
                            let far = !mid && right - r.x1 < r.size && r.x0 - left > (right - left) * 0.45;
                            let s = level.map_or(0, |l| b.style(&format!("개요 {}", l + 1)));
                            let dx = r.x0 - left;
                            b.open(s, &json!({ "align": if mid { "center" } else if far { "right" } else if level.is_some() { "left" } else { "justify" }, "left": if mid || far { 0.0 } else { (dx / 5.0).round() * 5.0 }, "before": if gap < 90.0 { ((gap - 1.7) * r.size).clamp(0.0, 30.0).round() } else { 0.0 }, "line_spacing": 160 }));
                            if std::mem::take(&mut fresh) { b.para().brk = 4 }
                        }
                        words(&mut b, &r.letters);
                        before = Some(r);
                    }
                    Part::Table(i) => { let t = &tables[*i]; table(&mut b, t, &inside[*i], &p.marks); before = None }
                    Part::Picture(i) => {
                        let q = &p.pictures[*i];
                        b.close();
                        if std::mem::take(&mut fresh) { b.para().brk = 4 }
                        b.picture(q.1.to_vec(), Some(((q.0[2] - q.0[0]) * 100.0) as i32), Some(((q.0[3] - q.0[1]) * 100.0) as i32), "");
                        b.close();
                        before = None;
                    }
                }
            }
            b.close();
        }
        let mut d = b.done();
        d.sections[0].def.page = page;
        if numbered { let p = std::sync::Arc::make_mut(&mut d.sections[0].paras[0]); let cs = p.cs_at(0); p.insert_ctrl(0, Ctrl::PageNum { fmt: 0, pos: 5, user: 0, before: 0, after: 0, dash: b'-' as u16 }, cs) }
        let text = |b: &Option<Box<[u8]>>| b.as_ref().map(|b| if b.starts_with(&[0xFE, 0xFF]) { encoding_rs::UTF_16BE.decode(b).0.to_string() } else { String::from_utf8_lossy(b).to_string() }).unwrap_or_default();
        let m = self.file.metadata();
        d.meta = Meta { title: text(&m.title), author: text(&m.author), subject: text(&m.subject), keywords: text(&m.keywords), ..Default::default() };
        d
    }
}
/// Whether a picture is no more than its own words: hardly higher than the letters standing in it.
fn drawn_word(b: &[f64; 4], letters: &[Letter]) -> bool {
    letters.iter().any(|l| {
        let (x, y) = (l.x + l.w / 2.0, l.y - l.size * 0.35);
        x > b[0] && x < b[2] && y > b[1] && y < b[3] && b[3] - b[1] < l.size * 2.0 && !l.s.trim().is_empty()
    })
}
/// Too small a place shows nothing.
fn big(b: &[f64; 4]) -> bool { b[2] - b[0] >= 4.0 && b[3] - b[1] >= 4.0 }
/// The place around several, kept on the page.
fn hull(v: impl Iterator<Item = [f64; 4]>, w: f64, h: f64) -> [f64; 4] {
    let r = v.fold([1e9, 1e9, -1e9, -1e9], |a: [f64; 4], b| [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])]);
    [r[0].max(0.0), r[1].max(0.0), r[2].min(w), r[3].min(h)]
}
/// Which pictures are pieces of one: programs cut large pictures and patterns into strips.
fn groups(v: &[[f64; 4]]) -> Vec<Vec<usize>> {
    let mut out: Vec<(Vec<usize>, [f64; 4])> = vec![];
    for (i, b) in v.iter().enumerate() {
        let meets = |r: &[f64; 4]| {
            let (x, y) = (r[2].min(b[2]) - r[0].max(b[0]), r[3].min(b[3]) - r[1].max(b[1]));
            // Side by side along a whole edge, not only at a corner.
            x > -0.6 && y > -0.6 && (x > 0.6 || y > 0.6)
        };
        let small = |b: &[f64; 4]| (b[2] - b[0]).min(b[3] - b[1]) < 60.0;
        let mut own = (vec![i], *b);
        let mut k = 0;
        while k < out.len() {
            if small(b) && (out[k].0.len() > 1 || small(&out[k].1)) && meets(&out[k].1) {
                let o = out.remove(k);
                own.1 = hull([own.1, o.1].into_iter(), 1e9, 1e9);
                own.0.extend(o.0);
            } else { k += 1 }
        }
        own.0.sort();
        out.push(own);
    }
    out.sort_by_key(|g| g.0[0]);
    out.into_iter().map(|g| g.0).collect()
}
/// The pictures of a page as files.
fn pack(raw: &[([f64; 4], RgbaImage)], known: &mut Known, letters: bool, w: f64, h: f64) -> Vec<([f64; 4], Rc<Vec<u8>>)> {
    let mut out = vec![];
    for g in groups(&raw.iter().map(|r| r.0).collect::<Vec<_>>()) {
        let b = hull(g.iter().map(|i| raw[*i].0), w, h);
        // A sheet of colour behind the words is not a picture in the text.
        if !big(&b) || (letters && (b[2] - b[0]) * (b[3] - b[1]) >= w * h * 0.9) { continue }
        let whole;
        let p = if let [i] = g[..] { &raw[i].1 } else {
            // As fine as the pieces are on the whole: one thin strip does not make everything large.
            let area = g.iter().map(|i| (raw[*i].0[2] - raw[*i].0[0]) * (raw[*i].0[3] - raw[*i].0[1])).sum::<f64>().max(1.0);
            let have = g.iter().map(|i| raw[*i].1.width() as f64 * raw[*i].1.height() as f64).sum::<f64>();
            let dots = (have / area).sqrt().clamp(1.0, 2.5);
            let mut c = RgbaImage::new(((b[2] - b[0]) * dots).ceil().max(1.0) as u32, ((b[3] - b[1]) * dots).ceil().max(1.0) as u32);
            for i in &g {
                let q = raw[*i].0;
                let at = |v: f64, o: f64| ((v - o) * dots).round();
                let (x, y) = (at(q[0], b[0]), at(q[1], b[1]));
                let (pw, ph) = ((at(q[2], b[0]) - x).max(1.0) as u32, (at(q[3], b[1]) - y).max(1.0) as u32);
                let s = image::imageops::resize(&raw[*i].1, pw.min(8000), ph.min(8000), image::imageops::FilterType::Triangle);
                image::imageops::overlay(&mut c, &s, x as i64, y as i64);
            }
            whole = c;
            &whole
        };
        let most = ((b[2] - b[0]) / 72.0 * 300.0) as u32 + 1;
        let key: [u8; 32] = Sha256::new().chain_update(p.width().to_le_bytes()).chain_update(most.to_le_bytes()).chain_update(p.as_raw()).finalize().into();
        out.push((b, known.entry(key).or_insert_with(|| Rc::new(crate::picture::compact(p, most).1)).clone()));
    }
    out
}
/// Begins like an item of a list.
fn starts(s: &str) -> bool {
    let s = s.trim_start();
    let c: Vec<char> = s.chars().take(5).collect();
    let Some(a) = c.first() else { return true };
    "•●○■□◆◇▶▷※·-–*①②③④⑤⑥⑦⑧⑨⑩".contains(*a) || c.iter().position(|c| matches!(c, '.' | ')')).is_some_and(|i| i > 0 && i < 4 && c[..i].iter().all(|c| c.is_ascii_digit() || "(가나다라마바사아자차카타파하IVX".contains(*c)) && c.get(i + 1).is_none_or(|c| *c == ' '))
}
pub fn rows(l: &[Letter]) -> Vec<Row> {
    let mut v: Vec<&Letter> = l.iter().collect();
    v.sort_by(|a, b| a.y.total_cmp(&b.y));
    let mut out: Vec<Vec<&Letter>> = vec![];
    for l in v {
        // Small raised letters stay with their row.
        match out.last_mut().filter(|r| { let q = r.iter().max_by(|a, b| a.size.total_cmp(&b.size)).unwrap(); (l.y - q.y).abs() < q.size.max(l.size) * 0.45 }) { Some(r) => r.push(l), None => out.push(vec![l]) }
    }
    out.into_iter().map(|mut r| {
        r.sort_by(|a, b| a.x.total_cmp(&b.x));
        let size = r.iter().map(|l| l.size).fold(0.0, f64::max);
        let y = r.iter().filter(|l| l.size > size * 0.8).map(|l| l.y).sum::<f64>() / r.iter().filter(|l| l.size > size * 0.8).count().max(1) as f64;
        let mut letters: Vec<Letter> = vec![];
        for l in r {
            if let Some(p) = letters.last() {
                // The same letter drawn twice is a heavy one.
                if p.s == l.s && (p.x - l.x).abs() < l.size * 0.08 { continue }
                let gap = l.x - p.x - p.w;
                if gap > size * 0.2 && p.s != " " && l.s != " " { let w = gap; letters.push(Letter { s: if gap > size * 2.2 { "\t".into() } else { " ".into() }, x: p.x + p.w, w, ..p.clone() }) }
            }
            letters.push(l.clone());
        }
        while letters.last().is_some_and(|l| l.s.trim().is_empty()) && letters.len() > 1 && letters[letters.len() - 2].s.trim().is_empty() { letters.pop(); }
        let first = letters.iter().find(|l| !l.s.trim().is_empty()).map_or(letters[0].x, |l| l.x);
        let last = letters.iter().rev().find(|l| !l.s.trim().is_empty()).map_or(first, |l| l.x + l.w);
        Row { x0: first, x1: last, y, size, letters }
    }).filter(|r| !r.text().trim().is_empty()).collect()
}
/// Two columns are read one after the other when no row crosses the middle.
fn columns(rows: Vec<Row>, w: f64) -> Vec<Row> {
    let mid = w / 2.0;
    let gap = |r: &Row| r.letters.iter().any(|l| l.s == "\t" && l.x < mid + 12.0 && l.x + l.w > mid - 12.0);
    let cross = rows.iter().filter(|r| r.x0 < mid - 20.0 && r.x1 > mid + 20.0 && !gap(r)).count();
    let split = rows.iter().filter(|r| gap(r)).count();
    if split < 8 || cross * 5 > split { return rows }
    let mut out = vec![];
    let (mut l, mut r) = (vec![], vec![]);
    for q in rows {
        if q.x0 < mid - 20.0 && q.x1 > mid + 20.0 && !gap(&q) { out.append(&mut l); out.append(&mut r); out.push(q); continue }
        for (list, side) in [(&mut l, q.letters.iter().filter(|x| x.x + x.w / 2.0 < mid && x.s != "\t").cloned().collect::<Vec<_>>()), (&mut r, q.letters.iter().filter(|x| x.x + x.w / 2.0 >= mid && x.s != "\t").cloned().collect())] {
            list.extend(self::rows(&side));
        }
    }
    out.append(&mut l);
    out.append(&mut r);
    out
}
fn words(b: &mut Build, l: &[Letter]) {
    let mut i = 0;
    while i < l.len() {
        let a = &l[i];
        let mut s = String::new();
        while i < l.len() && (l[i].s == " " || l[i].s == "\t" || (l[i].color == a.color && Rc::ptr_eq(&l[i].font, &a.font) && (l[i].size - a.size).abs() < 0.3)) { s += &l[i].s; i += 1 }
        let name = family(&a.font);
        b.words(&s, &json!({ "size": (a.size * 2.0).round() / 2.0, "bold": a.font.bold, "italic": a.font.italic, "color": color_hex(a.color), "font": name }));
    }
}
/// A family this program knows for the name inside the PDF.
fn family(f: &Face) -> &'static str {
    let n = f.name.to_lowercase();
    let has = |v: &[&str]| v.iter().any(|x| n.contains(x));
    if has(&["malgun"]) { "맑은 고딕" } else if has(&["nanumgothic", "nanumbarun"]) { "나눔고딕" } else if has(&["nanummyeongjo"]) { "나눔명조" } else if has(&["times"]) { "Times New Roman" } else if has(&["arial", "helvetica"]) { "Arial" } else if has(&["courier", "consol", "mono"]) { "Courier New" }
    else if has(&["gulim", "dotum", "gothic", "sans", "hcrdotum"]) || !f.serif && !has(&["batang", "myeongjo", "myungjo", "serif", "roman"]) { "함초롬돋움" } else { "함초롬바탕" }
}

struct Grid {
    xs: Vec<f64>,
    ys: Vec<f64>,
    /// Lines that stand: at x index, from y index; at y index, from x index.
    v: Vec<Vec<bool>>,
    h: Vec<Vec<bool>>,
}
fn tables(marks: &[([f64; 4], u32, bool)], w: f64, h: f64) -> Vec<Grid> {
    let mut lines: Vec<([f64; 4], bool)> = vec![];
    for (m, _, filled) in marks {
        let (dx, dy) = (m[2] - m[0], m[3] - m[1]);
        if dx > 8.0 && dy < 2.5 { let y = (m[1] + m[3]) / 2.0; lines.push(([m[0], y, m[2], y], true)) }
        else if dy > 6.0 && dx < 2.5 { let x = (m[0] + m[2]) / 2.0; lines.push(([x, m[1], x, m[3]], false)) }
        else if !filled && dx > 8.0 && dy > 6.0 && dx < w * 0.97 && dy < h * 0.97 { lines.extend([([m[0], m[1], m[2], m[1]], true), ([m[0], m[3], m[2], m[3]], true), ([m[0], m[1], m[0], m[3]], false), ([m[2], m[1], m[2], m[3]], false)]) }
    }
    if lines.len() > 6000 { return vec![] }
    // Lines that touch belong together.
    let mut group: Vec<usize> = (0..lines.len()).collect();
    fn root(g: &mut [usize], mut i: usize) -> usize { while g[i] != i { g[i] = g[g[i]]; i = g[i] } i }
    for i in 0..lines.len() {
        for k in 0..i {
            let (a, b) = (&lines[i].0, &lines[k].0);
            if a[0] <= b[2] + 2.0 && b[0] <= a[2] + 2.0 && a[1] <= b[3] + 2.0 && b[1] <= a[3] + 2.0 { let (p, q) = (root(&mut group, i), root(&mut group, k)); group[p] = q }
        }
    }
    let mut sets: HashMap<usize, Vec<usize>> = HashMap::new();
    for i in 0..lines.len() { let r = root(&mut group, i); sets.entry(r).or_default().push(i) }
    let mut out = vec![];
    for s in sets.values() {
        let near = |mut v: Vec<f64>| { v.sort_by(f64::total_cmp); v.dedup_by(|a, b| (*a - *b).abs() < 3.0); v };
        let xs = near(s.iter().filter(|i| !lines[**i].1).map(|i| lines[*i].0[0]).collect());
        let ys = near(s.iter().filter(|i| lines[**i].1).map(|i| lines[*i].0[1]).collect());
        if xs.len() < 2 || ys.len() < 2 || xs.len() + ys.len() < 5 || xs.len() > 62 || ys.len() > 400 { continue }
        let covers = |at: f64, a: f64, b: f64, flat: bool| {
            let m = (a + b) / 2.0;
            s.iter().any(|i| { let (l, f) = &lines[*i]; *f == flat && if flat { (l[1] - at).abs() < 3.0 && l[0] <= m && m <= l[2] } else { (l[0] - at).abs() < 3.0 && l[1] <= m && m <= l[3] } })
        };
        let v = xs.iter().map(|x| ys.windows(2).map(|y| covers(*x, y[0], y[1], false)).collect()).collect();
        let hh = ys.iter().map(|y| xs.windows(2).map(|x| covers(*y, x[0], x[1], true)).collect()).collect();
        out.push(Grid { xs, ys, v, h: hh });
    }
    // A table inside another stays with the outer one.
    let boxes: Vec<[f64; 4]> = out.iter().map(|g| [g.xs[0], g.ys[0], *g.xs.last().unwrap(), *g.ys.last().unwrap()]).collect();
    let mut i = 0;
    out.retain(|_| { let b = boxes[i]; let r = !boxes.iter().enumerate().any(|(k, o)| k != i && o[0] <= b[0] + 1.0 && o[1] <= b[1] + 1.0 && o[2] >= b[2] - 1.0 && o[3] >= b[3] - 1.0 && (o != &b || k < i)); i += 1; r });
    out.sort_by(|a, b| a.ys[0].total_cmp(&b.ys[0]));
    out
}
fn table(b: &mut Build, g: &Grid, letters: &[Letter], marks: &[([f64; 4], u32, bool)]) {
    let (nr, nc) = (g.ys.len() - 1, g.xs.len() - 1);
    let mut used = vec![false; nr * nc];
    let mut cells = vec![];
    for r in 0..nr {
        for c in 0..nc {
            if used[r * nc + c] { continue }
            let mut cs = 1;
            while c + cs < nc && !g.v[c + cs][r] && !used[r * nc + c + cs] { cs += 1 }
            let mut rs = 1;
            while r + rs < nr && (c..c + cs).all(|k| !g.h[r + rs][k] && !used[(r + rs) * nc + k]) { rs += 1 }
            for a in r..r + rs { for k in c..c + cs { used[a * nc + k] = true } }
            let (x0, x1, y0, y1) = (g.xs[c], g.xs[c + cs], g.ys[r], g.ys[r + rs]);
            let back = marks.iter().rev().find(|m| m.2 && m.0[2] - m.0[0] > 5.0 && m.0[3] - m.0[1] > 5.0 && m.0[0] <= x0 + 2.0 && m.0[2] >= x1 - 2.0 && m.0[1] <= y0 + 2.0 && m.0[3] >= y1 - 2.0).map(|m| m.1).filter(|c| *c != 0xFFFFFF);
            let line = |on: bool| if on { json!({ "kind": "solid", "width": 0.12, "color": "#000000" }) } else { json!({ "kind": "none" }) };
            let mut look = json!({ "left": line(g.v[c][r]), "right": line(g.v[c + cs][r]), "top": line(g.h[r][c]), "bottom": line(g.h[r + rs][c]) });
            if let Some(k) = back { look["fill"] = json!({ "color": color_hex(k) }) }
            let border = b.border(&look);
            let mut q = crate::edit::table::new_cell(r as u16, c as u16, 0, ((y1 - y0) * 100.0) as i32, border, 0, 0);
            (q.cs, q.rs) = (cs as u16, rs as u16);
            let own: Vec<Letter> = letters.iter().filter(|l| { let (x, y) = (l.x + l.w / 2.0, l.y - l.size * 0.35); x >= x0 && x < x1 && y >= y0 && y < y1 }).cloned().collect();
            let rs = rows(&own);
            b.enter();
            for l in &rs {
                let mid = ((l.x0 - x0) - (x1 - l.x1)).abs() < l.size && l.x0 - x0 > l.size;
                let far = !mid && x1 - l.x1 < l.size && l.x0 - x0 > (x1 - x0) * 0.35;
                b.open(0, &json!({ "align": if mid { "center" } else if far { "right" } else { "left" }, "line_spacing": 130 }));
                words(b, &l.letters);
            }
            q.paras = b.leave();
            if let (Some(a), Some(z)) = (rs.first(), rs.last()) { if (a.y - a.size - y0) - (y1 - z.y) < a.size && a.y - a.size - y0 > 3.0 { q.set_valign(1) } }
            cells.push(q);
        }
    }
    let w = b.width;
    b.table(cells, g.xs.windows(2).map(|x| ((x[1] - x[0]) * 100.0) as i32).collect(), w);
}
