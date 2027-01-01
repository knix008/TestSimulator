//! PDF pages as PostScript (for printers and print shops) or as EPS pictures. Letters and lines stay sharp: they are
//! written as outlines. PostScript knows no transparency, so a page that uses it becomes one fine picture.
use crate::pdf::Pdf;
use hayro::hayro_interpret::{font::{Glyph, GlyphRun}, *};
use hayro::kurbo::{Affine, BezPath, Cap, Join, PathEl, Rect, Shape};
use std::collections::HashMap;
use std::fmt::Write;

/// Dots per point of the pages that cannot be drawn with lines.
const FINE: f32 = 300.0 / 72.0;
const START: &str = "/ml 60 dict def ml begin
/m{moveto}bind def /l{lineto}bind def /c{curveto}bind def /h{closepath}bind def /n{newpath}bind def
/q{gsave}bind def /Q{grestore}bind def /t{concat}bind def /f{fill}bind def /F{eofill}bind def /s{stroke}bind def
/W{clip newpath}bind def /Y{eoclip newpath}bind def /k{setrgbcolor}bind def /g{setgray}bind def
/G{gsave concat newpath cvx exec fill grestore}bind def
end\n";

#[derive(Default)]
struct Ink { out: String, letters: String, known: HashMap<u128, usize>, /** The page has to become a picture. */ flat: bool, clips: Vec<Rect>, seen: Option<Rect>, deep: usize }

fn num(o: &mut String, v: f64) {
    if !v.is_finite() { o.push_str("0 "); return }
    let s = format!("{v:.3}"); let s = s.trim_end_matches('0').trim_end_matches('.');
    o.push_str(if s == "-0" || s.is_empty() { "0" } else { s }); o.push(' ');
}
fn matrix(o: &mut String, m: Affine) { o.push('['); for v in m.as_coeffs() { let s = format!("{v:.6}"); o.push_str(s.trim_end_matches('0').trim_end_matches('.')); o.push(' ') } o.push(']') }
fn path(o: &mut String, p: &BezPath) {
    let (mut at, mut start) = (hayro::kurbo::Point::ZERO, hayro::kurbo::Point::ZERO);
    let mut line = o.len();
    for e in p.elements() {
        match *e {
            PathEl::MoveTo(p) => { num(o, p.x); num(o, p.y); o.push_str("m "); at = p; start = p }
            PathEl::LineTo(p) => { num(o, p.x); num(o, p.y); o.push_str("l "); at = p }
            PathEl::QuadTo(a, p) => { let (b, d) = (at + (a - at) * (2.0 / 3.0), p + (a - p) * (2.0 / 3.0)); for v in [b, d, p] { num(o, v.x); num(o, v.y) } o.push_str("c "); at = p }
            PathEl::CurveTo(a, b, p) => { for v in [a, b, p] { num(o, v.x); num(o, v.y) } o.push_str("c "); at = p }
            PathEl::ClosePath => { o.push_str("h "); at = start }
        }
        // Lines of more than 255 letters trouble some readers.
        if o.len() - line > 180 { o.push('\n'); line = o.len() }
    }
}
fn a85(o: &mut String, d: &[u8]) {
    let mut n = 0; let mut put = |o: &mut String, s: &[u8]| for b in s { o.push(*b as char); n += 1; if n % 120 == 0 { o.push('\n') } };
    for c in d.chunks(4) {
        let mut w = [0u8; 4]; w[..c.len()].copy_from_slice(c); let mut v = u32::from_be_bytes(w);
        if v == 0 && c.len() == 4 { put(o, b"z"); continue }
        let mut s = [0u8; 5]; for i in (0..5).rev() { s[i] = (v % 85) as u8 + 33; v /= 85 }
        put(o, &s[..c.len() + 1]);
    }
    o.push_str("~>\n");
}
fn squeeze(d: &[u8]) -> Vec<u8> { use std::io::Write; let mut z = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::new(7)); let _ = z.write_all(d); z.finish().unwrap_or_default() }
/// Rows from the top; `m`: from dots to the page.
fn picture(o: &mut String, m: Affine, w: u32, h: u32, d: &[u8], colours: usize) {
    o.push_str("q "); matrix(o, m); o.push_str(" t ");
    let how = format!("/Width {w} /Height {h} /ImageMatrix [1 0 0 1 0 0] /BitsPerComponent");
    let read = "/DataSource currentfile /ASCII85Decode filter /FlateDecode filter";
    match colours {
        0 => { let _ = write!(o, "<</ImageType 1 {how} 1 /Decode [1 0] {read}>> imagemask\n"); }
        1 => { let _ = write!(o, "/DeviceGray setcolorspace <</ImageType 1 {how} 8 /Decode [0 1] {read}>> image\n"); }
        _ => { let _ = write!(o, "/DeviceRGB setcolorspace <</ImageType 1 {how} 8 /Decode [0 1 0 1 0 1] {read}>> image\n"); }
    }
    a85(o, &squeeze(d)); o.push_str("Q\n");
}

impl Ink {
    fn mark(&mut self, r: Rect) { let r = self.clips.iter().fold(r, |r, c| r.intersect(*c)); if r.width() >= 0.0 && r.height() >= 0.0 && r.x1 > r.x0 - 1e-9 { self.seen = Some(self.seen.map_or(r, |s| s.union(r))) } }
    fn colour(&mut self, c: &color::Color) { let [r, g, b, a] = c.to_rgba().components(); if a < 0.996 { self.flat = true } if r == g && g == b { num(&mut self.out, r as f64); self.out.push_str("g ") } else { for v in [r, g, b] { num(&mut self.out, v as f64) } self.out.push_str("k ") } }
    fn pen(&mut self, s: &StrokeProps) {
        num(&mut self.out, s.line_width as f64); self.out.push_str("setlinewidth ");
        let _ = write!(self.out, "{} setlinecap {} setlinejoin ", match s.line_cap { Cap::Butt => 0, Cap::Round => 1, Cap::Square => 2 }, match s.line_join { Join::Miter => 0, Join::Round => 1, Join::Bevel => 2 });
        num(&mut self.out, s.miter_limit.max(1.0) as f64); self.out.push_str("setmiterlimit [");
        if s.dash_array.iter().any(|d| *d > 0.0) { for d in &s.dash_array { num(&mut self.out, d.max(0.0) as f64) } }
        self.out.push_str("] "); num(&mut self.out, s.dash_offset as f64); self.out.push_str("setdash ");
    }
    /// Fills what the clip leaves free with a pattern; `area` is on the page.
    fn pattern<'a>(&mut self, p: &pattern::Pattern<'a>, area: Rect) {
        let area = self.clips.iter().fold(area, |r, c| r.intersect(*c));
        if area.width() <= 0.0 || area.height() <= 0.0 { return }
        match p {
            pattern::Pattern::Shading(s) => {
                let scale = (3000.0 / area.width().max(area.height()) as f32).min(2.0);
                let t = s.encode().render_texture(area, scale);
                if t.has_transparency { self.flat = true; return }
                let d: Vec<u8> = t.data.chunks_exact(4).flat_map(|c| [c[0], c[1], c[2]]).collect();
                picture(&mut self.out, t.transform, t.width, t.height, &d, 3);
            }
            pattern::Pattern::Tiling(t) => {
                let a = t.matrix.inverse().transform_rect_bbox(area); let (sx, sy) = (t.x_step.abs() as f64, t.y_step.abs() as f64);
                let (i0, i1) = (((a.x0 - t.bbox.x1) / sx).ceil(), ((a.x1 - t.bbox.x0) / sx).floor()); let (j0, j1) = (((a.y0 - t.bbox.y1) / sy).ceil(), ((a.y1 - t.bbox.y0) / sy).floor());
                if (i1 - i0 + 1.0) * (j1 - j0 + 1.0) > 4000.0 || t.opacity < 0.996 || self.deep > 3 { self.flat = true; return }
                self.deep += 1;
                for j in j0 as i64..=j1 as i64 { for i in i0 as i64..=i1 as i64 { let _ = t.interpret(self, t.matrix * Affine::translate((i as f64 * sx, j as f64 * sy))); } }
                self.deep -= 1;
            }
        }
    }
}
impl<'a> Device<'a> for Ink {
    fn draw_path(&mut self, p: &BezPath, d: DrawProps<'a>, mode: &DrawMode) {
        if d.soft_mask.is_some() || d.blend_mode != BlendMode::Normal { self.flat = true }
        if self.flat || matches!(mode, DrawMode::Invisible) || p.elements().is_empty() { return }
        let (fill, line) = match mode { DrawMode::Fill(r) => (Some(*r), None), DrawMode::Stroke(s) => (None, Some(s)), DrawMode::FillAndStroke(r, s) => (Some(*r), Some(s)), DrawMode::Invisible => (None, None) };
        let grow = line.map_or(0.0, |s| s.line_width as f64 / 2.0);
        let area = d.transform.transform_rect_bbox(p.bounding_box().inflate(grow, grow));
        self.mark(area);
        self.out.push_str("q ");
        let on_page = d.transform * p.clone();
        if let Some(rule) = fill { match &d.paint {
            Paint::Color(c) => { self.colour(c); self.out.push_str("n "); path(&mut self.out, &on_page); self.out.push_str(if rule == FillRule::EvenOdd { "F\n" } else { "f\n" }) }
            Paint::Pattern(t) => { self.out.push_str("q n "); path(&mut self.out, &on_page); self.out.push_str(if rule == FillRule::EvenOdd { "Y\n" } else { "W\n" }); self.pattern(t, area); self.out.push_str("Q\n") }
        } }
        if let Some(s) = line {
            self.out.push_str("n "); path(&mut self.out, &on_page);
            matrix(&mut self.out, d.transform); self.out.push_str(" t ");
            self.pen(s);
            match &d.paint {
                Paint::Color(c) => { self.colour(c); self.out.push_str("s\n") }
                Paint::Pattern(t) => { self.out.push_str("strokepath W "); matrix(&mut self.out, d.transform.inverse()); self.out.push_str(" t\n"); self.pattern(t, area) }
            }
        }
        self.out.push_str("Q\n");
    }
    fn push_clip_path(&mut self, c: &ClipPath) { self.clips.push(c.path.bounding_box()); self.out.push_str("q n "); if c.path.elements().is_empty() { self.out.push_str("0 0 m ") } path(&mut self.out, &c.path); self.out.push_str(if c.fill == FillRule::EvenOdd { "Y\n" } else { "W\n" }) }
    fn pop_clip(&mut self) { self.clips.pop(); self.out.push_str("Q\n") }
    fn push_transparency_group(&mut self, opacity: f32, mask: Option<SoftMask<'a>>, mode: BlendMode, _: bool, _: bool) { if opacity < 0.996 || mask.is_some() || mode != BlendMode::Normal { self.flat = true } }
    fn pop_transparency_group(&mut self) {}
    fn draw_glyph_run(&mut self, run: &GlyphRun<'_, 'a>, d: DrawProps<'a>, mode: &DrawMode) {
        if matches!(mode, DrawMode::Invisible) { return }
        let plain = matches!(mode, DrawMode::Fill(_)) && d.soft_mask.is_none() && d.blend_mode == BlendMode::Normal;
        for g in run.glyphs() {
            if self.flat { return }
            match &**g {
                Glyph::Outline(o) => {
                    let at = d.transform * g.transform();
                    if let (true, Paint::Color(c)) = (plain, &d.paint) {
                        let shape = o.outline(); if shape.elements().is_empty() { continue }
                        self.mark(at.transform_rect_bbox(shape.bounding_box()));
                        let n = self.known.len(); let key = o.identifier().glyph_key();
                        let n = *self.known.entry(key).or_insert_with(|| { let _ = write!(self.letters, "/a{n}{{"); path(&mut self.letters, &shape); self.letters.push_str("}bind def\n"); n });
                        self.colour(c); let _ = write!(self.out, "/a{n} "); matrix(&mut self.out, at); self.out.push_str(" G\n");
                    } else {
                        // Outlines with a pen or a pattern: the letter is a path like any other, in the units of the text.
                        let p = DrawProps { transform: d.transform, paint: d.paint.clone(), soft_mask: d.soft_mask.clone(), blend_mode: d.blend_mode };
                        self.draw_path(&(g.transform() * o.outline()), p, mode);
                    }
                }
                Glyph::Type3(t) => t.interpret(self, d.transform, g.transform(), &d.paint),
            }
        }
    }
    fn draw_image(&mut self, i: Image<'a, '_>, d: ImageDrawProps<'a>) {
        if d.soft_mask.is_some() || d.blend_mode != BlendMode::Normal { self.flat = true }
        if self.flat { return }
        let place = |s: (f32, f32)| d.transform * Affine::scale_non_uniform(s.0 as f64, s.1 as f64);
        match i {
            Image::Raster(r) => {
                let mut flat = false; let mut o = String::new(); let mut area = None;
                r.with_rgba(|i, alpha| {
                    if alpha.is_some_and(|a| a.data.iter().any(|v| *v < 250)) { flat = true; return }
                    let m = place(i.scale_factors()); area = Some(m.transform_rect_bbox(Rect::new(0.0, 0.0, i.width() as f64, i.height() as f64)));
                    match i { ImageData::Rgb(c) => picture(&mut o, m, c.width, c.height, &c.data, 3), ImageData::Luma(c) => picture(&mut o, m, c.width, c.height, &c.data, 1) }
                }, None);
                self.flat |= flat; self.out.push_str(&o); if let Some(a) = area { self.mark(a) }
            }
            Image::Stencil(s) => {
                let mut o = String::new(); let mut area = None; let mut colour = None; let mut flat = false;
                s.with_stencil(|i, paint| {
                    let Paint::Color(c) = paint else { flat = true; return };
                    let m = place(i.scale_factors); area = Some(m.transform_rect_bbox(Rect::new(0.0, 0.0, i.width as f64, i.height as f64))); colour = Some(c.clone());
                    let row = (i.width as usize).div_ceil(8); let mut b = vec![0u8; row * i.height as usize];
                    for (y, l) in i.data.chunks_exact(i.width.max(1) as usize).enumerate() { for (x, v) in l.iter().enumerate() { if *v > 127 { b[y * row + x / 8] |= 128 >> (x % 8) } } }
                    picture(&mut o, m, i.width, i.height, &b, 0);
                }, None);
                self.flat |= flat; self.out.push_str("q "); if let Some(c) = colour { self.colour(&c) } self.out.push_str(&o); self.out.push_str("Q\n"); if let Some(a) = area { self.mark(a) }
            }
        }
    }
}

struct Sheet { w: f64, h: f64, body: String, seen: Rect }
fn draw(pdf: &Pdf, page: usize, ink: &mut Ink) -> Option<Sheet> {
    let (w, h) = *pdf.sizes().get(page)?;
    ink.out.clear(); ink.flat = false; ink.clips = vec![Rect::new(0.0, 0.0, w as f64, h as f64)]; ink.seen = None;
    pdf.play(page, ink);
    let all = Rect::new(0.0, 0.0, w as f64, h as f64);
    let mut seen = ink.seen.unwrap_or(all);
    let mut body = std::mem::take(&mut ink.out);
    if ink.flat {
        let (pw, ph, d) = pdf.dots(page, FINE)?;
        // Where the page is not white.
        let (mut x0, mut y0, mut x1, mut y1) = (pw, ph, 0, 0);
        for (i, c) in d.chunks_exact(4).enumerate() { if c[0] < 250 || c[1] < 250 || c[2] < 250 { let (x, y) = (i as u32 % pw, i as u32 / pw); x0 = x0.min(x); x1 = x1.max(x + 1); y0 = y0.min(y); y1 = y1.max(y + 1) } }
        let (kx, ky) = (w as f64 / pw as f64, h as f64 / ph as f64);
        seen = if x1 > x0 { Rect::new(x0 as f64 * kx, y0 as f64 * ky, x1 as f64 * kx, y1 as f64 * ky) } else { all };
        let rgb: Vec<u8> = d.chunks_exact(4).flat_map(|c| [c[0], c[1], c[2]]).collect();
        body = String::new(); picture(&mut body, Affine::scale_non_uniform(kx, ky), pw, ph, &rgb, 3);
    }
    Some(Sheet { w: w as f64, h: h as f64, body, seen })
}
fn title(s: &str) -> String { s.chars().filter(|c| c.is_ascii() && !c.is_control() && !matches!(c, '(' | ')' | '\\')).take(120).collect() }

/// Pages (counted from 0) as a PostScript document. → the text and how many pages became pictures.
pub fn write(pdf: &Pdf, pages: &[usize], name: &str) -> Result<(String, usize), String> {
    if pages.is_empty() { return Err("no pages are chosen".into()) }
    let mut ink = Ink::default(); let mut flat = 0; let mut sheets = vec![];
    for p in pages { sheets.push(draw(pdf, *p, &mut ink).ok_or("no such page")?); flat += ink.flat as usize; }
    let (w, h) = sheets.iter().fold((0.0f64, 0.0f64), |a, s| (a.0.max(s.w), a.1.max(s.h)));
    let mut o = format!("%!PS-Adobe-3.0\n%%Title: ({})\n%%Creator: MyOmniDocs\n%%LanguageLevel: 3\n%%Pages: {}\n%%BoundingBox: 0 0 {} {}\n%%HiResBoundingBox: 0 0 {w:.3} {h:.3}\n%%DocumentData: Clean7Bit\n%%EndComments\n%%BeginProlog\n{START}%%EndProlog\n%%BeginSetup\nml begin\n{}%%EndSetup\n", title(name), sheets.len(), w.ceil(), h.ceil(), ink.letters);
    for (i, s) in sheets.iter().enumerate() {
        let _ = write!(o, "%%Page: {0} {0}\n%%PageBoundingBox: 0 0 {1} {2}\n%%BeginPageSetup\n<</PageSize [{3:.3} {4:.3}]>> setpagedevice\n%%EndPageSetup\nsave 0 {4:.3} translate 1 -1 scale\n{5}restore showpage\n", i + 1, s.w.ceil(), s.h.ceil(), s.w, s.h, s.body);
    }
    o.push_str("%%Trailer\nend\n%%EOF\n");
    Ok((o, flat))
}
/// One page as a picture for other documents. `tight`: without the white around it.
pub fn eps(pdf: &Pdf, page: usize, tight: bool, name: &str) -> Result<(String, bool), String> {
    let mut ink = Ink::default(); let s = draw(pdf, page, &mut ink).ok_or("no such page")?;
    let b = if tight { s.seen.inflate(0.5, 0.5).intersect(Rect::new(0.0, 0.0, s.w, s.h)) } else { Rect::new(0.0, 0.0, s.w, s.h) };
    // The box is counted from the bottom.
    let (y0, y1) = (s.h - b.y1, s.h - b.y0);
    Ok((format!("%!PS-Adobe-3.0 EPSF-3.0\n%%Title: ({})\n%%Creator: MyOmniDocs\n%%LanguageLevel: 3\n%%BoundingBox: {} {} {} {}\n%%HiResBoundingBox: {:.3} {y0:.3} {:.3} {y1:.3}\n%%DocumentData: Clean7Bit\n%%EndComments\n%%BeginProlog\n{START}%%EndProlog\nsave ml begin\n{}0 {:.3} translate 1 -1 scale\n{}end restore showpage\n%%Trailer\n%%EOF\n", title(name), b.x0.floor(), y0.floor(), b.x1.ceil(), y1.ceil(), b.x0, b.x1, ink.letters, s.h, s.body), ink.flat))
}
/// "1-3, 5" → pages counted from 0; empty: all.
pub fn chosen(s: &str, all: usize) -> Vec<usize> {
    if s.trim().is_empty() { return (0..all).collect() }
    let mut o = vec![];
    for p in s.split([',', ' ']).filter(|p| !p.is_empty()) { let (a, b) = p.split_once('-').unwrap_or((p, p)); let a = a.trim().parse::<usize>().unwrap_or(1).max(1); let b = b.trim().parse::<usize>().unwrap_or(all).min(all); for i in a..=b { if !o.contains(&(i - 1)) { o.push(i - 1) } } }
    o
}
