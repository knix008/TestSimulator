//! The display surface of the bodies: their exact shape as fine triangles (circles in 3° steps, smooth
//! normals from the primitives), independent of the analysis mesh, and how each display vertex sits on
//! the analysis mesh's surface (three corner nodes and weights), so faces are picked, conditions painted
//! and results drawn on the smooth shape.
//!
//! 1. Each primitive is tessellated in its own frame: boxes and extrusions directly, everything round
//!    (cylinder, tube, cone, sphere, torus, revolved profile) as a profile swept around Z, with the
//!    profile's normals (smooth across corners under 30°). Triangles are split along their longest edge
//!    down to the element size, so results interpolate as finely as the mesh has them.
//! 2. Booleans clip each operand's surface with the others' signed distances (geom.rs): a union keeps
//!    the parts outside the other children, a subtraction the first body outside the tools and the tools'
//!    (flipped) surfaces inside it, an intersection the parts inside all others. Triangles crossing a
//!    cut are split finer and clipped at points found by bisection on the true distance, so the cut
//!    curve (a hole's rim) lies on both surfaces. Faces lying on another child's surface keep or go by
//!    their orientation (once for coplanar same-side faces, never for touching faces).
//! 3. Feature edges: the primitives' sharp edges (clipped the same way) and the cut curves.

use crate::geom::{self, add, cross, dot, norm, normalize, scale, sub, Node, Shape, Solid, V3};
use crate::mesh::NONE;
use crate::model::Model;
use crate::out::Out;
use serde_json::{json, Value};
use std::collections::HashMap;

/// Segments of a full circle.
const SEG: usize = 120;
/// Profile corners turning less than this are smooth (same as the face grouping of the mesher).
const SMOOTH_DEG: f64 = 30.0;

#[derive(Clone, Copy, Debug)]
struct Vx { p: V3, n: V3 }

type Tri = [Vx; 3];

#[derive(Default)]
pub struct Surface {
    tris: Vec<Tri>,
    edges: Vec<[V3; 2]>,
}

impl Surface {
    pub fn triangles(&self) -> usize { self.tris.len() }
    /// Flat xyz per corner.
    pub fn positions(&self) -> Vec<f64> { self.tris.iter().flat_map(|t| t.iter().flat_map(|v| v.p)).collect() }
    pub fn normals(&self) -> Vec<f64> { self.tris.iter().flat_map(|t| t.iter().flat_map(|v| v.n)).collect() }
    pub fn edge_positions(&self) -> Vec<f64> { self.edges.iter().flat_map(|e| [e[0], e[1]].into_iter().flatten()).collect() }
    pub fn corner(&self, t: usize, k: usize) -> V3 { self.tris[t][k].p }
}

fn vx(p: V3, n: V3) -> Vx { Vx { p, n } }

fn mid(a: Vx, b: Vx) -> Vx { vx(scale(add(a.p, b.p), 0.5), normalize(add(a.n, b.n))) }

fn lerp(a: Vx, b: Vx, t: f64) -> Vx {
    let n = normalize(add(scale(a.n, 1.0 - t), scale(b.n, t)));
    vx(add(a.p, scale(sub(b.p, a.p), t)), if norm(n) > 0.0 { n } else { a.n })
}

fn tri_normal(t: &Tri) -> V3 { normalize(add(add(t[0].n, t[1].n), t[2].n)) }

fn longest(t: &Tri) -> (usize, f64) {
    let l = |a: usize, b: usize| norm(sub(t[a].p, t[b].p));
    let e = [l(0, 1), l(1, 2), l(2, 0)];
    let k = if e[0] >= e[1] && e[0] >= e[2] { 0 } else if e[1] >= e[2] { 1 } else { 2 };
    (k, e[k])
}

/// Splits along the longest edge until every edge is at most h.
fn refine_into(t: Tri, h: f64, out: &mut Vec<Tri>, depth: u32) {
    let (k, l) = longest(&t);
    if l <= h || depth > 40 { out.push(t); return; }
    let (a, b, c) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
    let m = mid(a, b);
    refine_into([a, m, c], h, out, depth + 1);
    refine_into([m, b, c], h, out, depth + 1);
}

fn refine(s: &mut Surface, h: f64) {
    if !(h > 0.0) { return; }
    let mut out = Vec::with_capacity(s.tris.len());
    for t in s.tris.drain(..) { refine_into(t, h, &mut out, 0); }
    s.tris = out;
}

fn transform(s: &mut Surface, r: &[[f64; 3]; 3], t: V3) {
    let rot = |v: V3| [dot(r[0], v), dot(r[1], v), dot(r[2], v)];
    for tri in &mut s.tris { for v in tri.iter_mut() { v.p = add(rot(v.p), t); v.n = rot(v.n); } }
    for e in &mut s.edges { e[0] = add(rot(e[0]), t); e[1] = add(rot(e[1]), t); }
}

// ───────────────────────── primitives

/// Signed area of a 2D polygon (positive counter-clockwise).
fn area2(p: &[[f64; 2]]) -> f64 {
    let n = p.len();
    (0..n).map(|i| { let a = p[i]; let b = p[(i + 1) % n]; a[0] * b[1] - b[0] * a[1] }).sum::<f64>() / 2.0
}

/// Ear clipping of a simple polygon (counter-clockwise) into triangles (vertex indices).
fn triangulate(p: &[[f64; 2]]) -> Vec<[usize; 3]> {
    let mut idx: Vec<usize> = (0..p.len()).collect();
    let mut out = Vec::new();
    let cross2 = |a: [f64; 2], b: [f64; 2], c: [f64; 2]| (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let mut guard = 0;
    while idx.len() > 3 && guard < 10 * p.len() * p.len() {
        guard += 1;
        let n = idx.len();
        let mut cut = None;
        for i in 0..n {
            let (ia, ib, ic) = (idx[(i + n - 1) % n], idx[i], idx[(i + 1) % n]);
            let (a, b, c) = (p[ia], p[ib], p[ic]);
            if cross2(a, b, c) <= 1e-14 * (1.0 + a[0].abs() + a[1].abs()) { continue; }
            let inside = idx.iter().any(|&j| {
                if j == ia || j == ib || j == ic { return false; }
                let q = p[j];
                cross2(a, b, q) >= 0.0 && cross2(b, c, q) >= 0.0 && cross2(c, a, q) >= 0.0
            });
            if !inside { cut = Some(i); break; }
        }
        // A degenerate polygon: take any corner so the loop ends.
        let i = cut.unwrap_or(0);
        let n = idx.len();
        out.push([idx[(i + n - 1) % n], idx[i], idx[(i + 1) % n]]);
        idx.remove(i);
    }
    if idx.len() == 3 { out.push([idx[0], idx[1], idx[2]]); }
    out
}

/// Whether each corner of a closed polygon is smooth (turns less than SMOOTH_DEG).
fn smooth_corners(p: &[[f64; 2]]) -> Vec<bool> {
    let n = p.len();
    let dir = |i: usize| { let a = p[i]; let b = p[(i + 1) % n]; let d = [b[0] - a[0], b[1] - a[1]]; let l = (d[0] * d[0] + d[1] * d[1]).sqrt().max(1e-300); [d[0] / l, d[1] / l] };
    let limit = SMOOTH_DEG.to_radians().cos();
    (0..n).map(|i| { let a = dir((i + n - 1) % n); let b = dir(i); a[0] * b[0] + a[1] * b[1] >= limit }).collect()
}

/// Outward normals (counter-clockwise polygon) of each edge and at each corner (both sides of a sharp one).
fn profile_normals(p: &[[f64; 2]]) -> (Vec<[f64; 2]>, Vec<bool>) {
    let n = p.len();
    let en: Vec<[f64; 2]> = (0..n).map(|i| {
        let a = p[i];
        let b = p[(i + 1) % n];
        let d = [b[0] - a[0], b[1] - a[1]];
        let l = (d[0] * d[0] + d[1] * d[1]).sqrt().max(1e-300);
        [d[1] / l, -d[0] / l]
    }).collect();
    (en, smooth_corners(p))
}

/// Normal at the start (end = false) or end of edge i: averaged with the neighbour across a smooth corner.
fn corner_normal(en: &[[f64; 2]], smooth: &[bool], i: usize, end: bool) -> [f64; 2] {
    let n = en.len();
    let (j, c) = if end { ((i + 1) % n, (i + 1) % n) } else { ((i + n - 1) % n, i) };
    if !smooth[c] { return en[i]; }
    let s = [en[i][0] + en[j][0], en[i][1] + en[j][1]];
    let l = (s[0] * s[0] + s[1] * s[1]).sqrt();
    if l > 1e-12 { [s[0] / l, s[1] / l] } else { en[i] }
}

fn clean_polygon(points: &[[f64; 2]]) -> Vec<[f64; 2]> {
    let mut p: Vec<[f64; 2]> = Vec::with_capacity(points.len());
    for q in points {
        if p.last().map(|l: &[f64; 2]| (l[0] - q[0]).abs() + (l[1] - q[1]).abs() > 1e-12).unwrap_or(true) { p.push(*q); }
    }
    while p.len() > 1 && (p[0][0] - p[p.len() - 1][0]).abs() + (p[0][1] - p[p.len() - 1][1]).abs() <= 1e-12 { p.pop(); }
    if area2(&p) < 0.0 { p.reverse(); }
    p
}

/// A bilinear quad split into nu × nv cells (two triangles each), normals interpolated.
fn grid_quad(s: &mut Surface, q: [Vx; 4], nu: usize, nv: usize) {
    let at = |u: f64, v: f64| {
        let p = |k: usize| q[0].p[k] * (1.0 - u) * (1.0 - v) + q[1].p[k] * u * (1.0 - v) + q[2].p[k] * u * v + q[3].p[k] * (1.0 - u) * v;
        let n = |k: usize| q[0].n[k] * (1.0 - u) * (1.0 - v) + q[1].n[k] * u * (1.0 - v) + q[2].n[k] * u * v + q[3].n[k] * (1.0 - u) * v;
        vx([p(0), p(1), p(2)], normalize([n(0), n(1), n(2)]))
    };
    for i in 0..nu {
        for j in 0..nv {
            let (u0, u1) = (i as f64 / nu as f64, (i + 1) as f64 / nu as f64);
            let (v0, v1) = (j as f64 / nv as f64, (j + 1) as f64 / nv as f64);
            let (a, b, c, d) = (at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1));
            s.tris.push([a, b, c]);
            s.tris.push([a, c, d]);
        }
    }
}

fn cells(len: f64, h: f64) -> usize { ((len / h.max(1e-12)).ceil() as usize).clamp(1, 4096) }

fn tess_box(h: V3, hs: f64) -> Surface {
    let mut s = Surface::default();
    for k in 0..3 {
        let (u, v) = ((k + 1) % 3, (k + 2) % 3);
        for sign in [-1.0, 1.0] {
            let mut n = [0.0; 3];
            n[k] = sign;
            let corner = |a: f64, b: f64| { let mut p = [0.0; 3]; p[k] = sign * h[k]; p[u] = a * h[u]; p[v] = b * h[v]; vx(p, n) };
            let (p00, p10, p11, p01) = (corner(-1.0, -1.0), corner(1.0, -1.0), corner(1.0, 1.0), corner(-1.0, 1.0));
            let q = if sign > 0.0 { [p00, p10, p11, p01] } else { [p00, p01, p11, p10] };
            let (nu, nv) = if sign > 0.0 { (cells(2.0 * h[u], hs), cells(2.0 * h[v], hs)) } else { (cells(2.0 * h[v], hs), cells(2.0 * h[u], hs)) };
            grid_quad(&mut s, q, nu, nv);
        }
        for a in [-1.0, 1.0] {
            for b in [-1.0, 1.0] {
                let mut p = [0.0; 3];
                p[u] = a * h[u];
                p[v] = b * h[v];
                let mut q = p;
                p[k] = -h[k];
                q[k] = h[k];
                s.edges.push([p, q]);
            }
        }
    }
    s
}

fn tess_extrude(points: &[[f64; 2]], hz: f64, hs: f64) -> Surface {
    let p = clean_polygon(points);
    let mut s = Surface::default();
    if p.len() < 3 { return s; }
    let n = p.len();
    let (en, smooth) = profile_normals(&p);
    for i in 0..n {
        let (a, b) = (p[i], p[(i + 1) % n]);
        let na = corner_normal(&en, &smooth, i, false);
        let nb = corner_normal(&en, &smooth, i, true);
        let v = |q: [f64; 2], z: f64, m: [f64; 2]| vx([q[0], q[1], z], [m[0], m[1], 0.0]);
        let len = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt();
        grid_quad(&mut s, [v(a, -hz, na), v(b, -hz, nb), v(b, hz, nb), v(a, hz, na)], cells(len, hs), cells(2.0 * hz, hs));
        s.edges.push([[a[0], a[1], -hz], [b[0], b[1], -hz]]);
        s.edges.push([[a[0], a[1], hz], [b[0], b[1], hz]]);
        if !smooth[i] { s.edges.push([[a[0], a[1], -hz], [a[0], a[1], hz]]); }
    }
    let mut caps = Surface::default();
    for t in triangulate(&p) {
        let q = |k: usize, z: f64, nz: f64| vx([p[t[k]][0], p[t[k]][1], z], [0.0, 0.0, nz]);
        caps.tris.push([q(0, hz, 1.0), q(1, hz, 1.0), q(2, hz, 1.0)]);
        caps.tris.push([q(0, -hz, -1.0), q(2, -hz, -1.0), q(1, -hz, -1.0)]);
    }
    refine(&mut caps, hs);
    s.tris.extend(caps.tris);
    s
}

/// A helical wire: a circle swept along the centre line (frame from the tangent and the axis direction),
/// flat end discs; smooth normals.
fn tess_helix(r: f64, a: f64, pitch: f64, turns: f64, hs: f64) -> Surface {
    let tau = 2.0 * std::f64::consts::PI;
    let mut s = Surface::default();
    let m = 24usize;
    let per_turn = ((tau * r / hs.max(1e-9)).ceil() as usize).clamp(48, 360);
    let n = ((turns * per_turn as f64).ceil() as usize).max(8);
    let tmax = tau * turns;
    let frame = |t: f64| {
        let tan = normalize([-r * t.sin(), r * t.cos(), pitch / tau]);
        let inward = [-t.cos(), -t.sin(), 0.0];
        let nn = normalize(sub(inward, scale(tan, dot(inward, tan))));
        let b = cross(tan, nn);
        (crate::geom::helix_at(t, r, pitch, turns), tan, nn, b)
    };
    let ring = |t: f64| -> Vec<Vx> {
        let (c, _, nn, b) = frame(t);
        (0..m).map(|k| { let th = tau * k as f64 / m as f64; let d = add(scale(nn, th.cos()), scale(b, th.sin())); vx(add(c, scale(d, a)), d) }).collect()
    };
    let mut prev = ring(0.0);
    for i in 1..=n {
        let cur = ring(tmax * i as f64 / n as f64);
        for k in 0..m {
            let k2 = (k + 1) % m;
            s.tris.push([prev[k], cur[k], cur[k2]]);
            s.tris.push([prev[k], cur[k2], prev[k2]]);
        }
        prev = cur;
    }
    // End discs and their rims.
    for (t, sign) in [(0.0, -1.0), (tmax, 1.0)] {
        let (c, tan, _, _) = frame(t);
        let rim = ring(t);
        let cn = scale(tan, sign);
        let centre = vx(c, cn);
        for k in 0..m {
            let (p, q) = (vx(rim[k].p, cn), vx(rim[(k + 1) % m].p, cn));
            s.tris.push([centre, p, q]);
            s.edges.push([rim[k].p, rim[(k + 1) % m].p]);
        }
    }
    s
}

/// A closed (r, z) profile swept around Z: each profile edge in pieces of about hs, around in steps of
/// 3° (finer on large radii, so no piece is much longer than hs).
fn tess_revolve(points: &[[f64; 2]], hs: f64) -> Surface {
    let p: Vec<[f64; 2]> = clean_polygon(&points.iter().map(|q| [q[0].max(0.0), q[1]]).collect::<Vec<_>>());
    let mut s = Surface::default();
    if p.len() < 3 { return s; }
    let n = p.len();
    let (en, smooth) = profile_normals(&p);
    let rmax = p.iter().map(|q| q[0]).fold(0.0, f64::max);
    let seg = SEG.max((2.0 * std::f64::consts::PI * rmax / hs.max(1e-12)).ceil() as usize).min(1440);
    let ang: Vec<(f64, f64)> = (0..=seg).map(|k| { let a = 2.0 * std::f64::consts::PI * k as f64 / seg as f64; (a.cos(), a.sin()) }).collect();
    let at = |q: [f64; 2], k: usize| [q[0] * ang[k].0, q[0] * ang[k].1, q[1]];
    let nat = |m: [f64; 2], k: usize| normalize([m[0] * ang[k].0, m[0] * ang[k].1, m[1]]);
    let tiny = 1e-12 * (1.0 + p.iter().map(|q| q[0].abs() + q[1].abs()).fold(0.0, f64::max));
    for i in 0..n {
        let (a, b) = (p[i], p[(i + 1) % n]);
        if a[0] <= tiny && b[0] <= tiny { continue; } // on the axis
        let na = corner_normal(&en, &smooth, i, false);
        let nb = corner_normal(&en, &smooth, i, true);
        let m = cells(((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt(), hs);
        for j in 0..m {
            let (t0, t1) = (j as f64 / m as f64, (j + 1) as f64 / m as f64);
            let pa = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0];
            let pb = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
            let nrm = |t: f64| { let v = [na[0] * (1.0 - t) + nb[0] * t, na[1] * (1.0 - t) + nb[1] * t]; let l = (v[0] * v[0] + v[1] * v[1]).sqrt().max(1e-300); [v[0] / l, v[1] / l] };
            let (ma, mb) = (nrm(t0), nrm(t1));
            for k in 0..seg {
                let (a0, a1) = (vx(at(pa, k), nat(ma, k)), vx(at(pa, k + 1), nat(ma, k + 1)));
                let (b0, b1) = (vx(at(pb, k), nat(mb, k)), vx(at(pb, k + 1), nat(mb, k + 1)));
                if pa[0] > tiny { s.tris.push([a0, b0, a1]); }
                if pb[0] > tiny { s.tris.push([a1, b0, b1]); }
            }
        }
        if !smooth[i] && a[0] > tiny {
            for k in 0..seg { s.edges.push([at(a, k), at(a, k + 1)]); }
        }
    }
    s
}

fn semicircle(r: f64) -> Vec<[f64; 2]> {
    let m = SEG / 2;
    (0..=m).map(|k| { let a = -std::f64::consts::FRAC_PI_2 + std::f64::consts::PI * k as f64 / m as f64; [r * a.cos(), r * a.sin()] }).collect()
}

fn tess_mesh(pos: &[f64]) -> Surface {
    let mut s = Surface::default();
    let key = |p: V3| [p[0].to_bits(), p[1].to_bits(), p[2].to_bits()];
    // Face normals (area-weighted sums at the vertices): a corner takes the faces around its vertex that
    // turn less than SMOOTH_DEG from its own — round surfaces of imported CAD shade smoothly, edges stay sharp.
    let faces: Vec<(V3, V3, V3, V3)> = pos.chunks_exact(9).map(|t| {
        let (a, b, c) = ([t[0], t[1], t[2]], [t[3], t[4], t[5]], [t[6], t[7], t[8]]);
        (a, b, c, cross(sub(b, a), sub(c, a)))
    }).collect();
    let mut around: HashMap<[u64; 3], Vec<usize>> = HashMap::new();
    for (i, f) in faces.iter().enumerate() { for p in [f.0, f.1, f.2] { around.entry(key(p)).or_default().push(i); } }
    let limit = SMOOTH_DEG.to_radians().cos();
    for f in &faces {
        let n = normalize(f.3);
        let corner = |p: V3| {
            let mut sum = [0.0; 3];
            for &j in &around[&key(p)] {
                let m = faces[j].3;
                if dot(normalize(m), n) >= limit { sum = add(sum, m); }
            }
            let l = norm(sum);
            if l > 0.0 { scale(sum, 1.0 / l) } else { n }
        };
        s.tris.push([vx(f.0, corner(f.0)), vx(f.1, corner(f.1)), vx(f.2, corner(f.2))]);
    }
    // Sharp edges between triangles (by position, the faces' own normals).
    let mut edges: HashMap<([u64; 3], [u64; 3]), (V3, V3, V3)> = HashMap::new();
    for f in &faces {
        let n = normalize(f.3);
        let t = [f.0, f.1, f.2];
        for (i, j) in [(0, 1), (1, 2), (2, 0)] {
            let (a, b) = (t[i], t[j]);
            let (ka, kb) = (key(a), key(b));
            if ka == kb { continue; }
            let k = if ka < kb { (ka, kb) } else { (kb, ka) };
            if let Some((p, q, m)) = edges.remove(&k) {
                if dot(m, n) < limit { s.edges.push([p, q]); }
            } else {
                edges.insert(k, (a, b, n));
            }
        }
    }
    s
}

fn leaf(shape: &Shape, hs: f64) -> Option<Surface> {
    Some(match shape {
        Shape::Box { size } => tess_box([size[0] / 2.0, size[1] / 2.0, size[2] / 2.0], hs),
        Shape::Cylinder { radius, height } => { let h = height / 2.0; tess_revolve(&[[0.0, -h], [*radius, -h], [*radius, h], [0.0, h]], hs) }
        Shape::Tube { outer, inner, height } => {
            let h = height / 2.0;
            if *inner <= 0.0 { tess_revolve(&[[0.0, -h], [*outer, -h], [*outer, h], [0.0, h]], hs) } else { tess_revolve(&[[*inner, -h], [*outer, -h], [*outer, h], [*inner, h]], hs) }
        }
        Shape::Sphere { radius } => tess_revolve(&semicircle(*radius), hs),
        Shape::Cone { r1, r2, height } => { let h = height / 2.0; tess_revolve(&[[0.0, -h], [*r1, -h], [*r2, h], [0.0, h]], hs) }
        Shape::Helix { radius, wire, pitch, turns } => tess_helix(*radius, wire / 2.0, pitch.max(*wire * 1.02), *turns, hs),
        Shape::Torus { major, minor } => {
            let m = SEG / 2;
            let ring: Vec<[f64; 2]> = (0..m).map(|k| { let a = 2.0 * std::f64::consts::PI * k as f64 / m as f64; [major + minor * a.cos(), minor * a.sin()] }).collect();
            tess_revolve(&ring, hs)
        }
        Shape::Extrude { points, height } => tess_extrude(points, height / 2.0, hs),
        Shape::Revolve { points } => tess_revolve(points, hs),
        Shape::Mesh { positions } => tess_mesh(positions),
        _ => return None,
    })
}

/// Smallest radius of curvature among the round primitives of a tree (for how finely cuts follow).
fn min_radius(node: &Node) -> f64 {
    match &node.shape {
        Shape::Cylinder { radius, .. } => *radius,
        Shape::Tube { inner, outer, .. } => if *inner > 0.0 { inner.min(*outer) } else { *outer },
        Shape::Sphere { radius } => *radius,
        Shape::Cone { r1, r2, .. } => { let m = r1.min(*r2); if m > 0.0 { m } else { r1.max(*r2) } }
        Shape::Torus { minor, .. } => *minor,
        Shape::Helix { wire, .. } => wire / 2.0,
        Shape::Revolve { points } => points.iter().map(|p| p[0]).filter(|r| *r > 0.0).fold(f64::INFINITY, f64::min),
        Shape::Union { children } | Shape::Subtract { children } | Shape::Intersect { children } => children.iter().map(min_radius).fold(f64::INFINITY, f64::min),
        _ => f64::INFINITY,
    }
}

// ───────────────────────── booleans

#[derive(Clone, Copy, PartialEq)]
enum Side { Outside, Inside }

/// One clipping condition of an operand against another: keep the part on `side` of `solid`; where the
/// surface lies on the other's surface, keep it (once) if it faces the same way and `same`, or faces the
/// other way and `opposite`.
struct Cond<'a> { solid: &'a Solid, side: Side, same: bool, opposite: bool }

struct Clipper<'a> { conds: Vec<Cond<'a>>, eps: f64, hcut: f64 }

impl<'a> Clipper<'a> {
    /// Keep where < 0: the largest of the conditions' values. On another surface (|d| ≤ eps) the value is
    /// ±eps by the orientation rule for a point of a triangle facing `n`; points of edges (n = None) on
    /// another surface go (an edge lying on another child is not an edge of the result).
    fn value(&self, active: &[usize], p: V3, n: Option<V3>) -> f64 {
        let mut g = f64::NEG_INFINITY;
        for &i in active {
            let c = &self.conds[i];
            let d = c.solid.sdf(p);
            let v = if d.abs() <= self.eps {
                match n {
                    Some(n) => {
                        let same = dot(c.solid.gradient(p, self.eps * 10.0), n) > 0.0;
                        if (same && c.same) || (!same && c.opposite) { -self.eps } else { self.eps }
                    }
                    None => self.eps,
                }
            } else if c.side == Side::Outside { -d } else { d };
            g = g.max(v);
        }
        g
    }

    /// The conditions that cut this triangle (None: the triangle goes as a whole).
    fn active(&self, t: &Tri) -> Option<Vec<usize>> {
        let mut out = Vec::with_capacity(self.conds.len());
        let n = tri_normal(t);
        for (i, c) in self.conds.iter().enumerate() {
            let d = [c.solid.sdf(t[0].p), c.solid.sdf(t[1].p), c.solid.sdf(t[2].p)];
            if d.iter().all(|x| x.abs() <= self.eps) {
                // Lying on the other surface: keep or drop as a whole by orientation.
                let same = dot(c.solid.gradient(t[0].p, self.eps * 10.0), n) > 0.0;
                if (same && c.same) || (!same && c.opposite) { continue; }
                return None;
            }
            let keep = |x: f64| if c.side == Side::Outside { x > self.eps } else { x < -self.eps };
            if d.iter().all(|x| keep(*x)) { continue; }
            if d.iter().all(|x| !keep(*x) && x.abs() > self.eps) { return None; }
            out.push(i);
        }
        Some(out)
    }

    /// The point between a (kept) and b (not) where the value changes sign, and its parameter.
    fn root(&self, active: &[usize], a: Vx, b: Vx, n: Option<V3>) -> (Vx, f64) {
        let (mut lo, mut hi) = (0.0, 1.0);
        for _ in 0..48 {
            let m = 0.5 * (lo + hi);
            if self.value(active, lerp(a, b, m).p, n) < 0.0 { lo = m; } else { hi = m; }
            if hi - lo < 1e-13 { break; }
        }
        let t = 0.5 * (lo + hi);
        (lerp(a, b, t), t)
    }

    fn clip_tri(&self, t: Tri, active: &[usize], out: &mut Surface, depth: u32) {
        let n = Some(tri_normal(&t));
        let g = [self.value(active, t[0].p, n), self.value(active, t[1].p, n), self.value(active, t[2].p, n)];
        let (k, l) = longest(&t);
        let c = scale(add(add(t[0].p, t[1].p), t[2].p), 1.0 / 3.0);
        let gc = self.value(active, c, n);
        let crosses = g.iter().chain(std::iter::once(&gc)).any(|x| *x < 0.0) && g.iter().chain(std::iter::once(&gc)).any(|x| *x >= 0.0);
        // A cut may pass between the corners (a small hole in a large triangle): refine while it is near.
        let near = g.iter().chain(std::iter::once(&gc)).any(|x| x.abs() < 0.5 * l);
        if (crosses || near) && l > self.hcut && depth < 24 {
            let (a, b, cc) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
            let m = mid(a, b);
            self.clip_tri([a, m, cc], active, out, depth + 1);
            self.clip_tri([m, b, cc], active, out, depth + 1);
            return;
        }
        if g.iter().all(|x| *x < 0.0) { out.tris.push(t); return; }
        if g.iter().all(|x| *x >= 0.0) { return; }
        // Sutherland–Hodgman against g < 0; the new edge between the two crossings is a cut curve.
        let mut poly: Vec<Vx> = Vec::with_capacity(4);
        let mut cut: Vec<(V3, bool)> = Vec::with_capacity(2);
        for i in 0..3 {
            let (a, b) = (t[i], t[(i + 1) % 3]);
            let (ga, gb) = (g[i], g[(i + 1) % 3]);
            if ga < 0.0 { poly.push(a); }
            if (ga < 0.0) != (gb < 0.0) {
                let (r, s) = if ga < 0.0 { self.root(active, a, b, n) } else { self.root(active, b, a, n) };
                poly.push(r);
                cut.push((r.p, !(1e-9..=1.0 - 1e-9).contains(&s)));
            }
        }
        for i in 1..poly.len().saturating_sub(1) { out.tris.push([poly[0], poly[i], poly[i + 1]]); }
        // A cut running through two corners is the border of a coincident patch, not a curve of the shape.
        if cut.len() == 2 && !(cut[0].1 && cut[1].1) && norm(sub(cut[0].0, cut[1].0)) > 0.0 { out.edges.push([cut[0].0, cut[1].0]); }
    }

    fn clip_edge(&self, e: [V3; 2], out: &mut Surface) {
        let all: Vec<usize> = (0..self.conds.len()).collect();
        let (a, b) = (vx(e[0], [0.0; 3]), vx(e[1], [0.0; 3]));
        // Split long edges so a cut between their ends is found.
        let l = norm(sub(e[1], e[0]));
        let n = ((l / self.hcut.max(1e-12)).ceil() as usize).clamp(1, 4096);
        let mut prev = a;
        let mut gp = self.value(&all, a.p, None);
        for i in 1..=n {
            let cur = lerp(a, b, i as f64 / n as f64);
            let gc = self.value(&all, cur.p, None);
            match (gp < 0.0, gc < 0.0) {
                (true, true) => out.edges.push([prev.p, cur.p]),
                (true, false) => { let r = self.root(&all, prev, cur, None).0; out.edges.push([prev.p, r.p]); }
                (false, true) => { let r = self.root(&all, cur, prev, None).0; out.edges.push([r.p, cur.p]); }
                (false, false) => {}
            }
            prev = cur;
            gp = gc;
        }
    }

    fn clip(&self, s: Surface, out: &mut Surface) {
        if self.conds.is_empty() { out.tris.extend(s.tris); out.edges.extend(s.edges); return; }
        for t in s.tris {
            match self.active(&t) {
                None => {}
                Some(a) if a.is_empty() => out.tris.push(t),
                Some(a) => self.clip_tri(t, &a, out, 0),
            }
        }
        for e in s.edges { self.clip_edge(e, out); }
    }
}

fn flip(mut s: Surface) -> Surface {
    for t in &mut s.tris { t.swap(1, 2); for v in t.iter_mut() { v.n = scale(v.n, -1.0); } }
    s
}

/// The display surface of a node in its parent's frame. `h`: the longest triangle edge; `eps`: the
/// distance under which a point is on a surface.
fn surface(node: &Node, h: f64, hcut: f64, eps: f64) -> Result<Surface, String> {
    let mut s = match &node.shape {
        Shape::Union { children } | Shape::Subtract { children } | Shape::Intersect { children } => {
            let solids: Vec<Solid> = children.iter().map(Solid::new).collect::<Result<_, _>>()?;
            let parts: Vec<Surface> = children.iter().map(|c| surface(c, h, hcut, eps)).collect::<Result<_, _>>()?;
            let mut out = Surface::default();
            let n = children.len();
            for (i, part) in parts.into_iter().enumerate() {
                let mut conds = Vec::new();
                let part = match &node.shape {
                    Shape::Union { .. } => {
                        for j in (0..n).filter(|&j| j != i) { conds.push(Cond { solid: &solids[j], side: Side::Outside, same: i < j, opposite: false }); }
                        part
                    }
                    Shape::Intersect { .. } => {
                        for j in (0..n).filter(|&j| j != i) { conds.push(Cond { solid: &solids[j], side: Side::Inside, same: i < j, opposite: false }); }
                        part
                    }
                    _ => {
                        if i == 0 {
                            for j in 1..n { conds.push(Cond { solid: &solids[j], side: Side::Outside, same: false, opposite: true }); }
                            part
                        } else {
                            conds.push(Cond { solid: &solids[0], side: Side::Inside, same: false, opposite: false });
                            for j in (1..n).filter(|&j| j != i) { conds.push(Cond { solid: &solids[j], side: Side::Outside, same: i < j, opposite: false }); }
                            flip(part)
                        }
                    }
                };
                Clipper { conds, eps, hcut }.clip(part, &mut out);
            }
            out
        }
        shape => {
            let mut s = leaf(shape, h).unwrap_or_default();
            // Grids are about h already (their cell diagonals pass); STL triangles are split here.
            refine(&mut s, 1.5 * h);
            s
        }
    };
    let pl = &node.placement;
    if pl.position != [0.0; 3] || pl.rotation != [0.0; 3] { transform(&mut s, &geom::rotation(pl.rotation), pl.position); }
    Ok(s)
}

/// The display surface of a body (model units). `h`: the longest triangle edge (the element size).
pub fn body_surface(node: &Node, h: f64) -> Result<Surface, String> {
    let solid = Solid::new(node)?;
    let diag = norm(sub(solid.bbox.1, solid.bbox.0)).max(1e-12);
    // About the element size (results interpolate between display vertices), never finer than a
    // hundredth of the body: the shape itself is exact at any size.
    let h = if h > 0.0 { h.max(diag / 100.0).min(diag / 8.0) } else { diag / 40.0 };
    let r = min_radius(node);
    let hcut = h.min(if r.is_finite() { r * 0.15 } else { h }).max(diag * 1e-3);
    let mut s = surface(node, h, hcut, diag * 1e-9)?;
    // Wind every triangle counter-clockwise seen from where its normals point (two-sided lighting
    // shades a triangle by its winding).
    for t in &mut s.tris {
        if dot(cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p)), tri_normal(t)) < 0.0 { t.swap(1, 2); }
    }
    Ok(s)
}

// ───────────────────────── where the display sits on the analysis mesh

/// Nearest analysis-mesh triangle (of one body) to points: a uniform grid of the triangles.
struct Nearest<'a> {
    nodes: &'a [V3],
    tris: Vec<([u32; 3], V3, u32)>, // corners, normal, face
    cells: HashMap<(i32, i32, i32), Vec<u32>>,
    cell: f64,
}

impl<'a> Nearest<'a> {
    fn new(nodes: &'a [V3], tris: Vec<([u32; 3], V3, u32)>) -> Nearest<'a> {
        let mut len = 0.0;
        for t in &tris { len += norm(sub(nodes[t.0[1] as usize], nodes[t.0[0] as usize])); }
        let cell = (len / tris.len().max(1) as f64 * 1.5).max(1e-9);
        let mut cells: HashMap<(i32, i32, i32), Vec<u32>> = HashMap::new();
        for (i, t) in tris.iter().enumerate() {
            let p: Vec<V3> = t.0.iter().map(|&n| nodes[n as usize]).collect();
            let lo: Vec<i32> = (0..3).map(|k| (p.iter().map(|q| q[k]).fold(f64::INFINITY, f64::min) / cell).floor() as i32).collect();
            let hi: Vec<i32> = (0..3).map(|k| (p.iter().map(|q| q[k]).fold(f64::NEG_INFINITY, f64::max) / cell).floor() as i32).collect();
            for x in lo[0]..=hi[0] { for y in lo[1]..=hi[1] { for z in lo[2]..=hi[2] { cells.entry((x, y, z)).or_default().push(i as u32); } } }
        }
        Nearest { nodes, tris, cells, cell }
    }

    /// (triangle, barycentric weights) of the nearest point, preferring triangles facing like `n`.
    fn find(&self, p: V3, n: V3) -> Option<(usize, [f64; 3])> { self.find_where(p, n, &|_| true, 64) }

    /// As `find`, among the triangles whose face passes `keep`, searching `rings` cells around `p` (with
    /// fewer than 64, only there: None when none is that close).
    fn find_where(&self, p: V3, n: V3, keep: &dyn Fn(u32) -> bool, rings: i32) -> Option<(usize, [f64; 3])> {
        if self.tris.is_empty() { return None; }
        let c = [(p[0] / self.cell).floor() as i32, (p[1] / self.cell).floor() as i32, (p[2] / self.cell).floor() as i32];
        let mut best: Option<(f64, usize, [f64; 3])> = None;
        for r in 0..rings {
            for x in -r..=r { for y in -r..=r { for z in -r..=r {
                if x.abs().max(y.abs()).max(z.abs()) != r { continue; }
                let Some(list) = self.cells.get(&(c[0] + x, c[1] + y, c[2] + z)) else { continue };
                for &ti in list {
                    let t = &self.tris[ti as usize];
                    if !keep(t.2) { continue; }
                    let (q, w) = closest_on_triangle(p, self.nodes[t.0[0] as usize], self.nodes[t.0[1] as usize], self.nodes[t.0[2] as usize]);
                    let d = norm(sub(p, q)) + if dot(t.1, n) < 0.0 { self.cell } else { 0.0 };
                    if best.map(|b| d < b.0).unwrap_or(true) { best = Some((d, ti as usize, w)); }
                }
            } } }
            if let Some(b) = best { if b.0 <= r as f64 * self.cell { break; } }
        }
        if best.is_none() && rings >= 64 {
            // Far from every cell: all triangles.
            for (ti, t) in self.tris.iter().enumerate() {
                if !keep(t.2) { continue; }
                let (q, w) = closest_on_triangle(p, self.nodes[t.0[0] as usize], self.nodes[t.0[1] as usize], self.nodes[t.0[2] as usize]);
                let d = norm(sub(p, q));
                if best.map(|b| d < b.0).unwrap_or(true) { best = Some((d, ti, w)); }
            }
        }
        best.map(|b| (b.1, b.2))
    }
}

/// Closest point of triangle abc to p and its barycentric weights.
fn closest_on_triangle(p: V3, a: V3, b: V3, c: V3) -> (V3, [f64; 3]) {
    let ab = sub(b, a);
    let ac = sub(c, a);
    let ap = sub(p, a);
    let d1 = dot(ab, ap);
    let d2 = dot(ac, ap);
    if d1 <= 0.0 && d2 <= 0.0 { return (a, [1.0, 0.0, 0.0]); }
    let bp = sub(p, b);
    let d3 = dot(ab, bp);
    let d4 = dot(ac, bp);
    if d3 >= 0.0 && d4 <= d3 { return (b, [0.0, 1.0, 0.0]); }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 { let v = d1 / (d1 - d3); return (add(a, scale(ab, v)), [1.0 - v, v, 0.0]); }
    let cp = sub(p, c);
    let d5 = dot(ab, cp);
    let d6 = dot(ac, cp);
    if d6 >= 0.0 && d5 <= d6 { return (c, [0.0, 0.0, 1.0]); }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 { let w = d2 / (d2 - d6); return (add(a, scale(ac, w)), [1.0 - w, 0.0, w]); }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && (d4 - d3) >= 0.0 && (d5 - d6) >= 0.0 {
        let w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return (add(b, scale(sub(c, b), w)), [0.0, 1.0 - w, w]);
    }
    let denom = 1.0 / (va + vb + vc);
    let v = vb * denom;
    let w = vc * denom;
    (add(add(a, scale(ab, v)), scale(ac, w)), [1.0 - v - w, v, w])
}

/// The bodies' display surfaces with their place on the analysis mesh, for the mesh description:
/// [{ body, positions, normals, edges, nodes (3 corner nodes per vertex), weights, triFace }].
/// Bodies with no surface on the mesh (a zone merged into the body around it, such as a porous or a
/// rotating zone inside a flow's domain): their exact shape as a triangle soup, to show them when picked.
pub fn merged_surfaces(model: &Model, out: &mut Out) -> Value {
    let mesh = &model.mesh;
    let mut has = vec![false; model.bodies.len()];
    for &r in &mesh.tri_region { if let Some(x) = has.get_mut(r as usize) { *x = true; } }
    let mut list = Vec::new();
    for (bi, body) in model.bodies.iter().enumerate() {
        if has[bi] || crate::members::is_member(&body.shape) { continue; }
        let Ok(s) = body_surface(&body.shape, mesh.h) else { continue };
        if s.tris.is_empty() { continue; }
        list.push(json!({ "body": body.id, "positions": out.f32s(&s.positions()) }));
    }
    Value::Array(list)
}

pub fn display_info(model: &Model, out: &mut Out) -> Value {
    let mesh = &model.mesh;
    let mut list = Vec::new();
    for (bi, body) in model.bodies.iter().enumerate() {
        // Beams and shells: their section or thickness drawn around the member nodes.
        if let Some(d) = crate::members::display(model, bi as u32) {
            list.push(json!({
                "body": body.id,
                "positions": out.f32s(&d.pos),
                "normals": out.f32s(&d.nrm),
                "edges": out.f32s(&d.edges),
                "nodes": out.u32s(&d.nodes),
                "weights": out.f32s(&d.weights),
                "triFace": out.u32s(&d.tri_face),
            }));
            continue;
        }
        let Ok(s) = body_surface(&body.shape, mesh.h) else { continue };
        if s.tris.is_empty() { continue; }
        // The body's analysis-mesh surface: towards the outside, the air or another body.
        let tris: Vec<([u32; 3], V3, u32)> = mesh.tris.iter().enumerate()
            .filter(|(ti, _)| mesh.tri_region[*ti] == bi as u32)
            .map(|(ti, t)| {
                let (a, b, c) = (mesh.nodes[t[0] as usize], mesh.nodes[t[1] as usize], mesh.nodes[t[2] as usize]);
                (*t, normalize(cross(sub(b, a), sub(c, a))), mesh.tri_face[ti])
            }).collect();
        if tris.is_empty() { continue; }
        // The geometric patch of each face (most of its triangles'), so a display triangle takes a face
        // of its own patch: near an edge the nearest mesh triangle can be the neighbouring face's, and
        // its colour (a support, a load) would show on the wrong side as a stray triangle.
        let solid = Solid::new(&body.shape).ok();
        let mut votes: HashMap<u32, HashMap<u32, usize>> = HashMap::new();
        if let Some(sd) = &solid {
            for t in &tris {
                let c = scale(add(add(mesh.nodes[t.0[0] as usize], mesh.nodes[t.0[1] as usize]), mesh.nodes[t.0[2] as usize]), 1.0 / 3.0);
                *votes.entry(t.2).or_default().entry(sd.patch(c)).or_default() += 1;
            }
        }
        let face_patch: HashMap<u32, u32> = votes.into_iter().filter_map(|(f, v)| v.into_iter().max_by_key(|x| (x.1, std::cmp::Reverse(x.0))).map(|x| (f, x.0))).collect();
        let patches: std::collections::HashSet<u32> = face_patch.values().copied().collect();
        let near = Nearest::new(&mesh.nodes, tris);
        let nv = s.tris.len() * 3;
        let mut nodes = Vec::with_capacity(nv * 3);
        let mut weights = Vec::with_capacity(nv * 3);
        let mut tri_face = Vec::with_capacity(s.tris.len());
        let mut memo: HashMap<[u64; 3], ([u32; 3], [f64; 3])> = HashMap::new();
        // Display triangles with no face of their own patch on the mesh (a face lost in the meshing).
        let mut strays = 0usize;
        for t in &s.tris {
            let tn = tri_normal(t);
            for v in t {
                let key = [v.p[0].to_bits(), v.p[1].to_bits(), v.p[2].to_bits()];
                let (ns, ws) = *memo.entry(key).or_insert_with(|| match near.find(v.p, v.n) {
                    Some((ti, w)) => (near.tris[ti].0, w),
                    None => ([0; 3], [1.0, 0.0, 0.0]),
                });
                nodes.extend_from_slice(&ns);
                weights.extend_from_slice(&ws);
            }
            let c = scale(add(add(t[0].p, t[1].p), t[2].p), 1.0 / 3.0);
            let own = solid.as_ref().map(|sd| sd.patch(c)).filter(|&p| p != geom::NO_PATCH);
            // Only patches the mesh has a face of, looked for nearby (a couple of elements).
            let mine = own.filter(|p| patches.contains(p)).and_then(|p| near.find_where(c, tn, &|f| face_patch.get(&f) == Some(&p), 3));
            if own.is_some() && mine.is_none() { strays += 1; }
            let hit = mine.or_else(|| near.find(c, tn));
            tri_face.push(hit.map(|(ti, _)| near.tris[ti].2).unwrap_or(NONE));
        }
        list.push(json!({
            "body": body.id,
            "positions": out.f32s(&s.positions()),
            "normals": out.f32s(&s.normals()),
            "edges": out.f32s(&s.edge_positions()),
            "nodes": out.u32s(&nodes),
            "weights": out.f32s(&weights),
            "triFace": out.u32s(&tri_face),
            "strays": strays,
        }));
    }
    Value::Array(list)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(s: &str) -> Node { serde_json::from_str(s).unwrap() }

    /// How far a point on a 3° chord can sit inside a circle of radius r.
    fn chord(r: f64) -> f64 { r * (1.0 - (std::f64::consts::PI / SEG as f64).cos()) + 1e-9 }

    fn radii(s: &Surface) -> Vec<f64> { s.tris.iter().flat_map(|t| t.iter().map(|v| (v.p[0] * v.p[0] + v.p[1] * v.p[1]).sqrt())).collect() }

    #[test]
    fn a_cylinder_is_round_and_closed() {
        let s = body_surface(&node(r#"{"type":"cylinder","radius":20,"height":60}"#), 5.0).unwrap();
        // Every vertex on the side lies on the circle (not a polygon of the mesh).
        for t in &s.tris { for v in t { if v.p[2].abs() < 29.999 { let r = (v.p[0] * v.p[0] + v.p[1] * v.p[1]).sqrt(); assert!((r - 20.0).abs() <= chord(20.0) || v.n[2].abs() > 0.99, "r {r}"); } } }
        // Area: 2πrh + 2πr² within the 3° chord error.
        let area: f64 = s.tris.iter().map(|t| norm(cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p))) / 2.0).sum();
        let exact = 2.0 * std::f64::consts::PI * 20.0 * 60.0 + 2.0 * std::f64::consts::PI * 400.0;
        assert!((area - exact).abs() / exact < 1e-3, "area {area} vs {exact}");
        // Two rims, 120 segments each.
        assert_eq!(s.edges.len(), 2 * SEG);
        // Smooth side normals point outwards and the winding agrees; no triangle much longer than asked.
        for t in &s.tris {
            assert!(dot(cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p)), t[0].n) >= -1e-12, "winding"); assert!(longest(t).1 <= 1.5 * 5.0 + 1e-9); for v in t { assert!((norm(v.n) - 1.0).abs() < 1e-9); } }
    }

    #[test]
    fn a_spring_is_a_helical_wire() {
        // Coil radius 20, wire 4 mm, pitch 10, 5 turns: every side vertex 2 mm from the centre line.
        let s = body_surface(&node(r#"{"type":"helix","radius":20,"wire":4,"pitch":10,"turns":5}"#), 2.0).unwrap();
        let solid = crate::geom::Solid::new(&node(r#"{"type":"helix","radius":20,"wire":4,"pitch":10,"turns":5}"#)).unwrap();
        let mut side = 0;
        for t in &s.tris { for v in t {
            let d = solid.sdf(v.p);
            assert!(d.abs() < 0.05, "vertex {:?} off the surface by {d}", v.p);
            side += 1;
        } }
        assert!(side > 1000);
        // The SDF: inside on the centre line, outside on the axis and between the turns.
        assert!(solid.sdf(crate::geom::helix_at(3.0, 20.0, 10.0, 5.0)) < -1.9);
        assert!(solid.sdf([0.0, 0.0, 0.0]) > 15.0);
        let p = crate::geom::helix_at(10.0, 20.0, 10.0, 5.0);
        assert!(solid.sdf([p[0], p[1], p[2] + 5.0]) > 2.5, "between two turns");
        // Area: the wire's side 2π a · length plus two end discs.
        let area: f64 = s.tris.iter().map(|t| norm(cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p))) / 2.0).sum();
        let len = 5.0 * ((2.0 * std::f64::consts::PI * 20.0f64).powi(2) + 100.0).sqrt();
        let exact = 2.0 * std::f64::consts::PI * 2.0 * len + 2.0 * std::f64::consts::PI * 4.0;
        assert!((area - exact).abs() / exact < 0.01, "area {area} vs {exact}");
    }

    #[test]
    fn imported_triangles_shade_smoothly_with_sharp_rims() {
        // A cylinder's own triangles given back as a triangle-mesh body (an STL / STEP import).
        let s = body_surface(&node(r#"{"type":"cylinder","radius":20,"height":60}"#), 5.0).unwrap();
        let pos: Vec<f64> = s.tris.iter().flat_map(|t| t.iter().flat_map(|v| v.p)).collect();
        let m = tess_mesh(&pos);
        for t in &m.tris {
            let face = normalize(cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p)));
            for v in t {
                if face[2].abs() < 0.5 {
                    // Side: the radial direction (not the facet's, within half a 3° segment), also at the rim.
                    let radial = normalize([v.p[0], v.p[1], 0.0]);
                    assert!(dot(v.n, radial) > 0.999, "side normal {:?} at {:?}", v.n, v.p);
                } else {
                    // Caps stay flat up to the rim.
                    assert!(v.n[2].abs() > 0.9999, "cap normal {:?}", v.n);
                }
            }
        }
        // The rims are the sharp edges (2 × 120 segments), the side has none.
        assert_eq!(m.edges.len(), 2 * SEG);
    }

    #[test]
    fn a_hole_has_a_round_rim_on_both_faces() {
        let s = body_surface(&node(r#"{"type":"subtract","children":[{"type":"box","size":[200,60,10]},{"type":"cylinder","radius":10,"height":30}]}"#), 6.0).unwrap();
        // Cut curve points: on the circle and on the plate's faces.
        assert!(!s.edges.is_empty());
        let mut rim = 0;
        for e in &s.edges {
            for p in e {
                let r = (p[0] * p[0] + p[1] * p[1]).sqrt();
                if r < 15.0 { assert!((r - 10.0).abs() <= chord(10.0), "rim point at r {r}"); rim += 1; }
            }
        }
        assert!(rim > 2 * SEG, "rim points {rim}");
        // No plate face inside the hole; the hole's wall faces inwards.
        for t in &s.tris {
            let c = scale(add(add(t[0].p, t[1].p), t[2].p), 1.0 / 3.0);
            let r = (c[0] * c[0] + c[1] * c[1]).sqrt();
            assert!(r > 10.0 - 0.05, "triangle in the hole at r {r}");
            if r < 10.05 && c[2].abs() < 4.9 { let nr = (t[0].n[0] * c[0] + t[0].n[1] * c[1]) / r; assert!(nr < -0.99, "wall normal {nr}"); }
        }
        // Area: plate faces minus the two holes, plus the bore.
        let area: f64 = s.tris.iter().map(|t| norm(cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p))) / 2.0).sum();
        let pi = std::f64::consts::PI;
        let exact = 2.0 * (200.0 * 60.0 - pi * 100.0) + 2.0 * (200.0 + 60.0) * 10.0 + 2.0 * pi * 10.0 * 10.0;
        assert!((area - exact).abs() / exact < 2e-3, "area {area} vs {exact}");
    }

    #[test]
    fn touching_bodies_lose_their_inner_faces_and_flush_faces_show_once() {
        // Two boxes side by side, flush on top and bottom: one closed box of twice the length.
        let s = body_surface(&node(r#"{"type":"union","children":[{"type":"box","size":[10,10,10],"placement":{"position":[-5,0,0]}},{"type":"box","size":[10,10,10],"placement":{"position":[5,0,0]}}]}"#), 20.0).unwrap();
        let area: f64 = s.tris.iter().map(|t| norm(cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p))) / 2.0).sum();
        assert!((area - (2.0 * 20.0 * 10.0 * 2.0 + 2.0 * 100.0)).abs() < 1e-5, "area {area}");
        // No triangle at the joint x = 0 facing ±x.
        for t in &s.tris { assert!(!(t.iter().all(|v| v.p[0].abs() < 1e-9) && t[0].n[0].abs() > 0.9), "inner face kept"); }
        // Overlapping boxes: the union's area.
        let s = body_surface(&node(r#"{"type":"union","children":[{"type":"box","size":[10,10,10]},{"type":"box","size":[10,10,10],"placement":{"position":[5,5,5]}}]}"#), 20.0).unwrap();
        let area: f64 = s.tris.iter().map(|t| norm(cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p))) / 2.0).sum();
        let exact = 2.0 * 600.0 - 6.0 * 25.0;
        assert!((area - exact).abs() / exact < 1e-6, "area {area} vs {exact}");
    }

    #[test]
    fn spheres_cones_tori_and_rotated_bodies_sit_on_their_surfaces() {
        let sp = body_surface(&node(r#"{"type":"sphere","radius":25}"#), 4.0).unwrap();
        for t in &sp.tris { for v in t { let r = norm(v.p); assert!(r <= 25.0 + 1e-9 && r > 24.9, "sphere r {r}"); assert!(dot(v.n, v.p) > 0.0); } }
        assert!(sp.edges.is_empty(), "a sphere has no edges");
        let to = body_surface(&node(r#"{"type":"torus","major":40,"minor":10}"#), 4.0).unwrap();
        for t in &to.tris { for v in t { let a = (v.p[0] * v.p[0] + v.p[1] * v.p[1]).sqrt() - 40.0; let d = (a * a + v.p[2] * v.p[2]).sqrt(); assert!(d <= 10.0 + 1e-9 && d > 9.9, "torus d {d}"); } }
        let cy = body_surface(&node(r#"{"type":"cylinder","radius":5,"height":40,"placement":{"position":[10,0,0],"rotation":[90,0,0]}}"#), 3.0).unwrap();
        for t in &cy.tris { for v in t { if v.p[1].abs() < 19.99 { let r = ((v.p[0] - 10.0).powi(2) + v.p[2].powi(2)).sqrt(); assert!((r - 5.0).abs() <= chord(5.0), "rotated r {r}"); } } }
        let co = body_surface(&node(r#"{"type":"cone","r1":25,"r2":10,"height":50}"#), 4.0).unwrap();
        assert_eq!(co.edges.len(), 2 * SEG);
        let _ = radii(&co);
    }

    #[test]
    fn an_extruded_profile_has_caps_sides_and_corner_edges() {
        // An L: six corners, all sharp.
        let s = body_surface(&node(r#"{"type":"extrude","points":[[0,0],[40,0],[40,8],[8,8],[8,40],[0,40]],"height":20}"#), 50.0).unwrap();
        let area: f64 = s.tris.iter().map(|t| norm(cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p))) / 2.0).sum();
        let a2 = 40.0 * 8.0 + 8.0 * 32.0;
        let exact = 2.0 * a2 + 160.0 * 20.0;
        assert!((area - exact).abs() < 1e-6, "area {area} vs {exact}");
        assert_eq!(s.edges.len(), 6 * 3);
    }
}

#[cfg(test)]
mod mapping_tests {
    use crate::out::{decode, read_f32};
    use crate::run_job_json;

    fn read_u32(blobs: &[u8], r: &serde_json::Value) -> Vec<u32> {
        let o = r["$u32"].as_u64().unwrap() as usize;
        let n = r["n"].as_u64().unwrap() as usize;
        (0..n).map(|i| u32::from_le_bytes([blobs[o + 4 * i], blobs[o + 4 * i + 1], blobs[o + 4 * i + 2], blobs[o + 4 * i + 3]])).collect()
    }

    #[test]
    fn the_display_sits_on_the_mesh_of_its_body() {
        let job = r#"{ "analysis": "mesh", "unit": 0.001,
          "bodies": [
            { "id": "plate", "material": "steel", "shape": { "type": "subtract", "children": [ { "type": "box", "size": [120, 40, 8] }, { "type": "cylinder", "radius": 8, "height": 20 } ] } },
            { "id": "rod", "material": "steel", "shape": { "type": "cylinder", "radius": 6, "height": 40, "placement": { "position": [0, 0, 30] } } } ],
          "mesh": { "size": 4, "order": 2 }, "bcs": [], "settings": {} }"#;
        let (v, blobs) = decode(&run_job_json(job, &mut |_, _| true).unwrap()).unwrap();
        let m = &v["mesh"];
        let nodes = read_f32(&blobs, &m["positions"]);
        let nfaces = m["faces"].as_array().unwrap().len() as u32;
        let display = m["display"].as_array().unwrap();
        assert_eq!(display.len(), 2);
        for d in display {
            let pos = read_f32(&blobs, &d["positions"]);
            let ids = read_u32(&blobs, &d["nodes"]);
            let w = read_f32(&blobs, &d["weights"]);
            let faces = read_u32(&blobs, &d["triFace"]);
            assert_eq!(ids.len(), pos.len());
            assert_eq!(faces.len() * 9, pos.len());
            let body = d["body"].as_str().unwrap();
            for f in &faces {
                assert!(*f < nfaces);
                assert_eq!(m["faces"][*f as usize]["body"].as_str(), Some(body), "a display triangle of {body} picked a face of another body");
            }
            let mut worst = 0.0f32;
            for i in 0..pos.len() / 3 {
                let s: f32 = (0..3).map(|k| w[3 * i + k]).sum();
                assert!((s - 1.0).abs() < 1e-5);
                // Where the weights put the vertex on the mesh: close to the display vertex (the mesh only
                // approximates the curved surface).
                let q: Vec<f32> = (0..3).map(|c| (0..3).map(|k| w[3 * i + k] * nodes[3 * ids[3 * i + k] as usize + c]).sum()).collect();
                let d = ((q[0] - pos[3 * i]).powi(2) + (q[1] - pos[3 * i + 1]).powi(2) + (q[2] - pos[3 * i + 2]).powi(2)).sqrt();
                worst = worst.max(d);
            }
            assert!(worst < 1.0, "{body}: display {worst} mm from the mesh");
        }
    }
}
