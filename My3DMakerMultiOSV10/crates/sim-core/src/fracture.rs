//! Fracture mechanics: a planar crack cut into a body's mesh, and its crack front's J-integral
//! (domain integral) and stress intensity factors KI, KII, KIII (crack face displacements).
//!
//! The crack is a region of a plane — a straight front through the body (an edge crack), half an
//! ellipse from a surface (a surface crack) or a circle (an embedded penny crack). Its plane splits
//! the mesh: the nodes nearest the plane move onto it, and the nodes on the plane inside the crack
//! get a copy for the elements on the plane's positive side, so the two faces open freely.

use crate::fem;
use crate::geom::{add, cross, dot, norm, normalize, scale, sub, V3};
use crate::mesh::{volume, Mesh};
use crate::model::{enabled, kind, num, vec3, Body, Job, Model};
use crate::out::Out;
use serde_json::{json, Value};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape {
    /// A straight front across the body, `a` from the mouth.
    Straight,
    /// Half an ellipse from the surface: depth `a`, half length `c` along the surface.
    SemiElliptical,
    /// A circle of radius `a` inside the body.
    Penny,
}

/// A crack in model units.
#[derive(Clone, Debug)]
pub struct Crack {
    /// Index of its boundary condition in the job.
    pub bc: usize,
    /// The job body it cuts.
    pub body: usize,
    pub shape: Shape,
    /// Mouth centre (straight, surface crack) or centre (penny).
    pub o: V3,
    /// Plane normal, the direction into the body (from the mouth), and along the mouth.
    pub n: V3,
    pub d: V3,
    pub t: V3,
    pub a: f64,
    pub c: f64,
    /// Element size along the front.
    pub size: f64,
}

impl Crack {
    /// In-plane coordinates (along d, along t) and the distance from the plane.
    pub fn local(&self, p: V3) -> (f64, f64, f64) {
        let v = sub(p, self.o);
        (dot(v, self.d), dot(v, self.t), dot(v, self.n))
    }

    /// Whether a point's projection lies inside the crack grown by `grow` (shrunk when negative).
    pub fn inside(&self, p: V3, grow: f64) -> bool {
        let (x, y, _) = self.local(p);
        match self.shape {
            Shape::Straight => x <= self.a + grow,
            Shape::SemiElliptical => {
                let (a, c) = (self.a + grow, self.c + grow);
                if a <= 0.0 || c <= 0.0 { return false; }
                if x <= 0.0 { y.abs() <= c } else { (x / a).powi(2) + (y / c).powi(2) <= 1.0 }
            }
            Shape::Penny => (x * x + y * y).sqrt() <= self.a + grow,
        }
    }

    /// The nearest point of the front to a point of the plane (along its radius for the curved fronts),
    /// none for the mouth's side of a surface crack.
    pub fn onto_front(&self, p: V3) -> Option<V3> {
        let (x, y, z) = self.local(p);
        let (x2, y2) = match self.shape {
            Shape::Straight => (self.a, y),
            Shape::SemiElliptical | Shape::Penny => {
                let c = if self.shape == Shape::Penny { self.a } else { self.c };
                if self.shape == Shape::SemiElliptical && x <= 0.0 { return None; }
                let r = ((x / self.a).powi(2) + (y / c).powi(2)).sqrt();
                if r < 1e-9 { return None; }
                (x / r, y / r)
            }
        };
        Some(add(self.o, add(add(scale(self.d, x2), scale(self.t, y2)), scale(self.n, z))))
    }

    /// `count` points along the front at the middles of equal parts, each with the crack's extension
    /// direction there and the front's tangent; the straight front spans `span` along t.
    pub fn front(&self, count: usize, span: (f64, f64)) -> Vec<(V3, V3, V3)> {
        let count = count.max(1);
        (0..count).map(|i| {
            let s = (i as f64 + 0.5) / count as f64;
            match self.shape {
                Shape::Straight => {
                    let y = span.0 + (span.1 - span.0) * s;
                    (add(self.o, add(scale(self.d, self.a), scale(self.t, y))), self.d, self.t)
                }
                Shape::SemiElliptical | Shape::Penny => {
                    let th = if self.shape == Shape::Penny { 2.0 * std::f64::consts::PI * s } else { std::f64::consts::PI * s };
                    let c = if self.shape == Shape::Penny { self.a } else { self.c };
                    let (x, y) = (self.a * th.sin(), c * th.cos());
                    let p = add(self.o, add(scale(self.d, x), scale(self.t, y)));
                    let e1 = normalize(add(scale(self.d, th.sin() / self.a), scale(self.t, th.cos() / c)));
                    (p, e1, cross(self.n, e1))
                }
            }
        }).collect()
    }

    /// Length of the front (the straight one over `span`).
    pub fn front_length(&self, span: (f64, f64)) -> f64 {
        match self.shape {
            Shape::Straight => span.1 - span.0,
            Shape::Penny => 2.0 * std::f64::consts::PI * self.a,
            Shape::SemiElliptical => {
                // Half the ellipse's perimeter (Ramanujan).
                let (a, c) = (self.a, self.c);
                let h = ((a - c) / (a + c)).powi(2);
                0.5 * std::f64::consts::PI * (a + c) * (1.0 + 3.0 * h / (10.0 + (4.0 - 3.0 * h).sqrt()))
            }
        }
    }
}

/// The job's cracks (model units), in job order. `extent(body)` gives a body's box for the automatic
/// sizes.
pub fn cracks_of(job: &Job, bodies: &[Body], h: f64) -> Result<Vec<Crack>, String> {
    let mut out = Vec::new();
    for (i, bc) in job.bcs.iter().enumerate() {
        if !enabled(bc) || kind(bc) != "crack" { continue; }
        let id = bc.get("bodies").and_then(|b| b.as_array()).and_then(|b| b.first()).and_then(|b| b.as_str()).ok_or("bc.crackBody")?;
        let body = bodies.iter().position(|b| b.id == id).ok_or("bc.crackBody")?;
        let shape = match bc.get("shape").and_then(|s| s.as_str()).unwrap_or("straight") {
            "semiElliptical" => Shape::SemiElliptical,
            "penny" => Shape::Penny,
            _ => Shape::Straight,
        };
        let n = vec3(bc, "normal").map(normalize).unwrap_or([0.0, 0.0, 1.0]);
        if !n.iter().all(|v| v.is_finite()) || norm(n) < 0.5 { return Err("bc.crackGeometry".into()); }
        let d0 = vec3(bc, "direction").unwrap_or([1.0, 0.0, 0.0]);
        let mut d = sub(d0, scale(n, dot(d0, n)));
        if norm(d) < 1e-6 {
            // Along the plane: any direction will do for a penny crack.
            let alt = if n[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
            if shape != Shape::Penny { return Err("bc.crackGeometry".into()); }
            d = sub(alt, scale(n, dot(alt, n)));
        }
        let d = normalize(d);
        let t = cross(n, d);
        let a = num(bc, "depth", 0.0);
        let c = num(bc, "halfLength", a);
        if !(a > 0.0) || (shape == Shape::SemiElliptical && !(c > 0.0)) { return Err("bc.crackGeometry".into()); }
        let given = num(bc, "meshSize", 0.0);
        let small = if shape == Shape::SemiElliptical { a.min(c) } else { a };
        let size = if given > 0.0 { given } else { (small / 8.0).min(h) };
        out.push(Crack { bc: i, body, shape, o: vec3(bc, "origin").unwrap_or([0.0; 3]), n, d, t, a, c, size });
    }
    Ok(out)
}

/// The box around a crack's front (a refinement region), from the body's box.
pub fn front_box(cr: &Crack, bbox: (V3, V3)) -> (V3, V3) {
    let span = straight_span(cr, bbox);
    let pts = cr.front(48, span);
    let pad = 4.0 * cr.size;
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for (p, _, _) in &pts { for k in 0..3 { lo[k] = lo[k].min(p[k]); hi[k] = hi[k].max(p[k]); } }
    for k in 0..3 { lo[k] = (lo[k] - pad).max(bbox.0[k]); hi[k] = (hi[k] + pad).min(bbox.1[k]); }
    (lo, hi)
}

/// The straight front's extent along t, from a box.
fn straight_span(cr: &Crack, bbox: (V3, V3)) -> (f64, f64) {
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    for i in 0..8 {
        let p = [if i & 1 == 0 { bbox.0[0] } else { bbox.1[0] }, if i & 2 == 0 { bbox.0[1] } else { bbox.1[1] }, if i & 4 == 0 { bbox.0[2] } else { bbox.1[2] }];
        let y = dot(sub(p, cr.o), cr.t);
        lo = lo.min(y);
        hi = hi.max(y);
    }
    (lo, hi)
}

/// Cuts the cracks into the mesh (corner nodes; regions are the mesher's solid indices `solid[k]` of
/// each crack). Returns each crack's node pairs (on the negative side, its copy on the positive side).
pub fn cut(mesh: &mut Mesh, cracks: &[(Crack, u32)]) -> Result<Vec<Vec<(u32, u32)>>, String> {
    let mut all = Vec::new();
    for (cr, region) in cracks {
        let region = *region;
        let h = mesh.h;
        let eps = 1e-9 * h;
        let dist = |p: V3| dot(sub(p, cr.o), cr.n);
        let zone = |p: V3| cr.inside(p, 2.5 * cr.size) && dist(p).abs() < 2.0 * h;
        let mut incident: Vec<Vec<u32>> = vec![Vec::new(); mesh.nodes.len()];
        for (e, t) in mesh.tets.iter().enumerate() { for &n in t { incident[n as usize].push(e as u32); } }
        // 1. Every element edge that crosses the plane near the crack gets an end on it: the end nearer
        //    the plane moves (if all its elements stay valid), else the other.
        let edges = [(0, 1), (1, 2), (0, 2), (0, 3), (1, 3), (2, 3)];
        for e in 0..mesh.tets.len() {
            if mesh.region[e] != region { continue; }
            for &(i, j) in &edges {
                let (u, v) = (mesh.tets[e][i] as usize, mesh.tets[e][j] as usize);
                let (du, dv) = (dist(mesh.nodes[u]), dist(mesh.nodes[v]));
                if du.abs() <= eps || dv.abs() <= eps || du * dv > 0.0 { continue; }
                if !zone(mesh.nodes[u]) && !zone(mesh.nodes[v]) { continue; }
                let mut ends = [(u, du), (v, dv)];
                if ends[1].1.abs() < ends[0].1.abs() { ends.swap(0, 1); }
                let mut moved = false;
                for &(w, dw) in &ends {
                    let target = sub(mesh.nodes[w], scale(cr.n, dw));
                    let ok = incident[w].iter().all(|&t| {
                        let tt = mesh.tets[t as usize];
                        let p: Vec<V3> = tt.iter().map(|&k| if k as usize == w { target } else { mesh.nodes[k as usize] }).collect();
                        let before = mesh.tet_volume(t as usize);
                        volume(p[0], p[1], p[2], p[3]) > 0.02 * before
                    });
                    if ok { mesh.nodes[w] = target; moved = true; break; }
                }
                if !moved { return { if std::env::var_os("SIM_CRACK_DEBUG").is_some() { eprintln!("no move: {:?} {:?} d {} {}", cr.local(mesh.nodes[u]), cr.local(mesh.nodes[v]), du, dv); } Err("crack.mesh".into()) }; }
            }
        }
        // 2. The nodes on the plane next to the front move onto it (in the plane), so the front is the true
        //    curve, not the grid's staircase.
        let on_plane: Vec<usize> = {
            let mut v: Vec<usize> = mesh.tets.iter().enumerate().filter(|(e, _)| mesh.region[*e] == region).flat_map(|(_, t)| t.iter().map(|&k| k as usize)).collect();
            v.sort_unstable();
            v.dedup();
            v.into_iter().filter(|&k| dist(mesh.nodes[k]).abs() <= 1e-6 * h).collect()
        };
        for k in on_plane {
            let p = mesh.nodes[k];
            let Some(q) = cr.onto_front(p) else { continue };
            let gap = norm(sub(q, p));
            if gap < 1e-9 * h || gap > 0.5 * cr.size { continue; }
            let ok = incident[k].iter().all(|&t| {
                let tt = mesh.tets[t as usize];
                let pts: Vec<V3> = tt.iter().map(|&j| if j as usize == k { q } else { mesh.nodes[j as usize] }).collect();
                volume(pts[0], pts[1], pts[2], pts[3]) > 0.1 * mesh.tet_volume(t as usize)
            });
            if ok { mesh.nodes[k] = q; }
        }
        // 3. The nodes on the plane inside the crack (not those along its front) get copies for the
        //    elements on the positive side.
        let opens = |p: V3| dist(p).abs() <= 1e-6 * h && cr.inside(p, -0.25 * cr.size);
        let mut copy: std::collections::HashMap<u32, u32> = std::collections::HashMap::new();
        let mut pairs = Vec::new();
        for e in 0..mesh.tets.len() {
            if mesh.region[e] != region { continue; }
            let t = mesh.tets[e];
            // An element on the crack reaching across the plane would join the two faces.
            if t.iter().any(|&k| opens(mesh.nodes[k as usize])) {
                let ds: Vec<f64> = t.iter().map(|&k| dist(mesh.nodes[k as usize])).collect();
                if ds.iter().any(|d| *d > 1e-6 * h) && ds.iter().any(|d| *d < -1e-6 * h) { { if std::env::var_os("SIM_CRACK_DEBUG").is_some() { eprintln!("straddle {:?}", t.iter().map(|&k| cr.local(mesh.nodes[k as usize])).collect::<Vec<_>>()); } return Err("crack.mesh".into()); } }
            }
            let c = t.iter().fold([0.0; 3], |s, &k| add(s, scale(mesh.nodes[k as usize], 0.25)));
            if dist(c) <= 0.0 { continue; }
            let mut has = false;
            for &k in &t {
                if !opens(mesh.nodes[k as usize]) { continue; }
                has = true;
                if !copy.contains_key(&k) {
                    let id = mesh.nodes.len() as u32;
                    mesh.nodes.push(mesh.nodes[k as usize]);
                    copy.insert(k, id);
                    pairs.push((k, id));
                }
            }
            // An element on the positive side reaching below the plane would join the two faces.
            if has && t.iter().any(|&k| dist(mesh.nodes[k as usize]) < -1e-6 * h) { return Err("crack.mesh".into()); }
        }
        if pairs.is_empty() { return Err("crack.outside".into()); }
        for e in 0..mesh.tets.len() {
            if mesh.region[e] != region { continue; }
            let c = mesh.tets[e].iter().fold([0.0; 3], |s, &k| add(s, scale(mesh.nodes[k as usize], 0.25)));
            if dist(c) <= 0.0 { continue; }
            for k in mesh.tets[e].iter_mut() { if let Some(&n) = copy.get(k) { *k = n; } }
        }
        for ti in 0..mesh.tris.len() {
            if mesh.tri_region[ti] != region { continue; }
            let t = mesh.tris[ti];
            let c = t.iter().fold([0.0; 3], |s, &k| add(s, scale(mesh.nodes[k as usize], 1.0 / 3.0)));
            if dist(c) <= 0.0 { continue; }
            for k in mesh.tris[ti].iter_mut() { if let Some(&n) = copy.get(k) { *k = n; } }
        }
        all.push(pairs);
    }
    Ok(all)
}

/// Fit K(r) = K0 + m r through the samples and return K0 (their mean when they all lie at one r).
fn intercept(s: &[(f64, f64)]) -> Option<f64> {
    if s.is_empty() { return None; }
    let n = s.len() as f64;
    let (mr, mk) = (s.iter().map(|p| p.0).sum::<f64>() / n, s.iter().map(|p| p.1).sum::<f64>() / n);
    let sxx: f64 = s.iter().map(|p| (p.0 - mr).powi(2)).sum();
    if sxx <= 1e-12 * mr * mr * n { return Some(mk); }
    let sxy: f64 = s.iter().map(|p| (p.0 - mr) * (p.1 - mk)).sum();
    Some(mk - sxy / sxx * mr)
}

/// The J-integral and stress intensity factors along each crack front of a solved (linear elastic)
/// model: `u` the displacements (SI).
pub fn evaluate(model: &Model, u: &[f64], out: &mut Out) -> Result<(), String> {
    let cracks = cracks_of(&model.job, &model.bodies, model.mesh.h)?;
    if cracks.is_empty() { return Ok(()); }
    let mesh = &model.mesh;
    let unit = model.unit();
    let mut list = Vec::new();
    for (ci, cr) in cracks.iter().enumerate() {
        let pairs = mesh.crack_pairs.get(ci).cloned().unwrap_or_default();
        let mat = &model.mats[cr.body];
        let (e, nu) = (mat.young, mat.poisson);
        let dmat = fem::d_iso(e, nu);
        let region = cr.body as u32;
        // The straight front: across the body's nodes on it.
        let span = {
            let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
            for el in model.solid_elements() {
                if mesh.elem_region(el) != region { continue; }
                for k in mesh.corners(el) {
                    let p = mesh.nodes[k as usize];
                    let (x, y, z) = cr.local(p);
                    if z.abs() < 1e-6 * mesh.h && (x - cr.a).abs() < cr.size { lo = lo.min(y); hi = hi.max(y); }
                }
            }
            if lo < hi { (lo, hi) } else { (0.0, 0.0) }
        };
        let length = cr.front_length(span);
        let count = model_count(model.job.bcs.get(cr.bc), cr, length);
        let seg = length / count as f64;
        // Front points in the body: a node of the body on the plane near them (a crack on a symmetry
        // plane runs out of the model).
        let cell = cr.size;
        let key = |p: V3| ((p[0] / cell).floor() as i64, (p[1] / cell).floor() as i64, (p[2] / cell).floor() as i64);
        let mut grid: std::collections::HashMap<(i64, i64, i64), Vec<V3>> = std::collections::HashMap::new();
        for el in model.solid_elements() {
            if mesh.elem_region(el) != region { continue; }
            for k in mesh.corners(el) {
                let p = mesh.nodes[k as usize];
                if cr.local(p).2.abs() < 1e-6 * mesh.h { grid.entry(key(p)).or_default().push(p); }
            }
        }
        let in_body = |p: V3| {
            let (i, j, k) = key(p);
            (-1..=1).any(|a| (-1..=1).any(|b| (-1..=1).any(|c| grid.get(&(i + a, j + b, k + c)).map_or(false, |v| v.iter().any(|q| norm(sub(*q, p)) < 0.75 * cell)))))
        };
        let front: Vec<(V3, V3, V3)> = cr.front(count, span).into_iter().filter(|f| in_body(f.0)).collect();
        // A fine polyline of the front with each point's share of its length (for ∫ q ds).
        let fine: Vec<(V3, f64)> = {
            let pts: Vec<V3> = cr.front(400, span).into_iter().map(|f| f.0).collect();
            let m = pts.len();
            let closed = cr.shape == Shape::Penny;
            (0..m).map(|k| {
                let prev = if k > 0 { pts[k - 1] } else if closed { pts[m - 1] } else { pts[k] };
                let next = if k + 1 < m { pts[k + 1] } else if closed { pts[0] } else { pts[k] };
                let ds = 0.5 * norm(sub(next, prev)) * if (k == 0 || k + 1 == m) && !closed { 2.0 } else { 1.0 };
                (pts[k], if in_body(pts[k]) { ds } else { 0.0 })
            }).collect()
        };
        // Domain: a tube of radius r around the front (three elements, at most half the crack).
        let small = if cr.shape == Shape::SemiElliptical { cr.a.min(cr.c) } else { cr.a };
        let rdom = (3.0 * cr.size).min(0.5 * small);
        // Each point's share of the front: at least two elements long (a narrower q is not resolved).
        let hw = seg.max(2.0 * cr.size);
        let mut points = Vec::new();
        for (p0, e1, e3) in &front {
            let e2 = cr.n;
            // q: 1 at the front point, falling to 0 at the tube's wall and at the neighbouring points.
            let q = |p: V3| {
                let v = sub(p, *p0);
                let s = dot(v, *e3);
                let rho = (dot(v, *e1).powi(2) + dot(v, e2).powi(2)).sqrt();
                (1.0 - rho / rdom).max(0.0) * (1.0 - s.abs() / hw).max(0.0)
            };
            let mut jint = 0.0;
            for el in model.solid_elements() {
                if mesh.elem_region(el) != region { continue; }
                let conn = mesh.element(el);
                let qn: Vec<f64> = conn.iter().map(|&k| q(mesh.nodes[k as usize])).collect();
                if qn.iter().all(|v| *v == 0.0) { continue; }
                let x: Vec<V3> = conn.iter().map(|&k| model.x[k as usize]).collect();
                let gps = fem::points(&x, fem::stiffness_degree(conn.len()))?;
                let ue: Vec<f64> = conn.iter().flat_map(|&k| [u[3 * k as usize], u[3 * k as usize + 1], u[3 * k as usize + 2]]).collect();
                let e1s = *e1;
                for gp in &gps {
                    // ∇u (H[i][j] = ∂u_i/∂x_j), ∇q, the stress and strain energy density.
                    let mut hg = [[0.0; 3]; 3];
                    let mut gq = [0.0; 3];
                    for (a, dn) in gp.dn.iter().enumerate() {
                        for i in 0..3 { for j in 0..3 { hg[i][j] += ue[3 * a + i] * dn[j]; } }
                        for j in 0..3 { gq[j] += qn[a] * dn[j]; }
                    }
                    let eps = [hg[0][0], hg[1][1], hg[2][2], hg[0][1] + hg[1][0], hg[1][2] + hg[2][1], hg[2][0] + hg[0][2]];
                    let mut s6 = [0.0; 6];
                    for i in 0..6 { for j in 0..6 { s6[i] += dmat[i][j] * eps[j]; } }
                    let w = 0.5 * (0..6).map(|i| s6[i] * eps[i]).sum::<f64>();
                    let sg = [[s6[0], s6[3], s6[5]], [s6[3], s6[1], s6[4]], [s6[5], s6[4], s6[2]]];
                    // ∂u/∂x₁ along the extension direction (x in SI; q's gradient is per metre).
                    let du1: V3 = [0, 1, 2].map(|i| (0..3).map(|j| hg[i][j] * e1s[j]).sum::<f64>());
                    let mut term = 0.0;
                    for k in 0..3 { for j in 0..3 { term += sg[k][j] * du1[j] * gq[k]; } }
                    term -= w * dot(gq, e1s);
                    jint += term * gp.w;
                }
            }
            // ∫ q ds along the front (model units → m): the hat cut short where the front leaves the body.
            let qlen: f64 = fine.iter().map(|(p, ds)| q(*p) * ds).sum();
            let jv = jint / (qlen.max(1e-12 * seg) * unit);
            // Crack face openings behind the front point: KI, KII, KIII (plane strain).
            let (mut s1, mut s2, mut s3) = (Vec::new(), Vec::new(), Vec::new());
            for &(a, b) in &pairs {
                let v = sub(mesh.nodes[a as usize], *p0);
                let r = -dot(v, *e1);
                if dot(v, *e3).abs() > 0.5 * hw || r <= 0.05 * cr.size || r > rdom { continue; }
                let du = [0, 1, 2].map(|c| u[3 * b as usize + c] - u[3 * a as usize + c]);
                let f = (2.0 * std::f64::consts::PI / (r * unit)).sqrt();
                let r_si = r * unit;
                s1.push((r_si, e / (8.0 * (1.0 - nu * nu)) * dot(du, cr.n) * f));
                s2.push((r_si, e / (8.0 * (1.0 - nu * nu)) * dot(du, *e1) * f));
                s3.push((r_si, e / (8.0 * (1.0 + nu)) * dot(du, *e3) * f));
            }
            let kj = (jv.max(0.0) * e / (1.0 - nu * nu)).sqrt();
            // The openings give the modes' shares, J their size: J = (1 − ν²)(KI² + KII²)/E + (1 + ν) KIII²/E.
            let (k1, k2, k3) = (intercept(&s1), intercept(&s2), intercept(&s3));
            let ks = match (k1, k2, k3) {
                (Some(a), Some(b), Some(c)) => {
                    let jd = (1.0 - nu * nu) * (a * a + b * b) / e + (1.0 + nu) * c * c / e;
                    let f = if jd > 0.0 && jv > 0.0 { (jv / jd).sqrt() } else { 1.0 };
                    json!([a * f, b * f, c * f])
                }
                _ => json!([null, null, null]),
            };
            points.push(json!({ "point": p0, "j": jv, "kj": kj, "k1": ks[0], "k2": ks[1], "k3": ks[2] }));
        }
        let pick = |k: &str| points.iter().filter_map(|p| p[k].as_f64()).fold(f64::NEG_INFINITY, f64::max);
        let id = model.job.bcs[cr.bc].get("id").cloned().unwrap_or(Value::Null);
        list.push(json!({ "id": id, "points": points, "domainRadius": rdom, "maxJ": pick("j"), "maxK1": pick("k1"), "maxKj": pick("kj"), "faceNodes": pairs.len() }));
    }
    out.set("fracture", Value::Array(list));
    Ok(())
}

/// The number of front points: given, or about one per two elements along the front (3 to 25).
fn model_count(bc: Option<&Value>, cr: &Crack, length: f64) -> usize {
    let given = bc.map(|b| num(b, "frontPoints", 0.0)).unwrap_or(0.0);
    if given >= 1.0 { return (given as usize).min(100); }
    ((length / (2.0 * cr.size)).round() as usize).clamp(3, 25)
}


#[cfg(test)]
mod tests {
    use crate::out::decode;
    use crate::run_job_json;

    /// Half a centre-cracked plate (half width 40, height 2 × 60, 4 thick, plane strain) pulled by σ at
    /// its ends: the crack runs from the symmetry plane x = 0 to x = a on the plane y = 0.
    fn cct(a: f64, shape: &str, extra: &str) -> serde_json::Value {
        let sigma = 100e6;
        let job = format!(r#"{{ "analysis": "static", "unit": 0.001,
          "bodies": [{{ "id": "p", "material": "steel", "shape": {{ "type": "box", "size": [40, 120, 4], "placement": {{ "position": [20, 0, 2] }} }} }}],
          "mesh": {{ "size": 4, "order": 2 }},
          "bcs": [
            {{ "type": "symmetry", "faces": [{{ "body": "p", "c": [0, 0, 2], "n": [-1, 0, 0], "a": 480 }}] }},
            {{ "type": "symmetry", "faces": [{{ "body": "p", "c": [20, 0, 0], "n": [0, 0, -1], "a": 4800 }}, {{ "body": "p", "c": [20, 0, 4], "n": [0, 0, 1], "a": 4800 }}] }},
            {{ "type": "symmetry", "faces": [{{ "body": "p", "c": [20, -60, 2], "n": [0, -1, 0], "a": 160 }}] }},
            {{ "type": "pressure", "value": {}, "faces": [{{ "body": "p", "c": [20, 60, 2], "n": [0, 1, 0], "a": 160 }}] }},
            {{ "id": "crack", "type": "crack", "bodies": ["p"], "shape": "{shape}", "origin": [0, 0, 2], "normal": [0, 1, 0], "direction": [1, 0, 0], "depth": {a}, "meshSize": 1 {extra} }} ],
          "settings": {{}} }}"#, -sigma);
        decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0
    }

    #[test]
    fn a_centre_crack_has_the_handbook_stress_intensity() {
        let a = 10.0;
        let v = cct(a, "straight", "");
        let f = &v["fracture"][0];
        // K = σ √(πa) √(sec(πa / 2W)) (Feddersen), W the half width.
        let k = 100e6 * (std::f64::consts::PI * a * 1e-3).sqrt() * (1.0 / (std::f64::consts::PI * a / 80.0).cos()).sqrt();
        let pts = f["points"].as_array().unwrap();
        assert!(pts.len() >= 3, "{f}");
        for p in pts {
            let kj = p["kj"].as_f64().unwrap();
            let k1 = p["k1"].as_f64().unwrap();
            assert!((kj - k).abs() / k < 0.03, "K from J {kj} vs {k}");
            assert!((k1 - k).abs() / k < 0.03, "KI {k1} vs {k}");
            assert!(p["k2"].as_f64().unwrap().abs() < 0.03 * k && p["k3"].as_f64().unwrap().abs() < 0.03 * k, "{p}");
            // J = K² (1 − ν²) / E.
            let j = p["j"].as_f64().unwrap();
            let jk = k * k * (1.0 - 0.3f64.powi(2)) / 200e9;
            assert!((j - jk).abs() / jk < 0.06, "J {j} vs {jk}");
        }
    }

    #[test]
    fn a_penny_crack_in_a_block_matches_the_infinite_body() {
        // A quarter of a block (symmetry on x = 0 and y = 0) with a penny crack of radius 5 on z = 0,
        // pulled along z: K = 2σ √(a / π) all round.
        let (a, sigma) = (5.0, 100e6);
        let job = format!(r#"{{ "analysis": "static", "unit": 0.001,
          "bodies": [{{ "id": "b", "material": "steel", "shape": {{ "type": "box", "size": [20, 20, 40], "placement": {{ "position": [10, 10, 0] }} }} }}],
          "mesh": {{ "size": 4, "order": 2 }},
          "bcs": [
            {{ "type": "symmetry", "faces": [{{ "body": "b", "c": [0, 10, 0], "n": [-1, 0, 0], "a": 800 }}] }},
            {{ "type": "symmetry", "faces": [{{ "body": "b", "c": [10, 0, 0], "n": [0, -1, 0], "a": 800 }}] }},
            {{ "type": "symmetry", "faces": [{{ "body": "b", "c": [10, 10, -20], "n": [0, 0, -1], "a": 400 }}] }},
            {{ "type": "pressure", "value": {}, "faces": [{{ "body": "b", "c": [10, 10, 20], "n": [0, 0, 1], "a": 400 }}] }},
            {{ "id": "c", "type": "crack", "bodies": ["b"], "shape": "penny", "origin": [0, 0, 0], "normal": [0, 0, 1], "depth": {a}, "meshSize": 1, "frontPoints": 12 }} ],
          "settings": {{}} }}"#, -sigma);
        let v = decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0;
        let pts = v["fracture"][0]["points"].as_array().unwrap();
        // A quarter of the twelve front points lies in the model.
        assert_eq!(pts.len(), 3, "{}", v["fracture"]);
        let k = 2.0 * sigma * (a * 1e-3 / std::f64::consts::PI).sqrt();
        for p in pts {
            let k1 = p["k1"].as_f64().unwrap();
            assert!((k1 - k).abs() / k < 0.04, "KI {k1} vs {k} at {}", p["point"]);
        }
    }

    #[test]
    fn a_crack_at_an_angle_to_the_mesh_grid_gives_the_same_stress_intensity() {
        // The centre-cracked plate of the first test turned 30° about z: the crack plane now cuts the
        // grid, so the nodes nearest it move onto it.
        let (c, s) = (30f64.to_radians().cos(), 30f64.to_radians().sin());
        let r = |x: f64, y: f64| [x * c - y * s, x * s + y * c];
        let f = |x: f64, y: f64, z: f64, nx: f64, ny: f64, nz: f64, a: f64| {
            let (p, n) = (r(x, y), r(nx, ny));
            format!(r#"{{ "body": "p", "c": [{}, {}, {z}], "n": [{}, {}, {nz}], "a": {a} }}"#, p[0], p[1], n[0], n[1])
        };
        let mid = r(20.0, 0.0);
        let (nn, dd) = (r(0.0, 1.0), r(1.0, 0.0));
        let job = format!(r#"{{ "analysis": "static", "unit": 0.001,
          "bodies": [{{ "id": "p", "material": "steel", "shape": {{ "type": "box", "size": [40, 120, 4], "placement": {{ "position": [{}, {}, 2], "rotation": [0, 0, 30] }} }} }}],
          "mesh": {{ "size": 4, "order": 2 }},
          "bcs": [
            {{ "type": "symmetry", "faces": [{}] }},
            {{ "type": "symmetry", "faces": [{}, {}] }},
            {{ "type": "symmetry", "faces": [{}] }},
            {{ "type": "pressure", "value": -100e6, "faces": [{}] }},
            {{ "id": "crack", "type": "crack", "bodies": ["p"], "shape": "straight", "origin": [0, 0, 2], "normal": [{}, {}, 0], "direction": [{}, {}, 0], "depth": 10, "meshSize": 1 }} ],
          "settings": {{}} }}"#, mid[0], mid[1],
            f(0.0, 0.0, 2.0, -1.0, 0.0, 0.0, 480.0), f(20.0, 0.0, 0.0, 0.0, 0.0, -1.0, 4800.0), f(20.0, 0.0, 4.0, 0.0, 0.0, 1.0, 4800.0),
            f(20.0, -60.0, 2.0, 0.0, -1.0, 0.0, 160.0), f(20.0, 60.0, 2.0, 0.0, 1.0, 0.0, 160.0), nn[0], nn[1], dd[0], dd[1]);
        let v = decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0;
        let k = 100e6 * (std::f64::consts::PI * 10.0 * 1e-3).sqrt() * (1.0 / (std::f64::consts::PI * 10.0 / 80.0).cos()).sqrt();
        let pts = v["fracture"][0]["points"].as_array().unwrap();
        assert!(!pts.is_empty());
        for p in pts {
            let k1 = p["k1"].as_f64().unwrap();
            assert!((k1 - k).abs() / k < 0.05, "KI {k1} vs {k} ({})", v["fracture"]);
        }
    }

    #[test]
    fn a_surface_crack_matches_newman_and_raju_at_its_deepest_point() {
        // A semicircular surface crack (a = c = 5) from the top of a block 80 × 2·20 × 20 pulled along x;
        // half the block (symmetry on y = 0). Newman–Raju, a/c = 1, a/t = 0.25, c/b = 0.25, φ = 90°.
        let sigma = 100e6;
        let job = format!(r#"{{ "analysis": "static", "unit": 0.001,
          "bodies": [{{ "id": "b", "material": "steel", "shape": {{ "type": "box", "size": [80, 20, 20], "placement": {{ "position": [0, 10, -10] }} }} }}],
          "mesh": {{ "size": 5, "order": 2 }},
          "bcs": [
            {{ "type": "symmetry", "faces": [{{ "body": "b", "c": [0, 0, -10], "n": [0, -1, 0], "a": 1600 }}] }},
            {{ "type": "displacement", "x": 0, "z": 0, "faces": [{{ "body": "b", "c": [-40, 10, -10], "n": [-1, 0, 0], "a": 400 }}] }},
            {{ "type": "pressure", "value": {}, "faces": [{{ "body": "b", "c": [40, 10, -10], "n": [1, 0, 0], "a": 400 }}] }},
            {{ "id": "c", "type": "crack", "bodies": ["b"], "shape": "semiElliptical", "origin": [0, 0, 0], "normal": [1, 0, 0], "direction": [0, 0, -1], "depth": 5, "halfLength": 5, "meshSize": 1, "frontPoints": 7 }} ],
          "settings": {{}} }}"#, -sigma);
        let v = decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0;
        for fp in ["6", "13"] { let w = decode(&run_job_json(&job.replace(r#""frontPoints": 7"#, &format!(r#""frontPoints": {fp}"#)), &mut |_, _| true).unwrap()).unwrap().0; for p in w["fracture"][0]["points"].as_array().unwrap() { eprintln!("fp {fp} y {:.2} z {:.2} k1 {:.4e} j {:.1}", p["point"][1].as_f64().unwrap(), p["point"][2].as_f64().unwrap(), p["k1"].as_f64().unwrap(), p["j"].as_f64().unwrap()); } }
        for p in v["fracture"][0]["points"].as_array().unwrap() { eprintln!("fp 7 y {:.2} z {:.2} k1 {:.4e} j {:.1}", p["point"][1].as_f64().unwrap(), p["point"][2].as_f64().unwrap(), p["k1"].as_f64().unwrap(), p["j"].as_f64().unwrap()); }
        let pts = v["fracture"][0]["points"].as_array().unwrap();
        // The deepest point (θ = 90°, on the symmetry plane).
        let deep = pts.iter().find(|p| p["point"][1].as_f64().unwrap().abs() < 1e-9).expect("the deepest point");
        let (m, fw, q) = (1.04 + 0.2017 * 0.25f64.powi(2) - 0.106 * 0.25f64.powi(4), (1.0 / (std::f64::consts::PI * 5.0 / 40.0 * 0.5).cos()).sqrt(), 1.0 + 1.464);
        let k = sigma * (std::f64::consts::PI * 5e-3 / q).sqrt() * m * fw;
        let k1 = deep["k1"].as_f64().unwrap();
        assert!((k1 - k).abs() / k < 0.06, "KI {k1} vs Newman–Raju {k}: {}", v["fracture"]);
    }
}
