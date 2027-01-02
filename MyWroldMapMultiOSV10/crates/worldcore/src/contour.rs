//! Contour lines: marching squares over the grid, the pieces joined into whole lines.
use crate::raster::Grid;
use std::collections::HashMap;

pub struct Line {
    pub level: f64,
    /// Metres from the middle. Closed lines end where they begin.
    pub points: Vec<[f32; 2]>,
}

/// A step that gives a readable number of lines: 1, 2, 5, 10, 20 … metres.
pub fn step(g: &Grid) -> f64 {
    let [a, b] = g.range();
    let want = (f64::from(b - a) / 25.0).max(1.0);
    let p = 10f64.powf(want.log10().floor());
    [1.0, 2.0, 5.0, 10.0].into_iter().map(|k| k * p).find(|s| *s >= want).unwrap_or(p * 10.0)
}

pub fn lines(g: &Grid, step: f64, skip: usize) -> Vec<Line> {
    let k = skip.max(1);
    let (nx, ny) = ((g.nx - 1) / k + 1, (g.ny - 1) / k + 1);
    let z = |i: usize, j: usize| f64::from(g.z[j * k * g.nx + i * k]);
    // Pieces by level; each end is an edge of the grid: 2 × point, +1 for the edge to the south.
    let mut pieces: HashMap<i64, Vec<[usize; 2]>> = HashMap::new();
    for j in 0..ny - 1 {
        for i in 0..nx - 1 {
            let q = [z(i, j), z(i + 1, j), z(i + 1, j + 1), z(i, j + 1)];
            let (lo, hi) = (q.iter().copied().fold(f64::MAX, f64::min), q.iter().copied().fold(f64::MIN, f64::max));
            let at = j * nx + i;
            let edge = [2 * at, 2 * (at + 1) + 1, 2 * (at + nx), 2 * at + 1];
            for n in (lo / step).ceil() as i64..=(hi / step).floor() as i64 {
                let level = n as f64 * step;
                let up = |a: f64| a >= level;
                let hit: Vec<usize> = (0..4).filter(|e| up(q[*e]) != up(q[(e + 1) % 4])).collect();
                let out = pieces.entry(n).or_default();
                match hit[..] {
                    [a, b] => out.push([edge[a], edge[b]]),
                    [..] if hit.len() == 4 => {
                        // A saddle: the middle says which corners belong together.
                        let mid = up(q.iter().sum::<f64>() / 4.0);
                        let pairs = if mid == up(q[0]) { [[0, 1], [2, 3]] } else { [[3, 0], [1, 2]] };
                        out.extend(pairs.map(|p| [edge[p[0]], edge[p[1]]]));
                    }
                    _ => {}
                }
            }
        }
    }
    let mut levels: Vec<i64> = pieces.keys().copied().collect();
    levels.sort_unstable();
    let mut all = vec![];
    for n in levels {
        let level = n as f64 * step;
        let list = &pieces[&n];
        let point = |e: usize| {
            let (i, j) = (e / 2 % nx, e / 2 / nx);
            let (a, b) = if e % 2 == 0 { ([i, j], [i + 1, j]) } else { ([i, j], [i, j + 1]) };
            let (za, zb) = (z(a[0], a[1]), z(b[0], b[1]));
            let t = ((level - za) / (zb - za)).clamp(0.0, 1.0);
            let (p, q) = (g.xy(a[0] * k, a[1] * k), g.xy(b[0] * k, b[1] * k));
            [(p[0] + (q[0] - p[0]) * t) as f32, (p[1] + (q[1] - p[1]) * t) as f32]
        };
        let mut at: HashMap<usize, Vec<usize>> = HashMap::new();
        for (i, p) in list.iter().enumerate() {
            for e in p {
                at.entry(*e).or_default().push(i);
            }
        }
        let mut used = vec![false; list.len()];
        let walk = |start: usize, from: usize, used: &mut Vec<bool>| {
            let (mut out, mut e, mut i) = (vec![], from, start);
            loop {
                used[i] = true;
                e = if list[i][0] == e { list[i][1] } else { list[i][0] };
                out.push(e);
                match at[&e].iter().find(|n| !used[**n]) {
                    Some(n) => i = *n,
                    None => return out,
                }
            }
        };
        for i in 0..list.len() {
            if used[i] {
                continue;
            }
            let [a, b] = list[i];
            let ahead = walk(i, a, &mut used);
            // The other way from the same start, unless the line has closed.
            let mut line: Vec<usize> = match at[&a].iter().find(|n| !used[**n]) {
                Some(n) => walk(*n, a, &mut used).into_iter().rev().collect(),
                None => vec![],
            };
            let _ = b;
            line.push(a);
            line.extend(ahead);
            all.push(Line { level, points: line.into_iter().map(point).collect() });
        }
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::Region;

    fn cone() -> Grid {
        let n = 101;
        let mut g = Grid { region: Region { lon: 0.0, lat: 0.0, w: 1000.0, h: 1000.0 }, nx: n, ny: n, z: vec![0.0; n * n] };
        for k in 0..n * n {
            let [x, y] = g.xy(k % n, k / n);
            g.z[k] = (500.0 - x.hypot(y)) as f32;
        }
        g
    }
    #[test]
    fn a_cone_has_rings() {
        let l = lines(&cone(), 100.0, 1);
        let inner: Vec<&Line> = l.iter().filter(|l| l.level > 0.0 && l.level < 500.0).collect();
        assert_eq!(inner.len(), 4);
        for l in inner {
            assert_eq!(l.points.first(), l.points.last(), "closed");
            for p in &l.points {
                assert!((f64::from(p[0].hypot(p[1])) - (500.0 - l.level)).abs() < 1.0);
            }
        }
    }
    #[test]
    fn open_lines_are_whole() {
        let n = 41;
        let g = Grid { region: Region { lon: 0.0, lat: 0.0, w: 400.0, h: 400.0 }, nx: n, ny: n, z: (0..n * n).map(|k| (k % n) as f32 + 0.5).collect() };
        let l = lines(&g, 10.0, 1);
        assert_eq!(l.len(), 4);
        assert!(l.iter().all(|l| l.points.len() == n));
        assert_eq!(step(&g), 2.0);
    }
}
