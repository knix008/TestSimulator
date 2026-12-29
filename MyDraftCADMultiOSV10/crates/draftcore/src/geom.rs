//! Points and curves in the plane: evaluating, splitting, measuring, projecting and intersecting.
//! Every curve runs over t = 0..1, so the tools need not know what they are working on.
use serde::{Deserialize, Serialize};
use std::f64::consts::{PI, TAU};
use std::ops::{Add, Mul, Neg, Sub};

pub const EPS: f64 = 1e-9;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct P(pub f64, pub f64);

impl Add for P {
    type Output = P;
    fn add(self, o: P) -> P {
        P(self.0 + o.0, self.1 + o.1)
    }
}
impl Sub for P {
    type Output = P;
    fn sub(self, o: P) -> P {
        P(self.0 - o.0, self.1 - o.1)
    }
}
impl Mul<f64> for P {
    type Output = P;
    fn mul(self, k: f64) -> P {
        P(self.0 * k, self.1 * k)
    }
}
impl Neg for P {
    type Output = P;
    fn neg(self) -> P {
        P(-self.0, -self.1)
    }
}
impl P {
    pub fn polar(r: f64, a: f64) -> P {
        P(r * a.cos(), r * a.sin())
    }
    pub fn dot(self, o: P) -> f64 {
        self.0 * o.0 + self.1 * o.1
    }
    pub fn cross(self, o: P) -> f64 {
        self.0 * o.1 - self.1 * o.0
    }
    pub fn len(self) -> f64 {
        self.0.hypot(self.1)
    }
    pub fn dist(self, o: P) -> f64 {
        (self - o).len()
    }
    pub fn angle(self) -> f64 {
        self.1.atan2(self.0)
    }
    /// A quarter turn to the left.
    pub fn left(self) -> P {
        P(-self.1, self.0)
    }
    pub fn unit(self) -> P {
        let l = self.len();
        if l < 1e-300 { P(0.0, 0.0) } else { self * (1.0 / l) }
    }
    pub fn mid(self, o: P) -> P {
        (self + o) * 0.5
    }
    pub fn lerp(self, o: P, t: f64) -> P {
        self + (o - self) * t
    }
    pub fn finite(self) -> bool {
        self.0.is_finite() && self.1.is_finite()
    }
}

/// An angle within 0..2π.
pub fn norm(a: f64) -> f64 {
    let r = a.rem_euclid(TAU);
    if TAU - r < 1e-12 { 0.0 } else { r }
}

/// A map of the plane: x' = a·x + c·y + e, y' = b·x + d·y + f.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Map {
    pub x: P,
    pub y: P,
    pub o: P,
}
impl Map {
    pub const ONE: Map = Map { x: P(1.0, 0.0), y: P(0.0, 1.0), o: P(0.0, 0.0) };
    pub fn shift(d: P) -> Map {
        Map { o: d, ..Map::ONE }
    }
    pub fn turn(about: P, a: f64) -> Map {
        let x = P::polar(1.0, a);
        Map { x, y: x.left(), o: P(0.0, 0.0) }.about(about)
    }
    pub fn scale(about: P, sx: f64, sy: f64) -> Map {
        Map { x: P(sx, 0.0), y: P(0.0, sy), o: P(0.0, 0.0) }.about(about)
    }
    pub fn mirror(a: P, b: P) -> Map {
        let t = 2.0 * (b - a).angle();
        Map { x: P(t.cos(), t.sin()), y: P(t.sin(), -t.cos()), o: P(0.0, 0.0) }.about(a)
    }
    fn about(self, c: P) -> Map {
        Map { o: c - self.dir(c), ..self }
    }
    pub fn dir(&self, p: P) -> P {
        self.x * p.0 + self.y * p.1
    }
    pub fn at(&self, p: P) -> P {
        self.dir(p) + self.o
    }
    /// First `self`, then `next`.
    pub fn then(&self, next: &Map) -> Map {
        Map { x: next.dir(self.x), y: next.dir(self.y), o: next.at(self.o) }
    }
    pub fn det(&self) -> f64 {
        self.x.cross(self.y)
    }
    pub fn flips(&self) -> bool {
        self.det() < 0.0
    }
    /// The factor when lengths change alike in every direction.
    pub fn uniform(&self) -> Option<f64> {
        let (a, b) = (self.x.len(), self.y.len());
        ((a - b).abs() < 1e-9 * a.max(b).max(1e-12) && self.x.dot(self.y).abs() < 1e-9 * a * b.max(1e-12)).then_some(a)
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Bounds {
    pub min: P,
    pub max: P,
}
impl Default for Bounds {
    fn default() -> Self {
        Bounds { min: P(f64::INFINITY, f64::INFINITY), max: P(f64::NEG_INFINITY, f64::NEG_INFINITY) }
    }
}
impl Bounds {
    pub fn of(points: impl IntoIterator<Item = P>) -> Bounds {
        let mut b = Bounds::default();
        points.into_iter().for_each(|p| b.add(p));
        b
    }
    pub fn add(&mut self, p: P) {
        self.min = P(self.min.0.min(p.0), self.min.1.min(p.1));
        self.max = P(self.max.0.max(p.0), self.max.1.max(p.1));
    }
    pub fn join(&mut self, o: &Bounds) {
        if !o.empty() {
            self.add(o.min);
            self.add(o.max);
        }
    }
    pub fn empty(&self) -> bool {
        self.min.0 > self.max.0
    }
    pub fn holds(&self, p: P) -> bool {
        p.0 >= self.min.0 && p.0 <= self.max.0 && p.1 >= self.min.1 && p.1 <= self.max.1
    }
    pub fn within(&self, o: &Bounds) -> bool {
        !self.empty() && o.holds(self.min) && o.holds(self.max)
    }
    pub fn touches(&self, o: &Bounds) -> bool {
        self.min.0 <= o.max.0 && o.min.0 <= self.max.0 && self.min.1 <= o.max.1 && o.min.1 <= self.max.1
    }
    pub fn grown(&self, d: f64) -> Bounds {
        Bounds { min: self.min - P(d, d), max: self.max + P(d, d) }
    }
    pub fn size(&self) -> P {
        if self.empty() { P(0.0, 0.0) } else { self.max - self.min }
    }
    pub fn middle(&self) -> P {
        self.min.mid(self.max)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Curve {
    Line(P, P),
    /// Centre, radius, start angle, signed sweep.
    Arc(P, f64, f64, f64),
    /// Centre, major half axis, ratio, start parameter, signed sweep.
    Ell(P, P, f64, f64, f64),
    Nurbs(Nurbs),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Nurbs {
    pub degree: usize,
    pub points: Vec<P>,
    pub weights: Vec<f64>,
    pub knots: Vec<f64>,
}

impl Nurbs {
    pub fn new(degree: usize, points: Vec<P>, weights: Vec<f64>, knots: Vec<f64>) -> Option<Nurbs> {
        let n = points.len();
        let ok = degree >= 1 && n > degree && knots.len() == n + degree + 1 && knots.windows(2).all(|w| w[0] <= w[1]) && knots[n] > knots[degree];
        let weights = if weights.len() == n && weights.iter().all(|w| *w > 0.0) { weights } else { vec![1.0; n] };
        ok.then_some(Nurbs { degree, points, weights, knots })
    }
    /// Knots that make the curve begin and end at its outer control points.
    pub fn clamped(degree: usize, points: Vec<P>) -> Option<Nurbs> {
        let (n, d) = (points.len(), degree);
        if n <= d || d == 0 {
            return None;
        }
        let knots = (0..n + d + 1).map(|i| i.saturating_sub(d).min(n - d) as f64).collect();
        Nurbs::new(d, points, vec![], knots)
    }
    /// A closed curve without a corner.
    pub fn periodic(degree: usize, points: &[P]) -> Option<Nurbs> {
        if points.len() <= degree {
            return None;
        }
        let all: Vec<P> = points.iter().chain(&points[..degree]).copied().collect();
        let knots = (0..all.len() + degree + 1).map(|i| i as f64).collect();
        Nurbs::new(degree, all, vec![], knots)
    }
    fn range(&self) -> (f64, f64) {
        (self.knots[self.degree], self.knots[self.points.len()])
    }
    fn span(&self, u: f64) -> usize {
        let n = self.points.len();
        let mut k = self.degree;
        while k + 1 < n && u >= self.knots[k + 1] {
            k += 1;
        }
        k
    }
    fn at(&self, t: f64) -> P {
        let (a, b) = self.range();
        let u = a + (b - a) * t;
        let (d, k) = (self.degree, self.span(u));
        let mut h: Vec<(P, f64)> = (0..=d).map(|j| { let i = j + k - d; (self.points[i] * self.weights[i], self.weights[i]) }).collect();
        for r in 1..=d {
            for j in (r..=d).rev() {
                let i = j + k - d;
                let w = self.knots[i + d - r + 1] - self.knots[i];
                let s = if w.abs() < 1e-300 { 0.0 } else { (u - self.knots[i]) / w };
                h[j] = (h[j - 1].0 * (1.0 - s) + h[j].0 * s, h[j - 1].1 * (1.0 - s) + h[j].1 * s);
            }
        }
        h[d].0 * (1.0 / h[d].1)
    }
    fn insert(&mut self, u: f64) {
        let (d, k) = (self.degree, self.span(u));
        let old: Vec<(P, f64)> = self.points.iter().zip(&self.weights).map(|(p, w)| (*p * *w, *w)).collect();
        let mut new = Vec::with_capacity(old.len() + 1);
        for i in 0..=old.len() {
            new.push(if i + d <= k {
                old[i]
            } else if i > k {
                old[i - 1]
            } else {
                let w = self.knots[i + d] - self.knots[i];
                let s = if w.abs() < 1e-300 { 0.0 } else { (u - self.knots[i]) / w };
                (old[i - 1].0 * (1.0 - s) + old[i].0 * s, old[i - 1].1 * (1.0 - s) + old[i].1 * s)
            });
        }
        self.knots.insert(k + 1, u);
        self.points = new.iter().map(|h| h.0 * (1.0 / h.1)).collect();
        self.weights = new.iter().map(|h| h.1).collect();
    }
    fn sub(&self, t0: f64, t1: f64) -> Nurbs {
        let (a, b) = self.range();
        let (u0, u1) = (a + (b - a) * t0, a + (b - a) * t1);
        let mut n = self.clone();
        for u in [u0, u1] {
            let have = n.knots.iter().filter(|k| (**k - u).abs() < 1e-12).count();
            for _ in have..n.degree {
                n.insert(u);
            }
        }
        let d = n.degree;
        // The control points that belong to the knots from u0 to u1.
        let first = n.knots.iter().rposition(|k| *k <= u0 + 1e-12).unwrap_or(d).max(d) - d;
        let last = n.knots.iter().position(|k| *k >= u1 - 1e-12).unwrap_or(n.points.len()).max(first + d + 1) - 1;
        let last = last.min(n.points.len() - 1);
        let inner: Vec<f64> = n.knots.iter().copied().filter(|k| *k > u0 + 1e-12 && *k < u1 - 1e-12).collect();
        let knots = std::iter::repeat(u0).take(d + 1).chain(inner).chain(std::iter::repeat(u1).take(d + 1)).collect();
        Nurbs { degree: d, points: n.points[first..=last].to_vec(), weights: n.weights[first..=last].to_vec(), knots }
    }
}

/// A cubic through every point, smooth where it passes them. Lengths of the chords set the pace.
pub fn through(points: &[P], closed: bool) -> Vec<[P; 4]> {
    let n = points.len();
    if n < 2 {
        return vec![];
    }
    let m = if closed { n } else { n - 1 };
    let step: Vec<f64> = (0..m).map(|i| points[i].dist(points[(i + 1) % n]).sqrt().max(1e-9)).collect();
    // Tangents d solve a (cyclic) tridiagonal system; relaxation converges fast, as it is dominant.
    let slope = |i: usize| (points[(i + 1) % n] - points[i]) * (1.0 / step[i]);
    let mut d: Vec<P> = (0..n).map(|i| if i < m { slope(i) } else { slope(m - 1) }).collect();
    for _ in 0..200 {
        let mut change = 0.0f64;
        for i in 0..n {
            let new = if closed || (i > 0 && i < n - 1) {
                let (p, q) = ((i + n - 1) % n, (i + 1) % n);
                let (a, b) = (step[p % m], step[i % m]);
                ((slope(p % m) * b + slope(i % m) * a) * 3.0 - d[p] * b - d[q] * a) * (1.0 / (2.0 * (a + b)))
            } else if i == 0 {
                (slope(0) * 3.0 - d[1]) * 0.5
            } else {
                (slope(m - 1) * 3.0 - d[n - 2]) * 0.5
            };
            change = change.max(new.dist(d[i]));
            d[i] = new;
        }
        if change < 1e-12 {
            break;
        }
    }
    (0..m).map(|i| { let j = (i + 1) % n; [points[i], points[i] + d[i] * (step[i] / 3.0), points[j] - d[j] * (step[i] / 3.0), points[j]] }).collect()
}

/// The arc through a, b and c, from a to c.
pub fn arc3(a: P, b: P, c: P) -> Option<Curve> {
    let o = centre3(a, b, c)?;
    let (s, e) = ((a - o).angle(), (c - o).angle());
    let ccw = (b - a).cross(c - a) > 0.0;
    let sweep = if ccw { norm(e - s) } else { -norm(s - e) };
    Some(Curve::Arc(o, a.dist(o), s, sweep))
}
pub fn centre3(a: P, b: P, c: P) -> Option<P> {
    let (u, v) = (b - a, c - a);
    let d = 2.0 * u.cross(v);
    if d.abs() < 1e-12 * u.len().max(v.len()).powi(2).max(1e-12) {
        return None;
    }
    let (uu, vv) = (u.dot(u), v.dot(v));
    Some(a + P(v.1 * uu - u.1 * vv, u.0 * vv - v.0 * uu) * (1.0 / d))
}
/// The segment of a polyline: bulge is the tangent of a quarter of the sweep.
pub fn bulged(a: P, b: P, bulge: f64) -> Curve {
    if bulge.abs() < 1e-10 {
        return Curve::Line(a, b);
    }
    let sweep = 4.0 * bulge.atan();
    let c = a.mid(b) + (b - a).left() * ((1.0 - bulge * bulge) / (4.0 * bulge));
    Curve::Arc(c, a.dist(c), (a - c).angle(), sweep)
}

impl Curve {
    pub fn at(&self, t: f64) -> P {
        match self {
            Curve::Line(a, b) => a.lerp(*b, t),
            Curve::Arc(c, r, s, w) => *c + P::polar(*r, s + w * t),
            Curve::Ell(c, m, k, s, w) => { let a = s + w * t; *c + *m * a.cos() + m.left() * (k * a.sin()) }
            Curve::Nurbs(n) => n.at(t),
        }
    }
    /// Not of unit length: the change of the point with t.
    pub fn tangent(&self, t: f64) -> P {
        match self {
            Curve::Line(a, b) => *b - *a,
            Curve::Arc(_, r, s, w) => P::polar(r * w, s + w * t).left(),
            Curve::Ell(_, m, k, s, w) => { let a = s + w * t; (*m * -a.sin() + m.left() * (k * a.cos())) * *w }
            Curve::Nurbs(_) => { let h = 1e-6; let (a, b) = ((t - h).max(0.0), (t + h).min(1.0)); (self.at(b) - self.at(a)) * (1.0 / (b - a)) }
        }
    }
    pub fn start(&self) -> P {
        self.at(0.0)
    }
    pub fn end(&self) -> P {
        self.at(1.0)
    }
    pub fn reversed(&self) -> Curve {
        match self {
            Curve::Line(a, b) => Curve::Line(*b, *a),
            Curve::Arc(c, r, s, w) => Curve::Arc(*c, *r, s + w, -w),
            Curve::Ell(c, m, k, s, w) => Curve::Ell(*c, *m, *k, s + w, -w),
            Curve::Nurbs(n) => { let top = n.knots[0] + n.knots[n.knots.len() - 1]; Curve::Nurbs(Nurbs { degree: n.degree, points: n.points.iter().rev().copied().collect(), weights: n.weights.iter().rev().copied().collect(), knots: n.knots.iter().rev().map(|k| top - k).collect() }) }
        }
    }
    pub fn sub(&self, a: f64, b: f64) -> Curve {
        match self {
            Curve::Line(..) => Curve::Line(self.at(a), self.at(b)),
            Curve::Arc(c, r, s, w) => Curve::Arc(*c, *r, s + w * a, w * (b - a)),
            Curve::Ell(c, m, k, s, w) => Curve::Ell(*c, *m, *k, s + w * a, w * (b - a)),
            Curve::Nurbs(n) => Curve::Nurbs(n.sub(a.clamp(0.0, 1.0), b.clamp(0.0, 1.0))),
        }
    }
    pub fn moved(&self, m: &Map) -> Curve {
        match self {
            Curve::Line(a, b) => Curve::Line(m.at(*a), m.at(*b)),
            Curve::Arc(c, r, s, w) => match m.uniform() {
                Some(k) => { let from = m.dir(P::polar(1.0, *s)).angle(); Curve::Arc(m.at(*c), r * k, from, if m.flips() { -w } else { *w }) }
                None => Curve::Ell(*c, P(*r, 0.0), 1.0, *s, *w).moved(m),
            },
            Curve::Ell(c, major, k, s, w) => {
                // The images of the two half axes are conjugate; find the axes of what they span.
                let (u, v) = (m.dir(*major), m.dir(major.left() * *k));
                let shift = 0.5 * (2.0 * u.dot(v)).atan2(u.dot(u) - v.dot(v));
                let on = |a: f64| u * a.cos() + v * a.sin();
                let (mut p, mut q, mut from) = (on(shift), on(shift + PI / 2.0), *s - shift);
                if q.len() > p.len() {
                    (p, q, from) = (q, -p, from - PI / 2.0);
                }
                let ratio = if p.len() < 1e-300 { 1.0 } else { q.len() / p.len() };
                if p.cross(q) < 0.0 { Curve::Ell(m.at(*c), p, ratio, -from, -w) } else { Curve::Ell(m.at(*c), p, ratio, from, *w) }
            }
            Curve::Nurbs(n) => Curve::Nurbs(Nurbs { points: n.points.iter().map(|p| m.at(*p)).collect(), ..n.clone() }),
        }
    }
    /// How many chords keep within `tol` of the curve.
    fn chords(&self, tol: f64) -> usize {
        let round = |r: f64, w: f64| { let step = 2.0 * (1.0 - (tol / r.max(tol)).min(1.0)).acos(); (w.abs() / step.clamp(0.005, 0.6)).ceil().max(1.0) as usize };
        match self {
            Curve::Line(..) => 1,
            Curve::Arc(_, r, _, w) => round(*r, *w),
            Curve::Ell(_, m, _, _, w) => round(m.len(), *w),
            Curve::Nurbs(n) => { let l: f64 = n.points.windows(2).map(|w| w[0].dist(w[1])).sum(); let spans = n.points.len() - n.degree; spans * ((l / spans as f64 / tol.max(1e-9)).sqrt().ceil() as usize).clamp(6, 40) }
        }
    }
    /// The parameters of the corners of a chain of chords.
    pub fn ticks(&self, tol: f64) -> Vec<f64> {
        let n = self.chords(tol);
        (0..=n).map(|i| i as f64 / n as f64).collect()
    }
    pub fn flat(&self, tol: f64) -> Vec<P> {
        self.ticks(tol).into_iter().map(|t| self.at(t)).collect()
    }
    pub fn length(&self) -> f64 {
        match self {
            Curve::Line(a, b) => a.dist(*b),
            Curve::Arc(_, r, _, w) => (r * w).abs(),
            _ => { let n = self.chords(0.01).max(64); gauss(n, |t| self.tangent(t).len()) }
        }
    }
    /// The area to the left of the way from the origin: summed over a closed loop it is the area.
    pub fn swept(&self) -> f64 {
        match self {
            Curve::Line(a, b) => 0.5 * a.cross(*b),
            Curve::Arc(c, r, _, w) => 0.5 * (r * r * w + c.cross(self.end() - self.start())),
            _ => gauss(self.chords(0.01).max(64), |t| 0.5 * self.at(t).cross(self.tangent(t))),
        }
    }
    pub fn bounds(&self) -> Bounds {
        let mut b = Bounds::of([self.start(), self.end()]);
        let quarters = |b: &mut Bounds, first: f64, s: f64, w: f64| {
            for i in 0..4 {
                let a = first + f64::from(i) * PI / 2.0;
                if let Some(t) = within(a, s, w) {
                    b.add(self.at(t));
                }
            }
        };
        match self {
            Curve::Line(..) => {}
            Curve::Arc(_, _, s, w) => quarters(&mut b, 0.0, *s, *w),
            Curve::Ell(_, m, k, s, w) => {
                quarters(&mut b, (k * m.left().0).atan2(m.0), *s, *w);
                quarters(&mut b, (k * m.left().1).atan2(m.1), *s, *w);
            }
            Curve::Nurbs(_) => self.flat(0.01).into_iter().for_each(|p| b.add(p)),
        }
        b
    }
    /// The parameter whose point is nearest to p.
    pub fn nearest(&self, p: P) -> f64 {
        match self {
            Curve::Line(a, b) => { let d = *b - *a; let l = d.dot(d); if l < 1e-300 { 0.0 } else { ((p - *a).dot(d) / l).clamp(0.0, 1.0) } }
            Curve::Arc(c, _, s, w) => within((p - *c).angle(), *s, *w).unwrap_or_else(|| if p.dist(self.start()) <= p.dist(self.end()) { 0.0 } else { 1.0 }),
            _ => {
                let ts = self.ticks(0.01);
                let pts: Vec<P> = ts.iter().map(|t| self.at(*t)).collect();
                let mut best = (f64::INFINITY, 0.0);
                for i in 0..pts.len() - 1 {
                    let seg = Curve::Line(pts[i], pts[i + 1]);
                    let t = seg.nearest(p);
                    let d = seg.at(t).dist(p);
                    if d < best.0 {
                        best = (d, ts[i] + (ts[i + 1] - ts[i]) * t);
                    }
                }
                // A few golden-section steps around the chord found.
                let w = 2.0 / (ts.len() - 1) as f64;
                let (mut a, mut b) = ((best.1 - w).max(0.0), (best.1 + w).min(1.0));
                for _ in 0..60 {
                    let (x, y) = (a + (b - a) * 0.382, a + (b - a) * 0.618);
                    if self.at(x).dist(p) < self.at(y).dist(p) { b = y } else { a = x }
                }
                (a + b) * 0.5
            }
        }
    }
    pub fn distance(&self, p: P) -> f64 {
        self.at(self.nearest(p)).dist(p)
    }
    pub fn closed(&self) -> bool {
        match self {
            Curve::Line(..) => false,
            Curve::Arc(_, _, _, w) | Curve::Ell(_, _, _, _, w) => (w.abs() - TAU).abs() < 1e-9,
            Curve::Nurbs(_) => self.start().dist(self.end()) < 1e-9,
        }
    }
    /// The parameter of a point known to be on the curve or on its continuation; may leave 0..1.
    pub fn param(&self, p: P) -> f64 {
        match self {
            Curve::Line(a, b) => { let d = *b - *a; (p - *a).dot(d) / d.dot(d).max(1e-300) }
            Curve::Arc(c, _, s, w) => beyond((p - *c).angle(), *s, *w),
            Curve::Ell(c, m, k, s, w) => { let d = p - *c; let l = m.dot(*m); beyond((d.dot(m.left()) / (l * k)).atan2(d.dot(*m) / l), *s, *w) }
            Curve::Nurbs(_) => self.nearest(p),
        }
    }
    /// The curve without its ends: a line far beyond them, a whole circle or ellipse.
    pub fn whole(&self) -> Curve {
        match self {
            Curve::Line(a, b) => { let d = (*b - *a).unit() * 1e7; Curve::Line(*a - d, *b + d) }
            Curve::Arc(c, r, s, w) => Curve::Arc(*c, *r, *s, TAU.copysign(*w)),
            Curve::Ell(c, m, k, s, w) => Curve::Ell(*c, *m, *k, *s, TAU.copysign(*w)),
            n => n.clone(),
        }
    }
    /// The curve at a distance; to the left when positive. None when nothing is left of it.
    pub fn offset(&self, d: f64) -> Option<Curve> {
        match self {
            Curve::Line(a, b) => { let n = (*b - *a).unit().left() * d; Some(Curve::Line(*a + n, *b + n)) }
            Curve::Arc(c, r, s, w) => { let q = r - d * w.signum(); (q > EPS).then_some(Curve::Arc(*c, q, *s, *w)) }
            _ => {
                let n = 48;
                let mut p: Vec<P> = (0..=n).map(|i| { let t = f64::from(i) / f64::from(n); self.at(t) + self.tangent(t).unit().left() * d }).collect();
                let closed = self.closed();
                if closed {
                    p.pop();
                }
                bezier_chain(&through(&p, closed)).map(Curve::Nurbs)
            }
        }
    }
}

/// Bézier pieces as one cubic curve.
pub fn bezier_chain(b: &[[P; 4]]) -> Option<Nurbs> {
    let mut points = vec![b.first()?[0]];
    let mut knots = vec![0.0; 4];
    for (i, s) in b.iter().enumerate() {
        points.extend(&s[1..]);
        knots.extend([(i + 1) as f64; 3]);
    }
    knots.push(b.len() as f64);
    Nurbs::new(3, points, vec![], knots)
}

fn gauss(n: usize, f: impl Fn(f64) -> f64) -> f64 {
    let h = 1.0 / n as f64;
    let k = 0.5 / 3f64.sqrt();
    (0..n).map(|i| { let m = (i as f64 + 0.5) * h; (f(m - k * h) + f(m + k * h)) * h * 0.5 }).sum()
}
/// Where the angle lies on a sweep, as 0..1.
pub fn within(a: f64, s: f64, w: f64) -> Option<f64> {
    if w.abs() < 1e-300 {
        return None;
    }
    let d = if w > 0.0 { norm(a - s) } else { norm(s - a) };
    let t = d / w.abs();
    if t <= 1.0 + 1e-9 { Some(t.min(1.0)) } else if TAU - d < 1e-9 { Some(0.0) } else { None }
}
/// As `within`, but an angle outside the sweep counts from the nearer end.
fn beyond(a: f64, s: f64, w: f64) -> f64 {
    let d = if w > 0.0 { norm(a - s) } else { norm(s - a) };
    let over = d - w.abs();
    if over > 0.0 && TAU - d < over { (d - TAU) / w.abs() } else { d / w.abs() }
}

/// Where two curves meet: the point and its parameters on both.
pub fn meet(a: &Curve, b: &Curve) -> Vec<(P, f64, f64)> {
    let on = |c: &Curve, p: P| -> Option<f64> {
        match c {
            Curve::Line(s, e) => { let t = c.param(p); let slack = 1e-9 + 1e-9 / s.dist(*e).max(1e-9); (t > -slack && t < 1.0 + slack).then(|| t.clamp(0.0, 1.0)) }
            Curve::Arc(o, _, s, w) => within((p - *o).angle(), *s, *w),
            _ => None,
        }
    };
    let both = |v: Vec<P>| v.into_iter().filter_map(|p| Some((p, on(a, p)?, on(b, p)?))).collect();
    match (a, b) {
        (Curve::Line(p, q), Curve::Line(r, s)) => both(cross(*p, *q, *r, *s).into_iter().collect()),
        (Curve::Line(p, q), Curve::Arc(c, r, ..)) | (Curve::Arc(c, r, ..), Curve::Line(p, q)) => both(line_circle(*p, *q, *c, *r)),
        (Curve::Arc(c, r, ..), Curve::Arc(d, s, ..)) => both(circles(*c, *r, *d, *s)),
        _ => numeric(a, b),
    }
}
/// Where two endless lines cross.
pub fn cross(p: P, q: P, r: P, s: P) -> Option<P> {
    let (u, v) = (q - p, s - r);
    let d = u.cross(v);
    (d.abs() > 1e-12 * u.len() * v.len()).then(|| p + u * ((r - p).cross(v) / d))
}
pub fn line_circle(p: P, q: P, c: P, r: f64) -> Vec<P> {
    let d = (q - p).unit();
    let foot = p + d * (c - p).dot(d);
    let h = r * r - (foot - c).dot(foot - c);
    // Touching counts, within what rounding leaves.
    if h < -1e-9 * r.max(1.0) * r.max(1.0) {
        vec![]
    } else if h < 1e-9 * r.max(1.0) {
        vec![foot]
    } else {
        vec![foot - d * h.sqrt(), foot + d * h.sqrt()]
    }
}
pub fn circles(c: P, r: f64, d: P, s: f64) -> Vec<P> {
    let l = c.dist(d);
    let slack = 1e-9 * (r + s).max(1.0);
    if l < EPS || l > r + s + slack || l < (r - s).abs() - slack {
        return vec![];
    }
    let u = (d - c) * (1.0 / l);
    let a = (l * l + r * r - s * s) / (2.0 * l);
    let h = r * r - a * a;
    if h < 1e-9 * r.max(1.0) { vec![c + u * a] } else { vec![c + u * a + u.left() * h.sqrt(), c + u * a - u.left() * h.sqrt()] }
}
fn numeric(a: &Curve, b: &Curve) -> Vec<(P, f64, f64)> {
    if !a.bounds().grown(EPS).touches(&b.bounds()) {
        return vec![];
    }
    let (ta, tb) = (a.ticks(0.02), b.ticks(0.02));
    let (pa, pb): (Vec<P>, Vec<P>) = (ta.iter().map(|t| a.at(*t)).collect(), tb.iter().map(|t| b.at(*t)).collect());
    let mut out: Vec<(P, f64, f64)> = vec![];
    for i in 0..pa.len() - 1 {
        let box_a = Bounds::of([pa[i], pa[i + 1]]).grown(0.05);
        for j in 0..pb.len() - 1 {
            if !box_a.touches(&Bounds::of([pb[j], pb[j + 1]])) {
                continue;
            }
            let (mut t, mut u) = ((ta[i] + ta[i + 1]) * 0.5, (tb[j] + tb[j + 1]) * 0.5);
            for _ in 0..30 {
                let e = b.at(u) - a.at(t);
                let (da, db) = (a.tangent(t), b.tangent(u));
                let det = da.cross(db);
                if det.abs() < 1e-14 {
                    break;
                }
                let (s, v) = (e.cross(db) / det, e.cross(da) / det);
                t = (t + s).clamp(-0.01, 1.01);
                u = (u + v).clamp(-0.01, 1.01);
                if s.abs() + v.abs() < 1e-14 {
                    break;
                }
            }
            let (t, u) = (t.clamp(0.0, 1.0), u.clamp(0.0, 1.0));
            let (p, q) = (a.at(t), b.at(u));
            if p.dist(q) < 1e-6 && out.iter().all(|o| o.0.dist(p) > 1e-5) {
                out.push((p, t, u));
            }
        }
    }
    out
}

/// A filled shape cut into triangles, also where it has a corner that goes in.
pub fn triangles(points: &[P]) -> Vec<[P; 3]> {
    let cross = |a: P, b: P, c: P| (b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0);
    let area: f64 = (0..points.len()).map(|i| { let (a, b) = (points[i], points[(i + 1) % points.len()]); a.0 * b.1 - a.1 * b.0 }).sum();
    let mut left: Vec<P> = if area < 0.0 { points.iter().rev().copied().collect() } else { points.to_vec() };
    let mut out = vec![];
    while left.len() > 3 {
        let n = left.len();
        let ear = (0..n).map(|i| (i + 1) % n).find(|&i| {
            let (a, b, c) = (left[(i + n - 1) % n], left[i], left[(i + 1) % n]);
            cross(a, b, c) > 0.0 && !left.iter().any(|&p| p != a && p != b && p != c && cross(a, b, p) >= 0.0 && cross(b, c, p) >= 0.0 && cross(c, a, p) >= 0.0)
        });
        // Nothing sticks out: a corner on a straight line, or a shape that crosses itself.
        let i = ear.or_else(|| (0..n).find(|&i| cross(left[(i + n - 1) % n], left[i], left[(i + 1) % n]).abs() < 1e-9 * area.abs())).unwrap_or(1);
        if ear.is_some() || cross(left[(i + n - 1) % n], left[i], left[(i + 1) % n]) != 0.0 { out.push([left[(i + n - 1) % n], left[i], left[(i + 1) % n]]) }
        left.remove(i);
    }
    if let [a, b, c] = left[..] { out.push([a, b, c]) }
    out
}
/// Whether p is inside the closed chains (even–odd).
pub fn inside(loops: &[Vec<P>], p: P) -> bool {
    let mut odd = false;
    for l in loops {
        for i in 0..l.len() {
            let (a, b) = (l[i], l[(i + 1) % l.len()]);
            if (a.1 > p.1) != (b.1 > p.1) && p.0 < a.0 + (p.1 - a.1) / (b.1 - a.1) * (b.0 - a.0) {
                odd = !odd;
            }
        }
    }
    odd
}

#[cfg(test)]
mod tests {
    use super::*;
    fn near(a: P, b: P) {
        assert!(a.dist(b) < 1e-6, "{a:?} is not {b:?}");
    }

    #[test]
    fn curves_meet() {
        let l = Curve::Line(P(-10.0, 3.0), P(10.0, 3.0));
        assert_eq!(meet(&l, &Curve::Arc(P(0.0, 0.0), 5.0, 0.0, TAU)).len(), 2);
        assert_eq!(meet(&l, &Curve::Arc(P(0.0, 0.0), 3.0, 0.0, TAU)).len(), 1, "touching counts once");
        assert_eq!(meet(&l, &Curve::Arc(P(0.0, 0.0), 5.0, 0.0, PI / 2.0)).len(), 1);
        let e = Curve::Ell(P(0.0, 0.0), P(8.0, 0.0), 0.5, 0.0, TAU);
        let m = meet(&l, &e);
        assert_eq!(m.len(), 2);
        assert!((m[0].0.0.abs() - 8.0 * (1.0f64 - 9.0 / 16.0).sqrt()).abs() < 1e-6);
    }
    #[test]
    fn a_nurbs_can_be_split() {
        let c = Curve::Nurbs(Nurbs::clamped(3, vec![P(0.0, 0.0), P(1.0, 4.0), P(5.0, 5.0), P(7.0, -2.0), P(9.0, 1.0), P(12.0, 0.0)]).unwrap());
        for (a, b) in [(0.0, 0.4), (0.25, 0.8), (0.5, 1.0), (1.0 / 3.0, 2.0 / 3.0)] {
            let s = c.sub(a, b);
            near(s.start(), c.at(a));
            near(s.end(), c.at(b));
            near(s.at(0.5), c.at((a + b) / 2.0));
        }
        near(c.reversed().at(0.3), c.at(0.7));
    }
    #[test]
    fn maps_keep_ellipses() {
        let e = Curve::Ell(P(1.0, 2.0), P(4.0, 1.0), 0.4, 0.3, 2.0);
        for m in [Map::turn(P(3.0, 3.0), 0.7), Map::scale(P(0.0, 1.0), 2.0, 0.5), Map::mirror(P(0.0, 0.0), P(1.0, 3.0)), Map::scale(P(0.0, 0.0), 0.2, -3.0)] {
            for t in [0.0, 0.3, 1.0] {
                near(e.moved(&m).at(t), m.at(e.at(t)));
            }
        }
        let a = Curve::Arc(P(1.0, 1.0), 2.0, 0.5, 1.5);
        let m = Map::mirror(P(0.0, 0.0), P(2.0, 1.0));
        near(a.moved(&m).at(0.25), m.at(a.at(0.25)));
    }
    #[test]
    fn lengths_and_areas() {
        let e = Curve::Ell(P(5.0, 5.0), P(3.0, 0.0), 2.0 / 3.0, 0.0, TAU);
        assert!((e.swept() - 6.0 * PI).abs() < 1e-6);
        assert!((e.length() - 15.865_439_589_290_59).abs() < 1e-6);
        let half = Curve::Arc(P(0.0, 0.0), 2.0, 0.0, PI);
        assert!((half.swept() + Curve::Line(half.end(), half.start()).swept() - 2.0 * PI).abs() < 1e-9);
        near(bulged(P(0.0, 0.0), P(2.0, 0.0), 1.0).at(0.5), P(1.0, -1.0));
    }
    #[test]
    fn a_curve_passes_its_points() {
        let p = [P(0.0, 0.0), P(3.0, 5.0), P(6.0, 1.0), P(9.0, 4.0)];
        for closed in [false, true] {
            let c = Curve::Nurbs(bezier_chain(&through(&p, closed)).unwrap());
            for q in p {
                assert!(c.distance(q) < 1e-6);
            }
        }
    }
}
