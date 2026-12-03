//! Surface-to-surface radiation: the faces under surface radiation conditions form an enclosure of gray,
//! diffuse surfaces that exchange heat through view factors (what they do not see goes to the
//! condition's ambient, a black surrounding). The faces are cut into patches; the view factors are
//! integrated between the patches' triangles (subdivided where they are near each other) with the rays
//! blocked by every outer surface of the model (a bounding volume hierarchy); the radiosity equations
//!
//!   J_i = ε_i σT_i⁴ + (1 − ε_i) G_i,   G_i = Σ_j F_ij J_j + F_i,amb σT_amb⁴
//!
//! have a matrix that does not depend on the temperatures, factored once. Each patch then loses
//! q_i = ε_i (σT_i⁴ − G_i), applied to the heat equation as a radiation to the patch's equivalent
//! surrounding temperature T_eq = (G_i/σ)^¼, linearised (h = εσ(T² + T_eq²)(T + T_eq)) and iterated.

use crate::fields::{Scalar, KELVIN, SIGMA_SB};
use crate::fem;
use crate::geom::{self, V3};
use crate::model::{enabled, kind, num, Model};
use serde_json::{json, Value};

/// A patch: triangles of one face, its area (m²), the condition it belongs to, emissivity and ambient.
pub struct Patch {
    pub tris: Vec<u32>,
    pub area: f64,
    pub bc: usize,
    pub eps: f64,
    pub ambient: f64,
}

/// An enclosure: patches, view factors (row-major P×P), the open fraction per patch, and the LU factors of
/// I − (1 − ε) F.
pub struct Enclosure {
    pub patches: Vec<Patch>,
    pub f: Vec<f64>,
    pub open: Vec<f64>,
    lu: Vec<f64>,
    piv: Vec<usize>,
    /// The conditions' ids (in the order their patches refer to them).
    pub bcs: Vec<Value>,
}

/// A triangle in metres with its outward unit normal and area.
#[derive(Clone, Copy)]
struct Tri { p: [V3; 3], n: V3, a: f64 }

fn tri_of(x: [V3; 3]) -> Tri {
    let c = geom::cross(geom::sub(x[1], x[0]), geom::sub(x[2], x[0]));
    let l = geom::norm(c);
    Tri { p: x, n: if l > 0.0 { geom::scale(c, 1.0 / l) } else { [0.0; 3] }, a: 0.5 * l }
}

fn centroid(t: &Tri) -> V3 { geom::scale(geom::add(geom::add(t.p[0], t.p[1]), t.p[2]), 1.0 / 3.0) }

/// A bounding volume hierarchy over triangles (for the blocking test).
struct Bvh { nodes: Vec<BNode>, tris: Vec<Tri> }
struct BNode { lo: V3, hi: V3, left: usize, right: usize, start: usize, count: usize }

impl Bvh {
    fn new(mut tris: Vec<Tri>) -> Bvh {
        let mut nodes = Vec::new();
        let n = tris.len();
        Self::build(&mut tris, 0, n, &mut nodes);
        Bvh { nodes, tris }
    }
    fn build(tris: &mut [Tri], start: usize, end: usize, nodes: &mut Vec<BNode>) -> usize {
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for t in &tris[start..end] { for p in &t.p { for k in 0..3 { lo[k] = lo[k].min(p[k]); hi[k] = hi[k].max(p[k]); } } }
        let id = nodes.len();
        nodes.push(BNode { lo, hi, left: 0, right: 0, start, count: end - start });
        if end - start <= 4 { return id; }
        let axis = (0..3).max_by(|&a, &b| (hi[a] - lo[a]).partial_cmp(&(hi[b] - lo[b])).unwrap()).unwrap();
        tris[start..end].sort_by(|a, b| centroid(a)[axis].partial_cmp(&centroid(b)[axis]).unwrap_or(std::cmp::Ordering::Equal));
        let mid = (start + end) / 2;
        let l = Self::build(tris, start, mid, nodes);
        let r = Self::build(tris, mid, end, nodes);
        nodes[id].left = l;
        nodes[id].right = r;
        nodes[id].count = 0;
        id
    }
    /// Whether the segment a + t (b − a), t in (eps, 1 − eps), hits a triangle.
    fn blocked(&self, a: V3, b: V3) -> bool {
        let d = geom::sub(b, a);
        let inv = [1.0 / d[0], 1.0 / d[1], 1.0 / d[2]];
        let mut stack = vec![0usize];
        while let Some(i) = stack.pop() {
            let nd = &self.nodes[i];
            // Slab test on [0, 1].
            let (mut t0, mut t1) = (0.0f64, 1.0f64);
            let mut miss = false;
            for k in 0..3 {
                let (u, v) = ((nd.lo[k] - a[k]) * inv[k], (nd.hi[k] - a[k]) * inv[k]);
                let (u, v) = if u < v { (u, v) } else { (v, u) };
                if u.is_nan() || v.is_nan() { if a[k] < nd.lo[k] || a[k] > nd.hi[k] { miss = true; break; } continue; }
                t0 = t0.max(u);
                t1 = t1.min(v);
                if t0 > t1 { miss = true; break; }
            }
            if miss { continue; }
            if nd.count > 0 {
                for t in &self.tris[nd.start..nd.start + nd.count] {
                    if let Some(s) = ray_tri(a, d, t) { if s > 1e-6 && s < 1.0 - 1e-6 { return true; } }
                }
            } else {
                stack.push(nd.left);
                stack.push(nd.right);
            }
        }
        false
    }
}

/// Möller–Trumbore: the ray parameter of the hit, if any.
fn ray_tri(o: V3, d: V3, t: &Tri) -> Option<f64> {
    let e1 = geom::sub(t.p[1], t.p[0]);
    let e2 = geom::sub(t.p[2], t.p[0]);
    let h = geom::cross(d, e2);
    let det = geom::dot(e1, h);
    if det.abs() < 1e-30 { return None; }
    let f = 1.0 / det;
    let s = geom::sub(o, t.p[0]);
    let u = f * geom::dot(s, h);
    if !(0.0..=1.0).contains(&u) { return None; }
    let q = geom::cross(s, e1);
    let v = f * geom::dot(d, q);
    if v < 0.0 || u + v > 1.0 { return None; }
    Some(f * geom::dot(e2, q))
}

/// The four triangles of a midpoint split.
fn split(t: &Tri) -> [Tri; 4] {
    let m = |a: V3, b: V3| geom::scale(geom::add(a, b), 0.5);
    let (a, b, c) = (t.p[0], t.p[1], t.p[2]);
    let (ab, bc, ca) = (m(a, b), m(b, c), m(c, a));
    let mk = |p: [V3; 3]| Tri { p, n: t.n, a: t.a / 4.0 };
    [mk([a, ab, ca]), mk([ab, b, bc]), mk([ca, bc, c]), mk([ab, bc, ca])]
}

/// ∫∫ cosθ₁ cosθ₂ / (π r²) dA₁ dA₂ between two triangles, subdividing while they are near.
fn kernel(s: &Tri, t: &Tri, bvh: &Bvh, depth: u32) -> f64 {
    let (cs, ct) = (centroid(s), centroid(t));
    let d = geom::sub(ct, cs);
    let r2 = geom::dot(d, d);
    if r2 <= 0.0 { return 0.0; }
    let size = s.a.max(t.a);
    if depth < 3 && r2 < 6.0 * size {
        let mut sum = 0.0;
        for a in split(s).iter() { for b in split(t).iter() { sum += kernel(a, b, bvh, depth + 1); } }
        return sum;
    }
    let c1 = geom::dot(s.n, d);
    let c2 = -geom::dot(t.n, d);
    if c1 <= 0.0 || c2 <= 0.0 { return 0.0; }
    // Blocking: from just off one surface to just off the other.
    let off = 1e-6 * r2.sqrt();
    if bvh.blocked(geom::add(cs, geom::scale(s.n, off)), geom::add(ct, geom::scale(t.n, off))) { return 0.0; }
    c1 * c2 / (std::f64::consts::PI * r2 * r2) * s.a * t.a
}

/// The enclosure of a model's surface radiation conditions (None without any).
pub fn enclosure(model: &Model) -> Result<Option<Enclosure>, String> {
    let mesh = &model.mesh;
    let bcs: Vec<&Value> = model.job.bcs.iter().filter(|b| enabled(b) && kind(b) == "surfaceRadiation").collect();
    if bcs.is_empty() { return Ok(None); }
    let u = model.unit();
    // Outward normals: away from the triangle's own body (checked against its shape).
    let solids: Vec<Option<crate::geom::Solid>> = model.bodies.iter().map(|b| crate::geom::Solid::new(&b.shape).ok()).collect();
    let tri_at = |ti: usize| -> Tri {
        let t = mesh.tris[ti];
        let mut tr = tri_of([model.x[t[0] as usize], model.x[t[1] as usize], model.x[t[2] as usize]]);
        let r = mesh.tri_region[ti] as usize;
        if let Some(Some(sd)) = solids.get(r) {
            let c = geom::scale(geom::add(geom::add(mesh.nodes[t[0] as usize], mesh.nodes[t[1] as usize]), mesh.nodes[t[2] as usize]), 1.0 / 3.0);
            let probe = geom::add(c, geom::scale(tr.n, 0.05 * mesh.h));
            if sd.sdf(probe) < 0.0 { tr.n = geom::scale(tr.n, -1.0); }
        }
        tr
    };
    // Patches: each face's triangles binned on a grid so the whole enclosure stays below ~1500 patches.
    let mut face_list: Vec<(usize, usize)> = Vec::new();
    for (bi, bc) in bcs.iter().enumerate() { for f in model.faces_of(bc) { if !face_list.iter().any(|x| x.0 == f) { face_list.push((f, bi)); } } }
    let total_tris: usize = face_list.iter().map(|(f, _)| mesh.faces[*f].tris.len()).sum();
    if total_tris == 0 { return Err("radiation.noFaces".into()); }
    let total_area: f64 = face_list.iter().map(|(f, _)| mesh.faces[*f].tris.iter().map(|&t| tri_at(t as usize).a).sum::<f64>()).sum();
    let cell = if total_tris <= 1500 { 0.0 } else { (total_area / 1500.0).sqrt() };
    let mut patches: Vec<Patch> = Vec::new();
    for &(f, bi) in &face_list {
        let bc = bcs[bi];
        let (eps, amb) = (num(bc, "emissivity", 0.8).clamp(0.0, 1.0), num(bc, "ambient", 22.0));
        let mut bins: std::collections::BTreeMap<(i64, i64, i64), Vec<u32>> = std::collections::BTreeMap::new();
        for &ti in &mesh.faces[f].tris {
            let key = if cell > 0.0 { let c = centroid(&tri_at(ti as usize)); ((c[0] / cell).floor() as i64, (c[1] / cell).floor() as i64, (c[2] / cell).floor() as i64) } else { (ti as i64, 0, 0) };
            bins.entry(key).or_default().push(ti);
        }
        for (_, tris) in bins {
            let area = tris.iter().map(|&t| tri_at(t as usize).a).sum();
            patches.push(Patch { tris, area, bc: bi, eps, ambient: amb });
        }
    }
    let _ = u;
    // Blocking surfaces: every outer triangle of the bodies.
    let outer: Vec<Tri> = (0..mesh.tris.len()).filter(|&ti| { let o = mesh.tri_other[ti]; !model.is_body(o) }).map(tri_at).collect();
    let bvh = Bvh::new(outer);
    // Each patch's triangles (cut to at most 6 samples a patch: its largest triangles, scaled to its area).
    let samples: Vec<Vec<Tri>> = patches.iter().map(|p| {
        let mut ts: Vec<Tri> = p.tris.iter().map(|&t| tri_at(t as usize)).collect();
        if ts.len() > 6 {
            ts.sort_by(|a, b| b.a.partial_cmp(&a.a).unwrap());
            ts.truncate(6);
            let s: f64 = ts.iter().map(|t| t.a).sum();
            for t in ts.iter_mut() { t.a *= p.area / s; }
        }
        ts
    }).collect();
    let np = patches.len();
    let mut f = vec![0.0; np * np];
    for i in 0..np {
        for j in (i + 1)..np {
            let mut k = 0.0;
            for s in &samples[i] { for t in &samples[j] { k += kernel(s, t, &bvh, 0); } }
            // Reciprocity: A_i F_ij = A_j F_ji = k.
            f[i * np + j] = k / patches[i].area;
            f[j * np + i] = k / patches[j].area;
        }
    }
    // A row summing above one (integration error) is scaled back.
    let mut open = vec![0.0; np];
    for i in 0..np {
        let s: f64 = (0..np).map(|j| f[i * np + j]).sum();
        if s > 1.0 { for j in 0..np { f[i * np + j] /= s; } }
        open[i] = (1.0 - s.min(1.0)).max(0.0);
    }
    // I − diag(1 − ε) F, factored (partial pivoting).
    let mut a = vec![0.0; np * np];
    for i in 0..np { for j in 0..np { a[i * np + j] = if i == j { 1.0 } else { 0.0 } - (1.0 - patches[i].eps) * f[i * np + j]; } }
    let mut piv: Vec<usize> = (0..np).collect();
    for c in 0..np {
        let p = (c..np).max_by(|&x, &y| a[x * np + c].abs().partial_cmp(&a[y * np + c].abs()).unwrap()).unwrap();
        if p != c { for k in 0..np { a.swap(c * np + k, p * np + k); } piv.swap(c, p); }
        let d = a[c * np + c];
        if d.abs() < 1e-300 { return Err("radiation.singular".into()); }
        for r in (c + 1)..np {
            let m = a[r * np + c] / d;
            if m == 0.0 { continue; }
            a[r * np + c] = m;
            for k in (c + 1)..np { a[r * np + k] -= m * a[c * np + k]; }
        }
    }
    Ok(Some(Enclosure { patches, f, open, lu: a, piv, bcs: bcs.iter().map(|b| b.get("id").cloned().unwrap_or(Value::Null)).collect() }))
}

impl Enclosure {
    fn solve(&self, b: &[f64]) -> Vec<f64> {
        let n = self.patches.len();
        let mut x: Vec<f64> = self.piv.iter().map(|&p| b[p]).collect();
        for r in 0..n { for k in 0..r { x[r] -= self.lu[r * n + k] * x[k]; } }
        for r in (0..n).rev() { for k in (r + 1)..n { x[r] -= self.lu[r * n + k] * x[k]; } x[r] /= self.lu[r * n + r]; }
        x
    }

    /// Patch temperatures (K): area-weighted means of their triangles' corner temperatures (°C field).
    pub fn temperatures(&self, model: &Model, t: &[f64]) -> Vec<f64> {
        self.patches.iter().map(|p| {
            let (mut s, mut a) = (0.0, 0.0);
            for &ti in &p.tris {
                let tr = model.mesh.tris[ti as usize];
                let x = [model.x[tr[0] as usize], model.x[tr[1] as usize], model.x[tr[2] as usize]];
                let ar = tri_of(x).a;
                s += ar * (t[tr[0] as usize] + t[tr[1] as usize] + t[tr[2] as usize]) / 3.0;
                a += ar;
            }
            s / a.max(1e-300) + KELVIN
        }).collect()
    }

    /// Irradiation G (W/m²) of every patch for patch temperatures tk (K).
    pub fn irradiation(&self, tk: &[f64]) -> Vec<f64> {
        let n = self.patches.len();
        let amb: Vec<f64> = self.patches.iter().map(|p| SIGMA_SB * (p.ambient + KELVIN).powi(4)).collect();
        let b: Vec<f64> = (0..n).map(|i| { let p = &self.patches[i]; p.eps * SIGMA_SB * tk[i].powi(4) + (1.0 - p.eps) * self.open[i] * amb[i] }).collect();
        let j = self.solve(&b);
        (0..n).map(|i| (0..n).map(|k| self.f[i * n + k] * j[k]).sum::<f64>() + self.open[i] * amb[i]).collect()
    }

    /// Adds every patch's linearised radiation to the heat equation for the current temperatures t (°C).
    pub fn apply(&self, model: &Model, sys: &mut Scalar, t: &[f64]) {
        let tk = self.temperatures(model, t);
        let g = self.irradiation(&tk);
        for (i, p) in self.patches.iter().enumerate() {
            if p.eps <= 0.0 { continue; }
            let teq = (g[i] / SIGMA_SB).max(0.0).powf(0.25);
            let hr = p.eps * SIGMA_SB * (tk[i] * tk[i] + teq * teq) * (tk[i] + teq);
            robin_tris(model, sys, &p.tris, hr, hr * (teq - KELVIN));
        }
    }

    /// The net heat each condition's faces radiate away (W), and the view factors between the conditions
    /// (area-weighted, row: from), with what each sees of its surroundings.
    pub fn balance(&self, model: &Model, t: &[f64]) -> (Vec<f64>, Vec<Vec<f64>>, Vec<f64>) {
        let tk = self.temperatures(model, t);
        let g = self.irradiation(&tk);
        let nb = self.bcs.len();
        let n = self.patches.len();
        let mut q = vec![0.0; nb];
        let mut area = vec![0.0; nb];
        let mut vf = vec![vec![0.0; nb]; nb];
        let mut open = vec![0.0; nb];
        for (i, p) in self.patches.iter().enumerate() {
            q[p.bc] += p.area * p.eps * (SIGMA_SB * tk[i].powi(4) - g[i]);
            area[p.bc] += p.area;
            open[p.bc] += p.area * self.open[i];
            for k in 0..n { vf[p.bc][self.patches[k].bc] += p.area * self.f[i * n + k]; }
        }
        for b in 0..nb { if area[b] > 0.0 { open[b] /= area[b]; for c in 0..nb { vf[b][c] /= area[b]; } } }
        (q, vf, open)
    }

    pub fn summary(&self, model: &Model, t: &[f64]) -> Value {
        let (q, vf, open) = self.balance(model, t);
        json!({ "patches": self.patches.len(), "conditions": self.bcs, "heatOut": q, "viewFactors": vf, "open": open })
    }
}

/// ∫ h N Nᵀ and ∫ g N over triangles (quadratic triangles with their mid-side nodes).
fn robin_tris(model: &Model, sys: &mut Scalar, tris: &[u32], h: f64, g: f64) {
    let mesh = &model.mesh;
    for &ti in tris {
        let t = mesh.tris[ti as usize];
        let mut nodes: Vec<usize> = t.iter().map(|&q| q as usize).collect();
        if mesh.order() == 2 && !mesh.tri_mid.is_empty() { nodes.extend(mesh.tri_mid[ti as usize].iter().map(|&q| q as usize)); }
        let x: Vec<V3> = nodes.iter().map(|&q| model.x[q]).collect();
        let m = nodes.len();
        let mut ke = vec![0.0; m * m];
        for (w, nv) in fem::tri_points(&x) {
            for a in 0..m {
                sys.f[nodes[a]] += w * g * nv[a];
                for b in 0..m { ke[a * m + b] += w * h * nv[a] * nv[b]; }
            }
        }
        if h != 0.0 { sys.k.add_element(&nodes, &ke); }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    fn run(j: &str) -> Value {
        let b = crate::run_job_json(j, &mut |_, _| true).unwrap();
        crate::out::decode(&b).unwrap().0
    }

    /// Two directly opposed squares (side a, gap c): F = (2/(πX²)) (ln((1+X²)/√(1+2X²)) + 2X√(1+X²) atan(X/√(1+X²)) − 2X atan X), X = a/c.
    fn parallel_squares(x: f64) -> f64 {
        let s = (1.0 + x * x).sqrt();
        2.0 / (std::f64::consts::PI * x * x) * (((1.0 + x * x) / (1.0 + 2.0 * x * x).sqrt()).ln() + 2.0 * x * s * (x / s).atan() - 2.0 * x * x.atan())
    }

    fn plates(t1: f64, t2: f64, e1: f64, e2: f64) -> String {
        let face = |b: &str, z: f64, nz: f64| format!(r#"{{ "body": "{b}", "other": null, "c": [0, 0, {z}], "n": [0, 0, {nz}], "a": 10000 }}"#);
        format!(r#"{{ "analysis": "thermal", "unit": 0.001,
          "bodies": [ {{ "id": "a", "material": "steel", "shape": {{ "type": "box", "size": [100, 100, 10], "placement": {{ "position": [0, 0, -5] }} }} }},
                      {{ "id": "b", "material": "steel", "shape": {{ "type": "box", "size": [100, 100, 10], "placement": {{ "position": [0, 0, 105] }} }} }} ],
          "mesh": {{ "size": 10, "order": 1 }},
          "bcs": [ {{ "type": "bodyTemperature", "value": {t1}, "bodies": ["a"] }}, {{ "type": "bodyTemperature", "value": {t2}, "bodies": ["b"] }},
                   {{ "type": "surfaceRadiation", "id": "ra", "emissivity": {e1}, "ambient": 20, "faces": [{}] }},
                   {{ "type": "surfaceRadiation", "id": "rb", "emissivity": {e2}, "ambient": 20, "faces": [{}] }} ],
          "settings": {{}} }}"#, face("a", 0.0, 1.0), face("b", 100.0, -1.0))
    }

    #[test]
    fn opposed_squares_see_each_other_by_the_catalogue_view_factor() {
        let r = run(&plates(500.0, 20.0, 0.8, 0.6));
        let vf = &r["radiation"]["viewFactors"];
        let expect = parallel_squares(1.0);
        let fab = vf[0][1].as_f64().unwrap();
        let fba = vf[1][0].as_f64().unwrap();
        assert!((fab - expect).abs() < 0.015 * expect, "F_ab {fab} expected {expect}");
        assert!((fab - fba).abs() < 1e-9, "equal areas: F_ab {fab} = F_ba {fba}");
        assert!(vf[0][0].as_f64().unwrap().abs() < 1e-12, "a flat face does not see itself");
    }

    /// The heat between them and to the surroundings by the radiosity network of the two gray squares and a
    /// black ambient (with the catalogue view factor).
    #[test]
    fn opposed_squares_exchange_the_radiosity_network_heat() {
        let (t1, t2, ta): (f64, f64, f64) = (500.0 + 273.15, 20.0 + 273.15, 20.0 + 273.15);
        let (e1, e2) = (0.8, 0.6);
        let r = run(&plates(500.0, 20.0, e1, e2));
        let f = parallel_squares(1.0);
        let s = crate::fields::SIGMA_SB;
        let (eb1, eb2, eba) = (s * t1.powi(4), s * t2.powi(4), s * ta.powi(4));
        // J1 = e1 Eb1 + (1 − e1)(F J2 + (1 − F) Eba), J2 likewise: a 2 × 2 system.
        let (a11, a12, b1) = (1.0, -(1.0 - e1) * f, e1 * eb1 + (1.0 - e1) * (1.0 - f) * eba);
        let (a21, a22, b2) = (-(1.0 - e2) * f, 1.0, e2 * eb2 + (1.0 - e2) * (1.0 - f) * eba);
        let det = a11 * a22 - a12 * a21;
        let j1 = (b1 * a22 - a12 * b2) / det;
        let j2 = (a11 * b2 - a21 * b1) / det;
        let area = 0.1 * 0.1;
        let q1 = area * e1 * (eb1 - (f * j2 + (1.0 - f) * eba));
        let q2 = area * e2 * (eb2 - (f * j1 + (1.0 - f) * eba));
        let heat = &r["radiation"]["heatOut"];
        let (c1, c2) = (heat[0].as_f64().unwrap(), heat[1].as_f64().unwrap());
        assert!((c1 - q1).abs() < 0.01 * q1.abs(), "hot square {c1} W expected {q1} W");
        assert!((c2 - q2).abs() < 0.03 * q2.abs(), "cold square {c2} W expected {q2} W");
    }

    /// A shield between the squares blocks the view: they no longer see each other.
    #[test]
    fn a_shield_blocks_the_view() {
        let face = |b: &str, z: f64, nz: f64| format!(r#"{{ "body": "{b}", "other": null, "c": [0, 0, {z}], "n": [0, 0, {nz}], "a": 10000 }}"#);
        let job = format!(r#"{{ "analysis": "thermal", "unit": 0.001,
          "bodies": [ {{ "id": "a", "material": "steel", "shape": {{ "type": "box", "size": [100, 100, 10], "placement": {{ "position": [0, 0, -5] }} }} }},
                      {{ "id": "b", "material": "steel", "shape": {{ "type": "box", "size": [100, 100, 10], "placement": {{ "position": [0, 0, 105] }} }} }},
                      {{ "id": "s", "material": "steel", "shape": {{ "type": "box", "size": [300, 300, 4], "placement": {{ "position": [0, 0, 50] }} }} }} ],
          "mesh": {{ "size": 10, "order": 1 }},
          "bcs": [ {{ "type": "bodyTemperature", "value": 300, "bodies": ["a"] }}, {{ "type": "bodyTemperature", "value": 20, "bodies": ["b", "s"] }},
                   {{ "type": "surfaceRadiation", "emissivity": 0.9, "ambient": 20, "faces": [{}, {}] }} ],
          "settings": {{}} }}"#, face("a", 0.0, 1.0), face("b", 100.0, -1.0));
        let r = run(&job);
        let f = r["radiation"]["viewFactors"][0][0].as_f64().unwrap();
        assert!(f < 1e-3, "blocked view factor {f}");
    }
}
