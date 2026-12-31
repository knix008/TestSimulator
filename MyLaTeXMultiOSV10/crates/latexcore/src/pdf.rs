//! PDF files: pages as pictures, their words, links and headings.
use hayro::hayro_interpret::hayro_cmap::BfString;
use hayro::hayro_interpret::{font::Glyph, hayro_syntax::Pdf as File, *};
use hayro::hayro_syntax::object::{Array, Dict, Name, Object};
use hayro::kurbo::{Affine, BezPath, Rect};
use hayro::{render, vello_cpu::color::palette::css::WHITE, PixmapSettings, RenderCache, RenderSettings};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

pub struct Pdf { file: File, words: RefCell<HashMap<usize, Rc<Vec<Row>>>> }
#[derive(Clone, Debug, Default)]
pub struct Letter { pub s: String, /** Left end of the base line, width, size; points from the top left corner. */ pub x: f64, pub y: f64, pub w: f64, pub size: f64 }
/// A line of words.
#[derive(Clone, Debug)]
pub struct Row { pub letters: Vec<Letter>, pub x0: f64, pub x1: f64, pub y: f64, pub size: f64 }
impl Row { pub fn text(&self) -> String { self.letters.iter().map(|l| l.s.as_str()).collect() } }

#[derive(Default)]
struct Collect { letters: Vec<Letter> }
impl<'a> Device<'a> for Collect {
    fn draw_path(&mut self, _: &BezPath, _: DrawProps<'a>, _: &DrawMode) {}
    fn push_clip_path(&mut self, _: &ClipPath) {}
    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode, _: bool, _: bool) {}
    fn draw_glyph_run(&mut self, run: &font::GlyphRun<'_, 'a>, p: DrawProps<'a>, _: &DrawMode) {
        for g in run.glyphs() {
            let k = (p.transform * g.transform()).as_coeffs();
            let mut s = match g.as_unicode() { Some(BfString::Char(c)) => c.to_string(), Some(BfString::String(s)) => s, None => String::new() };
            // Outlines are drawn in thousandths of the letter size.
            let size = (k[2] * k[2] + k[3] * k[3]).sqrt() * 1000.0;
            let w = match &**g { Glyph::Outline(o) => o.advance_width().unwrap_or(500.0) as f64 * (k[0] * k[0] + k[1] * k[1]).sqrt(), Glyph::Type3(t) => t.advance_width().unwrap_or(500.0) as f64 * k[0].abs() };
            if s.is_empty() { s = char::from_u32(g.char_code()).filter(|c| c.is_ascii_graphic()).map(String::from).unwrap_or_default() }
            s.retain(|c| c >= ' ');
            if !s.is_empty() && size.is_finite() { self.letters.push(Letter { s, x: k[4], y: k[5], w, size: size.clamp(1.0, 400.0) }) }
        }
    }
    fn draw_image(&mut self, _: Image<'a, '_>, _: ImageDrawProps<'a>) {}
    fn pop_clip(&mut self) {}
    fn pop_transparency_group(&mut self) {}
}

impl Pdf {
    pub fn open(d: Vec<u8>) -> Result<Pdf, String> {
        match File::new(d) { Ok(file) => Ok(Pdf { file, words: Default::default() }), Err(hayro::hayro_syntax::LoadPdfError::Decryption(_)) => Err("the PDF file is locked with a password".into()), Err(_) => Err("the PDF file is damaged".into()) }
    }
    /// Pages in points.
    pub fn sizes(&self) -> Vec<(f32, f32)> { self.file.pages().iter().map(|p| p.render_dimensions()).collect() }
    /// A page as RGBA: width, height, dots.
    pub fn dots(&self, page: usize, scale: f32) -> Option<(u32, u32, Vec<u8>)> {
        let p = self.file.pages().get(page)?;
        let (w, h) = p.render_dimensions();
        let scale = scale.clamp(0.05, 12.0).min(16000.0 / w.max(h).max(1.0));
        let m = render(p, &RenderCache::new(), &InterpreterSettings::default(), &RenderSettings::default(), &PixmapSettings { x_scale: scale, y_scale: scale, bg_color: WHITE });
        Some((m.width() as u32, m.height() as u32, m.data_as_u8_slice().to_vec()))
    }
    pub fn png(&self, page: usize, scale: f32) -> Option<Vec<u8>> { let (w, h, d) = self.dots(page, scale)?; Some(png(w, h, &d)) }
    pub fn rows(&self, page: usize) -> Rc<Vec<Row>> {
        if let Some(w) = self.words.borrow().get(&page) { return w.clone() }
        let mut out = Collect::default();
        self.play(page, &mut out);
        let r = Rc::new(rows(&out.letters));
        self.words.borrow_mut().insert(page, r.clone());
        r
    }
    /// Plays what a page draws to a device; the place 0, 0 is the top left corner.
    pub fn play<'a>(&'a self, page: usize, to: &mut impl Device<'a>) {
        let Some(p) = self.file.pages().get(page) else { return };
        let (w, h) = p.render_dimensions();
        let cache = InterpreterCache::new();
        let m: Affine = p.initial_transform(true).to_kurbo();
        let mut c = Context::new(m, Rect::new(0.0, 0.0, w as f64, h as f64), &cache, p.xref(), InterpreterSettings::default());
        interpret_page(p, &mut c, to);
    }
    pub fn text(&self, page: usize) -> String { self.rows(page).iter().map(|r| r.text().trim_end().to_string() + "\n").collect() }
    /// Places where words stand: page and boxes.
    pub fn find(&self, s: &str) -> Vec<Value> {
        let want: Vec<char> = s.to_lowercase().chars().filter(|c| !c.is_whitespace()).collect();
        let mut out = vec![];
        if want.is_empty() { return out }
        for p in 0..self.file.pages().len() { for r in self.rows(p).iter() {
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
        } }
        out
    }
    /// Links of a page: box from the top left corner, and a web address or a page with a height.
    pub fn links(&self, page: usize) -> Vec<Value> {
        let Some(p) = self.file.pages().get(page) else { return vec![] };
        let m: Affine = p.initial_transform(true).to_kurbo();
        let raw = p.raw();
        let Some(list) = raw.get::<Array>(&b"Annots"[..]) else { return vec![] };
        let mut out = vec![];
        for a in list.iter::<Dict>().take(2000) {
            if a.get::<Name>(&b"Subtype"[..]).is_none_or(|n| n.as_ref() != b"Link") { continue }
            let Some(r) = a.get::<Array>(&b"Rect"[..]) else { continue };
            let r: Vec<f64> = r.iter::<f64>().collect();
            if r.len() < 4 { continue }
            let b = m.transform_rect_bbox(Rect::new(r[0], r[1], r[2], r[3]).abs());
            let place = [b.x0, b.y0, b.x1, b.y1];
            let act = a.get::<Dict>(&b"A"[..]);
            if let Some(u) = act.as_ref().and_then(|d| d.get::<hayro::hayro_syntax::object::String>(&b"URI"[..])) { out.push(json!({ "box": place, "url": String::from_utf8_lossy(u.as_bytes()) })); continue }
            let to = a.get::<Object>(&b"Dest"[..]).or_else(|| act.as_ref().and_then(|d| d.get::<Object>(&b"D"[..])));
            if let Some((page, y)) = to.and_then(|d| self.place(d)) { out.push(json!({ "box": place, "page": page, "y": y })) }
        }
        out
    }
    /// Where a destination leads: page and height from its top.
    fn place(&self, d: Object) -> Option<(usize, f64)> {
        let a = match d {
            Object::Array(a) => a,
            Object::Dict(d) => d.get::<Array>(&b"D"[..])?,
            Object::String(s) => self.named(s.as_bytes())?,
            Object::Name(n) => self.named(n.as_ref())?,
            _ => return None,
        };
        let mut it = a.raw_iter();
        let id = it.next()?.as_obj_ref()?;
        let page = self.file.pages().iter().position(|p| p.raw().obj_id().is_some_and(|o| o.obj_number == id.obj_number))?;
        let v: Vec<Object> = a.iter::<Object>().collect();
        let kind = match v.get(1) { Some(Object::Name(n)) => n.as_ref().to_vec(), _ => vec![] };
        let n = |i: usize| match v.get(i) { Some(Object::Number(n)) => Some(n.as_f64()), _ => None };
        let y = match &kind[..] { b"XYZ" => n(3), b"FitH" | b"FitBH" => n(2), _ => None };
        let h = self.sizes()[page].1 as f64;
        Some((page, y.map_or(0.0, |y| (h - y).clamp(0.0, h))))
    }
    fn root(&self) -> Option<Dict<'_>> { let x = self.file.xref(); x.get::<Dict>(x.root_id()) }
    fn named(&self, name: &[u8]) -> Option<Array<'_>> {
        let root = self.root()?;
        let of = |o: Object<'_>| -> Option<Vec<u8>> { let _ = o; None };
        let _ = of;
        if let Some(d) = root.get::<Dict>(&b"Dests"[..]) { if let Some(a) = d.get::<Array>(name).or_else(|| d.get::<Dict>(name).and_then(|d| d.get::<Array>(&b"D"[..]))) { return Some(a) } }
        let tree = root.get::<Dict>(&b"Names"[..])?.get::<Dict>(&b"Dests"[..])?;
        fn walk<'a>(d: &Dict<'a>, name: &[u8], deep: usize) -> Option<Array<'a>> {
            if deep > 20 { return None }
            if let Some(l) = d.get::<Array>(&b"Limits"[..]) { let v: Vec<hayro::hayro_syntax::object::String> = l.iter().collect(); if v.len() == 2 && (name < v[0].as_bytes() || name > v[1].as_bytes()) { return None } }
            if let Some(n) = d.get::<Array>(&b"Names"[..]) {
                let v: Vec<Object> = n.iter::<Object>().collect();
                for c in v.chunks(2) { if let [Object::String(k), to] = c { if k.as_bytes() == name { return match to { Object::Array(a) => Some(a.clone()), Object::Dict(d) => d.get::<Array>(&b"D"[..]), _ => None } } } }
            }
            d.get::<Array>(&b"Kids"[..])?.iter::<Dict>().find_map(|k| walk(&k, name, deep + 1))
        }
        walk(&tree, name, 0)
    }
    /// The bookmarks: depth, title, page, height.
    pub fn outline(&self) -> Vec<Value> {
        let mut out = vec![];
        let Some(top) = self.root().and_then(|r| r.get::<Dict>(&b"Outlines"[..])) else { return out };
        fn walk(p: &Pdf, d: &Dict, depth: usize, out: &mut Vec<Value>) {
            let mut now = d.get::<Dict>(&b"First"[..]);
            while let Some(i) = now {
                if out.len() > 5000 || depth > 12 { return }
                let title = i.get::<hayro::hayro_syntax::object::String>(&b"Title"[..]).map(|t| words(t.as_bytes())).unwrap_or_default();
                let to = i.get::<Object>(&b"Dest"[..]).or_else(|| i.get::<Dict>(&b"A"[..]).and_then(|a| a.get::<Object>(&b"D"[..]))).and_then(|d| p.place(d));
                out.push(json!({ "depth": depth, "name": title, "page": to.map(|t| t.0), "y": to.map(|t| t.1) }));
                walk(p, &i, depth + 1, out);
                now = i.get::<Dict>(&b"Next"[..]);
            }
        }
        walk(self, &top, 0, &mut out);
        out
    }
}
/// A text string of a PDF file.
fn words(b: &[u8]) -> String {
    if b.starts_with(&[0xfe, 0xff]) { String::from_utf16_lossy(&b[2..].chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect::<Vec<_>>()) } else if b.starts_with(&[0xef, 0xbb, 0xbf]) { String::from_utf8_lossy(&b[3..]).into() } else { b.iter().map(|c| *c as char).collect() }
}
pub fn png(w: u32, h: u32, d: &[u8]) -> Vec<u8> {
    let mut out = vec![];
    { let mut e = png::Encoder::new(&mut out, w, h); e.set_color(png::ColorType::Rgba); e.set_compression(png::Compression::Fast); let mut x = e.write_header().unwrap(); x.write_image_data(d).unwrap(); }
    out
}

fn rows(l: &[Letter]) -> Vec<Row> {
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
        let big: Vec<f64> = r.iter().filter(|l| l.size > size * 0.8).map(|l| l.y).collect();
        let y = big.iter().sum::<f64>() / big.len().max(1) as f64;
        let mut letters: Vec<Letter> = vec![];
        for l in r {
            if let Some(p) = letters.last() {
                if p.s == l.s && (p.x - l.x).abs() < l.size * 0.08 { continue }
                let gap = l.x - p.x - p.w;
                if gap > size * 0.2 && p.s != " " && l.s != " " { let n = Letter { s: if gap > size * 2.2 { "\t".into() } else { " ".into() }, x: p.x + p.w, w: gap, ..p.clone() }; letters.push(n) }
            }
            letters.push(l.clone());
        }
        let first = letters.iter().find(|l| !l.s.trim().is_empty()).map_or(letters[0].x, |l| l.x);
        let last = letters.iter().rev().find(|l| !l.s.trim().is_empty()).map_or(first, |l| l.x + l.w);
        Row { x0: first, x1: last, y, size, letters }
    }).filter(|r| !r.text().trim().is_empty()).collect()
}
