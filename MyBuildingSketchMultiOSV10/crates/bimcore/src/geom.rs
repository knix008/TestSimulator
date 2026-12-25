//! Plane geometry: points, polygons, offsets, triangulation.
use serde::{Deserialize, Serialize};
use std::ops::{Add, Mul, Sub};

pub const EPS: f64 = 1e-6;

/// A point in plan, stored in files as `[x, y]`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(from = "[f64; 2]", into = "[f64; 2]")]
pub struct P2 {
    pub x: f64,
    pub y: f64,
}

impl From<[f64; 2]> for P2 {
    fn from(a: [f64; 2]) -> P2 {
        P2 { x: a[0], y: a[1] }
    }
}
impl From<P2> for [f64; 2] {
    fn from(p: P2) -> [f64; 2] {
        [p.x, p.y]
    }
}
impl Add for P2 {
    type Output = P2;
    fn add(self, o: P2) -> P2 {
        p2(self.x + o.x, self.y + o.y)
    }
}
impl Sub for P2 {
    type Output = P2;
    fn sub(self, o: P2) -> P2 {
        p2(self.x - o.x, self.y - o.y)
    }
}
impl Mul<f64> for P2 {
    type Output = P2;
    fn mul(self, k: f64) -> P2 {
        p2(self.x * k, self.y * k)
    }
}

pub const fn p2(x: f64, y: f64) -> P2 {
    P2 { x, y }
}

impl P2 {
    pub fn dot(self, o: P2) -> f64 {
        self.x * o.x + self.y * o.y
    }
    pub fn cross(self, o: P2) -> f64 {
        self.x * o.y - self.y * o.x
    }
    pub fn len(self) -> f64 {
        self.x.hypot(self.y)
    }
    pub fn dist(self, o: P2) -> f64 {
        (self - o).len()
    }
    /// The unit vector, or zero for a vector without length.
    pub fn unit(self) -> P2 {
        let l = self.len();
        if l < EPS { p2(0.0, 0.0) } else { self * (1.0 / l) }
    }
    /// Turned a quarter to the left.
    pub fn left(self) -> P2 {
        p2(-self.y, self.x)
    }
    pub fn lerp(self, o: P2, t: f64) -> P2 {
        self + (o - self) * t
    }
    pub fn rotated(self, angle: f64) -> P2 {
        let (s, c) = angle.sin_cos();
        p2(self.x * c - self.y * s, self.x * s + self.y * c)
    }
}

/// Twice the signed area is positive for counter-clockwise polygons; this is the area itself.
pub fn signed_area(poly: &[P2]) -> f64 {
    (0..poly.len()).map(|i| poly[i].cross(poly[(i + 1) % poly.len()])).sum::<f64>() / 2.0
}

pub fn area(poly: &[P2]) -> f64 {
    signed_area(poly).abs()
}

pub fn perimeter(poly: &[P2]) -> f64 {
    (0..poly.len()).map(|i| poly[i].dist(poly[(i + 1) % poly.len()])).sum()
}

pub fn centroid(poly: &[P2]) -> P2 {
    let a = signed_area(poly);
    if a.abs() < EPS {
        let n = poly.len().max(1) as f64;
        return poly.iter().fold(p2(0.0, 0.0), |s, p| s + *p) * (1.0 / n);
    }
    let mut c = p2(0.0, 0.0);
    for i in 0..poly.len() {
        let (p, q) = (poly[i], poly[(i + 1) % poly.len()]);
        c = c + (p + q) * p.cross(q);
    }
    c * (1.0 / (6.0 * a))
}

/// The polygon counter-clockwise.
pub fn ccw(poly: &[P2]) -> Vec<P2> {
    let mut v = poly.to_vec();
    if signed_area(&v) < 0.0 {
        v.reverse();
    }
    v
}

pub fn contains(poly: &[P2], p: P2) -> bool {
    let mut inside = false;
    let mut j = poly.len().wrapping_sub(1);
    for i in 0..poly.len() {
        let (a, b) = (poly[i], poly[j]);
        if (a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

pub fn bounds(points: impl IntoIterator<Item = P2>) -> Option<(P2, P2)> {
    points.into_iter().fold(None, |b, p| match b {
        None => Some((p, p)),
        Some((lo, hi)) => Some((p2(lo.x.min(p.x), lo.y.min(p.y)), p2(hi.x.max(p.x), hi.y.max(p.y)))),
    })
}

/// Where the lines a + t·u and b + s·v meet: (t, s). None for parallel lines.
pub fn line_hit(a: P2, u: P2, b: P2, v: P2) -> Option<(f64, f64)> {
    let d = u.cross(v);
    if d.abs() < 1e-9 * (u.len() * v.len()).max(1e-12) {
        return None;
    }
    let w = b - a;
    Some((w.cross(v) / d, w.cross(u) / d))
}

/// The nearest point of the segment and its place along it (0…1).
pub fn project(a: P2, b: P2, p: P2) -> (P2, f64) {
    let d = b - a;
    let l = d.dot(d);
    let t = if l < EPS { 0.0 } else { ((p - a).dot(d) / l).clamp(0.0, 1.0) };
    (a.lerp(b, t), t)
}

/// The polygon moved outwards by `by` (inwards when negative), with mitred corners.
pub fn offset(poly: &[P2], by: f64) -> Vec<P2> {
    let v = clean(&ccw(poly));
    let n = v.len();
    if n < 3 {
        return v;
    }
    (0..n)
        .map(|i| {
            let (a, b, c) = (v[(i + n - 1) % n], v[i], v[(i + 1) % n]);
            let (u, w) = ((b - a).unit(), (c - b).unit());
            // Outside of a counter-clockwise polygon is on the right.
            let (nu, nw) = (u.left() * -1.0, w.left() * -1.0);
            let k = 1.0 + nu.dot(nw);
            if k < 0.1 { b + nu * by } else { b + (nu + nw) * (by / k) }
        })
        .collect()
}

/// Without doubled points and points on a straight line.
pub fn clean(poly: &[P2]) -> Vec<P2> {
    let mut v: Vec<P2> = Vec::with_capacity(poly.len());
    for p in poly {
        if v.last().is_none_or(|q| q.dist(*p) > 1e-3) {
            v.push(*p);
        }
    }
    while v.len() > 1 && v[0].dist(v[v.len() - 1]) <= 1e-3 {
        v.pop();
    }
    let mut i = 0;
    while v.len() > 3 && i < v.len() {
        let n = v.len();
        let (a, b, c) = (v[(i + n - 1) % n], v[i], v[(i + 1) % n]);
        if (b - a).unit().cross((c - b).unit()).abs() < 1e-7 && (b - a).dot(c - b) > 0.0 {
            v.remove(i);
        } else {
            i += 1;
        }
    }
    v
}

/// Does the polygon cross itself?
pub fn self_crossing(poly: &[P2]) -> bool {
    let n = poly.len();
    for i in 0..n {
        for j in i + 2..n {
            if i == 0 && j == n - 1 {
                continue;
            }
            let (a, b, c, d) = (poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n]);
            if let Some((t, s)) = line_hit(a, b - a, c, d - c) {
                if t > EPS && t < 1.0 - EPS && s > EPS && s < 1.0 - EPS {
                    return true;
                }
            }
        }
    }
    false
}

/// The part of a polygon on the left of the line a→b.
pub fn clip_left(poly: &[P2], a: P2, b: P2) -> Vec<P2> {
    let side = |p: P2| (b - a).cross(p - a);
    let mut out = Vec::new();
    for i in 0..poly.len() {
        let (p, q) = (poly[i], poly[(i + 1) % poly.len()]);
        let (sp, sq) = (side(p), side(q));
        if sp >= 0.0 {
            out.push(p);
        }
        if (sp > 0.0 && sq < 0.0) || (sp < 0.0 && sq > 0.0) {
            out.push(p.lerp(q, sp / (sp - sq)));
        }
    }
    clean(&out)
}

/// `subject` ∩ `clip`, where `clip` is convex.
pub fn clip_convex(subject: &[P2], clip: &[P2]) -> Vec<P2> {
    let clip = ccw(clip);
    let mut out = ccw(subject);
    for i in 0..clip.len() {
        if out.len() < 3 {
            return vec![];
        }
        out = clip_left(&out, clip[i], clip[(i + 1) % clip.len()]);
    }
    if out.len() < 3 || area(&out) < 1.0 { vec![] } else { out }
}

/// Joins holes to the outline with bridges, so that one simple loop remains.
fn bridged(outer: &[P2], holes: &[Vec<P2>]) -> Vec<P2> {
    let mut loop_ = ccw(outer);
    let mut holes: Vec<Vec<P2>> = holes
        .iter()
        .filter(|h| h.len() > 2 && area(h) > 1.0)
        .map(|h| {
            let mut h = ccw(h);
            h.reverse();
            h
        })
        .collect();
    let right = |h: &Vec<P2>| h.iter().map(|p| p.x).fold(f64::MIN, f64::max);
    holes.sort_by(|a, b| right(b).total_cmp(&right(a)));
    for h in holes {
        let start = (0..h.len()).max_by(|a, b| h[*a].x.total_cmp(&h[*b].x)).unwrap_or(0);
        let from = h[start];
        // The nearest corner of the loop that can be seen from the hole.
        let mut order: Vec<usize> = (0..loop_.len()).collect();
        order.sort_by(|a, b| loop_[*a].dist(from).total_cmp(&loop_[*b].dist(from)));
        let free = |i: &usize| {
            let to = loop_[*i];
            let crosses = |ring: &[P2]| {
                (0..ring.len()).any(|k| {
                    let (c, d) = (ring[k], ring[(k + 1) % ring.len()]);
                    line_hit(from, to - from, c, d - c).is_some_and(|(t, s)| t > 1e-9 && t < 1.0 - 1e-9 && s > -1e-9 && s < 1.0 + 1e-9)
                })
            };
            !crosses(&loop_) && !crosses(&h)
        };
        let at = order.iter().copied().find(|i| free(i)).unwrap_or(order[0]);
        let mut next = loop_[..=at].to_vec();
        next.extend((0..=h.len()).map(|k| h[(start + k) % h.len()]));
        next.extend_from_slice(&loop_[at..]);
        loop_ = next;
    }
    loop_
}

/// Triangles (counter-clockwise) of a polygon with holes.
pub fn triangulate(outer: &[P2], holes: &[Vec<P2>]) -> Vec<[P2; 3]> {
    let pts = bridged(&clean(outer), holes);
    let mut idx: Vec<usize> = (0..pts.len()).collect();
    let mut out = Vec::new();
    let mut stuck = 0;
    let mut i = 0;
    while idx.len() > 3 && stuck <= idx.len() {
        let n = idx.len();
        let (a, b, c) = (pts[idx[(i + n - 1) % n]], pts[idx[i % n]], pts[idx[(i + 1) % n]]);
        let turn = (b - a).cross(c - b);
        let ear = turn > EPS
            && !idx.iter().any(|&k| {
                let p = pts[k];
                if p == a || p == b || p == c {
                    return false;
                }
                (b - a).cross(p - a) >= 0.0 && (c - b).cross(p - b) >= 0.0 && (a - c).cross(p - c) >= 0.0
            });
        if ear || turn.abs() <= EPS {
            if ear {
                out.push([a, b, c]);
            }
            idx.remove(i % n);
            stuck = 0;
            i = if i == 0 { 0 } else { (i - 1) % idx.len() };
        } else {
            i = (i + 1) % n;
            stuck += 1;
        }
    }
    if idx.len() == 3 {
        let t = [pts[idx[0]], pts[idx[1]], pts[idx[2]]];
        if signed_area(&t) > EPS {
            out.push(t);
        }
    }
    out
}

/// A regular polygon standing in for a circle.
pub fn circle(c: P2, r: f64, n: usize) -> Vec<P2> {
    (0..n).map(|i| c + p2(r, 0.0).rotated(std::f64::consts::TAU * i as f64 / n as f64)).collect()
}

/// A rectangle around `c`, turned by `angle`.
pub fn rect(c: P2, w: f64, d: f64, angle: f64) -> Vec<P2> {
    [(-w, -d), (w, -d), (w, d), (-w, d)].iter().map(|(x, y)| c + p2(x / 2.0, y / 2.0).rotated(angle)).collect()
}

/// The line of a wall: straight, or an arc that swells to the left by `bulge` in its middle.
#[derive(Clone, Copy, Debug, Default)]
pub struct Track {
    pub a: P2,
    pub b: P2,
    pub bulge: f64,
}

impl Track {
    /// Centre, radius, and the turn (radians) per millimetre along the arc.
    fn arc(&self) -> Option<(P2, f64, f64)> {
        let c = self.a.dist(self.b);
        let h = self.bulge.abs();
        if h < 1.0 || c < 1.0 {
            return None;
        }
        let r = (c * c / 4.0 + h * h) / (2.0 * h);
        let up = (self.b - self.a).unit().left() * self.bulge.signum();
        Some((self.a.lerp(self.b, 0.5) + up * (h - r), r, -self.bulge.signum() / r))
    }
    pub fn len(&self) -> f64 {
        let c = self.a.dist(self.b);
        self.arc().map_or(c, |(_, r, _)| r * 4.0 * (2.0 * self.bulge.abs() / c).atan())
    }
    pub fn is_empty(&self) -> bool {
        self.len() < EPS
    }
    /// The point at a distance along the line, and the direction there.
    pub fn at(&self, s: f64) -> (P2, P2) {
        match self.arc() {
            None => {
                let u = (self.b - self.a).unit();
                (self.a + u * s, u)
            }
            Some((c, _, k)) => {
                let d = (self.a - c).rotated(s * k);
                (c + d, d.unit().left() * k.signum())
            }
        }
    }
    /// Distances at which an arc is broken into straight pieces.
    pub fn stations(&self) -> Vec<f64> {
        let l = self.len();
        let n = self.arc().map_or(1, |(_, r, _)| (l / r / 0.13).ceil().clamp(4.0, 64.0) as usize);
        (0..=n).map(|i| l * i as f64 / n as f64).collect()
    }
    pub fn points(&self) -> Vec<P2> {
        self.stations().iter().map(|s| self.at(*s).0).collect()
    }
    /// The nearest point of the line, and how far along it is.
    pub fn nearest(&self, p: P2) -> (P2, f64) {
        let s = self.stations();
        s.windows(2)
            .map(|w| {
                let (q, t) = project(self.at(w[0]).0, self.at(w[1]).0, p);
                (q, w[0] + (w[1] - w[0]) * t)
            })
            .min_by(|x, y| x.0.dist(p).total_cmp(&y.0.dist(p)))
            .unwrap_or((self.a, 0.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn total(t: &[[P2; 3]]) -> f64 {
        t.iter().map(|t| area(t)).sum()
    }

    #[test]
    fn triangles_cover_the_polygon() {
        let l = [p2(0., 0.), p2(10., 0.), p2(10., 4.), p2(4., 4.), p2(4., 10.), p2(0., 10.)];
        assert!((total(&triangulate(&l, &[])) - 64.0).abs() < 1e-6);
        let sq = rect(p2(0., 0.), 1000., 1000., 0.);
        let holes = vec![rect(p2(-200., 0.), 100., 100., 0.), rect(p2(200., 0.), 100., 100., 0.3), circle(p2(0., 300.), 50., 16)];
        let want = 1e6 - 2e4 - area(&holes[2]);
        assert!((total(&triangulate(&sq, &holes)) - want).abs() < 1e-3);
    }

    #[test]
    fn offsets_and_clips() {
        let sq = rect(p2(0., 0.), 100., 100., 0.);
        assert!((area(&offset(&sq, 10.)) - 14400.).abs() < 1e-6);
        assert!((area(&offset(&sq, -10.)) - 6400.).abs() < 1e-6);
        assert!((area(&clip_convex(&sq, &rect(p2(50., 50.), 100., 100., 0.))) - 2500.).abs() < 1e-6);
        assert!(contains(&sq, p2(1., 1.)) && !contains(&sq, p2(51., 0.)));
    }
}
