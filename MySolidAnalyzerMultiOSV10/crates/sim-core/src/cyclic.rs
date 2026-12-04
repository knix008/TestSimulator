//! Cyclic symmetry: one sector of a part made of N equal sectors around an axis (a disc with holes, a
//! bladed wheel) stands for the whole.
//!
//! The faces of a `cyclic` condition are the sector's two cut faces; they are told apart by their angle
//! about the axis (the high one α = 2π/N past the low one). Each node of the high face is turned back
//! by α onto the low face and tied to the point it lands on (inside a low-face triangle: the meshes of
//! the two faces need not match) by a stiff penalty:
//!
//!   harmonic index k, φ = kα:   u_high = R(α) (cos φ · u_low)          (k = 0, and k = N/2 with cos φ = −1)
//!                               u_high^C = R(α) (cos φ u_low^C − sin φ u_low^S)
//!                               u_high^S = R(α) (sin φ u_low^C + cos φ u_low^S)   (else, two real copies C, S)
//!
//! A static solution is the k = 0 response (every sector loaded alike); a modal one is solved for every
//! index k = 0 … N/2, the doubled modes of 0 < k < N/2 counted once.
use crate::geom::{self, V3};
use crate::model::{enabled, kind, num, vec3, Model};
use crate::sparse::Csr;

/// A node of the high face and where it lands on the low face: the low triangle's nodes (its corners,
/// and its mid-side nodes on a quadratic mesh) with their shape-function weights there.
pub struct Link {
    pub high: usize,
    pub low: Vec<usize>,
    pub w: Vec<f64>,
}

pub struct Cyclic {
    pub sectors: usize,
    pub alpha: f64,
    /// The turn by α about the axis.
    pub r: [[f64; 3]; 3],
    pub links: Vec<Link>,
    /// The penalty stiffness of each tie (N/m).
    pub penalty: f64,
}

/// Rotation by `angle` (rad) about the unit axis `a` (Rodrigues).
pub fn rotation_about(a: V3, angle: f64) -> [[f64; 3]; 3] {
    let (c, s) = (angle.cos(), angle.sin());
    let t = 1.0 - c;
    [
        [c + a[0] * a[0] * t, a[0] * a[1] * t - a[2] * s, a[0] * a[2] * t + a[1] * s],
        [a[1] * a[0] * t + a[2] * s, c + a[1] * a[1] * t, a[1] * a[2] * t - a[0] * s],
        [a[2] * a[0] * t - a[1] * s, a[2] * a[1] * t + a[0] * s, c + a[2] * a[2] * t],
    ]
}

fn mat_vec(m: &[[f64; 3]; 3], v: V3) -> V3 { [0, 1, 2].map(|i| m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]) }

/// The angle wrapped into (−π, π].
fn wrap(a: f64) -> f64 {
    let tau = 2.0 * std::f64::consts::PI;
    let mut x = a % tau;
    if x > std::f64::consts::PI { x -= tau; }
    if x <= -std::f64::consts::PI { x += tau; }
    x
}

/// Closest point of triangle abc to p: barycentric weights (clamped to the triangle) and the distance.
fn closest(p: V3, a: V3, b: V3, c: V3) -> ([f64; 3], f64) {
    let ab = geom::sub(b, a);
    let ac = geom::sub(c, a);
    let ap = geom::sub(p, a);
    let (d1, d2) = (geom::dot(ab, ap), geom::dot(ac, ap));
    if d1 <= 0.0 && d2 <= 0.0 { return ([1.0, 0.0, 0.0], geom::norm(ap)); }
    let bp = geom::sub(p, b);
    let (d3, d4) = (geom::dot(ab, bp), geom::dot(ac, bp));
    if d3 >= 0.0 && d4 <= d3 { return ([0.0, 1.0, 0.0], geom::norm(bp)); }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 { let v = d1 / (d1 - d3); return ([1.0 - v, v, 0.0], geom::norm(geom::sub(p, geom::add(a, geom::scale(ab, v))))); }
    let cp = geom::sub(p, c);
    let (d5, d6) = (geom::dot(ab, cp), geom::dot(ac, cp));
    if d6 >= 0.0 && d5 <= d6 { return ([0.0, 0.0, 1.0], geom::norm(cp)); }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 { let w = d2 / (d2 - d6); return ([1.0 - w, 0.0, w], geom::norm(geom::sub(p, geom::add(a, geom::scale(ac, w))))); }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && (d4 - d3) >= 0.0 && (d5 - d6) >= 0.0 {
        let w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return ([0.0, 1.0 - w, w], geom::norm(geom::sub(p, geom::add(b, geom::scale(geom::sub(c, b), w)))));
    }
    let denom = 1.0 / (va + vb + vc);
    let (v, w) = (vb * denom, vc * denom);
    let q = geom::add(a, geom::add(geom::scale(ab, v), geom::scale(ac, w)));
    ([1.0 - v - w, v, w], geom::norm(geom::sub(p, q)))
}

/// The job's cyclic symmetry (its first `cyclic` condition), None without one.
pub fn plan(model: &Model) -> Result<Option<Cyclic>, String> {
    let Some(bc) = model.job.bcs.iter().find(|b| enabled(b) && kind(b) == "cyclic") else { return Ok(None) };
    let sectors = num(bc, "sectors", 0.0).round();
    if !(sectors >= 2.0 && sectors <= 720.0) { return Err("bc.cyclicSectors".into()); }
    let sectors = sectors as usize;
    let alpha = 2.0 * std::f64::consts::PI / sectors as f64;
    let axis = geom::normalize(vec3(bc, "axis").unwrap_or([0.0, 0.0, 1.0]));
    if !(geom::norm(axis) > 0.5) { return Err("bc.cyclicSectors".into()); }
    let origin = vec3(bc, "origin").unwrap_or([0.0; 3]);
    let mesh = &model.mesh;
    let faces = model.faces_of(bc);
    // The plane across the axis: the angle of a point about it.
    let e1 = geom::normalize(geom::cross(axis, if axis[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] }));
    let e2 = geom::cross(axis, e1);
    let angle = |p: V3| { let d = geom::sub(p, origin); geom::dot(d, e2).atan2(geom::dot(d, e1)) };
    // Two groups of faces by angle: those near the first face's, and the others.
    let first = faces.first().map(|&f| angle(mesh.faces[f].centroid)).ok_or("bc.cyclicAngle")?;
    let (mut g1, mut g2): (Vec<usize>, Vec<usize>) = (Vec::new(), Vec::new());
    for &f in &faces { if wrap(angle(mesh.faces[f].centroid) - first).abs() < alpha / 3.0 { g1.push(f) } else { g2.push(f) } }
    if g2.is_empty() { return Err("bc.cyclicAngle".into()); }
    let mean = |g: &[usize]| -> f64 {
        let (mut sx, mut sy) = (0.0, 0.0);
        for &f in g { let a = angle(mesh.faces[f].centroid); sx += a.cos(); sy += a.sin(); }
        sy.atan2(sx)
    };
    let d = wrap(mean(&g2) - mean(&g1));
    let (low, high) = if (d - alpha).abs() < 0.15 * alpha { (g1, g2) } else if (d + alpha).abs() < 0.15 * alpha { (g2, g1) } else { return Err(format!("bc.cyclicAngle:{:.1}", d.abs().to_degrees())) };
    let r = rotation_about(axis, alpha);
    let back = rotation_about(axis, -alpha);
    // The low face's triangles (and their mid-side nodes, edges 01, 12, 20, on a quadratic mesh).
    let quad = !mesh.tri_mid.is_empty();
    let tris: Vec<([usize; 3], [usize; 3])> = low.iter().flat_map(|&f| mesh.faces[f].tris.iter().map(|&t| {
        let tr = mesh.tris[t as usize];
        let mid = if quad { let m = mesh.tri_mid[t as usize]; [m[0] as usize, m[1] as usize, m[2] as usize] } else { [0; 3] };
        ([tr[0] as usize, tr[1] as usize, tr[2] as usize], mid)
    })).collect();
    let mut links = Vec::new();
    let mut missed = 0usize;
    let high_nodes = mesh.face_nodes(&high);
    for &h in &high_nodes {
        let p = mesh.nodes[h as usize];
        let q = geom::add(origin, mat_vec(&back, geom::sub(p, origin)));
        let mut best = (f64::INFINITY, 0usize, [0.0; 3]);
        for (ti, (t, _)) in tris.iter().enumerate() {
            let (w, dist) = closest(q, mesh.nodes[t[0]], mesh.nodes[t[1]], mesh.nodes[t[2]]);
            if dist < best.0 { best = (dist, ti, w); }
        }
        if best.0 > 0.5 * mesh.h { missed += 1; continue; }
        let (t, mid) = tris[best.1];
        let l = best.2;
        let link = if quad {
            // Six-node triangle: corners Lᵢ(2Lᵢ − 1), mid-sides 4LᵢLⱼ.
            Link { high: h as usize, low: vec![t[0], t[1], t[2], mid[0], mid[1], mid[2]],
                   w: vec![l[0] * (2.0 * l[0] - 1.0), l[1] * (2.0 * l[1] - 1.0), l[2] * (2.0 * l[2] - 1.0), 4.0 * l[0] * l[1], 4.0 * l[1] * l[2], 4.0 * l[2] * l[0]] }
        } else { Link { high: h as usize, low: t.to_vec(), w: l.to_vec() } };
        links.push(link);
    }
    // The cut faces must be the same shape turned by α (else the sector is not a sector of N).
    if links.is_empty() || missed * 10 > high_nodes.len() { return Err("bc.cyclicMatch".into()); }
    let e_ref = model.mats.iter().map(|m| m.young).fold(0.0, f64::max);
    // Three times an element's stiffness: stiff enough to tie (frequencies within a fraction of a per cent of
    // the whole part's), soft enough that the eigensolver still converges (a hundred times stalled it).
    let penalty = 3.0 * e_ref * mesh.h * model.unit();
    Ok(Some(Cyclic { sectors, alpha, r, links, penalty }))
}

impl Cyclic {
    /// The node lists to add to a matrix pattern (each high node with its low triangle).
    pub fn pattern_lists(&self) -> Vec<Vec<u32>> {
        self.links.iter().map(|l| std::iter::once(l.high as u32).chain(l.low.iter().map(|&n| n as u32)).collect()).collect()
    }

    /// The tie equations (dof, coefficient) for harmonic index k: one copy (offset 0) when sin φ = 0,
    /// else two copies, the second at offset n.
    pub fn rows(&self, k: usize, n: usize) -> Vec<Vec<(usize, f64)>> {
        let phi = k as f64 * self.alpha;
        let (c, s) = (phi.cos(), if (k * 2) % self.sectors == 0 { 0.0 } else { phi.sin() });
        let c = if s == 0.0 { c.signum() } else { c };
        let doubled = s != 0.0;
        let mut out = Vec::new();
        for l in &self.links {
            for d in 0..3 {
                // Copy C: u_h − R (c u_l − s u_l^S).
                let mut row = vec![(3 * l.high + d, 1.0)];
                for (i, &ln) in l.low.iter().enumerate() {
                    for e in 0..3 {
                        let a = l.w[i] * self.r[d][e];
                        if a == 0.0 { continue; }
                        row.push((3 * ln + e, -a * c));
                        if doubled { row.push((n + 3 * ln + e, a * s)); }
                    }
                }
                out.push(row);
                if doubled {
                    // Copy S: u_h^S − R (s u_l + c u_l^S).
                    let mut row = vec![(n + 3 * l.high + d, 1.0)];
                    for (i, &ln) in l.low.iter().enumerate() {
                        for e in 0..3 {
                            let a = l.w[i] * self.r[d][e];
                            if a == 0.0 { continue; }
                            row.push((3 * ln + e, -a * s));
                            row.push((n + 3 * ln + e, -a * c));
                        }
                    }
                    out.push(row);
                }
            }
        }
        out
    }

    /// Whether harmonic index k needs two copies.
    pub fn doubled(&self, k: usize) -> bool { (k * 2) % self.sectors != 0 }

    /// K += p Σ aᵀa over the tie equations (the pattern must hold their entries).
    pub fn add_penalty(&self, k: &mut Csr, rows: &[Vec<(usize, f64)>]) {
        for row in rows {
            for &(a, va) in row { for &(b, vb) in row { k.add(a, b, self.penalty * va * vb); } }
        }
    }

    /// A matrix of size n made a doubled one (2n: two uncoupled copies) with room for the ties.
    pub fn doubled_matrix(&self, a: &Csr, with_ties: bool) -> Csr {
        let n = a.n;
        let mut rows: Vec<Vec<u32>> = Vec::with_capacity(2 * n);
        for copy in 0..2 {
            for i in 0..n { rows.push(a.col[a.rowptr[i]..a.rowptr[i + 1]].iter().map(|&j| j + (copy * n) as u32).collect()); }
        }
        if with_ties {
            // Every dof of a tie couples with every other, in both copies.
            for l in &self.links {
                let nodes: Vec<usize> = std::iter::once(l.high).chain(l.low.iter().copied()).collect();
                let dofs: Vec<u32> = (0..2).flat_map(|copy| nodes.iter().flat_map(move |&nd| (0..3).map(move |c| (copy * n + 3 * nd + c) as u32))).collect();
                for &i in &dofs { rows[i as usize].extend_from_slice(&dofs); }
            }
        }
        for r in rows.iter_mut() { r.sort_unstable(); r.dedup(); }
        let mut out = Csr::from_rows(rows);
        for copy in 0..2 {
            for i in 0..n {
                for p in a.rowptr[i]..a.rowptr[i + 1] {
                    out.add(copy * n + i, copy * n + a.col[p] as usize, a.val[p]);
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use crate::run_job_json;

    /// An annular disc (bore 40, outside 100, 8 thick) held at its bore: the whole, or a 45° sector with
    /// cyclic symmetry of 8.
    fn disc(analysis: &str, sector: bool, extra: &str, settings: &str) -> serde_json::Value {
        let (shape, bore, cut) = if sector {
            // The sector's outline in XY: the outer arc out, the inner arc back (fine segments: a true arc).
            let n = 24;
            let a = std::f64::consts::FRAC_PI_4;
            let mut pts: Vec<String> = (0..=n).map(|i| { let t = a * i as f64 / n as f64; format!("[{:.6}, {:.6}]", 50.0 * t.cos(), 50.0 * t.sin()) }).collect();
            pts.extend((0..=n).rev().map(|i| { let t = a * i as f64 / n as f64; format!("[{:.6}, {:.6}]", 20.0 * t.cos(), 20.0 * t.sin()) }));
            let rc = 20.0 * (a / 2.0).sin() / (a / 2.0);
            let (c, s) = ((a / 2.0).cos(), (a / 2.0).sin());
            (format!(r#"{{ "type": "extrude", "points": [{}], "height": 8 }}"#, pts.join(", ")),
             format!(r#"{{ "body": "d", "c": [{:.4}, {:.4}, 0], "n": [{:.4}, {:.4}, 0], "a": {:.4} }}"#, rc * c, rc * s, -c, -s, 20.0 * a * 8.0),
             format!(r#", {{ "id": "cy", "type": "cyclic", "sectors": 8, "axis": [0, 0, 1], "origin": [0, 0, 0], "faces": [
                 {{ "body": "d", "c": [35, 0, 0], "n": [0, -1, 0], "a": 240 }},
                 {{ "body": "d", "c": [{:.4}, {:.4}, 0], "n": [{:.4}, {:.4}, 0], "a": 240 }}] }}"#, 35.0 * a.cos(), 35.0 * a.sin(), -a.sin(), a.cos()))
        } else {
            (r#"{ "type": "tube", "outer": 50, "inner": 20, "height": 8 }"#.to_string(), r#"{ "body": "d", "c": [0, 0, 0], "n": [0, 0, 0], "a": 1005.3 }"#.to_string(), String::new())
        };
        let job = format!(r#"{{ "analysis": "{analysis}", "unit": 0.001,
          "bodies": [{{ "id": "d", "material": "steel", "shape": {shape} }}],
          "mesh": {{ "size": 4, "order": 2 }},
          "bcs": [ {{ "id": "fix", "type": "fixed", "faces": [{bore}] }}{cut}{extra} ],
          "settings": {{ {settings} }} }}"#);
        crate::out::decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0
    }

    #[test]
    fn a_spinning_sector_strains_like_the_whole_disc() {
        let spin = r#", { "type": "rotation", "omega": 2000, "axis": [0, 0, 1], "origin": [0, 0, 0] }"#;
        let whole = disc("static", false, spin, "");
        let sector = disc("static", true, spin, "");
        // (Displacements only: the largest stress sits on the clamped bore's edges, a singularity whose value
        // depends on the mesh.)
        for key in ["displacement"] {
            let (a, b) = (whole["result"]["max"][key].as_f64().unwrap(), sector["result"]["max"][key].as_f64().unwrap());
            assert!((a - b).abs() / a < 0.03, "{key}: whole {a} sector {b}");
        }
    }

    #[test]
    fn a_sector_finds_the_whole_discs_frequencies_over_its_harmonic_indices() {
        let whole = disc("modal", false, "", r#""modes": 12"#);
        let sector = disc("modal", true, "", r#""modes": 2"#);
        // The whole disc's distinct frequencies (pairs of the same frequency once).
        let mut fw: Vec<f64> = whole["modes"].as_array().unwrap().iter().map(|m| m["frequency"].as_f64().unwrap()).collect();
        fw.dedup_by(|a, b| (*a - *b).abs() < 0.01 * *b);
        let fs: Vec<f64> = sector["modes"].as_array().unwrap().iter().map(|m| m["frequency"].as_f64().unwrap()).collect();
        assert!(sector["modes"][0]["harmonic"].is_u64());
        for (i, f) in fw.iter().take(6).enumerate() {
            assert!((f - fs[i]).abs() / f < 0.03, "mode {i}: whole {f} sector {} (whole {fw:?}, sector {fs:?})", fs[i]);
        }
    }
}
