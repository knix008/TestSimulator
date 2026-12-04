//! Structure–acoustic coupling (vibro-acoustics): elastic bodies and the acoustic fluid around or inside
//! them (bodies of a material with a sound speed and no stiffness) on one mesh, sharing the interface
//! nodes. With the pressure p and the displacement u,
//!
//!   (K_s − ω² M_s) u − R p = F                 (the fluid's pressure loads the walls)
//!   (K_f + iω D_f − ω² M_f) p − ω² Rᵀ u = iω F_v   (the walls' acceleration drives the fluid)
//!
//! K_f = ∫ (1/ρ) ∇N∇Nᵀ, M_f = ∫ NNᵀ/(ρc²), D_f = ∫ NNᵀ/Z on absorbing faces, R = ∫_Γ N_u n N_pᵀ over the
//! interface (n out of the fluid). The two fields are expanded in bases of their own: the structure's
//! modes in vacuo and the fluid's modes with rigid walls, each enriched with its static response to the
//! other field's modes (so the interface pressure and motion are represented, which the modes alone
//! converge to slowly), then Rayleigh–Ritz on each. The coupled problem in those coordinates is small
//! and dense: its eigenvalues give the coupled modes, a dense complex solve per frequency the response.

use crate::dense;
use crate::fem;
use crate::fields::{self, Scalar};
use crate::geom::{self, V3};
use crate::model::{enabled, kind, num, Model};
use crate::out::Out;
use crate::sparse::{pcg, Csr};
use crate::structural::{self, Stress};
use crate::Ctx;
use serde_json::{json, Value};

/// The interface coupling R as rows of (fluid node, value) for every structural dof.
struct Coupling { rows: Vec<Vec<(u32, f64)>> }

impl Coupling {
    fn mul(&self, p: &[f64], n: usize) -> Vec<f64> {
        let mut y = vec![0.0; n];
        for (i, r) in self.rows.iter().enumerate() { let mut s = 0.0; for &(c, v) in r { s += v * p[c as usize]; } y[i] = s; }
        y
    }
    fn mul_t(&self, u: &[f64], n: usize) -> Vec<f64> {
        let mut y = vec![0.0; n];
        for (i, r) in self.rows.iter().enumerate() { let ui = u[i]; if ui == 0.0 { continue; } for &(c, v) in r { y[c as usize] += v * ui; } }
        y
    }
}

/// The interface between the structure and the fluid: R = ∫ N_u n N_pᵀ (n out of the fluid).
fn coupling(model: &Model, ndof: usize) -> (Coupling, f64) {
    let mesh = &model.mesh;
    let fluid = |r: u32| model.fluid_regions.get(r as usize).copied().unwrap_or(false);
    let structure = |r: u32| model.is_body(r) && !fluid(r);
    // Interface triangles, once each, with the sign that turns their normal out of the fluid.
    let mut seen = std::collections::HashSet::new();
    let mut tris: Vec<(u32, f64)> = Vec::new();
    for ti in 0..mesh.tris.len() {
        let (a, b) = (mesh.tri_region[ti], mesh.tri_other[ti]);
        let sign = if fluid(a) && structure(b) { 1.0 } else if structure(a) && fluid(b) { -1.0 } else { continue };
        let mut key = mesh.tris[ti];
        key.sort_unstable();
        if seen.insert(key) { tris.push((ti as u32, sign)); }
    }
    let mut rows: Vec<Vec<(u32, f64)>> = vec![Vec::new(); ndof];
    let mut area = 0.0;
    // A hex mesh: its quad faces whole; tetrahedra: the (quadratic) triangles.
    let polys: Vec<(Vec<u32>, f64)> = if !mesh.tri_pair.is_empty() {
        let mut out = Vec::new();
        for sgn in [1.0, -1.0] {
            let list: Vec<u32> = tris.iter().filter(|t| t.1 == sgn).map(|t| t.0).collect();
            for p in mesh.face_polys(&list) { out.push((p, sgn)); }
        }
        out
    } else {
        tris.iter().map(|&(ti, s)| {
            let mut nodes: Vec<u32> = mesh.tris[ti as usize].to_vec();
            if mesh.order() == 2 { nodes.extend(mesh.tri_mid[ti as usize].iter().copied()); }
            (nodes, s)
        }).collect()
    };
    for (nodes, sgn) in polys {
        let x: Vec<V3> = nodes.iter().map(|&q| model.x[q as usize]).collect();
        // The face normal from its corners (the triangle's own orientation, outward from its region).
        let nrm = if x.len() == 4 { geom::normalize(geom::cross(geom::sub(x[2], x[0]), geom::sub(x[3], x[1]))) } else { geom::normalize(geom::cross(geom::sub(x[1], x[0]), geom::sub(x[2], x[0]))) };
        let n = geom::scale(nrm, sgn);
        let m = nodes.len();
        let mut me = vec![0.0; m * m];
        for (w, nv) in fem::face_points(&x) {
            area += w;
            for a in 0..m { for b in 0..m { me[a * m + b] += w * nv[a] * nv[b]; } }
        }
        for a in 0..m { for b in 0..m {
            let v = me[a * m + b];
            if v == 0.0 { continue; }
            for c in 0..3 { if n[c] != 0.0 { rows[3 * nodes[a] as usize + c].push((nodes[b], v * n[c])); } }
        } }
    }
    for r in rows.iter_mut() {
        r.sort_by_key(|x| x.0);
        let mut out: Vec<(u32, f64)> = Vec::with_capacity(r.len());
        for &(c, v) in r.iter() { match out.last_mut() { Some(l) if l.0 == c => l.1 += v, _ => out.push((c, v)) } }
        *r = out;
    }
    (Coupling { rows }, area)
}

/// The acoustic fluid's matrices (pressure as the unknown): K_f, M_f, the absorbing faces' D_f, the
/// velocity sources' F_v and the faces held at a pressure.
struct Fluid { sys: Scalar, damp: Csr, fv: Vec<f64> }

fn fluid_system(model: &Model, ctx: &mut Ctx) -> Result<Fluid, String> {
    let mats = &model.mats;
    let fluid = |r: u32| model.fluid_regions.get(r as usize).copied().unwrap_or(false);
    let coef = |r: u32| -> Option<(f64, f64)> {
        if !fluid(r) { return None; }
        let m = &mats[r as usize];
        let rho = if m.density > 0.0 { m.density } else { 1.225 };
        Some((1.0 / rho, 1.0 / (rho * m.sound_speed * m.sound_speed)))
    };
    let mut sys = fields::scalar_system(model, &coef, ctx)?;
    let n = sys.k.n;
    let mut damp = Scalar { k: sys.k.same_pattern(), c: sys.c.same_pattern(), f: vec![0.0; n], fixed: sys.fixed.clone(), values: vec![0.0; n], used: sys.used.clone(), elems: vec![] };
    let mut vel = Scalar { k: sys.k.same_pattern(), c: sys.c.same_pattern(), f: vec![0.0; n], fixed: sys.fixed.clone(), values: vec![0.0; n], used: sys.used.clone(), elems: vec![] };
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        let faces = model.faces_of(bc);
        match kind(bc) {
            "absorbing" | "radiation" => { let z = num(bc, "impedance", 1.225 * 343.0); fields::robin(model, &mut damp, &faces, 1.0 / z, 0.0); }
            "velocity" => fields::add_flux(model, &mut vel, &faces, num(bc, "value", 1e-3)),
            // A pressure-release face (a free surface, an opening): p = 0 in the modes and the response.
            "pressure" => fields::fix_faces(model, &mut sys, &faces, 0.0),
            _ => {}
        }
    }
    Ok(Fluid { sys, damp: damp.k, fv: vel.f })
}

/// K with its held rows and columns replaced by the identity scaled to the mean free diagonal: the
/// fluid's nodes are held in the structure's system (and the structure's in the fluid's), often half the
/// mesh, and unit rows beside stiffness entries of 10¹⁰ spoil the two-level preconditioner.
fn constrain_scaled(a: &mut Csr, fixed: &[bool]) {
    let n = a.n;
    let zero = vec![0.0; n];
    let mut dummy = vec![0.0; n];
    a.constrain(fixed, &zero, &mut dummy);
    let d = a.diag();
    let (sum, cnt) = (0..n).filter(|&i| !fixed[i]).fold((0.0, 0usize), |acc, i| (acc.0 + d[i], acc.1 + 1));
    let mean = if cnt > 0 { sum / cnt as f64 } else { 1.0 };
    for i in 0..n { if fixed[i] { if let Some(k) = a.find(i, i) { a.val[k] = mean; } } }
}

/// The lowest modes of K x = λ M x on the free dofs (a shift keeps an unsupported K definite).
fn modes(k0: &Csr, m0: &Csr, fixed: &[bool], xs: &[V3], ndof: usize, nev: usize, ctx: &mut Ctx, f0: f64, f1: f64) -> Result<(Vec<f64>, Vec<Vec<f64>>, f64), String> {
    let n = k0.n;
    let mut k = k0.clone();
    let mut m = m0.clone();
    constrain_scaled(&mut k, fixed);
    m.zero_fixed(fixed, 0.0);
    let kd = k.diag();
    let dk: f64 = (0..n).filter(|&i| !fixed[i]).map(|i| kd[i]).sum();
    let dm: f64 = m.diag().iter().sum();
    let sigma = 1e-6 * dk / dm.max(1e-300);
    let ks = k.axpy(sigma, &m);
    let pre = crate::sparse::precond(&ks, xs, ndof);
    let mask: Vec<bool> = fixed.iter().map(|f| !f).collect();
    let a = |x: &[f64], y: &mut [f64]| ks.matvec(x, y);
    let b = |x: &[f64], y: &mut [f64]| m.matvec(x, y);
    let t = |x: &[f64], y: &mut [f64]| pre.apply(x, y);
    let e = crate::eigen::lobpcg(&a, &b, &t, n, nev, &mask, 1e-6, 600, ctx, f0, f1)?;
    if e.values.is_empty() { return Err("eigen.noConvergence".into()); }
    Ok((e.values.iter().map(|v| (v - sigma).max(0.0)).collect(), e.vectors, sigma))
}

/// (K + σM)⁻¹ applied to several right-hand sides (one matrix and preconditioner for all).
fn static_solves(k: &Csr, m: &Csr, sigma: f64, fixed: &[bool], xs: &[V3], ndof: usize, rhs: &[Vec<f64>]) -> Vec<Vec<f64>> {
    let n = k.n;
    let mut a = if sigma > 0.0 { k.axpy(sigma, m) } else { k.clone() };
    constrain_scaled(&mut a, fixed);
    let pre = crate::sparse::precond(&a, xs, ndof);
    rhs.iter().map(|r| {
        let b: Vec<f64> = (0..n).map(|i| if fixed[i] { 0.0 } else { r[i] }).collect();
        let mut x = vec![0.0; n];
        let _ = pcg(&a, &b, &mut x, pre.as_ref(), 1e-9, 20000.max(n), None);
        x
    }).collect()
}

/// Rayleigh–Ritz on a set of vectors: M-orthonormal Ritz vectors (nearly dependent ones dropped) with
/// their Rayleigh quotients, ascending.
fn ritz(k: &Csr, m: &Csr, basis: Vec<Vec<f64>>) -> (Vec<f64>, Vec<Vec<f64>>) {
    let mut q: Vec<Vec<f64>> = Vec::new();
    let mut mq: Vec<Vec<f64>> = Vec::new();
    for mut v in basis {
        // Modified Gram–Schmidt in the M inner product, twice for stability.
        let mv0 = m.mul(&v);
        let n0 = v.iter().zip(&mv0).map(|(a, b)| a * b).sum::<f64>().max(0.0).sqrt();
        if !(n0 > 0.0) { continue; }
        for _ in 0..2 {
            for (qi, mqi) in q.iter().zip(&mq) {
                let c: f64 = v.iter().zip(mqi).map(|(a, b)| a * b).sum();
                for (x, y) in v.iter_mut().zip(qi) { *x -= c * y; }
            }
        }
        let mv = m.mul(&v);
        let nv = v.iter().zip(&mv).map(|(a, b)| a * b).sum::<f64>().max(0.0).sqrt();
        if nv < 1e-8 * n0 { continue; }
        for x in v.iter_mut() { *x /= nv; }
        let mv: Vec<f64> = mv.iter().map(|x| x / nv).collect();
        q.push(v);
        mq.push(mv);
    }
    let nb = q.len();
    let kq: Vec<Vec<f64>> = q.iter().map(|v| k.mul(v)).collect();
    let mut a = vec![0.0; nb * nb];
    for i in 0..nb { for j in 0..nb { a[i * nb + j] = q[i].iter().zip(&kq[j]).map(|(x, y)| x * y).sum(); } }
    for i in 0..nb { for j in 0..i { let s = 0.5 * (a[i * nb + j] + a[j * nb + i]); a[i * nb + j] = s; a[j * nb + i] = s; } }
    let (vals, vecs) = dense::sym_eigen(&a, nb);
    let n = k.n;
    let out: Vec<Vec<f64>> = (0..nb).map(|c| {
        let mut v = vec![0.0; n];
        for r in 0..nb { let w = vecs[r * nb + c]; if w != 0.0 { for (x, y) in v.iter_mut().zip(&q[r]) { *x += w * y; } } }
        v
    }).collect();
    (vals.iter().map(|v| v.max(0.0)).collect(), out)
}

/// The reduced coupled problem.
struct Reduced {
    /// Structure: Ritz values (ω²) and vectors (M_s-orthonormal); fluid likewise (M_f-orthonormal).
    ls: Vec<f64>,
    us: Vec<Vec<f64>>,
    lf: Vec<f64>,
    pf: Vec<Vec<f64>>,
    /// C = Uᵀ R P (ns × nf, row-major).
    c: Vec<f64>,
    asm: structural::Assembly,
    fluid: Fluid,
    area: f64,
    /// The modes in vacuo and with rigid walls (Hz), for reference.
    f_vacuo: Vec<f64>,
    f_cavity: Vec<f64>,
}

fn reduce(model: &Model, ctx: &mut Ctx) -> Result<Reduced, String> {
    use std::f64::consts::PI;
    let has_fluid = model.fluid_regions.iter().any(|&f| f);
    let has_structure = (0..model.bodies.len()).any(|r| !model.fluid_regions[r]);
    if !has_fluid { return Err("vibro.noFluid".into()); }
    if !has_structure { return Err("vibro.noStructure".into()); }
    let ns = model.setting_u("modes", 12).clamp(1, 60);
    let nf = model.setting_u("fluidModes", 12).clamp(1, 60);
    let asm = ctx.sub(0.0, 0.15, |c| structural::assemble(model, true, None, c))?;
    let fluid = ctx.sub(0.15, 0.2, |c| fluid_system(model, c))?;
    let (cpl, area) = coupling(model, asm.n);
    if area <= 0.0 { return Err("vibro.noInterface".into()); }
    let ms = asm.m.as_ref().unwrap();
    let nfl = fluid.sys.k.n;
    ctx.step(0.2, "progress.structureModes")?;
    let (ws, phis, sig_s) = ctx.sub(0.2, 0.45, |c| modes(&asm.k, ms, &asm.fixed, &asm.xs, 3, ns, c, 0.0, 1.0))?;
    ctx.step(0.45, "progress.fluidModes")?;
    let (wf, phif, sig_f) = ctx.sub(0.45, 0.7, |c| modes(&fluid.sys.k, &fluid.sys.c, &fluid.sys.fixed, &model.x, 1, nf, c, 0.0, 1.0))?;
    ctx.step(0.72, "progress.coupling")?;
    // Enrichment: the fluid's static response to each structural mode's wall motion, and the structure's
    // to each fluid mode's wall pressure (a small shift where a part is free).
    let supported = asm.fixed.iter().zip(asm.unused.iter()).any(|(f, u)| *f && !u);
    ctx.step(0.73, "progress.fluidStatic")?;
    let fl_att = static_solves(&fluid.sys.k, &fluid.sys.c, sig_f, &fluid.sys.fixed, &model.x, 1, &phis.iter().map(|ph| cpl.mul_t(ph, nfl)).collect::<Vec<_>>());
    ctx.step(0.8, "progress.coupling")?;
    let st_att = static_solves(&asm.k, ms, if supported { 0.0 } else { sig_s }, &asm.fixed, &asm.xs, 3, &phif.iter().map(|pf| cpl.mul(pf, asm.n)).collect::<Vec<_>>());
    ctx.step(0.88, "progress.coupling")?;
    let mut kc = asm.k.clone();
    let mut mc = ms.clone();
    let zero = vec![0.0; asm.n];
    let mut dummy = vec![0.0; asm.n];
    kc.constrain(&asm.fixed, &zero, &mut dummy);
    mc.zero_fixed(&asm.fixed, 0.0);
    let mut kf = fluid.sys.k.clone();
    let mut mf = fluid.sys.c.clone();
    let zf = vec![0.0; nfl];
    let mut df = vec![0.0; nfl];
    kf.constrain(&fluid.sys.fixed, &zf, &mut df);
    mf.zero_fixed(&fluid.sys.fixed, 0.0);
    let clean = |v: &[f64], fixed: &[bool]| -> Vec<f64> { v.iter().zip(fixed).map(|(x, f)| if *f { 0.0 } else { *x }).collect() };
    let (ls, us) = ritz(&kc, &mc, phis.iter().chain(st_att.iter()).map(|v| clean(v, &asm.fixed)).collect());
    let (lf, pf) = ritz(&kf, &mf, phif.iter().chain(fl_att.iter()).map(|v| clean(v, &fluid.sys.fixed)).collect());
    let rp: Vec<Vec<f64>> = pf.iter().map(|p| cpl.mul(p, asm.n)).collect();
    let (nus, npf) = (us.len(), pf.len());
    let mut c = vec![0.0; nus * npf];
    for i in 0..nus { for j in 0..npf { c[i * npf + j] = us[i].iter().zip(&rp[j]).map(|(a, b)| a * b).sum(); } }
    let hz = |w2: &f64| w2.max(0.0).sqrt() / (2.0 * PI);
    Ok(Reduced { ls, us, lf, pf, c, f_vacuo: ws.iter().map(hz).collect(), f_cavity: wf.iter().map(hz).collect(), asm, fluid, area })
}

/// Nodal pressure for display: NaN outside the fluid.
fn nodal_pressure(model: &Model, red: &Reduced, p: &[f64]) -> Vec<f64> {
    (0..model.mesh.ncorner).map(|i| if red.fluid.sys.used[i] { p[i] } else { f64::NAN }).collect()
}

/// Coupled modes: the eigenvalues of [Λs −C; −CᵀΛs  CᵀC + Λf] (from K x = ω² M x with K = [Λs −C; 0 Λf],
/// M = [I 0; Cᵀ I]).
pub fn run_modal(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    use std::f64::consts::PI;
    let nev = model.setting_u("modes", 12).clamp(1, 60);
    let red = reduce(model, ctx)?;
    let (ns, nf) = (red.ls.len(), red.lf.len());
    let n = ns + nf;
    let mut a = vec![vec![0.0; n]; n];
    for i in 0..ns { a[i][i] = red.ls[i]; for j in 0..nf { a[i][ns + j] = -red.c[i * nf + j]; } }
    for j in 0..nf {
        for i in 0..ns { a[ns + j][i] = -red.c[i * nf + j] * red.ls[i]; }
        for k in 0..nf { let mut s: f64 = (0..ns).map(|i| red.c[i * nf + j] * red.c[i * nf + k]).sum(); if j == k { s += red.lf[j]; } a[ns + j][ns + k] = s; }
    }
    // Scale for the eigen solver (the entries span many decades).
    let scale = a.iter().flatten().fold(0.0f64, |m, v| m.max(v.abs())).max(1e-300);
    let an: Vec<Vec<f64>> = a.iter().map(|r| r.iter().map(|v| v / scale).collect()).collect();
    // A closed cavity's constant pressure gives a static state at ω = 0 (the u–p form's known zero-
    // frequency solution, not a vibration): eigenvalues at round-off level are left out.
    let floor = 1e-6 * red.ls.iter().chain(red.lf.iter()).cloned().filter(|v| *v > 1e-9 * scale).fold(f64::INFINITY, f64::min);
    let mut lam: Vec<f64> = dense::eigen_general(&an)?.into_iter().filter(|l| l.1.abs() <= 1e-6 * l.0.abs().max(1e-12)).map(|l| l.0 * scale).filter(|&l| l > floor).collect();
    lam.sort_by(|x, y| x.partial_cmp(y).unwrap());
    lam.dedup_by(|x, y| (*x - *y).abs() <= 1e-9 * x.abs().max(1e-30));
    ctx.step(0.92, "progress.results")?;
    let nc = model.mesh.ncorner;
    let mut list = Vec::new();
    for (i, &l) in lam.iter().take(nev).enumerate() {
        let v = dense::eigvec_general(&an, (l / scale, 0.0))?;
        let x: Vec<f64> = v.iter().map(|z| z.0).collect();
        let mut u = vec![0.0; red.asm.n];
        for k in 0..ns { if x[k] != 0.0 { for (o, y) in u.iter_mut().zip(&red.us[k]) { *o += x[k] * y; } } }
        let mut p = vec![0.0; red.fluid.sys.k.n];
        for k in 0..nf { if x[ns + k] != 0.0 { for (o, y) in p.iter_mut().zip(&red.pf[k]) { *o += x[ns + k] * y; } } }
        // Energies: the structure's strain energy ½ uᵀK u, the fluid's ½ pᵀM_f p (both in the same units).
        let es: f64 = (0..ns).map(|k| red.ls[k] * x[k] * x[k]).sum();
        let ef: f64 = (0..nf).map(|k| x[ns + k] * x[ns + k]).sum();
        // Display: displacement relative to its largest, pressure relative to its largest.
        let umax = (0..nc).map(|q| (u[3 * q].powi(2) + u[3 * q + 1].powi(2) + u[3 * q + 2].powi(2)).sqrt()).fold(0.0, f64::max).max(1e-300);
        let pmax = (0..nc).map(|q| p[q].abs()).fold(0.0, f64::max).max(1e-300);
        let field: Vec<f64> = (0..nc).map(|q| (u[3 * q].powi(2) + u[3 * q + 1].powi(2) + u[3 * q + 2].powi(2)).sqrt() / umax).collect();
        let vec: Vec<f64> = (0..3 * nc).map(|k| u[k] / umax).collect();
        let pr: Vec<f64> = nodal_pressure(model, &red, &p.iter().map(|v| v / pmax).collect::<Vec<_>>());
        let fv = out.f32s(&field);
        let vv = out.f32s(&vec);
        let pv = out.f32s(&pr);
        list.push(json!({ "mode": i + 1, "frequency": l.max(0.0).sqrt() / (2.0 * PI), "field": fv, "vector": vv, "pressure": pv, "fluidShare": if es + ef > 0.0 { ef / (es + ef) } else { 0.0 } }));
    }
    out.set("modes", Value::Array(list));
    out.set("vibro", json!({ "inVacuo": red.f_vacuo, "rigidCavity": red.f_cavity, "interfaceArea": red.area, "structureBasis": ns, "fluidBasis": nf }));
    structural::summary(model, out)?;
    Ok(())
}

/// Solves the complex dense system (ar + i ai) x = (br + i bi) through its real form.
fn complex_solve(ar: &[f64], ai: &[f64], br: &[f64], bi: &[f64], n: usize) -> Option<(Vec<f64>, Vec<f64>)> {
    let m = 2 * n;
    let mut a = vec![0.0; m * m];
    for i in 0..n { for j in 0..n {
        a[i * m + j] = ar[i * n + j]; a[i * m + n + j] = -ai[i * n + j];
        a[(n + i) * m + j] = ai[i * n + j]; a[(n + i) * m + n + j] = ar[i * n + j];
    } }
    let mut b = br.to_vec();
    b.extend_from_slice(bi);
    let x = dense::solve(&a, &b, m)?;
    Some((x[..n].to_vec(), x[n..].to_vec()))
}

/// Coupled response to forces on the structure and velocity sources in the fluid over a frequency sweep.
pub fn run_harmonic(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    use std::f64::consts::{PI, SQRT_2};
    let f0 = model.setting_f("fmin", 20.0).max(0.0);
    let f1 = model.setting_f("fmax", 2000.0).max(f0 + 1e-6);
    let npts = model.setting_u("points", 200).clamp(5, 4000);
    let zeta = model.setting_f("damping", 0.01);
    let eta = model.setting_f("acousticLoss", 0.01);
    let red = ctx.sub(0.0, 0.8, |c| reduce(model, c))?;
    let (ns, nf) = (red.ls.len(), red.lf.len());
    let n = ns + nf;
    let nfl = red.fluid.sys.k.n;
    // Reduced loads and the absorbing faces' damping.
    let fs: Vec<f64> = red.us.iter().map(|u| u.iter().zip(&red.asm.f).map(|(a, b)| a * b).sum()).collect();
    let fv: Vec<f64> = red.pf.iter().map(|p| p.iter().zip(&red.fluid.fv).map(|(a, b)| a * b).sum()).collect();
    let dp: Vec<Vec<f64>> = red.pf.iter().map(|p| red.fluid.damp.mul(p)).collect();
    let mut dfr = vec![0.0; nf * nf];
    for i in 0..nf { for j in 0..nf { dfr[i * nf + j] = red.pf[i].iter().zip(&dp[j]).map(|(a, b)| a * b).sum(); } }
    let solve = |om: f64| -> Option<(Vec<f64>, Vec<f64>)> {
        let mut ar = vec![0.0; n * n];
        let mut ai = vec![0.0; n * n];
        for i in 0..ns {
            ar[i * n + i] = red.ls[i] - om * om;
            ai[i * n + i] = 2.0 * zeta * red.ls[i].sqrt() * om;
            for j in 0..nf { ar[i * n + ns + j] = -red.c[i * nf + j]; ar[(ns + j) * n + i] = -om * om * red.c[i * nf + j]; }
        }
        for j in 0..nf {
            ar[(ns + j) * n + ns + j] += red.lf[j] - om * om;
            ai[(ns + j) * n + ns + j] += om * om * eta;
            for k in 0..nf { ai[(ns + j) * n + ns + k] += om * dfr[j * nf + k]; }
        }
        let mut br = vec![0.0; n];
        let mut bi = vec![0.0; n];
        br[..ns].copy_from_slice(&fs);
        for j in 0..nf { bi[ns + j] = om * fv[j]; }
        complex_solve(&ar, &ai, &br, &bi, n)
    };
    let expand_u = |x: &[f64]| { let mut u = vec![0.0; red.asm.n]; for k in 0..ns { if x[k] != 0.0 { for (o, y) in u.iter_mut().zip(&red.us[k]) { *o += x[k] * y; } } } u };
    let expand_p = |x: &[f64]| { let mut p = vec![0.0; nfl]; for k in 0..nf { if x[ns + k] != 0.0 { for (o, y) in p.iter_mut().zip(&red.pf[k]) { *o += x[ns + k] * y; } } } p };
    // Probes: the user's (structure or fluid), else the node moving most in the first structural basis
    // vector and a fluid node away from the walls (the largest in the first fluid vector beyond the constant).
    let nc = model.mesh.ncorner;
    let in_fluid = |q: usize| red.fluid.sys.used[q] && !red.fluid.sys.fixed[q];
    let probes = model.probe_nodes(|| {
        let u = &red.us[0];
        (0..nc).filter(|&q| !in_fluid(q)).max_by(|&a, &b| {
            let ma = u[3 * a].powi(2) + u[3 * a + 1].powi(2) + u[3 * a + 2].powi(2);
            let mb = u[3 * b].powi(2) + u[3 * b + 1].powi(2) + u[3 * b + 2].powi(2);
            ma.partial_cmp(&mb).unwrap()
        }).unwrap_or(0)
    });
    let fprobe = probes.iter().copied().find(|&q| in_fluid(q)).unwrap_or_else(|| {
        let v = red.pf.get(1).or(red.pf.first()).unwrap();
        (0..nc).filter(|&q| in_fluid(q)).max_by(|&a, &b| v[a].abs().partial_cmp(&v[b].abs()).unwrap()).unwrap_or(0)
    });
    let sprobe = probes.iter().copied().find(|&q| !in_fluid(q)).unwrap_or(probes[0]);
    let db = |re: f64, im: f64| 20.0 * (((re * re + im * im).sqrt() / SQRT_2).max(1e-12) / 2e-5).log10();
    let mut freqs = Vec::with_capacity(npts);
    let mut amp = [Vec::new(), Vec::new(), Vec::new()];
    let mut phase = [Vec::new(), Vec::new(), Vec::new()];
    let mut spl = Vec::new();
    let mut pspl: Vec<Vec<f64>> = probes.iter().map(|_| Vec::new()).collect();
    let mut pamp: Vec<[Vec<f64>; 3]> = probes.iter().map(|_| [Vec::new(), Vec::new(), Vec::new()]).collect();
    let mut best = (f64::NEG_INFINITY, f0);
    for s in 0..npts {
        let f = f0 + (f1 - f0) * s as f64 / (npts - 1) as f64;
        let om = 2.0 * PI * f;
        let (xr, xi) = solve(om).ok_or("solver.singular")?;
        let at_u = |q: usize, c: usize| -> (f64, f64) { let k = 3 * q + c; let (mut re, mut im) = (0.0, 0.0); for j in 0..ns { re += xr[j] * red.us[j][k]; im += xi[j] * red.us[j][k]; } (re, im) };
        let at_p = |q: usize| -> (f64, f64) { let (mut re, mut im) = (0.0, 0.0); for j in 0..nf { re += xr[ns + j] * red.pf[j][q]; im += xi[ns + j] * red.pf[j][q]; } (re, im) };
        let mut mag2 = 0.0;
        for c in 0..3 { let (re, im) = at_u(sprobe, c); amp[c].push((re * re + im * im).sqrt()); phase[c].push(im.atan2(re).to_degrees()); mag2 += re * re + im * im; }
        let (pr, pi) = at_p(fprobe);
        let level = db(pr, pi);
        spl.push(level);
        for (k, &q) in probes.iter().enumerate() {
            if in_fluid(q) { let (re, im) = at_p(q); pspl[k].push(db(re, im)); }
            for c in 0..3 { let (re, im) = at_u(q, c); pamp[k][c].push((re * re + im * im).sqrt()); }
        }
        // The peak: of the structure's motion when it is driven, else of the sound.
        let score = if red.asm.f.iter().any(|v| *v != 0.0) { mag2.sqrt().log10() } else { level };
        if score > best.0 { best = (score, f); }
        freqs.push(f);
        if s % 20 == 0 { ctx.step(0.8 + 0.12 * s as f64 / npts as f64, "progress.harmonic")?; }
    }
    let fsel = model.setting_f("frequency", best.1);
    let (xr, xi) = solve(2.0 * PI * fsel).ok_or("solver.singular")?;
    let (ure, uim) = (expand_u(&xr), expand_u(&xi));
    let (pre_, pim) = (expand_p(&xr), expand_p(&xi));
    let sre = structural::stresses(model, &ure, None)?;
    let sim = structural::stresses(model, &uim, None)?;
    let ampl: Vec<f64> = (0..red.asm.n).map(|k| (ure[k].powi(2) + uim[k].powi(2)).sqrt()).collect();
    let samp: Vec<[f64; 6]> = (0..model.mesh.nnodes()).map(|i| { let mut s = [0.0; 6]; for k in 0..6 { s[k] = (sre.s[i][k].powi(2) + sim.s[i][k].powi(2)).sqrt(); } s }).collect();
    let st = Stress { s: samp, e: vec![[0.0; 6]; model.mesh.nnodes()], gp: Vec::new() };
    let mut res = structural::put_fields(model, out, &ampl, &st, "");
    let pa: Vec<f64> = (0..nfl).map(|q| (pre_[q].powi(2) + pim[q].powi(2)).sqrt()).collect();
    let lv: Vec<f64> = (0..nfl).map(|q| db(pre_[q], pim[q])).collect();
    let pa_n = nodal_pressure(model, &red, &pa);
    let lv_n = nodal_pressure(model, &red, &lv);
    let pr_n = nodal_pressure(model, &red, &pre_);
    let pmax = pa_n.iter().filter(|v| v.is_finite()).cloned().fold(0.0, f64::max);
    let smax = lv_n.iter().filter(|v| v.is_finite()).cloned().fold(f64::NEG_INFINITY, f64::max);
    {
        let fobj = res["fields"].as_object_mut().unwrap();
        fobj.insert("pressure".into(), out.f32s(&pa_n));
        fobj.insert("spl".into(), out.f32s(&lv_n));
        fobj.insert("pressureRe".into(), out.f32s(&pr_n));
    }
    res["max"]["pressure"] = json!(pmax);
    res["max"]["spl"] = json!(smax);
    let total: Vec<f64> = (0..nc).map(|i| (0..3).map(|k| ure[3 * i + k].powi(2) + uim[3 * i + k].powi(2)).sum::<f64>().sqrt()).collect();
    out.set("result", res);
    let re_v = out.f32s(&ure[..3 * nc]);
    let im_v = out.f32s(&uim[..3 * nc]);
    let tot_v = out.f32s(&total);
    out.set("harmonic", json!({
        "frequencies": freqs, "amplitude": amp, "phase": phase, "probe": sprobe, "probePoint": model.mesh.nodes[sprobe],
        "spl": spl, "splProbe": fprobe, "splProbePoint": model.mesh.nodes[fprobe],
        "frequency": fsel, "re": re_v, "im": im_v, "total": tot_v,
        "probes": probes.iter().enumerate().map(|(k, &q)| json!({ "node": q, "point": model.mesh.nodes[q], "amplitude": pamp[k], "spl": if pspl[k].is_empty() { Value::Null } else { json!(pspl[k]) } })).collect::<Vec<_>>(),
        "naturalFrequencies": red.f_vacuo,
    }));
    out.set("vibro", json!({ "inVacuo": red.f_vacuo, "rigidCavity": red.f_cavity, "interfaceArea": red.area, "structureBasis": ns, "fluidBasis": nf }));
    structural::summary(model, out)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    fn run(j: &str) -> Value {
        let b = crate::run_job_json(j, &mut |_, _| true).unwrap();
        crate::out::decode(&b).unwrap().0
    }

    /// An aluminium column (held at its foot, sides sliding) under a water column closed at the top: in
    /// uniaxial strain both are one-dimensional, and the coupled frequencies solve
    /// M k_s cot(k_s L_s) + ρ_f c ω cot(k_f L_f) = 0 (M the constrained modulus).
    #[test]
    fn a_solid_and_a_water_column_resonate_together() {
        let (w, ls, lf) = (4.0, 30.0, 15.0);
        let face = |b: &str, c: [f64; 3], n: [f64; 3], a: f64| format!(r#"{{ "body": "{b}", "other": null, "c": {c:?}, "n": {n:?}, "a": {a} }}"#);
        // Sliding supports held exactly: the foot along z, the sides along their normals (uniaxial strain).
        let bcs = format!(r#"{{ "type": "displacement", "z": 0, "faces": [{}] }}, {{ "type": "displacement", "x": 0, "faces": [{}, {}] }}, {{ "type": "displacement", "y": 0, "faces": [{}, {}] }}"#,
            face("s", [0.0, 0.0, 0.0], [0.0, 0.0, -1.0], w * w),
            face("s", [-w / 2.0, 0.0, ls / 2.0], [-1.0, 0.0, 0.0], w * ls), face("s", [w / 2.0, 0.0, ls / 2.0], [1.0, 0.0, 0.0], w * ls),
            face("s", [0.0, -w / 2.0, ls / 2.0], [0.0, -1.0, 0.0], w * ls), face("s", [0.0, w / 2.0, ls / 2.0], [0.0, 1.0, 0.0], w * ls));
        let job = format!(r#"{{ "analysis": "vibroAcousticModal", "unit": 0.001,
          "bodies": [ {{ "id": "s", "material": "aluminum", "shape": {{ "type": "box", "size": [{w}, {w}, {ls}], "placement": {{ "position": [0, 0, {}] }} }} }},
                      {{ "id": "f", "material": "water", "shape": {{ "type": "box", "size": [{w}, {w}, {lf}], "placement": {{ "position": [0, 0, {}] }} }} }} ],
          "mesh": {{ "size": 1.5, "order": 2 }}, "bcs": [ {bcs} ], "settings": {{ "modes": 10, "fluidModes": 10 }} }}"#, ls / 2.0, ls + lf / 2.0);
        let r = run(&job);
        let al = crate::materials::library("aluminum").unwrap();
        let wa = crate::materials::library("water").unwrap();
        let mc = al.young * (1.0 - al.poisson) / ((1.0 + al.poisson) * (1.0 - 2.0 * al.poisson));
        let cs = (mc / al.density).sqrt();
        let (lsm, lfm) = (ls * 1e-3, lf * 1e-3);
        let g = |f: f64| { let om = 2.0 * std::f64::consts::PI * f; let (ks, kf) = (om / cs, om / wa.sound_speed); mc * ks / (ks * lsm).tan() + wa.density * wa.sound_speed * om / (kf * lfm).tan() };
        // The roots of g between its poles, below 120 kHz.
        let mut roots = Vec::new();
        let mut f = 100.0;
        let mut gp = g(f);
        while f < 120_000.0 {
            let fnext = f + 25.0;
            let gn = g(fnext);
            if gp.signum() != gn.signum() && (gn - gp).abs() < 1e12 {
                let (mut a, mut b) = (f, fnext);
                for _ in 0..60 { let m = 0.5 * (a + b); if g(a).signum() == g(m).signum() { a = m; } else { b = m; } }
                roots.push(0.5 * (a + b));
            }
            f = fnext;
            gp = gn;
        }
        assert!(roots.len() >= 2, "analytic roots {roots:?}");
        // The coupled modes with axial motion (others are the columns' lateral modes).
        let modes: Vec<f64> = r["modes"].as_array().unwrap().iter().map(|m| m["frequency"].as_f64().unwrap()).collect();
        for &f in roots.iter().take(2) {
            let near = modes.iter().cloned().fold(f64::INFINITY, |b, m| if (m - f).abs() < (b - f).abs() { m } else { b });
            assert!((near - f).abs() < 0.002 * f, "coupled frequency {f} — nearest computed {near} (all {modes:?}, in vacuo {}, cavity {})", r["vibro"]["inVacuo"], r["vibro"]["rigidCavity"]);
        }
    }

    /// The same columns driven by a force on the interface: off resonance the displacement there and the
    /// pressure at the water's closed top follow the two columns' dynamic stiffness,
    /// u = F / (A (M k_s cot k_s L_s + ρ c ω cot k_f L_f)) and p_top = ρ c ω cot(k_f L_f) u / cos(k_f L_f).
    #[test]
    fn a_driven_column_follows_the_dynamic_stiffness() {
        let (w, ls, lf) = (4.0, 30.0, 15.0);
        let force = 10.0;
        let face = |b: &str, o: &str, c: [f64; 3], n: [f64; 3], a: f64| format!(r#"{{ "body": "{b}", "other": {o}, "c": {c:?}, "n": {n:?}, "a": {a} }}"#);
        let bcs = format!(r#"{{ "type": "displacement", "z": 0, "faces": [{}] }}, {{ "type": "displacement", "x": 0, "faces": [{}, {}] }}, {{ "type": "displacement", "y": 0, "faces": [{}, {}] }},
            {{ "type": "force", "vector": [0, 0, {force}], "faces": [{}] }}"#,
            face("s", "null", [0.0, 0.0, 0.0], [0.0, 0.0, -1.0], w * w),
            face("s", "null", [-w / 2.0, 0.0, ls / 2.0], [-1.0, 0.0, 0.0], w * ls), face("s", "null", [w / 2.0, 0.0, ls / 2.0], [1.0, 0.0, 0.0], w * ls),
            face("s", "null", [0.0, -w / 2.0, ls / 2.0], [0.0, -1.0, 0.0], w * ls), face("s", "null", [0.0, w / 2.0, ls / 2.0], [0.0, 1.0, 0.0], w * ls),
            face("s", r#""f""#, [0.0, 0.0, ls], [0.0, 0.0, 1.0], w * w));
        let job = format!(r#"{{ "analysis": "vibroAcousticHarmonic", "unit": 0.001, "probes": [[0, 0, {}], [0, 0, {ls}]],
          "bodies": [ {{ "id": "s", "material": "aluminum", "shape": {{ "type": "box", "size": [{w}, {w}, {ls}], "placement": {{ "position": [0, 0, {}] }} }} }},
                      {{ "id": "f", "material": "water", "shape": {{ "type": "box", "size": [{w}, {w}, {lf}], "placement": {{ "position": [0, 0, {}] }} }} }} ],
          "mesh": {{ "size": 1.5, "order": 2 }}, "bcs": [ {bcs} ],
          "settings": {{ "modes": 10, "fluidModes": 10, "fmin": 20000, "fmax": 60000, "points": 5, "damping": 0, "acousticLoss": 0 }} }}"#, ls + lf, ls / 2.0, ls + lf / 2.0);
        let r = run(&job);
        let al = crate::materials::library("aluminum").unwrap();
        let wa = crate::materials::library("water").unwrap();
        let mc = al.young * (1.0 - al.poisson) / ((1.0 + al.poisson) * (1.0 - 2.0 * al.poisson));
        let cs = (mc / al.density).sqrt();
        let (lsm, lfm, area) = (ls * 1e-3, lf * 1e-3, (w * 1e-3) * (w * 1e-3));
        let h = &r["harmonic"];
        let top = &h["probes"][0];
        let iface = &h["probes"][1];
        for (k, f) in h["frequencies"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).enumerate() {
            let om = 2.0 * std::f64::consts::PI * f;
            let (ks, kf) = (om / cs, om / wa.sound_speed);
            let kfl = wa.density * wa.sound_speed * om / (kf * lfm).tan();
            let u = force / (area * (mc * ks / (ks * lsm).tan() + kfl));
            let p_top = kfl * u / (kf * lfm).cos();
            let spl = 20.0 * ((p_top.abs() / std::f64::consts::SQRT_2) / 2e-5).log10();
            let uz = iface["amplitude"][2][k].as_f64().unwrap();
            let lv = top["spl"][k].as_f64().unwrap();
            assert!((uz - u.abs()).abs() < 0.015 * u.abs(), "{f} Hz: interface displacement {uz} expected {}", u.abs());
            assert!((lv - spl).abs() < 0.3, "{f} Hz: SPL at the top {lv} dB expected {spl} dB");
        }
    }
}
