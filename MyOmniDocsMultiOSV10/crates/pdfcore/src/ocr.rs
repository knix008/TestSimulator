//! Text recognition (OCR): where the text of a page picture stands, and what it says.
//!
//! Pipeline: grayscale → background flattening → Otsu binarisation → connected components (run based)
//! → skew estimate (±5°) and rotation → speck removal → XY-cut blocks (columns, paragraphs) → lines
//! → a picture of every line, read by `readcore` (a small network for print and handwriting in Korean,
//! English and Chinese characters) → words from its spaces, placed by the gaps in the ink.
//!
//! Everything here needs no file system, clock or OS randomness, so it also runs in a WebAssembly build.

#[cfg(test)]
mod measure;
#[cfg(test)]
mod pages;
#[cfg(test)]
use pages::*;

use readcore::{Only, Picture};

/// Which script to read.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Lang {
    /// Every script: Hangul, Chinese characters in all their forms, Latin letters.
    Auto,
    /// Korean without Hanja.
    Korean,
    /// Chinese, simplified and traditional.
    Chinese,
    /// Japanese: kana and kanji.
    Japanese,
    English,
}

impl Lang {
    pub fn parse(s: &str) -> Lang {
        match s {
            "ko" | "korean" => Lang::Korean,
            "zh" | "chinese" => Lang::Chinese,
            "ja" | "japanese" => Lang::Japanese,
            "en" | "english" | "latin" => Lang::English,
            _ => Lang::Auto,
        }
    }

    pub fn only(self) -> Only {
        match self {
            Lang::Auto => Only::ALL,
            Lang::Korean => Only::KOREAN,
            Lang::Chinese => Only::CHINESE,
            Lang::Japanese => Only::JAPANESE,
            Lang::English => Only::LATIN,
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
    /// How sure the reader is of the word (its least sure letter, 0 to 1).
    pub sure: f64,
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
pub fn recognize_lang(img: &Gray, lang: Lang) -> Vec<Line> {
    if img.w < 8 || img.h < 8 || img.px.len() < img.w * img.h {
        return Vec::new();
    }
    read_page(&analyse(img), lang.only())
}

#[cfg(test)]
pub fn recognize(img: &Gray) -> Vec<Line> {
    recognize_lang(img, Lang::English)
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

/// The picture on even paper, and its ink (1).
fn binarize(g: &Gray) -> (Vec<u8>, Vec<u8>) {
    let flat = flatten_background(g);
    let t = otsu(&flat);
    let ink = flat.iter().map(|&v| (v <= t) as u8).collect();
    (flat, ink)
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
    /// The picture the components were found in, on even paper.
    flat: Vec<u8>,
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
    let (mut flat, bin) = binarize(img);
    let mut comps = components(&bin, img.w, img.h);
    comps.retain(|c| c.area >= 3);
    let hmed = typical_height(&comps);
    let skew = estimate_skew(&comps, hmed);
    let mut angle = 0.0;
    if skew.abs() > 0.08f32.to_radians() {
        let r = rotate(img, skew);
        let (even, bin) = binarize(&r);
        flat = even;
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
    PageImage { w: img.w, h: img.h, comps, hmed, flat, angle }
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
// Reading
// ---------------------------------------------------------------------------------------------

/// Vertical reference of a line of Korean or Chinese: where its full-height characters start and end.
#[derive(Clone, Copy, Debug)]
struct Band {
    top: f32,
    bot: f32,
    h: f32,
}

fn band(atoms: &[Atom]) -> Band {
    let hmax = atoms.iter().map(|a| a.h()).max().unwrap_or(1) as f32;
    let tall: Vec<&Atom> = atoms.iter().filter(|a| a.h() as f32 >= 0.6 * hmax).collect();
    let mut tops: Vec<f32> = tall.iter().map(|a| a.y0 as f32).collect();
    let mut bots: Vec<f32> = tall.iter().map(|a| a.y1 as f32).collect();
    let top = median(&mut tops);
    let bot = median(&mut bots);
    Band { top, bot, h: (bot - top).max(2.0) }
}

/// What is taken from the page for a line: its components with the soft edges round them, the ink as dark
/// as print. Neighbouring lines that reach into its box are left out.
fn line_picture(page: &PageImage, ids: &[usize], dark: f32) -> (Picture, [i32; 4]) {
    let b = ids.iter().map(|&i| &page.comps[i]).fold([i32::MAX, i32::MAX, i32::MIN, i32::MIN], |b, c| [b[0].min(c.x0), b[1].min(c.y0), b[2].max(c.x1), b[3].max(c.y1)]);
    let (w, h) = ((b[2] - b[0]) as usize, (b[3] - b[1]) as usize);
    let mut px = vec![255u8; w * h];
    for r in ids.iter().flat_map(|&i| &page.comps[i].runs) {
        for y in (r.y - 1).max(b[1])..(r.y + 2).min(b[3]) {
            let (x0, x1) = ((r.x0 - 1).max(b[0]), (r.x1 + 1).min(b[2]));
            let from = y as usize * page.w;
            let to = (y - b[1]) as usize * w;
            for x in x0..x1 {
                px[to + (x - b[0]) as usize] = (255.0 - (255 - page.flat[from + x as usize]) as f32 * dark).max(0.0) as u8;
            }
        }
    }
    (Picture { w, h, px }, b)
}

/// The words of a line: (text, left, right) in pixels from the picture's left. A word ends where its ink
/// does: at the widest gap between the characters beside the space.
fn words(pic: &Picture, read: &[readcore::Char]) -> Vec<(String, f32, f32, f32)> {
    let ink: Vec<bool> = (0..pic.w).map(|x| (0..pic.h).any(|y| pic.px[y * pic.w + x] < 176)).collect();
    let mut out: Vec<(String, usize, usize, f32)> = Vec::new();
    let mut open = false;
    for (k, c) in read.iter().enumerate() {
        if c.c == ' ' {
            open = false;
        } else if open {
            let w = out.last_mut().expect("a word is open");
            w.0.push(c.c);
            w.3 = w.3.min(c.sure);
        } else {
            let mut from = 0;
            if k > 0 {
                let before = read[..k].iter().rev().find(|c| c.c != ' ').map_or(0.0, |c| c.x);
                // The places are only near the letters: a gap that reaches past one counts whole.
                let (mut a, mut b) = ((before.max(0.0) as usize).min(pic.w), (c.x as usize).min(pic.w));
                while a > 0 && !ink[a - 1] {
                    a -= 1;
                }
                while b < pic.w && (b == 0 || !ink[b - 1]) {
                    b += 1;
                }
                let (mut gap, mut start) = ((0, (a + b) / 2, (a + b) / 2), None);
                for x in a..b {
                    match (ink[x], start) {
                        (false, None) => start = Some(x),
                        (true, Some(s)) => {
                            if x - s > gap.0 {
                                gap = (x - s, s, x);
                            }
                            start = None;
                        }
                        _ => {}
                    }
                }
                if let Some(last) = out.last_mut() {
                    last.2 = gap.1.max(last.1 + 1);
                }
                from = gap.2;
            }
            out.push((c.c.to_string(), from, pic.w, c.sure));
            open = true;
        }
    }
    out.into_iter().map(|(t, a, b, sure)| (t, a as f32, b.max(a + 1) as f32, sure)).collect()
}

fn read_page(page: &PageImage, only: Only) -> Vec<Line> {
    let comps = &page.comps;
    let mut blocks = Vec::new();
    xycut(comps, (0..comps.len()).collect(), page.hmed, &mut blocks, 0);
    let mut lines: Vec<Vec<usize>> = blocks.iter().flat_map(|b| block_lines(comps, b, page.hmed)).collect();
    lines.retain(|l| !l.is_empty());
    // Pale ink is made as dark as print.
    let (mut sum, mut n) = (0u64, 0u64);
    for r in comps.iter().flat_map(|c| &c.runs) {
        let from = r.y as usize * page.w;
        sum += page.flat[from + r.x0 as usize..from + r.x1 as usize].iter().map(|&v| v as u64).sum::<u64>();
        n += (r.x1 - r.x0) as u64;
    }
    let dark = (200.0 / (255.0 - sum as f32 / n.max(1) as f32).max(1.0)).clamp(1.0, 4.0);
    let (pictures, boxes): (Vec<Picture>, Vec<[i32; 4]>) = lines.iter().map(|l| line_picture(page, l, dark)).unzip();
    let read = readcore::read_lines(&pictures, only);
    let mut out = Vec::new();
    for (((ids, pic), b), chars) in lines.iter().zip(&pictures).zip(&boxes).zip(read) {
        // Scratches and stains read as a stray character or two.
        let sure = chars.iter().map(|c| c.sure).sum::<f32>() / chars.len().max(1) as f32;
        if chars.is_empty() || sure < 0.3 {
            continue;
        }
        let atoms = make_atoms(comps, ids);
        let m = line_metrics(&atoms);
        let full = chars.iter().filter(|c| readcore::is_hangul(c.c) || readcore::is_han(c.c)).count() * 3 >= chars.len();
        let band = full.then(|| band(&atoms));
        let mut line_words = Vec::new();
        for (text, x0, x1, sure) in words(pic, &chars) {
            let (x0, x1) = (x0 + b[0] as f32, x1 + b[0] as f32);
            let cx = 0.5 * (x0 + x1);
            let base = m.base(cx);
            let (top, bot) = match &band {
                Some(k) => (k.top, k.bot + 0.12 * k.h),
                None => (base - m.cap, base + m.desc),
            };
            let (ix, iy) = page.to_input(cx, 0.5 * (top + bot));
            let (w, h) = (x1 - x0, bot - top);
            line_words.push(Word { text, x: (ix - 0.5 * w) as f64, y: (iy - 0.5 * h) as f64, w: w as f64, h: h as f64, sure: f64::from(sure) });
        }
        let cx = 0.5 * (b[0] + b[2]) as f32;
        let (_, by) = page.to_input(cx, m.base(cx));
        let size = band.map_or(m.em(), |k| k.h * 1.12);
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
    use hayro::hayro_syntax::Pdf;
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

    #[test]
    fn ocr_clean_fonts() {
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

    /// Print of 9 pt scanned at 150 dpi, one face and script under the other (the pictures of readcore's tests).
    #[test]
    fn ocr_small_korean_and_chinese() {
        let lines = [
            ("gulim-150", "회의는 매주 월요일 오전 10시에 열립니다."),
            ("gothic-sc-150", "新功能可以用于编辑文档、表格和演示文稿。"),
            ("batang-150", "비밀번호는 여덟 자 이상이어야 합니다."),
            ("hanja-150", "歷史와 傳統에 빛나는 大韓國民은"),
        ];
        let (w, h) = (460, 200);
        let mut page = Gray { w, h, px: vec![255; w * h] };
        for (i, (name, _)) in lines.iter().enumerate() {
            let file = std::fs::File::open(format!("{}/../readcore/tests/lines/{name}.png", env!("CARGO_MANIFEST_DIR"))).unwrap();
            let mut reader = png::Decoder::new(std::io::BufReader::new(file)).read_info().unwrap();
            let mut px = vec![0; reader.output_buffer_size().unwrap()];
            let info = reader.next_frame(&mut px).unwrap();
            for (y, row) in px.chunks_exact(info.width as usize).take(info.height as usize).enumerate() {
                let to = (30 + 36 * i + y) * w + 40;
                page.px[to..to + row.len()].copy_from_slice(row);
            }
        }
        let want = lines.map(|l| l.1).join(" ");
        for (tag, img) in [("clean", page.clone()), ("turned", rotate(&page, 0.7f32.to_radians()))] {
            let got = joined(&recognize_lang(&img, Lang::Auto));
            let acc = accuracy(&want, &got);
            println!("small Korean and Chinese, {tag}: {:.2}%: {got}", acc * 100.0);
            assert!(acc >= 0.95, "{tag}: {got}");
        }
        let korean = joined(&recognize_lang(&page, Lang::Korean));
        assert!(!korean.chars().any(readcore::is_han), "{korean}");
    }

    #[test]
    fn ocr_two_columns_and_blank() {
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
