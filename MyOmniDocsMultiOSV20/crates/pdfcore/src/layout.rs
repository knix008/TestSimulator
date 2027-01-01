//! What stands on a page, as a person reads it: letters with their look, lines, boxes and pictures, put
//! together into paragraphs, headings, lists, tables and figures. The result is HTML with the formatting
//! written out, from which the document formats are made. The form designer finds blanks to fill in with
//! the same scan.

use crate::obj::Model;
use crate::pixels::Pixels;
use hayro::hayro_interpret::font::{Glyph as FontGlyph, GlyphRun};
use hayro::hayro_interpret::hayro_cmap::{BfString, WritingMode};
use hayro::hayro_interpret::util::TransformExt;
use hayro::hayro_interpret::{
    interpret_page, BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, Image, ImageData, ImageDrawProps, InterpreterCache, Paint, RenderContent, SoftMask,
};
use hayro::hayro_syntax::page::Page;
use hayro::hayro_syntax::Pdf;
use hayro::kurbo::{BezPath, PathEl, Point, Rect, Shape};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

/// How a letter looks.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Style {
    pub font: String,
    pub bold: bool,
    pub italic: bool,
    pub color: [u8; 3],
}

#[derive(Clone, Debug)]
pub struct Letter {
    pub text: String,
    pub x: f64,
    /// Baseline.
    pub y: f64,
    pub w: f64,
    pub size: f64,
    pub style: usize,
    pub hidden: bool,
    pub underline: bool,
    pub strike: bool,
    pub link: Option<usize>,
}

impl Letter {
    fn top(&self) -> f64 {
        self.y - self.size * 0.8
    }
    fn bottom(&self) -> f64 {
        self.y + self.size * 0.22
    }
    fn mid(&self) -> (f64, f64) {
        (self.x + self.w / 2.0, self.y - self.size * 0.3)
    }
}

/// A straight line along an axis: x0, y0, x1, y1 (thin), and whether it lies.
#[derive(Clone, Copy, Debug)]
pub struct Rule {
    pub r: [f64; 4],
    pub flat: bool,
}

#[derive(Default)]
pub struct Scene {
    pub w: f64,
    pub h: f64,
    pub letters: Vec<Letter>,
    pub styles: Vec<Style>,
    pub rules: Vec<Rule>,
    /// Filled rectangles with their colour.
    pub fills: Vec<([f64; 4], [u8; 3])>,
    /// Rectangles drawn as an outline.
    pub boxes: Vec<[f64; 4]>,
    /// Boxes of drawing that is no straight line or rectangle.
    pub shapes: Vec<[f64; 4]>,
    pub pictures: Vec<([f64; 4], Option<Pixels>)>,
    keep_pixels: bool,
    seen: crate::text::Seen,
}

fn of_rect(r: Rect) -> [f64; 4] {
    [r.x0, r.y0, r.x1, r.y1]
}

fn touch(a: [f64; 4], b: [f64; 4], pad: f64) -> bool {
    a[0] <= b[2] + pad && b[0] <= a[2] + pad && a[1] <= b[3] + pad && b[1] <= a[3] + pad
}

fn join(a: [f64; 4], b: [f64; 4]) -> [f64; 4] {
    [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])]
}

fn inside(p: (f64, f64), r: [f64; 4]) -> bool {
    p.0 >= r[0] && p.0 <= r[2] && p.1 >= r[1] && p.1 <= r[3]
}

const THIN: f64 = 3.0;

impl Scene {
    fn style(&mut self, s: Style) -> usize {
        if let Some(i) = self.styles.iter().rposition(|x| *x == s) {
            return i;
        }
        self.styles.push(s);
        self.styles.len() - 1
    }

    fn line(&mut self, a: Point, b: Point, width: f64) -> bool {
        let (dx, dy) = ((a.x - b.x).abs(), (a.y - b.y).abs());
        let half = (width / 2.0).clamp(0.1, THIN / 2.0);
        if dy < 0.6 && dx > 2.0 {
            self.rules.push(Rule { r: [a.x.min(b.x), a.y.min(b.y) - half, a.x.max(b.x), a.y.max(b.y) + half], flat: true });
        } else if dx < 0.6 && dy > 2.0 {
            self.rules.push(Rule { r: [a.x.min(b.x) - half, a.y.min(b.y), a.x.max(b.x) + half, a.y.max(b.y)], flat: false });
        } else {
            return dx < 0.6 && dy < 0.6;
        }
        true
    }

    fn path(&mut self, path: &BezPath, color: Option<[u8; 3]>, fill: bool, stroke: Option<f64>) {
        // Each part by itself: a straight line, a rectangle, or something else.
        for part in path.subpaths_vec() {
            let bb = part.bounding_box();
            if !bb.is_finite() || bb.x1 < -1.0 || bb.y1 < -1.0 || bb.x0 > self.w + 1.0 || bb.y0 > self.h + 1.0 {
                continue;
            }
            let r = of_rect(bb);
            let mut pts: Vec<Point> = Vec::new();
            let mut curved = false;
            let mut closed = false;
            for e in part.elements() {
                match e {
                    PathEl::MoveTo(p) | PathEl::LineTo(p) => pts.push(*p),
                    PathEl::ClosePath => closed = true,
                    _ => curved = true,
                }
            }
            if pts.len() > 2 && (pts[0] - pts[pts.len() - 1]).hypot() < 0.1 {
                closed = true;
                pts.pop();
            }
            let axis = !curved && (0..pts.len().saturating_sub(1)).all(|i| (pts[i].x - pts[i + 1].x).abs() < 0.3 || (pts[i].y - pts[i + 1].y).abs() < 0.3);
            let rect = axis && pts.len() == 4 && (closed || fill);
            let white = color.is_some_and(|c| c.iter().all(|v| *v > 250));
            if fill && rect {
                let (w, h) = (r[2] - r[0], r[3] - r[1]);
                if w <= THIN && h > THIN * 1.5 {
                    self.rules.push(Rule { r, flat: false });
                } else if h <= THIN && w > THIN * 1.5 {
                    self.rules.push(Rule { r, flat: true });
                } else if w > THIN && h > THIN {
                    self.fills.push((r, color.unwrap_or([128; 3])));
                }
            } else if fill && !white {
                self.shapes.push(r);
            }
            if let Some(width) = stroke {
                if rect && (r[2] - r[0] > THIN && r[3] - r[1] > THIN) {
                    self.boxes.push(r);
                    for i in 0..4 {
                        self.line(pts[i], pts[(i + 1) % 4], width);
                    }
                } else if axis {
                    for i in 0..pts.len().saturating_sub(1) {
                        self.line(pts[i], pts[i + 1], width);
                    }
                    if closed && pts.len() > 2 {
                        self.line(pts[pts.len() - 1], pts[0], width);
                    }
                } else if !fill {
                    self.shapes.push(r);
                }
            }
        }
    }
}

trait Parts {
    fn subpaths_vec(&self) -> Vec<BezPath>;
}

impl Parts for BezPath {
    fn subpaths_vec(&self) -> Vec<BezPath> {
        let mut out: Vec<BezPath> = Vec::new();
        for e in self.elements() {
            if matches!(e, PathEl::MoveTo(_)) || out.is_empty() {
                out.push(BezPath::new());
            }
            if let Some(p) = out.last_mut() {
                if p.elements().is_empty() && !matches!(e, PathEl::MoveTo(_)) {
                    continue;
                }
                p.push(*e);
            }
        }
        out.retain(|p| p.elements().len() > 1);
        out
    }
}

fn rgb(p: &Paint<'_>) -> Option<([u8; 3], u8)> {
    match p {
        Paint::Color(c) => {
            let v = c.to_rgba().to_rgba8();
            Some(([v[0], v[1], v[2]], v[3]))
        }
        Paint::Pattern(_) => None,
    }
}

impl<'a> Device<'a> for Scene {
    fn draw_path(&mut self, path: &BezPath, props: DrawProps<'a>, mode: &DrawMode) {
        let color = rgb(&props.paint);
        if color.is_some_and(|c| c.1 < 8) {
            return;
        }
        let path = props.transform * path.clone();
        let k = props.transform.determinant().abs().sqrt();
        let color = color.map(|c| c.0);
        match mode {
            DrawMode::Fill(_) => self.path(&path, color, true, None),
            DrawMode::Stroke(s) => self.path(&path, color, false, Some(s.line_width as f64 * k)),
            DrawMode::FillAndStroke(_, s) => self.path(&path, color, true, Some(s.line_width as f64 * k)),
            DrawMode::Invisible => {}
        }
    }
    fn push_clip_path(&mut self, _: &ClipPath) {}
    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode, _: bool, _: bool) {}
    fn pop_clip(&mut self) {}
    fn pop_transparency_group(&mut self) {}
    fn draw_image(&mut self, image: Image<'a, '_>, props: ImageDrawProps<'a>) {
        let place = |w: f64, h: f64| of_rect(props.transform.transform_rect_bbox(Rect::new(0.0, 0.0, w, h)));
        let c = props.transform.as_coeffs();
        // Turned or mirrored pictures are cut out of the drawn page.
        let upright = c[0] > 0.0 && c[3] > 0.0 && c[1].abs() < 1e-6 && c[2].abs() < 1e-6;
        match image {
            Image::Stencil(s) => self.pictures.push((place(s.width() as f64, s.height() as f64), None)),
            // Nothing but its place is asked for: the picture is not decoded.
            Image::Raster(r) if !(self.keep_pixels && upright) => self.pictures.push((place(r.width() as f64, r.height() as f64), None)),
            Image::Raster(r) => {
                let mut got = None;
                r.with_rgba(
                    |d, a| {
                        let (w, h) = (d.width() as usize, d.height() as usize);
                        let px = a.is_none().then(|| match d {
                            ImageData::Rgb(d) => Pixels { w, h, data: d.data, gray: false, alpha: None, stencil: false },
                            ImageData::Luma(d) => Pixels { w, h, data: d.data, gray: true, alpha: None, stencil: false },
                        });
                        got = Some((w as f64, h as f64, px));
                    },
                    None,
                );
                if let Some((w, h, px)) = got {
                    self.pictures.push((place(w, h), px));
                }
            }
        }
    }
    fn draw_glyph_run(&mut self, run: &GlyphRun<'_, 'a>, props: DrawProps<'a>, mode: &DrawMode) {
        let color = rgb(&props.paint).map_or([0; 3], |c| c.0);
        let hidden = matches!(mode, DrawMode::Invisible);
        let outlined = matches!(mode, DrawMode::Stroke(_));
        let vertical = run.writing_mode() == WritingMode::Vertical;
        let mut last: Option<(u128, usize)> = None;
        for g in run.glyphs() {
            let text = match g.as_unicode() {
                Some(BfString::Char(c)) => c.to_string(),
                Some(BfString::String(s)) => s,
                None => continue,
            };
            if text.chars().all(|c| c == '\0') {
                continue;
            }
            let m = props.transform * g.transform();
            let o = m * Point::new(0.0, 0.0);
            let up = m * Point::new(0.0, 1000.0) - o;
            let base = m * Point::new(1000.0, 0.0) - o;
            let size = up.hypot();
            if size < 0.5 || base.hypot() < 1e-6 {
                continue;
            }
            // Letters that do not stand upright are left to the picture of the page.
            if base.x <= 0.0 || base.y.abs() > base.x * 0.1 {
                self.shapes.push([o.x.min(o.x + base.x * 0.5), o.y.min(o.y + base.y * 0.5), o.x.max(o.x + 1.0), o.y.max(o.y + 1.0)]);
                continue;
            }
            let (adv, data) = match &**g {
                FontGlyph::Outline(o) => (o.advance_width(), o.font_data()),
                FontGlyph::Type3(t) => (t.advance_width(), None),
            };
            let key = data.as_ref().map_or(0, |d| d.cache_key);
            let style = match last.filter(|l| l.0 == key) {
                Some(l) => l.1,
                None => {
                    let s = match data {
                        Some(d) => {
                            let full = d.postscript_name.unwrap_or_default();
                            let low = full.to_lowercase();
                            Style {
                                font: family(&full),
                                bold: d.weight.is_some_and(|w| w >= 600) || low.contains("bold") || low.contains("black") || low.contains("heavy"),
                                italic: d.is_italic || low.contains("italic") || low.contains("oblique"),
                                color,
                            }
                        }
                        None => Style { color, ..Style::default() },
                    };
                    let i = self.style(s);
                    last = Some((key, i));
                    i
                }
            };
            let w = if vertical { size } else { adv.filter(|w| *w > 0.0).unwrap_or(500.0) as f64 / 1000.0 * base.hypot() };
            if !text.trim().is_empty() {
                if let Some(i) = self.seen.twin(&text, size, o.x, o.y, self.letters.len()) {
                    // The one on top is the one that is seen (an outline over it has no colour of its own).
                    if !outlined && !hidden {
                        self.letters[i].style = style;
                        self.letters[i].hidden = false;
                    }
                    continue;
                }
            }
            self.letters.push(Letter { text, x: o.x, y: o.y, w, size, style, hidden, underline: false, strike: false, link: None });
        }
    }
}

/// A font family's usual name from the name inside a file ("ABCDEF+TimesNewRomanPS-BoldMT" → "Times New Roman").
pub fn family(ps: &str) -> String {
    let s = ps.split_once('+').filter(|(t, _)| t.len() == 6).map_or(ps, |x| x.1);
    let s = s.split(['-', ',']).next().unwrap_or(s);
    let low = s.to_lowercase().replace(' ', "");
    for (k, v) in [
        ("timesnewroman", "Times New Roman"),
        ("times", "Times New Roman"),
        ("arialnarrow", "Arial Narrow"),
        ("arial", "Arial"),
        ("helvetica", "Arial"),
        ("couriernew", "Courier New"),
        ("courier", "Courier New"),
        ("malgungothic", "Malgun Gothic"),
        ("hamchorom", "함초롬바탕"),
        ("hcrbatang", "함초롬바탕"),
        ("hcrdotum", "함초롬돋움"),
        ("nanumgothic", "나눔고딕"),
        ("nanummyeongjo", "나눔명조"),
        ("batang", "Batang"),
        ("gulim", "Gulim"),
        ("dotum", "Dotum"),
        ("calibri", "Calibri"),
        ("cambria", "Cambria"),
        ("georgia", "Georgia"),
        ("verdana", "Verdana"),
        ("tahoma", "Tahoma"),
    ] {
        if low.starts_with(k) {
            return v.to_string();
        }
    }
    let s = s.trim_end_matches("MT").trim_end_matches("PS");
    // Words run together are taken apart again.
    let mut out = String::new();
    let c: Vec<char> = s.chars().collect();
    for (i, ch) in c.iter().enumerate() {
        if i > 0 && ch.is_ascii_uppercase() && c[i - 1].is_ascii_lowercase() {
            out.push(' ');
        }
        out.push(*ch);
    }
    out
}

/// Everything on a page, in view space (points, from the top left).
pub fn scan(page: &Page<'_>, keep_pixels: bool) -> Scene {
    scan_with(page, keep_pixels, &InterpreterCache::new())
}

/// The same for one of many pages: their fonts are read once, into `cache` (of this document only).
pub fn scan_with<'a>(page: &'a Page<'a>, keep_pixels: bool, cache: &InterpreterCache<'a>) -> Scene {
    let (w, h) = page.render_dimensions();
    let bbox = Rect::new(-1e5, -1e5, w as f64 + 1e5, h as f64 + 1e5);
    let mut ctx = Context::new(page.initial_transform(true).to_kurbo(), bbox, cache, page.xref(), crate::substitute::settings(RenderContent::PAGE));
    let mut s = Scene { w: w as f64, h: h as f64, keep_pixels, ..Scene::default() };
    interpret_page(page, &mut ctx, &mut s);
    s.letters.retain(|l| l.x < s.w + 1.0 && l.y > -1.0 && l.y - l.size < s.h + 1.0 && l.x + l.w > -1.0);
    s
}

/// Names the fonts of letters the drawing tells nothing about (the standard fonts every reader has),
/// after the page's own instructions.
pub fn name_fonts(s: &mut Scene, m: &Model, page: u32) {
    name_fonts_with(s, m, page, &mut Default::default());
}

pub fn name_fonts_with(s: &mut Scene, m: &Model, page: u32, codecs: &mut crate::cstream::Codecs) {
    if !s.letters.iter().any(|l| s.styles[l.style].font.is_empty()) {
        return;
    }
    let Ok(c) = crate::cstream::page_content(m, page) else { return };
    let (shows, _) = crate::cstream::walk_with(m, page, &crate::cstream::parse(&c), codecs);
    let view = crate::geom::View::of(m, page);
    let starts: Vec<(f64, f64, String)> = shows
        .iter()
        .filter_map(|w| {
            let base = crate::cstream::font_res(m, page, &w.font)?.name("BaseFont")?;
            let (x, y) = view.to_view(w.matrix[4], w.matrix[5]);
            Some((x, y, String::from_utf8_lossy(base).into_owned()))
        })
        .collect();
    for i in 0..s.letters.len() {
        let l = &s.letters[i];
        if !s.styles[l.style].font.is_empty() {
            continue;
        }
        let (x, y) = (l.x, l.y);
        let Some(hit) = starts.iter().filter(|w| (w.1 - y).abs() < 0.6 && w.0 <= x + 0.6).max_by(|a, b| a.0.total_cmp(&b.0)) else { continue };
        let low = hit.2.to_lowercase();
        let st = Style { font: family(&hit.2), bold: low.contains("bold"), italic: low.contains("italic") || low.contains("oblique"), color: s.styles[l.style].color };
        s.letters[i].style = s.style(st);
    }
}

// ───────────────────────── lines of text

/// Letters side by side on one baseline.
#[derive(Clone, Debug)]
pub struct Line {
    pub l: Vec<usize>,
    pub r: [f64; 4],
    /// Baseline and size of most of its letters.
    pub y: f64,
    pub size: f64,
}

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x1100..=0x11ff | 0x2e80..=0x9fff | 0xac00..=0xd7a3 | 0xf900..=0xfaff | 0xff00..=0xffef | 0x20000..=0x3ffff)
}

fn is_hangul(c: char) -> bool {
    matches!(c as u32, 0x1100..=0x11ff | 0x3130..=0x318f | 0xac00..=0xd7a3)
}

/// Puts letters together into lines, split where a wide gap is (wider than `gap` times the size).
pub fn lines(s: &Scene, ids: &[usize], gap: f64) -> Vec<Line> {
    let mut ids: Vec<usize> = ids.to_vec();
    ids.sort_by(|a, b| s.letters[*a].y.total_cmp(&s.letters[*b].y));
    let mut rows: Vec<(f64, f64, Vec<usize>)> = Vec::new();
    for i in ids {
        let l = &s.letters[i];
        let (t, b) = (l.top(), l.bottom());
        // The row it overlaps most; raised and lowered letters belong to their line.
        let hit = rows.iter_mut().rev().take(6).find(|r| {
            let over = r.1.min(b) - r.0.max(t);
            over > 0.55 * (b - t).min(r.1 - r.0)
        });
        match hit {
            Some(r) => {
                if b - t > (r.1 - r.0) * 0.9 {
                    r.0 = r.0.min(t);
                    r.1 = r.1.max(b);
                }
                r.2.push(i);
            }
            None => rows.push((t, b, vec![i])),
        }
    }
    let mut out = Vec::new();
    for (_, _, mut r) in rows {
        r.sort_by(|a, b| s.letters[*a].x.total_cmp(&s.letters[*b].x));
        let mut part: Vec<usize> = Vec::new();
        for i in r {
            if let Some(&p) = part.last() {
                let (a, b) = (&s.letters[p], &s.letters[i]);
                if b.x - (a.x + a.w) > gap * a.size.max(b.size) {
                    out.extend(line_of(s, std::mem::take(&mut part)));
                }
            }
            // Spaces open no line.
            if part.is_empty() && s.letters[i].text.trim().is_empty() {
                continue;
            }
            part.push(i);
        }
        out.extend(line_of(s, part));
    }
    out.sort_by(|a, b| a.y.total_cmp(&b.y).then(a.r[0].total_cmp(&b.r[0])));
    out
}

fn line_of(s: &Scene, mut l: Vec<usize>) -> Option<Line> {
    if let Some(order) = crate::shape::read_order(l.len(), |k| s.letters[l[k]].text.chars().next()) {
        l = order.into_iter().map(|k| l[k]).collect();
    }
    while l.last().is_some_and(|i| s.letters[*i].text.trim().is_empty()) && l.len() > 1 && s.letters[l[l.len() - 2]].text.trim().is_empty() {
        l.pop();
    }
    if l.iter().all(|i| s.letters[*i].text.trim().is_empty()) {
        return None;
    }
    let mut sizes: Vec<(f64, f64)> = l.iter().map(|i| (s.letters[*i].size, s.letters[*i].y)).collect();
    sizes.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (size, _) = sizes[sizes.len() * 3 / 4];
    let mut ys: Vec<f64> = l.iter().filter(|i| s.letters[**i].size > size * 0.85).map(|i| s.letters[*i].y).collect();
    ys.sort_by(|a, b| a.total_cmp(b));
    let y = ys.get(ys.len() / 2).copied().unwrap_or(sizes[0].1);
    let seen: Vec<&Letter> = l.iter().map(|i| &s.letters[*i]).filter(|g| !g.text.trim().is_empty()).collect();
    let r = seen.iter().fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |r, g| join(r, [g.x, g.top(), g.x + g.w, g.bottom()]));
    Some(Line { l, r, y, size })
}

/// The text of a line, with spaces where the gaps are.
pub fn line_text(s: &Scene, l: &Line) -> String {
    let mut out = String::new();
    for (k, &i) in l.l.iter().enumerate() {
        if k > 0 && space_between(s, l.l[k - 1], i) {
            out.push(' ');
        }
        out += &s.letters[i].text;
    }
    out
}

pub fn space_between(s: &Scene, a: usize, b: usize) -> bool {
    let (a, b) = (&s.letters[a], &s.letters[b]);
    if a.text.ends_with(char::is_whitespace) || b.text.starts_with(char::is_whitespace) {
        return false;
    }
    let gap = if b.x < a.x && (a.text.chars().chain(b.text.chars())).any(crate::shape::rtl) { a.x - (b.x + b.w) } else { b.x - (a.x + a.w) };
    gap > 0.18 * a.size.min(b.size).max(1.0)
}

// ───────────────────────── tables from lines

pub struct Grid {
    pub xs: Vec<f64>,
    pub ys: Vec<f64>,
    /// Cells: row, column, rows, columns.
    pub cells: Vec<[usize; 4]>,
}

fn snap(mut v: Vec<f64>) -> Vec<f64> {
    v.sort_by(|a, b| a.total_cmp(b));
    let mut out: Vec<Vec<f64>> = Vec::new();
    for x in v {
        match out.last_mut().filter(|g| x - g[g.len() - 1] < 3.5) {
            Some(g) => g.push(x),
            None => out.push(vec![x]),
        }
    }
    out.into_iter().map(|g| g.iter().sum::<f64>() / g.len() as f64).collect()
}

/// Whether lines of one direction cover the piece from `a` to `b` at `at`.
fn covered(rules: &[Rule], flat: bool, at: f64, a: f64, b: f64) -> bool {
    let mut spans: Vec<(f64, f64)> = rules
        .iter()
        .filter(|r| r.flat == flat)
        .filter_map(|r| {
            let (lo, hi, from, to) = if flat { (r.r[1], r.r[3], r.r[0], r.r[2]) } else { (r.r[0], r.r[2], r.r[1], r.r[3]) };
            (at > lo - 3.5 && at < hi + 3.5).then_some((from, to))
        })
        .collect();
    spans.sort_by(|x, y| x.0.total_cmp(&y.0));
    let (a, b) = (a + 2.5, b - 2.5);
    let mut at = a;
    for (f, t) in spans {
        if f > at + 2.0 {
            break;
        }
        at = at.max(t);
    }
    at >= b
}

/// Tables drawn with lines.
pub fn grids(s: &Scene) -> Vec<Grid> {
    let n = s.rules.len();
    if !(4..20000).contains(&n) {
        return Vec::new();
    }
    // Lines that touch belong together.
    let mut group: Vec<usize> = (0..n).collect();
    fn root(g: &mut [usize], mut i: usize) -> usize {
        while g[i] != i {
            g[i] = g[g[i]];
            i = g[i];
        }
        i
    }
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|a, b| s.rules[*a].r[1].total_cmp(&s.rules[*b].r[1]));
    for (k, &i) in order.iter().enumerate() {
        for &j in &order[k + 1..] {
            if s.rules[j].r[1] > s.rules[i].r[3] + 3.0 {
                break;
            }
            if touch(s.rules[i].r, s.rules[j].r, 3.0) {
                let (a, b) = (root(&mut group, i), root(&mut group, j));
                group[a] = b;
            }
        }
    }
    let mut sets: BTreeMap<usize, Vec<Rule>> = BTreeMap::new();
    for i in 0..n {
        let r = root(&mut group, i);
        sets.entry(r).or_default().push(s.rules[i]);
    }
    let mut out = Vec::new();
    for set in sets.into_values() {
        let ys = snap(set.iter().filter(|r| r.flat).map(|r| (r.r[1] + r.r[3]) / 2.0).collect());
        let mut xs = snap(set.iter().filter(|r| !r.flat).map(|r| (r.r[0] + r.r[2]) / 2.0).collect());
        // Tables open at the sides: the ends of the lines across are their edges.
        if let Some(b) = set.iter().filter(|r| r.flat).map(|r| r.r).reduce(join) {
            for e in [b[0], b[2]] {
                if !xs.iter().any(|x| (x - e).abs() < 8.0) {
                    xs.push(e);
                }
            }
            xs.sort_by(|a, b| a.total_cmp(b));
        }
        let (c, r) = (xs.len().saturating_sub(1), ys.len().saturating_sub(1));
        if c < 1 || r < 1 || c * r < 2 || c > 60 || c * r > 20000 || set.iter().filter(|r| !r.flat).count() == 0 {
            continue;
        }
        // Cells without a line between them are one.
        let mut owner = vec![usize::MAX; r * c];
        let mut cells = Vec::new();
        for i in 0..r {
            for j in 0..c {
                if owner[i * c + j] != usize::MAX {
                    continue;
                }
                let mut w = 1;
                while j + w < c && owner[i * c + j + w] == usize::MAX && !covered(&set, false, xs[j + w], ys[i], ys[i + 1]) {
                    w += 1;
                }
                let mut h = 1;
                while i + h < r && (0..w).all(|k| owner[(i + h) * c + j + k] == usize::MAX && !covered(&set, true, ys[i + h], xs[j + k], xs[j + k + 1]))
                    && (1..w).all(|k| !covered(&set, false, xs[j + k], ys[i + h], ys[i + h + 1]))
                {
                    h += 1;
                }
                for a in 0..h {
                    for b in 0..w {
                        owner[(i + a) * c + j + b] = cells.len();
                    }
                }
                cells.push([i, j, h, w]);
            }
        }
        if cells.len() > 1 {
            out.push(Grid { xs, ys, cells });
        }
    }
    out
}

// ───────────────────────── blocks

#[derive(Clone, Debug)]
pub struct Para {
    pub lines: Vec<Line>,
    /// The column it stands in.
    pub col: [f64; 2],
}

pub enum Block {
    Para(Para),
    Table(Table),
    /// A picture: its place, and the pixels when they can be taken as they are.
    Figure([f64; 4], Option<usize>),
}

pub struct Table {
    pub r: [f64; 4],
    pub widths: Vec<f64>,
    pub ruled: bool,
    pub rows: Vec<Vec<CellBox>>,
}

pub struct CellBox {
    pub span: [usize; 2],
    pub fill: Option<[u8; 3]>,
    pub paras: Vec<Para>,
    /// Tables drawn inside the cell.
    pub inner: Vec<Table>,
    pub middle: bool,
}

impl Table {
    /// Every cell, those of tables in cells too.
    pub fn each_cell<'a>(&'a self, f: &mut dyn FnMut(&'a CellBox)) {
        for c in self.rows.iter().flatten() {
            f(c);
            c.inner.iter().for_each(|t| t.each_cell(f));
        }
    }
}

impl Block {
    fn top(&self) -> f64 {
        match self {
            Block::Para(p) => p.lines[0].r[1],
            Block::Table(t) => t.r[1],
            Block::Figure(r, _) => r[1],
        }
    }
}

/// Vertical white stripes through all of the given boxes, wider than `min`.
fn gutters(boxes: &[[f64; 4]], min: f64) -> Vec<(f64, f64)> {
    let mut v: Vec<(f64, f64)> = boxes.iter().map(|b| (b[0], b[2])).collect();
    v.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out = Vec::new();
    let mut end = f64::MIN;
    for (a, b) in v {
        if end > f64::MIN && a - end >= min {
            out.push((end, a));
        }
        end = end.max(b);
    }
    out
}

/// Lines of text as paragraphs.
fn paragraphs(s: &Scene, list: &[Line], col: [f64; 2]) -> Vec<Para> {
    let mut out: Vec<Para> = Vec::new();
    let width = (col[1] - col[0]).max(1.0);
    for (i, l) in list.iter().enumerate() {
        let new = match out.last() {
            None => true,
            Some(p) => {
                let prev = p.lines.last().expect("a paragraph has lines");
                let pitch = l.y - prev.y;
                // The usual distance in this paragraph, or what single lines have.
                let usual = if p.lines.len() > 1 { p.lines[p.lines.len() - 1].y - p.lines[p.lines.len() - 2].y } else { list.get(i + 1).map_or(pitch, |n| (n.y - l.y).min(pitch)).max(l.size) };
                let t = line_text(s, l);
                let prev_text = line_text(s, prev);
                let short = prev.r[2] < col[1] - width * 0.18 - l.size;
                let ends = prev_text.trim_end().ends_with(['.', '!', '?', ':', '。']);
                let centered = |l: &Line| ((l.r[0] - col[0]) - (col[1] - l.r[2])).abs() < l.size * 1.5 && l.r[0] - col[0] > l.size * 2.0;
                let first = p.lines[0].r[0];
                let body = p.lines.get(1).map_or(first, |x| x.r[0]);
                pitch > usual * 1.3 + 0.5
                    || pitch > l.size * 2.6
                    || (l.size - prev.size).abs() > 0.12 * l.size.max(prev.size)
                    || marker(&t).is_some()
                    || (short && !centered(prev) && (ends || l.r[0] > body + l.size * 0.8 || prev.r[2] < col[0] + width * 0.6))
                    || (l.r[0] - body > l.size * 0.8 && !centered(l) && p.lines.len() > 1)
                    || (bold_line(s, prev) != bold_line(s, l) && (short || l.r[0] <= first + 1.0 && ends))
            }
        };
        if new {
            out.push(Para { lines: vec![l.clone()], col });
        } else if let Some(p) = out.last_mut() {
            p.lines.push(l.clone());
        }
    }
    out
}

fn bold_line(s: &Scene, l: &Line) -> bool {
    l.l.iter().filter(|i| !s.letters[**i].text.trim().is_empty()).all(|i| s.styles[s.letters[*i].style].bold)
}

/// The mark a list item starts with: its length in letters and, for numbers, the number.
pub fn marker(t: &str) -> Option<(usize, Option<u32>)> {
    let c: Vec<char> = t.chars().collect();
    let skip = c.iter().take_while(|c| c.is_whitespace()).count();
    let first = *c.get(skip)?;
    let spaced = |n: usize| c.get(skip + n).is_some_and(|c| c.is_whitespace());
    if "•◦▪▫●○■□◆◇▶▷✓✔❖➢→·∙\u{f0b7}\u{f0a7}\u{f0d8}\u{f0fc}".contains(first) || (matches!(first, '-' | '–' | '—' | '*' | 'ㆍ') && spaced(1)) {
        let n = skip + 1;
        return Some((n + c[n..].iter().take_while(|c| c.is_whitespace()).count(), None));
    }
    let digits = c[skip..].iter().take_while(|c| c.is_ascii_digit()).count();
    if (1..=3).contains(&digits) && matches!(c.get(skip + digits), Some('.' | ')')) && spaced(digits + 1) {
        let n: u32 = c[skip..skip + digits].iter().collect::<String>().parse().ok()?;
        let end = skip + digits + 1;
        return Some((end + c[end..].iter().take_while(|c| c.is_whitespace()).count(), Some(n)));
    }
    None
}

/// Rows of words that stand in columns without lines around them.
fn plain_table(s: &Scene, list: &[Line]) -> Option<(usize, Table)> {
    // How many lines from the start share their white stripes.
    let mut rows: Vec<Vec<Line>> = Vec::new();
    for l in list {
        match rows.last_mut().filter(|r| (r[0].y - l.y).abs() < r[0].size * 0.5) {
            Some(r) => r.push(l.clone()),
            None => rows.push(vec![l.clone()]),
        }
    }
    let mut n = 0;
    let mut best: Vec<(f64, f64)> = Vec::new();
    let mut boxes: Vec<[f64; 4]> = Vec::new();
    let mut full = 0;
    for (k, r) in rows.iter().enumerate() {
        if k > 0 && r[0].y - rows[k - 1][0].y > r[0].size * 3.2 {
            break;
        }
        boxes.extend(r.iter().map(|l| l.r));
        let g = gutters(&boxes, r[0].size * 0.9);
        if g.is_empty() || (k == 0 && r.len() < 2) {
            break;
        }
        full += usize::from(r.len() > 1);
        n = k + 1;
        best = g;
    }
    if n < 3 || full * 10 < n * 6 {
        return None;
    }
    // Long lines side by side are columns of text, not a table.
    let words: Vec<usize> = rows[..n].iter().flatten().map(|l| line_text(s, l).chars().count()).collect();
    if best.len() == 1 && words.iter().sum::<usize>() / words.len().max(1) > 38 {
        return None;
    }
    let b = boxes_of(&rows[..n]);
    let mut xs = vec![b[0]];
    xs.extend(best.iter().map(|g| (g.0 + g.1) / 2.0));
    xs.push(b[2]);
    let cols = xs.len() - 1;
    let mut out: Vec<Vec<CellBox>> = Vec::new();
    let mut used = 0;
    for r in &rows[..n] {
        used += r.len();
        let mut cells: Vec<Vec<Line>> = vec![Vec::new(); cols];
        for l in r {
            let c = xs[1..].iter().position(|x| l.r[0] < *x).unwrap_or(cols - 1);
            cells[c].push(l.clone());
        }
        out.push(
            cells
                .into_iter()
                .enumerate()
                .map(|(i, c)| CellBox { span: [1, 1], fill: None, middle: false, inner: Vec::new(), paras: if c.is_empty() { Vec::new() } else { vec![Para { lines: vec![merged(s, &c)], col: [xs[i], xs[i + 1]] }] } })
                .collect(),
        );
    }
    let widths = (0..cols).map(|i| xs[i + 1] - xs[i]).collect();
    Some((used, Table { r: b, widths, ruled: false, rows: out }))
}

fn merged(s: &Scene, l: &[Line]) -> Line {
    line_of(s, l.iter().flat_map(|l| l.l.iter().copied()).collect()).unwrap_or_else(|| l[0].clone())
}

fn boxes_of(rows: &[Vec<Line>]) -> [f64; 4] {
    rows.iter().flatten().map(|l| l.r).reduce(join).unwrap_or([0.0; 4])
}

/// Text of a region in reading order: columns one after the other, tables where words stand in columns.
fn region(s: &Scene, ids: &[usize], col: [f64; 2], out: &mut Vec<Block>, depth: u32) {
    let all = lines(s, ids, 1.1);
    if all.is_empty() {
        return;
    }
    let mut sizes: Vec<f64> = all.iter().map(|l| l.size).collect();
    sizes.sort_by(|a, b| a.total_cmp(b));
    let size = sizes[sizes.len() / 2];
    let mut at = 0;
    let mut plain: Vec<Line> = Vec::new();
    let flush = |plain: &mut Vec<Line>, out: &mut Vec<Block>| {
        if plain.is_empty() {
            return;
        }
        let ids: Vec<usize> = plain.iter().flat_map(|l| l.l.iter().copied()).collect();
        // (Gaps inside a line of running text are wide spaces.)
        out.extend(paragraphs(s, &lines(s, &ids, 1e9), col).into_iter().map(Block::Para));
        plain.clear();
    };
    while at < all.len() {
        let rest = &all[at..];
        if let Some((n, t)) = plain_table(s, rest) {
            flush(&mut plain, out);
            out.push(Block::Table(t));
            at += n;
            continue;
        }
        // Columns: from here on, as far as one white stripe goes through.
        if depth < 4 {
            if let Some((n, cut)) = columns(s, rest, size, col) {
                flush(&mut plain, out);
                let part = &rest[..n];
                for side in 0..2 {
                    let ids: Vec<usize> = part.iter().filter(|l| ((l.r[0] + l.r[2]) / 2.0 > cut) == (side == 1)).flat_map(|l| l.l.iter().copied()).collect();
                    let b: Vec<f64> = ids.iter().map(|i| s.letters[*i].x).chain(ids.iter().map(|i| s.letters[*i].x + s.letters[*i].w)).collect();
                    let (lo, hi) = (b.iter().copied().fold(f64::MAX, f64::min), b.iter().copied().fold(f64::MIN, f64::max));
                    region(s, &ids, [lo, hi], out, depth + 1);
                }
                at += n;
                continue;
            }
        }
        plain.push(rest[0].clone());
        at += 1;
    }
    flush(&mut plain, out);
}

/// Text set in columns from the first of these lines on: how many lines, and where the stripe is.
fn columns(s: &Scene, list: &[Line], size: f64, col: [f64; 2]) -> Option<(usize, f64)> {
    let mut boxes = Vec::new();
    let mut found = None;
    let mut end = list[0].r[3];
    for (k, l) in list.iter().enumerate() {
        if l.r[1] - end > size * 14.0 {
            break;
        }
        end = end.max(l.r[3]);
        boxes.push(l.r);
        // The stripe in the middle of the region.
        let g = gutters(&boxes, size * 0.9);
        let mid = (col[0] + col[1]) / 2.0;
        match g.iter().min_by(|a, b| ((a.0 + a.1) / 2.0 - mid).abs().total_cmp(&((b.0 + b.1) / 2.0 - mid).abs())) {
            Some(g) => found = Some((k + 1, (g.0 + g.1) / 2.0)),
            // A first line as wide as both columns stands above them.
            None if k == 0 || found.is_some() => {
                if found.is_some() || l.r[2] - l.r[0] > (col[1] - col[0]) * 0.55 {
                    break;
                }
            }
            None if k > 60 => break,
            None => {}
        }
    }
    let (n, cut) = found?;
    let mut fill = [(0, 0.0, 0.0f64); 2];
    for side in 0..2 {
        let of: Vec<&Line> = list[..n].iter().filter(|l| ((l.r[0] + l.r[2]) / 2.0 > cut) == (side == 1)).collect();
        let b = of.iter().map(|l| l.r).reduce(join)?;
        let chars: usize = of.iter().map(|l| line_text(s, l).chars().count()).sum();
        fill[side] = (of.len(), of.iter().map(|l| (l.r[2] - l.r[0]) / (b[2] - b[0]).max(1.0)).sum::<f64>() / of.len() as f64, chars as f64 / of.len() as f64);
    }
    let ok = fill.iter().all(|f| f.0 >= 4 && f.1 > 0.5 && f.2 > 8.0) || fill.iter().all(|f| f.0 >= 2 && f.1 > 0.6 && f.2 > 18.0);
    ok.then_some((n, cut))
}

/// Marks letters drawn over a line as underlined or struck out; those lines are no part of a table.
fn underlines(s: &mut Scene, links: &[([f64; 4], usize)]) {
    let mut gone = Vec::new();
    let rules = s.rules.clone();
    for (i, r) in rules.iter().enumerate().filter(|(_, r)| r.flat) {
        let mid = (r.r[1] + r.r[3]) / 2.0;
        let (mut from, mut to, mut hits) = (f64::MAX, f64::MIN, Vec::new());
        for (k, l) in s.letters.iter().enumerate() {
            let c = l.x + l.w / 2.0;
            if c > r.r[0] - 0.5 && c < r.r[2] + 0.5 {
                let d = (mid - l.y) / l.size;
                if (-0.02..0.24).contains(&d) || (-0.42..-0.18).contains(&d) {
                    hits.push((k, d > -0.1));
                    from = from.min(l.x);
                    to = to.max(l.x + l.w);
                }
            }
        }
        let touched = rules.iter().any(|q| !q.flat && touch(q.r, r.r, 1.5));
        if !hits.is_empty() && !touched && to - from > (r.r[2] - r.r[0]) * 0.9 - 2.0 {
            for (k, under) in hits {
                if under {
                    s.letters[k].underline = true;
                } else {
                    s.letters[k].strike = true;
                }
            }
            gone.push(i);
        }
    }
    let mut i = 0;
    s.rules.retain(|_| {
        i += 1;
        !gone.contains(&(i - 1))
    });
    for (r, n) in links {
        for l in s.letters.iter_mut().filter(|l| inside(l.mid(), *r)) {
            l.link = Some(*n);
        }
    }
}

/// Drawings (charts, diagrams): shapes that touch, with the lines, boxes and words in them.
fn figures(s: &Scene, grids: &[[f64; 4]]) -> Vec<[f64; 4]> {
    let mut sets: Vec<([f64; 4], usize)> = Vec::new();
    for r in &s.shapes {
        if (r[2] - r[0]) * (r[3] - r[1]) > s.w * s.h * 0.85 {
            continue;
        }
        let mut cur = (*r, 1);
        loop {
            let Some(i) = sets.iter().position(|x| touch(x.0, cur.0, 9.0)) else { break };
            let x = sets.swap_remove(i);
            cur = (join(cur.0, x.0), cur.1 + x.1);
        }
        sets.push(cur);
    }
    // Lines and bars that belong to them.
    for _ in 0..4 {
        for x in sets.iter_mut() {
            for r in s.rules.iter().map(|r| r.r).chain(s.fills.iter().map(|f| f.0).filter(|f| (f[2] - f[0]) * (f[3] - f[1]) < s.w * s.h * 0.4)) {
                if touch(x.0, r, 4.0) && !grids.iter().any(|g| touch(*g, r, 0.0)) {
                    x.0 = join(x.0, r);
                }
            }
        }
    }
    let mut out: Vec<[f64; 4]> = Vec::new();
    for (r, n) in sets {
        let (w, h) = (r[2] - r[0], r[3] - r[1]);
        // A bullet or a single small mark is no drawing.
        if w < 24.0 || h < 24.0 || (n < 3 && w * h < 1500.0) || grids.iter().any(|g| inside(((r[0] + r[2]) / 2.0, (r[1] + r[3]) / 2.0), *g)) {
            continue;
        }
        match out.iter_mut().find(|o| touch(**o, r, 0.0)) {
            Some(o) => *o = join(*o, r),
            None => out.push(r),
        }
    }
    out
}

/// A page's blocks in reading order. `drop` are lines (running heads) left out.
pub fn blocks(s: &mut Scene, links: &[([f64; 4], usize)], drop: &dyn Fn(&Scene, &Line) -> bool) -> Vec<Block> {
    underlines(s, links);
    // A scanned page: its picture is left out when words were recognised under it.
    let hidden = s.letters.iter().filter(|l| l.hidden).count();
    let scanned = hidden * 2 > s.letters.len();
    if !scanned {
        s.letters.retain(|l| !l.hidden);
    }
    let found = grids(s);
    let areas: Vec<[f64; 4]> = found.iter().map(|g| [g.xs[0], g.ys[0], g.xs[g.xs.len() - 1], g.ys[g.ys.len() - 1]]).collect();
    let mut figs: Vec<([f64; 4], Option<usize>)> = Vec::new();
    if !scanned {
        figs.extend(figures(s, &areas).into_iter().map(|r| (r, None)));
        for (i, (r, px)) in s.pictures.iter().enumerate() {
            let (w, h) = (r[2] - r[0], r[3] - r[1]);
            if w < 4.0 || h < 4.0 || r[2] < 0.0 || r[3] < 0.0 || r[0] > s.w || r[1] > s.h {
                continue;
            }
            match figs.iter_mut().find(|f| touch(f.0, *r, -1.0)) {
                // Pictures in strips, or under a drawing: one figure.
                Some(f) => *f = (join(f.0, *r), None),
                None => figs.push((*r, px.is_some().then_some(i))),
            }
        }
    }
    for f in &mut figs {
        f.0 = [f.0[0].max(0.0), f.0[1].max(0.0), f.0[2].min(s.w), f.0[3].min(s.h)];
    }
    // A picture as large as the page is its background; words over a picture stay words.
    figs.retain(|f| f.1.is_none() || (f.0[2] - f.0[0]) * (f.0[3] - f.0[1]) < s.w * s.h * 0.9 || s.letters.is_empty());
    let mut taken = vec![false; s.letters.len()];
    for (k, l) in s.letters.iter().enumerate() {
        if figs.iter().any(|f| f.1.is_none() && inside(l.mid(), f.0)) {
            taken[k] = true;
        }
    }
    // The smallest first: a table in a cell of another one goes into that cell.
    let mut order: Vec<usize> = (0..found.len()).collect();
    let space = |a: &[f64; 4]| (a[2] - a[0]) * (a[3] - a[1]);
    order.sort_by(|a, b| space(&areas[*a]).total_cmp(&space(&areas[*b])));
    let mut made: Vec<Table> = Vec::new();
    for (g, area) in order.iter().map(|i| (&found[*i], &areas[*i])) {
        let mut cells: HashMap<usize, Vec<usize>> = HashMap::new();
        for (k, l) in s.letters.iter().enumerate() {
            let p = l.mid();
            if taken[k] || !inside(p, *area) {
                continue;
            }
            if let Some(c) = g.cells.iter().position(|c| p.0 >= g.xs[c[1]] && p.0 <= g.xs[c[1] + c[3]] && p.1 >= g.ys[c[0]] && p.1 <= g.ys[c[0] + c[2]]) {
                cells.entry(c).or_default().push(k);
            }
        }
        let cell_box = |c: &[usize; 4]| [g.xs[c[1]], g.ys[c[0]], g.xs[c[1] + c[3]], g.ys[c[0] + c[2]]];
        let mut inner: HashMap<usize, Vec<Table>> = HashMap::new();
        let (mut k, mut words) = (0, cells.clone());
        while k < made.len() {
            let t = made[k].r;
            match g.cells.iter().position(|c| { let r = cell_box(c); t[0] >= r[0] - 1.0 && t[1] >= r[1] - 1.0 && t[2] <= r[2] + 1.0 && t[3] <= r[3] + 1.0 }) {
                Some(c) => {
                    words.entry(c).or_default();
                    inner.entry(c).or_default().push(made.remove(k));
                }
                None => k += 1,
            }
        }
        // Boxes with nothing in them are not a table.
        if words.len() < 2 {
            made.extend(inner.into_values().flatten());
            continue;
        }
        let mut rows: Vec<Vec<CellBox>> = (0..g.ys.len() - 1).map(|_| Vec::new()).collect();
        for (i, c) in g.cells.iter().enumerate() {
            let ids = cells.remove(&i).unwrap_or_default();
            for k in &ids {
                taken[*k] = true;
            }
            let r = cell_box(c);
            let mid = ((r[0] + r[2]) / 2.0, (r[1] + r[3]) / 2.0);
            let fill = s.fills.iter().rev().find(|f| inside(mid, f.0)).map(|f| f.1).filter(|f| *f != [255; 3]);
            let l = lines(s, &ids, 1e9);
            let middle = l.first().zip(l.last()).is_some_and(|(a, b)| ((a.r[1] - r[1]) - (r[3] - b.r[3])).abs() < 4.0);
            let mut inner = inner.remove(&i).unwrap_or_default();
            inner.sort_by(|a, b| a.r[1].total_cmp(&b.r[1]));
            rows[c[0]].push(CellBox { span: [c[2], c[3]], fill, middle: middle && inner.is_empty(), paras: paragraphs(s, &l, [r[0], r[2]]), inner });
        }
        let widths = g.xs.windows(2).map(|w| w[1] - w[0]).collect();
        made.push(Table { r: *area, widths, ruled: true, rows });
    }
    // Text between what stands across the page.
    let mut walls: Vec<Block> = made.into_iter().map(Block::Table).collect();
    walls.extend(figs.into_iter().map(|(r, i)| Block::Figure(r, i)));
    walls.sort_by(|a, b| a.top().total_cmp(&b.top()));
    let free: Vec<usize> = (0..s.letters.len()).filter(|k| !taken[*k]).collect();
    let free: Vec<usize> = lines(s, &free, 1.1).into_iter().filter(|l| !drop(s, l)).flat_map(|l| l.l).collect();
    let box_ = free.iter().filter(|i| !s.letters[**i].text.trim().is_empty()).map(|i| &s.letters[*i]).fold([f64::MAX, 0.0, f64::MIN, 0.0], |r, l| [r[0].min(l.x), 0.0, r[2].max(l.x + l.w), 0.0]);
    let col = [box_[0], box_[2]];
    let mut out = Vec::new();
    let mut left = free;
    for w in walls {
        let y = match &w {
            Block::Table(t) => t.r[1],
            // Text beside a picture comes first when it starts higher.
            Block::Figure(r, _) => r[1],
            Block::Para(_) => 0.0,
        };
        let (before, after): (Vec<usize>, Vec<usize>) = left.into_iter().partition(|k| s.letters[*k].y - s.letters[*k].size * 0.3 < y);
        region(s, &before, col, &mut out, 0);
        out.push(w);
        left = after;
    }
    region(s, &left, col, &mut out, 0);
    out
}

// ───────────────────────── HTML

pub struct Options {
    /// Pictures in the file (else only their places).
    pub pictures: bool,
    /// Keep repeated heads and feet.
    pub heads: bool,
    /// Start every page of the document on a new page.
    pub breaks: bool,
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn hex(c: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])
}

fn half(v: f64) -> f64 {
    (v * 2.0).round() / 2.0
}

struct Writer<'a> {
    s: &'a Scene,
    base: &'a Look,
    links: &'a [String],
}

/// The look of most of the document's text, which need not be written out.
#[derive(Clone, Default)]
struct Look {
    font: String,
    size: f64,
    heads: Vec<f64>,
    /// Lines end with a space where they break between words.
    spaced: bool,
}

#[derive(Clone, PartialEq)]
struct Run {
    font: String,
    size: f64,
    bold: bool,
    italic: bool,
    color: [u8; 3],
    under: bool,
    strike: bool,
    raise: i8,
    link: Option<usize>,
}

fn light(c: [u8; 3]) -> bool {
    c[0] as u32 * 299 + c[1] as u32 * 587 + c[2] as u32 * 114 > 215_000
}

impl Writer<'_> {
    /// The colour of the area behind a paragraph, and whether it is the whole page.
    fn behind(&self, p: &Para) -> Option<([u8; 3], bool)> {
        let l = &p.lines[0];
        let at = ((l.r[0] + l.r[2]) / 2.0, (l.r[1] + l.r[3]) / 2.0);
        let f = self.s.fills.iter().rev().find(|f| inside(at, f.0) && f.0[2] - f.0[0] > (l.r[2] - l.r[0]) * 0.9)?;
        Some((f.1, (f.0[2] - f.0[0]) * (f.0[3] - f.0[1]) > self.s.w * self.s.h * 0.7))
    }

    /// The paragraph's text in pieces of one look, lines joined.
    fn parts(&self, p: &Para, skip: usize, head: bool) -> Vec<(Run, String)> {
        let s = self.s;
        let mut parts: Vec<(Run, String)> = Vec::new();
        let mut skip = skip;
        let mut last_char = None;
        for (k, l) in p.lines.iter().enumerate() {
            for (j, &i) in l.l.iter().enumerate() {
                let g = &s.letters[i];
                let mut text = g.text.replace(['\u{0}', '\u{ad}'], "");
                if skip > 0 {
                    let n = text.chars().count().min(skip);
                    skip -= n;
                    text = text.chars().skip(n).collect();
                    if text.is_empty() {
                        continue;
                    }
                }
                let mut lead = String::new();
                if j > 0 {
                    if space_between(s, l.l[j - 1], i) && last_char.is_some() {
                        lead.push(' ');
                    }
                } else if k > 0 {
                    // Where the line was broken.
                    let next = text.chars().next().unwrap_or(' ');
                    match last_char {
                        Some(c) if char::is_whitespace(c) || next.is_whitespace() => {}
                        Some('-') if next.is_lowercase() => {
                            if let Some((_, t)) = parts.last_mut() {
                                t.pop();
                            }
                        }
                        Some(c) if is_hangul(c) && is_hangul(next) => {
                            if !self.base.spaced {
                                lead.push(' ');
                            }
                        }
                        Some(c) if is_cjk(c) && is_cjk(next) => {}
                        Some(_) => lead.push(' '),
                        None => {}
                    }
                }
                let st = &s.styles[g.style];
                let small = g.size < l.size * 0.8;
                let raise = if small && g.y < l.y - l.size * 0.15 {
                    1
                } else if small && g.y > l.y + l.size * 0.06 {
                    -1
                } else {
                    0
                };
                let run = Run {
                    font: st.font.clone(),
                    size: if raise != 0 { half(l.size) } else { half(g.size) },
                    bold: st.bold && !head,
                    italic: st.italic,
                    color: st.color,
                    under: g.underline && g.link.is_none(),
                    strike: g.strike,
                    raise,
                    link: g.link,
                };
                last_char = text.chars().last().or(last_char);
                match parts.last_mut() {
                    Some((r, t)) if *r == run => {
                        *t += &lead;
                        *t += &text;
                    }
                    Some((_, t)) => {
                        *t += &lead;
                        parts.push((run, text));
                    }
                    None => parts.push((run, text)),
                }
            }
        }
        if let Some((_, t)) = parts.last_mut() {
            *t = t.trim_end().to_string();
        }
        parts
    }

    fn runs(&self, p: &Para, skip: usize, head: bool) -> String {
        // Light letters on a ground that is not taken over (a picture, a shading) would not be seen.
        let lost = self.behind(p).is_none_or(|b| light(b.0));
        let mut out = String::new();
        for (r, t) in self.parts(p, skip, head) {
            if t.is_empty() {
                continue;
            }
            let mut css = String::new();
            if !r.font.is_empty() && r.font != self.base.font {
                css += &format!("font-family:'{}';", r.font.replace('\'', ""));
            }
            if !head && (r.size - self.base.size).abs() > 0.25 {
                css += &format!("font-size:{}pt;", r.size);
            }
            if r.color != [0; 3] && !(lost && light(r.color)) {
                css += &format!("color:{};", hex(r.color));
            }
            let mut h = esc(&t);
            if !css.is_empty() {
                h = format!("<span style=\"{css}\">{h}</span>");
            }
            for (on, tag) in [(r.bold, "b"), (r.italic, "i"), (r.under, "u"), (r.strike, "s"), (r.raise > 0, "sup"), (r.raise < 0, "sub")] {
                if on {
                    h = format!("<{tag}>{h}</{tag}>");
                }
            }
            if let Some(u) = r.link.and_then(|i| self.links.get(i)) {
                h = format!("<a href=\"{}\">{h}</a>", esc(u));
            }
            out += &h;
        }
        out
    }

    fn align(&self, p: &Para, cell: bool) -> &'static str {
        let size = p.lines.iter().map(|l| l.size).fold(0.0, f64::max);
        let (c0, c1) = (p.col[0], p.col[1]);
        let width = (c1 - c0).max(1.0);
        let centre = |l: &Line| ((l.r[0] - c0) - (c1 - l.r[2])).abs() < (l.size * 1.2).max(width * 0.02);
        let pad = if cell { l_pad(p) } else { size * 1.5 };
        if p.lines.iter().all(|l| centre(l) && l.r[0] - c0 > pad) {
            "center"
        } else if p.lines.iter().all(|l| c1 - l.r[2] < size * 0.8 && l.r[0] - c0 > width * 0.3) {
            "right"
        } else if p.lines.len() > 2 && p.lines[..p.lines.len() - 1].iter().all(|l| c1 - l.r[2] < size * 0.5) {
            "justify"
        } else if p.lines.iter().all(|l| c1 - l.r[2] < size * 0.8) && crate::shape::from_right(&line_text(self.s, &p.lines[0])) {
            "right"
        } else {
            ""
        }
    }

    fn para(&self, p: &Para, cell: bool, lead: &str) -> String {
        let s = self.s;
        let first = &p.lines[0];
        let size = p.lines.iter().map(|l| l.size).fold(0.0, f64::max);
        let chars: usize = p.lines.iter().map(|l| l.l.len()).sum();
        let level = if cell || chars > 160 || p.lines.len() > 3 { None } else { self.base.heads.iter().position(|h| (h - half(size)).abs() < 0.3) };
        let c0 = p.col[0];
        let align = self.align(p, cell);
        let mut css = String::from(lead);
        if crate::shape::from_right(&line_text(s, first)) {
            css += "direction:rtl;";
        }
        if !align.is_empty() {
            css += &format!("text-align:{align};");
        }
        let white = p.lines.iter().flat_map(|l| &l.l).all(|&i| light(s.styles[s.letters[i].style].color));
        if let Some((c, page)) = self.behind(p).filter(|b| !cell && b.0 != [255; 3]) {
            if !page || white {
                css += &format!("background-color:{};", hex(c));
            }
        }
        let mark = marker(&line_text(s, first));
        if !cell && align != "center" && align != "right" {
            let body = p.lines.get(1..).filter(|l| !l.is_empty()).map_or(first.r[0], |l| l.iter().map(|l| l.r[0]).fold(f64::MAX, f64::min));
            let (indent, hang) = (body - c0, first.r[0] - body);
            if mark.is_none() {
                if indent > 6.0 {
                    css += &format!("margin-left:{}pt;", half(indent));
                }
                if hang.abs() > 4.0 {
                    css += &format!("text-indent:{}pt;", half(hang));
                }
            }
        }
        if let Some(l) = level {
            let tag = format!("h{}", l + 1);
            let css = if css.is_empty() { String::new() } else { format!(" style=\"{css}\"") };
            return format!("<{tag}{css}>{}</{tag}>\n", self.runs(p, 0, true));
        }
        if p.lines.len() > 1 && !cell {
            let pitch = (p.lines[p.lines.len() - 1].y - first.y) / (p.lines.len() - 1) as f64;
            let k = pitch / size.max(1.0);
            if (0.9..3.0).contains(&k) {
                css += &format!("line-height:{:.2};", k);
            }
        }
        let css = if css.is_empty() { String::new() } else { format!(" style=\"{css}\"") };
        format!("<p{css}>{}</p>\n", self.runs(p, 0, false))
    }

    fn table(&self, t: &Table, lead: &str) -> String {
        let mut h = format!("<table{} style=\"border-collapse:collapse;{lead}\"><colgroup>", if t.ruled { " border=\"1\"" } else { " border=\"0\"" });
        for w in &t.widths {
            h += &format!("<col style=\"width:{}pt\">", half(*w));
        }
        h += "</colgroup><tbody>\n";
        for r in &t.rows {
            h += "<tr>";
            for c in r {
                let mut css = String::new();
                if let Some(f) = c.fill {
                    css += &format!("background-color:{};", hex(f));
                }
                if c.middle {
                    css += "vertical-align:middle;";
                }
                h += "<td";
                if c.span[1] > 1 {
                    h += &format!(" colspan=\"{}\"", c.span[1]);
                }
                if c.span[0] > 1 {
                    h += &format!(" rowspan=\"{}\"", c.span[0]);
                }
                if !css.is_empty() {
                    h += &format!(" style=\"{css}\"");
                }
                h.push('>');
                let mut inner = c.inner.iter().peekable();
                for p in &c.paras {
                    while let Some(t) = inner.next_if(|t| t.r[1] < p.lines[0].r[1]) {
                        h += &self.table(t, "");
                    }
                    h += &self.para(p, true, "margin-top:0;margin-bottom:0;");
                }
                for t in inner {
                    h += &self.table(t, "");
                }
                h += "</td>";
            }
            h += "</tr>\n";
        }
        h + "</tbody></table>\n"
    }
}

fn l_pad(p: &Para) -> f64 {
    p.lines[0].size * 0.9
}

/// A picture as a file for the web: a JPEG for photographs, else a PNG.
pub fn picture_url(p: &Pixels) -> Option<String> {
    use base64::Engine as _;
    let b64 = base64::engine::general_purpose::STANDARD;
    let png = p.png()?;
    if p.alpha.is_none() && !p.stencil && png.len() > 60_000 && p.w < 65000 && p.h < 65000 {
        let mut jpg = Vec::new();
        let ct = if p.gray { jpeg_encoder::ColorType::Luma } else { jpeg_encoder::ColorType::Rgb };
        let n = p.w * p.h * if p.gray { 1 } else { 3 };
        if jpeg_encoder::Encoder::new(&mut jpg, 90).encode(&p.data[..n], p.w as u16, p.h as u16, ct).is_ok() && jpg.len() * 10 < png.len() * 7 {
            return Some(format!("data:image/jpeg;base64,{}", b64.encode(jpg)));
        }
    }
    Some(format!("data:image/png;base64,{}", b64.encode(png)))
}

/// Part of the drawn page as pixels.
pub fn cut(pix: &hayro::vello_cpu::Pixmap, r: [f64; 4], scale: f64) -> Option<Pixels> {
    let (pw, ph) = (pix.width() as usize, pix.height() as usize);
    let (x0, y0) = ((r[0] * scale).floor().max(0.0) as usize, (r[1] * scale).floor().max(0.0) as usize);
    let (x1, y1) = (((r[2] * scale).ceil().max(0.0) as usize).min(pw), ((r[3] * scale).ceil().max(0.0) as usize).min(ph));
    if x1 <= x0 || y1 <= y0 {
        return None;
    }
    let d = pix.data_as_u8_slice();
    let mut data = Vec::with_capacity((x1 - x0) * (y1 - y0) * 3);
    for y in y0..y1 {
        for x in x0..x1 {
            data.extend_from_slice(&d[(y * pw + x) * 4..(y * pw + x) * 4 + 3]);
        }
    }
    Some(Pixels { w: x1 - x0, h: y1 - y0, data, gray: false, alpha: None, stencil: false })
}

/// A line's text with its numbers made alike, to find running heads and page numbers.
fn pattern(t: &str) -> String {
    let mut out = String::new();
    for c in t.trim().chars() {
        if c.is_ascii_digit() {
            if !out.ends_with('#') {
                out.push('#');
            }
        } else if !c.is_whitespace() {
            out.push(c);
        }
    }
    out
}

/// A table as JSON; tables in its cells go into them (`nested`) or follow it.
fn table_json(t: &Table, nested: bool, para: &dyn Fn(&Para, bool) -> Value, rect: &dyn Fn([f64; 4]) -> Value) -> Vec<Value> {
    // Where every cell stands, counted over the ones joined above and to the left.
    let mut taken: HashMap<usize, Vec<usize>> = HashMap::new();
    let mut cells = Vec::new();
    let mut after = Vec::new();
    for (ri, r) in t.rows.iter().enumerate() {
        let mut c = 0;
        for x in r {
            while taken.get(&ri).is_some_and(|v| v.contains(&c)) {
                c += 1;
            }
            let [h, w] = [x.span[0].max(1), x.span[1].max(1)];
            for a in ri..ri + h {
                taken.entry(a).or_default().extend(c..c + w);
            }
            let mut cell = json!({ "r": ri, "c": c, "h": h, "w": w, "fill": x.fill.map(hex), "middle": x.middle, "paras": x.paras.iter().map(|p| para(p, true)).collect::<Vec<_>>() });
            let mut inner = Vec::new();
            for q in &x.inner {
                let mut list = table_json(q, nested, para, rect);
                if nested {
                    list[0]["above"] = json!(x.paras.iter().filter(|p| p.lines[0].r[1] < q.r[1]).count());
                    inner.append(&mut list);
                } else {
                    after.append(&mut list);
                }
            }
            if !inner.is_empty() {
                cell["tables"] = json!(inner);
            }
            cells.push(cell);
            c += w;
        }
    }
    let widths: Vec<f64> = t.widths.iter().map(|w| (w * 100.0).round() / 100.0).collect();
    let mut out = vec![json!({ "type": "table", "rect": rect(t.r), "ruled": t.ruled, "rows": t.rows.len(), "widths": widths, "cells": cells })];
    out.append(&mut after);
    out
}

/// `pdf.pieces { pages?, pictures?, nested? }`: what stands on the pages as paragraphs, tables and pictures with their places,
/// for other kinds of files: `[{ page, width, height, fills, blocks }]`. A table in a cell of another one comes
/// after that one, or with `nested` as `tables` of its cell (`above`: how many paragraphs stand over it).
pub fn pieces(pdf: &Pdf, m: &Model, pages: &[usize], pictures: bool, nested: bool) -> Result<Value, String> {
    let r2 = |v: f64| (v * 100.0).round() / 100.0;
    let rect = |r: [f64; 4]| json!([r2(r[0]), r2(r[1]), r2(r[2] - r[0]), r2(r[3] - r[1])]);
    let base = Look::default();
    let (cache, mut codecs) = (InterpreterCache::new(), Default::default());
    let mut out = Vec::new();
    for &p in pages {
        let page = pdf.pages().get(p).ok_or_else(|| format!("page {p} out of range"))?;
        let mut s = scan_with(page, pictures, &cache);
        if let Some(&id) = m.pages.get(p) {
            name_fonts_with(&mut s, m, id, &mut codecs);
        }
        let list = blocks(&mut s, &[], &|_, _| false);
        let wr = Writer { s: &s, base: &base, links: &[] };
        let para = |p: &Para, cell: bool| {
            let runs: Vec<Value> = wr
                .parts(p, 0, false)
                .into_iter()
                .filter(|x| !x.1.is_empty())
                .map(|(r, t)| json!({ "text": t, "font": r.font, "size": r.size, "bold": r.bold, "italic": r.italic, "underline": r.under, "strike": r.strike, "color": hex(r.color), "raise": r.raise }))
                .collect();
            let b = p.lines.iter().map(|l| l.r).reduce(join).unwrap_or_default();
            let align = match wr.align(p, cell) {
                "" => "left",
                a => a,
            };
            let pitch = if p.lines.len() > 1 { (p.lines[p.lines.len() - 1].y - p.lines[0].y) / (p.lines.len() - 1) as f64 } else { 0.0 };
            json!({ "type": "text", "rect": rect(b), "col": [r2(p.col[0]), r2(p.col[1])], "align": align, "lines": p.lines.len(), "pitch": r2(pitch), "runs": runs })
        };
        let mut pix = None;
        let mut items = Vec::new();
        for b in &list {
            match b {
                Block::Para(p) => items.push(para(p, false)),
                Block::Table(t) => {
                    items.extend(table_json(t, nested, &para, &rect));
                }
                Block::Figure(r, i) if pictures => {
                    let scale = 2.5f64.min(5000.0 / s.w.max(s.h));
                    let px = match i.and_then(|i| s.pictures[i].1.as_ref()) {
                        Some(p) => Some(p.clone()),
                        None => {
                            if pix.is_none() {
                                pix = crate::api::render_pixmap(pdf, p, scale, false).ok();
                            }
                            let real = pix.as_ref().map_or(scale, |x| x.width() as f64 / page.render_dimensions().0.max(1.0) as f64);
                            pix.as_ref().and_then(|x| cut(x, *r, real))
                        }
                    };
                    if let Some(u) = px.as_ref().and_then(picture_url) {
                        items.push(json!({ "type": "picture", "rect": rect(*r), "src": u }));
                    }
                }
                Block::Figure(..) => {}
            }
        }
        let fills: Vec<Value> = s.fills.iter().filter(|f| f.1 != [255; 3]).take(2000).map(|f| json!({ "rect": rect(f.0), "color": hex(f.1) })).collect();
        out.push(json!({ "page": p, "width": r2(s.w), "height": r2(s.h), "fills": fills, "blocks": items }));
    }
    Ok(json!(out))
}

/// `pages` of the document as one HTML page with its formatting written out.
pub fn html(pdf: &Pdf, m: &Model, pages: &[usize], o: &Options) -> Result<String, String> {
    let (cache, mut codecs) = (InterpreterCache::new(), Default::default());
    let mut scenes: Vec<(usize, Scene)> = Vec::new();
    for &p in pages {
        let page = pdf.pages().get(p).ok_or_else(|| format!("page {p} out of range"))?;
        let mut s = scan_with(page, o.pictures, &cache);
        if let Some(&id) = m.pages.get(p) {
            name_fonts_with(&mut s, m, id, &mut codecs);
        }
        scenes.push((p, s));
    }
    // What most of the text looks like.
    let (mut fonts, mut sizes): (HashMap<&str, usize>, HashMap<i64, usize>) = (HashMap::new(), HashMap::new());
    let (mut wrapped, mut spaced) = (0, 0);
    for (_, s) in &scenes {
        for l in s.letters.iter().filter(|l| !l.text.trim().is_empty()) {
            *fonts.entry(s.styles[l.style].font.as_str()).or_default() += 1;
            *sizes.entry((half(l.size) * 2.0) as i64).or_default() += 1;
        }
        let ids: Vec<usize> = (0..s.letters.len()).collect();
        for l in lines(s, &ids, 1.1).iter().filter(|l| l.l.len() > 20) {
            wrapped += 1;
            spaced += usize::from(s.letters[l.l[l.l.len() - 1]].text.ends_with(' '));
        }
    }
    let mut base = Look {
        font: fonts.iter().max_by_key(|f| (*f.1, f.0.len())).map(|f| f.0.to_string()).unwrap_or_default(),
        size: sizes.iter().max_by_key(|f| (*f.1, *f.0)).map_or(10.0, |f| *f.0 as f64 / 2.0),
        heads: Vec::new(),
        spaced: wrapped > 0 && spaced * 5 > wrapped,
    };
    let total: usize = sizes.values().sum();
    let mut heads: Vec<f64> = sizes.iter().map(|(k, n)| (*k as f64 / 2.0, *n)).filter(|(k, n)| *k > base.size * 1.14 + 0.4 && *n >= 2 && *n * 4 < total.max(8)).map(|x| x.0).collect();
    heads.sort_by(|a, b| b.total_cmp(a));
    heads.truncate(6);
    base.heads = heads;
    // Heads and feet that come again on most pages.
    let mut again: HashMap<String, usize> = HashMap::new();
    if !o.heads && scenes.len() > 2 {
        for (_, s) in &scenes {
            let ids: Vec<usize> = (0..s.letters.len()).collect();
            let mut seen = Vec::new();
            for l in lines(s, &ids, 1.1).iter().filter(|l| l.y < s.h * 0.1 || l.y > s.h * 0.9) {
                let k = format!("{}{}", if l.y < s.h / 2.0 { "t" } else { "b" }, pattern(&line_text(s, l)));
                if !seen.contains(&k) {
                    seen.push(k);
                }
            }
            for k in seen {
                *again.entry(k).or_default() += 1;
            }
        }
    }
    let need = (scenes.len() / 3).max(2);
    let running = |s: &Scene, l: &Line| (l.y < s.h * 0.1 || l.y > s.h * 0.9) && again.get(&format!("{}{}", if l.y < s.h / 2.0 { "t" } else { "b" }, pattern(&line_text(s, l)))).is_some_and(|n| *n > need);

    let (w, h) = scenes.first().map_or((595.0, 842.0), |(_, s)| (s.w, s.h));
    // Margins: what the text leaves free on most pages.
    let mut room = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
    for (_, s) in &scenes {
        let ids: Vec<usize> = (0..s.letters.len()).collect();
        if let Some(b) = lines(s, &ids, 1.1).iter().filter(|l| !running(s, l)).map(|l| l.r).reduce(join) {
            for (k, v) in [b[1], s.w - b[2], s.h - b[3], b[0]].into_iter().enumerate() {
                room[k].push(v);
            }
        }
    }
    let margin: Vec<f64> = room
        .iter_mut()
        .map(|v| {
            v.sort_by(|a, b| a.total_cmp(b));
            half(v.get(v.len() / 4).copied().unwrap_or(56.0).clamp(14.0, 110.0))
        })
        .collect();
    let mut out = format!(
        "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><title>{}</title>\n<style>@page{{size:{}pt {}pt;margin:{}pt {}pt {}pt {}pt}} body{{font-family:'{}';font-size:{}pt}} table{{border-collapse:collapse}}</style></head><body>\n",
        esc(crate::meta::read(m)["title"].as_str().unwrap_or("")),
        half(w),
        half(h),
        margin[0],
        margin[1],
        margin[2],
        margin[3],
        base.font.replace('\'', ""),
        base.size
    );
    let mut open: Option<&str> = None;
    let mut open_tail = false;
    for (k, (p, mut s)) in scenes.into_iter().enumerate() {
        let mut targets = Vec::new();
        let mut links = Vec::new();
        for a in crate::annot::read(m, p).iter().filter(|a| a["type"] == "link") {
            if let (Some(u), Some(r)) = (a["uri"].as_str().filter(|u| !u.is_empty()), a["rect"].as_array()) {
                let r: Vec<f64> = r.iter().filter_map(Value::as_f64).collect();
                if r.len() == 4 {
                    links.push(([r[0], r[1], r[0] + r[2], r[1] + r[3]], targets.len()));
                    targets.push(u.to_string());
                }
            }
        }
        let list = blocks(&mut s, &links, &running);
        let page = &pdf.pages()[p];
        let mut pix = None;
        let wr = Writer { s: &s, base: &base, links: &targets };
        for (i, b) in list.iter().enumerate() {
            // A page that ends full runs on; else the next one starts on new paper.
            let lead = if i == 0 && k > 0 && o.breaks && !open_tail { "break-before:page;" } else { "" };
            let item = match b {
                Block::Para(p) => marker(&line_text(&s, &p.lines[0])).filter(|_| !base.heads.iter().any(|h| (h - half(p.lines[0].size)).abs() < 0.3)),
                _ => None,
            };
            if let (Block::Para(p), Some((n, num))) = (b, item) {
                let tag = if num.is_some() { "ol" } else { "ul" };
                if open != Some(tag) {
                    if let Some(t) = open {
                        out += &format!("</{t}>\n");
                    }
                    out += &match num {
                        Some(n) if n != 1 => format!("<ol start=\"{n}\">\n"),
                        _ => format!("<{tag}>\n"),
                    };
                    open = Some(tag);
                }
                out += &format!("<li>{}</li>\n", wr.runs(p, n, false));
                continue;
            }
            if let Some(t) = open.take() {
                out += &format!("</{t}>\n");
            }
            match b {
                Block::Para(p) => out += &wr.para(p, false, lead),
                Block::Table(t) => {
                    if !lead.is_empty() {
                        out += &format!("<p style=\"{lead}font-size:1pt;margin:0\"></p>\n");
                    }
                    out += &wr.table(t, "");
                }
                Block::Figure(r, i) if o.pictures => {
                    let scale = 2.5f64.min(5000.0 / s.w.max(s.h));
                    let px = match i.and_then(|i| s.pictures[i].1.as_ref()) {
                        Some(p) => Some(p.clone()),
                        None => {
                            if pix.is_none() {
                                pix = crate::api::render_pixmap(pdf, p, scale, false).ok();
                            }
                            let real = pix.as_ref().map_or(scale, |x| x.width() as f64 / page.render_dimensions().0.max(1.0) as f64);
                            pix.as_ref().and_then(|x| cut(x, *r, real))
                        }
                    };
                    if let Some(u) = px.as_ref().and_then(picture_url) {
                        let mid = ((r[0] + r[2]) / 2.0 - s.w / 2.0).abs() < s.w * 0.04 && r[0] > s.w * 0.2;
                        let css = format!("{lead}{}", if mid { "text-align:center;" } else { "" });
                        out += &format!("<p style=\"{css}\"><img src=\"{u}\" style=\"width:{}pt;height:{}pt\" alt=\"\"></p>\n", half(r[2] - r[0]), half(r[3] - r[1]));
                    }
                }
                Block::Figure(..) => {}
            }
        }
        open_tail = match list.last() {
            Some(Block::Para(p)) => {
                let l = &p.lines[p.lines.len() - 1];
                let t = line_text(&s, l);
                l.r[3] > s.h - margin[2] - s.h * 0.12 && !t.trim_end().ends_with(['.', '!', '?', '。'])
            }
            _ => false,
        };
    }
    if let Some(t) = open {
        out += &format!("</{t}>\n");
    }
    Ok(out + "</body></html>\n")
}
