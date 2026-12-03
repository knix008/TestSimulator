//! Scalar field analyses on the tetrahedral mesh: steady and transient heat transfer (conduction,
//! convection, radiation, heat flux and generation), electrostatics (with the surrounding air),
//! DC current conduction with Joule heating, and acoustics (cavity modes and harmonic response).

use crate::fem;
use crate::geom::{self, V3};
use crate::model::{enabled, kind, num, Model};
use crate::out::Out;
use crate::slice;
use crate::sparse::{cocg, pcg, Csr, C64};
use crate::Ctx;
use serde_json::{json, Value};

pub const SIGMA_SB: f64 = 5.670_374_419e-8;
pub const EPS0: f64 = 8.854_187_8128e-12;
pub const KELVIN: f64 = 273.15;

/// A scalar system on the elements whose region `coef` accepts: (diffusion, capacity) per region.
pub struct Scalar {
    pub k: Csr,
    pub c: Csr,
    pub f: Vec<f64>,
    pub fixed: Vec<bool>,
    pub values: Vec<f64>,
    pub used: Vec<bool>,
    pub elems: Vec<usize>,
}

pub fn scalar_system(model: &Model, coef: &dyn Fn(u32) -> Option<(f64, f64)>, ctx: &mut Ctx) -> Result<Scalar, String> {
    let mesh = &model.mesh;
    let nn = mesh.nnodes();
    let elems: Vec<usize> = (0..mesh.nelems()).filter(|&e| coef(mesh.elem_region(e)).is_some()).collect();
    // Beams and shells conduct too.
    let member_elems = crate::members::scalar_elements(model, coef)?;
    if elems.is_empty() && member_elems.is_empty() { return Err("model.noElements".into()); }
    // Every node keeps its diagonal, so the held rows of unused nodes become the identity.
    let mut k = Csr::pattern(nn, 1, &mut elems.iter().map(|&e| mesh.element(e)).chain(member_elems.iter().map(|m| m.0.iter().map(|&n| n as u32).collect())).chain((0..nn as u32).map(|i| vec![i])));
    let mut c = k.same_pattern();
    let mut used = vec![false; nn];
    for (i, &e) in elems.iter().enumerate() {
        let (kc, cc) = coef(mesh.elem_region(e)).unwrap();
        let conn = mesh.element(e);
        let n = conn.len();
        let x: Vec<V3> = conn.iter().map(|&q| model.x[q as usize]).collect();
        let dofs: Vec<usize> = conn.iter().map(|&q| q as usize).collect();
        for &d in &dofs { used[d] = true; }
        let gk = fem::points(&x, fem::stiffness_degree(n))?;
        k.add_element(&dofs, &fem::scalar_stiffness(&gk, kc));
        if cc != 0.0 {
            let gm = fem::points(&x, fem::mass_degree(n))?;
            c.add_element(&dofs, &fem::scalar_mass(&gm, cc));
        }
        if i % 4000 == 0 { ctx.step(0.25 * i as f64 / elems.len() as f64, "progress.assemble")?; }
    }
    for (dofs, ke, ce) in &member_elems {
        for &d in dofs { used[d] = true; }
        k.add_element(dofs, ke);
        c.add_element(dofs, ce);
    }
    let mut fixed = vec![false; nn];
    for i in 0..nn { if !used[i] { fixed[i] = true; } }
    Ok(Scalar { k, c, f: vec![0.0; nn], fixed, values: vec![0.0; nn], used, elems })
}

/// Boundary triangles of faces with their node lists (3 or 6) and coordinates.
fn face_tris(model: &Model, faces: &[usize]) -> Vec<(Vec<usize>, Vec<V3>)> {
    let mesh = &model.mesh;
    let mut out = Vec::new();
    for &f in faces {
        // A hex mesh: its quad faces whole (bilinear), not as two triangles.
        if !mesh.tri_pair.is_empty() {
            for poly in mesh.face_polys(&mesh.faces[f].tris) {
                let nodes: Vec<usize> = poly.iter().map(|&q| q as usize).collect();
                let x = nodes.iter().map(|&q| model.x[q]).collect();
                out.push((nodes, x));
            }
            continue;
        }
        for &ti in &mesh.faces[f].tris {
            let t = mesh.tris[ti as usize];
            let mut nodes: Vec<usize> = t.iter().map(|&q| q as usize).collect();
            if mesh.order() == 2 { nodes.extend(mesh.tri_mid[ti as usize].iter().map(|&q| q as usize)); }
            let x = nodes.iter().map(|&q| model.x[q]).collect();
            out.push((nodes, x));
        }
    }
    out
}

/// Adds ∫ h N Nᵀ (matrix) and ∫ g N (vector) over faces.
pub(crate) fn robin(model: &Model, sys: &mut Scalar, faces: &[usize], h: f64, g: f64) {
    // Member faces: a beam's side (segments by length × width) and its end (a point with the face's area).
    let u = model.unit();
    for &f in faces {
        let face = &model.mesh.faces[f];
        let wd = if face.width > 0.0 { face.width * u } else { 1.0 };
        for l in &face.lines {
            let area = crate::geom::norm(crate::geom::sub(model.x[l[1] as usize], model.x[l[0] as usize])) * wd;
            let (a, b) = (l[0] as usize, l[1] as usize);
            sys.f[a] += g * area / 2.0;
            sys.f[b] += g * area / 2.0;
            if h != 0.0 { sys.k.add_element(&[a, b], &[h * area / 3.0, h * area / 6.0, h * area / 6.0, h * area / 3.0]); }
        }
        if !face.points.is_empty() {
            let area = face.area * u * u / face.points.len() as f64;
            for &p in &face.points { sys.f[p as usize] += g * area; if h != 0.0 { sys.k.add(p as usize, p as usize, h * area); } }
        }
    }
    for (nodes, x) in face_tris(model, faces) {
        let m = nodes.len();
        let mut ke = vec![0.0; m * m];
        for (w, nv) in fem::face_points(&x) {
            for a in 0..m {
                sys.f[nodes[a]] += w * g * nv[a];
                for b in 0..m { ke[a * m + b] += w * h * nv[a] * nv[b]; }
            }
        }
        if h != 0.0 { sys.k.add_element(&nodes, &ke); }
    }
}

pub(crate) fn add_flux(model: &Model, sys: &mut Scalar, faces: &[usize], q: f64) { robin(model, sys, faces, 0.0, q); }

pub(crate) fn fix_faces(model: &Model, sys: &mut Scalar, faces: &[usize], v: f64) {
    for n in model.mesh.face_nodes(faces) { sys.fixed[n as usize] = true; sys.values[n as usize] = v; }
}

fn fix_bodies(model: &Model, sys: &mut Scalar, bodies: &[u32], v: f64) {
    for &b in bodies { for n in model.mesh.region_nodes(b) { sys.fixed[n as usize] = true; sys.values[n as usize] = v; } }
}

/// ∫ s N over the elements of the given regions (volume source s, per m³).
fn volume_source(model: &Model, sys: &mut Scalar, regions: &[u32], s: &dyn Fn(usize) -> f64) -> Result<(), String> {
    // Beams and shells of these regions (the source taken uniform there).
    for &r in regions { for (n, share) in crate::members::region_volume_shares(model, r)?.1 { sys.f[n] += share * s(usize::MAX); sys.used[n] = true; } }
    for &e in &sys.elems.clone() {
        if !regions.contains(&model.mesh.elem_region(e)) { continue; }
        let conn = model.mesh.element(e);
        let n = conn.len();
        let x: Vec<V3> = conn.iter().map(|&q| model.x[q as usize]).collect();
        let val = s(e);
        for gp in fem::points(&x, fem::mass_degree(n))? {
            for (a, &q) in conn.iter().enumerate() { sys.f[q as usize] += gp.w * gp.n[a] * val; }
        }
    }
    Ok(())
}

fn region_volume(model: &Model, r: u32) -> f64 {
    (0..model.mesh.nelems()).filter(|&e| model.mesh.elem_region(e) == r).map(|e| {
        let x: Vec<V3> = model.mesh.corners(e).iter().map(|&q| model.x[q as usize]).collect();
        fem::points(&x, 2).map(|g| g.iter().map(|p| p.w).sum::<f64>()).unwrap_or(0.0)
    }).sum::<f64>() + crate::members::region_volume_shares(model, r).map(|v| v.0).unwrap_or(0.0)
}

fn solve_scalar(model: &Model, sys: &Scalar, extra: Option<(&Csr, f64)>, rhs: &[f64], ctx: &mut Ctx, f0: f64, f1: f64) -> Result<Vec<f64>, String> {
    let mut k = match extra { Some((c, a)) => sys.k.axpy(a, c), None => sys.k.clone() };
    let mut f = rhs.to_vec();
    if !sys.fixed.iter().zip(sys.used.iter()).any(|(f, u)| *f && *u) && extra.is_none() {
        // A floating field (no prescribed value anywhere): pin the level softly.
        let d = k.diag();
        let avg = d.iter().sum::<f64>() / d.len().max(1) as f64;
        for i in 0..k.n { if sys.used[i] { k.add(i, i, 1e-9 * avg); } }
    }
    k.constrain(&sys.fixed, &sys.values, &mut f);
    crate::sparse::solve_mesh(&k, &f, &model.x, 1, ctx, f0, f1)
}

/// Gradient of a nodal field, averaged at the nodes (over the accepted elements).
pub fn gradient(model: &Model, elems: &[usize], u: &[f64], scale: &dyn Fn(u32) -> f64) -> Result<Vec<V3>, String> {
    let mesh = &model.mesh;
    let nn = mesh.nnodes();
    let mut g = vec![[0.0; 3]; nn];
    let mut cnt = vec![0.0; nn];
    for &e in elems {
        let conn = mesh.element(e);
        let corners = fem::node_coords(conn.len());
        let x: Vec<V3> = conn.iter().map(|&q| model.x[q as usize]).collect();
        let s = scale(mesh.elem_region(e));
        for (a, l) in corners.iter().enumerate() {
            let gp = fem::point(&x, l, 1.0)?;
            let mut v = [0.0; 3];
            for (b, &q) in conn.iter().enumerate() { for k in 0..3 { v[k] += gp.dn[b][k] * u[q as usize]; } }
            let node = conn[a] as usize;
            for k in 0..3 { g[node][k] += s * v[k]; }
            cnt[node] += 1.0;
        }
    }
    for i in 0..nn { if cnt[i] > 0.0 { for k in 0..3 { g[i][k] /= cnt[i]; } } }
    Ok(g)
}

fn corner_f32(model: &Model, out: &mut Out, v: &[f64]) -> Value { out.f32s(&v[..model.mesh.ncorner]) }
fn vec_f32(model: &Model, out: &mut Out, v: &[V3]) -> Value { out.f32s(&v[..model.mesh.ncorner].iter().flat_map(|p| [p[0], p[1], p[2]]).collect::<Vec<_>>()) }
fn mag(v: &[V3]) -> Vec<f64> { v.iter().map(|p| geom::norm(*p)).collect() }

fn minmax(v: &[f64], used: &[bool]) -> (f64, f64) {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for (x, u) in v.iter().zip(used.iter()) { if *u { lo = lo.min(*x); hi = hi.max(*x); } }
    (lo, hi)
}

// ───────────────────────── heat transfer

fn thermal_system(model: &Model, ctx: &mut Ctx) -> Result<Scalar, String> {
    let mats = &model.mats;
    let nb = model.bodies.len() as u32;
    let mut sys = scalar_system(model, &|r| if r < nb { let m = &mats[r as usize]; Some((m.conductivity.max(1e-9), m.density * m.specific_heat)) } else { None }, ctx)?;
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        let faces = model.faces_of(bc);
        match kind(bc) {
            "temperature" => fix_faces(model, &mut sys, &faces, num(bc, "value", 22.0)),
            "convection" => { let h = num(bc, "h", 10.0); let ta = num(bc, "ambient", 22.0); robin(model, &mut sys, &faces, h, h * ta); }
            "heatFlux" => add_flux(model, &mut sys, &faces, num(bc, "value", 0.0)),
            "heatFlow" => { let a = model.faces_area(&faces); if a > 0.0 { add_flux(model, &mut sys, &faces, num(bc, "value", 0.0) / a); } }
            "heatGeneration" | "heatPower" => {
                let bodies = model.bodies_of(bc);
                for &b in &bodies {
                    let q = if kind(bc) == "heatPower" { num(bc, "value", 0.0) / region_volume(model, b).max(1e-300) } else { num(bc, "value", 0.0) };
                    volume_source(model, &mut sys, &[b], &|_| q)?;
                }
            }
            "bodyTemperature" => fix_bodies(model, &mut sys, &model.bodies_of(bc), num(bc, "value", 22.0)),
            _ => {}
        }
    }
    Ok(sys)
}

/// Radiation faces: (faces, emissivity, ambient °C).
fn radiation_faces(model: &Model) -> Vec<(Vec<usize>, f64, f64)> {
    model.job.bcs.iter().filter(|b| enabled(b) && kind(b) == "radiation").map(|b| (model.faces_of(b), num(b, "emissivity", 0.8), num(b, "ambient", 22.0))).collect()
}

/// Steady temperatures (°C), with extra volume heat `joule` (W/m³ per element) when coupled.
pub fn steady_temperature(model: &Model, joule: Option<&[f64]>, ctx: &mut Ctx) -> Result<(Vec<f64>, Scalar, usize), String> {
    let (t, sys, it, _) = steady_temperature_with(model, joule, ctx)?;
    Ok((t, sys, it))
}

/// Steady temperatures with the surface-to-surface radiation enclosure (when the model has one).
pub fn steady_temperature_with(model: &Model, joule: Option<&[f64]>, ctx: &mut Ctx) -> Result<(Vec<f64>, Scalar, usize, Option<crate::s2s::Enclosure>), String> {
    let mut sys = thermal_system(model, ctx)?;
    ctx.step(0.2, "progress.viewFactors")?;
    let enc = crate::s2s::enclosure(model)?;
    if let Some(q) = joule {
        let regions: Vec<u32> = (0..model.bodies.len() as u32).collect();
        volume_source(model, &mut sys, &regions, &|e| q[e])?;
    }
    let rad = radiation_faces(model);
    let nonlinear = !rad.is_empty() || enc.is_some();
    let mut t = solve_scalar(model, &sys, None, &sys.f.clone(), ctx, 0.3, if nonlinear { 0.5 } else { 0.85 })?;
    let mut iterations = 1;
    if nonlinear {
        // Picard on the linearised radiation: h_r = εσ(T² + T∞²)(T + T∞) in kelvin, per face (its mean
        // temperature); between surfaces, to each patch's equivalent surrounding temperature.
        for it in 0..60 {
            let mut s2 = Scalar { k: sys.k.clone(), c: sys.c.same_pattern(), f: sys.f.clone(), fixed: sys.fixed.clone(), values: sys.values.clone(), used: sys.used.clone(), elems: sys.elems.clone() };
            for (faces, eps, ta) in &rad {
                for &f in faces {
                    let nodes = model.mesh.face_nodes(&[f]);
                    let tm = nodes.iter().map(|&n| t[n as usize]).sum::<f64>() / nodes.len().max(1) as f64 + KELVIN;
                    let tak = ta + KELVIN;
                    let hr = eps * SIGMA_SB * (tm * tm + tak * tak) * (tm + tak);
                    robin(model, &mut s2, &[f], hr, hr * ta);
                }
            }
            if let Some(e) = &enc { e.apply(model, &mut s2, &t); }
            let t2 = solve_scalar(model, &s2, None, &s2.f.clone(), ctx, 0.5, 0.85)?;
            let change = t2.iter().zip(t.iter()).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
            t = t2;
            iterations = it + 2;
            if change < 1e-4 { break; }
        }
    }
    Ok((t, sys, iterations, enc))
}

fn heat_balance(model: &Model, t: &[f64]) -> Value { heat_balance_with(model, t, None) }

/// Heat leaving through each condition (W), surface-to-surface radiation included.
fn heat_balance_with(model: &Model, t: &[f64], enc: Option<&crate::s2s::Enclosure>) -> Value {
    let mut list = Vec::new();
    if let Some(e) = enc {
        let (q, _, _) = e.balance(model, t);
        for (id, qv) in e.bcs.iter().zip(q) { list.push(json!({ "id": id, "type": "surfaceRadiation", "heatOut": qv })); }
    }
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        let faces = model.faces_of(bc);
        let q = match kind(bc) {
            "convection" => {
                let (h, ta) = (num(bc, "h", 10.0), num(bc, "ambient", 22.0));
                face_tris(model, &faces).iter().map(|(nodes, x)| fem::face_points(x).iter().map(|(w, nv)| { let tt: f64 = nodes.iter().zip(nv.iter()).map(|(&n, &v)| v * t[n]).sum(); w * h * (tt - ta) }).sum::<f64>()).sum::<f64>()
            }
            "radiation" => {
                let (e, ta) = (num(bc, "emissivity", 0.8), num(bc, "ambient", 22.0) + KELVIN);
                face_tris(model, &faces).iter().map(|(nodes, x)| fem::face_points(x).iter().map(|(w, nv)| { let tt: f64 = nodes.iter().zip(nv.iter()).map(|(&n, &v)| v * t[n]).sum::<f64>() + KELVIN; w * e * SIGMA_SB * (tt.powi(4) - ta.powi(4)) }).sum::<f64>()).sum::<f64>()
            }
            _ => continue,
        };
        list.push(json!({ "id": bc.get("id").cloned().unwrap_or(Value::Null), "type": kind(bc), "heatOut": q }));
    }
    Value::Array(list)
}

pub fn put_thermal(model: &Model, out: &mut Out, t: &[f64], sys: &Scalar) -> Result<Value, String> {
    let mats = &model.mats;
    let nb = model.bodies.len() as u32;
    let g = gradient(model, &sys.elems, t, &|r| if r < nb { -mats[r as usize].conductivity } else { 0.0 })?;
    let (tmin, tmax) = minmax(t, &sys.used);
    let flux_mag = mag(&g);
    let tf = corner_f32(model, out, t);
    let fv = vec_f32(model, out, &g);
    let fm = corner_f32(model, out, &flux_mag);
    let qmax = flux_mag.iter().cloned().fold(0.0, f64::max);
    Ok(json!({ "fields": { "temperature": tf, "fluxVector": fv, "flux": fm }, "min": { "temperature": tmin }, "max": { "temperature": tmax, "flux": qmax } }))
}

/// The temperature field alone (for coupled results: thermal stress shows it beside the stresses).
pub fn put_thermal_only(model: &Model, out: &mut Out, t: &[f64]) -> Result<Value, String> {
    let all: Vec<bool> = (0..t.len()).map(|i| i < model.mesh.nnodes()).collect();
    let (lo, hi) = minmax(t, &all);
    let tf = corner_f32(model, out, t);
    Ok(json!({ "fields": { "temperature": tf }, "min": { "temperature": lo }, "max": { "temperature": hi } }))
}

pub fn run_thermal(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<Vec<f64>, String> {
    let (t, sys, it, enc) = steady_temperature_with(model, None, ctx)?;
    let res = put_thermal(model, out, &t, &sys)?;
    out.set("result", res);
    out.set("heatBalance", heat_balance_with(model, &t, enc.as_ref()));
    if let Some(e) = &enc { out.set("radiation", e.summary(model, &t)); }
    out.set("iterations", json!(it));
    Ok(t)
}

/// Latent heat of the phase-changing elements: their integration points (with ρL, the solidus and the
/// liquidus). The latent heat enters each time step as an extra capacity at the points,
/// ρL (f(T^k) − f(T^n)) / (T^k − T^n), so the element sees the same distribution as its heat capacity and
/// the step's equation holds the latent heat exactly once the iterations agree.
pub struct Latent {
    elems: Vec<(Vec<usize>, Vec<fem::Gp>, f64, f64, f64, f64)>,
    /// Each node's (solidus, liquidus) of the first phase-changing material around it.
    range: Vec<Option<(f64, f64)>>,
}

impl Latent {
    pub fn new(model: &Model, elems: &[usize]) -> Result<Option<Latent>, String> {
        let mesh = &model.mesh;
        if !model.mats.iter().any(|m| m.latent_heat > 0.0) { return Ok(None); }
        let mut list = Vec::new();
        let mut range = vec![None; mesh.nnodes()];
        for &e in elems {
            let r = mesh.elem_region(e) as usize;
            let Some(m) = model.mats.get(r) else { continue };
            if !(m.latent_heat > 0.0) { continue; }
            let (ts, tl) = (m.solidus.min(m.liquidus), m.solidus.max(m.liquidus));
            let conn: Vec<usize> = mesh.element(e).iter().map(|&q| q as usize).collect();
            let x: Vec<V3> = conn.iter().map(|&q| model.x[q]).collect();
            let gps = fem::points(&x, fem::mass_degree(conn.len()))?;
            for &q in &conn { if range[q].is_none() { range[q] = Some((ts, tl)); } }
            list.push((conn, gps, m.density * m.latent_heat, m.density, ts, tl));
        }
        if list.is_empty() { return Ok(None); }
        Ok(Some(Latent { elems: list, range }))
    }

    /// The liquid fraction of a material between its solidus and liquidus.
    pub fn fraction(t: f64, ts: f64, tl: f64) -> f64 {
        if tl > ts { ((t - ts) / (tl - ts)).clamp(0.0, 1.0) } else if t > ts { 1.0 } else if t < ts { 0.0 } else { 0.5 }
    }

    /// Each node's liquid fraction (NaN where nothing changes phase).
    pub fn nodal(&self, t: &[f64]) -> Vec<f64> {
        self.range.iter().enumerate().map(|(i, r)| match r { Some((ts, tl)) => Self::fraction(t[i], *ts, *tl), None => f64::NAN }).collect()
    }

    /// The molten share of all phase-changing material, by mass.
    pub fn total(&self, t: &[f64]) -> f64 {
        let (mut a, mut b) = (0.0, 0.0);
        for (conn, gps, _, rho, ts, tl) in &self.elems {
            for gp in gps {
                let tg: f64 = conn.iter().zip(gp.n.iter()).map(|(&q, &nv)| nv * t[q]).sum();
                a += gp.w * rho * Self::fraction(tg, *ts, *tl);
                b += gp.w * rho;
            }
        }
        if b > 0.0 { a / b } else { 0.0 }
    }

    /// Adds the latent capacity for the iterate tk from tn over dt: K += C_L/dt, f += C_L/dt · tn.
    fn add(&self, k: &mut Csr, f: &mut [f64], tk: &[f64], tn: &[f64], dt: f64) {
        for (conn, gps, rl, _, ts, tl) in &self.elems {
            let n = conn.len();
            let mut ke = vec![0.0; n * n];
            let mut any = false;
            for gp in gps {
                let a: f64 = conn.iter().zip(gp.n.iter()).map(|(&q, &nv)| nv * tk[q]).sum();
                let b: f64 = conn.iter().zip(gp.n.iter()).map(|(&q, &nv)| nv * tn[q]).sum();
                let s = if (a - b).abs() > 1e-9 { (Self::fraction(a, *ts, *tl) - Self::fraction(b, *ts, *tl)) / (a - b) }
                    else if tl > ts && a > *ts && a < *tl { 1.0 / (tl - ts) } else { 0.0 };
                if s == 0.0 { continue; }
                any = true;
                let c = gp.w * rl * s / dt;
                for i in 0..n { for j in 0..n { ke[i * n + j] += c * gp.n[i] * gp.n[j]; } }
            }
            if !any { continue; }
            k.add_element(conn, &ke);
            for i in 0..n { f[conn[i]] += (0..n).map(|j| ke[i * n + j] * tn[conn[j]]).sum::<f64>(); }
        }
    }
}

pub fn run_thermal_transient(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let t_end = model.setting_f("endTime", 60.0).max(1e-9);
    let steps = model.setting_u("steps", 60).clamp(1, 5000);
    let dt = t_end / steps as f64;
    let t0 = model.setting_f("initialTemperature", 22.0);
    let sys = thermal_system(model, ctx)?;
    let rad = radiation_faces(model);
    ctx.step(0.2, "progress.viewFactors")?;
    let enc = crate::s2s::enclosure(model)?;
    let latent = Latent::new(model, &sys.elems)?;
    let nn = model.mesh.nnodes();
    let mut t: Vec<f64> = (0..nn).map(|i| if sys.fixed[i] && sys.used[i] { sys.values[i] } else { t0 }).collect();
    // (C/dt + K) T⁺ = C/dt T + F (backward Euler); radiation lagged one step.
    let mut a = sys.k.axpy(1.0 / dt, &sys.c);
    let mut dummy = vec![0.0; nn];
    let zero = vec![0.0; nn];
    let mut a_for_pre = a.clone();
    a_for_pre.constrain(&sys.fixed, &zero, &mut dummy);
    let pre = crate::sparse::precond(&a_for_pre, &model.x, 1);
    let probes = model.probe_nodes(|| {
        let mut best = 0;
        let mut far = -1.0;
        for i in 0..model.mesh.ncorner { if sys.used[i] && !sys.fixed[i] { let d = sys.f[i].abs(); if d > far { far = d; best = i; } } }
        best
    });
    let probe = probes[0];
    let mut phist: Vec<Vec<f64>> = probes.iter().map(|&pn| vec![t[pn]]).collect();
    let frames_wanted = model.setting_u("frames", 30).clamp(2, 120);
    let every = (steps / frames_wanted).max(1);
    let mut times = vec![0.0];
    let mut hist = vec![t[probe]];
    let mut tmax_hist = vec![minmax(&t, &sys.used).1];
    let mut liquid_hist = vec![latent.as_ref().map(|l| l.total(&t)).unwrap_or(0.0)];
    let mut frames = Vec::new();
    let mut latent_iterations = 0usize;
    for s in 1..=steps {
        let mut rhs = sys.c.mul(&t);
        for i in 0..nn { rhs[i] = rhs[i] / dt + sys.f[i]; }
        let mut s2 = Scalar { k: Csr { n: 0, rowptr: vec![0], col: vec![], val: vec![] }, c: Csr { n: 0, rowptr: vec![0], col: vec![], val: vec![] }, f: rhs, fixed: sys.fixed.clone(), values: sys.values.clone(), used: sys.used.clone(), elems: vec![] };
        let mut mat = a.clone();
        if !rad.is_empty() || enc.is_some() {
            std::mem::swap(&mut s2.k, &mut mat);
            if let Some(e) = &enc { e.apply(model, &mut s2, &t); }
            for (faces, eps, ta) in &rad {
                for &f in faces {
                    let nodes = model.mesh.face_nodes(&[f]);
                    let tm = nodes.iter().map(|&n| t[n as usize]).sum::<f64>() / nodes.len().max(1) as f64 + KELVIN;
                    let tak = ta + KELVIN;
                    let hr = eps * SIGMA_SB * (tm * tm + tak * tak) * (tm + tak);
                    robin(model, &mut s2, &[f], hr, hr * ta);
                }
            }
            std::mem::swap(&mut s2.k, &mut mat);
        }
        let tn = match &latent {
            None => {
                let mut f = s2.f.clone();
                mat.constrain(&sys.fixed, &sys.values, &mut f);
                let mut tn = t.clone();
                let info = pcg(&mat, &f, &mut tn, pre.as_ref(), 1e-9, 20000, None)?;
                if !info.converged { return Err("solver.noConvergence".into()); }
                tn
            }
            Some(lat) => {
                // Phase change: the latent heat as a secant capacity at each node, iterated until the new
                // temperatures stop moving (relaxed when they swing).
                let mut tk = t.clone();
                // A step that starts just below a kink of the liquid fraction can make the iterates swing
                // across it: each node's correction is relaxed, halved whenever it changes direction.
                let mut omega = vec![1.0f64; nn];
                let mut prev = vec![0.0f64; nn];
                let mut done = false;
                for _ in 0..500 {
                    let mut m2 = mat.clone();
                    let mut f = s2.f.clone();
                    lat.add(&mut m2, &mut f, &tk, &t, dt);
                    m2.constrain(&sys.fixed, &sys.values, &mut f);
                    let mut tnew = tk.clone();
                    let info = pcg(&m2, &f, &mut tnew, pre.as_ref(), 1e-11, 20000, None)?;
                    if !info.converged { return Err("solver.noConvergence".into()); }
                    let mut change = 0.0f64;
                    for i in 0..nn {
                        let d = tnew[i] - tk[i];
                        if d * prev[i] < 0.0 { omega[i] = (omega[i] * 0.5).max(1.0 / 256.0); } else if d * prev[i] > 0.0 { omega[i] = (omega[i] * 1.5).min(1.0); }
                        prev[i] = d;
                        change = change.max(d.abs());
                        tk[i] += omega[i] * d;
                    }
                    latent_iterations += 1;
                    if change < 1e-6 * (1.0 + tk.iter().fold(0.0f64, |m, v| m.max(v.abs()))) { done = true; break; }
                }
                if !done { return Err("thermal.phaseChange".into()); }
                tk
            }
        };
        t = tn;
        times.push(s as f64 * dt);
        hist.push(t[probe]);
        for (pi, &pn) in probes.iter().enumerate() { phist[pi].push(t[pn]); }
        tmax_hist.push(minmax(&t, &sys.used).1);
        if let Some(l) = &latent { liquid_hist.push(l.total(&t)); }
        if s % every == 0 || s == steps {
            let v = corner_f32(model, out, &t);
            match &latent {
                Some(l) => { let lq = corner_f32(model, out, &l.nodal(&t)); frames.push(json!({ "time": s as f64 * dt, "temperature": v, "liquid": lq })); }
                None => frames.push(json!({ "time": s as f64 * dt, "temperature": v })),
            }
        }
        if s % 3 == 0 { ctx.step(0.3 + 0.6 * s as f64 / steps as f64, "progress.transient")?; }
    }
    a = sys.k.clone();
    let _ = a;
    let mut res = put_thermal(model, out, &t, &sys)?;
    if let Some(l) = &latent {
        let lq = corner_f32(model, out, &l.nodal(&t));
        res["fields"]["liquidFraction"] = lq;
        res["max"]["liquidFraction"] = json!(l.total(&t));
        out.set("phaseChange", json!({ "liquid": liquid_hist, "iterations": latent_iterations, "final": l.total(&t) }));
    }
    out.set("result", res);
    out.set("transient", json!({ "times": times, "probe": probe, "probePoint": model.mesh.nodes[probe], "history": hist, "maxHistory": tmax_hist, "frames": frames,
        "probes": probes.iter().zip(phist.iter()).map(|(&pn, h)| json!({ "node": pn, "point": model.mesh.nodes[pn], "history": h })).collect::<Vec<_>>() }));
    out.set("heatBalance", heat_balance_with(model, &t, enc.as_ref()));
    if let Some(e) = &enc { out.set("radiation", e.summary(model, &t)); }
    Ok(())
}

// ───────────────────────── electrostatics

pub fn run_electrostatic(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let mats = &model.mats;
    let nb = model.bodies.len() as u32;
    let eps_air = model.setting_f("airPermittivity", 1.0);
    let coef = |r: u32| -> Option<(f64, f64)> { Some((EPS0 * if r < nb { mats[r as usize].permittivity.max(1.0) } else { eps_air }, 0.0)) };
    let mut sys = scalar_system(model, &coef, ctx)?;
    let mut levels: Vec<(f64, Value)> = Vec::new();
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        match kind(bc) {
            "voltage" => {
                let v = num(bc, "value", 0.0);
                let faces = model.faces_of(bc);
                fix_faces(model, &mut sys, &faces, v);
                fix_bodies(model, &mut sys, &model.bodies_of(bc), v);
                levels.push((v, bc.get("id").cloned().unwrap_or(Value::Null)));
            }
            "charge" => {
                let rho = num(bc, "value", 0.0);
                volume_source(model, &mut sys, &model.bodies_of(bc), &|_| rho)?;
            }
            "surfaceCharge" => add_flux(model, &mut sys, &model.faces_of(bc), num(bc, "value", 0.0)),
            _ => {}
        }
    }
    let v = solve_scalar(model, &sys, None, &sys.f.clone(), ctx, 0.3, 0.85)?;
    let e = gradient(model, &sys.elems, &v, &|_| -1.0)?;
    // Energy ½ ∫ ε |E|² by elements (gradient at their centres).
    let mut energy = 0.0;
    for &el in &sys.elems {
        let conn = model.mesh.element(el);
        let x: Vec<V3> = conn.iter().map(|&q| model.x[q as usize]).collect();
        let eps = coef(model.mesh.elem_region(el)).unwrap().0;
        for gp in fem::points(&x, fem::stiffness_degree(conn.len()))? {
            let mut g = [0.0; 3];
            for (b, &q) in conn.iter().enumerate() { for k in 0..3 { g[k] += gp.dn[b][k] * v[q as usize]; } }
            energy += 0.5 * eps * geom::dot(g, g) * gp.w;
        }
    }
    let dv = if levels.len() >= 2 { levels.iter().map(|l| l.0).fold(f64::NEG_INFINITY, f64::max) - levels.iter().map(|l| l.0).fold(f64::INFINITY, f64::min) } else { levels.first().map(|l| l.0.abs()).unwrap_or(0.0) };
    let capacitance = if dv > 0.0 { 2.0 * energy / (dv * dv) } else { 0.0 };
    let em = mag(&e);
    let all = vec![true; v.len()];
    let (vmin, vmax) = minmax(&v, &all);
    let vf = corner_f32(model, out, &v);
    let ef = corner_f32(model, out, &em);
    let ev = vec_f32(model, out, &e);
    let slices = slice::mid_slices(model, out, &[("potential", &v), ("field", &em)]);
    out.set("result", json!({ "fields": { "potential": vf, "field": ef, "fieldVector": ev }, "min": { "potential": vmin }, "max": { "potential": vmax, "field": em.iter().cloned().fold(0.0, f64::max) } }));
    out.set("electric", json!({ "energy": energy, "capacitance": capacitance, "voltageSpan": dv, "slices": slices }));
    Ok(())
}

// ───────────────────────── DC conduction (+ Joule heating)

pub fn run_conduction(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let mats = &model.mats;
    let nb = model.bodies.len() as u32;
    let sigma = |r: u32| -> Option<(f64, f64)> { if r < nb { let rho = mats[r as usize].resistivity; if rho > 0.0 && rho < 1e6 { Some((1.0 / rho, 0.0)) } else { None } } else { None } };
    let mut sys = ctx.sub(0.0, 0.4, |c| scalar_system(model, &sigma, c))?;
    let mut voltage_faces: Vec<(Vec<usize>, f64, Value)> = Vec::new();
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        let faces = model.faces_of(bc);
        match kind(bc) {
            "voltage" => { let v = num(bc, "value", 0.0); fix_faces(model, &mut sys, &faces, v); voltage_faces.push((faces, v, bc.get("id").cloned().unwrap_or(Value::Null))); }
            "current" => { let a = model.faces_area(&faces); if a > 0.0 { add_flux(model, &mut sys, &faces, num(bc, "value", 0.0) / a); } }
            _ => {}
        }
    }
    let v = ctx.sub(0.0, 0.4, |c| solve_scalar(model, &sys, None, &sys.f.clone(), c, 0.3, 0.9))?;
    let j = gradient(model, &sys.elems, &v, &|r| -sigma(r).map(|s| s.0).unwrap_or(0.0))?;
    // Joule heat per element (W/m³) at its centre, and the total power.
    let mut joule = vec![0.0; model.mesh.nelems()];
    let mut power = 0.0;
    for &el in &sys.elems {
        let conn = model.mesh.element(el);
        let x: Vec<V3> = conn.iter().map(|&q| model.x[q as usize]).collect();
        let s = sigma(model.mesh.elem_region(el)).unwrap().0;
        let mut q = 0.0;
        let mut vol = 0.0;
        for gp in fem::points(&x, fem::stiffness_degree(conn.len()))? {
            let mut g = [0.0; 3];
            for (b, &n) in conn.iter().enumerate() { for k in 0..3 { g[k] += gp.dn[b][k] * v[n as usize]; } }
            q += s * geom::dot(g, g) * gp.w;
            vol += gp.w;
        }
        joule[el] = q / vol.max(1e-300);
        power += q;
    }
    // Current through each voltage face: the reaction of the conduction matrix.
    let kv = sys.k.mul(&v);
    let currents: Vec<Value> = voltage_faces.iter().map(|(faces, volt, id)| {
        let i: f64 = model.mesh.face_nodes(faces).iter().map(|&n| kv[n as usize] - sys.f[n as usize]).sum();
        json!({ "id": id, "voltage": volt, "current": i })
    }).collect();
    let current = currents.iter().filter_map(|c| c["current"].as_f64()).filter(|c| *c > 0.0).sum::<f64>();
    let span = if voltage_faces.len() >= 2 { voltage_faces.iter().map(|f| f.1).fold(f64::NEG_INFINITY, f64::max) - voltage_faces.iter().map(|f| f.1).fold(f64::INFINITY, f64::min) } else { 0.0 };
    let resistance = if current > 0.0 { span / current } else { 0.0 };
    let jm = mag(&j);
    // Joule heat at the nodes (average of the elements around).
    let mut qn = vec![0.0; model.mesh.nnodes()];
    let mut cnt = vec![0.0; model.mesh.nnodes()];
    for &el in &sys.elems { for &n in &model.mesh.corners(el) { qn[n as usize] += joule[el]; cnt[n as usize] += 1.0; } }
    for i in 0..qn.len() { if cnt[i] > 0.0 { qn[i] /= cnt[i]; } }
    let (vmin, vmax) = minmax(&v, &sys.used);
    let vf = corner_f32(model, out, &v);
    let jf = corner_f32(model, out, &jm);
    let jv = vec_f32(model, out, &j);
    let qf = corner_f32(model, out, &qn);
    let mut result = json!({ "fields": { "potential": vf, "currentDensity": jf, "currentVector": jv, "joule": qf }, "min": { "potential": vmin }, "max": { "potential": vmax, "currentDensity": jm.iter().cloned().fold(0.0, f64::max) } });
    if model.setting_b("coupleThermal", false) {
        let (t, tsys, _) = ctx.sub(0.4, 0.95, |c| steady_temperature(model, Some(&joule), c))?;
        let th = put_thermal(model, out, &t, &tsys)?;
        for (k, val) in th["fields"].as_object().unwrap() { result["fields"][k] = val.clone(); }
        result["max"]["temperature"] = th["max"]["temperature"].clone();
        result["min"]["temperature"] = th["min"]["temperature"].clone();
        out.set("heatBalance", heat_balance(model, &t));
    }
    out.set("result", result);
    out.set("electric", json!({ "power": power, "current": current, "resistance": resistance, "terminals": currents }));
    Ok(())
}

// ───────────────────────── acoustics

fn acoustic_system(model: &Model, ctx: &mut Ctx) -> Result<(Scalar, Vec<u32>), String> {
    let mats = &model.mats;
    let nb = model.bodies.len() as u32;
    // The acoustic domain: bodies whose material has a sound speed (air, water…), or all bodies.
    let mut regions: Vec<u32> = (0..nb).filter(|&r| mats[r as usize].sound_speed > 0.0).collect();
    if regions.is_empty() { regions = (0..nb).collect(); }
    let regs = regions.clone();
    let coef = move |r: u32| -> Option<(f64, f64)> {
        if !regs.contains(&r) { return None; }
        let m = &mats[r as usize];
        let rho = if m.density > 0.0 { m.density } else { 1.225 };
        let c = if m.sound_speed > 0.0 { m.sound_speed } else { 343.0 };
        Some((1.0 / rho, 1.0 / (rho * c * c)))
    };
    let sys = scalar_system(model, &coef, ctx)?;
    Ok((sys, regions))
}

pub fn run_acoustic_modal(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let nev = model.setting_u("modes", 8).clamp(1, 40);
    let (mut sys, _) = acoustic_system(model, ctx)?;
    for bc in &model.job.bcs { if enabled(bc) && kind(bc) == "pressure" { let f = model.faces_of(bc); fix_faces(model, &mut sys, &f, 0.0); } }
    let n = sys.k.n;
    let mut k = sys.k.clone();
    let mut m = sys.c.clone();
    let mut dummy = vec![0.0; n];
    let zero = vec![0.0; n];
    k.constrain(&sys.fixed, &zero, &mut dummy);
    m.zero_fixed(&sys.fixed, 0.0);
    let dk: f64 = k.diag().iter().sum();
    let dm: f64 = m.diag().iter().sum();
    let sigma = 1e-6 * dk / dm.max(1e-300);
    let ks = k.axpy(sigma, &m);
    let pre = crate::sparse::precond(&ks, &model.x, 1);
    let mask: Vec<bool> = sys.fixed.iter().map(|f| !f).collect();
    let a = |x: &[f64], y: &mut [f64]| ks.matvec(x, y);
    let b = |x: &[f64], y: &mut [f64]| m.matvec(x, y);
    let t = |x: &[f64], y: &mut [f64]| pre.apply(x, y);
    let e = crate::eigen::lobpcg(&a, &b, &t, n, nev, &mask, 1e-6, 600, ctx, 0.3, 0.9)?;
    let mut list = Vec::new();
    for (i, (l, phi)) in e.values.iter().zip(e.vectors.iter()).enumerate() {
        let w2 = (l - sigma).max(0.0);
        let mx = phi.iter().map(|v| v.abs()).fold(0.0, f64::max).max(1e-300);
        let shape: Vec<f64> = phi.iter().map(|v| v / mx).collect();
        let field = corner_f32(model, out, &shape);
        list.push(json!({ "mode": i + 1, "frequency": w2.sqrt() / (2.0 * std::f64::consts::PI), "field": field }));
    }
    out.set("modes", Value::Array(list));
    Ok(())
}

pub fn run_acoustic_harmonic(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let f0 = model.setting_f("fmin", 20.0).max(1.0);
    let f1 = model.setting_f("fmax", 1000.0).max(f0 + 1.0);
    let npts = model.setting_u("points", 60).clamp(2, 400);
    let loss = model.setting_f("damping", 0.01);
    let (mut sys, _) = acoustic_system(model, ctx)?;
    let n = sys.k.n;
    // Absorbing faces: ∫ (1/Z) N Nᵀ (Z = ρc, or given); velocity sources: ∫ v N.
    let mut damp = Scalar { k: sys.k.same_pattern(), c: sys.c.same_pattern(), f: vec![0.0; n], fixed: sys.fixed.clone(), values: vec![0.0; n], used: sys.used.clone(), elems: vec![] };
    let mut vel = Scalar { k: sys.k.same_pattern(), c: sys.c.same_pattern(), f: vec![0.0; n], fixed: sys.fixed.clone(), values: vec![0.0; n], used: sys.used.clone(), elems: vec![] };
    let mut pressure_fixed: Vec<(Vec<usize>, f64)> = Vec::new();
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        let faces = model.faces_of(bc);
        match kind(bc) {
            "absorbing" | "radiation" => { let z = num(bc, "impedance", 1.225 * 343.0); robin(model, &mut damp, &faces, 1.0 / z, 0.0); }
            "velocity" => add_flux(model, &mut vel, &faces, num(bc, "value", 1e-3)),
            "pressure" => pressure_fixed.push((faces, num(bc, "value", 0.0))),
            _ => {}
        }
    }
    for (faces, v) in &pressure_fixed { fix_faces(model, &mut sys, faces, *v); }
    let probes = model.probe_nodes(|| (0..model.mesh.ncorner).find(|&i| sys.used[i] && !sys.fixed[i]).unwrap_or(0));
    let probe = probes[0];
    let mut pspl: Vec<Vec<f64>> = probes.iter().map(|_| Vec::new()).collect();
    let mut freqs = Vec::new();
    let mut spl = Vec::new();
    let mut best = (f64::NEG_INFINITY, f0);
    let fsel_given = model.job.settings.get("frequency").and_then(|v| v.as_f64());
    let mut keep: Option<Vec<C64>> = None;
    let solve_at = |f: f64| -> Result<Vec<C64>, String> {
        let w = 2.0 * std::f64::consts::PI * f;
        // (K − ω²(1 − iη)M + iωC) p = iω F_v  (η: a small loss factor)
        let mut ar = sys.k.axpy(-w * w, &sys.c);
        let mut ai = sys.c.scaled(w * w * loss).axpy(w, &damp.k);
        let mut b: Vec<C64> = (0..n).map(|i| C64::new(0.0, w * vel.f[i])).collect();
        // Prescribed pressures: rows become identity.
        for i in 0..n {
            for k in ar.rowptr[i]..ar.rowptr[i + 1] {
                let j = ar.col[k] as usize;
                if sys.fixed[i] { ar.val[k] = if i == j { 1.0 } else { 0.0 }; ai.val[k] = 0.0; }
                else if sys.fixed[j] { b[i] = b[i] - C64::new(ar.val[k], ai.val[k]) * C64::new(sys.values[j], 0.0); ar.val[k] = 0.0; ai.val[k] = 0.0; }
            }
            if sys.fixed[i] { b[i] = C64::new(sys.values[i], 0.0); }
        }
        let (p, ok) = cocg(&ar, &ai, &b, 1e-8, 20000);
        if !ok { return Err("solver.noConvergence".into()); }
        Ok(p)
    };
    let db = |p: C64| 20.0 * ((p.abs() / std::f64::consts::SQRT_2).max(1e-12) / 2e-5).log10();
    for s in 0..npts {
        let f = if npts > 1 { f0 * (f1 / f0).powf(s as f64 / (npts - 1) as f64) } else { f0 };
        let p = solve_at(f)?;
        let level = db(p[probe]);
        if level > best.0 { best = (level, f); }
        freqs.push(f);
        spl.push(level);
        for (pi, &pn) in probes.iter().enumerate() { pspl[pi].push(db(p[pn])); }
        ctx.step(0.3 + 0.6 * (s + 1) as f64 / npts as f64, "progress.harmonic")?;
        if fsel_given.is_none() { keep = None; }
    }
    let fsel = fsel_given.unwrap_or(best.1);
    let p = match keep { Some(p) => p, None => solve_at(fsel)? };
    let amp: Vec<f64> = p.iter().map(|v| v.abs()).collect();
    let lvl: Vec<f64> = p.iter().map(|v| db(*v)).collect();
    let re: Vec<f64> = p.iter().map(|v| v.re).collect();
    let af = corner_f32(model, out, &amp);
    let lf = corner_f32(model, out, &lvl);
    let rf = corner_f32(model, out, &re);
    out.set("result", json!({ "fields": { "pressure": af, "spl": lf, "pressureRe": rf }, "max": { "pressure": amp.iter().cloned().fold(0.0, f64::max), "spl": lvl.iter().cloned().fold(f64::NEG_INFINITY, f64::max) } }));
    out.set("harmonic", json!({ "frequencies": freqs, "spl": spl, "probe": probe, "probePoint": model.mesh.nodes[probe], "frequency": fsel,
        "probes": probes.iter().zip(pspl.iter()).map(|(&pn, h)| json!({ "node": pn, "point": model.mesh.nodes[pn], "spl": h })).collect::<Vec<_>>() }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::out::decode;
    use crate::run_job_json;

    fn bar(analysis: &str, material: &str, bcs: &str, settings: &str) -> serde_json::Value {
        let job = format!(r#"{{ "analysis": "{analysis}", "unit": 0.001,
          "bodies": [{{ "id": "b1", "material": "{material}", "shape": {{ "type": "box", "size": [100, 20, 20], "placement": {{ "position": [50, 0, 0] }} }} }}],
          "mesh": {{ "size": 5, "order": 2 }}, "bcs": [{bcs}], "settings": {{ {settings} }} }}"#);
        let bytes = run_job_json(&job, &mut |_, _| true).unwrap();
        decode(&bytes).unwrap().0
    }
    const LEFT: &str = r#"{ "body": "b1", "c": [0, 0, 0], "n": [-1, 0, 0], "a": 400 }"#;
    const RIGHT: &str = r#"{ "body": "b1", "c": [100, 0, 0], "n": [1, 0, 0], "a": 400 }"#;

    #[test]
    fn conduction_through_a_bar() {
        // 100 W through k = 60.5 W/mK, A = 4e-4 m², L = 0.1 m: ΔT = Q L / (k A).
        let bcs = format!(r#"{{ "type": "temperature", "value": 20, "faces": [{LEFT}] }}, {{ "type": "heatFlow", "value": 100, "faces": [{RIGHT}] }}"#);
        let v = bar("thermal", "steel", &bcs, "");
        let tmax = v["result"]["max"]["temperature"].as_f64().unwrap();
        let exact = 20.0 + 100.0 * 0.1 / (60.5 * 4e-4);
        assert!((tmax - exact).abs() / (exact - 20.0) < 0.01, "{tmax} vs {exact}");
    }

    #[test]
    fn resistance_of_a_copper_bar() {
        let bcs = format!(r#"{{ "type": "voltage", "value": 0, "faces": [{LEFT}] }}, {{ "type": "voltage", "value": 0.01, "faces": [{RIGHT}] }}"#);
        let v = bar("conduction", "copper", &bcs, "");
        let r = v["electric"]["resistance"].as_f64().unwrap();
        let exact = 1.72e-8 * 0.1 / 4e-4;
        assert!((r - exact).abs() / exact < 0.01, "{r} vs {exact}");
    }

    #[test]
    fn closed_tube_acoustic_modes() {
        // Rigid walls: f = n c / 2L → 1715 Hz for L = 0.1 m in air (after the constant mode).
        let v = bar("acousticModal", "air", "", r#""modes": 3"#);
        let f1 = v["modes"][1]["frequency"].as_f64().unwrap();
        assert!((f1 - 1715.0).abs() / 1715.0 < 0.01, "{f1}");
    }
    /// An insulated paraffin cube heated uniformly (no gradients): it warms to the solidus, melts while
    /// the heat goes into the latent heat, then warms again — the times follow the energy balance.
    #[test]
    fn a_heated_block_melts_on_the_energy_balance() {
        let power = 10.0;
        let job = format!(r#"{{ "analysis": "thermalTransient", "unit": 0.001,
          "bodies": [{{ "id": "b1", "material": "paraffin", "shape": {{ "type": "box", "size": [20, 20, 20], "placement": {{ "position": [0, 0, 10] }} }} }}],
          "mesh": {{ "size": 5, "order": 2 }}, "bcs": [{{ "type": "heatPower", "value": {power}, "bodies": ["b1"] }}],
          "settings": {{ "endTime": 300, "steps": 300, "initialTemperature": 20 }} }}"#);
        let v = decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0;
        let m = crate::materials::library("paraffin").unwrap();
        let mass = m.density * 8e-6;
        let c = mass * m.specific_heat;
        let t_start = c * (m.solidus - 20.0) / power;
        let t_end = (c * (m.liquidus - 20.0) + mass * m.latent_heat) / power;
        let times: Vec<f64> = v["transient"]["times"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let liquid: Vec<f64> = v["phaseChange"]["liquid"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let first = times[liquid.iter().position(|&f| f > 1e-6).unwrap()];
        let full = times[liquid.iter().position(|&f| f > 1.0 - 1e-9).unwrap()];
        assert!((first - t_start).abs() <= 1.0 + 1e-9, "melting starts at {first} s, expected {t_start} s");
        assert!((full - t_end).abs() <= 1.0 + 1e-9, "fully molten at {full} s, expected {t_end} s");
        let t_final = m.liquidus + (power * 300.0 - c * (m.liquidus - 20.0) - mass * m.latent_heat) / c;
        let tmax = v["result"]["max"]["temperature"].as_f64().unwrap();
        assert!((tmax - t_final).abs() < 0.002 * t_final, "final temperature {tmax} expected {t_final}");
    }

    /// One-phase Stefan problem: a bar at its melting point with one end held hotter melts to a front at
    /// s = 2λ√(αt), where λ e^{λ²} erf λ = St/√π (Neumann), St = c (T_w − T_m) / L.
    #[test]
    fn a_melting_front_follows_the_stefan_solution() {
        let (k, rho, cp, lat, tm, tw) = (1.0, 1000.0, 1000.0, 1.0e5, 0.0, 50.0);
        let len = 60.0;
        let t_end = 1000.0;
        let job = format!(r#"{{ "analysis": "thermalTransient", "unit": 0.001,
          "materials": {{ "pcm": {{ "name": "pcm", "density": {rho}, "young": 1e9, "poisson": 0.3, "conductivity": {k}, "specificHeat": {cp}, "latentHeat": {lat}, "solidus": {tm}, "liquidus": {} }} }},
          "bodies": [{{ "id": "b1", "material": "pcm", "shape": {{ "type": "box", "size": [{len}, 4, 4], "placement": {{ "position": [{}, 0, 0] }} }} }}],
          "mesh": {{ "size": 2, "order": 2 }}, "bcs": [{{ "type": "temperature", "value": {tw}, "faces": [{{ "body": "b1", "c": [0, 0, 0], "n": [-1, 0, 0], "a": 16 }}] }}],
          "settings": {{ "endTime": {t_end}, "steps": 200, "initialTemperature": {tm} }} }}"#, tm + 0.5, len / 2.0);
        let v = decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0;
        let st = cp * (tw - tm) / lat;
        let g = |l: f64| l * (l * l).exp() * erf(l) - st / std::f64::consts::PI.sqrt();
        let (mut a, mut b) = (1e-6, 3.0);
        for _ in 0..80 { let c = 0.5 * (a + b); if g(a) * g(c) <= 0.0 { b = c; } else { a = c; } }
        let lambda = 0.5 * (a + b);
        let alpha = k / (rho * cp);
        let s = 2.0 * lambda * (alpha * t_end).sqrt() * 1e3;
        // The molten share of the bar times its length is the front's position.
        let front = v["phaseChange"]["final"].as_f64().unwrap() * len;
        assert!((front - s).abs() < 0.03 * s, "front at {front} mm, Neumann {s} mm (λ {lambda})");
    }

    /// erf by its series (enough terms for the small arguments here).
    fn erf(x: f64) -> f64 {
        let mut sum = 0.0;
        let mut term = x;
        for n in 0..60 { sum += term / (2 * n + 1) as f64; term *= -x * x / (n + 1) as f64; }
        2.0 / std::f64::consts::PI.sqrt() * sum
    }
}
