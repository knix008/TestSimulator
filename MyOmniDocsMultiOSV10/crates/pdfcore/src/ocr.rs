//! Offline recognition of printed Latin text (OCR), in pure Rust.
//!
//! Pipeline: grayscale → background flattening → Otsu binarisation → connected components (run based)
//! → skew estimate (±5°) and rotation → speck removal → XY-cut blocks (columns, paragraphs) → lines
//! → atoms (stacked parts such as the dot of `i` merged) → line metrics (fitted baseline, x-height,
//! cap height) → words from gap statistics → per word, segmentation by dynamic programming over atoms
//! and cut candidates inside wide atoms, scored by a nearest-prototype classifier → context fixes
//! (l / I / 1, O / 0, S / 5 …, letter case from height, paired ticks into a double quote).
//!
//! The classifier is built at first use from glyphs of the standard fonts (sans, serif, mono; regular,
//! bold, italic, bold italic) rendered by the PDF renderer, so no model file ships for it. Korean
//! (Hangul and Hanja) is read by `ocr/hangul.rs` with a small model of its own.
//!
//! Everything here is single threaded and needs no file system, clock or OS randomness, so it also
//! runs in a WebAssembly build.

// The page renderer wires this module into the API; until then parts are only used by the tests.


use crate::content::{lit, n, winansi};
use crate::obj::{flate_stream, name, nums, Dict, Obj};
use hayro::hayro_interpret::{InterpreterSettings, RenderContent};
use hayro::hayro_syntax::page::Page;
use hayro::hayro_syntax::Pdf;
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{PixmapSettings, RenderCache, RenderSettings};
use std::sync::OnceLock;

mod hangul;
#[cfg(test)]
mod ksx1001;

/// Which script to read.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Lang {
    /// Latin text and Korean lines, with Hangul and Hanja.
    Auto,
    /// Korean with Hangul and Hanja.
    Hanja,
    /// Korean without Hanja.
    Korean,
    English,
}

impl Lang {
    pub fn parse(s: &str) -> Lang {
        match s {
            "hanja" => Lang::Hanja,
            "ko" | "korean" => Lang::Korean,
            "en" | "english" | "latin" => Lang::English,
            _ => Lang::Auto,
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------------------------

/// An 8-bit grayscale image: 0 = black … 255 = white, row-major.
#[derive(Clone, Debug)]
pub struct Gray {
    pub w: usize,
    pub h: usize,
    pub px: Vec<u8>,
}

/// A recognised word. Pixels, top-left origin; the box spans the line's cap-height top to its
/// descender bottom horizontally covering the word's ink.
#[derive(Clone, Debug, PartialEq)]
pub struct Word {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A recognised line of words in reading order.
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub words: Vec<Word>,
    /// Baseline y at the line's horizontal centre (pixels).
    pub baseline: f64,
    /// Estimated font size (em) in pixels.
    pub size: f64,
}

/// Convert premultiplied RGBA (as the renderer produces) to grayscale, compositing over white.
pub fn gray_from_rgba(w: usize, h: usize, rgba: &[u8]) -> Gray {
    let mut px = vec![255u8; w * h];
    for (o, p) in px.iter_mut().zip(rgba.chunks_exact(4)) {
        let l = (299 * p[0] as u32 + 587 * p[1] as u32 + 114 * p[2] as u32) / 1000 + (255 - p[3] as u32);
        *o = l.min(255) as u8;
    }
    Gray { w, h, px }
}

/// Recognise the text of a page image. Lines come back in reading order: blocks top to bottom,
/// side-by-side columns left to right.
#[cfg(test)]
pub fn recognize(img: &Gray) -> Vec<Line> {
    if img.w < 8 || img.h < 8 || img.px.len() < img.w * img.h {
        return Vec::new();
    }
    let clf = classifier();
    let page = analyse(img);
    read_page(&page, clf, None)
}

/// Recognise text in the given language.
pub fn recognize_lang(img: &Gray, lang: Lang) -> Result<Vec<Line>, String> {
    if img.w < 8 || img.h < 8 || img.px.len() < img.w * img.h {
        return Ok(Vec::new());
    }
    let ko = match lang {
        Lang::English => None,
        _ => Some(Korean { model: hangul::model().ok_or("the Korean model cannot be read")?, hanja: lang != Lang::Korean, force: lang != Lang::Auto }),
    };
    let clf = classifier();
    let page = analyse(img);
    Ok(read_page(&page, clf, ko))
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

fn median(v: &mut [f32]) -> f32 {
    if v.is_empty() {
        return 0.0;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    v[v.len() / 2]
}

#[derive(Clone, Copy, Debug)]
struct Run {
    y: i32,
    x0: i32,
    /// Exclusive.
    x1: i32,
}

/// A connected component (8-connected) of ink.
#[derive(Clone, Debug)]
struct Comp {
    runs: Vec<Run>,
    x0: i32,
    y0: i32,
    /// Exclusive.
    x1: i32,
    /// Exclusive.
    y1: i32,
    area: i32,
}

impl Comp {
    fn w(&self) -> i32 {
        self.x1 - self.x0
    }
    fn h(&self) -> i32 {
        self.y1 - self.y0
    }
    fn cy(&self) -> f32 {
        (self.y0 + self.y1) as f32 * 0.5
    }
}

// ---------------------------------------------------------------------------------------------
// Binarisation
// ---------------------------------------------------------------------------------------------

/// Divide out a slowly varying background (uneven lighting) so a global threshold works.
fn flatten_background(g: &Gray) -> Vec<u8> {
    const B: usize = 48;
    let (w, h) = (g.w, g.h);
    let bw = w.div_ceil(B);
    let bh = h.div_ceil(B);
    let mut bg = vec![255f32; bw * bh];
    for by in 0..bh {
        for bx in 0..bw {
            let mut hist = [0u32; 256];
            let (x0, x1) = (bx * B, ((bx + 1) * B).min(w));
            let (y0, y1) = (by * B, ((by + 1) * B).min(h));
            for y in y0..y1 {
                for &v in &g.px[y * w + x0..y * w + x1] {
                    hist[v as usize] += 1;
                }
            }
            // The lightest tenth of the block is taken as paper.
            let total: u32 = hist.iter().sum();
            let want = total / 10;
            let mut acc = 0;
            let mut level = 255;
            for v in (0..256).rev() {
                acc += hist[v];
                if acc > want {
                    level = v;
                    break;
                }
            }
            bg[by * bw + bx] = level as f32;
        }
    }
    let mut sorted = bg.clone();
    let paper = sorted.select_nth_unstable_by(bg.len() * 3 / 4, |a, b| a.total_cmp(b)).1.max(1.0);
    let (mut lo, mut hi) = (255f32, 0f32);
    for v in bg.iter_mut() {
        // Blocks covered by ink or pictures keep the page's paper level.
        if *v < paper * 0.6 {
            *v = paper;
        }
        lo = lo.min(*v);
        hi = hi.max(*v);
    }
    if lo >= 245.0 || hi - lo < 6.0 {
        // Even lighting: only scale to the paper level.
        let k = 255.0 / hi.max(1.0);
        if (k - 1.0).abs() < 0.02 {
            return g.px.clone();
        }
        return g.px.iter().map(|&v| (v as f32 * k).min(255.0) as u8).collect();
    }
    let mut out = vec![0u8; w * h];
    for y in 0..h {
        let fy = ((y as f32 + 0.5) / B as f32 - 0.5).clamp(0.0, (bh - 1) as f32);
        let y0 = fy.floor() as usize;
        let y1 = (y0 + 1).min(bh - 1);
        let ty = fy - y0 as f32;
        for x in 0..w {
            let fx = ((x as f32 + 0.5) / B as f32 - 0.5).clamp(0.0, (bw - 1) as f32);
            let x0 = fx.floor() as usize;
            let x1 = (x0 + 1).min(bw - 1);
            let tx = fx - x0 as f32;
            let top = bg[y0 * bw + x0] * (1.0 - tx) + bg[y0 * bw + x1] * tx;
            let bot = bg[y1 * bw + x0] * (1.0 - tx) + bg[y1 * bw + x1] * tx;
            let b = (top * (1.0 - ty) + bot * ty).max(1.0);
            out[y * w + x] = (g.px[y * w + x] as f32 * 255.0 / b).min(255.0) as u8;
        }
    }
    out
}

fn otsu(px: &[u8]) -> u8 {
    let mut hist = [0f64; 256];
    for &v in px {
        hist[v as usize] += 1.0;
    }
    let total: f64 = hist.iter().sum();
    let sum: f64 = hist.iter().enumerate().map(|(i, c)| i as f64 * c).sum();
    let (mut w0, mut s0) = (0.0, 0.0);
    let (mut best, mut t) = (-1.0, 128u8);
    for i in 0..255 {
        w0 += hist[i];
        s0 += i as f64 * hist[i];
        let w1 = total - w0;
        if w0 == 0.0 || w1 == 0.0 {
            continue;
        }
        let m0 = s0 / w0;
        let m1 = (sum - s0) / w1;
        let between = w0 * w1 * (m0 - m1) * (m0 - m1);
        if between > best {
            best = between;
            t = i as u8;
        }
    }
    // Anti-aliased ink on paper: keep the threshold in a sensible band.
    t.clamp(60, 215)
}

/// 1 = ink.
fn binarize(g: &Gray) -> Vec<u8> {
    let flat = flatten_background(g);
    let t = otsu(&flat);
    flat.iter().map(|&v| (v <= t) as u8).collect()
}

// ---------------------------------------------------------------------------------------------
// Connected components
// ---------------------------------------------------------------------------------------------

fn find(p: &mut [u32], mut i: u32) -> u32 {
    while p[i as usize] != i {
        let g = p[p[i as usize] as usize];
        p[i as usize] = g;
        i = g;
    }
    i
}

fn union(p: &mut [u32], a: u32, b: u32) {
    let (ra, rb) = (find(p, a), find(p, b));
    if ra != rb {
        let (lo, hi) = if ra < rb { (ra, rb) } else { (rb, ra) };
        p[hi as usize] = lo;
    }
}

fn components(bin: &[u8], w: usize, h: usize) -> Vec<Comp> {
    let mut runs: Vec<Run> = Vec::new();
    let mut rows = vec![0usize; h + 1];
    for y in 0..h {
        rows[y] = runs.len();
        let row = &bin[y * w..(y + 1) * w];
        let mut x = 0;
        while x < w {
            if row[x] != 0 {
                let s = x;
                while x < w && row[x] != 0 {
                    x += 1;
                }
                runs.push(Run { y: y as i32, x0: s as i32, x1: x as i32 });
            } else {
                x += 1;
            }
        }
    }
    rows[h] = runs.len();
    let mut parent: Vec<u32> = (0..runs.len() as u32).collect();
    for y in 1..h {
        let (mut i, a1) = (rows[y - 1], rows[y]);
        let (mut j, b1) = (rows[y], rows[y + 1]);
        while i < a1 && j < b1 {
            let (p, c) = (runs[i], runs[j]);
            if p.x0 <= c.x1 && c.x0 <= p.x1 {
                union(&mut parent, i as u32, j as u32);
            }
            if p.x1 < c.x1 {
                i += 1;
            } else {
                j += 1;
            }
        }
    }
    let mut slot = vec![u32::MAX; runs.len()];
    let mut comps: Vec<Comp> = Vec::new();
    for (r, run) in runs.iter().enumerate() {
        let root = find(&mut parent, r as u32) as usize;
        if slot[root] == u32::MAX {
            slot[root] = comps.len() as u32;
            comps.push(Comp { runs: Vec::new(), x0: i32::MAX, y0: i32::MAX, x1: i32::MIN, y1: i32::MIN, area: 0 });
        }
        let c = &mut comps[slot[root] as usize];
        c.x0 = c.x0.min(run.x0);
        c.x1 = c.x1.max(run.x1);
        c.y0 = c.y0.min(run.y);
        c.y1 = c.y1.max(run.y + 1);
        c.area += run.x1 - run.x0;
        c.runs.push(*run);
    }
    comps
}

/// Median height of components that are not specks.
fn typical_height(comps: &[Comp]) -> f32 {
    let mut hs: Vec<f32> = comps.iter().filter(|c| c.area >= 8 && c.h() >= 4).map(|c| c.h() as f32).collect();
    if hs.is_empty() {
        return 10.0;
    }
    median(&mut hs).max(4.0)
}

// ---------------------------------------------------------------------------------------------
// Skew
// ---------------------------------------------------------------------------------------------

/// Angle (radians) of the text lines: they run along y = c + x·tan(angle) (y down).
fn estimate_skew(comps: &[Comp], hmed: f32) -> f32 {
    let pts: Vec<(f32, f32)> = comps
        .iter()
        .filter(|c| (c.h() as f32) >= 0.5 * hmed && (c.h() as f32) <= 2.0 * hmed && (c.w() as f32) <= 3.0 * hmed)
        .map(|c| ((c.x0 + c.x1) as f32 * 0.5, c.y1 as f32))
        .collect();
    if pts.len() < 12 {
        return 0.0;
    }
    let bin = (hmed / 8.0).max(1.0);
    let (ymin, ymax) = pts.iter().fold((f32::MAX, f32::MIN), |a, p| (a.0.min(p.1), a.1.max(p.1)));
    let xmax = pts.iter().fold(0f32, |a, p| a.max(p.0));
    let off = xmax * 0.1 + 2.0;
    let nb = ((ymax - ymin + 2.0 * off) / bin) as usize + 2;
    let mut hist = vec![0u32; nb];
    let mut score = |deg: f32| -> u64 {
        let t = deg.to_radians().tan();
        hist.iter_mut().for_each(|v| *v = 0);
        for &(x, y) in &pts {
            let yy = y - x * t - ymin + off;
            let b = (yy / bin).max(0.0) as usize;
            if b < nb {
                hist[b] += 1;
            }
        }
        hist.iter().map(|&v| v as u64 * v as u64).sum()
    };
    let mut best = (score(0.0), 0.0f32);
    let mut d = -5.0f32;
    while d <= 5.001 {
        let s = score(d);
        if s > best.0 {
            best = (s, d);
        }
        d += 0.2;
    }
    let c = best.1;
    let mut d = c - 0.2;
    while d <= c + 0.2001 {
        let s = score(d);
        if s > best.0 {
            best = (s, d);
        }
        d += 0.02;
    }
    best.1.to_radians()
}

/// Rotate so lines at `angle` become horizontal (bilinear, white fill).
fn rotate(g: &Gray, angle: f32) -> Gray {
    let (w, h) = (g.w, g.h);
    let (cx, cy) = (w as f32 * 0.5, h as f32 * 0.5);
    let (s, c) = angle.sin_cos();
    let mut px = vec![255u8; w * h];
    for y in 0..h {
        let dy = y as f32 + 0.5 - cy;
        for x in 0..w {
            let dx = x as f32 + 0.5 - cx;
            let sx = cx + c * dx - s * dy - 0.5;
            let sy = cy + s * dx + c * dy - 0.5;
            if sx < 0.0 || sy < 0.0 || sx > (w - 1) as f32 || sy > (h - 1) as f32 {
                continue;
            }
            let (x0, y0) = (sx as usize, sy as usize);
            let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
            let (tx, ty) = (sx - x0 as f32, sy - y0 as f32);
            let p = |xx: usize, yy: usize| g.px[yy * w + xx] as f32;
            let top = p(x0, y0) * (1.0 - tx) + p(x1, y0) * tx;
            let bot = p(x0, y1) * (1.0 - tx) + p(x1, y1) * tx;
            px[y * w + x] = (top * (1.0 - ty) + bot * ty + 0.5) as u8;
        }
    }
    Gray { w, h, px }
}

// ---------------------------------------------------------------------------------------------
// Page analysis: components, blocks, lines
// ---------------------------------------------------------------------------------------------

struct PageImage {
    w: usize,
    h: usize,
    comps: Vec<Comp>,
    hmed: f32,
    /// Rotation applied (radians) about the image centre; 0 when none.
    angle: f32,
}

impl PageImage {
    /// Map a point of the deskewed image back to the input image.
    fn to_input(&self, x: f32, y: f32) -> (f32, f32) {
        if self.angle == 0.0 {
            return (x, y);
        }
        let (cx, cy) = (self.w as f32 * 0.5, self.h as f32 * 0.5);
        let (s, c) = self.angle.sin_cos();
        let (dx, dy) = (x - cx, y - cy);
        (cx + c * dx - s * dy, cy + s * dx + c * dy)
    }
}

fn analyse(img: &Gray) -> PageImage {
    let bin = binarize(img);
    let mut comps = components(&bin, img.w, img.h);
    comps.retain(|c| c.area >= 3);
    let hmed = typical_height(&comps);
    let skew = estimate_skew(&comps, hmed);
    let mut angle = 0.0;
    if skew.abs() > 0.08f32.to_radians() {
        let r = rotate(img, skew);
        let bin = binarize(&r);
        comps = components(&bin, r.w, r.h);
        angle = skew;
    }
    let hmed = typical_height(&comps);
    let min_area = (0.01 * hmed * hmed).max(3.0);
    comps.retain(|c| {
        let (w, h) = (c.w() as f32, c.h() as f32);
        // Specks, rules and large pictures are not text.
        c.area as f32 >= min_area && h <= 12.0 * hmed && !(w > 25.0 * hmed && h < 0.4 * hmed)
    });
    PageImage { w: img.w, h: img.h, comps, hmed, angle }
}

/// Split a set of components where a gap of at least `min_gap` runs across it.
fn split_gaps(comps: &[Comp], ids: &[usize], vertical: bool, min_gap: f32) -> Option<Vec<Vec<usize>>> {
    let span = |i: usize| if vertical { (comps[i].x0, comps[i].x1) } else { (comps[i].y0, comps[i].y1) };
    let mut v = ids.to_vec();
    v.sort_by_key(|&i| span(i).0);
    let mut groups: Vec<Vec<usize>> = Vec::new();
    let mut end = i32::MIN;
    for i in v {
        let (a, b) = span(i);
        if groups.is_empty() || (a - end) as f32 >= min_gap {
            groups.push(Vec::new());
        }
        groups.last_mut().unwrap().push(i);
        end = end.max(b);
    }
    (groups.len() > 1).then_some(groups)
}

/// Recursive XY-cut: columns first (wide vertical gaps), then horizontal gaps.
fn xycut(comps: &[Comp], ids: Vec<usize>, hmed: f32, out: &mut Vec<Vec<usize>>, depth: u32) {
    if ids.len() < 2 || depth > 64 {
        out.push(ids);
        return;
    }
    if let Some(parts) = split_gaps(comps, &ids, true, (2.6 * hmed).max(8.0)) {
        for p in parts {
            xycut(comps, p, hmed, out, depth + 1);
        }
        return;
    }
    if let Some(parts) = split_gaps(comps, &ids, false, (0.7 * hmed).max(2.0)) {
        for p in parts {
            xycut(comps, p, hmed, out, depth + 1);
        }
        return;
    }
    out.push(ids);
}

/// Lines of a block: overlapping cores of letter-sized components seed lines; marks join the nearest.
fn block_lines(comps: &[Comp], ids: &[usize], hmed: f32) -> Vec<Vec<usize>> {
    let mut seeds: Vec<(f32, f32, usize)> = Vec::new();
    let mut rest = Vec::new();
    for &i in ids {
        let c = &comps[i];
        let h = c.h() as f32;
        if h >= 0.85 * hmed && h <= 6.0 * hmed {
            seeds.push((c.y0 as f32 + 0.3 * h, c.y1 as f32 - 0.3 * h, i));
        } else {
            rest.push(i);
        }
    }
    seeds.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut bands: Vec<(f32, Vec<usize>)> = Vec::new(); // (core end, members)
    for (a, b, i) in seeds {
        match bands.last_mut() {
            Some(band) if a < band.0 => {
                band.0 = band.0.max(b);
                band.1.push(i);
            }
            _ => bands.push((b, vec![i])),
        }
    }
    let extent = |m: &[usize]| m.iter().fold((i32::MAX, i32::MIN), |e, &i| (e.0.min(comps[i].y0), e.1.max(comps[i].y1)));
    let mut lines: Vec<Vec<usize>> = bands.into_iter().map(|b| b.1).collect();
    // A band lying mostly inside a taller neighbour (a raised asterisk, a superscript) joins it.
    // So does a thin band of marks only (commas under a line without descenders).
    loop {
        let ext: Vec<(i32, i32)> = lines.iter().map(|m| extent(m)).collect();
        let mut heights: Vec<f32> = ext.iter().map(|e| (e.1 - e.0) as f32).collect();
        let typical = median(&mut heights);
        let mut merged = false;
        for k in 0..lines.len() {
            let (a0, a1) = ext[k];
            let ha = (a1 - a0).max(1) as f32;
            let inside = (0..lines.len()).filter(|&o| o != k).find(|&o| {
                let (b0, b1) = ext[o];
                let ov = (a1.min(b1) - a0.max(b0)) as f32;
                (b1 - b0) as f32 > ha && ov >= 0.7 * ha
            });
            let thin = || {
                if ha >= 0.6 * typical {
                    return None;
                }
                (0..lines.len())
                    .filter(|&o| o != k && (ext[o].1 - ext[o].0) as f32 > ha)
                    .map(|o| (o, (ext[o].0.max(a0) - ext[o].1.min(a1)) as f32))
                    .filter(|p| p.1 <= 0.8 * hmed)
                    .min_by(|p, q| p.1.total_cmp(&q.1))
                    .map(|p| p.0)
            };
            let target = inside.or_else(thin);
            if let Some(o) = target {
                let moved = std::mem::take(&mut lines[k]);
                lines[o].extend(moved);
                lines.remove(k);
                merged = true;
                break;
            }
        }
        if !merged {
            break;
        }
    }
    let mut ext: Vec<(i32, i32)> = lines.iter().map(|m| extent(m)).collect();
    for i in rest {
        let c = &comps[i];
        let mut best: Option<(f32, usize)> = None;
        for (k, &(y0, y1)) in ext.iter().enumerate() {
            let ov = (c.y1.min(y1) - c.y0.max(y0)) as f32;
            let score = if ov > 0.0 { -ov } else { (c.cy() - (y0 + y1) as f32 * 0.5).abs() - (y1 - y0) as f32 * 0.5 };
            if best.is_none_or(|b| score < b.0) {
                best = Some((score, k));
            }
        }
        match best {
            Some((s, k)) if s <= 0.8 * hmed => {
                lines[k].push(i);
                ext[k] = (ext[k].0.min(c.y0), ext[k].1.max(c.y1));
            }
            _ => {}
        }
    }
    lines
}

// ---------------------------------------------------------------------------------------------
// Atoms and line metrics
// ---------------------------------------------------------------------------------------------

/// One or more components forming a unit (a glyph with its dot, a colon …).
#[derive(Clone, Debug)]
struct Atom {
    parts: Vec<usize>,
    x0: i32,
    y0: i32,
    x1: i32,
    y1: i32,
}

impl Atom {
    fn w(&self) -> i32 {
        self.x1 - self.x0
    }
    fn h(&self) -> i32 {
        self.y1 - self.y0
    }
    fn cx(&self) -> f32 {
        (self.x0 + self.x1) as f32 * 0.5
    }
}

/// Group components of one line into atoms: a component merges with the larger one it sits
/// above or below, overlapping at least half of its width.
fn make_atoms(comps: &[Comp], ids: &[usize]) -> Vec<Atom> {
    let mut v = ids.to_vec();
    v.sort_by_key(|&i| comps[i].x0);
    let n = v.len();
    let mut hs: Vec<f32> = v.iter().map(|&i| comps[i].h() as f32).collect();
    let hmed = median(&mut hs).max(2.0);
    let mut parent: Vec<u32> = (0..n as u32).collect();
    for a in 0..n {
        let ca = &comps[v[a]];
        let mut best: Option<(f32, usize)> = None;
        for (b, &vb) in v.iter().enumerate() {
            if a == b {
                continue;
            }
            let cb = &comps[vb];
            if cb.x0 >= ca.x1 {
                break;
            }
            if cb.area < ca.area || (cb.area == ca.area && b < a) {
                continue;
            }
            let ovx = (ca.x1.min(cb.x1) - ca.x0.max(cb.x0)) as f32;
            if ovx <= 0.0 {
                continue;
            }
            let frac = ovx / ca.w().min(cb.w()).max(1) as f32;
            if frac < 0.5 {
                continue;
            }
            let ovy = ca.y1.min(cb.y1) - ca.y0.max(cb.y0);
            if ovy > 1 || (-ovy) as f32 > 1.1 * hmed {
                continue;
            }
            if best.is_none_or(|x| frac > x.0) {
                best = Some((frac, b));
            }
        }
        if let Some((_, b)) = best {
            union(&mut parent, a as u32, b as u32);
        }
    }
    let mut slot = vec![usize::MAX; n];
    let mut atoms: Vec<Atom> = Vec::new();
    for k in 0..n {
        let r = find(&mut parent, k as u32) as usize;
        let c = &comps[v[k]];
        if slot[r] == usize::MAX {
            slot[r] = atoms.len();
            atoms.push(Atom { parts: Vec::new(), x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 });
        }
        let a = &mut atoms[slot[r]];
        a.parts.push(v[k]);
        a.x0 = a.x0.min(c.x0);
        a.y0 = a.y0.min(c.y0);
        a.x1 = a.x1.max(c.x1);
        a.y1 = a.y1.max(c.y1);
    }
    atoms.sort_by_key(|a| (a.x0, a.x1));
    atoms
}

#[derive(Clone, Copy, Debug)]
struct Metrics {
    /// Baseline: y = a + b·x.
    a: f32,
    b: f32,
    xh: f32,
    cap: f32,
    desc: f32,
    /// Whether the x-height came from the line itself (both lowercase and taller glyphs seen).
    known: bool,
    /// Typical height above the baseline when only one height class was seen.
    single: f32,
}

impl Metrics {
    fn base(&self, x: f32) -> f32 {
        self.a + self.b * x
    }
    fn em(&self) -> f32 {
        0.5 * (self.cap / 0.70 + self.xh / 0.48)
    }
}

fn line_metrics(atoms: &[Atom]) -> Metrics {
    let mut hs: Vec<f32> = atoms.iter().map(|a| a.h() as f32).collect();
    let hmed = median(&mut hs).max(2.0);
    let mut cand: Vec<(f32, f32)> =
        atoms.iter().filter(|a| a.h() as f32 >= 0.5 * hmed).map(|a| (a.cx(), a.y1 as f32)).collect();
    if cand.is_empty() {
        cand = atoms.iter().map(|a| (a.cx(), a.y1 as f32)).collect();
    }
    // Baseline seed: the bottom shared by most glyphs.
    let tol0 = (0.1 * hmed).max(1.5);
    let mut seed = (0usize, 0f32);
    for p in &cand {
        let k = cand.iter().filter(|q| (q.1 - p.1).abs() <= tol0).count();
        if k > seed.0 || (k == seed.0 && p.1 < seed.1) {
            seed = (k, p.1);
        }
    }
    let (mut a, mut b) = (seed.1, 0.0f32);
    let mut tol = (0.2 * hmed).max(2.0);
    for _ in 0..3 {
        let sel: Vec<(f32, f32)> = cand.iter().copied().filter(|p| (p.1 - (a + b * p.0)).abs() <= tol).collect();
        if sel.is_empty() {
            break;
        }
        let nn = sel.len() as f32;
        let mx = sel.iter().map(|p| p.0).sum::<f32>() / nn;
        let my = sel.iter().map(|p| p.1).sum::<f32>() / nn;
        let sxx: f32 = sel.iter().map(|p| (p.0 - mx) * (p.0 - mx)).sum();
        let sxy: f32 = sel.iter().map(|p| (p.0 - mx) * (p.1 - my)).sum();
        if sel.len() >= 3 && sxx > nn * (3.0 * hmed) * (3.0 * hmed) {
            b = (sxy / sxx).clamp(-0.03, 0.03);
        } else {
            b = 0.0;
        }
        a = my - b * mx;
        tol = (0.12 * hmed).max(1.5);
    }
    let m0 = Metrics { a, b, xh: hmed, cap: hmed * 1.4, desc: hmed * 0.4, known: false, single: hmed };
    // Heights above the baseline of glyphs standing on it.
    let tolb = (0.15 * hmed).max(2.0);
    let on: Vec<f32> = atoms
        .iter()
        .filter(|at| (at.y1 as f32 - m0.base(at.cx())).abs() <= tolb)
        .map(|at| m0.base(at.cx()) - at.y0 as f32)
        .collect();
    let top = {
        let mut s = on.clone();
        s.sort_by(|x, y| x.total_cmp(y));
        s.get(s.len().saturating_sub(1) * 9 / 10).copied().unwrap_or(hmed)
    };
    let mut on: Vec<f32> = on.into_iter().filter(|&v| v >= 0.4 * top).collect();
    on.sort_by(|x, y| x.total_cmp(y));
    let mut m = m0;
    if on.is_empty() {
        return m;
    }
    let n = on.len();
    let mut best: Option<(f32, usize)> = None;
    let pre: Vec<f32> = std::iter::once(0.0).chain(on.iter().scan(0.0, |s, &v| {
        *s += v;
        Some(*s)
    })).collect();
    let pre2: Vec<f32> = std::iter::once(0.0).chain(on.iter().scan(0.0, |s, &v| {
        *s += v * v;
        Some(*s)
    })).collect();
    for k in 1..n {
        let sse = |lo: usize, hi: usize| {
            let c = (hi - lo) as f32;
            let s = pre[hi] - pre[lo];
            pre2[hi] - pre2[lo] - s * s / c
        };
        let e = sse(0, k) + sse(k, n);
        if best.is_none_or(|b| e < b.0) {
            best = Some((e, k));
        }
    }
    let single = on[n / 2];
    m.single = single;
    if let Some((_, k)) = best {
        let lo = on[k / 2];
        let hi = on[k + (n - k) / 2];
        let ratio = hi / lo.max(1.0);
        if (1.18..=2.1).contains(&ratio) {
            m.xh = lo;
            m.cap = hi;
            m.known = true;
        }
    }
    if !m.known {
        m.xh = single;
        m.cap = single * 1.4;
    }
    // Descender depth.
    let mut d: Vec<f32> = atoms
        .iter()
        .filter(|at| at.h() as f32 >= 0.5 * hmed)
        .map(|at| at.y1 as f32 - m.base(at.cx()))
        .filter(|&v| v > 0.2 * m.xh)
        .collect();
    m.desc = if d.is_empty() { 0.42 * m.xh } else { median(&mut d) };
    m
}

// ---------------------------------------------------------------------------------------------
// Features and the classifier
// ---------------------------------------------------------------------------------------------

const G: usize = 16;
const NF: usize = G * G;
/// Weights of the geometric features: top and bottom relative to the baseline, width (x-heights).
const WGEO: [f32; 3] = [60.0, 60.0, 30.0];

#[derive(Clone)]
struct Feat {
    fine: [f32; NF],
    coarse: [f32; 16],
    geo: [f32; 3],
}

fn splat(g: &mut [f32; NF], x0: f32, x1: f32, y0: f32, y1: f32) {
    let cy0 = (y0.floor() as i32).max(0);
    let cy1 = (y1.ceil() as i32).min(G as i32);
    let cx0 = (x0.floor() as i32).max(0);
    let cx1 = (x1.ceil() as i32).min(G as i32);
    for cy in cy0..cy1 {
        let fy = y1.min(cy as f32 + 1.0) - y0.max(cy as f32);
        if fy <= 0.0 {
            continue;
        }
        for cx in cx0..cx1 {
            let fx = x1.min(cx as f32 + 1.0) - x0.max(cx as f32);
            if fx > 0.0 {
                g[cy as usize * G + cx as usize] += fx * fy;
            }
        }
    }
}

fn runs_bbox(runs: &[Run]) -> Option<[i32; 4]> {
    if runs.is_empty() {
        return None;
    }
    let mut b = [i32::MAX, i32::MAX, i32::MIN, i32::MIN];
    for r in runs {
        b[0] = b[0].min(r.x0);
        b[1] = b[1].min(r.y);
        b[2] = b[2].max(r.x1);
        b[3] = b[3].max(r.y + 1);
    }
    Some(b)
}

/// Density grid (aspect preserved, centred) plus position and size relative to the line.
fn feature(runs: &[Run], m: &Metrics) -> Option<(Feat, [i32; 4])> {
    let bb = runs_bbox(runs)?;
    let (w, h) = ((bb[2] - bb[0]) as f32, (bb[3] - bb[1]) as f32);
    // Small marks are not magnified to the full grid, so a pixel more or less matters little.
    let s = G as f32 / w.max(h).max(0.6 * m.xh);
    let ox = (G as f32 - w * s) * 0.5;
    let oy = (G as f32 - h * s) * 0.5;
    let mut fine = [0f32; NF];
    for r in runs {
        let gy0 = oy + (r.y - bb[1]) as f32 * s;
        let gx0 = ox + (r.x0 - bb[0]) as f32 * s;
        let gx1 = ox + (r.x1 - bb[0]) as f32 * s;
        splat(&mut fine, gx0, gx1, gy0, gy0 + s);
    }
    for v in fine.iter_mut() {
        *v = v.min(1.0);
    }
    // Light smoothing: a one-pixel shift of a stroke should cost little.
    let mut tmp = [0f32; NF];
    for y in 0..G {
        for x in 0..G {
            let l = fine[y * G + x.saturating_sub(1)];
            let r = fine[y * G + (x + 1).min(G - 1)];
            tmp[y * G + x] = 0.25 * l + 0.5 * fine[y * G + x] + 0.25 * r;
        }
    }
    for y in 0..G {
        for x in 0..G {
            let u = tmp[y.saturating_sub(1) * G + x];
            let d = tmp[(y + 1).min(G - 1) * G + x];
            fine[y * G + x] = 0.25 * u + 0.5 * tmp[y * G + x] + 0.25 * d;
        }
    }
    let mut coarse = [0f32; 16];
    for cy in 0..G {
        for cx in 0..G {
            coarse[(cy / 4) * 4 + cx / 4] += fine[cy * G + cx] * 0.25;
        }
    }
    let base = m.base((bb[0] + bb[2]) as f32 * 0.5);
    let xh = m.xh.max(1.0);
    let geo = [(base - bb[1] as f32) / xh, (base - bb[3] as f32) / xh, w / xh];
    Some((Feat { fine, coarse, geo }, bb))
}

struct Proto {
    label: u16,
    fine: [f32; NF],
    coarse: [f32; 16],
    geo: [f32; 3],
}

struct Classifier {
    labels: Vec<String>,
    protos: Vec<Proto>,
    /// Widest prototype in x-heights.
    max_wid: f32,
}

fn geo_d(a: &[f32; 3], b: &[f32; 3]) -> f32 {
    (0..3).map(|i| WGEO[i] * (a[i] - b[i]) * (a[i] - b[i])).sum()
}

impl Classifier {
    /// Width (x-heights) of the prototype of `label` nearest to `f`.
    fn width_of(&self, label: u16, f: &Feat) -> f32 {
        self.protos
            .iter()
            .filter(|p| p.label == label)
            .map(|p| {
                let d: f32 = p.coarse.iter().zip(f.coarse.iter()).map(|(a, b)| (a - b) * (a - b)).sum::<f32>() + geo_d(&p.geo, &f.geo);
                (d, p.geo[2])
            })
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .map_or(f.geo[2], |p| p.1)
    }

    /// Best distinct labels with their distances, nearest first.
    fn search(&self, f: &Feat) -> Vec<(u16, f32)> {
        let mut coarse: Vec<(f32, u32)> = self
            .protos
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let mut d = geo_d(&p.geo, &f.geo);
                for k in 0..16 {
                    let t = p.coarse[k] - f.coarse[k];
                    d += t * t;
                }
                (d, i as u32)
            })
            .collect();
        let k = 40.min(coarse.len());
        if k == 0 {
            return Vec::new();
        }
        if k < coarse.len() {
            coarse.select_nth_unstable_by(k - 1, |a, b| a.0.total_cmp(&b.0));
            coarse.truncate(k);
        }
        let mut fine: Vec<(f32, u16)> = coarse
            .iter()
            .map(|&(_, i)| {
                let p = &self.protos[i as usize];
                let mut d = geo_d(&p.geo, &f.geo);
                for (a, b) in p.fine.iter().zip(f.fine.iter()) {
                    let t = a - b;
                    d += t * t;
                }
                (d, p.label)
            })
            .collect();
        fine.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut out: Vec<(u16, f32)> = Vec::new();
        for (d, l) in fine {
            if !out.iter().any(|o| o.0 == l) {
                out.push((l, d));
                if out.len() == 4 {
                    break;
                }
            }
        }
        out
    }
}

static MODEL: OnceLock<Classifier> = OnceLock::new();

fn classifier() -> &'static Classifier {
    MODEL.get_or_init(train)
}

// ---------------------------------------------------------------------------------------------
// Building and rendering text pages (training, tests)
// ---------------------------------------------------------------------------------------------

/// One line of text to place on a generated page: baseline `y` measured from the top (points).
struct TextRun<'a> {
    font: &'a str,
    size: f64,
    x: f64,
    y: f64,
    text: &'a str,
}

fn build_pdf(runs: &[TextRun], w: f64, h: f64) -> Vec<u8> {
    let mut m = crate::edit::empty_model();
    let mut fonts: Vec<&str> = Vec::new();
    let mut cs = String::new();
    for r in runs {
        let fi = match fonts.iter().position(|f| *f == r.font) {
            Some(i) => i,
            None => {
                fonts.push(r.font);
                fonts.len() - 1
            }
        };
        cs.push_str(&format!(
            "BT /F{} {} Tf {} {} Td {} Tj ET\n",
            fi + 1,
            n(r.size),
            n(r.x),
            n(h - r.y),
            lit(&winansi(r.text))
        ));
    }
    let mut fd = Dict::new();
    for (i, f) in fonts.iter().enumerate() {
        fd.set(
            &format!("F{}", i + 1),
            Dict::new()
                .with("Type", name("Font"))
                .with("Subtype", name("Type1"))
                .with("BaseFont", name(f))
                .with("Encoding", name("WinAnsiEncoding")),
        );
    }
    let content = m.add(flate_stream(Dict::new(), cs.as_bytes()));
    let page = m.add(
        Dict::new()
            .with("Type", name("Page"))
            .with("MediaBox", nums(&[0.0, 0.0, w, h]))
            .with("Resources", Dict::new().with("Font", fd))
            .with("Contents", Obj::Ref(content)),
    );
    m.pages.push(page);
    m.sync_pages();
    m.write()
}

fn render_gray(page: &Page<'_>, scale: f64) -> Gray {
    let settings = InterpreterSettings { render_content: RenderContent::PAGE, ..Default::default() };
    let cache = RenderCache::new();
    let pix = hayro::render(
        page,
        &cache,
        &settings,
        &RenderSettings::default(),
        &PixmapSettings { x_scale: scale as f32, y_scale: scale as f32, bg_color: WHITE },
    );
    gray_from_rgba(pix.width() as usize, pix.height() as usize, pix.data_as_u8_slice())
}

/// A glyph of a generated page in pixels: character, advance range and baseline.
struct GtChar {
    c: char,
    x0: f32,
    x1: f32,
    base: f32,
    size: f32,
}

fn page_chars(page: &Page<'_>, scale: f64) -> Vec<GtChar> {
    crate::text::page_glyphs(page)
        .into_iter()
        .filter_map(|g| {
            let c = g.text.chars().next()?;
            let s = scale as f32;
            Some(GtChar {
                c,
                x0: g.ox as f32 * s,
                x1: (g.ox + g.adv) as f32 * s,
                base: g.oy as f32 * s,
                size: g.size as f32 * s,
            })
        })
        .collect()
}

// ---------------------------------------------------------------------------------------------
// Training
// ---------------------------------------------------------------------------------------------

const TRAIN_FONTS: [&str; 12] = [
    "Helvetica",
    "Helvetica-Bold",
    "Helvetica-Oblique",
    "Helvetica-BoldOblique",
    "Times-Roman",
    "Times-Bold",
    "Times-Italic",
    "Times-BoldItalic",
    "Courier",
    "Courier-Bold",
    "Courier-Oblique",
    "Courier-BoldOblique",
];

const CORPUS: [&str; 6] = [
    "The quick brown fox jumps over the lazy dog; it is 1234567890 (yes).",
    "PACK MY BOX WITH FIVE DOZEN LIQUOR JUGS! Sphinx of black quartz, judge vow?",
    "\"Quoted\" & 'single' marks: $45.99, 12% off, mail@site #7 [a+b]*c=d/e-f.",
    "Waltz, bad nymph, for quick jigs vex. Fluffy waffles fit; office affairs In If.",
    "How vexingly quick daft zebras jump! Glib jocks quiz nymph to vex a dwarf.",
    "Kq Zv Jw Qy Xm: GHIJKLMNOPQRSTUVWXYZ 0O 1lI 5S 8B 2Z; 3/4 = 0.75 & 6*8 = 48",
];

/// Pixels per em of the training renders.
const TRAIN_EMS: [f64; 3] = [24.0, 34.0, 50.0];

fn train() -> Classifier {
    let size = 10.0;
    let pitch = 12.5;
    let mut runs = Vec::new();
    let mut y = 14.0;
    for f in TRAIN_FONTS {
        for t in CORPUS {
            runs.push(TextRun { font: f, size, x: 6.0, y, text: t });
            y += pitch;
        }
    }
    let bytes = build_pdf(&runs, 490.0, y);
    let pdf = Pdf::new(bytes).expect("training page");
    let page = &pdf.pages()[0];

    // (label, sum of features, count) per label, font and size.
    let mut labels: Vec<String> = Vec::new();
    let mut acc: Vec<(u16, usize, Box<[f32; NF]>, [f32; 16], [f32; 3], f32)> = Vec::new();
    let mut key: std::collections::HashMap<(u16, usize), usize> = std::collections::HashMap::new();
    for (si, &em) in TRAIN_EMS.iter().enumerate() {
        let scale = em / size;
        let img = render_gray(page, scale);
        let bin = binarize(&img);
        let mut comps = components(&bin, img.w, img.h);
        comps.retain(|c| c.area >= 2);
        let chars = page_chars(page, scale);
        // Lines by baseline.
        let mut lines: Vec<(f32, f32, Vec<&GtChar>)> = Vec::new();
        for c in &chars {
            match lines.last_mut() {
                Some(l) if (l.0 - c.base).abs() < 0.5 => l.2.push(c),
                _ => lines.push((c.base, c.size, vec![c])),
            }
        }
        let mut by_line: Vec<Vec<usize>> = vec![Vec::new(); lines.len()];
        for (i, c) in comps.iter().enumerate() {
            let cy = c.cy();
            if let Some(k) = lines.iter().position(|l| cy > l.0 - 0.9 * l.1 && cy < l.0 + 0.33 * l.1) {
                by_line[k].push(i);
            }
        }
        for (li, (_, em_px, gt)) in lines.iter().enumerate() {
            let font = li / CORPUS.len();
            let atoms = make_atoms(&comps, &by_line[li]);
            let m = line_metrics(&atoms);
            if !m.known {
                continue;
            }
            let gt: Vec<&GtChar> = gt.iter().copied().filter(|c| !c.c.is_whitespace()).collect();
            // Link atoms and characters, then take linked groups as samples.
            let na = atoms.len();
            let mut parent: Vec<u32> = (0..(na + gt.len()) as u32).collect();
            let mut has_atom = vec![false; gt.len()];
            for (ai, a) in atoms.iter().enumerate() {
                let cx = a.cx();
                let k = gt.iter().position(|c| cx >= c.x0 && cx < c.x1).or_else(|| {
                    gt.iter()
                        .enumerate()
                        .map(|(k, c)| (k, (cx - (c.x0 + c.x1) * 0.5).abs()))
                        .filter(|p| p.1 < 0.5 * em_px)
                        .min_by(|a, b| a.1.total_cmp(&b.1))
                        .map(|p| p.0)
                });
                if let Some(k) = k {
                    union(&mut parent, ai as u32, (na + k) as u32);
                    has_atom[k] = true;
                }
            }
            // A character without an atom of its own is part of a wider one (touching glyphs).
            for (k, c) in gt.iter().enumerate() {
                if has_atom[k] {
                    continue;
                }
                let cx = (c.x0 + c.x1) * 0.5;
                for (ai, a) in atoms.iter().enumerate() {
                    if (a.x0 as f32) <= cx && cx < a.x1 as f32 && a.h() as f32 > 0.3 * m.xh {
                        union(&mut parent, ai as u32, (na + k) as u32);
                    }
                }
            }
            let mut groups: std::collections::BTreeMap<u32, (Vec<usize>, Vec<usize>)> = Default::default();
            for ai in 0..na {
                let r = find(&mut parent, ai as u32);
                groups.entry(r).or_default().0.push(ai);
            }
            for k in 0..gt.len() {
                let r = find(&mut parent, (na + k) as u32);
                groups.entry(r).or_default().1.push(k);
            }
            for (_, (ga, gc)) in groups {
                // Several characters form one sample only when their ink is one atom, and only for
                // the overhanging f (other touching glyphs are cut apart when reading).
                if ga.is_empty() || gc.is_empty() || gc.len() > 3 {
                    continue;
                }
                if gc.len() > 1 && (ga.len() > 1 || !gc.iter().any(|&k| gt[k].c == 'f')) {
                    continue;
                }
                if gc.windows(2).any(|w| w[1] != w[0] + 1) {
                    continue;
                }
                let label: String = gc.iter().map(|&k| gt[k].c).collect();
                let runs: Vec<Run> =
                    ga.iter().flat_map(|&ai| atoms[ai].parts.iter().flat_map(|&p| comps[p].runs.iter().copied())).collect();
                let Some((f, _)) = feature(&runs, &m) else { continue };
                let li = match labels.iter().position(|l| *l == label) {
                    Some(i) => i,
                    None => {
                        labels.push(label);
                        labels.len() - 1
                    }
                } as u16;
                let slot = *key.entry((li, font * TRAIN_EMS.len() + si)).or_insert_with(|| {
                    acc.push((li, 0, Box::new([0.0; NF]), [0.0; 16], [0.0; 3], 0.0));
                    acc.len() - 1
                });
                let e = &mut acc[slot];
                e.1 += 1;
                for i in 0..NF {
                    e.2[i] += f.fine[i];
                }
                for i in 0..16 {
                    e.3[i] += f.coarse[i];
                }
                for i in 0..3 {
                    e.4[i] += f.geo[i];
                }
                e.5 = e.5.max(f.geo[2]);
            }
        }
    }
    let mut max_wid = 0f32;
    let protos = acc
        .into_iter()
        .map(|(label, count, fine, coarse, geo, wmax)| {
            let k = 1.0 / count as f32;
            max_wid = max_wid.max(wmax);
            let mut p = Proto { label, fine: [0.0; NF], coarse: [0.0; 16], geo: [0.0; 3] };
            for i in 0..NF {
                p.fine[i] = fine[i] * k;
            }
            for i in 0..16 {
                p.coarse[i] = coarse[i] * k;
            }
            for i in 0..3 {
                p.geo[i] = geo[i] * k;
            }
            p
        })
        .collect();
    Classifier { labels, protos, max_wid: max_wid.max(1.0) }
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

/// A piece of a word: a whole atom, or a column range of one when it was cut.
#[derive(Clone, Copy)]
struct Piece {
    atom: usize,
    cx0: i32,
    cx1: i32,
    first: bool,
    last: bool,
}

/// A recognised glyph (or ligature-like group) of a word.
#[derive(Clone, Debug)]
struct Glyph {
    text: String,
    alts: Vec<(String, f32)>,
    d: f32,
    bb: [i32; 4],
}

const PEN_SEG: f32 = 2.0;
const PEN_CUT: f32 = 3.0;
const PEN_GROUP: f32 = 3.0;
/// Touching glyphs read as one multi-character prototype only when it matches this closely.
const MULTI_MAX: f32 = 3.0;
const PEN_NOISE: f32 = 9.0;
const MAX_PIECES: usize = 10;
/// Atoms matching a prototype closer than this are never cut.
const CUT_IF: f32 = 8.0;

/// Column positions inside a wide atom where touching glyphs may be separated.
fn cut_candidates(a: &Atom, comps: &[Comp], xh: f32) -> Vec<i32> {
    let w = a.w() as usize;
    let mut proj = vec![0i32; w];
    for &p in &a.parts {
        for r in &comps[p].runs {
            for x in r.x0..r.x1 {
                proj[(x - a.x0) as usize] += 1;
            }
        }
    }
    let margin = ((0.2 * xh) as usize).max(2);
    let thr = (0.3 * xh).max(2.0) as i32;
    let mut cand: Vec<(i32, usize)> = Vec::new();
    if w > 2 * margin {
        for x in margin..w - margin {
            if proj[x] <= thr && proj[x] <= proj[x - 1] && proj[x] <= proj[x + 1] {
                cand.push((proj[x], x));
            }
        }
    }
    cand.sort();
    let gap = ((0.2 * xh) as usize).max(2);
    let mut kept: Vec<usize> = Vec::new();
    for (_, x) in cand {
        if kept.iter().all(|&k| k.abs_diff(x) >= gap) {
            kept.push(x);
            if kept.len() == 6 {
                break;
            }
        }
    }
    kept.sort();
    kept.into_iter().map(|x| a.x0 + x as i32).collect()
}

fn piece_runs(pieces: &[Piece], atoms: &[&Atom], comps: &[Comp], out: &mut Vec<Run>) {
    out.clear();
    for p in pieces {
        for &ci in &atoms[p.atom].parts {
            for r in &comps[ci].runs {
                let (x0, x1) = (r.x0.max(p.cx0), r.x1.min(p.cx1));
                if x0 < x1 {
                    out.push(Run { y: r.y, x0, x1 });
                }
            }
        }
    }
}

/// Segment and classify one word.
fn read_word(atoms: &[&Atom], comps: &[Comp], m: &Metrics, clf: &Classifier) -> Vec<Glyph> {
    let xh = m.xh.max(1.0);
    let mut pieces: Vec<Piece> = Vec::new();
    let mut runs = Vec::new();
    for (ai, a) in atoms.iter().enumerate() {
        // Only wide atoms that match no glyph well are cut (touching glyphs).
        let mut cut = a.w() as f32 > 0.8 * xh;
        if cut {
            let whole = [Piece { atom: ai, cx0: a.x0, cx1: a.x1, first: true, last: true }];
            piece_runs(&whole, atoms, comps, &mut runs);
            if let Some((f, _)) = feature(&runs, m) {
                let found = clf.search(&f);
                let admissible = found.iter().find(|&&(l, d)| clf.labels[l as usize].chars().count() == 1 || d < MULTI_MAX);
                // Cut when nothing matches well, or the match is clearly narrower than the atom.
                cut = admissible.is_none_or(|b| b.1 > CUT_IF || f.geo[2] > 1.2 * clf.width_of(b.0, &f) + 0.1);
            }
        }
        let cuts = if cut { cut_candidates(a, comps, xh) } else { Vec::new() };
        let mut bounds = vec![a.x0];
        bounds.extend(cuts);
        bounds.push(a.x1);
        let nb = bounds.len() - 1;
        for k in 0..nb {
            pieces.push(Piece { atom: ai, cx0: bounds[k], cx1: bounds[k + 1], first: k == 0, last: k + 1 == nb });
        }
    }
    let n = pieces.len();
    let mut best = vec![f32::INFINITY; n + 1];
    let mut back: Vec<(usize, Option<Glyph>)> = vec![(0, None); n + 1];
    best[0] = 0.0;
    let max_w = clf.max_wid * xh * 1.2;
    for j in 1..=n {
        for i in (j.saturating_sub(MAX_PIECES)..j).rev() {
            if !best[i].is_finite() {
                continue;
            }
            let seg = &pieces[i..j];
            let n_atoms = 1 + seg.windows(2).filter(|w| w[1].atom != w[0].atom).count();
            if n_atoms > 3 {
                break;
            }
            let x0 = seg.iter().map(|p| p.cx0).min().unwrap_or(0);
            let x1 = seg.iter().map(|p| p.cx1).max().unwrap_or(0);
            if (x1 - x0) as f32 > max_w && j - i > 1 {
                continue;
            }
            // Separate atoms only group when close together.
            let mut ok = true;
            let mut end = seg[0].cx1;
            for p in &seg[1..] {
                if p.first && (p.cx0 - end) as f32 > 0.6 * xh {
                    ok = false;
                    break;
                }
                end = end.max(p.cx1);
            }
            if !ok {
                continue;
            }
            // Noise: a small whole atom may be dropped.
            if j - i == 1 && seg[0].first && seg[0].last {
                let a = atoms[seg[0].atom];
                if (a.w().max(a.h()) as f32) < 0.45 * xh {
                    let c = best[i] + PEN_NOISE;
                    if c < best[j] {
                        best[j] = c;
                        back[j] = (i, None);
                    }
                }
            }
            piece_runs(seg, atoms, comps, &mut runs);
            let Some((f, bb)) = feature(&runs, m) else { continue };
            let mut found = clf.search(&f);
            // Separate atoms never form a group of characters; touching ones only on a close match.
            found.retain(|&(l, d)| clf.labels[l as usize].chars().count() == 1 || (n_atoms == 1 && d < MULTI_MAX));
            let Some(&(l, d)) = found.first() else { continue };
            let mut c = best[i] + d + PEN_SEG + PEN_GROUP * (n_atoms - 1) as f32;
            if !seg[seg.len() - 1].last {
                c += PEN_CUT;
            }
            if c < best[j] {
                best[j] = c;
                let alts = found.iter().map(|&(l, d)| (clf.labels[l as usize].clone(), d)).collect();
                back[j] = (i, Some(Glyph { text: clf.labels[l as usize].clone(), alts, d, bb }));
            }
        }
    }
    let mut out = Vec::new();
    let mut j = n;
    while j > 0 {
        let (i, g) = back[j].clone();
        if let Some(g) = g {
            out.push(g);
        }
        if i >= j {
            break;
        }
        j = i;
    }
    out.reverse();
    out
}

fn is_bar(s: &str) -> bool {
    s == "l" || s == "I" || s == "|"
}

/// Context fixes inside a word.
fn fix_word(gl: &mut Vec<Glyph>, m: &Metrics) {
    let xh = m.xh.max(1.0);
    // Two close ticks are a double quote.
    let mut k = 0;
    while k + 1 < gl.len() {
        if gl[k].text == "'" && gl[k + 1].text == "'" && ((gl[k + 1].bb[0] - gl[k].bb[2]) as f32) < 0.45 * xh {
            let b = gl[k + 1].bb;
            gl[k].text = "\"".into();
            gl[k].bb = [gl[k].bb[0], gl[k].bb[1].min(b[1]), b[2], gl[k].bb[3].max(b[3])];
            gl.remove(k + 1);
        }
        k += 1;
    }
    let single = |g: &Glyph| g.text.chars().count() == 1;
    let close = |g: &Glyph, pred: &dyn Fn(&str) -> bool| -> Option<String> {
        g.alts.iter().find(|(t, d)| pred(t) && *d <= g.d * 1.6 + 2.0).map(|(t, _)| t.clone())
    };
    let is_digit = |t: &str| t.len() == 1 && t.chars().all(|c| c.is_ascii_digit());
    let is_letter = |t: &str| t.len() == 1 && t.chars().all(|c| c.is_ascii_alphabetic());
    // Only glyphs without a close look-alike of the other kind set the word's kind.
    let letters = gl.iter().filter(|g| is_letter(&g.text) && !is_bar(&g.text) && close(g, &is_digit).is_none()).count();
    let digits = gl.iter().filter(|g| is_digit(&g.text) && close(g, &is_letter).is_none()).count();
    // Letters among digits and digits among letters.
    for g in gl.iter_mut() {
        if !single(g) {
            continue;
        }
        let c = g.text.chars().next().unwrap_or(' ');
        if digits >= 1 && digits >= letters && c.is_ascii_alphabetic() {
            if let Some(t) = close(g, &is_digit) {
                g.text = t;
            }
        } else if letters >= 1 && letters > digits && c.is_ascii_digit() {
            if let Some(t) = close(g, &is_letter) {
                g.text = t;
            }
        }
    }
    // Letter case from height for glyphs that differ only in size.
    let mid = 0.5 * (1.0 + m.cap / xh);
    for g in gl.iter_mut() {
        if !single(g) {
            continue;
        }
        let c = g.text.chars().next().unwrap_or(' ');
        if "cosvwxzCOSVWXZ".contains(c) {
            let h = (m.base((g.bb[0] + g.bb[2]) as f32 * 0.5) - g.bb[1] as f32) / xh;
            g.text = if h > mid { c.to_ascii_uppercase() } else { c.to_ascii_lowercase() }.to_string();
        }
    }
    // l / I: identical bars in some faces; decide from the neighbours.
    let n = gl.len();
    let up = gl.iter().filter(|g| single(g) && g.text.chars().all(|c| c.is_ascii_uppercase()) && !is_bar(&g.text)).count();
    let low = gl.iter().filter(|g| single(g) && g.text.chars().all(|c| c.is_ascii_lowercase()) && !is_bar(&g.text)).count();
    for k in 0..n {
        if !(gl[k].text == "l" || gl[k].text == "I") {
            continue;
        }
        let other = if gl[k].text == "l" { "I" } else { "l" };
        let ambiguous = gl[k].alts.iter().any(|(t, d)| t == other && *d <= gl[k].d * 1.5 + 2.0);
        if !ambiguous {
            continue;
        }
        let first_letter = gl[..k].iter().all(|g| !g.text.chars().any(|c| c.is_ascii_alphanumeric()));
        let next = gl.get(k + 1).and_then(|g| g.text.chars().next());
        let t = if up > 0 && low == 0 {
            "I"
        } else if first_letter {
            match next {
                Some(c) if c.is_ascii_lowercase() => {
                    if "aeiouy".contains(c) {
                        "l"
                    } else {
                        "I"
                    }
                }
                Some(c) if c.is_ascii_alphabetic() => "I",
                Some('l') | Some('I') => "I",
                _ => {
                    if low == 0 {
                        "I"
                    } else {
                        "l"
                    }
                }
            }
        } else {
            "l"
        };
        gl[k].text = t.to_string();
    }
}

/// Otsu split of a line's gaps (x-height units): the word gap threshold, if the gaps are bimodal.
fn gap_threshold(gaps: &[f32]) -> Option<f32> {
    if gaps.len() < 5 {
        return None;
    }
    let mut g = gaps.to_vec();
    g.sort_by(|a, b| a.total_cmp(b));
    let n = g.len();
    let total: f32 = g.iter().sum();
    let mut s = 0.0;
    let mut best: Option<(f32, usize)> = None;
    for k in 1..n {
        s += g[k - 1];
        let (w0, w1) = (k as f32, (n - k) as f32);
        let (m0, m1) = (s / w0, (total - s) / w1);
        let between = w0 * w1 * (m1 - m0) * (m1 - m0);
        if g[k] > g[k - 1] && best.is_none_or(|b| between > b.0) {
            best = Some((between, k));
        }
    }
    let (_, k) = best?;
    let lo_max = g[k - 1];
    let hi_min = g[k];
    let m0 = g[..k].iter().sum::<f32>() / k as f32;
    let m1 = g[k..].iter().sum::<f32>() / (n - k) as f32;
    let t = 0.5 * (lo_max + hi_min);
    (m1 >= 2.0 * m0.max(0.08) && hi_min >= 1.25 * lo_max.max(0.08) && t >= 0.25 && t <= 2.5).then_some(t)
}

/// Slant of a line's glyphs (italic), as the shear t in x' = x + (y - baseline)·t that makes
/// strokes most upright; 0 for upright text.
fn line_slant(atoms: &[Atom], comps: &[Comp], m: &Metrics) -> f32 {
    let (x0, x1) = atoms.iter().fold((i32::MAX, i32::MIN), |e, a| (e.0.min(a.x0), e.1.max(a.x1)));
    if atoms.len() < 4 || x1 <= x0 {
        return 0.0;
    }
    let pad = (2.0 * m.cap) as i32 + 2;
    let width = (x1 - x0 + 2 * pad) as usize;
    let mut hist = vec![0u32; width];
    let mut score = |t: f32| -> u64 {
        hist.iter_mut().for_each(|v| *v = 0);
        for a in atoms {
            for &p in &a.parts {
                for r in &comps[p].runs {
                    let sh = (r.y as f32 - m.base((r.x0 + r.x1) as f32 * 0.5)) * t;
                    let a0 = ((r.x0 - x0 + pad) as f32 + sh).max(0.0) as usize;
                    let a1 = (((r.x1 - x0 + pad) as f32 + sh).max(0.0) as usize).min(width);
                    for v in &mut hist[a0.min(width)..a1] {
                        *v += 1;
                    }
                }
            }
        }
        hist.iter().map(|&v| v as u64 * v as u64).sum()
    };
    let upright = score(0.0);
    let mut best = (upright, 0.0);
    for k in 1..=8 {
        let t = k as f32 * 0.05;
        let s = score(t);
        if s > best.0 {
            best = (s, t);
        }
    }
    // Only a clear gain counts as italic.
    if best.0 as f64 > upright as f64 * 1.08 {
        best.1
    } else {
        0.0
    }
}

struct LineWork {
    atoms: Vec<Atom>,
    m: Metrics,
    gaps: Vec<f32>,
}

/// How Korean is read.
#[derive(Clone, Copy)]
struct Korean {
    model: &'static hangul::Model,
    hanja: bool,
    /// The page is said to be Korean: a line needs less to be read so.
    force: bool,
}

/// The mean distance of characters above which a line is not taken for Korean.
const NOT_KOREAN: f32 = 420.0;

fn read_page(page: &PageImage, clf: &Classifier, ko: Option<Korean>) -> Vec<Line> {
    let comps = &page.comps;
    let mut blocks = Vec::new();
    xycut(comps, (0..comps.len()).collect(), page.hmed, &mut blocks, 0);
    let mut work: Vec<LineWork> = Vec::new();
    for b in &blocks {
        for ids in block_lines(comps, b, page.hmed) {
            let atoms = make_atoms(comps, &ids);
            if atoms.is_empty() {
                continue;
            }
            let m = line_metrics(&atoms);
            work.push(LineWork { atoms, m, gaps: Vec::new() });
        }
    }
    // Lines without both lowercase and tall glyphs take their scale from known neighbours.
    let mut ratios: Vec<f32> = work.iter().filter(|l| l.m.known).map(|l| l.m.cap / l.m.xh).collect();
    let ratio = if ratios.is_empty() { 1.4 } else { median(&mut ratios) };
    let known: Vec<(f32, f32, f32)> =
        work.iter().filter(|l| l.m.known).map(|l| (l.m.a, l.m.xh, l.m.cap)).collect();
    for l in work.iter_mut().filter(|l| !l.m.known) {
        let v = l.m.single;
        let near = known.iter().min_by(|p, q| (p.0 - l.m.a).abs().total_cmp(&(q.0 - l.m.a).abs()));
        let is_xh = match near {
            Some(&(_, xh, cap)) => (v - xh).abs() < (v - cap).abs(),
            None => false,
        };
        if is_xh {
            l.m.xh = v;
            l.m.cap = v * ratio;
        } else {
            l.m.cap = v;
            l.m.xh = v / ratio;
        }
        l.m.desc = l.m.desc.max(0.3 * l.m.xh).min(0.6 * l.m.xh);
    }
    // Word gaps: per line when clearly bimodal, else the page's typical threshold.
    let mut thresholds: Vec<f32> = Vec::new();
    let mut line_thr: Vec<Option<f32>> = Vec::new();
    for l in work.iter_mut() {
        let xh = l.m.xh.max(1.0);
        // Gaps are measured with italic slant removed, so overhangs do not close word spaces.
        let t = line_slant(&l.atoms, comps, &l.m);
        let mut end = f32::MIN;
        for a in &l.atoms {
            let (mut s0, mut s1) = (f32::MAX, f32::MIN);
            if t == 0.0 {
                (s0, s1) = (a.x0 as f32, a.x1 as f32);
            } else {
                for &p in &a.parts {
                    for r in &comps[p].runs {
                        let sh = (r.y as f32 - l.m.base(a.cx())) * t;
                        s0 = s0.min(r.x0 as f32 + sh);
                        s1 = s1.max(r.x1 as f32 + sh);
                    }
                }
            }
            if end != f32::MIN {
                l.gaps.push((s0 - end).max(0.0) / xh);
            }
            end = end.max(s1);
        }
        let t = gap_threshold(&l.gaps);
        if let Some(t) = t {
            thresholds.push(t);
        }
        line_thr.push(t);
    }
    let page_thr = if thresholds.is_empty() { 0.5 } else { median(&mut thresholds) };

    let mut out = Vec::new();
    for (li, l) in work.iter().enumerate() {
        let thr = line_thr[li].unwrap_or(page_thr);
        let m = &l.m;
        let mut words: Vec<Vec<&Atom>> = Vec::new();
        for (k, a) in l.atoms.iter().enumerate() {
            if k == 0 || l.gaps[k - 1] > thr {
                words.push(Vec::new());
            }
            words.last_mut().unwrap().push(a);
        }
        let mut read: Vec<(String, f32, f32)> = Vec::new();
        let kl = ko.and_then(|o| Some(hangul::read_line(o.model, &l.atoms, comps, o.hanja)).filter(|k| k.hangul > 0 && k.hangul * 10 >= k.chars * if o.force { 1 } else { 3 } && (o.force || k.hangul_d < NOT_KOREAN)));
        let words = if kl.is_some() { Vec::new() } else { words };
        for wa in words {
            let mut gl = read_word(&wa, comps, m, clf);
            if gl.is_empty() {
                continue;
            }
            fix_word(&mut gl, m);
            let text: String = gl.iter().map(|g| g.text.as_str()).collect();
            if text.is_empty() {
                continue;
            }
            let x0 = wa.iter().map(|a| a.x0).min().unwrap_or(0) as f32;
            let x1 = wa.iter().map(|a| a.x1).max().unwrap_or(0) as f32;
            // Digits whose gap is only widened by a narrow figure (1) stay one number.
            if let Some(prev) = read.last_mut() {
                let gap = (x0 - prev.2) / m.xh.max(1.0);
                let mut tail = prev.0.chars().rev();
                let left = tail.next().unwrap_or(' ');
                let before = tail.next().unwrap_or(' ');
                let right = text.chars().next().unwrap_or(' ');
                let narrow = left == '1' || right == '1';
                let number_left = left.is_ascii_digit() || (left == '.' && before.is_ascii_digit());
                let number_right = right.is_ascii_digit() || (left.is_ascii_digit() && "-.,%".contains(right));
                if narrow && gap < 1.6 * thr && number_left && number_right {
                    prev.0.push_str(&text);
                    prev.2 = x1;
                    continue;
                }
            }
            read.push((text, x0, x1));
        }
        if let Some(k) = &kl {
            read = k.words.clone();
        }
        let mut line_words = Vec::new();
        for (text, x0, x1) in read {
            let cx = 0.5 * (x0 + x1);
            let base = m.base(cx);
            let (top, bot) = match &kl {
                Some(k) => (k.band.top, k.band.bot + 0.12 * k.band.h),
                None => (base - m.cap, base + m.desc),
            };
            let (ix, iy) = page.to_input(cx, 0.5 * (top + bot));
            let (w, h) = (x1 - x0, bot - top);
            line_words.push(Word {
                text,
                x: (ix - 0.5 * w) as f64,
                y: (iy - 0.5 * h) as f64,
                w: w as f64,
                h: h as f64,
            });
        }
        if line_words.is_empty() {
            continue;
        }
        let x0 = l.atoms.iter().map(|a| a.x0).min().unwrap_or(0) as f32;
        let x1 = l.atoms.iter().map(|a| a.x1).max().unwrap_or(0) as f32;
        let cx = 0.5 * (x0 + x1);
        let (_, by) = page.to_input(cx, m.base(cx));
        let size = kl.as_ref().map_or(m.em(), |k| k.band.h * 1.12);
        out.push(Line { words: line_words, baseline: by as f64, size: size as f64 });
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    const PARAS: [&str; 5] = [
        "Optical character recognition turns scanned pages into searchable text. The engine reads each line, splits it into words, and classifies every glyph.",
        "In 2024, the archive held 13,579 documents (about 86% of the total); 2,468 more arrived by June 30.",
        "Questions? Write to help@example.org or call +1-555-0199. Prices: $12.50, $7.25 & $3.00 [tax incl.].",
        "Simple math: 3 * 4 = 12, 10 / 2 = 5, and #42 is the answer! \"Quotes\" and 'apostrophes' matter too.",
        "Jack quickly moved the zebra, the wolf and six foxes past the big ivy hedge: a vivid, lazy scene.",
    ];

    fn wrap(text: &str, max: usize) -> Vec<String> {
        let mut out = Vec::new();
        let mut cur = String::new();
        for w in text.split(' ') {
            if !cur.is_empty() && cur.len() + 1 + w.len() > max {
                out.push(std::mem::take(&mut cur));
            }
            if !cur.is_empty() {
                cur.push(' ');
            }
            cur.push_str(w);
        }
        if !cur.is_empty() {
            out.push(cur);
        }
        out
    }

    fn lines_for(paras: &[&str], max: usize) -> Vec<String> {
        paras.iter().flat_map(|p| wrap(p, max)).collect()
    }

    fn edit_distance(a: &[char], b: &[char]) -> usize {
        let mut prev: Vec<usize> = (0..=b.len()).collect();
        let mut cur = vec![0; b.len() + 1];
        for i in 1..=a.len() {
            cur[0] = i;
            for j in 1..=b.len() {
                let sub = prev[j - 1] + usize::from(a[i - 1] != b[j - 1]);
                cur[j] = sub.min(prev[j] + 1).min(cur[j - 1] + 1);
            }
            std::mem::swap(&mut prev, &mut cur);
        }
        prev[b.len()]
    }

    fn joined(lines: &[Line]) -> String {
        lines.iter().map(|l| l.words.iter().map(|w| w.text.as_str()).collect::<Vec<_>>().join(" ")).collect::<Vec<_>>().join(" ")
    }

    fn accuracy(expected: &str, got: &str) -> f64 {
        let e: Vec<char> = expected.chars().collect();
        let g: Vec<char> = got.chars().collect();
        1.0 - edit_distance(&e, &g) as f64 / e.len().max(1) as f64
    }

    struct Rendered {
        img: Gray,
        expected: Vec<String>,
        /// Ground-truth word boxes (px): text, x0, x1, baseline, em.
        words: Vec<(String, f32, f32, f32, f32)>,
        em: f32,
    }

    fn render_text(font: &str, size: f64, dpi: f64, lines: &[String]) -> Rendered {
        let lead = size * 1.4;
        let runs: Vec<TextRun> = lines
            .iter()
            .enumerate()
            .map(|(i, t)| TextRun { font, size, x: 24.0, y: 18.0 + size + i as f64 * lead, text: t })
            .collect();
        let width = 24.0 * 2.0 + 62.0 * size * 0.6;
        let height = 36.0 + size + lines.len() as f64 * lead;
        let pdf = Pdf::new(build_pdf(&runs, width, height)).unwrap();
        let page = &pdf.pages()[0];
        let scale = dpi / 72.0;
        let img = render_gray(page, scale);
        let chars = page_chars(page, scale);
        let mut words = Vec::new();
        let mut cur: Option<(String, f32, f32, f32, f32)> = None;
        for c in &chars {
            if c.c.is_whitespace() {
                if let Some(w) = cur.take() {
                    words.push(w);
                }
                continue;
            }
            match cur.as_mut() {
                Some(w) if (w.3 - c.base).abs() < 0.5 => {
                    w.0.push(c.c);
                    w.2 = c.x1;
                }
                _ => {
                    if let Some(w) = cur.take() {
                        words.push(w);
                    }
                    cur = Some((c.c.to_string(), c.x0, c.x1, c.base, c.size));
                }
            }
        }
        if let Some(w) = cur {
            words.push(w);
        }
        Rendered { img, expected: lines.to_vec(), words, em: (size * scale) as f32 }
    }

    /// Recognise, print, and return (accuracy, word-box hit rate, mean size ratio).
    fn evaluate(tag: &str, r: &Rendered, img: &Gray) -> (f64, f64, f64) {
        let t = Instant::now();
        let lines = recognize(img);
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        let expected = r.expected.join(" ");
        let got = joined(&lines);
        let acc = accuracy(&expected, &got);
        // Word boxes: a recognised word that matches a ground-truth word must sit on it.
        let (mut hits, mut matched) = (0, 0);
        for l in &lines {
            for w in &l.words {
                let (cx, cy) = (w.x + w.w * 0.5, w.y + w.h * 0.5);
                if let Some(gt) = r.words.iter().find(|g| {
                    g.0 == w.text && (cx as f32) > g.1 - g.4 && (cx as f32) < g.2 + g.4 && (cy as f32 - g.3).abs() < g.4
                }) {
                    matched += 1;
                    let inside = (cx as f32) > gt.1 && (cx as f32) < gt.2 && (cy as f32) > gt.3 - 0.8 * gt.4 && (cy as f32) < gt.3 + 0.2 * gt.4;
                    let top_ok = (w.y as f32) > gt.3 - 1.0 * gt.4 && ((w.y + w.h) as f32) < gt.3 + 0.45 * gt.4;
                    if inside && top_ok {
                        hits += 1;
                    }
                }
            }
        }
        let hit = hits as f64 / matched.max(1) as f64;
        let size: f64 = lines.iter().map(|l| l.size / r.em as f64).sum::<f64>() / lines.len().max(1) as f64;
        println!(
            "{tag:<28} accuracy {:>6.2}%  words {:>3}/{:<3} boxes {:>6.2}%  size {:.2}  {:>8.1} ms",
            acc * 100.0,
            matched,
            r.words.len(),
            hit * 100.0,
            size,
            ms
        );
        if acc < 0.995 {
            println!("  expected: {expected}\n  got:      {got}");
        }
        (acc, hit, size)
    }

    fn warm() {
        let t = Instant::now();
        let c = classifier();
        println!(
            "classifier: {} prototypes, {} labels, built in {:.1} ms; multi-character labels: {:?}",
            c.protos.len(),
            c.labels.len(),
            t.elapsed().as_secs_f64() * 1000.0,
            c.labels.iter().filter(|l| l.chars().count() > 1).collect::<Vec<_>>()
        );
    }

    #[test]
    fn ocr_clean_fonts() {
        warm();
        let lines = lines_for(&PARAS, 58);
        let mut failures = Vec::new();
        for (font, size) in [("Helvetica", 11.0), ("Times-Roman", 12.0), ("Courier", 10.0)] {
            for (dpi, need) in [(300.0, 0.98), (200.0, 0.95)] {
                let r = render_text(font, size, dpi, &lines);
                let (acc, hit, sz) = evaluate(&format!("{font} {size}pt {dpi}dpi"), &r, &r.img);
                if acc < need {
                    failures.push(format!("{font} {dpi}: accuracy {acc:.4}"));
                }
                if hit < 0.95 {
                    failures.push(format!("{font} {dpi}: word boxes {hit:.3}"));
                }
                if !(0.75..=1.3).contains(&sz) {
                    failures.push(format!("{font} {dpi}: size ratio {sz:.2}"));
                }
            }
        }
        assert!(failures.is_empty(), "{failures:?}");
    }

    #[test]
    fn ocr_sizes_and_styles() {
        warm();
        let lines = lines_for(&PARAS[1..3], 58);
        let mut failures = Vec::new();
        for (font, size) in [("Helvetica", 14.0), ("Times-Roman", 10.0), ("Courier", 13.0), ("Helvetica-Bold", 12.0), ("Times-Italic", 12.0)] {
            let r = render_text(font, size, 300.0, &lines);
            let (acc, _, _) = evaluate(&format!("{font} {size}pt 300dpi"), &r, &r.img);
            if acc < 0.97 {
                failures.push(format!("{font} {size}: accuracy {acc:.4}"));
            }
        }
        assert!(failures.is_empty(), "{failures:?}");
    }

    /// Deterministic pseudo-random numbers.
    struct Lcg(u64);
    impl Lcg {
        fn next(&mut self) -> f32 {
            self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((self.0 >> 40) as f32) / (1u64 << 24) as f32
        }
    }

    fn scan_noise(g: &Gray, degrees: f32) -> Gray {
        // Rotate by the opposite of the deskew mapping so the text slopes by `degrees`.
        let r = rotate(g, -degrees.to_radians());
        let (w, h) = (r.w, r.h);
        let mut blur = r.px.clone();
        for y in 1..h - 1 {
            for x in 1..w - 1 {
                let mut s = 0u32;
                for (dy, dx, k) in [(0, 0, 4), (-1, 0, 2), (1, 0, 2), (0, -1, 2), (0, 1, 2), (-1, -1, 1), (-1, 1, 1), (1, -1, 1), (1, 1, 1)] {
                    s += k * r.px[((y as i32 + dy) as usize) * w + (x as i32 + dx) as usize] as u32;
                }
                blur[y * w + x] = (s / 16) as u8;
            }
        }
        let mut rng = Lcg(0x5eed);
        for (i, v) in blur.iter_mut().enumerate() {
            let n = (rng.next() - 0.5) * 40.0;
            let mut p = *v as f32 + n;
            let u = rng.next();
            if u < 0.0015 {
                p = 20.0; // dark speck
            } else if u < 0.003 {
                p = 250.0; // dropout
            }
            // A gentle lighting gradient across the page.
            p -= 25.0 * (i % w) as f32 / w as f32;
            *v = p.clamp(0.0, 255.0) as u8;
        }
        Gray { w, h, px: blur }
    }

    #[test]
    #[ignore]
    fn ocr_probe() {
        warm();
        let text = [
            "Whereas recognition of the inherent dignity and of the equal and inalienable rights of all members of the human family is the foundation of freedom, justice and peace in the world.",
            "SECTION 7: TERMS AND CONDITIONS. Payment is due within 30 days (net 30); late fees of 1.5% apply.",
            "Hello, World! Version 3.14.159 was released on 2019-08-21 at 10:45; see https://www.site.com/path?id=77.",
            "Mix of CAPS and lowercase: Illinois, Iowa, Ian, Ill, lull, million, 1111, l1I, O0o, S5s, Z2z, B8.",
        ];
        let lines = lines_for(&text, 58);
        let mut total = 0.0;
        let mut k = 0.0;
        for font in ["Helvetica", "Times-Roman", "Courier", "Helvetica-Bold", "Times-Bold", "Courier-Bold", "Times-Italic", "Helvetica-Oblique"] {
            for (size, dpi) in [(10.0, 200.0), (9.0, 300.0), (12.0, 150.0)] {
                let r = render_text(font, size, dpi, &lines);
                let (acc, _, _) = evaluate(&format!("{font} {size}pt {dpi}dpi"), &r, &r.img);
                total += acc;
                k += 1.0;
            }
        }
        println!("mean accuracy {:.2}%", total / k * 100.0);
    }

    #[test]
    fn ocr_scan_noise() {
        warm();
        let lines = lines_for(&PARAS[..3], 58);
        let r = render_text("Helvetica", 12.0, 300.0, &lines);
        let deg = 1.5f32;
        let noisy = scan_noise(&r.img, deg);
        // Ground truth moves with the page.
        let (cx, cy) = (r.img.w as f32 * 0.5, r.img.h as f32 * 0.5);
        let (sn, cs) = deg.to_radians().sin_cos();
        let mut moved = Rendered { img: r.img.clone(), expected: r.expected.clone(), words: Vec::new(), em: r.em };
        for (t, x0, x1, base, em) in &r.words {
            let (dx, dy) = ((x0 + x1) * 0.5 - cx, *base - cy);
            let (nx, ny) = (cx + cs * dx - sn * dy, cy + sn * dx + cs * dy);
            let sx = nx - (x0 + x1) * 0.5;
            moved.words.push((t.clone(), x0 + sx, x1 + sx, ny, *em));
        }
        let (acc, hit, _) = evaluate("Helvetica 12pt noisy 1.5deg", &moved, &noisy);
        assert!(acc >= 0.95, "accuracy {acc}");
        assert!(hit >= 0.9, "word boxes {hit}");
    }

    /// A whole A4 page at 300 dpi in two columns: reading order, accuracy and speed.
    #[test]
    fn ocr_full_page_two_columns() {
        warm();
        let mut words: Vec<&str> = Vec::new();
        for k in 0..12 {
            for p in PARAS.iter().cycle().skip(k).take(5) {
                words.extend(p.split(' '));
            }
        }
        let text = words.join(" ");
        let lines = wrap(&text, 46);
        let (size, lead, top) = (10.0, 12.5, 54.0);
        let per_col = ((842.0 - 2.0 * top) / lead) as usize;
        let mut runs = Vec::new();
        let mut expected_left = Vec::new();
        let mut expected_right = Vec::new();
        for (i, t) in lines.iter().enumerate().take(per_col * 2) {
            let (col, row) = (i / per_col, i % per_col);
            let x = if col == 0 { 40.0 } else { 312.0 };
            runs.push(TextRun { font: "Times-Roman", size, x, y: top + row as f64 * lead, text: t });
            if col == 0 { expected_left.push(t.clone()) } else { expected_right.push(t.clone()) }
        }
        let pdf = Pdf::new(build_pdf(&runs, 595.0, 842.0)).unwrap();
        let t = Instant::now();
        let img = render_gray(&pdf.pages()[0], 300.0 / 72.0);
        let render_ms = t.elapsed().as_secs_f64() * 1000.0;
        let t = Instant::now();
        let got = recognize(&img);
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        let expected = [expected_left.join(" "), expected_right.join(" ")].join(" ");
        let acc = accuracy(&expected, &joined(&got));
        let n_chars = expected.len();
        println!(
            "A4 300dpi {}x{} two columns: {} lines, {} chars, accuracy {:.2}%, render {:.0} ms, recognise {:.0} ms",
            img.w, img.h, got.len(), n_chars, acc * 100.0, render_ms, ms
        );
        assert!(acc >= 0.98, "accuracy {acc}");
        // Left column comes first: its last line precedes the right column's first.
        let first_right = got.iter().position(|l| l.words.first().is_some_and(|w| w.x > img.w as f64 * 0.45)).unwrap();
        assert!(got[..first_right].iter().all(|l| l.words[0].x < img.w as f64 * 0.45));
        assert!(got[first_right..].iter().all(|l| l.words[0].x > img.w as f64 * 0.45));
    }

    #[test]
    fn ocr_robust_inputs() {
        warm();
        let (w, h) = (640usize, 400usize);
        let t = Instant::now();
        // Solid black, heavy random noise, tiny images: no panic, little time.
        let _ = recognize(&Gray { w, h, px: vec![0; w * h] });
        let mut rng = Lcg(7);
        let noise: Vec<u8> = (0..w * h).map(|_| if rng.next() < 0.3 { 0 } else { 255 }).collect();
        let _ = recognize(&Gray { w, h, px: noise });
        assert!(recognize(&Gray { w: 3, h: 3, px: vec![0; 9] }).is_empty());
        assert!(recognize(&Gray { w: 100, h: 100, px: vec![0; 10] }).is_empty());
        // A dark picture block beside text does not stop the text being read.
        let lines = lines_for(&PARAS[4..], 40);
        let mut r = render_text("Helvetica", 12.0, 300.0, &lines);
        let (iw, ih) = (r.img.w, r.img.h);
        for y in ih / 8..ih * 7 / 8 {
            for x in iw * 4 / 5..iw - 4 {
                r.img.px[y * iw + x] = ((x * 7 + y * 3) % 90) as u8;
            }
        }
        let got = joined(&recognize(&r.img));
        let acc = accuracy(&r.expected.join(" "), &got);
        println!("robust inputs: {:.0} ms, text beside picture {:.2}%: {got}", t.elapsed().as_secs_f64() * 1000.0, acc * 100.0);
        assert!(acc >= 0.95, "{got}");
    }

    #[test]
    fn ocr_two_columns_and_blank() {
        warm();
        assert!(recognize(&Gray { w: 200, h: 100, px: vec![255; 20000] }).is_empty());
        let size = 11.0;
        let left = ["Left column first line", "left column second line"];
        let right = ["Right side text here", "right side last line"];
        let mut runs = Vec::new();
        for (i, t) in left.iter().enumerate() {
            runs.push(TextRun { font: "Helvetica", size, x: 20.0, y: 30.0 + i as f64 * 15.0 + (i as f64) * 0.0, text: t });
        }
        for (i, t) in right.iter().enumerate() {
            runs.push(TextRun { font: "Helvetica", size, x: 200.0, y: 30.0 + i as f64 * 15.0, text: t });
        }
        let pdf = Pdf::new(build_pdf(&runs, 360.0, 70.0)).unwrap();
        let img = render_gray(&pdf.pages()[0], 300.0 / 72.0);
        let lines = recognize(&img);
        let texts: Vec<String> =
            lines.iter().map(|l| l.words.iter().map(|w| w.text.as_str()).collect::<Vec<_>>().join(" ")).collect();
        println!("two columns: {texts:?}");
        let expected = [left[0], left[1], right[0], right[1]].join(" ");
        assert!(accuracy(&expected, &texts.join(" ")) >= 0.95, "{texts:?}");
    }
}
