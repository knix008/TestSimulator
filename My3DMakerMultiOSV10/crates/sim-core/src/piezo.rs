//! Piezoelectric analyses: the displacement u and the electric potential φ coupled through the
//! constitutive law in stress–charge form,
//!
//!   σ = c^E ε − eᵀ E,   D = e ε + ε^S E,   E = −∇φ,
//!
//! which gives the symmetric system
//!
//!   [ K    Kuφ ] [u]   [ F ]
//!   [ Kuφᵀ −Kφφ] [φ] = [−Q ]
//!
//! with Kuφ = ∫ Bᵀ eᵀ ∇N and Kφφ = ∫ ∇Nᵀ ε^S ∇N over the piezoelectric bodies. Electrodes are faces:
//! a voltage electrode holds its potential (0 V is ground); a floating electrode is one unknown potential
//! with a given total charge (0: open circuit, a sensor). The free potentials are eliminated exactly,
//! φ_f = Kff⁻¹ (Kuφ_fᵀ u − K_fd V + Q), which leaves the symmetric positive definite operator
//! S = K + Kuφ_f Kff⁻¹ Kuφ_fᵀ on the displacements: conjugate gradients for a static analysis, the
//! eigenvalues of S against M for the modes (driven electrodes short-circuited, floating ones open),
//! and modes plus the static solution for a frequency sweep (admittance of the driven electrode).
//!
//! The ceramic is poled along the local z of its constants; a polarization condition turns that axis
//! to a direction per body (default: the global z).

use crate::eigen::lobpcg;
use crate::fem;
use crate::geom::{self, V3};
use crate::model::{enabled, kind, num, vec3, Material, Model};
use crate::out::Out;
use crate::sparse::{pcg, Csr, Pre};
use crate::structural::{self, Assembly, Stress};
use crate::Ctx;
use serde_json::{json, Value};

const EPS0: f64 = crate::fields::EPS0;

/// The constants of a piezoelectric material in the global frame (Voigt: xx, yy, zz, xy, yz, zx;
/// engineering shear strains).
#[derive(Clone, Copy, Debug)]
pub struct PiezoMat {
    pub c: [[f64; 6]; 6],
    pub e: [[f64; 6]; 3],
    pub eps: [[f64; 3]; 3],
}

pub fn is_piezo(m: &Material) -> bool { m.c_e33 > 0.0 && m.c_e11 > 0.0 && m.c_e44 > 0.0 }

/// Voigt index of a symmetric pair.
fn vi(i: usize, j: usize) -> usize {
    match (i.min(j), i.max(j)) { (0, 0) => 0, (1, 1) => 1, (2, 2) => 2, (0, 1) => 3, (1, 2) => 4, _ => 5 }
}

/// The constants with the poling axis along z.
pub fn local(m: &Material) -> PiezoMat {
    let mut c = [[0.0; 6]; 6];
    c[0][0] = m.c_e11; c[1][1] = m.c_e11; c[2][2] = m.c_e33;
    c[0][1] = m.c_e12; c[1][0] = m.c_e12;
    c[0][2] = m.c_e13; c[2][0] = m.c_e13; c[1][2] = m.c_e13; c[2][1] = m.c_e13;
    c[3][3] = 0.5 * (m.c_e11 - m.c_e12);
    c[4][4] = m.c_e44; c[5][5] = m.c_e44;
    let mut e = [[0.0; 6]; 3];
    e[2][0] = m.e31; e[2][1] = m.e31; e[2][2] = m.e33;
    e[0][5] = m.e15; // D_x from γ_zx
    e[1][4] = m.e15; // D_y from γ_yz
    let mut eps = [[0.0; 3]; 3];
    eps[0][0] = m.eps_s11 * EPS0; eps[1][1] = m.eps_s11 * EPS0; eps[2][2] = m.eps_s33 * EPS0;
    PiezoMat { c, e, eps }
}

/// An orthonormal frame whose third axis is `axis`: columns are the local axes in global coordinates.
fn frame(axis: V3) -> [[f64; 3]; 3] {
    let z = geom::normalize(axis);
    let a = if z[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let x = geom::normalize(geom::sub(a, geom::scale(z, geom::dot(a, z))));
    let y = geom::cross(z, x);
    let mut r = [[0.0; 3]; 3];
    for i in 0..3 { r[i][0] = x[i]; r[i][1] = y[i]; r[i][2] = z[i]; }
    r
}

/// The constants turned so the poling axis is `axis` (tensor rotation of c, e and ε).
pub fn rotate(p: &PiezoMat, axis: V3) -> PiezoMat {
    let r = frame(axis);
    let pairs = [(0, 0), (1, 1), (2, 2), (0, 1), (1, 2), (2, 0)];
    let mut c = [[0.0; 6]; 6];
    for (ii, &(i, j)) in pairs.iter().enumerate() {
        for (jj, &(k, l)) in pairs.iter().enumerate() {
            let mut s = 0.0;
            for a in 0..3 { for b in 0..3 { let rab = r[i][a] * r[j][b]; if rab == 0.0 { continue; }
                for cc in 0..3 { for d in 0..3 { s += rab * r[k][cc] * r[l][d] * p.c[vi(a, b)][vi(cc, d)]; } } } }
            c[ii][jj] = s;
        }
    }
    let mut e = [[0.0; 6]; 3];
    for i in 0..3 {
        for (jj, &(j, k)) in pairs.iter().enumerate() {
            let mut s = 0.0;
            for a in 0..3 { for b in 0..3 { for cc in 0..3 { s += r[i][a] * r[j][b] * r[k][cc] * p.e[a][vi(b, cc)]; } } }
            e[i][jj] = s;
        }
    }
    let mut eps = [[0.0; 3]; 3];
    for i in 0..3 { for j in 0..3 { for a in 0..3 { for b in 0..3 { eps[i][j] += r[i][a] * r[j][b] * p.eps[a][b]; } } } }
    PiezoMat { c, e, eps }
}

/// The poling direction of a region: a polarization condition naming its body, else +z.
pub fn poling(model: &Model, region: u32) -> V3 {
    for bc in &model.job.bcs {
        if !enabled(bc) || kind(bc) != "polarization" { continue; }
        if model.bodies_of(bc).contains(&region) {
            let d = vec3(bc, "direction").unwrap_or([0.0, 0.0, 1.0]);
            if geom::norm(d) > 0.0 { return d; }
        }
    }
    [0.0, 0.0, 1.0]
}

/// The piezoelectric constants of a region in the global frame (None: not piezoelectric).
pub fn material(model: &Model, region: u32) -> Option<PiezoMat> {
    let m = model.mats.get(region as usize)?;
    if !is_piezo(m) { return None; }
    Some(rotate(&local(m), poling(model, region)))
}

/// The elasticity matrix of a region: c^E of a piezoelectric ceramic (turned to its poling axis), else
/// the isotropic matrix of E and ν.
pub fn elastic(model: &Model, region: u32) -> [[f64; 6]; 6] {
    match material(model, region) {
        Some(p) => p.c,
        None => { let m = &model.mats[region as usize]; fem::d_iso(m.young, m.poisson) }
    }
}

/// eᵀ g for a field-like vector g: the Voigt stress-like vector Σᵢ e[i][J] gᵢ.
fn et_g(e: &[[f64; 6]; 3], g: V3) -> [f64; 6] {
    let mut s = [0.0; 6];
    for j in 0..6 { for i in 0..3 { s[j] += e[i][j] * g[i]; } }
    s
}

fn mat3_vec(m: &[[f64; 3]; 3], v: V3) -> V3 { [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]] }

/// An electrode: its potential index (one for a floating electrode), whether its voltage is held, the
/// voltage (held) or the charge (floating).
pub struct Electrode {
    pub id: Value,
    pub nodes: Vec<usize>,
    pub fixed: bool,
    pub value: f64,
}

/// A sparse rectangular matrix by rows: (column, value), sorted and merged.
struct Rect { rows: Vec<Vec<(u32, f64)>> }

impl Rect {
    fn new(n: usize) -> Rect { Rect { rows: vec![Vec::new(); n] } }
    fn finish(&mut self) {
        for r in self.rows.iter_mut() {
            r.sort_by_key(|x| x.0);
            let mut out: Vec<(u32, f64)> = Vec::with_capacity(r.len());
            for &(c, v) in r.iter() { match out.last_mut() { Some(l) if l.0 == c => l.1 += v, _ => out.push((c, v)) } }
            *r = out;
        }
    }
    /// y = A x.
    fn mul(&self, x: &[f64], ny: usize) -> Vec<f64> {
        let mut y = vec![0.0; ny];
        for (i, r) in self.rows.iter().enumerate() { let mut s = 0.0; for &(c, v) in r { s += v * x[c as usize]; } y[i] = s; }
        y
    }
    /// y = Aᵀ x.
    fn mul_t(&self, x: &[f64], ny: usize) -> Vec<f64> {
        let mut y = vec![0.0; ny];
        for (i, r) in self.rows.iter().enumerate() { let xi = x[i]; if xi == 0.0 { continue; } for &(c, v) in r { y[c as usize] += v * xi; } }
        y
    }
}

/// The coupled system of a piezoelectric analysis.
pub struct System {
    pub asm: Assembly,
    /// The structural stiffness with a tiny spring when nothing supports the parts.
    k: Csr,
    kup: Rect,
    kpp: Csr,
    kff: Csr,
    pre_f: Pre,
    /// Potential index of every mesh node (a floating electrode's nodes share one).
    pub pmap: Vec<usize>,
    pub pfixed: Vec<bool>,
    /// Held voltages (at held indices) and the given charges of floating electrodes (at their index).
    pub pval: Vec<f64>,
    pub qext: Vec<f64>,
    pub electrodes: Vec<Electrode>,
    pub np: usize,
    pub supported: bool,
}

impl System {
    /// Kff⁻¹ r on the free potentials (r is zeroed at the held ones).
    fn kff_solve(&self, r: &[f64]) -> Vec<f64> {
        let mut b = r.to_vec();
        for i in 0..self.np { if self.pfixed[i] { b[i] = 0.0; } }
        let mut x = vec![0.0; self.np];
        let _ = pcg(&self.kff, &b, &mut x, &self.pre_f, 1e-12, 20000.max(self.np), None);
        for i in 0..self.np { if self.pfixed[i] { x[i] = 0.0; } }
        x
    }

    /// Kuφᵀ u (a charge-like vector on the potentials).
    fn kpu(&self, u: &[f64]) -> Vec<f64> { self.kup.mul_t(u, self.np) }
    /// Kuφ φ (forces on the displacements).
    fn kup_mul(&self, p: &[f64]) -> Vec<f64> { self.kup.mul(p, self.asm.n) }

    /// The free potentials a displacement adds: Kff⁻¹ Kuφ_fᵀ u.
    pub fn phi_of(&self, u: &[f64]) -> Vec<f64> { self.kff_solve(&self.kpu(u)) }

    /// S x = K x + Kuφ Kff⁻¹ Kuφᵀ x on the free displacements (held rows zero).
    fn apply_s(&self, x: &[f64], y: &mut [f64]) {
        self.k.matvec(x, y);
        let add = self.kup_mul(&self.phi_of(x));
        for i in 0..self.asm.n { y[i] = if self.asm.fixed[i] { 0.0 } else { y[i] + add[i] }; }
    }

    /// The potentials of a solution: held values, the free ones from u (and the voltages and charges when
    /// `loads`), each mesh node's from its index.
    pub fn potentials(&self, u: &[f64], loads: bool) -> Vec<f64> {
        let mut r = self.kpu(u);
        if loads {
            let kv = self.kpp.mul(&self.pval);
            for i in 0..self.np { r[i] += self.qext[i] - kv[i]; }
        }
        let mut p = self.kff_solve(&r);
        if loads { for i in 0..self.np { if self.pfixed[i] { p[i] = self.pval[i]; } } }
        p
    }

    /// The charge on each electrode: Q = −Σ (Kuφᵀ u − Kφφ φ) over its potentials.
    pub fn charges(&self, u: &[f64], p: &[f64]) -> Vec<f64> {
        let a = self.kpu(u);
        let b = self.kpp.mul(p);
        self.electrodes.iter().map(|el| -el.nodes.iter().map(|&i| a[i] - b[i]).sum::<f64>()).collect()
    }

    /// Solves S x = b (b zero at held dofs) by preconditioned conjugate gradients.
    fn solve_s(&self, b: &[f64], ctx: &mut Ctx, f0: f64, f1: f64) -> Result<Vec<f64>, String> {
        let n = self.asm.n;
        let mut kc = self.k.clone();
        let zero = vec![0.0; n];
        let mut dummy = vec![0.0; n];
        kc.constrain(&self.asm.fixed, &zero, &mut dummy);
        let pre = crate::sparse::precond(&kc, &self.asm.xs, 3);
        let bnorm = b.iter().map(|v| v * v).sum::<f64>().sqrt();
        let mut x = vec![0.0; n];
        if bnorm == 0.0 { return Ok(x); }
        let mut r = b.to_vec();
        let mut z = vec![0.0; n];
        pre.apply(&r, &mut z);
        for i in 0..n { if self.asm.fixed[i] { z[i] = 0.0; } }
        let mut p = z.clone();
        let mut rz: f64 = r.iter().zip(&z).map(|(a, b)| a * b).sum();
        let mut ap = vec![0.0; n];
        let tol = 1e-9;
        for it in 0..(4000.max(n / 4)) {
            let res = r.iter().map(|v| v * v).sum::<f64>().sqrt() / bnorm;
            if res <= tol { return Ok(x); }
            if it % 10 == 0 {
                let frac = ((-res.max(1e-300).log10()) / (-tol.log10())).clamp(0.0, 1.0);
                ctx.step(f0 + (f1 - f0) * frac, "progress.solve")?;
            }
            self.apply_s(&p, &mut ap);
            let pap: f64 = p.iter().zip(&ap).map(|(a, b)| a * b).sum();
            if !(pap > 0.0) { return Err("solver.notPositive".into()); }
            let alpha = rz / pap;
            for i in 0..n { x[i] += alpha * p[i]; r[i] -= alpha * ap[i]; }
            pre.apply(&r, &mut z);
            for i in 0..n { if self.asm.fixed[i] { z[i] = 0.0; } }
            let rz2: f64 = r.iter().zip(&z).map(|(a, b)| a * b).sum();
            let beta = rz2 / rz;
            rz = rz2;
            for i in 0..n { p[i] = z[i] + beta * p[i]; }
        }
        Err("solver.noConvergence".into())
    }

    /// The right-hand side on the free displacements for given loads (forces F, the held voltages and the
    /// floating charges) and prescribed displacements u_p: F − K u_p − Kuφ (V + Kff⁻¹ (Kuφᵀ u_p − K_fd V + Q)).
    fn rhs(&self, f: &[f64], up: &[f64]) -> (Vec<f64>, Vec<f64>) {
        let n = self.asm.n;
        let ku = self.k.mul(up);
        let pa = self.potentials(up, true);
        let fp = self.kup_mul(&pa);
        let mut b = vec![0.0; n];
        for i in 0..n { if !self.asm.fixed[i] { b[i] = f[i] - ku[i] - fp[i]; } }
        (b, pa)
    }
}

/// Builds the coupled system (with the mass matrix when `with_mass`).
pub fn build(model: &Model, with_mass: bool, ctx: &mut Ctx) -> Result<System, String> {
    let mesh = &model.mesh;
    let nn = mesh.nnodes();
    let solid = model.solid_elements();
    let mats: Vec<Option<PiezoMat>> = (0..model.bodies.len() as u32).map(|r| material(model, r)).collect();
    let piezo_elems: Vec<usize> = solid.iter().copied().filter(|&e| mats.get(mesh.elem_region(e) as usize).map(|m| m.is_some()).unwrap_or(false)).collect();
    if piezo_elems.is_empty() { return Err("piezo.noPiezo".into()); }
    let asm = ctx.sub(0.0, 0.3, |c| structural::assemble(model, with_mass, None, c))?;
    // Potential indices: a floating electrode's nodes share the first one's.
    let mut used = vec![false; nn];
    for &e in &piezo_elems { for &q in &mesh.element(e) { used[q as usize] = true; } }
    let mut pmap: Vec<usize> = (0..nn).collect();
    let mut owner: Vec<Option<usize>> = vec![None; nn];
    let mut electrodes: Vec<Electrode> = Vec::new();
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        let (fixed, value) = match kind(bc) {
            "voltage" => (true, num(bc, "value", 0.0)),
            "electrode" => (false, num(bc, "charge", 0.0)),
            _ => continue,
        };
        let nodes: Vec<usize> = mesh.face_nodes(&model.faces_of(bc)).into_iter().map(|q| q as usize).filter(|&q| used[q] && owner[q].is_none()).collect();
        if nodes.is_empty() { continue; }
        let ei = electrodes.len();
        for &q in &nodes { owner[q] = Some(ei); }
        let list = if fixed { nodes } else {
            let master = nodes[0];
            for &q in &nodes { pmap[q] = master; }
            vec![master]
        };
        electrodes.push(Electrode { id: bc.get("id").cloned().unwrap_or(Value::Null), nodes: list, fixed, value });
    }
    if electrodes.is_empty() { return Err("piezo.noElectrodes".into()); }
    let np = nn;
    let mut kpp = Csr::pattern(np, 1, &mut piezo_elems.iter().map(|&e| mesh.element(e).iter().map(|&q| pmap[q as usize] as u32).collect::<Vec<u32>>()));
    let mut kup = Rect::new(asm.n);
    for (i, &el) in piezo_elems.iter().enumerate() {
        let pm = mats[mesh.elem_region(el) as usize].unwrap();
        let nel = mesh.element(el).len();
        let (conn, gps) = structural::element_points(model, el, fem::stiffness_degree(nel))?;
        let pidx: Vec<usize> = conn.iter().map(|&q| pmap[q as usize]).collect();
        let mut kee = vec![0.0; nel * nel];
        let mut col = vec![0.0; 3 * nel];
        for gp in &gps {
            for b in 0..nel {
                let s = et_g(&pm.e, gp.dn[b]);
                col.iter_mut().for_each(|v| *v = 0.0);
                fem::bt_s(&gp.dn, &s, gp.w, &mut col);
                for a in 0..nel { for c in 0..3 { let v = col[3 * a + c]; if v != 0.0 { kup.rows[3 * conn[a] as usize + c].push((pidx[b] as u32, v)); } } }
                let eg = mat3_vec(&pm.eps, gp.dn[b]);
                for a in 0..nel { kee[a * nel + b] += gp.w * geom::dot(gp.dn[a], eg); }
            }
        }
        kpp.add_element(&pidx, &kee);
        if i % 2000 == 0 { ctx.step(0.3 + 0.1 * i as f64 / piezo_elems.len() as f64, "progress.assemble")?; }
    }
    kup.finish();
    // Held potentials: voltage electrodes, and every index no piezoelectric element uses (a floating
    // electrode's other nodes, the other bodies).
    let mut has = vec![false; np];
    for &e in &piezo_elems { for &q in &mesh.element(e) { has[pmap[q as usize]] = true; } }
    let mut pfixed: Vec<bool> = has.iter().map(|h| !h).collect();
    let mut pval = vec![0.0; np];
    let mut qext = vec![0.0; np];
    for el in &electrodes {
        for &i in &el.nodes { if el.fixed { pfixed[i] = true; pval[i] = el.value; } else { qext[i] = el.value; } }
    }
    if !electrodes.iter().any(|e| e.fixed) { return Err("piezo.noGround".into()); }
    let mut kff = kpp.clone();
    let zero = vec![0.0; np];
    let mut dummy = vec![0.0; np];
    kff.constrain(&pfixed, &zero, &mut dummy);
    let pre_f = Pre::new(&kff);
    // Without supports the parts can move as a whole: a tiny spring at every node (as the static analysis).
    let supported = asm.fixed.iter().zip(asm.unused.iter()).any(|(f, u)| *f && !u);
    let mut k = asm.k.clone();
    if !supported {
        let d = k.diag();
        let avg = d.iter().sum::<f64>() / d.len().max(1) as f64;
        for i in 0..asm.n { if !asm.fixed[i] { k.add(i, i, 1e-8 * avg); } }
    }
    Ok(System { asm, k, kup, kpp, kff, pre_f, pmap, pfixed, pval, qext, electrodes, np, supported })
}

/// Stress σ = c^E ε − eᵀ E (the piezoelectric bodies) or the elastic stress, strain, and the electric
/// field and displacement, averaged at the nodes.
pub struct Fields {
    pub st: Stress,
    pub e: Vec<V3>,
    pub d: Vec<V3>,
}

pub fn fields(model: &Model, sys: &System, u: &[f64], p: &[f64]) -> Result<Fields, String> {
    let mesh = &model.mesh;
    let nn = mesh.nnodes();
    let mut s = vec![[0.0; 6]; nn];
    let mut strain = vec![[0.0; 6]; nn];
    let mut ef = vec![[0.0; 3]; nn];
    let mut df = vec![[0.0; 3]; nn];
    let mut cnt = vec![0.0; nn];
    let mut cnt_e = vec![0.0; nn];
    for el in model.solid_elements() {
        let r = mesh.elem_region(el);
        let pm = material(model, r);
        let c = match &pm { Some(m) => m.c, None => elastic(model, r) };
        let conn = mesh.element(el);
        let nel = conn.len();
        let x: Vec<V3> = conn.iter().map(|&i| model.x[i as usize]).collect();
        let ue: Vec<f64> = conn.iter().flat_map(|&n| [u[3 * n as usize], u[3 * n as usize + 1], u[3 * n as usize + 2]]).collect();
        let pe: Vec<f64> = conn.iter().map(|&n| p[sys.pmap[n as usize]]).collect();
        let at = |gp: &fem::Gp| -> ([f64; 6], [f64; 6], V3, V3) {
            let eps = fem::strain(&gp.dn, &ue);
            let mut sv = fem::mat6_vec(&c, &eps);
            let (mut e, mut d) = ([0.0; 3], [0.0; 3]);
            if let Some(m) = &pm {
                for (b, g) in gp.dn.iter().enumerate() { for k in 0..3 { e[k] -= g[k] * pe[b]; } }
                let te = et_g(&m.e, e);
                for k in 0..6 { sv[k] -= te[k]; }
                let de = mat3_vec(&m.eps, e);
                for i in 0..3 { d[i] = de[i]; for j in 0..6 { d[i] += m.e[i][j] * eps[j]; } }
            }
            (sv, eps, e, d)
        };
        let corners = fem::node_coords(nel);
        let pts: Vec<(usize, ([f64; 6], [f64; 6], V3, V3))> = if nel == 8 {
            let gps = fem::points(&x, 2)?;
            let vals: Vec<_> = gps.iter().map(&at).collect();
            fem::extrapolation(nel).iter().enumerate().map(|(a, row)| {
                let mut o = ([0.0; 6], [0.0; 6], [0.0; 3], [0.0; 3]);
                for (w, v) in row.iter().zip(&vals) {
                    for k in 0..6 { o.0[k] += w * v.0[k]; o.1[k] += w * v.1[k]; }
                    for k in 0..3 { o.2[k] += w * v.2[k]; o.3[k] += w * v.3[k]; }
                }
                (a, o)
            }).collect()
        } else {
            corners.iter().enumerate().map(|(a, l)| fem::point(&x, l, 1.0).map(|gp| (a, at(&gp)))).collect::<Result<_, _>>()?
        };
        for (a, v) in pts {
            let node = conn[a] as usize;
            for k in 0..6 { s[node][k] += v.0[k]; strain[node][k] += v.1[k]; }
            cnt[node] += 1.0;
            if pm.is_some() { for k in 0..3 { ef[node][k] += v.2[k]; df[node][k] += v.3[k]; } cnt_e[node] += 1.0; }
        }
    }
    for i in 0..nn {
        if cnt[i] > 0.0 { for k in 0..6 { s[i][k] /= cnt[i]; strain[i][k] /= cnt[i]; } }
        if cnt_e[i] > 0.0 { for k in 0..3 { ef[i][k] /= cnt_e[i]; df[i][k] /= cnt_e[i]; } }
    }
    Ok(Fields { st: Stress { s, e: strain, gp: Vec::new() }, e: ef, d: df })
}

/// Nodal potentials for display: each mesh node's from its index, NaN outside the piezoelectric bodies.
fn nodal_potential(sys: &System, p: &[f64], model: &Model) -> Vec<f64> {
    let mut used = vec![false; model.mesh.nnodes()];
    for el in model.solid_elements() {
        if material(model, model.mesh.elem_region(el)).is_none() { continue; }
        for &q in &model.mesh.element(el) { used[q as usize] = true; }
    }
    (0..model.mesh.nnodes()).map(|i| if used[i] { p[sys.pmap[i]] } else { f64::NAN }).collect()
}

/// The results every piezoelectric analysis has: the structural fields plus potential, field, and
/// electric displacement.
fn put_all(model: &Model, out: &mut Out, sys: &System, u: &[f64], p: &[f64]) -> Result<(Value, f64), String> {
    let fl = fields(model, sys, u, p)?;
    let mut res = structural::put_fields(model, out, u, &fl.st, "");
    let nc = model.mesh.ncorner;
    let pot = nodal_potential(sys, p, model);
    let emag: Vec<f64> = (0..nc).map(|i| geom::norm(fl.e[i])).collect();
    let dmag: Vec<f64> = (0..nc).map(|i| geom::norm(fl.d[i])).collect();
    let emax = emag.iter().cloned().fold(0.0, f64::max);
    let f = res["fields"].as_object_mut().unwrap();
    f.insert("potential".into(), out.f32s(&pot[..nc]));
    f.insert("field".into(), out.f32s(&emag));
    f.insert("fieldVector".into(), out.f32s(&(0..nc).flat_map(|i| fl.e[i]).collect::<Vec<_>>()));
    f.insert("electricDisplacement".into(), out.f32s(&dmag));
    let (lo, hi) = pot[..nc].iter().filter(|v| v.is_finite()).fold((f64::INFINITY, f64::NEG_INFINITY), |a, &v| (a.0.min(v), a.1.max(v)));
    res["min"] = json!({ "potential": lo });
    res["max"]["potential"] = json!(hi);
    res["max"]["field"] = json!(emax);
    Ok((res, emax))
}

/// The electrodes' voltages and charges.
fn electrode_table(sys: &System, p: &[f64], q: &[f64]) -> Vec<Value> {
    sys.electrodes.iter().zip(q.iter()).map(|(el, &qe)| json!({ "id": el.id, "kind": if el.fixed { "voltage" } else { "floating" }, "voltage": p[el.nodes[0]], "charge": qe })).collect()
}

/// Static: displacements and potentials under voltages, charges, forces and supports.
pub fn run_static(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let sys = build(model, false, ctx)?;
    let n = sys.asm.n;
    let up: Vec<f64> = (0..n).map(|i| if sys.asm.fixed[i] { sys.asm.values[i] } else { 0.0 }).collect();
    let (b, _) = sys.rhs(&sys.asm.f, &up);
    let u0 = sys.solve_s(&b, ctx, 0.45, 0.9)?;
    let u: Vec<f64> = (0..n).map(|i| up[i] + u0[i]).collect();
    ctx.step(0.92, "progress.results")?;
    let p = sys.potentials(&u, true);
    let q = sys.charges(&u, &p);
    let (res, emax) = put_all(model, out, &sys, &u, &p)?;
    // The capacitance between the held electrodes (with the parts as they are held), and the voltage
    // a floating electrode reaches (a sensor's output).
    let held: Vec<usize> = (0..sys.electrodes.len()).filter(|&i| sys.electrodes[i].fixed).collect();
    let span = held.iter().map(|&i| sys.electrodes[i].value).fold(f64::NEG_INFINITY, f64::max) - held.iter().map(|&i| sys.electrodes[i].value).fold(f64::INFINITY, f64::min);
    let hi = held.iter().copied().max_by(|&a, &b| sys.electrodes[a].value.partial_cmp(&sys.electrodes[b].value).unwrap());
    let charge = hi.map(|i| q[i]).unwrap_or(0.0);
    let floating = sys.electrodes.iter().filter(|e| !e.fixed).map(|e| p[e.nodes[0]]).fold(0.0f64, |a, v| if v.abs() > a.abs() { v } else { a });
    out.set("result", res);
    out.set("piezo", json!({
        "electrodes": electrode_table(&sys, &p, &q),
        "charge": charge,
        "capacitance": if span > 0.0 { charge / span } else { 0.0 },
        "floatingVoltage": floating,
        "maxField": emax,
        "supported": sys.supported,
    }));
    structural::summary(model, out)?;
    Ok(())
}

/// The lowest modes of S φ = ω² M φ (driven electrodes short-circuited, floating ones open).
fn modes(sys: &System, nev: usize, ctx: &mut Ctx, f0: f64, f1: f64) -> Result<(Vec<f64>, Vec<Vec<f64>>), String> {
    let n = sys.asm.n;
    let mut mm = sys.asm.m.clone().ok_or("modal.noMass")?;
    mm.zero_fixed(&sys.asm.fixed, 0.0);
    let mut kc = sys.asm.k.clone();
    let zero = vec![0.0; n];
    let mut dummy = vec![0.0; n];
    kc.constrain(&sys.asm.fixed, &zero, &mut dummy);
    // Free parts: a small shift keeps S + σM definite (the rigid modes come out near 0 Hz).
    let sigma = if sys.supported { 0.0 } else {
        let dk: f64 = kc.diag().iter().sum();
        let dm: f64 = mm.diag().iter().sum();
        1e-6 * dk / dm.max(1e-300)
    };
    let ks = if sigma > 0.0 { kc.axpy(sigma, &mm) } else { kc };
    let pre = crate::sparse::precond(&ks, &sys.asm.xs, 3);
    let mask: Vec<bool> = sys.asm.fixed.iter().map(|f| !f).collect();
    let base = &sys.asm.k;
    let a = |x: &[f64], y: &mut [f64]| {
        // S x on the free dofs (+ σ M x), held rows as the identity.
        base.matvec(x, y);
        let add = sys.kup_mul(&sys.phi_of(x));
        let mx = if sigma > 0.0 { mm.mul(x) } else { Vec::new() };
        for i in 0..n {
            y[i] = if sys.asm.fixed[i] { x[i] } else { y[i] + add[i] + if sigma > 0.0 { sigma * mx[i] } else { 0.0 } };
        }
    };
    let b = |x: &[f64], y: &mut [f64]| mm.matvec(x, y);
    let t = |x: &[f64], y: &mut [f64]| pre.apply(x, y);
    let e = lobpcg(&a, &b, &t, n, nev, &mask, 1e-6, 600, ctx, f0, f1)?;
    if !e.converged && e.values.is_empty() { return Err("eigen.noConvergence".into()); }
    Ok((e.values.iter().map(|v| (v - sigma).max(0.0)).collect(), e.vectors))
}

/// Modal: resonance frequencies and shapes with the electrodes' conditions, and each mode's potential.
pub fn run_modal(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let nev = model.setting_u("modes", 6).clamp(1, 40);
    let sys = build(model, true, ctx)?;
    let (w2, shapes) = ctx.sub(0.4, 0.9, |c| modes(&sys, nev, c, 0.0, 1.0))?;
    ctx.step(0.92, "progress.results")?;
    let m = sys.asm.m.as_ref().unwrap();
    let mut list = Vec::new();
    let nc = model.mesh.ncorner;
    for (i, (l, phi)) in w2.iter().zip(shapes.iter()).enumerate() {
        let f = l.sqrt() / (2.0 * std::f64::consts::PI);
        let mphi = m.mul(phi);
        let part: Vec<f64> = (0..3).map(|c| (0..3 * model.mesh.nnodes()).filter(|k| k % 3 == c).map(|k| mphi[k]).sum::<f64>()).collect();
        let shape: Vec<f64> = (0..nc).map(|k| (phi[3 * k].powi(2) + phi[3 * k + 1].powi(2) + phi[3 * k + 2].powi(2)).sqrt()).collect();
        let vec: Vec<f64> = (0..nc).flat_map(|k| [phi[3 * k], phi[3 * k + 1], phi[3 * k + 2]]).collect();
        let p = sys.potentials(phi, false);
        let pot = nodal_potential(&sys, &p, model);
        // The share of the mode's strain energy stored electrically: k² = φᵀ Kuφ Kff⁻¹ Kuφᵀ φ / φᵀ S φ.
        let ku = sys.asm.k.mul(phi);
        let ek: f64 = phi.iter().zip(&ku).map(|(a, b)| a * b).sum();
        let ec: f64 = sys.kpu(phi).iter().zip(&p).map(|(a, b)| a * b).sum();
        let field = out.f32s(&shape);
        let vecv = out.f32s(&vec);
        let potv = out.f32s(&pot[..nc]);
        list.push(json!({ "mode": i + 1, "frequency": f, "participation": part, "field": field, "vector": vecv, "potential": potv, "coupling": if ek + ec > 0.0 { (ec / (ek + ec)).max(0.0).sqrt() } else { 0.0 } }));
    }
    out.set("modes", Value::Array(list));
    structural::summary(model, out)?;
    Ok(())
}

/// Harmonic: the voltages (amplitudes) and forces at every frequency of a sweep; the displacement at a
/// probe and the admittance of the driven electrode, the fields at the peak (or chosen) frequency.
pub fn run_harmonic(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    use std::f64::consts::PI;
    let f0 = model.setting_f("fmin", 0.0).max(0.0);
    let f1 = model.setting_f("fmax", 100000.0).max(f0 + 1e-6);
    let npts = model.setting_u("points", 200).clamp(5, 4000);
    let zeta = model.setting_f("damping", 0.01);
    let nev = model.setting_u("modes", 12).clamp(1, 60);
    let sys = build(model, true, ctx)?;
    let n = sys.asm.n;
    let zero = vec![0.0; n];
    // The static solution under the loads (the response at 0 Hz) and the modes.
    let (b, _) = sys.rhs(&sys.asm.f, &zero);
    let us = ctx.sub(0.3, 0.5, |c| sys.solve_s(&b, c, 0.0, 1.0))?;
    let (w2, phi) = ctx.sub(0.5, 0.88, |c| modes(&sys, nev, c, 0.0, 1.0))?;
    ctx.step(0.9, "progress.results")?;
    let w: Vec<f64> = w2.iter().map(|v| v.sqrt()).collect();
    let pmod: Vec<f64> = phi.iter().map(|ph| ph.iter().zip(&b).map(|(a, c)| a * c).sum()).collect();
    // The driven electrode: the held one with the largest voltage amplitude.
    let drive = (0..sys.electrodes.len()).filter(|&i| sys.electrodes[i].fixed && sys.electrodes[i].value != 0.0)
        .max_by(|&a, &c| sys.electrodes[a].value.abs().partial_cmp(&sys.electrodes[c].value.abs()).unwrap());
    // Charges: of the static solution, and what each mode adds (its displacement-driven part).
    let ps = sys.potentials(&us, true);
    let qs = sys.charges(&us, &ps);
    let qm: Vec<Vec<f64>> = phi.iter().map(|ph| { let p = sys.potentials(ph, false); sys.charges(ph, &p) }).collect();
    // Mode-acceleration: u(ω) = u_s + Σ φᵢ pᵢ (1/(ωᵢ² − ω² + 2iζωᵢω) − 1/ωᵢ²).
    let coef = |om: f64| -> Vec<(f64, f64)> {
        w.iter().zip(&pmod).map(|(&wi, &pi)| {
            if wi <= 1e-9 { return (0.0, 0.0); }
            let (re, im) = (wi * wi - om * om, 2.0 * zeta * wi * om);
            let d = re * re + im * im;
            (pi * re / d - pi / (wi * wi), -pi * im / d)
        }).collect()
    };
    let probes = model.probe_nodes(|| {
        let p = phi.first().unwrap_or(&us);
        (0..model.mesh.ncorner).max_by(|&a, &c| {
            let ma = p[3 * a].powi(2) + p[3 * a + 1].powi(2) + p[3 * a + 2].powi(2);
            let mc = p[3 * c].powi(2) + p[3 * c + 1].powi(2) + p[3 * c + 2].powi(2);
            ma.partial_cmp(&mc).unwrap()
        }).unwrap_or(0)
    });
    let probe = probes[0];
    let mut freqs = Vec::with_capacity(npts);
    let mut amp = [Vec::new(), Vec::new(), Vec::new()];
    let mut phase = [Vec::new(), Vec::new(), Vec::new()];
    let mut pamp: Vec<[Vec<f64>; 3]> = probes.iter().map(|_| [Vec::new(), Vec::new(), Vec::new()]).collect();
    let mut ymag = Vec::with_capacity(npts);
    let mut yph = Vec::with_capacity(npts);
    let mut best = (0.0, f0);
    for s in 0..npts {
        let f = f0 + (f1 - f0) * s as f64 / (npts - 1) as f64;
        let om = 2.0 * PI * f;
        let c = coef(om);
        let mut mag2 = 0.0;
        let comp_at = |node: usize, comp: usize| -> (f64, f64) {
            let k = 3 * node + comp;
            let mut re = us[k];
            let mut im = 0.0;
            for (i, (a, bb)) in c.iter().enumerate() { re += a * phi[i][k]; im += bb * phi[i][k]; }
            (re, im)
        };
        for comp in 0..3 {
            let (re, im) = comp_at(probe, comp);
            amp[comp].push((re * re + im * im).sqrt());
            phase[comp].push(im.atan2(re).to_degrees());
            mag2 += re * re + im * im;
        }
        for (pi, &pn) in probes.iter().enumerate() { for comp in 0..3 { let (re, im) = comp_at(pn, comp); pamp[pi][comp].push((re * re + im * im).sqrt()); } }
        if let Some(d) = drive {
            // Y = iω Q / V.
            let (mut qr, mut qi) = (qs[d], 0.0);
            for (i, (a, bb)) in c.iter().enumerate() { qr += a * qm[i][d]; qi += bb * qm[i][d]; }
            let v = sys.electrodes[d].value;
            let (yr, yi) = (-om * qi / v, om * qr / v);
            ymag.push((yr * yr + yi * yi).sqrt());
            yph.push(yi.atan2(yr).to_degrees());
        }
        if mag2.sqrt() > best.0 { best = (mag2.sqrt(), f); }
        freqs.push(f);
    }
    // The fields at the chosen frequency (default: the peak).
    let fsel = model.setting_f("frequency", best.1);
    let c = coef(2.0 * PI * fsel);
    let mut ure = us.clone();
    let mut uim = vec![0.0; n];
    for (i, (a, bb)) in c.iter().enumerate() { for k in 0..n { ure[k] += a * phi[i][k]; uim[k] += bb * phi[i][k]; } }
    let pre_ = sys.potentials(&ure, true);
    let pim = sys.potentials(&uim, false);
    let nc = model.mesh.ncorner;
    let ampl: Vec<f64> = (0..n).map(|k| (ure[k].powi(2) + uim[k].powi(2)).sqrt()).collect();
    let fre = fields(model, &sys, &ure, &pre_)?;
    let fim = fields(model, &sys, &uim, &pim)?;
    let samp: Vec<[f64; 6]> = (0..model.mesh.nnodes()).map(|i| { let mut s = [0.0; 6]; for k in 0..6 { s[k] = (fre.st.s[i][k].powi(2) + fim.st.s[i][k].powi(2)).sqrt(); } s }).collect();
    let st = Stress { s: samp, e: vec![[0.0; 6]; model.mesh.nnodes()], gp: Vec::new() };
    let mut res = structural::put_fields(model, out, &ampl, &st, "");
    let pr = nodal_potential(&sys, &pre_, model);
    let pi_ = nodal_potential(&sys, &pim, model);
    let pamp_n: Vec<f64> = (0..nc).map(|i| (pr[i].powi(2) + pi_[i].powi(2)).sqrt()).collect();
    let emag: Vec<f64> = (0..nc).map(|i| (geom::dot(fre.e[i], fre.e[i]) + geom::dot(fim.e[i], fim.e[i])).sqrt()).collect();
    {
        let f = res["fields"].as_object_mut().unwrap();
        f.insert("potential".into(), out.f32s(&pamp_n));
        f.insert("field".into(), out.f32s(&emag));
    }
    res["max"]["field"] = json!(emag.iter().cloned().fold(0.0, f64::max));
    let total: Vec<f64> = (0..nc).map(|i| (0..3).map(|k| ure[3 * i + k].powi(2) + uim[3 * i + k].powi(2)).sum::<f64>().sqrt()).collect();
    out.set("result", res);
    let re_v = out.f32s(&ure[..3 * nc]);
    let im_v = out.f32s(&uim[..3 * nc]);
    let tot_v = out.f32s(&total);
    out.set("harmonic", json!({
        "frequencies": freqs.clone(), "amplitude": amp, "phase": phase, "probe": probe, "probePoint": model.mesh.nodes[probe],
        "frequency": fsel, "re": re_v, "im": im_v, "total": tot_v,
        "probes": probes.iter().zip(pamp.iter()).map(|(&pn, a)| json!({ "node": pn, "point": model.mesh.nodes[pn], "amplitude": a })).collect::<Vec<_>>(),
        "naturalFrequencies": w.iter().map(|x| x / (2.0 * PI)).collect::<Vec<_>>(),
    }));
    // Resonance (largest admittance) and anti-resonance (smallest) of the driven electrode.
    let fr = ymag.iter().enumerate().fold((0usize, f64::NEG_INFINITY), |a, (i, &v)| if v > a.1 { (i, v) } else { a }).0;
    let fa = ymag.iter().enumerate().skip(fr).fold((fr, f64::INFINITY), |a, (i, &v)| if v < a.1 { (i, v) } else { a }).0;
    out.set("piezo", json!({
        "frequencies": freqs, "admittance": ymag, "admittancePhase": yph,
        "drive": drive.map(|d| sys.electrodes[d].id.clone()),
        "resonance": if ymag.is_empty() { Value::Null } else { json!(f0 + (f1 - f0) * fr as f64 / (npts - 1) as f64) },
        "antiresonance": if ymag.is_empty() || fa == fr { Value::Null } else { json!(f0 + (f1 - f0) * fa as f64 / (npts - 1) as f64) },
        "capacitance": drive.map(|d| qs[d] / sys.electrodes[d].value).unwrap_or(0.0),
        "electrodes": electrode_table(&sys, &ps, &qs),
    }));
    structural::summary(model, out)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// d = e s^E (the strain per field at zero stress) from the constants.
    fn d_const(m: &Material) -> [[f64; 6]; 3] {
        let p = local(m);
        let mut a = Vec::new();
        for i in 0..6 { for j in 0..6 { a.push(p.c[i][j]); } }
        let mut d = [[0.0; 6]; 3];
        for i in 0..3 {
            // d_i = s e_iᵀ: solve c x = e_i.
            let x = crate::dense::solve(&a, &p.e[i], 6).unwrap();
            for j in 0..6 { d[i][j] = x[j]; }
        }
        d
    }

    fn job(material: &str, size: [f64; 3], bcs: &str, analysis: &str, settings: &str, mesh: f64) -> String {
        format!(r#"{{ "analysis": "{analysis}", "unit": 0.001,
          "materials": {{ "m": {mat} }},
          "bodies": [ {{ "id": "p", "material": "m", "shape": {{ "type": "box", "size": [{}, {}, {}], "placement": {{ "position": [0, 0, {}], "rotation": [0, 0, 0] }} }} }} ],
          "mesh": {{ "size": {mesh}, "order": 2 }}, "bcs": [ {bcs} ], "settings": {{ {settings} }} }}"#,
          size[0], size[1], size[2], size[2] / 2.0, mat = serde_json::to_string(&material_json(material)).unwrap())
    }

    fn material_json(id: &str) -> Value {
        let m = crate::materials::library(id).unwrap();
        json!({ "name": m.name, "density": m.density, "young": m.young, "poisson": m.poisson, "cE11": m.c_e11, "cE12": m.c_e12, "cE13": m.c_e13, "cE33": m.c_e33, "cE44": m.c_e44,
                "e31": m.e31, "e33": m.e33, "e15": m.e15, "epsS11": m.eps_s11, "epsS33": m.eps_s33, "permittivity": m.permittivity })
    }

    fn face(c: [f64; 3], n: [f64; 3], a: f64) -> String { format!(r#"{{ "body": "p", "other": null, "c": {c:?}, "n": {n:?}, "a": {a} }}"#) }

    fn run(j: &str) -> Value {
        let b = crate::run_job_json(j, &mut |_, _| true).unwrap();
        crate::out::decode(&b).unwrap().0
    }

    #[test]
    fn rotated_constants_keep_their_invariants() {
        let m = crate::materials::library("pzt5a").unwrap();
        let p = local(&m);
        let r = rotate(&p, [0.0, 0.0, 1.0]);
        for i in 0..6 { for j in 0..6 { assert!((r.c[i][j] - p.c[i][j]).abs() < 1e-3 * p.c[0][0]); } }
        // Poled along x: c33 moves to xx, e33 to D_x from ε_xx.
        let x = rotate(&p, [1.0, 0.0, 0.0]);
        assert!((x.c[0][0] - m.c_e33).abs() < 1e-6 * m.c_e33);
        assert!((x.e[0][0] - m.e33).abs() < 1e-9);
        assert!((x.eps[0][0] - m.eps_s33 * EPS0).abs() < 1e-20);
    }

    /// A free plate between two electrodes strains d33 E through its thickness and d31 E across.
    #[test]
    fn a_free_plate_strains_by_the_piezo_constants() {
        let (w, t) = (10.0, 2.0);
        let v = 100.0;
        let bcs = format!(r#"{{ "type": "voltage", "id": "top", "value": {v}, "faces": [{}] }}, {{ "type": "voltage", "id": "bottom", "value": 0, "faces": [{}] }},
            {{ "type": "frictionless", "faces": [{}, {}, {}] }}"#,
            face([0.0, 0.0, t], [0.0, 0.0, 1.0], w * w), face([0.0, 0.0, 0.0], [0.0, 0.0, -1.0], w * w),
            face([0.0, 0.0, 0.0], [0.0, 0.0, -1.0], w * w), face([-w / 2.0, 0.0, t / 2.0], [-1.0, 0.0, 0.0], w * t), face([0.0, -w / 2.0, t / 2.0], [0.0, -1.0, 0.0], w * t));
        let r = run(&job("pzt5a", [w, w, t], &bcs, "piezoStatic", "", 1.0));
        let m = crate::materials::library("pzt5a").unwrap();
        let d = d_const(&m);
        // E = −V/t along z: Δt = d33 E t = −d33 V (the field opposes the poling), Δw = d31 E w.
        let dt_expect = -d[2][2] * v;
        let dw_expect = -d[2][0] * v / t * w;
        let uz = r["result"]["max"]["displacement"].as_f64().unwrap();
        // The far top corner moves Δw along x and y and Δt along z.
        let expect = (dt_expect * dt_expect + 2.0 * dw_expect * dw_expect).sqrt();
        assert!((uz - expect).abs() < 0.02 * expect, "max displacement {uz} expected {expect} (d33 {} d31 {})", d[2][2], d[2][0]);
        // The charge: the plate's capacitance at zero stress, ε^T A / t, with ε^T = ε^S + d e.
        let mut eps_t = m.eps_s33 * EPS0;
        let p = local(&m);
        for j in 0..6 { eps_t += d[2][j] * p.e[2][j]; }
        let c_expect = eps_t * (w * w * 1e-6) / (t * 1e-3);
        let c = r["piezo"]["capacitance"].as_f64().unwrap();
        assert!((c - c_expect).abs() < 0.01 * c_expect, "capacitance {c} expected {c_expect}");
    }

    /// A column pressed along its poling axis with an open top electrode: V = g33 σ t (σ = F/A).
    #[test]
    fn an_open_circuit_sensor_gives_the_g33_voltage() {
        let (w, t) = (4.0, 8.0);
        let force = 100.0;
        let bcs = format!(r#"{{ "type": "voltage", "id": "bottom", "value": 0, "faces": [{}] }}, {{ "type": "electrode", "id": "top", "charge": 0, "faces": [{}] }},
            {{ "type": "frictionless", "faces": [{}, {}, {}] }}, {{ "type": "force", "vector": [0, 0, {}], "faces": [{}] }}"#,
            face([0.0, 0.0, 0.0], [0.0, 0.0, -1.0], w * w), face([0.0, 0.0, t], [0.0, 0.0, 1.0], w * w),
            face([0.0, 0.0, 0.0], [0.0, 0.0, -1.0], w * w), face([-w / 2.0, 0.0, t / 2.0], [-1.0, 0.0, 0.0], w * t), face([0.0, -w / 2.0, t / 2.0], [0.0, -1.0, 0.0], w * t),
            -force, face([0.0, 0.0, t], [0.0, 0.0, 1.0], w * w));
        let r = run(&job("pzt4", [w, w, t], &bcs, "piezoStatic", "", 1.0));
        let m = crate::materials::library("pzt4").unwrap();
        let d = d_const(&m);
        let p = local(&m);
        let mut eps_t = m.eps_s33 * EPS0;
        for j in 0..6 { eps_t += d[2][j] * p.e[2][j]; }
        let g33 = d[2][2] / eps_t;
        let sigma = -force / (w * w * 1e-6);
        // D = d33 σ + ε^T E = 0 → E = −d33 σ / ε^T, V_top = −E t = g33 σ t.
        let v_expect = g33 * sigma * t * 1e-3;
        let v = r["piezo"]["floatingVoltage"].as_f64().unwrap();
        assert!((v - v_expect).abs() < 0.02 * v_expect.abs(), "open-circuit voltage {v} expected {v_expect}");
    }

    /// A slender rod poled along its length, held axially at one end: the first length mode with open
    /// electrodes at the ends follows the stiffness at constant D (1/s33^D), shorted the one at constant E.
    #[test]
    fn a_rod_resonates_at_the_open_and_short_circuit_frequencies() {
        let (w, l) = (2.0, 30.0);
        let ends = |open: bool| format!(r#"{{ "type": "voltage", "id": "bottom", "value": 0, "faces": [{}] }}, {{ "type": "{}", "id": "top", "value": 0, "charge": 0, "faces": [{}] }},
            {{ "type": "frictionless", "faces": [{}, {}, {}] }}"#,
            face([0.0, 0.0, 0.0], [0.0, 0.0, -1.0], w * w), if open { "electrode" } else { "voltage" }, face([0.0, 0.0, l], [0.0, 0.0, 1.0], w * w),
            face([0.0, 0.0, 0.0], [0.0, 0.0, -1.0], w * w), face([-w / 2.0, 0.0, l / 2.0], [-1.0, 0.0, 0.0], w * l), face([0.0, -w / 2.0, l / 2.0], [0.0, -1.0, 0.0], w * l));
        let m = crate::materials::library("pzt5a").unwrap();
        let d = d_const(&m);
        let p = local(&m);
        // s33^E from the compliance (the inverse of c^E), k33² = d33² / (s33^E ε^T33).
        let mut a = Vec::new();
        for i in 0..6 { for j in 0..6 { a.push(p.c[i][j]); } }
        let s33 = crate::dense::solve(&a, &[0.0, 0.0, 1.0, 0.0, 0.0, 0.0], 6).unwrap()[2];
        let mut eps_t = m.eps_s33 * EPS0;
        for j in 0..6 { eps_t += d[2][j] * p.e[2][j]; }
        let k33 = d[2][2] * d[2][2] / (s33 * eps_t);
        let quarter = |s: f64| 1.0 / (4.0 * l * 1e-3) * (1.0 / (m.density * s)).sqrt();
        let r_open = run(&job("pzt5a", [w, w, l], &ends(true), "piezoModal", r#""modes": 4"#, 1.0));
        let r_short = run(&job("pzt5a", [w, w, l], &ends(false), "piezoModal", r#""modes": 4"#, 1.0));
        let axial = |r: &Value| -> f64 {
            // The first mode with axial participation (the rod's bending modes have none along z).
            r["modes"].as_array().unwrap().iter().find(|md| md["participation"][2].as_f64().unwrap().abs() > 1e-3).unwrap()["frequency"].as_f64().unwrap()
        };
        let f_open = axial(&r_open);
        let f_short = axial(&r_short);
        let expect_open = quarter(s33 * (1.0 - k33));
        assert!((f_open - expect_open).abs() < 0.02 * expect_open, "open-circuit {f_open} expected {expect_open}");
        // Shorted ends: the field is not zero along the rod (only its integral), so the frequency lies
        // between the constant-E and constant-D values, below the open one.
        let expect_e = quarter(s33);
        assert!(f_short < f_open && f_short > 0.98 * expect_e, "short-circuit {f_short} (constant E {expect_e}, open {f_open})");
    }

    /// A plate driven through its thickness: the admittance at low frequency is that of the free
    /// capacitance, and it peaks at a resonance below the anti-resonance.
    #[test]
    fn the_admittance_of_a_driven_disc_shows_resonance_and_antiresonance() {
        let (w, t) = (20.0, 1.0);
        let bcs = format!(r#"{{ "type": "voltage", "id": "top", "value": 1, "faces": [{}] }}, {{ "type": "voltage", "id": "bottom", "value": 0, "faces": [{}] }},
            {{ "type": "frictionless", "faces": [{}, {}, {}] }}"#,
            face([0.0, 0.0, t], [0.0, 0.0, 1.0], w * w), face([0.0, 0.0, 0.0], [0.0, 0.0, -1.0], w * w),
            face([0.0, 0.0, 0.0], [0.0, 0.0, -1.0], w * w), face([-w / 2.0, 0.0, t / 2.0], [-1.0, 0.0, 0.0], w * t), face([0.0, -w / 2.0, t / 2.0], [0.0, -1.0, 0.0], w * t));
        let r = run(&job("pzt5a", [w, w, t], &bcs, "piezoHarmonic", r#""fmin": 1000, "fmax": 150000, "points": 300, "modes": 8, "damping": 0.01"#, 1.0));
        let pz = &r["piezo"];
        let fr = pz["resonance"].as_f64().unwrap();
        let fa = pz["antiresonance"].as_f64().unwrap_or_else(|| panic!("no anti-resonance: resonance {fr}, modes {}", r["harmonic"]["naturalFrequencies"]));
        assert!(fa > fr, "anti-resonance {fa} above resonance {fr}");
        // At 1 kHz, |Y| = ω C (C the static capacitance of the plate with its sides held as here).
        let c = pz["capacitance"].as_f64().unwrap();
        let y0 = pz["admittance"][0].as_f64().unwrap();
        let om = 2.0 * std::f64::consts::PI * 1000.0;
        assert!((y0 - om * c).abs() < 0.03 * om * c, "low-frequency admittance {y0} against ωC {}", om * c);
        // The width-extension resonance of the square (half wavelength over the side, sides held normal
        // on two faces: a quarter wave over the side) lies in the sweep.
        assert!(fr > 20000.0 && fr < 120000.0, "resonance {fr}");
    }
}
