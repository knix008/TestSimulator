//! Rotordynamics: whirl frequencies of a spinning shaft of beams against the spin speed (Campbell diagram)
//! and the critical speeds where a whirl frequency meets the spin (the 1× line).
//!
//! The shaft is made of beam members (spinning about each element's own axis); "disk" conditions add a
//! rigid disk (mass, polar and diametral inertia) at a beam end, "rotorBearing" a bearing (lateral and
//! axial springs, lateral damping) to the ground. The equations M q̈ + (C + Ω G) q̇ + K q = 0 (G the
//! gyroscopic matrix: lumped polar inertia of the beam elements and the disks) are reduced to the
//! undamped modes at standstill; at each speed the 2n × 2n state matrix gives the whirl frequencies,
//! their damping and, from the mode's orbit, forward or backward whirl.

use crate::geom::{self, V3};
use crate::members::{beam_axes, Kind};
use crate::model::{enabled, kind, num, Model};
use crate::out::Out;
use crate::structural::{assemble, modes};
use crate::Ctx;
use serde_json::{json, Value};

/// A 3 × 3 block added at (row node dofs, col node dofs).
struct Block { r: usize, c: usize, m: [[f64; 3]; 3] }

fn skew_t(a: V3, s: f64) -> [[f64; 3]; 3] {
    // s [a]×ᵀ: the gyroscopic coupling of the two rotations across the spin axis a.
    [[0.0, s * a[2], -s * a[1]], [-s * a[2], 0.0, s * a[0]], [s * a[1], -s * a[0], 0.0]]
}
fn outer(a: V3, s: f64) -> [[f64; 3]; 3] { let mut m = [[0.0; 3]; 3]; for i in 0..3 { for j in 0..3 { m[i][j] = s * a[i] * a[j]; } } m }
fn lateral(a: V3, s: f64) -> [[f64; 3]; 3] { let mut m = outer(a, -s); for i in 0..3 { m[i][i] += s; } m }

pub fn run_rotor(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let mesh = &model.mesh;
    if !mesh.members.iter().any(|m| matches!(m.kind, Kind::Beam { .. })) { return Err("rotor.noShaft".into()); }
    let nev = model.setting_u("modes", 8).clamp(1, 30);
    let nspeed = model.setting_u("speeds", 21).clamp(2, 200);
    let rpm_max = model.setting_f("speedMax", 30000.0).max(1.0);
    let zeta = model.setting_f("damping", 0.0).clamp(0.0, 0.5);
    let mut asm = ctx.sub(0.0, 0.2, |c| assemble(model, true, None, c))?;
    let nmesh = mesh.nnodes();
    let unit = model.unit();
    // Spin axis at each member node: the beam directions around it.
    let mut axis = vec![[0.0; 3]; nmesh];
    for m in &mesh.members {
        let Kind::Beam { .. } = &m.kind else { continue };
        for el in &m.elems {
            let d = geom::normalize(geom::sub(model.x[el[1] as usize], model.x[el[0] as usize]));
            for &n in &el[..2] { let a = &mut axis[n as usize]; let s = if geom::dot(*a, d) < 0.0 { -1.0 } else { 1.0 }; *a = geom::add(*a, geom::scale(d, s)); }
        }
    }
    for a in axis.iter_mut() { *a = geom::normalize(*a); }
    let rots: Vec<Option<usize>> = (0..nmesh).map(|n| asm.rot_dof(n, 0, nmesh)).collect();
    let rdof = |n: usize| rots[n];
    // Gyroscopic blocks of the beam elements (half the element's polar inertia at each end).
    let mut gyro: Vec<Block> = Vec::new();
    for m in &mesh.members {
        let Kind::Beam { section, y } = &m.kind else { continue };
        let rho = model.mats[m.region as usize].density;
        let s = section.props(unit)?;
        for el in &m.elems {
            let (xa, xb) = (model.x[el[0] as usize], model.x[el[1] as usize]);
            let ax = beam_axes(xa, xb, *y);
            let jp = rho * (s.iy + s.iz) * geom::norm(geom::sub(xb, xa)) / 2.0;
            for &n in &el[..2] { if let Some(r) = rdof(n as usize) { gyro.push(Block { r, c: r, m: skew_t(ax[0], jp) }); } }
        }
    }
    // Disks and bearings.
    let mut damp: Vec<Block> = Vec::new();
    let mut disks = Vec::new();
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        let nodes = mesh.face_nodes(&model.faces_of(bc));
        match kind(bc) {
            "disk" => {
                let (mass, ip, id) = (num(bc, "mass", 0.0), num(bc, "ip", 0.0), num(bc, "id", 0.0));
                let share = 1.0 / nodes.len().max(1) as f64;
                for &n in &nodes {
                    let n = n as usize;
                    let a = axis[n];
                    for c in 0..3 { asm.m.as_mut().unwrap().add(3 * n + c, 3 * n + c, mass * share); }
                    if let Some(r) = rdof(n) {
                        // Inertia tensor Id (1 − a aᵀ) + Ip a aᵀ on the rotations.
                        let mut t = lateral(a, id * share);
                        let p = outer(a, ip * share);
                        for i in 0..3 { for j in 0..3 { t[i][j] += p[i][j]; } }
                        for i in 0..3 { for j in 0..3 { asm.m.as_mut().unwrap().add(r + i, r + j, t[i][j]); } }
                        gyro.push(Block { r, c: r, m: skew_t(a, ip * share) });
                    }
                }
                disks.push(json!({ "id": bc.get("id").cloned().unwrap_or(Value::Null), "mass": mass, "ip": ip, "diametral": id }));
            }
            "rotorBearing" => {
                let (k, ka, c) = (num(bc, "stiffness", 1e8), num(bc, "axialStiffness", 1e6), num(bc, "damping", 0.0));
                let share = 1.0 / nodes.len().max(1) as f64;
                for &n in &nodes {
                    let n = n as usize;
                    let a = axis[n];
                    let mut t = lateral(a, k * share);
                    let ax = outer(a, ka * share);
                    for i in 0..3 { for j in 0..3 { t[i][j] += ax[i][j]; } }
                    for i in 0..3 { for j in 0..3 { asm.k.add(3 * n + i, 3 * n + j, t[i][j]); } }
                    if c > 0.0 { damp.push(Block { r: 3 * n, c: 3 * n, m: lateral(a, c * share) }); }
                    // The shaft's free spin (rotation about its axis) is held softly: no 0 Hz mode in the way.
                    if let Some(r) = rdof(n) { let t = outer(a, 1e-6 * k * share * 1e-4); for i in 0..3 { for j in 0..3 { asm.k.add(r + i, r + j, t[i][j]); } } }
                }
            }
            _ => {}
        }
    }
    // Undamped modes at standstill (a few spare for rigid spin and axial modes).
    let (w2, phi) = ctx.sub(0.2, 0.8, |c| modes(model, &asm, nev + 2, c))?;
    let m = asm.m.as_ref().unwrap();
    let keep: Vec<usize> = (0..w2.len()).filter(|&i| w2[i].sqrt() / (2.0 * std::f64::consts::PI) > 0.05).take(nev).collect();
    if keep.is_empty() { return Err("rotor.noModes".into()); }
    let n = keep.len();
    // Mass-normalised shapes.
    let shapes: Vec<Vec<f64>> = keep.iter().map(|&i| {
        let p = &phi[i];
        let mp = m.mul(p);
        let s = p.iter().zip(mp.iter()).map(|(a, b)| a * b).sum::<f64>().sqrt().max(1e-300);
        p.iter().map(|v| v / s).collect()
    }).collect();
    let omega: Vec<f64> = keep.iter().map(|&i| w2[i].max(0.0).sqrt()).collect();
    let reduce = |blocks: &[Block]| -> Vec<Vec<f64>> {
        let mut out = vec![vec![0.0; n]; n];
        for b in blocks {
            for (i, pi) in shapes.iter().enumerate() {
                for (j, pj) in shapes.iter().enumerate() {
                    let mut s = 0.0;
                    for r in 0..3 { for c in 0..3 { s += pi[b.r + r] * b.m[r][c] * pj[b.c + c]; } }
                    out[i][j] += s;
                }
            }
        }
        out
    };
    let g = reduce(&gyro);
    let mut cm = reduce(&damp);
    for i in 0..n { cm[i][i] += 2.0 * zeta * omega[i]; }
    // Whirl sense from a node's orbit: the node that moves most across the axis in the first mode.
    let probe = (0..nmesh).filter(|&i| rdof(i).is_some()).max_by(|&a, &b| {
        let l = |i: usize| { let a3 = axis[i]; let u = [shapes[0][3 * i], shapes[0][3 * i + 1], shapes[0][3 * i + 2]]; geom::norm(geom::sub(u, geom::scale(a3, geom::dot(u, a3)))) };
        l(a).partial_cmp(&l(b)).unwrap()
    }).unwrap_or(0);
    let mut speeds = Vec::new();
    let mut curves: Vec<Vec<(f64, f64, i8)>> = vec![Vec::new(); n]; // per sorted index: (frequency Hz, damping ratio, whirl ±1)
    let mut unstable = false;
    for si in 0..nspeed {
        let rpm = rpm_max * si as f64 / (nspeed - 1) as f64;
        let w = rpm * 2.0 * std::f64::consts::PI / 60.0;
        // State matrix [[0, I], [−Ω², −(C + w G)]].
        let nn = 2 * n;
        let mut a = vec![vec![0.0; nn]; nn];
        for i in 0..n {
            a[i][n + i] = 1.0;
            a[n + i][i] = -omega[i] * omega[i];
            for j in 0..n { a[n + i][n + j] = -(cm[i][j] + w * g[i][j]); }
        }
        let eig = crate::dense::eigen_general(&a)?;
        // One of each conjugate pair (positive frequency), sorted by frequency.
        let mut list: Vec<(f64, f64, i8, f64)> = Vec::new();
        for (re, im) in &eig {
            if *im <= 1e-9 * (1.0 + im.abs() + re.abs()) { continue; }
            let lam = (*re, *im);
            let vec = crate::dense::eigvec_general(&a, lam)?;
            // Physical displacement at the probe: Σ shape_k · x_k (first n entries).
            let u = |c: usize| -> (f64, f64) { let mut s = (0.0, 0.0); for k in 0..n { let v = shapes[k][3 * probe + c]; s.0 += v * vec[k].0; s.1 += v * vec[k].1; } s };
            let (ux, uy, uz) = (u(0), u(1), u(2));
            // Orbit sense about the spin axis: Im(conj(p) q) of two lateral directions (p, q, a) right-handed.
            let a3 = axis[probe];
            let (pdir, qdir) = { let p = beam_axes([0.0; 3], a3, if a3[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [0.0, 1.0, 0.0] }); (p[1], p[2]) };
            let proj = |d: V3| (ux.0 * d[0] + uy.0 * d[1] + uz.0 * d[2], ux.1 * d[0] + uy.1 * d[1] + uz.1 * d[2]);
            let (pp, qq) = (proj(pdir), proj(qdir));
            // x(t) = Re(φ e^{iωt}): the orbit's turn about a, p q̇ − q ṗ = −ω (Re p Im q − Re q Im p); forward when > 0.
            let sense = pp.0 * qq.1 - pp.1 * qq.0;
            let lateral = (pp.0 * pp.0 + pp.1 * pp.1 + qq.0 * qq.0 + qq.1 * qq.1).sqrt();
            let whirl = if sense < 0.0 { 1 } else { -1 };
            let f = im / (2.0 * std::f64::consts::PI);
            let zr = -re / (re * re + im * im).sqrt();
            if *re > 1e-9 * im.abs() { unstable = true; }
            list.push((f, zr, whirl, lateral));
        }
        // Modes that barely move across the axis (torsion, axial) do not whirl.
        let top = list.iter().map(|p| p.3).fold(0.0, f64::max);
        let mut list: Vec<(f64, f64, i8)> = list.into_iter().map(|p| (p.0, p.1, if p.3 < 1e-3 * top { 0 } else { p.2 })).collect();
        list.sort_by(|x, y| x.0.partial_cmp(&y.0).unwrap());
        for (k, c) in curves.iter_mut().enumerate() { c.push(list.get(k).copied().unwrap_or((f64::NAN, 0.0, 0))); }
        speeds.push(rpm);
        if si % 4 == 0 { ctx.step(0.8 + 0.18 * si as f64 / nspeed as f64, "progress.rotor")?; }
    }
    // Critical speeds: where a curve meets f = rpm / 60.
    let mut critical = Vec::new();
    for (k, c) in curves.iter().enumerate() {
        for i in 1..speeds.len() {
            let d0 = c[i - 1].0 - speeds[i - 1] / 60.0;
            let d1 = c[i].0 - speeds[i] / 60.0;
            // Lateral whirls only (an unbalance does not drive torsion or axial modes).
            if c[i].2 == 0 { continue; }
            if d0.is_finite() && d1.is_finite() && d0 > 0.0 && d1 <= 0.0 {
                let t = d0 / (d0 - d1);
                let rpm = speeds[i - 1] + t * (speeds[i] - speeds[i - 1]);
                critical.push(json!({ "mode": k + 1, "rpm": rpm, "frequency": rpm / 60.0, "whirl": match c[i].2 { 1 => "forward", -1 => "backward", _ => "none" } }));
            }
        }
    }
    if unstable { out.note("rotor.unstable"); }
    // Standstill mode shapes for the 3D view.
    let nc = mesh.ncorner;
    let modes_json: Vec<Value> = shapes.iter().enumerate().map(|(i, p)| {
        let mag: Vec<f64> = (0..nc).map(|j| (p[3 * j].powi(2) + p[3 * j + 1].powi(2) + p[3 * j + 2].powi(2)).sqrt()).collect();
        let mx = mag.iter().cloned().fold(0.0, f64::max).max(1e-300);
        let field = out.f32s(&mag.iter().map(|v| v / mx).collect::<Vec<_>>());
        let vector = out.f32s(&(0..3 * nc).map(|j| p[j] / mx).collect::<Vec<_>>());
        json!({ "mode": i + 1, "frequency": omega[i] / (2.0 * std::f64::consts::PI), "field": field, "vector": vector })
    }).collect();
    out.set("modes", Value::Array(modes_json));
    out.set("rotor", json!({
        "speeds": speeds,
        "curves": curves.iter().map(|c| json!({ "frequency": c.iter().map(|p| p.0).collect::<Vec<_>>(), "damping": c.iter().map(|p| p.1).collect::<Vec<_>>(), "whirl": c.iter().map(|p| p.2).collect::<Vec<_>>() })).collect::<Vec<_>>(),
        "critical": critical, "disks": disks, "probe": probe,
    }));
    crate::structural::summary(model, out)?;
    // The disks' mass with the shaft's.
    let disk_mass: f64 = disks.iter().map(|d| d["mass"].as_f64().unwrap_or(0.0)).sum();
    if let Some(m) = out.json.get("mass").and_then(|v| v.as_f64()) { out.set("mass", json!(m + disk_mass)); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::out::decode;
    use crate::run_job_json;

    /// A disk at the end of a light cantilever shaft: forward and backward whirl from
    /// (k11 − m ω²)(k22 − Id ω² ± Ip Ω ω) − k12² = 0 (+ forward).
    fn overhung(omega_spin: f64, forward: bool, m: f64, ip: f64, id: f64, k: [f64; 3]) -> f64 {
        let s = if forward { 1.0 } else { -1.0 };
        let f = |w: f64| (k[0] - m * w * w) * (k[2] - id * w * w + s * ip * omega_spin * w) - k[1] * k[1];
        // The lowest positive root, bracketed from below.
        let (mut a, mut b) = (1e-3, 1e-3);
        while f(b).signum() == f(a).signum() { b *= 1.05; }
        for _ in 0..200 { let c = 0.5 * (a + b); if f(c).signum() == f(a).signum() { a = c; } else { b = c; } }
        0.5 * (a + b)
    }

    #[test]
    fn an_overhung_disk_whirls_forward_up_and_backward_down() {
        let (l, d, e) = (0.3f64, 0.02f64, 2e11);
        let (m, ip, id) = (5.0, 0.04, 0.02);
        let rpm = 30000.0;
        let job = format!(r#"{{ "analysis": "rotor", "unit": 0.001,
          "materials": {{ "light": {{ "name": "light", "young": {e}, "poisson": 0.3, "density": 785 }} }},
          "bodies": [{{ "id": "s", "material": "light", "shape": {{ "type": "beam", "length": 300, "section": {{ "kind": "circle", "diameter": 20 }}, "placement": {{ "position": [150, 0, 0] }} }} }}],
          "mesh": {{ "size": 15 }},
          "bcs": [ {{ "type": "fixed", "faces": [{{ "body": "s", "c": [0, 0, 0], "n": [-1, 0, 0], "a": 314.16 }}] }},
                   {{ "type": "disk", "mass": {m}, "ip": {ip}, "id": {id}, "faces": [{{ "body": "s", "c": [300, 0, 0], "n": [1, 0, 0], "a": 314.16 }}] }} ],
          "settings": {{ "speedMax": {rpm}, "speeds": 7, "modes": 6 }} }}"#);
        let bytes = run_job_json(&job, &mut |_, _| true).unwrap_or_else(|e| panic!("{e}"));
        let (v, _) = decode(&bytes).unwrap();
        let i = std::f64::consts::PI * d.powi(4) / 64.0;
        let ei = e * i;
        let k = [12.0 * ei / l.powi(3), -6.0 * ei / l.powi(2), 4.0 * ei / l];
        let curves = v["rotor"]["curves"].as_array().unwrap();
        let at = |c: &serde_json::Value, s: usize| (c["frequency"][s].as_f64().unwrap(), c["whirl"][s].as_i64().unwrap());
        let last = v["rotor"]["speeds"].as_array().unwrap().len() - 1;
        let spin = rpm * 2.0 * std::f64::consts::PI / 60.0;
        for (s, w) in [(0usize, 0.0), (last, spin)] {
            let ff = overhung(w, true, m, ip, id, k) / (2.0 * std::f64::consts::PI);
            let fb = overhung(w, false, m, ip, id, k) / (2.0 * std::f64::consts::PI);
            let near = |f: f64, want: i64| curves.iter().map(|c| at(c, s)).filter(|p| want == 0 || p.1 == want).map(|p| (p.0 - f).abs() / f).fold(f64::INFINITY, f64::min);
            assert!(near(ff, if s == 0 { 0 } else { 1 }) < 0.015, "forward {ff} Hz at speed {s}: {:?}", curves.iter().map(|c| at(c, s)).collect::<Vec<_>>());
            assert!(near(fb, if s == 0 { 0 } else { -1 }) < 0.015, "backward {fb} Hz at speed {s}");
        }
        // The split grows with speed; a critical speed is found on the forward branch.
        let ff = overhung(spin, true, m, ip, id, k);
        let fb = overhung(spin, false, m, ip, id, k);
        assert!(ff > fb);
        assert!(!v["rotor"]["critical"].as_array().unwrap().is_empty());
        assert!(v["modes"].as_array().unwrap().len() >= 2);
    }
}
