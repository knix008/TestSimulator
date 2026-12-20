//! Handwriting as pen strokes: they are sorted into lines and each line is drawn as a picture to read.

use crate::{is_han, is_hangul, read_line, Only, Picture};

pub type Stroke = Vec<(f32, f32)>;

/// Height of the pictures lines are drawn at, and the pen's width there.
const HIGH: f32 = 96.0;
const PEN: f32 = 5.0;

fn bounds<'a>(points: impl Iterator<Item = &'a (f32, f32)>) -> [f32; 4] {
    points.fold([f32::MAX, f32::MAX, f32::MIN, f32::MIN], |b, p| [b[0].min(p.0), b[1].min(p.1), b[2].max(p.0), b[3].max(p.1)])
}

/// Points along the strokes at even distances, each with the stroke it is of.
fn dots(strokes: &[Stroke], step: f32) -> Vec<(f32, f32, usize)> {
    let mut out = Vec::new();
    for (i, s) in strokes.iter().enumerate() {
        out.extend(s.first().map(|p| (p.0, p.1, i)));
        for w in s.windows(2) {
            let (dx, dy) = (w[1].0 - w[0].0, w[1].1 - w[0].1);
            let n = ((dx.hypot(dy) / step).ceil() as usize).clamp(1, 1000);
            out.extend((1..=n).map(|k| k as f32 / n as f32).map(|u| (w[0].0 + dx * u, w[0].1 + dy * u, i)));
        }
    }
    out
}

/// How much the lines slope (down per unit across): the slope at which the ink falls into the clearest rows.
fn slope(dots: &[(f32, f32, usize)], high: f32) -> f32 {
    let row = (high / 12.0).max(1e-3);
    let score = |t: f32| {
        let ys: Vec<f32> = dots.iter().map(|d| (d.1 - d.0 * t) / row).collect();
        let low = ys.iter().copied().fold(f32::MAX, f32::min);
        let top = ys.iter().copied().fold(f32::MIN, f32::max);
        let mut rows = vec![0f32; ((top - low) as usize).min(100_000) + 2];
        for y in ys {
            let k = ((y - low) as usize).min(rows.len() - 1);
            rows[k] += 1.0;
        }
        rows.iter().map(|v| v * v).sum::<f32>()
    };
    let level = score(0.0);
    let best = (-12..=12).map(|k| k as f32 * 0.02).map(|t| (score(t), t)).max_by(|a, b| a.0.total_cmp(&b.0)).unwrap_or((level, 0.0));
    // Level unless it is clearly better.
    if best.0 > 1.15 * level { best.1 } else { 0.0 }
}

/// The strokes of each line, from the top line down.
pub fn lines(strokes: &[Stroke]) -> (Vec<Vec<usize>>, f32) {
    let sizes: Vec<f32> = strokes.iter().map(|s| bounds(s.iter())).map(|b| (b[2] - b[0]).max(b[3] - b[1])).collect();
    let mut sorted = sizes.clone();
    sorted.sort_by(f32::total_cmp);
    // A character is about as high as a long stroke.
    let Some(&high) = sorted.get(sorted.len() * 4 / 5) else { return (Vec::new(), 0.0) };
    let high = high.max(1e-3);
    let dots = dots(strokes, high / 10.0);
    let wide = bounds(strokes.iter().flatten());
    let t = if wide[2] - wide[0] > 4.0 * high { slope(&dots, high) } else { 0.0 };
    let row = high / 8.0;
    let low = dots.iter().map(|d| d.1 - d.0 * t).fold(f32::MAX, f32::min);
    let at = |d: &(f32, f32, usize)| ((d.1 - d.0 * t - low) / row) as usize;
    let mut rows = vec![0f32; dots.iter().map(at).max().unwrap_or(0) + 1];
    for d in &dots {
        rows[at(d)] += 1.0;
    }
    let smooth: Vec<f32> = (0..rows.len()).map(|k| (rows[k.saturating_sub(1)] + 2.0 * rows[k] + rows[(k + 1).min(rows.len() - 1)]) / 4.0).collect();
    // Cuts where the rows hold much less ink than the fullest rows near them on both sides.
    let near = 10;
    let mut cuts: Vec<usize> = Vec::new();
    for k in 1..rows.len().saturating_sub(1) {
        let above = smooth[k.saturating_sub(near)..k].iter().copied().fold(0.0, f32::max);
        let below = smooth[k + 1..(k + 1 + near).min(rows.len())].iter().copied().fold(0.0, f32::max);
        if smooth[k] <= 0.22 * above.min(below) {
            match cuts.last_mut() {
                // One cut for a run of low rows: the lowest.
                Some(last) if k - *last <= 6 => {
                    if smooth[k] < smooth[*last] {
                        *last = k;
                    }
                }
                _ => cuts.push(k),
            }
        }
    }
    // Every stroke goes to the band that holds most of it.
    let band = |k: usize| cuts.iter().filter(|&&c| k > c).count();
    let mut held = vec![vec![0usize; cuts.len() + 1]; strokes.len()];
    for d in &dots {
        held[d.2][band(at(d))] += 1;
    }
    let mut out: Vec<Vec<usize>> = vec![Vec::new(); cuts.len() + 1];
    for (i, h) in held.iter().enumerate() {
        if let Some((k, _)) = h.iter().enumerate().max_by_key(|(_, n)| **n) {
            out[k].push(i);
        }
    }
    out.retain(|l| !l.is_empty());
    // A thin band of marks belongs to the line next to it.
    let extent = |l: &[usize]| {
        let b = l.iter().flat_map(|&i| &strokes[i]).map(|p| p.1 - p.0 * t);
        (b.clone().fold(f32::MAX, f32::min), b.fold(f32::MIN, f32::max))
    };
    let mut k = 0;
    while out.len() > 1 && k < out.len() {
        let (a, b) = extent(&out[k]);
        if b - a >= 0.45 * high {
            k += 1;
            continue;
        }
        let before = if k > 0 { a - extent(&out[k - 1]).1 } else { f32::MAX };
        let after = if k + 1 < out.len() { extent(&out[k + 1]).0 - b } else { f32::MAX };
        if before.min(after) > 0.6 * high {
            k += 1;
            continue;
        }
        let moved = out.remove(k);
        out[if before <= after { k - 1 } else { k }].extend(moved);
        k = 0;
    }
    (out, t)
}

/// Strokes drawn as a line's picture, level (their slope taken out).
pub fn draw(strokes: &[&Stroke], slope: f32) -> Picture {
    let level: Vec<Stroke> = strokes.iter().map(|s| s.iter().map(|p| (p.0 + p.1 * slope, p.1 - p.0 * slope)).collect()).collect();
    let b = bounds(level.iter().flatten());
    if b[2] < b[0] {
        return Picture { w: 0, h: 0, px: Vec::new() };
    }
    let (w, h) = (b[2] - b[0], b[3] - b[1]);
    // A line of one flat mark (a dash) is not blown up.
    let k = (HIGH - PEN) / h.max(w / 60.0).max(1e-3).max(if h < 0.25 * w { 0.4 * w.min(20.0 * h.max(1e-3)) } else { 0.0 });
    let r = PEN / 2.0;
    let (pw, ph) = (((w * k + PEN).ceil() as usize + 1).min(20_000), (h * k + PEN).ceil() as usize + 1);
    let mut px = vec![0f32; pw * ph];
    let place = |p: &(f32, f32)| ((p.0 - b[0]) * k + r, (p.1 - b[1]) * k + r);
    for s in &level {
        let ends: Vec<(f32, f32)> = s.iter().map(place).collect();
        let pairs: Vec<[(f32, f32); 2]> = if ends.len() == 1 { vec![[ends[0], ends[0]]] } else { ends.windows(2).map(|w| [w[0], w[1]]).collect() };
        for [p, q] in pairs {
            let (dx, dy) = (q.0 - p.0, q.1 - p.1);
            let long = dx * dx + dy * dy;
            let span = |a: f32, b: f32, n: usize| ((a.min(b) - r - 1.0).max(0.0) as usize, ((a.max(b) + r + 1.0).ceil().max(0.0) as usize).min(n));
            let ((x0, x1), (y0, y1)) = (span(p.0, q.0, pw), span(p.1, q.1, ph));
            for y in y0..y1 {
                for x in x0..x1 {
                    let (cx, cy) = (x as f32 + 0.5 - p.0, y as f32 + 0.5 - p.1);
                    let u = if long > 0.0 { ((cx * dx + cy * dy) / long).clamp(0.0, 1.0) } else { 0.0 };
                    let ink = (r + 0.5 - (cx - u * dx).hypot(cy - u * dy)).clamp(0.0, 1.0);
                    let o = &mut px[y * pw + x];
                    *o = o.max(ink);
                }
            }
        }
    }
    Picture { w: pw, h: ph, px: px.into_iter().map(|v| (255.0 * (1.0 - v)) as u8).collect() }
}

/// A line of handwriting: its text, how sure that is (0 to 1), and which strokes it is of.
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub text: String,
    pub sure: f32,
    pub strokes: Vec<usize>,
}

/// The text of pen strokes, line by line.
pub fn read(strokes: &[Stroke], only: Only) -> Vec<Line> {
    let usable: Vec<usize> = (0..strokes.len()).filter(|&i| !strokes[i].is_empty() && strokes[i].iter().all(|p| p.0.is_finite() && p.1.is_finite())).collect();
    let mine: Vec<Stroke> = usable.iter().map(|&i| strokes[i].clone()).collect();
    let (lines, t) = lines(&mine);
    lines
        .into_iter()
        .map(|l| {
            let pic = draw(&l.iter().map(|&i| &mine[i]).collect::<Vec<_>>(), t);
            let mut read = read_line(&pic, only);
            // Who writes Hangul seldom mixes Hanja in: a few characters among it are misread ones.
            let count = |f: fn(char) -> bool| read.iter().filter(|c| f(c.c)).count();
            if only.hangul && only.han && count(is_hangul) > count(is_han) && count(is_han) > 0 {
                read = read_line(&pic, Only::KOREAN);
            }
            let sure = read.iter().map(|c| c.sure).sum::<f32>() / read.len().max(1) as f32;
            Line { text: read.iter().map(|c| c.c).collect(), sure, strokes: l.into_iter().map(|i| usable[i]).collect() }
        })
        .filter(|l| !l.text.is_empty())
        .collect()
}
