//! Reading Korean: the 2350 Hangul syllables and 4622 Hanja (Chinese characters in their traditional
//! forms) of the national character set, with digits, Latin letters and punctuation.
//!
//! A character is described by the directions of its strokes' edges in 8 x 8 fields and by its place
//! in the line; a linear map (discriminant analysis) keeps what tells characters apart and drops what
//! only tells fonts apart, and the nearest prototype names it. Map and prototypes are in `cjk.bin`,
//! computed from fonts under the Open Font License by the trainer in `trainer.rs`; no font is needed
//! to read. A line is read by splitting its ink into cells with dynamic programming over its atoms (a
//! character is often two or three separate pieces side by side); words are split at the wider gaps.

use super::*;
use std::sync::OnceLock;

/// Directions: 8 in each of 8 x 8 fields.
const DIRS: usize = 512;
/// Those, and top, bottom (relative to the line's band) and width (band heights).
const FEAT: usize = DIRS + 3;
/// Weight of the three places.
const PLACE: f32 = 5.0;
/// Dimensions compared first; the closest prototypes are then compared in all.
const FIRST: usize = 16;
/// Groups the prototypes are kept in by these dimensions, and how many of the nearest are looked through.
const GROUPS: usize = 160;
const LOOK: usize = 28;
/// Added for each cell: favours whole characters over their parts read as separate ones.
const CELL: f32 = 40.0;
/// Added where Latin letters and Korean characters touch.
const MIXED: f32 = 120.0;
/// The widest gap (band heights) within a character: 이 and 게 are open in some faces.
const INSIDE: f32 = 0.5;
/// Pieces side by side a character may be in (hairlines of a poor scan break).
const PIECES: usize = 9;

/// A character of full width.
fn is_full(c: char) -> bool {
    is_hangul(c) || is_hanja(c)
}

pub(super) fn is_hangul(c: char) -> bool {
    ('\u{ac00}'..='\u{d7a3}').contains(&c)
}

pub(super) fn is_hanja(c: char) -> bool {
    ('\u{4e00}'..='\u{9fff}').contains(&c)
}

/// Vertical reference of a line: where its full-height glyphs start and end.
#[derive(Clone, Copy, Debug)]
pub(super) struct Band {
    pub top: f32,
    pub bot: f32,
    pub h: f32,
}

pub(super) fn band(atoms: &[Atom]) -> Band {
    let hmax = atoms.iter().map(|a| a.h()).max().unwrap_or(1) as f32;
    let tall: Vec<&Atom> = atoms.iter().filter(|a| a.h() as f32 >= 0.6 * hmax).collect();
    let mut tops: Vec<f32> = tall.iter().map(|a| a.y0 as f32).collect();
    let mut bots: Vec<f32> = tall.iter().map(|a| a.y1 as f32).collect();
    let top = median(&mut tops);
    let bot = median(&mut bots);
    Band { top, bot, h: (bot - top).max(2.0) }
}

fn kfeature(runs: &[Run], b: &Band) -> Option<Vec<f32>> {
    let bb = runs_bbox(runs)?;
    let (w, h) = ((bb[2] - bb[0]) as f32, (bb[3] - bb[1]) as f32);
    let mut f = directions(runs, bb, w, h, b);
    for g in [(bb[1] as f32 - b.top) / b.h, (bb[3] as f32 - b.bot) / b.h, w / b.h] {
        f.push(g.clamp(-1.5, 2.5) * PLACE);
    }
    Some(f)
}

/// Directions of the strokes' edges: eight directions in each of 8 × 8 overlapping fields.
fn directions(runs: &[Run], bb: [i32; 4], w: f32, h: f32, b: &Band) -> Vec<f32> {
    const G: usize = 48;
    const F: usize = 8;
    let side = w.max(h).max(0.45 * b.h);
    let s = (G - 4) as f32 / side;
    let (ox, oy) = ((G as f32 - w * s) * 0.5, (G as f32 - h * s) * 0.5);
    let mut g = vec![0f32; G * G];
    for r in runs {
        let (y0, x0, x1) = (oy + (r.y - bb[1]) as f32 * s, ox + (r.x0 - bb[0]) as f32 * s, ox + (r.x1 - bb[0]) as f32 * s);
        let y1 = y0 + s;
        for cy in (y0.floor() as usize)..(y1.ceil() as usize).min(G) {
            let fy = y1.min(cy as f32 + 1.0) - y0.max(cy as f32);
            for cx in (x0.floor() as usize)..(x1.ceil() as usize).min(G) {
                let fx = x1.min(cx as f32 + 1.0) - x0.max(cx as f32);
                if fx > 0.0 && fy > 0.0 {
                    g[cy * G + cx] += fx * fy;
                }
            }
        }
    }
    // A light blur, then the gradient of each point into its two nearest directions and the fields near it.
    for _ in 0..2 {
        let mut t = vec![0f32; G * G];
        for y in 0..G {
            for x in 0..G {
                t[y * G + x] = 0.25 * g[y * G + x.saturating_sub(1)] + 0.5 * g[y * G + x] + 0.25 * g[y * G + (x + 1).min(G - 1)];
            }
        }
        for y in 0..G {
            for x in 0..G {
                g[y * G + x] = 0.25 * t[y.saturating_sub(1) * G + x] + 0.5 * t[y * G + x] + 0.25 * t[(y + 1).min(G - 1) * G + x];
            }
        }
    }
    let mut out = vec![0f32; F * F * 8];
    let field = G as f32 / F as f32;
    for y in 1..G - 1 {
        for x in 1..G - 1 {
            let dx = g[y * G + x + 1] - g[y * G + x - 1];
            let dy = g[(y + 1) * G + x] - g[(y - 1) * G + x];
            let m = (dx * dx + dy * dy).sqrt();
            if m < 0.02 {
                continue;
            }
            let a = (dy.atan2(dx) / std::f32::consts::TAU).rem_euclid(1.0) * 8.0;
            let (k, fa) = (a.floor(), a.fract());
            let (u, v) = ((x as f32 + 0.5) / field - 0.5, (y as f32 + 0.5) / field - 0.5);
            let (iu, iv) = (u.floor(), v.floor());
            for (gx, wx) in [(iu, 1.0 - (u - iu)), (iu + 1.0, u - iu)] {
                for (gy, wy) in [(iv, 1.0 - (v - iv)), (iv + 1.0, v - iv)] {
                    if gx < 0.0 || gy < 0.0 || gx >= F as f32 || gy >= F as f32 {
                        continue;
                    }
                    let at = (gy as usize * F + gx as usize) * 8;
                    out[at + k as usize % 8] += m * wx * wy * (1.0 - fa);
                    out[at + (k as usize + 1) % 8] += m * wx * wy * fa;
                }
            }
        }
    }
    for v in out.iter_mut() {
        *v = v.sqrt();
    }
    out
}

/// The map and the prototypes.
pub(super) struct Model {
    dim: usize,
    map: Vec<f32>,
    labels: Vec<char>,
    protos: Vec<f32>,
    /// The middles of the groups (first dimensions), and where each group ends in `order`.
    middles: Vec<f32>,
    ends: Vec<usize>,
    /// The prototypes group by group, and their first dimensions side by side.
    order: Vec<u32>,
    first: Vec<f32>,
}

/// Groups points of `FIRST` dimensions round `GROUPS` middles: (middles, ends, order).
fn grouped(points: &[f32]) -> (Vec<f32>, Vec<usize>, Vec<u32>) {
    let n = points.len() / FIRST;
    let k = GROUPS.min(n).max(1);
    let mut middles: Vec<f32> = (0..k).flat_map(|g| points[g * n / k * FIRST..].iter().take(FIRST).copied()).collect();
    let nearest = |middles: &[f32], p: &[f32]| middles.chunks_exact(FIRST).map(|m| far(m, p)).enumerate().min_by(|a, b| a.1.total_cmp(&b.1)).map_or(0, |m| m.0);
    // Every fourth point is enough to find the middles.
    for _ in 0..2 {
        let mut sum = vec![0f32; k * (FIRST + 1)];
        for p in points.chunks_exact(FIRST).step_by(4) {
            let g = &mut sum[nearest(&middles, p) * (FIRST + 1)..][..FIRST + 1];
            g[..FIRST].iter_mut().zip(p).for_each(|(s, v)| *s += v);
            g[FIRST] += 1.0;
        }
        for (m, s) in middles.chunks_exact_mut(FIRST).zip(sum.chunks_exact(FIRST + 1)) {
            if s[FIRST] > 0.0 {
                m.iter_mut().zip(s).for_each(|(m, v)| *m = v / s[FIRST]);
            }
        }
    }
    let mut lists: Vec<Vec<u32>> = vec![Vec::new(); k];
    points.chunks_exact(FIRST).enumerate().for_each(|(i, p)| lists[nearest(&middles, p)].push(i as u32));
    let ends = lists.iter().scan(0, |at, l| { *at += l.len(); Some(*at) }).collect();
    (middles, ends, lists.concat())
}

static MODEL: OnceLock<Option<Model>> = OnceLock::new();

pub(super) fn model() -> Option<&'static Model> {
    MODEL.get_or_init(|| Model::read(include_bytes!("cjk.bin"))).as_ref()
}

/// The sum of `f` over two rows, in eight lanes (strict order would keep the compiler from using them).
fn lanes(a: &[f32], b: &[f32], f: impl Fn(f32, f32) -> f32) -> f32 {
    let mut sum = [0f32; 8];
    let (x, y) = (a.chunks_exact(8), b.chunks_exact(8));
    let rest: f32 = x.remainder().iter().zip(y.remainder()).map(|(a, b)| f(*a, *b)).sum();
    for (p, q) in x.zip(y) {
        for k in 0..8 {
            sum[k] += f(p[k], q[k]);
        }
    }
    sum.iter().sum::<f32>() + rest
}

fn far(a: &[f32], b: &[f32]) -> f32 {
    lanes(a, b, |x, y| (x - y) * (x - y))
}

impl Model {
    /// `cjk.bin`, little endian: "CJK1", dimensions u32, characters u32, prototypes u32; a step (f32)
    /// for each row of the map and the map (i16, dimensions x features); a step for each dimension;
    /// the characters (u32); each prototype's character (u16); the prototypes (i8).
    fn read(data: &[u8]) -> Option<Model> {
        let mut at = 0;
        let mut take = |n: usize| {
            let part = data.get(at..at + n)?;
            at += n;
            Some(part)
        };
        let u32s = |b: &[u8]| b.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect::<Vec<u32>>();
        let f32s = |b: &[u8]| u32s(b).into_iter().map(f32::from_bits).collect::<Vec<f32>>();
        if take(4)? != b"CJK1" {
            return None;
        }
        let sizes = u32s(take(12)?);
        let (dim, chars, n) = (sizes[0] as usize, sizes[1] as usize, sizes[2] as usize);
        let rows = f32s(take(4 * dim)?);
        let map = take(2 * dim * FEAT)?.chunks_exact(2).enumerate().map(|(i, c)| i16::from_le_bytes([c[0], c[1]]) as f32 * rows[i / FEAT]).collect();
        let steps = f32s(take(4 * dim)?);
        let set: Vec<char> = u32s(take(4 * chars)?).into_iter().map(|c| char::from_u32(c).unwrap_or(' ')).collect();
        let labels = take(2 * n)?.chunks_exact(2).map(|c| set.get(u16::from_le_bytes([c[0], c[1]]) as usize).copied()).collect::<Option<_>>()?;
        let protos: Vec<f32> = take(n * dim)?.iter().enumerate().map(|(i, &v)| v as i8 as f32 * steps[i % dim]).collect();
        if dim < FIRST {
            return None;
        }
        let points: Vec<f32> = protos.chunks_exact(dim).flat_map(|p| p[..FIRST].iter().copied()).collect();
        let (middles, ends, order) = grouped(&points);
        let first = order.iter().flat_map(|&i| points[i as usize * FIRST..].iter().take(FIRST).copied()).collect();
        Some(Model { dim, map, labels, protos, middles, ends, order, first })
    }

    /// The nearest character and its distance (about the number of dimensions for a right one).
    fn classify(&self, f: &[f32], hanja: bool) -> Option<(char, f32)> {
        let z: Vec<f32> = self.map.chunks_exact(FEAT).map(|row| lanes(row, f, |a, b| a * b)).collect();
        let mut groups: Vec<(f32, usize)> = self.middles.chunks_exact(FIRST).map(|m| far(m, &z[..FIRST])).zip(0..).collect();
        let look = LOOK.min(groups.len());
        groups.select_nth_unstable_by(look.saturating_sub(1), |a, b| a.0.total_cmp(&b.0));
        let mut near: Vec<(f32, u32)> = Vec::with_capacity(4096);
        for &(_, g) in &groups[..look] {
            let from = if g == 0 { 0 } else { self.ends[g - 1] };
            for (&i, p) in self.order[from..self.ends[g]].iter().zip(self.first[from * FIRST..].chunks_exact(FIRST)) {
                if hanja || !is_hanja(self.labels[i as usize]) {
                    near.push((far(p, &z[..FIRST]), i));
                }
            }
        }
        let k = 128.min(near.len());
        if k == 0 {
            return None;
        }
        near.select_nth_unstable_by(k - 1, |a, b| a.0.total_cmp(&b.0));
        near[..k]
            .iter()
            .map(|&(d, i)| {
                let p = &self.protos[i as usize * self.dim..][..self.dim];
                (self.labels[i as usize], d + far(&p[FIRST..], &z[FIRST..]))
            })
            .min_by(|a, b| a.1.total_cmp(&b.1))
    }
}

/// A line read as Korean: words (text, left, right in pixels), the number of Hangul syllables and Hanja read
/// and the line's band.
pub(super) struct KoLine {
    pub words: Vec<(String, f32, f32)>,
    pub hangul: usize,
    pub chars: usize,
    /// Mean distance of the syllables read (small when the line really is Korean).
    pub hangul_d: f32,
    pub band: Band,
}

/// The gap (band heights) above which cells belong to different words: the split of the line's gaps
/// into two groups (largest between-group variance), between 0.34 and 0.5.
fn space_threshold(gaps: &[f32]) -> f32 {
    let mut g: Vec<f32> = gaps.iter().copied().filter(|g| g.is_finite()).collect();
    g.sort_by(|a, b| a.total_cmp(b));
    let n = g.len();
    let mut best = (0f32, 0.37f32);
    for k in 1..n {
        let mid = 0.5 * (g[k - 1] + g[k]);
        if !(0.34..=0.5).contains(&mid) {
            continue;
        }
        let (a, b) = g.split_at(k);
        let ma = a.iter().sum::<f32>() / a.len() as f32;
        let mb = b.iter().sum::<f32>() / b.len() as f32;
        let v = (a.len() * b.len()) as f32 / (n * n) as f32 * (mb - ma) * (mb - ma);
        if v > best.0 {
            best = (v, mid);
        }
    }
    best.1
}

/// Letters that look like digits, beside digits, are digits: 1O시 is 10시.
fn fix_digits(cells: &mut [(char, i32, i32)]) {
    for _ in 0..2 {
        for k in 0..cells.len() {
            let digit = |j: Option<usize>| j.and_then(|j| cells.get(j)).is_some_and(|c| c.0.is_ascii_digit());
            let letter = |j: Option<usize>| j.and_then(|j| cells.get(j)).is_some_and(|c| c.0.is_ascii_alphabetic() && !"lIOo".contains(c.0));
            let (l, r) = (k.checked_sub(1), Some(k + 1));
            let number = (digit(l) || digit(r) || (cells.get(k + 1).is_some_and(|c| c.0 == '·') && digit(Some(k + 2))) || (l.is_some_and(|l| cells[l].0 == '·') && digit(k.checked_sub(2)))) && !letter(l) && !letter(r);
            if number {
                cells[k].0 = match cells[k].0 {
                    'l' | 'I' | '|' => '1',
                    'O' | 'o' => '0',
                    c => c,
                };
            }
        }
    }
}

pub(super) fn read_line(model: &Model, atoms: &[Atom], comps: &[Comp], hanja: bool) -> KoLine {
    let b = band(atoms);
    let n = atoms.len();
    let runs_of = |i: usize, j: usize| -> Vec<Run> { atoms[i..j].iter().flat_map(|a| a.parts.iter().flat_map(|&p| comps[p].runs.iter().copied())).collect() };
    // best[j]: the cheapest reading that ends in a Latin letter (1) and in anything else (0):
    // (cost, start of the last cell, its label, the kind of the reading before it)
    let mut best: Vec<[(f32, usize, char, usize); 2]> = vec![[(f32::MAX, 0, ' ', 0); 2]; n + 1];
    best[0][0].0 = 0.0;
    for j in 1..=n {
        for i in (j.saturating_sub(PIECES)..j).rev() {
            if best[i].iter().all(|b| b.0 == f32::MAX) {
                continue;
            }
            let x0 = atoms[i..j].iter().map(|a| a.x0).min().unwrap_or(0);
            let x1 = atoms[i..j].iter().map(|a| a.x1).max().unwrap_or(0);
            if j - i > 1 {
                if (x1 - x0) as f32 > 1.2 * b.h {
                    continue;
                }
                // No word space inside a cell.
                let mut end = atoms[i].x1;
                let mut open = true;
                for a in &atoms[i + 1..j] {
                    if (a.x0 - end) as f32 > INSIDE * b.h {
                        open = false;
                        break;
                    }
                    end = end.max(a.x1);
                }
                if !open {
                    continue;
                }
            }
            let Some(f) = kfeature(&runs_of(i, j), &b) else { continue };
            let Some((c, d)) = model.classify(&f, hanja) else { continue };
            // 이 looks like OI: a Latin letter right beside a Korean character is the less likely reading.
            let beside = i > 0 && (x0 - atoms[i - 1].x1) as f32 <= INSIDE * b.h;
            let latin = usize::from(c.is_ascii_alphabetic());
            for kind in 0..2 {
                let (so_far, _, before, _) = best[i][kind];
                let mixed = beside && ((is_full(before) && latin == 1) || (kind == 1 && is_full(c)));
                let cost = so_far + d + CELL + if mixed { MIXED } else { 0.0 };
                if so_far < f32::MAX && cost < best[j][latin].0 {
                    best[j][latin] = (cost, i, c, kind);
                }
            }
        }
    }
    let mut cells: Vec<(char, i32, i32)> = Vec::new();
    let mut dsum = 0.0;
    let mut j = n;
    let mut kind = usize::from(best[n][1].0 < best[n][0].0);
    while j > 0 && best[j][kind].0 < f32::MAX {
        let (cost, i, c, before) = best[j][kind];
        let x0 = atoms[i..j].iter().map(|a| a.x0).min().unwrap_or(0);
        let x1 = atoms[i..j].iter().map(|a| a.x1).max().unwrap_or(0);
        if is_full(c) {
            dsum += cost - best[i][before].0 - CELL;
        }
        // A dot half way up the line is a middle dot.
        let c = if c == '.' || c == '·' {
            let y = atoms[i..j].iter().map(|a| 0.5 * (a.y0 + a.y1) as f32).sum::<f32>() / (j - i) as f32;
            if (y - b.top) / b.h < 0.7 { '·' } else { '.' }
        } else {
            c
        };
        cells.push((c, x0, x1));
        (j, kind) = (i, before);
    }
    cells.reverse();
    fix_digits(&mut cells);
    // Word spaces: gaps clearly wider than the gaps between syllables.
    // Between two characters of full width the distance of their centres says as much as the gap in the ink.
    let gaps: Vec<f32> = cells
        .windows(2)
        .map(|w| {
            let ink = (w[1].1 - w[0].2) as f32 / b.h;
            let centres = 0.5 * (w[1].1 + w[1].2 - w[0].1 - w[0].2) as f32 / b.h;
            if is_full(w[0].0) && is_full(w[1].0) { 0.5 * (ink + centres - 0.9) } else { ink }
        })
        .collect();
    let thr = space_threshold(&gaps);
    let mut words: Vec<(String, f32, f32)> = Vec::new();
    for (k, &(c, x0, x1)) in cells.iter().enumerate() {
        if k == 0 || gaps[k - 1] > thr {
            words.push((String::new(), x0 as f32, x1 as f32));
        }
        let w = words.last_mut().unwrap();
        w.0.push(c);
        w.2 = x1 as f32;
    }
    let hangul = cells.iter().filter(|c| is_full(c.0)).count();
    KoLine { words, hangul, chars: cells.len(), band: b, hangul_d: dsum / hangul.max(1) as f32 }
}

#[cfg(test)]
#[path = "trainer.rs"]
mod trainer;
