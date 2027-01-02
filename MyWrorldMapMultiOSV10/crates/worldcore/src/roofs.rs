//! Roofs: the shapes the map knows, as planes over the outline, rings that narrow, or wings for
//! houses around a corner.
use crate::inside::within;

pub type P = [f64; 2];
/// The height (0 at the eaves, 1 at the ridge) as a·x + b·y + c.
pub type Plane = [f64; 3];

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape { Flat, Gabled, Hipped, HalfHipped, Pyramid, Skillion, Dome, Onion, Round, Mansard, Gambrel, Saltbox }
impl Shape {
    pub fn named(t: &str) -> Option<Shape> {
        Some(match t {
            "flat" => Shape::Flat,
            "gabled" | "crosspitched" | "sawtooth" | "side_hipped" => Shape::Gabled,
            "hipped" | "hipped-and-gabled" => Shape::Hipped,
            "half_hipped" | "half-hipped" => Shape::HalfHipped,
            "pyramidal" | "cone" | "conical" => Shape::Pyramid,
            "skillion" | "lean_to" | "shed" => Shape::Skillion,
            "dome" | "spherical" => Shape::Dome,
            "onion" => Shape::Onion,
            "round" | "barrel" => Shape::Round,
            "mansard" => Shape::Mansard,
            "gambrel" => Shape::Gambrel,
            "saltbox" | "double_saltbox" | "quadruple_saltbox" => Shape::Saltbox,
            _ => return None,
        })
    }
}
#[derive(Clone, Debug)]
pub struct Roof {
    pub shape: Shape,
    /// From the eaves to the ridge.
    pub high: f64,
    /// Where the slope looks, in degrees from north, clockwise.
    pub way: Option<f64>,
    /// The ridge runs along the short side.
    pub across: bool,
    pub colour: Option<[f32; 3]>,
    /// How far the eaves reach over the walls.
    pub over: f64,
}

/// The smallest rectangle around an outline: its middle, its long axis, half its length and width,
/// and how much of it the outline fills.
#[derive(Clone, Copy, Debug)]
pub struct Frame { pub c: P, pub u: P, pub l: f64, pub w: f64, pub fit: f64 }
impl Frame {
    pub fn of(r: &[P]) -> Frame {
        let mut best: Option<(f64, Frame)> = None;
        let mut edges: Vec<(f64, P)> = (0..r.len()).map(|i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); let d = [b[0] - a[0], b[1] - a[1]]; (d[0].hypot(d[1]), d) }).filter(|e| e.0 > 1e-3).collect();
        edges.sort_by(|a, b| b.0.total_cmp(&a.0));
        for (l, d) in edges.iter().take(12) {
            let u = [d[0] / l, d[1] / l];
            let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
            for p in r {
                for (k, v) in [p[0] * u[0] + p[1] * u[1], p[1] * u[0] - p[0] * u[1]].into_iter().enumerate() {
                    lo[k] = lo[k].min(v);
                    hi[k] = hi[k].max(v);
                }
            }
            let (x, y) = (hi[0] - lo[0], hi[1] - lo[1]);
            if best.as_ref().is_some_and(|b| b.0 <= x * y * 1.0001) {
                continue;
            }
            let (mx, my) = ((lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0);
            let c = [mx * u[0] - my * u[1], mx * u[1] + my * u[0]];
            let f = if x >= y { Frame { c, u, l: x / 2.0, w: y / 2.0, fit: 0.0 } } else { Frame { c, u: [-u[1], u[0]], l: y / 2.0, w: x / 2.0, fit: 0.0 } };
            best = Some((x * y, f));
        }
        let (all, mut f) = best.unwrap_or((0.0, Frame { c: r.first().copied().unwrap_or([0.0; 2]), u: [1.0, 0.0], l: 0.0, w: 0.0, fit: 0.0 }));
        f.fit = if all > 1e-6 { area(r) / all } else { 0.0 };
        f
    }
    pub fn to(&self, p: P) -> P {
        let d = [p[0] - self.c[0], p[1] - self.c[1]];
        [d[0] * self.u[0] + d[1] * self.u[1], d[1] * self.u[0] - d[0] * self.u[1]]
    }
    pub fn from(&self, p: P) -> P {
        [self.c[0] + p[0] * self.u[0] - p[1] * self.u[1], self.c[1] + p[0] * self.u[1] + p[1] * self.u[0]]
    }
    /// A rectangle within the frame as an outline, clockwise with north up.
    pub fn rect(&self, x0: f64, x1: f64, y0: f64, y1: f64) -> Vec<P> {
        [[x0, y0], [x0, y1], [x1, y1], [x1, y0]].map(|p| self.from(p)).to_vec()
    }
    /// A plane over the frame as one over the land.
    fn plane(&self, [a, b, c]: Plane) -> Plane {
        let (x, y) = (a * self.u[0] - b * self.u[1], a * self.u[1] + b * self.u[0]);
        [x, y, c - x * self.c[0] - y * self.c[1]]
    }
}
pub fn area(r: &[P]) -> f64 {
    // Close to the first corner the numbers are small and exact.
    let o = r.first().copied().unwrap_or([0.0; 2]);
    ((0..r.len()).map(|i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); (a[0] - o[0]) * (b[1] - o[1]) - (b[0] - o[0]) * (a[1] - o[1]) }).sum::<f64>() / 2.0).abs()
}
pub fn middle(r: &[P]) -> P {
    let o = r[0];
    let (mut s, mut x, mut y) = (0.0, 0.0, 0.0);
    for i in 0..r.len() {
        let (a, b) = (r[i], r[(i + 1) % r.len()]);
        let (a, b) = ([a[0] - o[0], a[1] - o[1]], [b[0] - o[0], b[1] - o[1]]);
        let k = a[0] * b[1] - b[0] * a[1];
        s += k;
        x += (a[0] + b[0]) * k;
        y += (a[1] + b[1]) * k;
    }
    if s.abs() < 1e-9 { o } else { [o[0] + x / s / 3.0, o[1] + y / s / 3.0] }
}

/// How a roof is made.
pub enum Form {
    Flat,
    /// The lowest of some planes.
    Planes(Vec<Plane>),
    /// The outline again and again: how wide, how high.
    Rings(P, Vec<[f64; 2]>),
    /// Rectangles that cross, each with planes of its own and a share of the height.
    Wings(Vec<(Vec<P>, Vec<Plane>, f64)>),
}
pub fn form(ring: &[P], r: &Roof) -> Form {
    let mut f = Frame::of(ring);
    if f.w < 0.05 || r.high < 0.05 {
        return Form::Flat;
    }
    if r.shape == Shape::Skillion {
        // The slope falls to where it looks; without a word about that, across the short side.
        let d = r.way.map_or_else(|| [-f.u[1], f.u[0]], |w| { let (s, c) = w.to_radians().sin_cos(); [s, c] });
        let (lo, hi) = ring.iter().map(|p| p[0] * d[0] + p[1] * d[1]).fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(v), b.max(v)));
        return if hi - lo < 1e-3 { Form::Flat } else { Form::Planes(vec![[-d[0] / (hi - lo), -d[1] / (hi - lo), hi / (hi - lo)]]) };
    }
    // The ridge runs across the way the slopes look.
    let turned = r.way.map_or(r.across, |w| { let (s, c) = w.to_radians().sin_cos(); (s * f.u[0] + c * f.u[1]).abs() > 0.7072 });
    if turned {
        f = Frame { u: [-f.u[1], f.u[0]], l: f.w, w: f.l, ..f };
    }
    let rings = |n: i32, at: &dyn Fn(f64) -> [f64; 2]| Form::Rings(middle(ring), (0..=n).map(|i| at(f64::from(i) / f64::from(n))).collect());
    let few = if area(ring) < 60.0 { 4 } else { 8 };
    match r.shape {
        Shape::Flat => Form::Flat,
        Shape::Pyramid => rings(1, &|t| [1.0 - t, t]),
        Shape::Dome => rings(few, &|t| { let (s, c) = (t * std::f64::consts::FRAC_PI_2).sin_cos(); [c, s] }),
        Shape::Onion => Form::Rings(middle(ring), vec![[1.0, 0.0], [1.14, 0.12], [1.18, 0.26], [1.05, 0.42], [0.72, 0.58], [0.36, 0.72], [0.12, 0.86], [0.0, 1.0]]),
        s => Form::Planes(planes(s, f.l, f.w).into_iter().map(|p| f.plane(p)).collect()),
    }
}
/// The planes of a roof over a rectangle, half as long and wide as given, its ridge along x.
fn planes(s: Shape, l: f64, w: f64) -> Vec<Plane> {
    let two = |k: f64, c: f64| [[0.0, -k, c], [0.0, k, c]];
    let ends = |k: f64, c: f64| [[-k, 0.0, c], [k, 0.0, c]];
    match s {
        Shape::Hipped => { let e = w.min(l); [two(1.0 / w, 1.0), ends(1.0 / e, l / e)].concat() }
        Shape::HalfHipped => [two(1.0 / w, 1.0), ends(1.0 / w.min(l), 0.5 + l / w.min(l))].concat(),
        Shape::Mansard => { let d = 0.35 * w.min(l); [&two(1.0 / d, w / d)[..], &ends(1.0 / d, l / d), &[[0.0, 0.0, 1.0]]].concat() }
        Shape::Gambrel => [two(0.35 / 0.55 / w, 1.0), two(0.65 / 0.45 / w, 0.65 / 0.45)].concat(),
        Shape::Saltbox => vec![[0.0, -1.0 / 0.65 / w, 1.0 / 0.65], [0.0, 1.0 / 1.35 / w, 1.0 / 1.35]],
        Shape::Round => {
            let at = |i: i32| { let a = f64::from(i) * std::f64::consts::PI / 8.0; [-w * a.cos(), a.sin()] };
            (0..8).map(|i| { let (p, q) = (at(i), at(i + 1)); let k = (q[1] - p[1]) / (q[0] - p[0]); [0.0, k, p[1] - k * p[0]] }).collect()
        }
        _ => two(1.0 / w, 1.0).to_vec(),
    }
}
pub fn at(p: &Plane, [x, y]: P) -> f64 {
    p[0] * x + p[1] * y + p[2]
}
pub fn lowest(l: &[Plane], p: P) -> f64 {
    l.iter().map(|q| at(q, p)).fold(f64::MAX, f64::min)
}
/// How high a roof is over a place, 0…1.
pub fn rise(f: &Form, ring: &[P], p: P) -> f64 {
    match f {
        Form::Flat => 1.0,
        Form::Planes(l) => lowest(l, p).clamp(0.0, 1.0),
        Form::Wings(l) => l.iter().filter(|w| within(&w.0, p)).map(|w| lowest(&w.1, p).clamp(0.0, 1.0) * w.2).fold(0.0, f64::max),
        Form::Rings(m, l) => {
            let s = share(ring, *m, p);
            l.windows(2).rev().find(|w| w[0][0] >= s).map_or(0.0, |w| { let d = w[0][0] - w[1][0]; if d < 1e-9 { w[1][1] } else { w[1][1] + (w[0][1] - w[1][1]) * ((s - w[1][0]) / d).clamp(0.0, 1.0) } })
        }
    }
}
/// The share of the way from the middle to the outline, along the walls next to it.
pub fn share(r: &[P], m: P, p: P) -> f64 {
    (0..r.len()).map(|i| {
        let (a, b) = (r[i], r[(i + 1) % r.len()]);
        let n = [a[1] - b[1], b[0] - a[0]];
        let all = n[0] * (a[0] - m[0]) + n[1] * (a[1] - m[1]);
        if all.abs() < 1e-9 { 0.0 } else { (n[0] * (p[0] - m[0]) + n[1] * (p[1] - m[1])) / all }
    }).fold(0.0, f64::max)
}

/// What of an outline lies where a·x + b·y + c is not below zero.
pub fn side(r: &[P], h: Plane) -> Vec<P> {
    let mut out = Vec::with_capacity(r.len() + 2);
    for i in 0..r.len() {
        let (a, b) = (r[i], r[(i + 1) % r.len()]);
        let (da, db) = (at(&h, a), at(&h, b));
        if da >= 0.0 {
            out.push(a);
        }
        if (da > 0.0 && db < 0.0) || (da < 0.0 && db > 0.0) {
            let t = da / (da - db);
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
    }
    out
}
/// The part of the outline over which plane `k` is the lowest.
pub fn under(r: &[P], l: &[Plane], k: usize) -> Vec<P> {
    let mut out = r.to_vec();
    for (j, q) in l.iter().enumerate() {
        if j != k && out.len() >= 3 {
            out = side(&out, [q[0] - l[k][0], q[1] - l[k][1], q[2] - l[k][2]]);
        }
    }
    out
}
/// Where along a wall (0…1) the roof above it bends.
pub fn bends(l: &[Plane], a: P, b: P) -> Vec<f64> {
    let mut t = vec![0.0, 1.0];
    let p = |t: f64| [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    for i in 0..l.len() {
        for j in 0..i {
            let (d0, d1) = (at(&l[i], a) - at(&l[j], a), at(&l[i], b) - at(&l[j], b));
            if d0 * d1 < 0.0 {
                let k = d0 / (d0 - d1);
                if (at(&l[i], p(k)) - lowest(l, p(k))).abs() < 1e-6 {
                    t.push(k);
                }
            }
        }
    }
    t.sort_by(f64::total_cmp);
    t.dedup_by(|a, b| (*a - *b).abs() < 1e-4);
    t
}

/// A house around a corner as a few rectangles that cross. None: its walls are not square to each
/// other, or there are too many of them.
pub fn wings(ring: &[P], f: &Frame) -> Option<Vec<[f64; 4]>> {
    if !(5..=16).contains(&ring.len()) {
        return None;
    }
    let p: Vec<P> = ring.iter().map(|q| f.to(*q)).collect();
    for i in 0..p.len() {
        let (a, b) = (p[i], p[(i + 1) % p.len()]);
        let (dx, dy) = ((b[0] - a[0]).abs(), (b[1] - a[1]).abs());
        if dx.min(dy) > 0.2 * dx.hypot(dy) && dx.hypot(dy) > 1.2 {
            return None;
        }
    }
    let steps = |k: usize| {
        let mut v: Vec<f64> = p.iter().map(|q| q[k]).collect();
        v.sort_by(f64::total_cmp);
        let mut out: Vec<f64> = vec![];
        for x in v { if out.last().is_none_or(|l| x - l > 1.2) { out.push(x) } }
        out
    };
    let (xs, ys) = (steps(0), steps(1));
    let (nx, ny) = (xs.len() - 1, ys.len() - 1);
    if nx == 0 || ny == 0 || nx * ny > 36 {
        return None;
    }
    let inside: Vec<bool> = (0..nx * ny).map(|k| { let (i, j) = (k % nx, k / nx); within(&p, [(xs[i] + xs[i + 1]) / 2.0, (ys[j] + ys[j + 1]) / 2.0]) }).collect();
    let mut open = inside.clone();
    let mut out = vec![];
    while open.iter().any(|o| *o) {
        if out.len() == 4 {
            return None;
        }
        let mut best = (0.0, 0.0, [0; 4]);
        for i0 in 0..nx { for i1 in i0..nx { for j0 in 0..ny { for j1 in j0..ny {
            let cells = || (j0..=j1).flat_map(move |j| (i0..=i1).map(move |i| (i, j)));
            if !cells().all(|(i, j)| inside[j * nx + i]) {
                continue;
            }
            let size = |i: usize, j: usize| (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
            let new: f64 = cells().filter(|(i, j)| open[j * nx + i]).map(|(i, j)| size(i, j)).sum();
            let all: f64 = cells().map(|(i, j)| size(i, j)).sum();
            if new > best.0 + 1e-6 || (new > best.0 - 1e-6 && all > best.1) {
                best = (new, all, [i0, i1, j0, j1]);
            }
        } } } }
        let [i0, i1, j0, j1] = best.2;
        for j in j0..=j1 { for i in i0..=i1 { open[j * nx + i] = false } }
        let r = [xs[i0], xs[i1 + 1], ys[j0], ys[j1 + 1]];
        if (r[1] - r[0]).min(r[3] - r[2]) < 2.0 {
            return None;
        }
        out.push(r);
    }
    Some(out)
}
/// The roofs of such a house: all of one slope, so the widest wing has the highest ridge.
pub fn over_wings(f: &Frame, list: &[[f64; 4]], shape: Shape) -> Form {
    let most = list.iter().map(|r| (r[1] - r[0]).min(r[3] - r[2])).fold(0.0, f64::max);
    Form::Wings(list.iter().map(|r| {
        let ring = f.rect(r[0], r[1], r[2], r[3]);
        let own = Frame::of(&ring);
        let l = planes(shape, own.l, own.w).into_iter().map(|p| own.plane(p)).collect();
        (ring, l, own.w * 2.0 / most)
    }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn box_of(l: f64, w: f64, turn: f64) -> Vec<P> {
        let (s, c) = turn.to_radians().sin_cos();
        [[-l, -w], [-l, w], [l, w], [l, -w]].map(|p| [700.0 + p[0] * c + p[1] * s, -300.0 - p[0] * s + p[1] * c]).to_vec()
    }
    fn roof(shape: Shape) -> Roof {
        Roof { shape, high: 3.0, way: None, across: false, colour: None, over: 0.0 }
    }
    #[test]
    fn a_frame_fits_however_it_is_turned() {
        for turn in [0.0, 17.0, 45.0, 90.0, 133.0] {
            let f = Frame::of(&box_of(10.0, 4.0, turn));
            assert!((f.l - 10.0).abs() < 1e-6 && (f.w - 4.0).abs() < 1e-6 && (f.fit - 1.0).abs() < 1e-6, "{f:?}");
            let p = [703.0, -298.0];
            let q = f.from(f.to(p));
            assert!((p[0] - q[0]).abs() < 1e-9 && (p[1] - q[1]).abs() < 1e-9);
        }
    }
    #[test]
    fn every_shape_rises_from_the_eaves_to_one() {
        use Shape::*;
        let r = box_of(10.0, 4.0, 30.0);
        let f = Frame::of(&r);
        for (s, end) in [(Gabled, 1.0), (Hipped, 0.0), (HalfHipped, 0.5), (Pyramid, 0.0), (Dome, 0.0), (Onion, 0.0), (Round, 1.0), (Mansard, 0.0), (Gambrel, 1.0)] {
            let g = form(&r, &roof(s));
            let h = |x: f64, y: f64| rise(&g, &r, f.from([x, y]));
            assert!((h(0.0, 0.0) - 1.0).abs() < 1e-6, "{s:?} middle {}", h(0.0, 0.0));
            // An onion is wider than its walls.
            assert!(s == Onion || h(0.0, 3.999) < 0.02 && h(0.0, -3.999) < 0.02, "{s:?} side");
            assert!(s == Onion || (h(9.999, 0.0) - end).abs() < 0.05, "{s:?} end {}", h(9.999, 0.0));
        }
        assert!((rise(&form(&r, &roof(Saltbox)), &r, f.from([0.0, 1.4])) - 1.0).abs() < 1e-6);
    }
    #[test]
    fn a_slope_falls_to_where_it_looks() {
        let r = box_of(10.0, 4.0, 0.0);
        let g = form(&r, &Roof { way: Some(90.0), ..roof(Shape::Skillion) });
        assert!(rise(&g, &r, [691.0, -300.0]) > 0.9 && rise(&g, &r, [709.0, -300.0]) < 0.1);
        // Slopes to the east and west have their ridge from north to south.
        let g = form(&r, &Roof { way: Some(270.0), ..roof(Shape::Gabled) });
        assert!(rise(&g, &r, [700.0, -296.5]) > 0.99 && rise(&g, &r, [709.9, -300.0]) < 0.02);
    }
    #[test]
    fn the_planes_cover_the_outline_once() {
        let r = vec![[0.0, 0.0], [0.0, 9.0], [6.0, 9.0], [6.0, 5.0], [14.0, 5.0], [14.0, 0.0]];
        for s in [Shape::Gabled, Shape::Hipped, Shape::Mansard, Shape::Round, Shape::HalfHipped] {
            let Form::Planes(l) = form(&r, &roof(s)) else { panic!() };
            let sum: f64 = (0..l.len()).map(|k| area(&under(&r, &l, k))).sum();
            assert!((sum - area(&r)).abs() < 1e-6, "{s:?}: {sum} of {}", area(&r));
        }
    }
    #[test]
    fn a_corner_house_has_two_wings() {
        let r = vec![[0.0, 0.0], [0.0, 12.0], [5.0, 12.0], [5.0, 5.0], [14.0, 5.0], [14.0, 0.0]];
        let f = Frame::of(&r);
        let w = wings(&r, &f).unwrap();
        assert_eq!(w.len(), 2);
        let g = over_wings(&f, &w, Shape::Gabled);
        assert!(rise(&g, &r, [2.5, 9.0]) > 0.95 && rise(&g, &r, [10.0, 2.5]) > 0.95 && rise(&g, &r, [10.0, 4.95]) < 0.05);
        assert!(wings(&[[0.0, 0.0], [3.0, 9.0], [9.0, 12.0], [14.0, 4.0], [7.0, -3.0]], &Frame::of(&r)).is_none());
    }
}
