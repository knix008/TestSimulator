//! Trace bitmap, the pixel part: colours reduced by k-means, the outline of each colour's area traced
//! along pixel edges, simplified and written as one even-odd path per colour, largest area first.
//! (Reading the picture file is the desktop side's; the web build hands in pixels.)

use serde::Serialize;
use std::collections::HashMap;

#[derive(Serialize, Debug, PartialEq)]
pub struct TracedPath {
    pub d: String,
    pub fill: String,
}

/// k-means on (sampled) opaque pixels, starting from colours spread along the brightness range.
pub fn quantize(rgba: &[u8], k: usize, iterations: usize) -> Vec<[f64; 3]> {
    let n = rgba.len() / 4;
    let step = (n / 6000).max(1);
    let mut samples: Vec<[f64; 3]> = (0..n).step_by(step).filter(|&i| rgba[i * 4 + 3] > 127).map(|i| [f64::from(rgba[i * 4]), f64::from(rgba[i * 4 + 1]), f64::from(rgba[i * 4 + 2])]).collect();
    if samples.is_empty() || k == 0 {
        return Vec::new();
    }
    samples.sort_by(|a, b| (a[0] + a[1] + a[2]).total_cmp(&(b[0] + b[1] + b[2])));
    let count = k.min(samples.len());
    let mut centers: Vec<[f64; 3]> = (0..count).map(|i| samples[((i as f64 + 0.5) * samples.len() as f64 / count as f64) as usize]).collect();
    for _ in 0..iterations {
        let mut sums = vec![[0.0f64; 4]; centers.len()];
        for s in &samples {
            let best = nearest(&centers, s[0], s[1], s[2]);
            let sum = &mut sums[best];
            sum[0] += s[0];
            sum[1] += s[1];
            sum[2] += s[2];
            sum[3] += 1.0;
        }
        for (c, sum) in centers.iter_mut().zip(&sums) {
            if sum[3] > 0.0 {
                *c = [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]];
            }
        }
    }
    centers
}

fn nearest(centers: &[[f64; 3]], r: f64, g: f64, b: f64) -> usize {
    let mut best = 0;
    let mut bd = f64::INFINITY;
    for (i, c) in centers.iter().enumerate() {
        let d = (c[0] - r).powi(2) + (c[1] - g).powi(2) + (c[2] - b).powi(2);
        if d < bd {
            bd = d;
            best = i;
        }
    }
    best
}

/// The closed outlines of the cells labelled `want`: loops of corner points (grid units), each
/// keeping the area on its right.
pub fn trace_label(labels: &[i16], w: usize, h: usize, want: i16) -> Vec<Vec<(i32, i32)>> {
    let key = |x: usize, y: usize| y * (w + 1) + x;
    let at = |x: isize, y: isize| x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h && labels[y as usize * w + x as usize] == want;
    let mut next: HashMap<usize, Vec<usize>> = HashMap::new();
    let mut order: Vec<usize> = Vec::new();
    let mut add = |a: usize, b: usize| {
        let list = next.entry(a).or_insert_with(|| {
            order.push(a);
            Vec::new()
        });
        list.push(b);
    };
    for y in 0..h {
        for x in 0..w {
            let (xi, yi) = (x as isize, y as isize);
            if !at(xi, yi) {
                continue;
            }
            if !at(xi, yi - 1) {
                add(key(x, y), key(x + 1, y));
            }
            if !at(xi + 1, yi) {
                add(key(x + 1, y), key(x + 1, y + 1));
            }
            if !at(xi, yi + 1) {
                add(key(x + 1, y + 1), key(x, y + 1));
            }
            if !at(xi - 1, yi) {
                add(key(x, y + 1), key(x, y));
            }
        }
    }
    let mut loops = Vec::new();
    for start in order {
        loop {
            let has_edges = next.get(&start).is_some_and(|l| !l.is_empty());
            if !has_edges {
                break;
            }
            let mut ring = Vec::new();
            let mut k = start;
            let mut guard = 0;
            while guard < 1_000_000 {
                guard += 1;
                let Some(to) = next.get_mut(&k).and_then(Vec::pop) else { break };
                ring.push(((k % (w + 1)) as i32, (k / (w + 1)) as i32));
                k = to;
                if k == start {
                    break;
                }
            }
            if ring.len() >= 4 {
                loops.push(ring);
            }
        }
    }
    loops
}

/// Ramer–Douglas–Peucker on a polyline.
pub fn simplify(points: &[(f64, f64)], epsilon: f64) -> Vec<(f64, f64)> {
    if points.len() < 3 {
        return points.to_vec();
    }
    let mut keep = vec![false; points.len()];
    keep[0] = true;
    keep[points.len() - 1] = true;
    let mut stack = vec![(0usize, points.len() - 1)];
    while let Some((s, e)) = stack.pop() {
        let (a, b) = (points[s], points[e]);
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let len = dx * dx + dy * dy;
        let mut max = 0.0;
        let mut index = 0;
        for (i, p) in points.iter().enumerate().take(e).skip(s + 1) {
            let t = if len > 0.0 { (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len).clamp(0.0, 1.0) } else { 0.0 };
            let d = (p.0 - (a.0 + t * dx)).hypot(p.1 - (a.1 + t * dy));
            if d > max {
                max = d;
                index = i;
            }
        }
        if max > epsilon && index > 0 {
            keep[index] = true;
            stack.push((s, index));
            stack.push((index, e));
        }
    }
    points.iter().zip(keep).filter(|(_, k)| *k).map(|(p, _)| *p).collect()
}

/// Numbers the way the page writes them.
pub fn fmt(v: f64, precision: usize) -> String {
    crate::geom::fmt(v, precision)
}

fn hex(c: &[f64; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", c[0].round().clamp(0.0, 255.0) as u8, c[1].round().clamp(0.0, 255.0) as u8, c[2].round().clamp(0.0, 255.0) as u8)
}

/// Traces straight RGBA pixels already at grid size.
pub fn trace_pixels(rgba: &[u8], w: usize, h: usize, colors: usize) -> Vec<TracedPath> {
    let centers = quantize(rgba, colors.clamp(2, 64), 8);
    let mut labels = vec![-1i16; w * h];
    let mut counts = vec![0usize; centers.len()];
    for i in 0..w * h {
        if rgba[i * 4 + 3] < 128 {
            continue;
        }
        let best = nearest(&centers, f64::from(rgba[i * 4]), f64::from(rgba[i * 4 + 1]), f64::from(rgba[i * 4 + 2]));
        labels[i] = best as i16;
        counts[best] += 1;
    }
    // Large areas first (drawn below), small details on top.
    let mut order: Vec<usize> = (0..centers.len()).collect();
    order.sort_by(|a, b| counts[*b].cmp(&counts[*a]));
    let mut out = Vec::new();
    for ci in order {
        if counts[ci] == 0 {
            continue;
        }
        let mut d = String::new();
        for ring in trace_label(&labels, w, h, ci as i16) {
            let mut pts: Vec<(f64, f64)> = ring.iter().map(|&(x, y)| (f64::from(x), f64::from(y))).collect();
            pts.push(pts[0]);
            let mut kept = simplify(&pts, 0.6);
            kept.pop();
            if kept.len() < 3 {
                continue;
            }
            for (i, p) in kept.iter().enumerate() {
                if !d.is_empty() {
                    d.push(' ');
                }
                d.push(if i == 0 { 'M' } else { 'L' });
                d.push_str(&fmt(p.0, 2));
                d.push(' ');
                d.push_str(&fmt(p.1, 2));
            }
            d.push_str(" Z");
        }
        if !d.is_empty() {
            out.push(TracedPath { d, fill: hex(&centers[ci]) });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_square_is_one_loop_of_its_four_corners() {
        // 4 × 4 grid with a 2 × 2 block in the middle.
        let mut labels = vec![-1i16; 16];
        for (x, y) in [(1, 1), (2, 1), (1, 2), (2, 2)] {
            labels[y * 4 + x] = 0;
        }
        let loops = trace_label(&labels, 4, 4, 0);
        assert_eq!(loops.len(), 1);
        let pts: Vec<(f64, f64)> = loops[0].iter().map(|&(x, y)| (f64::from(x), f64::from(y))).chain(std::iter::once((f64::from(loops[0][0].0), f64::from(loops[0][0].1)))).collect();
        let mut kept = simplify(&pts, 0.6);
        kept.pop();
        let mut corners: Vec<(i32, i32)> = kept.iter().map(|p| (p.0 as i32, p.1 as i32)).collect();
        corners.sort_unstable();
        assert_eq!(corners, vec![(1, 1), (1, 3), (3, 1), (3, 3)]);
    }

    #[test]
    fn two_colours_give_two_paths_largest_first() {
        // 10 × 10: red everywhere, a blue 3 × 3 square.
        let (w, h) = (10usize, 10usize);
        let mut px = vec![0u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let blue = (4..7).contains(&x) && (4..7).contains(&y);
                px[(y * w + x) * 4..(y * w + x) * 4 + 4].copy_from_slice(if blue { &[0, 0, 255, 255] } else { &[255, 0, 0, 255] });
            }
        }
        let paths = trace_pixels(&px, w, h, 2);
        assert_eq!(paths.len(), 2);
        assert_eq!(paths[0].fill, "#ff0000");
        assert_eq!(paths[1].fill, "#0000ff");
        assert!(paths[1].d.starts_with('M') && paths[1].d.ends_with('Z'));
        // The red area has the outer outline and the hole.
        assert_eq!(paths[0].d.matches('M').count(), 2);
    }

    #[test]
    fn numbers_like_the_page() {
        assert_eq!(fmt(1.5, 2), "1.5");
        assert_eq!(fmt(2.0, 2), "2");
        assert_eq!(fmt(-0.0001, 2), "0");
        assert_eq!(fmt(3.14159, 2), "3.14");
    }

}
