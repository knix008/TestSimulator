//! Constructions: tangents, circles that touch, ellipses from conditions, regular shapes.
use crate::geom::*;
use crate::model::{line, poly, Node, Shape};
use std::f64::consts::{PI, TAU};

/// What a circle can touch: a line with its direction, or a circle; a point is a circle without a size.
#[derive(Clone, Copy, Debug)]
pub enum Touch {
    Line(P, P),
    Round(P, f64),
}
impl Touch {
    pub fn of(c: &Curve) -> Option<Touch> {
        match c {
            Curve::Line(a, b) => Some(Touch::Line(*a, (*b - *a).unit())),
            Curve::Arc(c, r, ..) => Some(Touch::Round(*c, *r)),
            _ => None,
        }
    }
    pub fn point(&self, centre: P) -> P {
        match self {
            Touch::Line(a, d) => *a + *d * (centre - *a).dot(*d),
            Touch::Round(c, r) => *c + (centre - *c).unit() * *r,
        }
    }
    fn touches(&self, centre: P, r: f64) -> bool {
        let tol = 1e-6 * r.max(1.0);
        match self {
            Touch::Line(..) => (self.point(centre).dist(centre) - r).abs() < tol,
            Touch::Round(c, q) => { let d = c.dist(centre); (d - r - q).abs() < tol || (d - (r - q).abs()).abs() < tol }
        }
    }
}

/// Every circle that touches all three.
pub fn touching(t: [Touch; 3]) -> Vec<(P, f64)> {
    // Each condition is k·(x²+y²−r²) + a·x + b·y + c·r + d = 0. Differences of the round ones are linear.
    let row = |t: &Touch, s: f64| -> [f64; 5] {
        match t {
            Touch::Line(p, d) => { let n = d.left(); [0.0, n.0, n.1, -s, -n.dot(*p)] }
            Touch::Round(c, r) => [1.0, -2.0 * c.0, -2.0 * c.1, -2.0 * s * r, c.dot(*c) - r * r],
        }
    };
    let mut out: Vec<(P, f64)> = vec![];
    for m in 0..8 {
        let mut rows: Vec<[f64; 5]> = (0..3).map(|i| row(&t[i], if m >> i & 1 == 0 { 1.0 } else { -1.0 })).collect();
        rows.sort_by(|a, b| b[0].total_cmp(&a[0]));
        let mut found = vec![];
        let sub = |a: [f64; 5], b: [f64; 5]| -> [f64; 5] { std::array::from_fn(|i| a[i] - b[i]) };
        let round = rows[0][0] > 0.5;
        let lin: Vec<[f64; 5]> = if round { rows[1..].iter().map(|r| if r[0] > 0.5 { sub(*r, rows[0]) } else { *r }).collect() } else { rows.clone() };
        let v = |r: [f64; 5]| [r[1], r[2], r[3]];
        let x3 = |a: [f64; 3], b: [f64; 3]| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        let dot = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        let dir = x3(v(lin[0]), v(lin[1]));
        let dd = dot(dir, dir);
        if dd < 1e-18 {
            continue;
        }
        // A point on both planes.
        let (a, b) = (x3(v(lin[1]), dir), x3(dir, v(lin[0])));
        let q: [f64; 3] = std::array::from_fn(|i| (a[i] * -lin[0][4] + b[i] * -lin[1][4]) / dd);
        let on = |s: f64| (P(q[0] + dir[0] * s, q[1] + dir[1] * s), q[2] + dir[2] * s);
        if round {
            let r = rows[0];
            let form = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] - a[2] * b[2];
            let (qa, qb, qc) = (form(dir, dir), 2.0 * form(q, dir) + dot(v(r), dir), form(q, q) + dot(v(r), q) + r[4]);
            if qa.abs() < 1e-12 * dd {
                if qb.abs() > 1e-12 { found.push(on(-qc / qb)) }
            } else {
                let disc = qb * qb - 4.0 * qa * qc;
                if disc > -1e-9 * qb * qb {
                    let s = disc.max(0.0).sqrt();
                    found.extend([on((-qb + s) / (2.0 * qa)), on((-qb - s) / (2.0 * qa))]);
                }
            }
        } else {
            let k = dot(v(lin[2]), dir);
            if k.abs() > 1e-12 { found.push(on(-(dot(v(lin[2]), q) + lin[2][4]) / k)) }
        }
        for (c, r) in found {
            if r > 1e-9 && r < 1e9 && c.finite() && t.iter().all(|t| t.touches(c, r)) && out.iter().all(|o| o.0.dist(c) + (o.1 - r).abs() > 1e-6) {
                out.push((c, r));
            }
        }
    }
    out
}

/// The centres of the circles of radius r that touch both.
pub fn touching_two(a: Touch, b: Touch, r: f64) -> Vec<P> {
    let around = |t: Touch| -> Vec<Curve> {
        match t {
            Touch::Line(p, d) => [r, -r].map(|k| Curve::Line(p + d.left() * k, p + d.left() * k + d)).to_vec(),
            Touch::Round(c, q) => [q + r, (q - r).abs()].into_iter().filter(|k| *k > EPS).map(|k| Curve::Arc(c, k, 0.0, TAU)).collect(),
        }
    };
    let mut out: Vec<P> = vec![];
    for x in around(a) {
        for y in around(b) {
            let hits = match (&x, &y) {
                (Curve::Line(p, q), Curve::Line(r, s)) => cross(*p, *q, *r, *s).into_iter().collect(),
                (Curve::Line(p, q), Curve::Arc(c, r, ..)) | (Curve::Arc(c, r, ..), Curve::Line(p, q)) => line_circle(*p, *q, *c, *r),
                (Curve::Arc(c, r, ..), Curve::Arc(d, s, ..)) => circles(*c, *r, *d, *s),
                _ => vec![],
            };
            for h in hits {
                if out.iter().all(|o| o.dist(h) > 1e-7) { out.push(h) }
            }
        }
    }
    out
}

/// Of circles that touch, the one whose touching points are nearest to where the user pointed.
pub fn nearest_touch(all: Vec<(P, f64)>, t: &[(Touch, P)]) -> Option<(P, f64)> {
    let far = |c: &(P, f64)| t.iter().map(|(t, p)| t.point(c.0).dist(*p)).sum::<f64>();
    all.into_iter().min_by(|a, b| far(a).total_cmp(&far(b)))
}

/// Where tangents from p touch a curve.
pub fn feet(c: &Curve, p: P) -> Vec<P> {
    if let Curve::Arc(o, r, ..) = c {
        let d = o.dist(p);
        return if d < r - EPS { vec![] } else if d < r + EPS { vec![p] } else { circles(*o, *r, o.mid(p), d / 2.0) };
    }
    let side = |t: f64| (c.at(t) - p).cross(c.tangent(t));
    roots(side).into_iter().map(|t| c.at(t)).collect()
}
/// Where perpendiculars from p meet a curve.
pub fn plumbs(c: &Curve, p: P) -> Vec<P> {
    match c {
        Curve::Line(a, b) => { let d = (*b - *a).unit(); vec![*a + d * (p - *a).dot(d)] }
        Curve::Arc(o, r, ..) => { let d = (p - *o).unit() * *r; vec![*o + d, *o - d] }
        _ => roots(|t| (c.at(t) - p).dot(c.tangent(t))).into_iter().map(|t| c.at(t)).collect(),
    }
}
fn roots(f: impl Fn(f64) -> f64) -> Vec<f64> {
    let n = 360;
    let mut out = vec![];
    for i in 0..n {
        let (mut a, mut b) = (f64::from(i) / f64::from(n), f64::from(i + 1) / f64::from(n));
        let (fa, fb) = (f(a), f(b));
        if fa == 0.0 { out.push(a); continue }
        if fa * fb < 0.0 {
            for _ in 0..60 {
                let m = (a + b) / 2.0;
                if f(m) * fa > 0.0 { a = m } else { b = m }
            }
            out.push((a + b) / 2.0);
        }
    }
    out
}

/// The lines that touch both circles, each from the first to the second.
pub fn tangents(c: P, r: f64, d: P, s: f64) -> Vec<(P, P)> {
    let l = c.dist(d);
    let u = (d - c).unit();
    let mut out = vec![];
    for q in [s, -s] {
        let k = (r - q) / l;
        if l < EPS || k.abs() > 1.0 + 1e-12 { continue }
        let h = (1.0 - k * k).max(0.0).sqrt();
        for g in [h, -h] {
            let n = u * k + u.left() * g;
            out.push((c + n * r, d + n * q));
            if h < 1e-9 { break }
        }
    }
    out
}

/// The tangents of any two curves, by moving the foot along the first.
pub fn common_tangents(a: &Curve, b: &Curve) -> Vec<(P, P)> {
    if let (Curve::Arc(c, r, ..), Curve::Arc(d, s, ..)) = (a, b) {
        return tangents(*c, *r, *d, *s);
    }
    let mut out: Vec<(P, P)> = vec![];
    for (from, swap) in [(a, false), (b, true)] {
        let to = if swap { a } else { b };
        // A tangent of `from` touches `to` where the extreme distance to it changes sign.
        for high in [true, false] {
            let gap = |t: f64| {
                let (p, n) = (from.at(t), from.tangent(t).unit().left());
                let mut best = (f64::NEG_INFINITY, 0.0);
                for i in 0..=180 { let u = f64::from(i) / 180.0; let v = (to.at(u) - p).dot(n) * if high { 1.0 } else { -1.0 }; if v > best.0 { best = (v, u) } }
                let (mut x, mut y) = (best.1 - 1.0 / 180.0, best.1 + 1.0 / 180.0);
                let f = |u: f64| (to.at(u) - p).dot(n) * if high { 1.0 } else { -1.0 };
                for _ in 0..40 { let (m, k) = (x + (y - x) * 0.382, x + (y - x) * 0.618); if f(m) > f(k) { y = k } else { x = m } }
                (f((x + y) / 2.0), (x + y) / 2.0)
            };
            for t in roots(|t| gap(t).0) {
                let l = (from.at(t), to.at(gap(t).1));
                let l = if swap { (l.1, l.0) } else { l };
                if out.iter().all(|o| o.0.dist(l.0) + o.1.dist(l.1) > 1e-3) { out.push(l) }
            }
        }
    }
    out
}

/// The ellipse x = c + m·(unit circle) for the symmetric matrix [[a, b], [b, d]] of squared axes.
fn from_matrix(c: P, a: f64, b: f64, d: f64) -> Option<Shape> {
    let (h, g) = ((a + d) / 2.0, ((a - d) / 2.0).hypot(b));
    let (big, small) = (h + g, h - g);
    if !(small > 1e-18 && big.is_finite()) { return None }
    let t = 0.5 * (2.0 * b).atan2(a - d);
    Some(Shape::Ellipse { c, major: P::polar(big.sqrt(), t), ratio: (small / big).sqrt(), from: 0.0, sweep: TAU })
}
/// Solves a small linear system.
pub fn solve(mut m: Vec<Vec<f64>>) -> Option<Vec<f64>> {
    let n = m.len();
    for i in 0..n {
        let p = (i..n).max_by(|a, b| m[*a][i].abs().total_cmp(&m[*b][i].abs()))?;
        m.swap(i, p);
        if m[i][i].abs() < 1e-14 { return None }
        for r in 0..n {
            if r != i {
                let k = m[r][i] / m[i][i];
                for c in i..=n { let v = m[i][c]; m[r][c] -= k * v }
            }
        }
    }
    Some((0..n).map(|i| m[i][n] / m[i][i]).collect())
}
pub fn ellipse_axes(c: P, end: P, on: P) -> Option<Shape> {
    let m = end - c;
    let (x, y) = ((on - c).dot(m) / m.dot(m), (on - c).dot(m.left()) / m.dot(m));
    // Through the third point when it lies between the ends of the axis, else at its height.
    let k = if x.abs() < 1.0 - 1e-9 { y.abs() / (1.0 - x * x).sqrt() } else { y.abs() };
    upright(Shape::Ellipse { c, major: m, ratio: k, from: 0.0, sweep: TAU })
}
/// The longer axis is the major one.
pub fn upright(s: Shape) -> Option<Shape> {
    let s = match s {
        Shape::Ellipse { c, major, ratio, from, sweep } if ratio > 1.0 => Shape::Ellipse { c, major: major.left() * ratio, ratio: 1.0 / ratio, from: norm(from - PI / 2.0), sweep },
        s => s,
    };
    s.sound().then_some(s)
}
pub fn ellipse_foci(f: P, g: P, on: P) -> Option<Shape> {
    let a = (on.dist(f) + on.dist(g)) / 2.0;
    let e = f.dist(g) / 2.0;
    if a <= e + EPS { return None }
    let d = if e < EPS { P(1.0, 0.0) } else { (g - f).unit() };
    Some(Shape::Ellipse { c: f.mid(g), major: d * a, ratio: (a * a - e * e).sqrt() / a, from: 0.0, sweep: TAU })
}
/// Upright, through four points.
pub fn ellipse4(p: &[P]) -> Option<Shape> {
    let o = (p[0] + p[1] + p[2] + p[3]) * 0.25;
    let s = p.iter().map(|q| q.dist(o)).fold(EPS, f64::max);
    let v = solve(p.iter().map(|q| { let q = (*q - o) * (1.0 / s); vec![q.1 * q.1, q.0, q.1, 1.0, -q.0 * q.0] }).collect())?;
    let (b, c, d, e) = (v[0], v[1], v[2], v[3]);
    if b <= 1e-9 { return None }
    let m = P(-c / 2.0, -d / (2.0 * b));
    let k = m.0 * m.0 + b * m.1 * m.1 - e;
    from_matrix(o + m * s, k * s * s, 0.0, k / b * s * s)
}
pub fn ellipse_centre3(c: P, p: &[P]) -> Option<Shape> {
    let v = solve(p.iter().map(|q| { let q = *q - c; vec![q.0 * q.0, 2.0 * q.0 * q.1, q.1 * q.1, 1.0] }).collect())?;
    let det = v[0] * v[2] - v[1] * v[1];
    if det <= 0.0 || v[0] <= 0.0 { return None }
    from_matrix(c, v[2] / det, -v[1] / det, v[0] / det)
}
/// The largest ellipse that touches four lines; its centre lies between the middles of the diagonals.
pub fn ellipse_in(l: &[(P, P)]) -> Option<Shape> {
    // The corners in the order in which the lines go round.
    let mean = |v: &[P]| v.iter().fold(P(0.0, 0.0), |a, b| a + *b) * (1.0 / v.len() as f64);
    let mids: Vec<P> = l.iter().map(|s| s.0.mid(s.1)).collect();
    let o = mean(&mids);
    let mut l = l.to_vec();
    l.sort_by(|a, b| (a.0.mid(a.1) - o).angle().total_cmp(&(b.0.mid(b.1) - o).angle()));
    let at: Vec<P> = (0..4).map(|i| cross(l[i].0, l[i].1, l[(i + 1) % 4].0, l[(i + 1) % 4].1)).collect::<Option<_>>()?;
    let (m, n) = (at[0].mid(at[2]), at[1].mid(at[3]));
    let try_at = |c: P| {
        let rows: Vec<Vec<f64>> = (0..4).map(|i| { let q = (at[(i + 1) % 4] - at[i]).unit().left(); let d = (at[i] - c).dot(q); vec![q.0 * q.0, 2.0 * q.0 * q.1, q.1 * q.1, d * d] }).collect();
        // Three of the four conditions say it all; take three that are independent.
        let v = (0..4).find_map(|skip| solve(rows.iter().enumerate().filter(|r| r.0 != skip).map(|r| r.1.clone()).collect()))?;
        let det = v[0] * v[2] - v[1] * v[1];
        (det > 0.0 && v[0] > 0.0).then_some((det, v))
    };
    let best = if m.dist(n) < 1e-9 {
        // A parallelogram: all ellipses share the centre; the largest touches the middles of the sides.
        return ellipse_centre3(m, &[at[0].mid(at[1]), at[1].mid(at[2]), m + (at[0] - m) * 0.5f64.sqrt()]);
    } else {
        (1..400).filter_map(|i| { let c = m.lerp(n, f64::from(i) / 400.0); Some((c, try_at(c)?)) }).max_by(|a, b| a.1 .0.total_cmp(&b.1 .0))?
    };
    from_matrix(best.0, best.1 .1[0], best.1 .1[1], best.1 .1[2])
}

/// A regular polygon around c with a corner at p.
pub fn polygon(c: P, p: P, n: usize) -> Shape {
    let n = n.clamp(3, 9999);
    poly((0..n).map(|i| Map::turn(c, TAU * i as f64 / n as f64).at(p)), true)
}
/// A regular polygon with the side a–b, to its left.
pub fn polygon_side(a: P, b: P, n: usize) -> Shape {
    let n = n.clamp(3, 9999);
    let c = a.mid(b) + (b - a).left() * (0.5 / (PI / n as f64).tan());
    polygon(c, a, n)
}
pub fn rectangle(a: P, b: P, angle: f64, corner: &str, size: f64) -> Shape {
    let (turn, back) = (Map::turn(a, angle), Map::turn(a, -angle));
    let q = back.at(b);
    let c = [a, P(q.0, a.1), q, P(a.0, q.1)];
    let ccw = (q.0 - a.0) * (q.1 - a.1) > 0.0;
    let room = (q.0 - a.0).abs().min((q.1 - a.1).abs()) / 2.0;
    let s = size.min(room);
    let mut nodes = vec![];
    for i in 0..4 {
        if s < EPS || corner == "sharp" || corner.is_empty() {
            nodes.push(Node { p: c[i], bulge: 0.0 });
        } else {
            let (before, after) = ((c[(i + 3) % 4] - c[i]).unit(), (c[(i + 1) % 4] - c[i]).unit());
            let k = if corner == "round" { (PI / 8.0).tan() * if ccw { 1.0 } else { -1.0 } } else { 0.0 };
            nodes.push(Node { p: c[i] + before * s, bulge: k });
            nodes.push(Node { p: c[i] + after * s, bulge: 0.0 });
        }
    }
    Shape::Poly { nodes, closed: true }.moved(&turn)
}

/// The outline of a spur gear with involute flanks, and its pitch circle.
pub fn gear(c: P, module: f64, teeth: usize, pressure: f64, angle: f64) -> Vec<Shape> {
    let z = teeth.clamp(4, 400) as f64;
    let pitch = module * z / 2.0;
    let base = pitch * pressure.cos();
    let (tip, root) = (pitch + module, (pitch - 1.25 * module).max(module * 0.2));
    let inv = |a: f64| a.tan() - a;
    let half = |r: f64| { let a = (base / r.max(base)).acos(); PI / (2.0 * z) + inv(pressure) - inv(a) };
    let from = base.max(root);
    let mut nodes: Vec<Node> = vec![];
    for i in 0..z as usize {
        let mid = angle + TAU * i as f64 / z;
        let put = |nodes: &mut Vec<Node>, r: f64, a: f64| nodes.push(Node { p: c + P::polar(r, mid + a), bulge: 0.0 });
        if root < from { put(&mut nodes, root, -half(from)) }
        for k in 0..=8 { let r = from + (tip - from) * f64::from(k) / 8.0; put(&mut nodes, r, -half(r).max(0.0)) }
        let top = half(tip).max(0.0);
        if let Some(n) = nodes.last_mut() { n.bulge = crate::model::bulge(2.0 * top) }
        for k in (0..=8).rev() { let r = from + (tip - from) * f64::from(k) / 8.0; put(&mut nodes, r, half(r).max(0.0)) }
        if root < from { put(&mut nodes, root, half(from)) }
        if let Some(n) = nodes.last_mut() { n.bulge = crate::model::bulge((TAU / z - 2.0 * half(from)).max(0.0)) }
    }
    vec![Shape::Poly { nodes, closed: true }, Shape::Circle { c, r: pitch }]
}

/// The two lines that halve the angles between two lines, from where they cross.
pub fn bisectors(a: (P, P), b: (P, P), near: P, length: f64, n: usize) -> Vec<Shape> {
    let Some(x) = cross(a.0, a.1, b.0, b.1) else { return vec![] };
    let toward = |l: (P, P), p: P| { let d = (l.1 - l.0).unit(); if (p - x).dot(d) < 0.0 { -d } else { d } };
    let (u, v) = (toward(a, near), toward(b, near));
    let (s, w) = (u.angle(), { let d = norm(v.angle() - u.angle()); if d > PI { d - TAU } else { d } });
    (1..=n).map(|i| line(x, x + P::polar(length, s + w * i as f64 / (n + 1) as f64))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eight_circles_touch_three() {
        let t = [Touch::Round(P(0.0, 0.0), 2.0), Touch::Round(P(12.0, 0.0), 3.0), Touch::Round(P(5.0, 10.0), 1.0)];
        assert_eq!(touching(t).len(), 8);
        let lines = [Touch::Line(P(0.0, 0.0), P(1.0, 0.0)), Touch::Line(P(0.0, 0.0), P(0.0, 1.0)), Touch::Line(P(3.0, 0.0), P(-3.0, 4.0).unit())];
        let all = touching(lines);
        assert_eq!(all.len(), 4, "one inside a triangle, three outside");
        assert!(all.iter().any(|c| (c.1 - 1.0).abs() < 1e-9), "a 3-4-5 triangle holds a circle of radius 1");
        let through = touching([Touch::Round(P(0.0, 0.0), 0.0), Touch::Round(P(4.0, 0.0), 0.0), Touch::Line(P(0.0, 5.0), P(1.0, 0.0))]);
        assert!(!through.is_empty() && through.iter().all(|(c, r)| (c.dist(P(0.0, 0.0)) - r).abs() < 1e-6));
    }
    #[test]
    fn tangents_touch() {
        assert_eq!(tangents(P(0.0, 0.0), 2.0, P(10.0, 0.0), 3.0).len(), 4);
        assert_eq!(tangents(P(0.0, 0.0), 5.0, P(1.0, 0.0), 1.0).len(), 0);
        let e = Curve::Ell(P(0.0, 0.0), P(4.0, 0.0), 0.5, 0.0, TAU);
        for f in feet(&e, P(9.0, 3.0)) {
            assert!((f - P(9.0, 3.0)).unit().cross(e.tangent(e.nearest(f)).unit()).abs() < 1e-5);
        }
        let k = Curve::Arc(P(12.0, 1.0), 2.0, 0.0, TAU);
        let l = common_tangents(&e, &k);
        assert_eq!(l.len(), 4, "{l:?}");
        assert!(l.iter().all(|(a, b)| ((P(12.0, 1.0) - *a).cross((*b - *a).unit()).abs() - 2.0).abs() < 1e-4));
    }
    #[test]
    fn ellipses_meet_their_conditions() {
        let on = |s: &Shape, p: P| assert!(s.curves()[0].distance(p) < 1e-6, "{s:?} misses {p:?}");
        let q = [P(5.0, 0.0), P(0.0, 3.0), P(-5.0, 0.0), P(3.0, -2.4)];
        q.iter().for_each(|p| on(&ellipse4(&q).unwrap(), *p));
        let c = [P(4.0, 1.0), P(0.0, 3.0), P(-3.0, 2.0)];
        c.iter().for_each(|p| on(&ellipse_centre3(P(0.0, 0.0), &c).unwrap(), *p));
        for k in [[P(0.0, 0.0), P(10.0, 0.0), P(8.0, 6.0), P(1.0, 5.0)], [P(0.0, 0.0), P(10.0, 0.0), P(12.0, 6.0), P(2.0, 6.0)]] {
            let l: Vec<(P, P)> = (0..4).map(|i| (k[i], k[(i + 1) % 4])).collect();
            let e = ellipse_in(&l).unwrap();
            for (a, b) in l {
                let n = (b - a).unit().left();
                let b = e.curves()[0].flat(1e-5).iter().map(|p| (*p - a).dot(n)).fold(f64::INFINITY, f64::min);
                assert!(b.abs() < 1e-3, "{k:?}: {b}");
            }
        }
    }
    #[test]
    fn a_gear_has_its_teeth() {
        let g = gear(P(0.0, 0.0), 2.0, 20, 20f64.to_radians(), 0.0);
        let b = Bounds::of(g[0].curves().iter().flat_map(|c| c.flat(0.01)));
        assert!((b.size().0 - 44.0).abs() < 0.05, "outer diameter is m(z+2): {:?}", b.size());
    }
}
