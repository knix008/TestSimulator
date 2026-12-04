//! Magnetostatics with first-order edge (Whitney/Nédélec) elements on the corner tetrahedra:
//! ∇ × (ν ∇ × A) = J + ∇ × (ν Br), A × n = 0 on the enclosure (flux parallel), a small mass term
//! as gauge. Coils (loop or straight) give J, permanent magnets their remanence. Results: B, H,
//! energy, inductance, and the force on each body (Maxwell stress on the air layer around it).

use crate::geom::{self, cross, dot, V3};
use crate::model::{enabled, kind, num, vec3, Model};
use crate::mesh::NONE;
use crate::out::Out;
use crate::sparse::{cocg_pre, pcg, Csr, Pre, C64};
use crate::Ctx;
use serde_json::{json, Value};
use std::collections::HashMap;

pub const MU0: f64 = 4.0e-7 * std::f64::consts::PI;
const EDGES: [(usize, usize); 6] = crate::mesh::TET10_EDGES;

struct Source { j: Vec<V3>, br: Vec<V3>, coil_current: f64 }

fn grads(x: &[V3; 4]) -> Option<([V3; 4], f64)> {
    let gp = crate::fem::point(x, &[0.25; 4], 1.0).ok()?;
    let v = gp.w / 1.0 * (1.0 / 6.0) * 6.0 / 6.0;
    let _ = v;
    let vol = crate::mesh::volume(x[0], x[1], x[2], x[3]);
    Some(([gp.dn[0], gp.dn[1], gp.dn[2], gp.dn[3]], vol))
}

fn sources(model: &Model) -> Source {
    let mesh = &model.mesh;
    let ne = mesh.tets.len();
    let mut j = vec![[0.0; 3]; ne];
    let mut br = vec![[0.0; 3]; ne];
    let mut coil_current: f64 = 0.0;
    let centroid = |e: usize| -> V3 { let t = mesh.tets[e]; let mut c = [0.0; 3]; for &n in &t { for k in 0..3 { c[k] += model.x[n as usize][k] / 4.0; } } c };
    let vol = |e: usize| -> f64 { let t = mesh.tets[e]; crate::mesh::volume(model.x[t[0] as usize], model.x[t[1] as usize], model.x[t[2] as usize], model.x[t[3] as usize]) };
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        let bodies = model.bodies_of(bc);
        let elems: Vec<usize> = (0..ne).filter(|&e| bodies.contains(&mesh.region[e])).collect();
        if elems.is_empty() { continue; }
        match kind(bc) {
            "coil" => {
                let current = num(bc, "current", 1.0);
                let turns = num(bc, "turns", 1.0);
                coil_current = coil_current.max(current.abs());
                let v_tot: f64 = elems.iter().map(|&e| vol(e)).sum();
                let mut c = [0.0; 3];
                for &e in &elems { let p = centroid(e); let w = vol(e); for k in 0..3 { c[k] += p[k] * w / v_tot; } }
                if let Some(cc) = vec3(bc, "center") { c = geom::scale(cc, model.unit()); }
                if bc.get("kind").and_then(|v| v.as_str()) == Some("straight") {
                    let d = geom::normalize(vec3(bc, "direction").unwrap_or([0.0, 0.0, 1.0]));
                    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
                    for &e in &elems { for &n in &mesh.tets[e] { let s = dot(model.x[n as usize], d); lo = lo.min(s); hi = hi.max(s); } }
                    let area = v_tot / (hi - lo).max(1e-12);
                    for &e in &elems { j[e] = geom::scale(d, turns * current / area); }
                } else {
                    let axis = geom::normalize(vec3(bc, "axis").unwrap_or([0.0, 0.0, 1.0]));
                    // Mean radius (volume weighted) → cross-section A = V / (2π r̄).
                    let radius = |p: V3| { let d = geom::sub(p, c); geom::norm(geom::sub(d, geom::scale(axis, dot(d, axis)))) };
                    let rbar: f64 = elems.iter().map(|&e| radius(centroid(e)) * vol(e)).sum::<f64>() / v_tot;
                    let area = v_tot / (2.0 * std::f64::consts::PI * rbar.max(1e-12));
                    let jm = turns * current / area;
                    for &e in &elems {
                        let d = geom::sub(centroid(e), c);
                        let t = geom::normalize(cross(axis, d));
                        j[e] = geom::scale(t, jm);
                    }
                }
            }
            "magnet" => {
                let b = num(bc, "remanence", 1.2);
                let d = geom::normalize(vec3(bc, "direction").unwrap_or([0.0, 0.0, 1.0]));
                for &e in &elems { br[e] = geom::scale(d, b); }
            }
            _ => {}
        }
    }
    Source { j, br, coil_current }
}

/// A B-H curve ([H A/m, B T] points, B rising; (0, 0) added) as knots (B, H) with monotone cubic
/// (Fritsch–Carlson) slopes dH/dB: smooth, so Newton keeps converging fast, and never overshoots.
fn bh_knots(c: &[[f64; 2]]) -> (Vec<[f64; 2]>, Vec<f64>) {
    let mut k: Vec<[f64; 2]> = vec![[0.0, 0.0]];
    for p in c { if p[1] > k.last().unwrap()[0] && p[0] >= k.last().unwrap()[1] { k.push([p[1], p[0]]); } }
    let n = k.len();
    let d: Vec<f64> = (0..n - 1).map(|i| (k[i + 1][1] - k[i][1]) / (k[i + 1][0] - k[i][0])).collect();
    let mut m = vec![0.0; n];
    if n >= 2 {
        m[0] = d[0];
        m[n - 1] = d[n - 2];
        for i in 1..n - 1 { m[i] = if d[i - 1] * d[i] <= 0.0 { 0.0 } else { 2.0 / (1.0 / d[i - 1] + 1.0 / d[i]) }; }
        for i in 0..n - 1 {
            if d[i] == 0.0 { m[i] = 0.0; m[i + 1] = 0.0; continue; }
            let (a, b) = (m[i] / d[i], m[i + 1] / d[i]);
            let s = a * a + b * b;
            if s > 9.0 { let t = 3.0 / s.sqrt(); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
        }
    }
    (k, m)
}

/// H and dH/dB at B on the curve; beyond the last point H rises with the slope of vacuum.
fn bh_eval(c: &[[f64; 2]], b: f64) -> (f64, f64) {
    let b = b.abs();
    let (k, m) = bh_knots(c);
    let n = k.len();
    if n < 2 { return (b / MU0, 1.0 / MU0); }
    if b >= k[n - 1][0] { return (k[n - 1][1] + (b - k[n - 1][0]) / MU0, 1.0 / MU0); }
    let i = (0..n - 1).find(|&i| b <= k[i + 1][0]).unwrap_or(n - 2);
    let hseg = k[i + 1][0] - k[i][0];
    let t = (b - k[i][0]) / hseg;
    let (t2, t3) = (t * t, t * t * t);
    let h = (2.0 * t3 - 3.0 * t2 + 1.0) * k[i][1] + (t3 - 2.0 * t2 + t) * hseg * m[i] + (-2.0 * t3 + 3.0 * t2) * k[i + 1][1] + (t3 - t2) * hseg * m[i + 1];
    let dh = ((6.0 * t2 - 6.0 * t) * k[i][1] + (3.0 * t2 - 4.0 * t + 1.0) * hseg * m[i] + (-6.0 * t2 + 6.0 * t) * k[i + 1][1] + (3.0 * t2 - 2.0 * t) * hseg * m[i + 1]) / hseg;
    (h, dh)
}

pub fn bh_h(c: &[[f64; 2]], b: f64) -> f64 { bh_eval(c, b).0 }

/// B at field strength H on a B-H curve (its inverse: H(B) rises monotonically).
pub fn bh_b(c: &[[f64; 2]], h: f64) -> f64 {
    let h = h.abs();
    let mut hi = 1.0;
    while bh_h(c, hi) < h && hi < 1e4 { hi *= 2.0; }
    let mut lo = 0.0;
    for _ in 0..60 { let mid = 0.5 * (lo + hi); if bh_h(c, mid) < h { lo = mid; } else { hi = mid; } }
    0.5 * (lo + hi)
}

/// dH/dB on the curve.
pub fn bh_slope(c: &[[f64; 2]], b: f64) -> f64 { bh_eval(c, b).1 }

/// Energy density ∫₀^B H dB (Simpson per piece: exact for the cubic pieces and the straight end).
pub fn bh_energy(c: &[[f64; 2]], b: f64) -> f64 {
    let b = b.abs();
    let (k, _) = bh_knots(c);
    let mut edges: Vec<f64> = k.iter().map(|p| p[0]).filter(|&x| x < b).collect();
    edges.push(b);
    edges.windows(2).map(|w| (w[1] - w[0]) / 6.0 * (bh_h(c, w[0]) + 4.0 * bh_h(c, (w[0] + w[1]) / 2.0) + bh_h(c, w[1]))).sum()
}

pub fn bh_nu(c: &[[f64; 2]], b: f64) -> f64 {
    let b = b.abs();
    if b < 1e-9 {
        return bh_slope(c, 0.0);
    }
    (bh_h(c, b) / b).max(1e-6)
}

/// Boundary triangles on the planes of the domain's bounding box (the enclosure walls); not the faces of
/// a small void the mesher may leave where a body meets a wall.
fn outer_walls(model: &Model) -> Vec<bool> {
    let mesh = &model.mesh;
    let (mut lo, mut hi) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for t in &mesh.tets { for &n in t { let p = model.x[n as usize]; for q in 0..3 { lo[q] = lo[q].min(p[q]); hi[q] = hi[q].max(p[q]); } } }
    let tol = 1e-9 * (0..3).map(|q| hi[q] - lo[q]).fold(0.0, f64::max);
    mesh.tris.iter().enumerate().map(|(ti, tri)| mesh.tri_other[ti] == NONE && (0..3).any(|q| [lo[q], hi[q]].iter().any(|&w| tri.iter().all(|&n| (model.x[n as usize][q] - w).abs() <= tol)))).collect()
}

/// The coil current made divergence-free on the mesh: J' = J − ∇φ with ∫ (J − ∇φ)·∇ψ = 0 for every nodal ψ
/// off the outer walls (where current may leave). Element-wise constant J on a faceted conductor has
/// spurious sources on its surface; with the small gauge term those would swamp B.
fn divergence_free(model: &Model, j: &[V3]) -> Result<Vec<V3>, String> {
    let mesh = &model.mesh;
    let ne = mesh.tets.len();
    if j.iter().all(|v| *v == [0.0; 3]) { return Ok(j.to_vec()); }
    let nn = mesh.nnodes();
    let on_wall = outer_walls(model);
    let mut fixed = vec![true; nn];
    for t in &mesh.tets { for &n in t { fixed[n as usize] = false; } }
    for (ti, tri) in mesh.tris.iter().enumerate() { if on_wall[ti] { for &n in tri { fixed[n as usize] = true; } } }
    let mut rows: Vec<Vec<u32>> = (0..nn as u32).map(|i| vec![i]).collect();
    for t in &mesh.tets { for &a in t { for &b in t { rows[a as usize].push(b); } } }
    for r in rows.iter_mut() { r.sort_unstable(); r.dedup(); }
    let mut l = Csr::from_rows(rows);
    let mut b = vec![0.0; nn];
    let mut gs = Vec::with_capacity(ne);
    for e in 0..ne {
        let t = mesh.tets[e];
        let x = [model.x[t[0] as usize], model.x[t[1] as usize], model.x[t[2] as usize], model.x[t[3] as usize]];
        let (g, vol) = grads(&x).ok_or("mesh.degenerate")?;
        let mut ke = [0.0; 16];
        for p in 0..4 { for q in 0..4 { ke[p * 4 + q] = vol * dot(g[p], g[q]); } b[t[p] as usize] += vol * dot(j[e], g[p]); }
        l.add_element(&t.iter().map(|&n| n as usize).collect::<Vec<_>>(), &ke);
        gs.push(g);
    }
    let zero = vec![0.0; nn];
    l.constrain(&fixed, &zero, &mut b);
    let pre = Pre::new(&l);
    let mut phi = vec![0.0; nn];
    pcg(&l, &b, &mut phi, &pre, 1e-10, 20000, None)?;
    Ok((0..ne).map(|e| {
        let t = mesh.tets[e];
        let mut v = j[e];
        for p in 0..4 { for q in 0..3 { v[q] -= phi[t[p] as usize] * gs[e][p][q]; } }
        v
    }).collect())
}

/// The element mass of the six edge functions, ∫ wₐ·w_b (signed by the global edge directions).
fn edge_mass(g: &[V3; 4], vol: f64, ee: &[(u32, f64); 6]) -> [f64; 36] {
    let lam = |p: usize, q: usize| vol / 20.0 * if p == q { 2.0 } else { 1.0 };
    let mut me = [0.0; 36];
    for (a, &(i, j)) in EDGES.iter().enumerate() {
        for (b, &(p, q)) in EDGES.iter().enumerate() {
            me[a * 6 + b] = ee[a].1 * ee[b].1 * (lam(i, p) * dot(g[j], g[q]) - lam(i, q) * dot(g[j], g[p]) - lam(j, p) * dot(g[i], g[q]) + lam(j, q) * dot(g[i], g[p]));
        }
    }
    me
}

/// Auxiliary-space (Hiptmair–Xu) preconditioner of an SPD edge system A: IC(0) on the edges plus two
/// corrections solved in nodal spaces — the gradients of nodal scalars (G, the near-kernel of curl that
/// IC(0) barely reduces) and nodal vector fields interpolated onto the edges (Π, the smooth fields that
/// large ν contrasts such as iron in air leave behind) — with the two-level mesh preconditioner on
/// Gᵀ A G and Πᵀ A Π. Additive, so symmetric (for CG and COCG alike). (Multiplicative — smooth, correct,
/// smooth — halved the iterations in some models but broke down in others: IC(0) of the nearly singular
/// curl-curl matrix is no convergent smoother.)
struct AuxPre {
    smoother: Pre,
    /// Edge: its lower and higher node and the vector between them.
    edges: Vec<(u32, u32, V3)>,
    fixed: Vec<bool>,
    nn: usize,
    scalar: Box<dyn crate::sparse::Precond>,
    vector: Box<dyn crate::sparse::Precond>,
}

impl AuxPre {
    fn new(sys: &EdgeSys, model: &Model, a: &Csr) -> AuxPre {
        let mesh = &model.mesh;
        let nn = mesh.ncorner;
        let mut edges = vec![(0u32, 0u32, [0.0; 3]); sys.nedge];
        for (e, t) in mesh.tets.iter().enumerate() {
            for (k, &(i, j)) in EDGES.iter().enumerate() {
                let (na, nb) = (t[i].min(t[j]), t[i].max(t[j]));
                edges[sys.elem_edges[e][k].0 as usize] = (na, nb, geom::sub(model.x[nb as usize], model.x[na as usize]));
            }
        }
        let fixed = sys.fixed.clone();
        let mut s = Csr::pattern(nn, 1, &mut mesh.tets.iter().map(|t| t.to_vec()));
        let mut v = Csr::pattern(nn, 3, &mut mesh.tets.iter().map(|t| t.to_vec()));
        // Gᵀ A G and Πᵀ A Π, row by row of A (a row's entries gathered before they go in).
        let mut srow: Vec<(usize, f64)> = Vec::new();
        let mut vrow: Vec<(usize, [f64; 9])> = Vec::new();
        for i in 0..a.n {
            if fixed[i] { continue; }
            let (ia, ib, ti) = edges[i];
            let (ia, ib) = (ia as usize, ib as usize);
            srow.clear();
            vrow.clear();
            for k in a.rowptr[i]..a.rowptr[i + 1] {
                let j = a.col[k] as usize;
                if fixed[j] || a.val[k] == 0.0 { continue; }
                let val = a.val[k];
                let (ja, jb, tj) = edges[j];
                srow.push((jb as usize, val));
                srow.push((ja as usize, -val));
                for nj in [ja as usize, jb as usize] {
                    let at = match vrow.iter().position(|x| x.0 == nj) { Some(p) => p, None => { vrow.push((nj, [0.0; 9])); vrow.len() - 1 } };
                    let blk = &mut vrow[at].1;
                    for c in 0..3 { for d in 0..3 { blk[c * 3 + d] += 0.25 * ti[c] * tj[d] * val; } }
                }
            }
            for &(nj, val) in &srow { s.add(ib, nj, val); s.add(ia, nj, -val); }
            // A node's three columns sit side by side in each of its rows.
            for &(nj, blk) in &vrow {
                for ni in [ia, ib] { for c in 0..3 { if let Some(k) = v.find(3 * ni + c, 3 * nj) { for d in 0..3 { v.val[k + d] += blk[c * 3 + d]; } } } }
            }
        }
        // Nodes with every edge fixed (on the walls) keep a unit diagonal.
        for m in [&mut s, &mut v] {
            let d = m.diag();
            let dmax = d.iter().cloned().fold(0.0, f64::max).max(1e-300);
            for (i, x) in d.iter().enumerate() { if *x <= 1e-14 * dmax { m.add(i, i, dmax); } }
        }
        let xs: Vec<V3> = model.x[..nn].to_vec();
        AuxPre { smoother: Pre::new(a), edges, fixed, nn, scalar: crate::sparse::precond(&s, &xs, 1), vector: crate::sparse::precond(&v, &xs, 3) }
    }
}

impl crate::sparse::Precond for AuxPre {
    fn apply(&self, r: &[f64], z: &mut [f64]) {
        self.smoother.apply(r, z);
        self.aux(r, z);
    }
}

impl AuxPre {
    /// Adds the corrections from the two nodal spaces for the residual r to z.
    fn aux(&self, r: &[f64], z: &mut [f64]) {
        let nn = self.nn;
        let (mut rs, mut rv) = (vec![0.0; nn], vec![0.0; 3 * nn]);
        for (e, &(a, b, t)) in self.edges.iter().enumerate() {
            if self.fixed[e] { continue; }
            let (a, b) = (a as usize, b as usize);
            rs[b] += r[e];
            rs[a] -= r[e];
            for c in 0..3 { let x = 0.5 * t[c] * r[e]; rv[3 * a + c] += x; rv[3 * b + c] += x; }
        }
        let (mut zs, mut zv) = (vec![0.0; nn], vec![0.0; 3 * nn]);
        self.scalar.apply(&rs, &mut zs);
        self.vector.apply(&rv, &mut zv);
        for (e, &(a, b, t)) in self.edges.iter().enumerate() {
            if self.fixed[e] { continue; }
            let (a, b) = (a as usize, b as usize);
            z[e] += zs[b] - zs[a] + 0.5 * (0..3).map(|c| t[c] * (zv[3 * a + c] + zv[3 * b + c])).sum::<f64>();
        }
    }
}

/// The edge-element (Whitney) system on the corner tetrahedra shared by the static, harmonic and
/// transient solvers: edges, curls, the edge mass, the walls, the loads and ν per element.
struct EdgeSys {
    ne: usize,
    nedge: usize,
    elem_edges: Vec<[(u32, f64); 6]>,
    /// Per element: the curls of its six edge functions (signed) and its volume.
    curls: Vec<([V3; 6], f64)>,
    grads: Vec<[V3; 4]>,
    pattern: Csr,
    m: Csr,
    fixed: Vec<bool>,
    src: Source,
    /// The coils' load at their given currents: f_coil·A = I Ψ (the flux linkage Ψ).
    f_coil: Vec<f64>,
    /// The magnets' load.
    f_mag: Vec<f64>,
    /// ν of the constant permeability per element.
    nu0: Vec<f64>,
    /// Elements following their material's B-H curve (nonlinear on; not magnets).
    curved: Vec<bool>,
    /// The small gauge shift ε M (from the initial stiffness).
    eps: f64,
}

struct Solved { sol: Vec<f64>, be: Vec<V3>, cg: usize, its: usize, converged: bool }

impl EdgeSys {
    fn build(model: &Model, ctx: &mut Ctx) -> Result<EdgeSys, String> {
        let mesh = &model.mesh;
        let ne = mesh.tets.len();
        let nb = model.bodies.len() as u32;
        let nu_of = |r: u32| -> f64 { if r < nb { 1.0 / (MU0 * model.mats[r as usize].permeability.max(1e-3)) } else { 1.0 / MU0 } };
        // Global edges, oriented from the lower node number.
        let mut edge_id: HashMap<(u32, u32), u32> = HashMap::new();
        let mut elem_edges: Vec<[(u32, f64); 6]> = Vec::with_capacity(ne);
        for t in &mesh.tets {
            let mut ee = [(0u32, 1.0); 6];
            for (s, &(a, b)) in EDGES.iter().enumerate() {
                let (na, nb2) = (t[a], t[b]);
                let next = edge_id.len() as u32;
                let id = *edge_id.entry((na.min(nb2), na.max(nb2))).or_insert(next);
                ee[s] = (id, if na < nb2 { 1.0 } else { -1.0 });
            }
            elem_edges.push(ee);
        }
        let nedge = edge_id.len();
        let src = sources(model);
        let j_free = divergence_free(model, &src.j)?;
        let mut rows: Vec<Vec<u32>> = vec![Vec::new(); nedge];
        for ee in &elem_edges { for a in ee { for b in ee { rows[a.0 as usize].push(b.0); } } }
        for r in rows.iter_mut() { r.sort_unstable(); r.dedup(); }
        let pattern = Csr::from_rows(rows);
        let mut m = pattern.same_pattern();
        let (mut f_coil, mut f_mag) = (vec![0.0; nedge], vec![0.0; nedge]);
        let mut curls: Vec<([V3; 6], f64)> = Vec::with_capacity(ne);
        let mut grads_all: Vec<[V3; 4]> = Vec::with_capacity(ne);
        for e in 0..ne {
            let t = mesh.tets[e];
            let x = [model.x[t[0] as usize], model.x[t[1] as usize], model.x[t[2] as usize], model.x[t[3] as usize]];
            let (g, vol) = grads(&x).ok_or("mesh.degenerate")?;
            let nu = nu_of(mesh.region[e]);
            let ee = elem_edges[e];
            let mut curl = [[0.0; 3]; 6];
            for (a, &(i, j)) in EDGES.iter().enumerate() { curl[a] = geom::scale(cross(g[i], g[j]), 2.0 * ee[a].1); }
            let dofs: Vec<usize> = ee.iter().map(|x| x.0 as usize).collect();
            m.add_element(&dofs, &edge_mass(&g, vol, &ee));
            for (a, &(i, j)) in EDGES.iter().enumerate() {
                // ∫ w·J = (V/4) J·(∇λj − ∇λi); ∫ ν Br·curl w = ν V Br·curl w.
                if j_free[e] != [0.0; 3] { f_coil[dofs[a]] += ee[a].1 * vol / 4.0 * dot(j_free[e], geom::sub(g[j], g[i])); }
                if src.br[e] != [0.0; 3] { f_mag[dofs[a]] += nu * vol * dot(src.br[e], curl[a]); }
            }
            curls.push((curl, vol));
            grads_all.push(g);
            if e % 5000 == 0 { ctx.step(e as f64 / ne as f64, "progress.assemble")?; }
        }
        let nonlinear = model.setting_b("nonlinear", true);
        let curved: Vec<bool> = (0..ne).map(|e| {
            let r = mesh.region[e];
            nonlinear && r < nb && src.br[e] == [0.0; 3] && model.mats[r as usize].bh.len() >= 2
        }).collect();
        let nu0: Vec<f64> = (0..ne).map(|e| nu_of(mesh.region[e])).collect();
        // Flux parallel on the outer walls, also where a body touches one (else its natural condition, H
        // tangential = 0, would apply there).
        let on_wall = outer_walls(model);
        let mut fixed = vec![false; nedge];
        for (ti, tri) in mesh.tris.iter().enumerate() {
            if on_wall[ti] {
                for (a, b) in [(tri[0], tri[1]), (tri[1], tri[2]), (tri[2], tri[0])] {
                    if let Some(&id) = edge_id.get(&(a.min(b), a.max(b))) { fixed[id as usize] = true; }
                }
            }
        }
        let mut sys = EdgeSys { ne, nedge, elem_edges, curls, grads: grads_all, pattern, m, fixed, src, f_coil, f_mag, nu0, curved, eps: 0.0 };
        let mut dk = 0.0;
        for e in 0..ne { let nu = sys.nu_at(model, e, 0.0).0; let (curl, vol) = &sys.curls[e]; for a in 0..6 { dk += nu * vol * dot(curl[a], curl[a]); } }
        let dm: f64 = sys.m.diag().iter().sum::<f64>();
        sys.eps = 1e-6 * dk / dm.max(1e-300);
        Ok(sys)
    }

    fn has_curves(&self) -> bool { self.curved.iter().any(|&c| c) }

    /// ν at flux density b and the Newton term (dH/dB − ν)/B².
    fn nu_at(&self, model: &Model, e: usize, b: f64) -> (f64, f64) {
        if !self.curved[e] { return (self.nu0[e], 0.0); }
        let c = &model.mats[model.mesh.region[e] as usize].bh;
        let nu = bh_nu(c, b);
        (nu, if b > 1e-6 { (bh_slope(c, b) - nu) / (b * b) } else { 0.0 })
    }

    fn dofs(&self, e: usize) -> [usize; 6] { let mut d = [0; 6]; for a in 0..6 { d[a] = self.elem_edges[e][a].0 as usize; } d }

    /// B = curl A in an element.
    fn elem_b(&self, sol: &[f64], e: usize) -> V3 {
        let mut b = [0.0; 3];
        for a in 0..6 { let c = geom::scale(self.curls[e].0[a], sol[self.elem_edges[e][a].0 as usize]); for q in 0..3 { b[q] += c[q]; } }
        b
    }

    /// A at the element's centroid: Σ xₐ sₐ (∇λⱼ − ∇λᵢ)/4.
    fn elem_a(&self, sol: &[f64], e: usize) -> V3 {
        let g = &self.grads[e];
        let mut a = [0.0; 3];
        for (k, &(i, j)) in EDGES.iter().enumerate() {
            let (id, s) = self.elem_edges[e][k];
            let w = geom::scale(geom::sub(g[j], g[i]), 0.25 * s * sol[id as usize]);
            for q in 0..3 { a[q] += w[q]; }
        }
        a
    }

    /// The curl-curl stiffness with a ν per element.
    fn stiffness(&self, nu: &[f64]) -> Csr {
        let mut k = self.pattern.same_pattern();
        for e in 0..self.ne {
            let (curl, vol) = &self.curls[e];
            let mut ke = [0.0; 36];
            for a in 0..6 { for c in 0..6 { ke[a * 6 + c] = nu[e] * vol * dot(curl[a], curl[c]); } }
            k.add_element(&self.dofs(e), &ke);
        }
        k
    }

    /// The edge mass weighted per element (σ for eddy currents).
    fn weighted_mass(&self, w: &[f64]) -> Csr {
        let mut m = self.pattern.same_pattern();
        for e in 0..self.ne {
            if w[e] == 0.0 { continue; }
            let mut me = edge_mass(&self.grads[e], self.curls[e].1, &self.elem_edges[e]);
            for v in me.iter_mut() { *v *= w[e]; }
            m.add_element(&self.dofs(e), &me);
        }
        m
    }

    /// Solves K(ν(B)) A + S A = f from `sol`: one linear solve, or Newton on the B-H curves with a line
    /// search (the energy functional is convex). Each inner solve only as exact as the outer residual
    /// needs (Eisenstat–Walker); done when the residual is small or B no longer moves.
    #[allow(clippy::too_many_arguments)]
    fn solve(&self, model: &Model, f: &[f64], s: Option<&Csr>, sol: Vec<f64>, max_iter: usize, ctx: &mut Ctx, from: f64, to: f64) -> Result<Solved, String> {
        self.solve_cached(model, f, s, sol, max_iter, ctx, from, to, &mut None)
    }

    /// As `solve`; a linear system keeps its matrix and preconditioner in `cache` for the next call (time
    /// steps with the same matrix).
    #[allow(clippy::too_many_arguments)]
    fn solve_cached(&self, model: &Model, f: &[f64], s: Option<&Csr>, mut sol: Vec<f64>, max_iter: usize, ctx: &mut Ctx, from: f64, to: f64, cache: &mut Option<(Csr, AuxPre)>) -> Result<Solved, String> {
        let (ne, nedge) = (self.ne, self.nedge);
        let nonlinear = self.has_curves();
        let max_iter = if nonlinear { max_iter.max(1) } else { 1 };
        let span = (to - from) / max_iter as f64;
        let mut be: Vec<V3> = (0..ne).map(|e| self.elem_b(&sol, e)).collect();
        // Residual f − K(ν(B)) A − S A off the walls (K A per element: ν V curl wₐ·B). Not the gauge shift
        // ε M A: it only regularises the tangent; in the residual it would put a gradient part that CG
        // resolves very slowly (and that does not change B).
        let residual = |sol: &[f64], be: &[V3]| -> (Vec<f64>, f64) {
            let mut r = f.to_vec();
            if let Some(s) = s { let sa = s.mul(sol); for i in 0..nedge { r[i] -= sa[i]; } }
            for e in 0..ne {
                let nu = self.nu_at(model, e, geom::norm(be[e])).0;
                let (curl, vol) = &self.curls[e];
                for a in 0..6 { r[self.elem_edges[e][a].0 as usize] -= nu * vol * dot(curl[a], be[e]); }
            }
            for i in 0..nedge { if self.fixed[i] { r[i] = 0.0; } }
            let n = r.iter().map(|v| v * v).sum::<f64>().sqrt();
            (r, n)
        };
        let fnorm = f.iter().zip(&self.fixed).map(|(v, &x)| if x { 0.0 } else { v * v }).sum::<f64>().sqrt();
        let (mut r, mut rn) = residual(&sol, &be);
        if fnorm == 0.0 || rn <= 1e-12 * fnorm { return Ok(Solved { sol, be, cg: 0, its: 0, converged: true }); }
        let target = 1e-5 * fnorm;
        let (mut eta, mut prev_rn) = (0.1f64, f64::NAN);
        let (mut cg, mut its, mut converged) = (0usize, 0usize, false);
        // Linear: 1e-6 of the whole load (a time step starting near its answer needs few iterations).
        let lin_tol = (1e-6 * fnorm / rn).clamp(1e-6, 1e-2);
        let zero = vec![0.0; nedge];
        // A Newton step keeps the last preconditioner (from an earlier tangent: still symmetric and
        // positive) while its solves stay short; built again once they take twice the iterations.
        let mut kept: Option<(AuxPre, usize)> = None;
        loop {
            if !nonlinear && cache.is_some() {
                let (a, pre) = cache.as_ref().unwrap();
                let mut rhs = r.clone();
                for i in 0..nedge { if self.fixed[i] { rhs[i] = 0.0; } }
                let mut d = vec![0.0; nedge];
                let info = pcg(a, &rhs, &mut d, pre, lin_tol, 40000, Some((ctx, from, to)))?;
                if !info.converged && info.residual > 1e-4 { return Err("solver.noConvergence".into()); }
                for i in 0..nedge { sol[i] += d[i]; }
                be = (0..ne).map(|e| self.elem_b(&sol, e)).collect();
                return Ok(Solved { sol, be, cg: info.iterations, its: 1, converged: true });
            }
            // The tangent: ν + (dH/dB − ν)/B² (B·curl wₐ)(B·curl w_b) on the curves.
            let mut kt = self.pattern.same_pattern();
            for e in 0..ne {
                let (curl, vol) = &self.curls[e];
                let (nu, gamma) = self.nu_at(model, e, geom::norm(be[e]));
                let mut ke = [0.0; 36];
                for a in 0..6 { for c in 0..6 { ke[a * 6 + c] = vol * (nu * dot(curl[a], curl[c]) + gamma * dot(be[e], curl[a]) * dot(be[e], curl[c])); } }
                kt.add_element(&self.dofs(e), &ke);
            }
            let mut a = kt.axpy(self.eps, &self.m);
            if let Some(s) = s { a = a.axpy(1.0, s); }
            let mut rhs = r.clone();
            a.constrain(&self.fixed, &zero, &mut rhs);
            if prev_rn.is_finite() { let ratio = rn / prev_rn; eta = (0.9 * ratio * ratio).max(0.9 * eta * eta).min(0.1); }
            // Linear: the gradient (gauge) part converges slowly but does not change B, a moderate tolerance.
            let tol = if nonlinear { eta.max(0.5 * target / rn).max(1e-4) } else { lin_tol };
            let p0 = from + span * its as f64;
            let mut d = vec![0.0; nedge];
            // A kept preconditioner gets twice its first solve's iterations; past that it is built again
            // and the solve goes on from where it stopped.
            let mut tried = None;
            if let Some((pre, base)) = &kept {
                let info = pcg(&a, &rhs, &mut d, pre, tol, 2 * base + 10, Some((ctx, p0, p0 + span)))?;
                if info.residual <= tol { tried = Some(info); } else { cg += info.iterations; kept = None; }
            }
            let info = match tried {
                Some(info) => info,
                None => {
                    let pre = AuxPre::new(self, model, &a);
                    let info = pcg(&a, &rhs, &mut d, &pre, tol, 40000, Some((ctx, p0, p0 + span)))?;
                    kept = Some((pre, info.iterations));
                    info
                }
            };
            if std::env::var_os("SIM_EIG_DEBUG").is_some() { eprintln!("magnetic edges {nedge} iterations {} newton {its} residual {}", info.iterations, rn / fnorm); }
            if !info.converged && info.residual > 1e-4 { return Err("solver.noConvergence".into()); }
            cg += info.iterations;
            its += 1;
            if !nonlinear {
                for i in 0..nedge { sol[i] += d[i]; }
                be = (0..ne).map(|e| self.elem_b(&sol, e)).collect();
                converged = true;
                *cache = Some((a, kept.take().unwrap().0));
                break;
            }
            // Line search: the slope of the energy along d is −r(A + αd)·d. Take the full step while it still
            // descends, else find the slope's zero (Illinois false position).
            let trial_at = |alpha: f64| {
                let t: Vec<f64> = sol.iter().zip(&d).map(|(s, x)| s + alpha * x).collect();
                let tb: Vec<V3> = (0..ne).map(|e| self.elem_b(&t, e)).collect();
                let (tr, tn) = residual(&t, &tb);
                let g: f64 = tr.iter().zip(&d).map(|(a, b)| a * b).sum();
                (t, tb, tr, tn, g)
            };
            let g0: f64 = r.iter().zip(&d).map(|(a, b)| a * b).sum();
            let mut best = trial_at(1.0);
            if best.4 < 0.0 && g0 > 0.0 {
                let (mut a0, mut ga, mut a1, mut gb, mut side) = (0.0, g0, 1.0, best.4, 0i32);
                for _ in 0..8 {
                    let a = (a0 * gb - a1 * ga) / (gb - ga);
                    let t = trial_at(a);
                    if t.4.abs() <= 0.05 * g0 { best = t; break; }
                    if t.4 > 0.0 { a0 = a; ga = t.4; if side == 1 { gb /= 2.0; } side = 1; } else { a1 = a; gb = t.4; if side == -1 { ga /= 2.0; } side = -1; }
                    best = t;
                }
            }
            prev_rn = rn;
            // The change of B over the step (volume weighted, relative).
            let (mut db, mut bb) = (0.0, 0.0);
            for e in 0..ne { let v = self.curls[e].1; let x = geom::sub(best.1[e], be[e]); db += v * dot(x, x); bb += v * dot(best.1[e], best.1[e]); }
            let db = (db / bb.max(1e-300)).sqrt();
            sol = best.0; be = best.1; r = best.2; rn = best.3;
            if rn <= target || (db < 1e-4 && rn <= 1e-2 * fnorm) { converged = true; break; }
            if its >= max_iter { break; }
        }
        Ok(Solved { sol, be, cg, its, converged })
    }

    /// Element values averaged to the nodes (volume weighted; a node on an interface takes the body
    /// side, not the air). `comps` values per element.
    fn nodal(&self, model: &Model, vals: &[f64], comps: usize) -> Vec<f64> {
        let mesh = &model.mesh;
        let nn = mesh.nnodes();
        let (mut acc, mut w) = (vec![0.0; nn * comps], vec![0.0; nn]);
        for e in 0..self.ne {
            let wt = if model.is_body(mesh.region[e]) { self.curls[e].1 * 1e3 } else { self.curls[e].1 };
            for &n in &mesh.tets[e] { for c in 0..comps { acc[n as usize * comps + c] += vals[e * comps + c] * wt; } w[n as usize] += wt; }
        }
        for i in 0..nn { if w[i] > 0.0 { for c in 0..comps { acc[i * comps + c] /= w[i]; } } }
        acc
    }

    /// The force on each body: −∫ T ∇g over the air elements touching it (Maxwell stress), summed over
    /// flux density sets with weights (the time average of a harmonic field: ½ of its real and
    /// imaginary parts).
    fn forces(&self, model: &Model, sets: &[(&[V3], f64)]) -> Vec<V3> {
        let mesh = &model.mesh;
        let nn = mesh.nnodes();
        (0..model.bodies.len() as u32).map(|body| {
            let mut on = vec![false; nn];
            for e in 0..self.ne { if mesh.region[e] == body { for &n in &mesh.tets[e] { on[n as usize] = true; } } }
            let mut fv = [0.0; 3];
            for e in 0..self.ne {
                if model.is_body(mesh.region[e]) { continue; }
                let t = mesh.tets[e];
                if !t.iter().any(|&n| on[n as usize]) { continue; }
                let (g, vol) = (&self.grads[e], self.curls[e].1);
                let mut gg = [0.0; 3];
                for c in 0..4 { if on[t[c] as usize] { for q in 0..3 { gg[q] += g[c][q]; } } }
                for (be, w) in sets {
                    let b = be[e];
                    let b2 = dot(b, b);
                    for i in 0..3 {
                        let mut s = 0.0;
                        for jx in 0..3 { s += (b[i] * b[jx] - if i == jx { 0.5 * b2 } else { 0.0 }) / MU0 * gg[jx]; }
                        fv[i] -= w * s * vol;
                    }
                }
            }
            fv
        }).collect()
    }

    /// |J| of the coils averaged to the nodes (elements carrying current only).
    fn coil_density(&self, model: &Model) -> Vec<f64> {
        let mesh = &model.mesh;
        let nn = mesh.nnodes();
        let (mut jv, mut c) = (vec![0.0; nn], vec![0.0; nn]);
        for e in 0..self.ne { let m = geom::norm(self.src.j[e]); if m > 0.0 { for &n in &mesh.tets[e] { jv[n as usize] += m; c[n as usize] += 1.0; } } }
        (0..nn).map(|i| if c[i] > 0.0 { jv[i] / c[i] } else { 0.0 }).collect()
    }

    /// Conductivity per element for eddy currents: conducting bodies (resistivity below 1 Ω·m) that are
    /// neither coils (stranded windings) nor marked laminated.
    fn conductivity(&self, model: &Model) -> Vec<f64> {
        let mesh = &model.mesh;
        let mut laminated = vec![false; model.bodies.len()];
        for bc in &model.job.bcs { if enabled(bc) && kind(bc) == "lamination" { for b in model.bodies_of(bc) { if (b as usize) < laminated.len() { laminated[b as usize] = true; } } } }
        (0..self.ne).map(|e| {
            let r = mesh.region[e];
            if !model.is_body(r) || laminated[r as usize] || self.src.j[e] != [0.0; 3] { return 0.0; }
            let rho = model.mats[r as usize].resistivity;
            if rho > 0.0 && rho < 1.0 { 1.0 / rho } else { 0.0 }
        }).collect()
    }
}

fn force_json(model: &Model, f: &[V3]) -> Vec<Value> {
    f.iter().enumerate().map(|(i, v)| json!({ "body": model.bodies[i].id, "force": v })).collect()
}

pub fn run_magnetostatic(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let mesh = &model.mesh;
    let sys = ctx.sub(0.0, 0.2, |c| EdgeSys::build(model, c))?;
    let ne = sys.ne;
    let f: Vec<f64> = sys.f_coil.iter().zip(&sys.f_mag).map(|(a, b)| a + b).collect();
    let s = sys.solve(model, &f, None, vec![0.0; sys.nedge], model.setting_u("maxIterations", 30), ctx, 0.2, 0.85)?;
    let nu_e: Vec<f64> = (0..ne).map(|e| sys.nu_at(model, e, geom::norm(s.be[e])).0).collect();
    // Energy: ½ B·H for linear materials, ∫₀^B H dB on a B-H curve.
    let mut energy = 0.0;
    for e in 0..ne {
        let vol = sys.curls[e].1;
        energy += if sys.curved[e] { bh_energy(&model.mats[mesh.region[e] as usize].bh, geom::norm(s.be[e])) * vol }
            else { 0.5 * dot(s.be[e], geom::scale(geom::sub(s.be[e], sys.src.br[e]), nu_e[e])) * vol };
    }
    let nc = mesh.ncorner;
    let bn = sys.nodal(model, &s.be.iter().flat_map(|v| [v[0], v[1], v[2]]).collect::<Vec<_>>(), 3);
    let bmag: Vec<f64> = (0..mesh.nnodes()).map(|i| (bn[3 * i].powi(2) + bn[3 * i + 1].powi(2) + bn[3 * i + 2].powi(2)).sqrt()).collect();
    // |H| = ν |B − Br| per element, and the relative permeability.
    let hmag = sys.nodal(model, &(0..ne).map(|e| geom::norm(geom::scale(geom::sub(s.be[e], sys.src.br[e]), nu_e[e]))).collect::<Vec<_>>(), 1);
    let mur = sys.nodal(model, &nu_e.iter().map(|nu| 1.0 / (MU0 * nu)).collect::<Vec<_>>(), 1);
    let forces = sys.forces(model, &[(&s.be, 1.0)]);
    // Linear: L = 2W/I²; on a B-H curve the apparent (secant) inductance Ψ/I with Ψ = ∫ A·J / I.
    let linkage: f64 = s.sol.iter().zip(&sys.f_coil).map(|(a, b)| a * b).sum();
    let i0 = sys.src.coil_current;
    let nonlinear = sys.has_curves();
    let inductance = if i0 > 0.0 && sys.src.br.iter().all(|b| *b == [0.0; 3]) {
        if nonlinear { linkage / i0.powi(2) } else { 2.0 * energy / i0.powi(2) }
    } else { 0.0 };
    let bf = out.f32s(&bmag[..nc]);
    let hf = out.f32s(&hmag[..nc]);
    let muf = out.f32s(&mur[..nc]);
    let bv = out.f32s(&bn[..3 * nc]);
    let jf = out.f32s(&sys.coil_density(model)[..nc]);
    let slices = crate::slice::mid_slices(model, out, &[("flux", &bmag)]);
    out.set("result", json!({ "fields": { "flux": bf, "fieldStrength": hf, "fluxVector": bv, "currentDensity": jf, "permeability": muf }, "max": { "flux": bmag.iter().cloned().fold(0.0, f64::max) } }));
    out.set("magnetic", json!({ "energy": energy, "inductance": inductance, "forces": force_json(model, &forces), "edges": sys.nedge, "iterations": s.cg, "slices": slices,
        "nonlinear": nonlinear, "nonlinearIterations": s.its, "converged": s.converged }));
    Ok(())
}

/// Time-harmonic eddy currents: (K(ν) + iω M_σ) A = f, A and B complex amplitudes (the coils' currents
/// are amplitudes). Conductors carry E = −iωA (the A* form: no current leaves a conductor). B-H
/// curves give an effective ν from the amplitude of B (fixed point, geometric relaxation). A sweep
/// over frequency reports the coil's resistance and inductance and the losses.
pub fn run_magnetic_harmonic(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let mesh = &model.mesh;
    let sys = ctx.sub(0.0, 0.15, |c| EdgeSys::build(model, c))?;
    let (ne, nedge) = (sys.ne, sys.nedge);
    let sigma = sys.conductivity(model);
    let msig = sys.weighted_mass(&sigma);
    let f0 = model.setting_f("frequency", 50.0).max(1e-6);
    let sweep = model.setting_b("sweep", false);
    let mut freqs: Vec<f64> = Vec::new();
    if sweep {
        let (a, b) = (model.setting_f("fmin", 10.0).max(1e-6), model.setting_f("fmax", 1000.0).max(1e-6));
        let n = model.setting_u("points", 12).clamp(2, 200);
        for k in 0..n { freqs.push(a * (b / a).powf(k as f64 / (n - 1) as f64)); }
    }
    let max_iter = model.setting_u("maxIterations", 30).max(1);
    let i0 = sys.src.coil_current;
    let zero = vec![0.0; nedge];
    let rhs: Vec<C64> = (0..nedge).map(|i| C64::new(if sys.fixed[i] { 0.0 } else { sys.f_coil[i] + sys.f_mag[i] }, 0.0)).collect();
    let mut cg_total = 0usize;
    let mut solve_at = |f: f64, ctx: &mut Ctx, p0: f64, p1: f64| -> Result<(Vec<f64>, Vec<f64>, Vec<f64>, usize, bool), String> {
        let w = 2.0 * std::f64::consts::PI * f;
        let mut nu: Vec<f64> = (0..ne).map(|e| sys.nu_at(model, e, 0.0).0).collect();
        let curved: Vec<usize> = (0..ne).filter(|&e| sys.curved[e]).collect();
        let mut anderson = Anderson::new(4);
        // The previous round's answer starts the next.
        let mut last: Option<Vec<C64>> = None;
        let mut prev_change = if sys.has_curves() { f64::INFINITY } else { 0.0 };
        let mut pre_cache: Option<AuxPre> = None;
        let iters = if sys.has_curves() { max_iter } else { 1 };
        let span = (p1 - p0) / iters as f64;
        let (mut its, mut converged) = (0usize, !sys.has_curves());
        loop {
            let mut ar = sys.stiffness(&nu).axpy(sys.eps, &sys.m);
            let mut ai = msig.scaled(w);
            // Preconditioner: auxiliary-space on K + εM + ωM_σ (real, SPD); the rounds of the B-H
            // loop rebuild it every fourth round only (ν moves little between them).
            let mut d2 = vec![0.0; nedge];
            ar.constrain(&sys.fixed, &zero, &mut d2);
            ai.zero_fixed(&sys.fixed, 0.0);
            if its % 4 == 0 {
                let mut p = ar.axpy(1.0, &ai);
                let mut d1 = vec![0.0; nedge];
                p.constrain(&sys.fixed, &zero, &mut d1);
                pre_cache = Some(AuxPre::new(&sys, model, &p));
            }
            let pre = pre_cache.as_ref().unwrap();
            let q0 = p0 + span * its as f64;
            // While ν is still far off a rough answer does; the last rounds are solved fully.
            let tol = if prev_change > 0.1 { 1e-4 } else { 1e-6 };
            let (x, info) = cocg_pre(&ar, &ai, &rhs, last.as_deref(), pre, tol, 40000, Some((ctx, q0, q0 + span)))?;
            if std::env::var_os("SIM_EIG_DEBUG").is_some() { eprintln!("eddy f {f} cocg {} residual {:.2e}", info.iterations, info.residual); }
            if !info.converged && info.residual > 1e-4 { return Err("solver.noConvergence".into()); }
            cg_total += info.iterations;
            its += 1;
            let re: Vec<f64> = x.iter().map(|v| v.re).collect();
            let im: Vec<f64> = x.iter().map(|v| v.im).collect();
            last = Some(x);
            if !sys.has_curves() { return Ok((re, im, nu, its, true)); }
            // Effective ν at the amplitude of B.
            let mut change: f64 = 0.0;
            let mut gx = Vec::with_capacity(curved.len());
            for &e in &curved {
                let (br, bi) = (sys.elem_b(&re, e), sys.elem_b(&im, e));
                let amp = (dot(br, br) + dot(bi, bi)).sqrt();
                // H = ν B kept, B read off the curve: exact where the coil sets H, contracting (by
                // 1 − μ_diff/μ_secant) where the circuit sets B; ν(B) itself would swing between deep
                // saturation and the steep part of the curve.
                let h = nu[e] * amp;
                let b = bh_b(&model.mats[model.mesh.region[e] as usize].bh, h);
                let target = if b > 1e-9 { h / b } else { sys.nu_at(model, e, 0.0).0 };
                change = change.max((target / nu[e]).ln().abs());
                gx.push(target.ln());
            }
            if std::env::var_os("SIM_EIG_DEBUG").is_some() { eprintln!("nu change {change:.4}"); }
            prev_change = change;
            // Settled: done once the answer is a full solve; else one more, full, with this ν.
            if change < 0.02 && tol <= 1e-6 { converged = true; }
            if converged || its >= iters { return Ok((re, im, nu, its, converged)); }
            if change < 0.02 { continue; }
            // Anderson mixing of ln ν (the plain update contracts only slowly in saturation).
            let x: Vec<f64> = curved.iter().map(|&e| nu[e].ln()).collect();
            let next = anderson.step(&x, &gx);
            for (k, &e) in curved.iter().enumerate() { nu[e] = next[k].exp(); }
        }
    };
    let w0 = 2.0 * std::f64::consts::PI;
    // Per frequency: Ψ = f_coil·A / I (complex) → Z = iωΨ/I: R = −ω Im Ψ / I, L = Re Ψ / I; losses
    // ½ ω² Aᴴ M_σ A; the time-averaged force on the first body.
    let summary = |re: &[f64], im: &[f64], f: f64| -> (f64, f64, f64) {
        let w = w0 * f;
        let (pr, pi): (f64, f64) = (re.iter().zip(&sys.f_coil).map(|(a, b)| a * b).sum(), im.iter().zip(&sys.f_coil).map(|(a, b)| a * b).sum());
        let loss = 0.5 * w * w * (dot_v(re, &msig.mul(re)) + dot_v(im, &msig.mul(im)));
        if i0 > 0.0 { (pr / (i0 * i0), -w * pi / (i0 * i0), loss) } else { (0.0, 0.0, loss) }
    };
    let (mut sl, mut sr, mut sp, mut sfz) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let nf = freqs.len();
    // The sweep's answer at the working frequency itself is kept (not solved twice).
    let mut at_f0 = None;
    for (k, &f) in freqs.iter().enumerate() {
        let a = 0.15 + 0.6 * k as f64 / (nf + 1) as f64;
        let (re, im, nu, its, conv) = solve_at(f, ctx, a, a + 0.6 / (nf + 1) as f64)?;
        if at_f0.is_none() && (f - f0).abs() <= 1e-9 * f0 { at_f0 = Some((re.clone(), im.clone(), nu, its, conv)); }
        let (l, r, p) = summary(&re, &im, f);
        sl.push(l); sr.push(r); sp.push(p);
        let (bre, bim): (Vec<V3>, Vec<V3>) = ((0..ne).map(|e| sys.elem_b(&re, e)).collect(), (0..ne).map(|e| sys.elem_b(&im, e)).collect());
        let fv = sys.forces(model, &[(&bre, 0.5), (&bim, 0.5)]);
        sfz.push(fv.first().map(|v| geom::norm(*v)).unwrap_or(0.0));
    }
    let (re, im, nu, its, converged) = match at_f0 { Some(x) => x, None => solve_at(f0, ctx, if nf > 0 { 0.75 } else { 0.15 }, 0.9)? };
    let (inductance, resistance, loss) = summary(&re, &im, f0);
    let w = w0 * f0;
    let bre: Vec<V3> = (0..ne).map(|e| sys.elem_b(&re, e)).collect();
    let bim: Vec<V3> = (0..ne).map(|e| sys.elem_b(&im, e)).collect();
    let forces = sys.forces(model, &[(&bre, 0.5), (&bim, 0.5)]);
    // Time-averaged stored energy ¼ ∫ ν |B|².
    let energy: f64 = (0..ne).map(|e| 0.25 * nu[e] * (dot(bre[e], bre[e]) + dot(bim[e], bim[e])) * sys.curls[e].1).sum();
    // Eddy current density J = −iωσA (amplitude) and the loss density ½ σ ω² |A|², per element.
    let (mut eddy, mut pden, mut jtot) = (vec![0.0; ne], vec![0.0; ne], vec![0.0; ne]);
    for e in 0..ne {
        let js = sys.src.j[e];
        if sigma[e] > 0.0 {
            let (ar, ai) = (sys.elem_a(&re, e), sys.elem_a(&im, e));
            let a2 = dot(ar, ar) + dot(ai, ai);
            eddy[e] = w * sigma[e] * a2.sqrt();
            pden[e] = 0.5 * sigma[e] * w * w * a2;
            // J = Js + ωσ Ai − i ωσ Ar.
            let jr = geom::add(js, geom::scale(ai, w * sigma[e]));
            let ji = geom::scale(ar, -w * sigma[e]);
            jtot[e] = (dot(jr, jr) + dot(ji, ji)).sqrt();
        } else { jtot[e] = geom::norm(js); }
    }
    let nn = mesh.nnodes();
    let nc = mesh.ncorner;
    let bn_re = sys.nodal(model, &bre.iter().flat_map(|v| [v[0], v[1], v[2]]).collect::<Vec<_>>(), 3);
    let bn_im = sys.nodal(model, &bim.iter().flat_map(|v| [v[0], v[1], v[2]]).collect::<Vec<_>>(), 3);
    let bamp: Vec<f64> = (0..nn).map(|i| (0..3).map(|q| bn_re[3 * i + q].powi(2) + bn_im[3 * i + q].powi(2)).sum::<f64>().sqrt()).collect();
    let hmag = sys.nodal(model, &(0..ne).map(|e| nu[e] * (dot(bre[e], bre[e]) + dot(bim[e], bim[e])).sqrt()).collect::<Vec<_>>(), 1);
    let mur = sys.nodal(model, &nu.iter().map(|v| 1.0 / (MU0 * v)).collect::<Vec<_>>(), 1);
    let eddy_n = sys.nodal(model, &eddy, 1);
    let loss_n = sys.nodal(model, &pden, 1);
    let jtot_n = sys.nodal(model, &jtot, 1);
    // The field over one period (24 phases): |Re(B e^{iωt})|.
    let mut frames = Vec::new();
    for k in 0..24 {
        let ph = 2.0 * std::f64::consts::PI * k as f64 / 24.0;
        let (c, s) = (ph.cos(), ph.sin());
        let v: Vec<f64> = (0..nc).map(|i| (0..3).map(|q| (bn_re[3 * i + q] * c - bn_im[3 * i + q] * s).powi(2)).sum::<f64>().sqrt()).collect();
        let fv = out.f32s(&v);
        frames.push(json!({ "time": k as f64 / (24.0 * f0), "flux": fv }));
    }
    let bf = out.f32s(&bamp[..nc]);
    let hf = out.f32s(&hmag[..nc]);
    let muf = out.f32s(&mur[..nc]);
    let bv = out.f32s(&bn_re[..3 * nc]);
    let ef = out.f32s(&eddy_n[..nc]);
    let lf = out.f32s(&loss_n[..nc]);
    let jf = out.f32s(&jtot_n[..nc]);
    let slices = crate::slice::mid_slices(model, out, &[("flux", &bamp)]);
    out.set("result", json!({ "fields": { "flux": bf, "fieldStrength": hf, "fluxVector": bv, "currentDensity": jf, "eddy": ef, "loss": lf, "permeability": muf },
        "max": { "flux": bamp.iter().cloned().fold(0.0, f64::max), "eddy": eddy.iter().cloned().fold(0.0, f64::max), "loss": pden.iter().cloned().fold(0.0, f64::max) } }));
    let skin: Vec<Value> = (0..model.bodies.len()).filter_map(|b| {
        let m = &model.mats[b];
        let s = if m.resistivity > 0.0 && m.resistivity < 1.0 { 1.0 / m.resistivity } else { return None };
        Some(json!({ "body": model.bodies[b].id, "depth": (2.0 / (w * s * MU0 * m.permeability.max(1e-3))).sqrt() }))
    }).collect();
    out.set("magnetic", json!({ "energy": energy, "inductance": inductance, "resistance": resistance, "loss": loss, "frequency": f0, "forces": force_json(model, &forces),
        "edges": nedge, "iterations": cg_total, "slices": slices, "frames": frames, "skinDepth": skin,
        "nonlinear": sys.has_curves(), "nonlinearIterations": its, "converged": converged,
        "sweep": if nf > 0 { json!({ "frequencies": freqs, "inductance": sl, "resistance": sr, "loss": sp, "force": sfz }) } else { Value::Null } }));
    Ok(())
}

/// Anderson acceleration of a fixed-point iteration x = g(x) (type II, depth m), safeguarded: a mixed
/// step more than six times the plain one's size restarts it with the plain one.
struct Anderson { m: usize, xs: Vec<Vec<f64>>, gs: Vec<Vec<f64>> }

impl Anderson {
    fn new(m: usize) -> Anderson { Anderson { m, xs: Vec::new(), gs: Vec::new() } }

    fn step(&mut self, x: &[f64], g: &[f64]) -> Vec<f64> {
        self.xs.push(x.to_vec());
        self.gs.push(g.to_vec());
        if self.xs.len() > self.m + 1 { self.xs.remove(0); self.gs.remove(0); }
        let k = self.xs.len();
        if k < 2 { return g.to_vec(); }
        let f = |i: usize| -> Vec<f64> { self.gs[i].iter().zip(&self.xs[i]).map(|(a, b)| a - b).collect() };
        let fk = f(k - 1);
        // Differences of the residuals and of g between successive rounds.
        let df: Vec<Vec<f64>> = (0..k - 1).map(|i| { let (a, b) = (f(i + 1), f(i)); a.iter().zip(&b).map(|(p, q)| p - q).collect() }).collect();
        let dg: Vec<Vec<f64>> = (0..k - 1).map(|i| self.gs[i + 1].iter().zip(&self.gs[i]).map(|(p, q)| p - q).collect()).collect();
        let n = df.len();
        // Least squares min |fk − ΔF γ| by the normal equations (lightly regularised).
        let mut a = vec![0.0; n * n];
        let mut r = vec![0.0; n];
        for i in 0..n { r[i] = dot_v(&df[i], &fk); for j in 0..n { a[i * n + j] = dot_v(&df[i], &df[j]); } }
        let tr = (0..n).map(|i| a[i * n + i]).sum::<f64>().max(1e-300);
        for i in 0..n { a[i * n + i] += 1e-10 * tr; }
        let Some(gam) = crate::dense::solve(&a, &r, n) else { return g.to_vec(); };
        let mut out = g.to_vec();
        for i in 0..n { for (o, d) in out.iter_mut().zip(&dg[i]) { *o -= gam[i] * d; } }
        let plain = fk.iter().map(|v| v * v).sum::<f64>().sqrt();
        let mixed = out.iter().zip(x).map(|(a, b)| (a - b) * (a - b)).sum::<f64>().sqrt();
        if !mixed.is_finite() || mixed > 6.0 * plain { self.xs.clear(); self.gs.clear(); return g.to_vec(); }
        // No element moves more than e² from its plain update.
        for (o, p) in out.iter_mut().zip(g) { *o = o.clamp(p - 2.0, p + 2.0); }
        out
    }
}

fn dot_v(a: &[f64], b: &[f64]) -> f64 { a.iter().zip(b).map(|(x, y)| x * y).sum() }

/// The coils' current over time as a fraction of their given current.
fn waveform(model: &Model, t: f64) -> f64 {
    match model.setting_s("waveform", "step").as_str() {
        "ramp" => (t / model.setting_f("rampTime", 0.005).max(1e-12)).min(1.0),
        "sine" => (2.0 * std::f64::consts::PI * model.setting_f("frequency", 50.0) * t).sin(),
        _ => if t > 0.0 { 1.0 } else { 0.0 },
    }
}

/// Transient eddy currents, backward Euler: (K(ν(B)) + M_σ/Δt) Aⁿ⁺¹ = f(tⁿ⁺¹) + M_σ/Δt Aⁿ, Newton per
/// step on B-H curves. Magnets start from their static field. History: coil current, flux linkage, the
/// induced voltage dΨ/dt, eddy losses, the largest B and the force on each body; frames of |B|.
pub fn run_magnetic_transient(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let mesh = &model.mesh;
    let sys = ctx.sub(0.0, 0.12, |c| EdgeSys::build(model, c))?;
    let (ne, nedge) = (sys.ne, sys.nedge);
    let sigma = sys.conductivity(model);
    let msig = sys.weighted_mass(&sigma);
    let t_end = model.setting_f("endTime", 0.02).max(1e-9);
    let steps = model.setting_u("steps", 40).clamp(1, 2000);
    let dt = t_end / steps as f64;
    let max_iter = model.setting_u("maxIterations", 30).max(1);
    let s_mat = msig.scaled(1.0 / dt);
    let i0 = sys.src.coil_current;
    let nc = mesh.ncorner;
    let frames_wanted = model.setting_u("frames", 30).clamp(2, 200);
    let every = (steps / frames_wanted).max(1);
    // Magnets: their static field first (else they would switch on at t = 0 and induce currents).
    let mut a = if sys.f_mag.iter().any(|v| *v != 0.0) { sys.solve(model, &sys.f_mag, None, vec![0.0; nedge], max_iter, ctx, 0.12, 0.15)?.sol } else { vec![0.0; nedge] };
    let psi = |a: &[f64]| if i0 > 0.0 { dot_v(a, &sys.f_coil) / i0 } else { 0.0 };
    let bmax = |be: &[V3]| be.iter().map(|b| geom::norm(*b)).fold(0.0, f64::max);
    let be0: Vec<V3> = (0..ne).map(|e| sys.elem_b(&a, e)).collect();
    let mut times = vec![0.0];
    let mut current = vec![waveform(model, 0.0) * i0];
    let mut linkage = vec![psi(&a)];
    let mut emf = vec![0.0];
    let mut losses = vec![0.0];
    let mut maxflux = vec![bmax(&be0)];
    let f0v = sys.forces(model, &[(&be0, 1.0)]);
    let mut fhist: Vec<[Vec<f64>; 3]> = f0v.iter().map(|v| [vec![v[0]], vec![v[1]], vec![v[2]]]).collect();
    let mut frames = Vec::new();
    let (mut cg, mut newton, mut all_converged) = (0usize, 0usize, true);
    let mut cache: Option<(Csr, AuxPre)> = None;
    let mut be = be0;
    let mut da = vec![0.0; nedge];
    for k in 1..=steps {
        let t = k as f64 * dt;
        let wv = waveform(model, t);
        let sa = s_mat.mul(&a);
        let f: Vec<f64> = (0..nedge).map(|i| wv * sys.f_coil[i] + sys.f_mag[i] + sa[i]).collect();
        let p0 = 0.15 + 0.75 * (k - 1) as f64 / steps as f64;
        // Start from the answer extrapolated from the last two steps (a smooth drive: few iterations).
        let start: Vec<f64> = if k > 1 { (0..nedge).map(|i| a[i] + da[i]).collect() } else { a.clone() };
        let s = sys.solve_cached(model, &f, Some(&s_mat), start, max_iter, ctx, p0, p0 + 0.75 / steps as f64, &mut cache)?;
        cg += s.cg; newton += s.its; all_converged &= s.converged;
        for i in 0..nedge { da[i] = s.sol[i] - a[i]; }
        let loss = dot_v(&da, &msig.mul(&da)) / (dt * dt);
        let prev = *linkage.last().unwrap();
        a = s.sol;
        be = s.be;
        times.push(t);
        current.push(wv * i0);
        let l = psi(&a);
        emf.push((l - prev) / dt);
        linkage.push(l);
        losses.push(loss);
        maxflux.push(bmax(&be));
        for (h, v) in fhist.iter_mut().zip(sys.forces(model, &[(&be, 1.0)])) { for q in 0..3 { h[q].push(v[q]); } }
        if k % every == 0 || k == steps {
            let bn = sys.nodal(model, &be.iter().flat_map(|v| [v[0], v[1], v[2]]).collect::<Vec<_>>(), 3);
            let bm: Vec<f64> = (0..nc).map(|i| (bn[3 * i].powi(2) + bn[3 * i + 1].powi(2) + bn[3 * i + 2].powi(2)).sqrt()).collect();
            let fv = out.f32s(&bm);
            frames.push(json!({ "time": t, "flux": fv }));
        }
    }
    // The last step's fields: B, H, the eddy current density σ ΔA/Δt and its loss density.
    let nu_e: Vec<f64> = (0..ne).map(|e| sys.nu_at(model, e, geom::norm(be[e])).0).collect();
    let (mut eddy, mut pden, mut jtot) = (vec![0.0; ne], vec![0.0; ne], vec![0.0; ne]);
    for e in 0..ne {
        let js = geom::scale(sys.src.j[e], waveform(model, t_end));
        if sigma[e] > 0.0 {
            let je = geom::scale(sys.elem_a(&da, e), -sigma[e] / dt);
            eddy[e] = geom::norm(je);
            pden[e] = dot(je, je) / sigma[e];
            jtot[e] = geom::norm(geom::add(js, je));
        } else { jtot[e] = geom::norm(js); }
    }
    let bn = sys.nodal(model, &be.iter().flat_map(|v| [v[0], v[1], v[2]]).collect::<Vec<_>>(), 3);
    let bmag: Vec<f64> = (0..mesh.nnodes()).map(|i| (bn[3 * i].powi(2) + bn[3 * i + 1].powi(2) + bn[3 * i + 2].powi(2)).sqrt()).collect();
    let hmag = sys.nodal(model, &(0..ne).map(|e| geom::norm(geom::scale(geom::sub(be[e], sys.src.br[e]), nu_e[e]))).collect::<Vec<_>>(), 1);
    let mur = sys.nodal(model, &nu_e.iter().map(|v| 1.0 / (MU0 * v)).collect::<Vec<_>>(), 1);
    let eddy_n = sys.nodal(model, &eddy, 1);
    let loss_n = sys.nodal(model, &pden, 1);
    let jtot_n = sys.nodal(model, &jtot, 1);
    let energy: f64 = (0..ne).map(|e| {
        let vol = sys.curls[e].1;
        if sys.curved[e] { bh_energy(&model.mats[mesh.region[e] as usize].bh, geom::norm(be[e])) * vol } else { 0.5 * dot(be[e], geom::scale(geom::sub(be[e], sys.src.br[e]), nu_e[e])) * vol }
    }).sum();
    let ilast = *current.last().unwrap();
    let inductance = if ilast.abs() > 1e-12 * i0.max(1e-300) && sys.src.br.iter().all(|b| *b == [0.0; 3]) { linkage.last().unwrap() / ilast } else { 0.0 };
    // The mean loss over the second half of the run (a period average for a sine).
    let half = losses.len() / 2;
    let mean_loss = losses[half..].iter().sum::<f64>() / (losses.len() - half).max(1) as f64;
    let forces: Vec<V3> = fhist.iter().map(|h| [*h[0].last().unwrap(), *h[1].last().unwrap(), *h[2].last().unwrap()]).collect();
    let bf = out.f32s(&bmag[..nc]);
    let hf = out.f32s(&hmag[..nc]);
    let muf = out.f32s(&mur[..nc]);
    let bv = out.f32s(&bn[..3 * nc]);
    let ef = out.f32s(&eddy_n[..nc]);
    let lf = out.f32s(&loss_n[..nc]);
    let jf = out.f32s(&jtot_n[..nc]);
    let slices = crate::slice::mid_slices(model, out, &[("flux", &bmag)]);
    out.set("result", json!({ "fields": { "flux": bf, "fieldStrength": hf, "fluxVector": bv, "currentDensity": jf, "eddy": ef, "loss": lf, "permeability": muf },
        "max": { "flux": bmag.iter().cloned().fold(0.0, f64::max), "eddy": eddy.iter().cloned().fold(0.0, f64::max), "loss": pden.iter().cloned().fold(0.0, f64::max) } }));
    out.set("magnetic", json!({ "energy": energy, "inductance": inductance, "loss": mean_loss, "forces": force_json(model, &forces), "edges": nedge, "iterations": cg, "slices": slices, "frames": frames,
        "nonlinear": sys.has_curves(), "nonlinearIterations": newton, "converged": all_converged,
        "history": { "times": times, "current": current, "linkage": linkage, "emf": emf, "loss": losses, "maxFlux": maxflux,
            "forces": fhist.iter().enumerate().map(|(i, h)| json!({ "body": model.bodies[i].id, "x": h[0], "y": h[1], "z": h[2] })).collect::<Vec<_>>() } }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::out::decode;
    use crate::run_job_json;

    #[test]
    fn long_solenoid_field_is_mu0_n_i() {
        // A coil of 200 turns, 1 A, length 100 mm: B ≈ μ0 N I / L = 2.51 mT inside (finite length: a bit less).
        let job = r#"{ "analysis": "magnetostatic", "unit": 0.001,
          "bodies": [
            { "id": "coil", "material": "copper", "shape": { "type": "tube", "outer": 22, "inner": 18, "height": 100 } }
          ],
          "enclosure": { "enabled": true, "padding": [45, 45, 45, 45, 60, 60] },
          "mesh": { "size": 7, "order": 1 },
          "bcs": [ { "type": "coil", "bodies": ["coil"], "current": 1, "turns": 200, "axis": [0, 0, 1] } ] }"#;
        let bytes = run_job_json(job, &mut |_, _| true).unwrap();
        let (v, _) = decode(&bytes).unwrap();
        // At the centre of the finite coil μ0 N I / √(L² + 4a²) = 2.33 mT (mean radius a = 20 mm); the largest
        // B is there (no hole in the air may bend the flux round it).
        let bmax = v["result"]["max"]["flux"].as_f64().unwrap();
        let centre = 4e-7 * std::f64::consts::PI * 200.0 / (0.1f64.powi(2) + 4.0 * 0.02f64.powi(2)).sqrt();
        assert!(bmax > 0.9 * centre && bmax < 1.25 * centre, "B {bmax} vs {centre}");
        // Wheeler: L = r² N² / (9r + 10l) µH with inches → 533 µH.
        let l = v["magnetic"]["inductance"].as_f64().unwrap();
        assert!((l - 533e-6).abs() / 533e-6 < 0.25, "L {l}");
    }
}


#[cfg(test)]
mod bh_tests {
    use crate::out::decode;
    use crate::run_job_json;
    use super::{bh_energy, bh_h, MU0};
    use crate::materials::BH_STEEL;

    /// B on the steel curve for a field strength H (bisection).
    fn b_of(h: f64) -> f64 {
        let (mut lo, mut hi) = (0.0, 4.0);
        for _ in 0..60 { let mid = (lo + hi) / 2.0; if bh_h(&BH_STEEL, mid) < h { lo = mid } else { hi = mid } }
        lo
    }

    fn ring(current: f64) -> serde_json::Value {
        // A long straight conductor along Z through a steel ring (inner 10, outer 16 mm, 6 mm high):
        // H = I / (2π r) in the ring, B from the steel's curve.
        let job = format!(r#"{{ "analysis": "magnetostatic", "unit": 0.001,
          "bodies": [
            {{ "id": "rod", "material": "copper", "shape": {{ "type": "cylinder", "radius": 3, "height": 30 }} }},
            {{ "id": "ring", "material": "steel", "shape": {{ "type": "tube", "outer": 16, "inner": 10, "height": 6 }} }}
          ],
          "enclosure": {{ "enabled": true, "padding": [10, 10, 10, 10, 6, 6] }},
          "mesh": {{ "size": 2, "order": 1 }},
          "settings": {{ "nonlinear": true }},
          "bcs": [ {{ "type": "coil", "kind": "straight", "bodies": ["rod"], "current": {current}, "turns": 1, "direction": [0, 0, 1] }} ] }}"#);
        let bytes = run_job_json(&job, &mut |_, _| true).unwrap();
        decode(&bytes).unwrap().0
    }

    #[test]
    fn the_curve_is_a_smooth_monotone_interpolation() {
        // Through the points, rising, smooth at the points, vacuum slope beyond the last.
        for p in BH_STEEL { assert!((bh_h(&BH_STEEL, p[1]) - p[0]).abs() < 1e-6 * p[0]); }
        let mut last = 0.0;
        for i in 1..300 { let h = bh_h(&BH_STEEL, i as f64 * 0.01); assert!(h > last); last = h; }
        for p in &BH_STEEL[..9] { let (a, b) = (super::bh_slope(&BH_STEEL, p[1] - 1e-9), super::bh_slope(&BH_STEEL, p[1] + 1e-9)); assert!((a - b).abs() < 1e-3 * a, "slope jump at {p:?}: {a} {b}"); }
        assert!((bh_h(&BH_STEEL, 2.5) - (400000.0 + 0.1 / MU0)).abs() < 1e-6);
        // Energy: a fine trapezoid sum of H dB.
        let n = 20000; let w: f64 = (0..n).map(|i| { let (a, b) = (1.9 * i as f64 / n as f64, 1.9 * (i + 1) as f64 / n as f64); (bh_h(&BH_STEEL, a) + bh_h(&BH_STEEL, b)) / 2.0 * (b - a) }).sum();
        assert!((bh_energy(&BH_STEEL, 1.9) - w).abs() < 1e-5 * w);
    }

    #[test]
    fn a_saturated_ring_follows_its_b_h_curve() {
        let current = 2.0 * std::f64::consts::PI * 0.013 * 3000.0;
        let v = ring(current);
        let m = &v["magnetic"];
        assert!(m["converged"].as_bool().unwrap(), "{m}");
        assert!(m["nonlinearIterations"].as_u64().unwrap() > 2, "{m}");
        // The largest B (inner wall): B(H = I / 2π·10 mm).
        let b_inner = b_of(current / (2.0 * std::f64::consts::PI * 0.010));
        let bmax = v["result"]["max"]["flux"].as_f64().unwrap();
        assert!((bmax - b_inner).abs() / b_inner < 0.08, "B {bmax} vs {b_inner}");
        // Energy in the ring: ∫ w(B(r)) 2π r h dr (the whole model holds a little more, in the air).
        let n = 400;
        let w: f64 = (0..n).map(|i| {
            let r = 0.010 + 0.006 * (i as f64 + 0.5) / n as f64;
            bh_energy(&BH_STEEL, b_of(current / (2.0 * std::f64::consts::PI * r))) * 2.0 * std::f64::consts::PI * r * 0.006 * 0.006 / n as f64
        }).sum();
        let e = m["energy"].as_f64().unwrap();
        assert!(e > 0.9 * w && e < w * 1.5, "energy {e} vs ring {w}");
        // Linear steel (μr 1000) would carry far more flux.
        let lin = 1000.0 * MU0 * current / (2.0 * std::f64::consts::PI * 0.010);
        assert!(lin > 3.0 * bmax, "linear {lin} vs {bmax}");
    }
}

#[cfg(test)]
mod eddy_tests {
    use crate::out::decode;
    use crate::run_job_json;
    use super::MU0;

    /// An aluminium rod (radius 8, 60 long) inside a solenoid (mean radius 20, 100 long, 200 turns, 1 A).
    fn job(analysis: &str, settings: &str, rod: &str) -> serde_json::Value {
        let job = format!(r#"{{ "analysis": "{analysis}", "unit": 0.001,
          "bodies": [
            {{ "id": "coil", "material": "copper", "meshSize": 6, "shape": {{ "type": "tube", "outer": 22, "inner": 18, "height": 100 }} }},
            {{ "id": "rod", "material": "{rod}", "shape": {{ "type": "cylinder", "radius": 8, "height": 60 }} }}
          ],
          "enclosure": {{ "enabled": true, "padding": [30, 30, 30, 30, 40, 40] }},
          "mesh": {{ "size": 6, "order": 1 }},
          "settings": {settings},
          "bcs": [ {{ "type": "coil", "bodies": ["coil"], "current": 1, "turns": 200, "axis": [0, 0, 1] }} ] }}"#);
        decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0
    }

    /// ∫ B(z)² dz over the rod on the axis of the finite solenoid.
    fn b2_integral() -> f64 {
        let (n, a, l) = (200.0 / 0.1, 0.020, 0.1);
        let b = |z: f64| MU0 * n / 2.0 * ((z + l / 2.0) / ((z + l / 2.0).powi(2) + a * a).sqrt() - (z - l / 2.0) / ((z - l / 2.0).powi(2) + a * a).sqrt());
        (0..600).map(|i| { let z = -0.03 + 0.06 * (i as f64 + 0.5) / 600.0; b(z).powi(2) * 0.06 / 600.0 }).sum()
    }

    #[test]
    fn low_frequency_rod_loss_matches_the_analytic_value() {
        let f = 20.0;
        let v = job("magneticHarmonic", r#"{ "frequency": 20 }"#, "aluminum");
        let m = &v["magnetic"];
        let sigma = 1.0 / 4.3e-8;
        let w = 2.0 * std::f64::consts::PI * f;
        // E = −iω B r/2 → P = ∫ ½ σ ω² B² r²/4 dV = σ ω² π R⁴/16 ∫ B² dz.
        let expect = sigma * w * w * std::f64::consts::PI * 0.008f64.powi(4) / 16.0 * b2_integral();
        let loss = m["loss"].as_f64().unwrap();
        assert!((loss - expect).abs() / expect < 0.25, "loss {loss} vs {expect}");
        // P = ½ R I² (R from the coil's flux linkage).
        let r = m["resistance"].as_f64().unwrap();
        assert!((0.5 * r - loss).abs() / loss < 0.02, "R {r} loss {loss}");
        assert!(m["inductance"].as_f64().unwrap() > 0.0);
        assert!(v["result"]["max"]["eddy"].as_f64().unwrap() > 0.0);
    }

    #[test]
    fn eddy_currents_shield_the_rod_at_high_frequency() {
        let v = job("magneticHarmonic", r#"{ "frequency": 50, "sweep": true, "fmin": 10, "fmax": 5000, "points": 4 }"#, "aluminum");
        let s = &v["magnetic"]["sweep"];
        let l: Vec<f64> = s["inductance"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let r: Vec<f64> = s["resistance"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        // The inductance falls as the rod expels the flux; the loss resistance rises.
        for k in 1..l.len() { assert!(l[k] < l[k - 1] * 1.001, "L {l:?}"); }
        assert!(l[3] < 0.97 * l[0], "L {l:?}");
        assert!(r[3] > r[0] * 10.0, "R {r:?}");
        // Skin depth √(2ρ / ωμ0) in the alloy (ρ = 4.3e-8 Ω·m) at 50 Hz: 14.8 mm.
        let d = v["magnetic"]["skinDepth"].as_array().unwrap().iter().find(|x| x["body"] == "rod").unwrap()["depth"].as_f64().unwrap();
        let expect = (2.0 * 4.3e-8 / (2.0 * std::f64::consts::PI * 50.0 * MU0)).sqrt();
        assert!((d - expect).abs() < 1e-6, "δ {d} vs {expect}");
    }

    #[test]
    fn a_step_current_diffuses_into_the_rod() {
        let stat = job("magnetostatic", "{}", "aluminum");
        let l_static = stat["magnetic"]["inductance"].as_f64().unwrap();
        let v = job("magneticTransient", r#"{ "endTime": 0.004, "steps": 20, "waveform": "step" }"#, "aluminum");
        let h = &v["magnetic"]["history"];
        let link: Vec<f64> = h["linkage"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let loss: Vec<f64> = h["loss"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        // Shielded at first, then the static linkage (I = 1 A: Ψ = L).
        assert!(link[1] < 0.995 * l_static, "first {} static {l_static}", link[1]);
        assert!((link.last().unwrap() - l_static).abs() / l_static < 0.01, "last {} static {l_static}", link.last().unwrap());
        for k in 2..link.len() { assert!(link[k] >= link[k - 1] - 1e-12 * l_static, "{link:?}"); }
        // The eddy losses die away.
        assert!(loss[1] > 0.0 && *loss.last().unwrap() < 1e-3 * loss[1], "{loss:?}");
        // No conductor (ABS): no delay.
        let ins = job("magneticTransient", r#"{ "endTime": 0.004, "steps": 4, "waveform": "step" }"#, "abs");
        let l1 = ins["magnetic"]["history"]["linkage"][1].as_f64().unwrap();
        assert!((l1 - l_static).abs() / l_static < 0.01, "{l1} vs {l_static}");
    }

    /// A soft-iron rod (μr 4000, conducting) in the solenoid at `current` A, mesh `size`.
    fn iron(current: f64, size: f64) -> serde_json::Value {
        let job = format!(r#"{{ "analysis": "magneticHarmonic", "unit": 0.001,
          "bodies": [
            {{ "id": "coil", "material": "copper", "meshSize": 6, "shape": {{ "type": "tube", "outer": 22, "inner": 18, "height": 100 }} }},
            {{ "id": "rod", "material": "ferrite", "shape": {{ "type": "cylinder", "radius": 8, "height": 60 }} }}
          ],
          "enclosure": {{ "enabled": true, "padding": [30, 30, 30, 30, 40, 40] }},
          "mesh": {{ "size": {size}, "order": 1 }},
          "settings": {{ "frequency": 50 }},
          "bcs": [ {{ "type": "coil", "bodies": ["coil"], "current": {current}, "turns": 200, "axis": [0, 0, 1] }} ] }}"#);
        decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0
    }

    #[test]
    fn an_iron_core_is_solved_in_few_iterations() {
        // Iron among air (ν 4000 times apart): the auxiliary-space preconditioner keeps COCG short
        // (IC(0) alone took over 6000 iterations here).
        let v = iron(1.0, 6.0);
        let m = &v["magnetic"];
        assert_eq!(m["converged"], true);
        assert!(m["iterations"].as_u64().unwrap() < 800, "COCG {}", m["iterations"]);
        // The core multiplies the air coil's inductance; it is lossy at 50 Hz.
        let air = job("magneticHarmonic", r#"{ "frequency": 50 }"#, "abs");
        let (l, l0) = (m["inductance"].as_f64().unwrap(), air["magnetic"]["inductance"].as_f64().unwrap());
        assert!(l > 1.5 * l0, "L {l} vs air {l0}");
        assert!(m["loss"].as_f64().unwrap() > 0.0);
    }

    #[test]
    fn a_saturated_iron_core_settles() {
        // 8000 ampere-turns drive the rod deep into saturation: the effective ν must settle (it used to
        // swing between 0.5 T and 4 T), and the inductance falls below the unsaturated one.
        let sat = iron(40.0, 10.0);
        let lin = iron(1.0, 10.0);
        let m = &sat["magnetic"];
        assert_eq!(m["converged"], true, "{m}");
        assert!(m["nonlinearIterations"].as_u64().unwrap() < 25, "{}", m["nonlinearIterations"]);
        let (ls, l1) = (m["inductance"].as_f64().unwrap(), lin["magnetic"]["inductance"].as_f64().unwrap());
        assert!(ls < 0.99 * l1, "saturated {ls} vs {l1}");
        // Peak flux density of saturated soft iron: about 2 T, not the 4 T of a linear core.
        let b = sat["result"]["max"]["flux"].as_f64().unwrap();
        assert!(b > 1.5 && b < 2.8, "B {b}");
    }

    #[test]
    fn a_sine_drive_reaches_the_harmonic_losses() {
        let harm = job("magneticHarmonic", r#"{ "frequency": 200 }"#, "aluminum");
        let v = job("magneticTransient", r#"{ "endTime": 0.01, "steps": 50, "waveform": "sine", "frequency": 200 }"#, "aluminum");
        // Mean loss over the second half (one period) against the harmonic period average.
        let (pt, ph) = (v["magnetic"]["loss"].as_f64().unwrap(), harm["magnetic"]["loss"].as_f64().unwrap());
        assert!((pt - ph).abs() / ph < 0.1, "transient {pt} harmonic {ph}");
    }
}

