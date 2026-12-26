//! Hatch patterns: families of parallel dashed lines, cut off at the boundary.
use crate::geom::*;
use crate::model::Shape;

/// Angle in degrees, a point on the first line, shift along and across to the next line, dashes.
type Family = (f64, (f64, f64), (f64, f64), &'static [f64]);
/// Names, words and lines, for a scale of 1 in millimetres.
pub const PATTERNS: [(&str, &str, &str, &[Family]); 24] = [
    ("solid", "채움", "Solid", &[]),
    ("lines", "빗금", "Slanted lines", &[(45.0, (0.0, 0.0), (0.0, 3.0), &[])]),
    ("steel", "두 줄 빗금(강재)", "Steel", &[(45.0, (0.0, 0.0), (0.0, 6.0), &[]), (45.0, (0.0, 1.8), (0.0, 6.0), &[])]),
    ("brass", "실선·파선 빗금(황동)", "Brass", &[(45.0, (0.0, 0.0), (0.0, 6.0), &[]), (45.0, (0.0, 3.0), (0.0, 6.0), &[3.0, 1.5])]),
    ("plastic", "세 줄 빗금(수지)", "Plastic", &[(45.0, (0.0, 0.0), (0.0, 9.0), &[]), (45.0, (0.0, 1.5), (0.0, 9.0), &[]), (45.0, (0.0, 3.0), (0.0, 9.0), &[])]),
    ("lead", "교차 빗금(납)", "Lead", &[(45.0, (0.0, 0.0), (0.0, 3.0), &[]), (135.0, (0.0, 0.0), (0.0, 3.0), &[])]),
    ("horizontal", "가로줄", "Horizontal", &[(0.0, (0.0, 0.0), (0.0, 3.0), &[])]),
    ("vertical", "세로줄", "Vertical", &[(90.0, (0.0, 0.0), (0.0, 3.0), &[])]),
    ("net", "모눈", "Net", &[(0.0, (0.0, 0.0), (0.0, 3.0), &[]), (90.0, (0.0, 0.0), (0.0, 3.0), &[])]),
    ("brick", "벽돌", "Brick", &[(0.0, (0.0, 0.0), (0.0, 4.0), &[]), (90.0, (0.0, 0.0), (4.0, 5.0), &[4.0, 4.0])]),
    ("paving", "큰 블록", "Paving", &[(0.0, (0.0, 0.0), (0.0, 8.0), &[]), (90.0, (0.0, 0.0), (8.0, 8.0), &[8.0, 8.0])]),
    ("dash", "파선", "Dashes", &[(0.0, (0.0, 0.0), (2.5, 2.5), &[3.0, 2.0])]),
    ("dots", "점", "Dots", &[(0.0, (0.0, 0.0), (1.5, 1.5), &[0.0, 3.0])]),
    ("plus", "더하기", "Plus signs", &[(0.0, (-0.8, 0.0), (0.0, 5.0), &[1.6, 3.4]), (90.0, (0.0, -0.8), (0.0, 5.0), &[1.6, 3.4])]),
    ("triangles", "삼각형", "Triangles", &[(0.0, (0.0, 0.0), (0.0, 4.33), &[]), (60.0, (0.0, 0.0), (0.0, 4.33), &[]), (120.0, (0.0, 0.0), (0.0, 4.33), &[])]),
    ("honeycomb", "벌집", "Honeycomb", &[(0.0, (0.0, 0.0), (4.5, 2.598), &[3.0, 6.0]), (120.0, (0.0, 0.0), (4.5, 2.598), &[3.0, 6.0]), (60.0, (3.0, 0.0), (4.5, 2.598), &[3.0, 6.0])]),
    ("earth", "흙", "Earth", &[(0.0, (0.0, 0.0), (6.0, 6.0), &[6.0, 6.0]), (0.0, (0.0, 2.0), (6.0, 6.0), &[6.0, 6.0]), (0.0, (0.0, 4.0), (6.0, 6.0), &[6.0, 6.0]), (90.0, (7.0, -1.0), (6.0, 6.0), &[6.0, 6.0]), (90.0, (9.0, -1.0), (6.0, 6.0), &[6.0, 6.0]), (90.0, (11.0, -1.0), (6.0, 6.0), &[6.0, 6.0])]),
    ("insulation", "단열재", "Insulation", &[(60.0, (0.0, 0.0), (0.0, 3.0), &[]), (120.0, (0.0, 0.0), (0.0, 3.0), &[])]),
    ("concrete", "콘크리트", "Concrete", &[(50.0, (0.0, 0.0), (7.0, 5.1), &[1.0, 9.3]), (355.0, (2.0, 1.0), (6.1, 7.3), &[0.8, 8.4]), (100.0, (4.0, 3.0), (5.3, 6.7), &[0.9, 8.8]), (0.0, (0.5, 2.0), (3.7, 4.1), &[0.0, 5.9]), (30.0, (3.0, 0.5), (4.4, 5.3), &[0.0, 7.1])]),
    ("sand", "모래", "Sand", &[(37.0, (0.0, 0.0), (1.7, 2.1), &[0.0, 3.1]), (7.0, (0.6, 0.9), (2.3, 2.9), &[0.0, 4.3]), (72.0, (1.4, 0.3), (1.1, 3.7), &[0.0, 5.3])]),
    ("wood", "나무", "Wood", &[(0.0, (0.0, 0.0), (0.0, 5.0), &[]), (0.0, (0.0, 1.2), (9.0, 5.0), &[14.0, 4.0]), (0.0, (5.0, 2.6), (7.0, 5.0), &[9.0, 9.0]), (0.0, (2.0, 3.8), (4.0, 5.0), &[12.0, 6.0])]),
    ("water", "물", "Water", &[(0.0, (0.0, 0.0), (5.0, 4.0), &[6.0, 4.0]), (0.0, (1.5, 1.2), (5.0, 4.0), &[3.0, 7.0])]),
    ("grass", "풀", "Grass", &[(90.0, (0.0, 0.0), (5.0, 5.0), &[1.6, 8.4]), (60.0, (0.0, 0.0), (1.83, 6.83), &[1.4, 8.6]), (120.0, (0.0, 0.0), (6.83, 1.83), &[1.4, 8.6])]),
    ("glass", "유리", "Glass", &[(45.0, (0.0, 0.0), (0.0, 12.0), &[8.0, 4.0]), (45.0, (1.0, 0.0), (0.0, 12.0), &[5.0, 7.0]), (45.0, (2.0, 0.0), (0.0, 12.0), &[2.5, 9.5])]),
];

const MOST: usize = 60_000;

/// The lines of a pattern within the loops; None when it would be too dense to be seen as lines.
pub fn fill(loops: &[Vec<P>], pattern: &str, scale: f64, angle: f64) -> Option<Vec<(P, P)>> {
    let families = PATTERNS.iter().find(|p| p.0 == pattern).map_or(PATTERNS[1].3, |p| p.3);
    let mut out = vec![];
    for (deg, from, step, dash) in families {
        let turn = Map::turn(P(0.0, 0.0), angle);
        let dir = P::polar(1.0, deg.to_radians() + angle);
        let up = dir.left();
        let o = turn.dir(P(from.0, from.1) * scale);
        let (along, across) = (step.0 * scale, step.1 * scale);
        let local: Vec<Vec<P>> = loops.iter().map(|l| l.iter().map(|p| P((*p - o).dot(dir), (*p - o).dot(up))).collect()).collect();
        let b = Bounds::of(local.iter().flatten().copied());
        if b.empty() || !(across > 0.0) { continue }
        let (first, last) = ((b.min.1 / across).ceil(), (b.max.1 / across).floor());
        let cycle: f64 = dash.iter().sum::<f64>() * scale;
        let count = (last - first + 1.0).max(0.0) * if cycle > 0.0 { (b.size().0 / cycle).max(1.0) } else { 1.0 };
        if count > MOST as f64 { return None }
        let mut k = first;
        while k <= last {
            // A hair above the line, so that corners on it count once.
            let y = k * across;
            let cut = y + 1e-9 * across;
            let mut xs: Vec<f64> = vec![];
            for l in &local {
                for i in 0..l.len() {
                    let (a, b) = (l[i], l[(i + 1) % l.len()]);
                    if (a.1 > cut) != (b.1 > cut) { xs.push(a.0 + (cut - a.1) / (b.1 - a.1) * (b.0 - a.0)) }
                }
            }
            xs.sort_by(f64::total_cmp);
            let back = |x: f64| o + dir * x + up * y;
            for w in xs.chunks_exact(2) {
                if cycle <= 0.0 { out.push((back(w[0]), back(w[1]))); continue }
                let shift = k * along;
                let mut x = shift + ((w[0] - shift) / cycle).floor() * cycle;
                while x < w[1] {
                    let mut at = x;
                    for (i, d) in dash.iter().enumerate() {
                        let d = d * scale;
                        if i % 2 == 0 {
                            let (s, e) = (at.max(w[0]), (at + d).min(w[1]));
                            if d == 0.0 { if at >= w[0] && at <= w[1] { out.push((back(at), back(at))) } } else if s < e { out.push((back(s), back(e))) }
                        }
                        at += d;
                    }
                    x += cycle;
                }
            }
            k += 1.0;
        }
    }
    Some(out)
}

/// The smallest closed ways around p, made of pieces of the curves between their crossings,
/// and the closed ways within it. This is how a hatch finds its boundary from one click.
pub fn around(curves: &[Curve], p: P) -> Option<Vec<Vec<Shape>>> {
    // Cut everything where it meets something else.
    let boxes: Vec<Bounds> = curves.iter().map(|c| c.bounds().grown(1e-6)).collect();
    let mut cuts: Vec<Vec<f64>> = curves.iter().map(|c| if c.closed() { vec![0.0, 0.5, 1.0] } else { vec![0.0, 1.0] }).collect();
    for i in 0..curves.len() {
        for j in i + 1..curves.len() {
            if boxes[i].touches(&boxes[j]) {
                for (_, t, u) in meet(&curves[i], &curves[j]) { cuts[i].push(t); cuts[j].push(u) }
            }
        }
    }
    let mut nodes: Vec<P> = vec![];
    let mut node = |q: P| nodes.iter().position(|n| n.dist(q) < 1e-5).unwrap_or_else(|| { nodes.push(q); nodes.len() - 1 });
    // Every piece in both directions: from, to, curve.
    let mut ways: Vec<(usize, usize, Curve)> = vec![];
    for (c, t) in curves.iter().zip(&mut cuts) {
        t.sort_by(f64::total_cmp);
        for w in t.windows(2) {
            let s = c.sub(w[0], w[1]);
            if w[1] - w[0] < 1e-9 || s.length() < 1e-5 { continue }
            let (a, b) = (node(s.start()), node(s.end()));
            ways.push((a, b, s.clone()));
            ways.push((b, a, s.reversed()));
        }
    }
    // Loose ends lead nowhere.
    loop {
        let n = ways.len();
        let mut degree = vec![0; nodes.len()];
        ways.iter().for_each(|w| degree[w.0] += 1);
        ways.retain(|w| degree[w.0] > 1 && degree[w.1] > 1);
        if ways.len() == n { break }
    }
    // At every node take the next way clockwise: that walks round each face with it on the left.
    let lean = |w: &Curve, end: bool| -> (f64, f64) {
        let l = w.length();
        let t = (1e-3f64).min(0.25).max(1e-4 / l.max(1e-4)).min(0.5);
        if end { ((w.at(1.0 - t) - w.end()).angle(), 0.0) } else { ((w.at(t) - w.start()).angle(), 0.0) }
    };
    let mut used = vec![false; ways.len()];
    let mut faces: Vec<(f64, Vec<Curve>, Vec<P>)> = vec![];
    for i in 0..ways.len() {
        if used[i] { continue }
        let (mut at, mut face) = (i, vec![]);
        while !used[at] {
            used[at] = true;
            face.push(ways[at].2.clone());
            let back = lean(&ways[at].2, true).0;
            let twin = at ^ 1;
            let to = ways[at].1;
            let next = (0..ways.len()).filter(|k| ways[*k].0 == to && !same_way(&ways, *k, at, twin)).min_by(|a, b| {
                let turn = |k: usize| { let d = norm(back - lean(&ways[k].2, false).0); if d < 1e-9 { std::f64::consts::TAU } else { d } };
                turn(*a).total_cmp(&turn(*b))
            });
            match next { Some(n) => at = n, None => break }
        }
        let area: f64 = face.iter().map(Curve::swept).sum();
        let flat = crate::model::flat_chain(&face, 0.02);
        faces.push((area, face, flat));
    }
    let outer = faces.iter().filter(|f| f.0 > 1e-9 && inside(std::slice::from_ref(&f.2), p)).min_by(|a, b| a.0.total_cmp(&b.0))?;
    let shapes = |c: &[Curve]| c.iter().map(crate::model::from_curve).collect::<Vec<_>>();
    let mut out = vec![shapes(&outer.1)];
    // Islands: the outsides of what stands free within.
    let mut islands: Vec<&(f64, Vec<Curve>, Vec<P>)> = faces.iter().filter(|f| f.0 < -1e-9 && f.0.abs() < outer.0 && inside(std::slice::from_ref(&outer.2), f.2[0]) && outer.1.iter().all(|c| c.distance(f.2[0]) > 1e-4)).collect();
    islands.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut kept: Vec<&(f64, Vec<Curve>, Vec<P>)> = vec![];
    for f in islands {
        if kept.iter().all(|k| !inside(std::slice::from_ref(&k.2), f.2[0])) { kept.push(f); out.push(shapes(&f.1)) }
    }
    Some(out)
}
fn same_way(ways: &[(usize, usize, Curve)], k: usize, at: usize, _twin: usize) -> bool {
    // The way straight back along the piece just walked.
    ways[k].0 == ways[at].1 && ways[k].1 == ways[at].0 && ways[k].2.at(0.5).dist(ways[at].2.at(0.5)) < 1e-6
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    fn square(a: f64, b: f64) -> Vec<P> {
        vec![P(a, a), P(b, a), P(b, b), P(a, b)]
    }
    #[test]
    fn lines_stay_inside_and_spare_holes() {
        let l = [square(0.0, 30.0), square(10.0, 20.0)];
        for p in PATTERNS.iter().skip(1) {
            let f = fill(&l, p.0, 1.0, 0.3).unwrap();
            assert!(!f.is_empty(), "{}", p.0);
            for (a, b) in f {
                assert!(inside(&l, a.mid(b)) || a.dist(b) < 1e-6, "{}: {a:?} {b:?}", p.0);
            }
        }
        let f = fill(&l, "horizontal", 1.0, 0.0).unwrap();
        let total: f64 = f.iter().map(|(a, b)| a.dist(*b)).sum();
        assert!((total * 3.0 - 800.0).abs() < 100.0, "length times distance is about the area: {}", total * 3.0);
        assert!(fill(&[square(0.0, 1e6)], "sand", 0.01, 0.0).is_none());
    }
    #[test]
    fn a_click_finds_its_boundary() {
        let l = |a: P, b: P| Curve::Line(a, b);
        // Lines that run past each other, a circle within, a loose end.
        let c = vec![l(P(-5.0, 0.0), P(25.0, 0.0)), l(P(20.0, -5.0), P(20.0, 25.0)), l(P(25.0, 20.0), P(-5.0, 20.0)), l(P(0.0, 25.0), P(0.0, -5.0)), Curve::Arc(P(10.0, 10.0), 3.0, 0.0, TAU), l(P(0.0, 5.0), P(4.0, 5.0))];
        let b = around(&c, P(3.0, 15.0)).unwrap();
        assert_eq!(b.len(), 2, "outside and the circle");
        let area = |s: &[Shape]| s.iter().flat_map(Shape::curves).map(|c| c.swept()).sum::<f64>();
        assert!((area(&b[0]) - 400.0).abs() < 1e-6 && (area(&b[1]).abs() - 9.0 * std::f64::consts::PI).abs() < 1e-6);
        let hole = around(&c, P(10.0, 10.0)).unwrap();
        assert!(hole.len() == 1 && (area(&hole[0]) - 9.0 * std::f64::consts::PI).abs() < 1e-6);
        assert!(around(&c, P(40.0, 40.0)).is_none());
    }
}
