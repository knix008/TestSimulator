//! Incompressible flow with heat transfer on a uniform Cartesian (MAC) grid around or inside the
//! bodies: projection method (semi-Lagrangian advection, explicit diffusion, pressure Poisson by
//! PCG), laminar or eddy-viscosity (Smagorinsky) turbulence, Boussinesq buoyancy, conjugate heat
//! transfer through the solid bodies, steady (pseudo-time) or transient. Results on the grid,
//! forces and coefficients on the bodies, flow rates, streamlines, surface pressure.

use crate::geom::{self, Solid, V3};
use crate::model::{enabled, kind, num, vec3, Model};
use crate::out::Out;
use crate::sparse::{pcg, Csr};
use crate::Ctx;
use serde_json::{json, Value};

pub(crate) const OPEN: u8 = 0;
pub(crate) const FIXED: u8 = 1;
pub(crate) const OUT: u8 = 2;

pub(crate) struct Grid {
    pub(crate) n: [usize; 3],
    pub(crate) lo: V3,
    pub(crate) h: f64,
    /// Cell owner: 0 fluid, b + 1 for body b, u32::MAX outside the fluid (internal flow).
    pub(crate) cell: Vec<u32>,
}

impl Grid {
    pub(crate) fn c(&self, i: usize, j: usize, k: usize) -> usize { (k * self.n[1] + j) * self.n[0] + i }
    pub(crate) fn fluid(&self, i: isize, j: isize, k: isize) -> Option<bool> {
        if i < 0 || j < 0 || k < 0 || i as usize >= self.n[0] || j as usize >= self.n[1] || k as usize >= self.n[2] { return None; }
        Some(self.cell[self.c(i as usize, j as usize, k as usize)] == 0)
    }
    /// Index of a face of direction d at (i, j, k) (i along d runs to n[d]).
    pub(crate) fn fdims(&self, d: usize) -> [usize; 3] { let mut m = self.n; m[d] += 1; m }
    pub(crate) fn f(&self, d: usize, i: usize, j: usize, k: usize) -> usize { let m = self.fdims(d); (k * m[1] + j) * m[0] + i }
    pub(crate) fn centre(&self, i: usize, j: usize, k: usize) -> V3 { [self.lo[0] + (i as f64 + 0.5) * self.h, self.lo[1] + (j as f64 + 0.5) * self.h, self.lo[2] + (k as f64 + 0.5) * self.h] }
    pub(crate) fn face_pos(&self, d: usize, i: usize, j: usize, k: usize) -> V3 {
        let mut p = [self.lo[0] + (i as f64 + 0.5) * self.h, self.lo[1] + (j as f64 + 0.5) * self.h, self.lo[2] + (k as f64 + 0.5) * self.h];
        p[d] -= 0.5 * self.h;
        p
    }
}

/// Domain side boundary condition.
#[derive(Clone)]
struct Side { kind: String, vel: V3, temp: f64 }

/// A porous zone (Darcy–Forchheimer): a body whose volume is fluid with a momentum sink
/// −(μ/K) u − ½ ρ C₂ |u| u per unit volume.
pub(crate) struct Porous { pub(crate) body: usize, pub(crate) permeability: f64, pub(crate) inertial: f64 }

/// A rotating zone (moving reference frame): a body whose volume is fluid seen from a frame turning at
/// ω about an axis through a point; walls inside it turn with it (a fan's or a stirrer's blades).
pub(crate) struct Rotating { pub(crate) body: usize, pub(crate) omega: V3, pub(crate) origin: V3 }

/// The porous and rotating zones of a job (bodies by model index; origin in model units).
pub(crate) fn zones(model: &Model) -> (Vec<Porous>, Vec<Rotating>) {
    let (mut porous, mut rotating) = (Vec::new(), Vec::new());
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        match kind(bc) {
            "porous" => for b in model.bodies_of(bc) {
                porous.push(Porous { body: b as usize, permeability: num(bc, "permeability", 1e-8).max(1e-20), inertial: num(bc, "inertial", 0.0).max(0.0) });
            },
            "rotatingZone" => for b in model.bodies_of(bc) {
                let axis = geom::normalize(vec3(bc, "axis").unwrap_or([0.0, 0.0, 1.0]));
                let rpm = num(bc, "rpm", 1000.0);
                rotating.push(Rotating { body: b as usize, omega: geom::scale(axis, rpm * std::f64::consts::PI / 30.0), origin: vec3(bc, "origin").unwrap_or([0.0; 3]) });
            },
            _ => {}
        }
    }
    (porous, rotating)
}

/// Trilinear sample of a staggered component at a point (grid units handled inside).
pub(crate) fn sample_face(g: &Grid, d: usize, f: &[f64], p: V3) -> f64 {
    let m = g.fdims(d);
    // Face d positions: along d at lo + i h; across at lo + (j + ½) h.
    let mut idx = [0.0; 3];
    for a in 0..3 {
        let off = if a == d { 0.0 } else { 0.5 };
        idx[a] = ((p[a] - g.lo[a]) / g.h - off).clamp(0.0, (m[a] - 1) as f64);
    }
    let i0 = [idx[0].floor() as usize, idx[1].floor() as usize, idx[2].floor() as usize];
    let i1 = [(i0[0] + 1).min(m[0] - 1), (i0[1] + 1).min(m[1] - 1), (i0[2] + 1).min(m[2] - 1)];
    let t = [idx[0] - i0[0] as f64, idx[1] - i0[1] as f64, idx[2] - i0[2] as f64];
    let at = |i: usize, j: usize, k: usize| f[(k * m[1] + j) * m[0] + i];
    let mut v = 0.0;
    for (ci, wi) in [(i0[0], 1.0 - t[0]), (i1[0], t[0])] { for (cj, wj) in [(i0[1], 1.0 - t[1]), (i1[1], t[1])] { for (ck, wk) in [(i0[2], 1.0 - t[2]), (i1[2], t[2])] {
        v += wi * wj * wk * at(ci, cj, ck);
    } } }
    v
}

/// Whether a point lies outside the fluid: beyond the grid, in a body or outside an internal flow's
/// fluid. (A cell whose back-trace starts there, next to an inlet, takes what flows in.)
pub(crate) fn outside_fluid(g: &Grid, p: V3) -> bool {
    let mut q = [0usize; 3];
    for a in 0..3 {
        let x = (p[a] - g.lo[a]) / g.h;
        if x < 0.0 || x >= g.n[a] as f64 { return true; }
        q[a] = x as usize;
    }
    g.cell[g.c(q[0], q[1], q[2])] != 0
}

/// A cell field carried by the flow for `dt`, conservatively: finite volumes on the projected (divergence-
/// free) face velocities, upwind, in sub-steps that keep a cell's outflow under 0.9 of it — what leaves a
/// cell enters the next, so the field's total (energy, a species' mass) balances. In through an inlet face
/// (fixed, with a velocity) with the face's value (`inflow`, NaN: the cell's), out of an outlet face with
/// the cell's own; walls carry nothing. Cells outside the fluid keep their values.
pub(crate) fn advect_fv(g: &Grid, vel: &[Vec<f64>], fk: &[Vec<u8>], fv: &[Vec<f64>], inflow: &[Vec<f64>], f: &[f64], dt: f64, hm: f64) -> Vec<f64> {
    let ncell = g.cell.len();
    let ijk_of = |c: usize| [c % g.n[0], (c / g.n[0]) % g.n[1], c / (g.n[0] * g.n[1])];
    let side = |ijk: [usize; 3], a: usize, s: usize| -> (usize, f64, Option<usize>) {
        let mut fi = ijk;
        if s == 1 { fi[a] += 1; }
        let fid = g.f(a, fi[0], fi[1], fi[2]);
        let u = if s == 1 { vel[a][fid] } else { -vel[a][fid] };
        let mut q = [ijk[0] as isize, ijk[1] as isize, ijk[2] as isize];
        q[a] += if s == 1 { 1 } else { -1 };
        let nb = if q[a] < 0 || q[a] as usize >= g.n[a] { None } else { let nb = g.c(q[0] as usize, q[1] as usize, q[2] as usize); (g.cell[nb] == 0).then_some(nb) };
        (fid, u, nb)
    };
    let mut outflow: f64 = 0.0;
    for c in 0..ncell {
        if g.cell[c] != 0 { continue; }
        let ijk = ijk_of(c);
        let mut o = 0.0;
        for a in 0..3 { for s in 0..2 { o += side(ijk, a, s).1.max(0.0); } }
        outflow = outflow.max(o);
    }
    let subs = ((dt * outflow / (0.9 * hm)).ceil() as usize).clamp(1, 400);
    let sdt = dt / subs as f64;
    let mut cur = f.to_vec();
    for _ in 0..subs {
        let old = cur.clone();
        for c in 0..ncell {
            if g.cell[c] != 0 { continue; }
            let ijk = ijk_of(c);
            let mut adv = 0.0;
            for a in 0..3 { for s in 0..2 {
                let (fid, u, nb) = side(ijk, a, s);
                match nb {
                    Some(nb) => adv -= u * if u > 0.0 { old[c] } else { old[nb] },
                    None => match fk[a][fid] {
                        OUT => adv -= u * old[c],
                        FIXED if fv[a][fid] != 0.0 => adv -= u * if u > 0.0 || !inflow[a][fid].is_finite() { old[c] } else { inflow[a][fid] },
                        _ => {}
                    },
                }
            } }
            cur[c] = old[c] + sdt * adv / hm;
        }
    }
    cur
}

pub(crate) fn sample_cell(g: &Grid, f: &[f64], p: V3, mask_fluid: bool) -> f64 {
    let mut idx = [0.0; 3];
    for a in 0..3 { idx[a] = ((p[a] - g.lo[a]) / g.h - 0.5).clamp(0.0, (g.n[a] - 1) as f64); }
    let i0 = [idx[0].floor() as usize, idx[1].floor() as usize, idx[2].floor() as usize];
    let i1 = [(i0[0] + 1).min(g.n[0] - 1), (i0[1] + 1).min(g.n[1] - 1), (i0[2] + 1).min(g.n[2] - 1)];
    let t = [idx[0] - i0[0] as f64, idx[1] - i0[1] as f64, idx[2] - i0[2] as f64];
    let (mut v, mut wsum) = (0.0, 0.0);
    for (ci, wi) in [(i0[0], 1.0 - t[0]), (i1[0], t[0])] { for (cj, wj) in [(i0[1], 1.0 - t[1]), (i1[1], t[1])] { for (ck, wk) in [(i0[2], 1.0 - t[2]), (i1[2], t[2])] {
        let c = g.c(ci, cj, ck);
        if mask_fluid && g.cell[c] != 0 { continue; }
        let w = wi * wj * wk;
        v += w * f[c];
        wsum += w;
    } } }
    if wsum > 1e-12 { v / wsum } else { f[g.c(i0[0], i0[1], i0[2])] }
}

/// The flow grid: the box around the bodies with the enclosure padding (external flow) or the fluid
/// body's box (internal), each cell marked fluid (0), body b (b + 1) or outside the fluid (u32::MAX).
/// Returns the grid, the fluid body (internal flow) and the model size.
/// Where a point of the deformed bodies sat before they moved (two-way FSI): the displacement of the
/// nearest mesh node (in its moved place) taken off. Points far from every node stay where they are.
pub(crate) struct Moved {
    pos: Vec<V3>,
    disp: Vec<V3>,
    cell: f64,
    bins: std::collections::HashMap<(i64, i64, i64), Vec<u32>>,
}

impl Moved {
    /// `u`: nodal displacements in metres (3 a node).
    pub(crate) fn new(model: &Model, u: &[f64]) -> Moved {
        let unit = model.unit();
        let nc = model.mesh.ncorner;
        let disp: Vec<V3> = (0..nc).map(|i| [u[3 * i] / unit, u[3 * i + 1] / unit, u[3 * i + 2] / unit]).collect();
        let pos: Vec<V3> = (0..nc).map(|i| geom::add(model.mesh.nodes[i], disp[i])).collect();
        let cell = model.mesh.h.max(1e-9);
        let mut bins: std::collections::HashMap<(i64, i64, i64), Vec<u32>> = std::collections::HashMap::new();
        for (i, p) in pos.iter().enumerate() { bins.entry(Self::key(*p, cell)).or_default().push(i as u32); }
        Moved { pos, disp, cell, bins }
    }
    fn key(p: V3, cell: f64) -> (i64, i64, i64) { ((p[0] / cell).floor() as i64, (p[1] / cell).floor() as i64, (p[2] / cell).floor() as i64) }
    /// The point's place on the undeformed bodies.
    pub(crate) fn back(&self, p: V3) -> V3 {
        let (i, j, k) = Self::key(p, self.cell);
        let mut best = (f64::INFINITY, None);
        for a in -1..=1 { for b in -1..=1 { for c in -1..=1 {
            if let Some(list) = self.bins.get(&(i + a, j + b, k + c)) {
                for &n in list { let d = geom::norm(geom::sub(self.pos[n as usize], p)); if d < best.0 { best = (d, Some(n)); } }
            }
        } } }
        match best.1 { Some(n) => geom::sub(p, self.disp[n as usize]), None => p }
    }
    /// The moved place of a mesh corner node.
    pub(crate) fn node(&self, i: usize) -> V3 { self.pos[i] }
}

pub(crate) fn build_grid(model: &Model, solids: &[Solid], internal: bool) -> Result<(Grid, Option<usize>, f64), String> {
    build_grid_moved(model, solids, internal, None)
}

/// As `build_grid`, the bodies (not an internal flow's fluid body) moved by a displacement field.
pub(crate) fn build_grid_moved(model: &Model, solids: &[Solid], internal: bool, moved: Option<&Moved>) -> Result<(Grid, Option<usize>, f64), String> {
    let s = &model.job.settings;
    // The fluid body for internal flow: the one named, or the first with a fluid material.
    let fluid_body = if internal {
        let named = s.get("fluidBody").and_then(|v| v.as_str()).and_then(|id| model.body_index(id));
        // (Unnamed: the first body of a fluid material that is not a free surface's liquid region, else
        // the largest body.)
        let liquid: Vec<u32> = model.job.bcs.iter().filter(|b| enabled(b) && matches!(kind(b), "liquidRegion" | "speciesRegion")).flat_map(|b| model.bodies_of(b)).collect();
        let largest = || (0..solids.len()).max_by(|&a, &b| { let v = |i: usize| (0..3).map(|k| solids[i].bbox.1[k] - solids[i].bbox.0[k]).product::<f64>(); v(a).partial_cmp(&v(b)).unwrap_or(std::cmp::Ordering::Equal) }).unwrap_or(0) as u32;
        Some(named.unwrap_or_else(|| (0..model.mats.len()).find(|&i| model.mats[i].viscosity > 0.0 && !liquid.contains(&(i as u32))).map(|i| i as u32).unwrap_or_else(largest)) as usize)
    } else { None };
    // Domain (model units).
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for (bi, sd) in solids.iter().enumerate() {
        if let Some(fb) = fluid_body { if bi != fb { continue; } }
        for k in 0..3 { lo[k] = lo[k].min(sd.bbox.0[k]); hi[k] = hi[k].max(sd.bbox.1[k]); }
    }
    let _ = &solids;
    let size = (0..3).map(|k| hi[k] - lo[k]).fold(0.0, f64::max);
    if !internal {
        let p = model.job.enclosure.padding;
        let dflt = [size, 2.0 * size, 0.75 * size, 0.75 * size, 0.75 * size, 0.75 * size];
        for k in 0..3 { lo[k] -= if p[2 * k] > 0.0 { p[2 * k] } else { dflt[2 * k] }; hi[k] += if p[2 * k + 1] > 0.0 { p[2 * k + 1] } else { dflt[2 * k + 1] }; }
    }
    let max_cells = model.setting_u("maxCells", 60_000) as f64;
    // Porous and rotating zones are fluid regions, not solids.
    let (pz, rz) = zones(model);
    // (So are a free-surface run's liquid regions: the liquid's place at the start.)
    let liquid: Vec<u32> = model.job.bcs.iter().filter(|b| enabled(b) && matches!(kind(b), "liquidRegion" | "speciesRegion")).flat_map(|b| model.bodies_of(b)).collect();
    let is_zone = |bi: usize| pz.iter().any(|z| z.body == bi) || rz.iter().any(|z| z.body == bi) || liquid.contains(&(bi as u32));
    let mut h = s.get("cellSize").and_then(|v| v.as_f64()).unwrap_or(size / 12.0).max(1e-9);
    // (Internal flow: a whole cell more on each side, so a layer outside the fluid body always
    // surrounds it — cell centres on its end faces would otherwise leave its inlets on the domain edge.)
    if internal { for k in 0..3 { lo[k] -= 1.25 * h; hi[k] += 1.25 * h; } }
    while (0..3).map(|k| ((hi[k] - lo[k]) / h).ceil()).product::<f64>() > max_cells { h *= 1.08; }
    let n = [((hi[0] - lo[0]) / h).ceil() as usize, ((hi[1] - lo[1]) / h).ceil() as usize, ((hi[2] - lo[2]) / h).ceil() as usize];
    let ncell = n[0] * n[1] * n[2];
    let mut g = Grid { n, lo, h, cell: vec![0; ncell] };
    for k in 0..n[2] { for j in 0..n[1] { for i in 0..n[0] {
        let p = g.centre(i, j, k);
        let c = g.c(i, j, k);
        if let Some(fb) = fluid_body {
            // A cell centre exactly on a shared face of a union (sdf = 0 inside it) counts as inside.
            g.cell[c] = if solids[fb].sdf(p) < 1e-6 * h { 0 } else { u32::MAX };
            let q = moved.map(|m| m.back(p)).unwrap_or(p);
            for (bi, sd) in solids.iter().enumerate() { if bi != fb && !is_zone(bi) && sd.inside(q) { g.cell[c] = bi as u32 + 1; } }
        } else {
            let q = moved.map(|m| m.back(p)).unwrap_or(p);
            for (bi, sd) in solids.iter().enumerate() { if !is_zone(bi) && sd.inside(q) { g.cell[c] = bi as u32 + 1; break; } }
        }
    } } }
    if !g.cell.iter().any(|c| *c == 0) { return Err("fluid.noFluidCells".into()); }
    Ok((g, fluid_body, size))
}

pub fn run_fluid(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    run_fluid_with(model, out, ctx).map(|_| ())
}

/// The flow solution; returns the pressure (Pa, relative to the outlet) at every corner node of the bodies.
pub fn run_fluid_with(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<Vec<f64>, String> {
    run_fluid_moved(model, out, ctx, None, None)
}

/// The flow around the bodies moved by a displacement field (nodal, metres; two-way FSI); returns the
/// pressure at every corner node of the bodies in their moved places.
/// `warm`: the face velocities to start from (an earlier solution on the same grid), and on return this
/// solution's (two-way FSI starts each round from the last one).
pub fn run_fluid_moved(model: &Model, out: &mut Out, ctx: &mut Ctx, displacement: Option<&[f64]>, mut warm: Option<&mut Vec<Vec<f64>>>) -> Result<Vec<f64>, String> {
    let moved = displacement.map(|u| Moved::new(model, u));
    let unit = model.unit();
    let s = &model.job.settings;
    let internal = s.get("flowType").and_then(|v| v.as_str()) == Some("internal");
    let solids: Vec<Solid> = model.bodies.iter().map(|b| Solid::new(&b.shape)).collect::<Result<_, _>>()?;
    let fluid_mat = crate::model::material_of(&model.job, s.get("fluid").and_then(|v| v.as_str()).unwrap_or("air"));
    let rho = if fluid_mat.density > 0.0 { fluid_mat.density } else { 1.225 };
    let mu = if fluid_mat.viscosity > 0.0 { fluid_mat.viscosity } else { 1.81e-5 };
    let nu = mu / rho;
    let cp = if fluid_mat.specific_heat > 0.0 { fluid_mat.specific_heat } else { 1006.0 };
    let kf = if fluid_mat.conductivity > 0.0 { fluid_mat.conductivity } else { 0.0262 };
    let beta = if fluid_mat.expansion > 0.0 { fluid_mat.expansion } else { 3.4e-3 };
    // Species (fuel, oxygen, products) and combustion; burning needs the temperature.
    let species_on = model.setting_b("species", false);
    let combustion = species_on && model.setting_b("combustion", false);
    let thermal = model.setting_b("thermal", false) || combustion;
    let buoyancy = thermal && model.setting_b("buoyancy", true);
    // Turbulence: "turbulent" — large eddies on the grid with a Smagorinsky sub-grid viscosity; "kEpsilon"
    // and "kOmegaSST" — the two-equation models of turb.rs (with wall functions).
    let turb_name = model.setting_s("turbulence", "laminar");
    let turbulent = turb_name == "turbulent";
    let rans_kind = crate::turb::Kind::of(&turb_name);
    let steady = model.setting_b("steady", true);
    let (g, fluid_body, size) = build_grid_moved(model, &solids, internal, moved.as_ref())?;
    let (n, lo, h) = (g.n, g.lo, g.h);
    let ncell = n[0] * n[1] * n[2];
    // Zones by cell: the porous sink's coefficients a = μ/(ρK) (1/s) and b = ½C₂ (1/m); the rotating
    // zone's index (u32::MAX: none).
    let (pz, rz) = zones(model);
    let mut sink_a = vec![0.0; ncell];
    let mut sink_b = vec![0.0; ncell];
    let mut porous_of = vec![u32::MAX; ncell];
    let mut rot_of = vec![u32::MAX; ncell];
    for k in 0..n[2] { for j in 0..n[1] { for i in 0..n[0] {
        let c = g.c(i, j, k);
        if g.cell[c] != 0 { continue; }
        let p = g.centre(i, j, k);
        for (zi, z) in pz.iter().enumerate() { if solids[z.body].sdf(p) < 1e-6 * h { sink_a[c] = mu / (rho * z.permeability); sink_b[c] = 0.5 * z.inertial; porous_of[c] = zi as u32; } }
        for (zi, z) in rz.iter().enumerate() { if solids[z.body].sdf(p) < 1e-6 * h { rot_of[c] = zi as u32; } }
    } } }
    // The frame velocity ω × r (m/s) at a point (model units) of a rotating zone.
    let frame = |zi: u32, p: V3| -> V3 { let z = &rz[zi as usize]; geom::cross(z.omega, geom::scale(geom::sub(p, z.origin), unit)) };
    ctx.step(0.05, "progress.fluidGrid")?;
    // Domain sides: −x, +x, −y, +y, −z, +z.
    let names = ["xmin", "xmax", "ymin", "ymax", "zmin", "zmax"];
    let inlet_v = vec3(s, "inletVelocity").unwrap_or([5.0, 0.0, 0.0]);
    let t_in = model.setting_f("inletTemperature", 22.0);
    let mut sides: Vec<Side> = (0..6).map(|q| {
        let dflt = if internal { "wall" } else if q == 0 { "inlet" } else if q == 1 { "outlet" } else { "slip" };
        Side { kind: dflt.into(), vel: if q == 0 { inlet_v } else { [0.0; 3] }, temp: t_in }
    }).collect();
    if let Some(b) = s.get("boundaries").and_then(|v| v.as_object()) {
        for (q, name) in names.iter().enumerate() {
            if let Some(v) = b.get(*name) {
                sides[q].kind = v.get("type").and_then(|x| x.as_str()).unwrap_or(&sides[q].kind).to_string();
                if let Some(vel) = vec3(v, "velocity") { sides[q].vel = vel; }
                sides[q].temp = num(v, "temperature", t_in);
            }
        }
    }
    // Domain sides that are no-slip walls (the others let the flow slide along them).
    let side_wall: [bool; 6] = std::array::from_fn(|q| sides[q].kind == "wall");
    // Internal inlets / outlets on picked faces of the fluid body: cell faces next to them.
    let mut patch_inlet: Vec<(Vec<[V3; 3]>, f64, Option<V3>, f64, f64)> = Vec::new(); // tris, speed, vector, temperature, fuel fraction
    let mut patch_outlet: Vec<Vec<[V3; 3]>> = Vec::new();
    for bc in &model.job.bcs {
        if !enabled(bc) || !matches!(kind(bc), "inlet" | "outlet" | "opening") { continue; }
        let faces = model.faces_of(bc);
        let tris: Vec<[V3; 3]> = faces.iter().flat_map(|&f| model.mesh.faces[f].tris.iter().map(|&t| { let tt = model.mesh.tris[t as usize]; [model.mesh.nodes[tt[0] as usize], model.mesh.nodes[tt[1] as usize], model.mesh.nodes[tt[2] as usize]] })).collect();
        if kind(bc) == "inlet" { patch_inlet.push((tris, num(bc, "speed", 1.0), vec3(bc, "vector"), num(bc, "temperature", t_in), num(bc, "fuelFraction", 0.0))); } else { patch_outlet.push(tris); }
    }
    // A cell face is on a picked inlet or outlet when it lies close to it and faces the same way (the side
    // walls next to the inlet are close too, but across it: they would blow the flow in sideways).
    let near = |tris: &[[V3; 3]], p: V3, d: usize| tris.iter().any(|t| point_tri(p, t) < 0.9 * h && geom::normalize(geom::cross(geom::sub(t[1], t[0]), geom::sub(t[2], t[0])))[d].abs() > 0.7);
    // Face kinds and fixed values per direction.
    let mut fk: Vec<Vec<u8>> = Vec::with_capacity(3);
    let mut fv: Vec<Vec<f64>> = Vec::with_capacity(3);
    let mut face_temp: Vec<Vec<f64>> = Vec::with_capacity(3);
    let mut face_fuel: Vec<Vec<f64>> = Vec::with_capacity(3);
    let inlet_fuel = model.setting_f("inletFuel", 0.0);
    for d in 0..3 {
        let m = g.fdims(d);
        let mut kk = vec![FIXED; m[0] * m[1] * m[2]];
        let mut vv = vec![0.0; m[0] * m[1] * m[2]];
        let mut tt = vec![f64::NAN; m[0] * m[1] * m[2]];
        let mut ff = vec![f64::NAN; m[0] * m[1] * m[2]];
        for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
            let id = g.f(d, i, j, k);
            let mut a = [i as isize, j as isize, k as isize];
            let b = a;
            a[d] -= 1;
            let fa = g.fluid(a[0], a[1], a[2]);
            let fb = g.fluid(b[0], b[1], b[2]);
            match (fa, fb) {
                (Some(true), Some(true)) => kk[id] = OPEN,
                (None, Some(true)) | (Some(true), None) => {
                    let q = 2 * d + if fa.is_none() { 0 } else { 1 };
                    let side = &sides[q];
                    match side.kind.as_str() {
                        "inlet" => { kk[id] = FIXED; vv[id] = side.vel[d]; tt[id] = side.temp; ff[id] = inlet_fuel; }
                        "outlet" | "opening" => kk[id] = OUT,
                        _ => kk[id] = FIXED,
                    }
                }
                (Some(x), Some(y)) if x != y => {
                    // Fluid next to a solid (or outside): a wall unless a picked inlet / outlet lies here.
                    let p = geom::scale(g.face_pos(d, i, j, k), 1.0);
                    for (tris, speed, vector, temp, fuel) in &patch_inlet {
                        if near(tris, p, d) {
                            let into = if x { -1.0 } else { 1.0 };
                            vv[id] = match vector { Some(v) => v[d], None => into * speed };
                            tt[id] = *temp;
                            ff[id] = *fuel;
                        }
                    }
                    for tris in &patch_outlet { if near(tris, p, d) { kk[id] = OUT; } }
                }
                _ => {}
            }
        } } }
        fk.push(kk);
        fv.push(vv);
        face_temp.push(tt);
        face_fuel.push(ff);
    }
    // Walls inside a rotating zone (blades, a rotor's surface) turn with it: every fixed face there has
    // the wall's velocity ω × r for the no-slip of the flow along it (wallv, the diffusion's ghost
    // values); the faces inside the solid move with it too, but the faces between the fluid and the wall
    // keep no normal velocity (the wall lets nothing through).
    let mut wallv: Vec<Vec<f64>> = (0..3).map(|d| vec![0.0; fk[d].len()]).collect();
    if !rz.is_empty() {
        for d in 0..3 {
            let m = g.fdims(d);
            for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
                let id = g.f(d, i, j, k);
                if fk[d][id] != FIXED || (i == 0 && d == 0) || (j == 0 && d == 1) || (k == 0 && d == 2) || i + 1 >= m[0] && d == 0 || j + 1 >= m[1] && d == 1 || k + 1 >= m[2] && d == 2 { continue; }
                let mut a = [i as isize, j as isize, k as isize];
                let b = a;
                a[d] -= 1;
                let p = g.face_pos(d, i, j, k);
                let Some(zi) = rz.iter().position(|z| solids[z.body].sdf(p) < 0.5 * h) else { continue };
                let w = frame(zi as u32, p)[d];
                wallv[d][id] = w;
                if g.fluid(a[0], a[1], a[2]) == Some(true) || g.fluid(b[0], b[1], b[2]) == Some(true) { continue; }
                fv[d][id] = w;
            } } }
        }
    }
    if !fk.iter().any(|k| k.iter().any(|x| *x == OUT)) && !patch_outlet.is_empty() {
        return Err("fluid.outletNotFound".into());
    }
    let mut vel: Vec<Vec<f64>> = (0..3).map(|d| {
        // Start from the inlet velocity (external) or rest.
        (0..fk[d].len()).map(|id| if fk[d][id] == FIXED { fv[d][id] } else if !internal { inlet_v[d] } else { 0.0 }).collect()
    }).collect();
    if let Some(w) = warm.as_deref() {
        if w.len() == 3 && (0..3).all(|d| w[d].len() == vel[d].len()) {
            for d in 0..3 { for id in 0..vel[d].len() { if fk[d][id] != FIXED { vel[d][id] = w[d][id]; } } }
        }
    }
    ctx.step(0.08, "progress.fluidGrid")?;
    // Pressure Poisson matrix on fluid cells (−∇²φ, Dirichlet at outlets).
    let fluid_ids: Vec<usize> = (0..ncell).filter(|&c| g.cell[c] == 0).collect();
    let mut pidx = vec![u32::MAX; ncell];
    for (q, &c) in fluid_ids.iter().enumerate() { pidx[c] = q as u32; }
    let np = fluid_ids.len();
    let cell_ijk = |c: usize| (c % n[0], (c / n[0]) % n[1], c / (n[0] * n[1]));
    let mut rows: Vec<Vec<u32>> = Vec::with_capacity(np);
    let mut has_dirichlet = false;
    for &c in &fluid_ids {
        let (i, j, k) = cell_ijk(c);
        let mut r = vec![pidx[c]];
        for d in 0..3 {
            for (side, step) in [(0usize, -1isize), (1, 1)] {
                let mut q = [i as isize, j as isize, k as isize];
                q[d] += step;
                let mut fi = [i, j, k];
                if side == 1 { fi[d] += 1; }
                let kind_ = fk[d][g.f(d, fi[0], fi[1], fi[2])];
                if kind_ == OPEN { let nb = g.c(q[0] as usize, q[1] as usize, q[2] as usize); r.push(pidx[nb]); }
                if kind_ == OUT { has_dirichlet = true; }
            }
        }
        r.sort_unstable();
        rows.push(r);
    }
    let mut pm = Csr::from_rows(rows);
    // Every connected fluid region without an outlet (a closed one, a cell cut off by the walls) has
    // its pressure held at one cell, softly (a tiny diagonal term): otherwise the equations have no
    // unique solution. Its divergence stays in the right-hand side (a closed region's adds up to zero),
    // so that cell's flow is made divergence-free like any other.
    let mut region_of = vec![u32::MAX; np];
    let mut pinned: Vec<usize> = Vec::new();
    for start in 0..np {
        if region_of[start] != u32::MAX { continue; }
        let id = pinned.len() as u32;
        let mut stack = vec![start];
        region_of[start] = id;
        let mut open_out = false;
        while let Some(q) = stack.pop() {
            let c = fluid_ids[q];
            let (i, j, k) = cell_ijk(c);
            for d in 0..3 { for (side, step) in [(0usize, -1isize), (1, 1)] {
                let mut fi = [i, j, k];
                if side == 1 { fi[d] += 1; }
                match fk[d][g.f(d, fi[0], fi[1], fi[2])] {
                    OPEN => {
                        let mut nb = [i as isize, j as isize, k as isize];
                        nb[d] += step;
                        let r = pidx[g.c(nb[0] as usize, nb[1] as usize, nb[2] as usize)] as usize;
                        if region_of[r] == u32::MAX { region_of[r] = id; stack.push(r); }
                    }
                    OUT => open_out = true,
                    _ => {}
                }
            } }
        }
        pinned.push(if open_out { usize::MAX } else { start });
    }
    let pinned: Vec<usize> = pinned.into_iter().filter(|&q| q != usize::MAX).collect();
    // The values: −∇·(β ∇φ) with β per face — 1, or 1 / (1 + Δt (a + b|u|)) through a porous zone,
    // where the implicit sink scales the pressure's push as much as the velocity (else the pressure
    // would carry only that fraction of the zone's resistance).
    let fill_p = |pm: &mut Csr, beta: Option<&Vec<Vec<f64>>>| {
        for v in pm.val.iter_mut() { *v = 0.0; }
        for (q, &c) in fluid_ids.iter().enumerate() {
            let (i, j, k) = cell_ijk(c);
            for d in 0..3 {
                for (side, step) in [(0usize, -1isize), (1, 1)] {
                    let mut nb = [i as isize, j as isize, k as isize];
                    nb[d] += step;
                    let mut fi = [i, j, k];
                    if side == 1 { fi[d] += 1; }
                    let fid = g.f(d, fi[0], fi[1], fi[2]);
                    let b = beta.map_or(1.0, |x| x[d][fid]);
                    match fk[d][fid] {
                        OPEN => { pm.add(q, q, b); pm.add(q, pidx[g.c(nb[0] as usize, nb[1] as usize, nb[2] as usize)] as usize, -b); }
                        OUT => pm.add(q, q, 2.0 * b),
                        _ => {}
                    }
                }
            }
        }
        for &q in &pinned { pm.add(q, q, 1e-6); }
    };
    fill_p(&mut pm, None);
    let _ = has_dirichlet;
    let pcoords: Vec<[f64; 3]> = fluid_ids.iter().map(|&c| { let (i, j, k) = cell_ijk(c); g.centre(i, j, k) }).collect();
    // The porous sink by face: a face inside a zone's body takes its coefficients (so the zone's length
    // along the flow is its own, not a cell more from averaging the cells on either side).
    let face_sink: Vec<Vec<(f32, f32)>> = (0..3).map(|d| {
        let m = g.fdims(d);
        let mut v = vec![(0.0f32, 0.0f32); fk[d].len()];
        if !pz.is_empty() {
            for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
                let id = g.f(d, i, j, k);
                if fk[d][id] != OPEN { continue; }
                let p = g.face_pos(d, i, j, k);
                for z in &pz { if solids[z.body].sdf(p) < 1e-6 * h { v[id] = ((mu / (rho * z.permeability)) as f32, (0.5 * z.inertial) as f32); } }
            } } }
        }
        v
    }).collect();
    let mut ppre = crate::sparse::precond(&pm, &pcoords, 1);
    // Porous faces' β, per step.
    let porous_run = !pz.is_empty();
    let mut pbeta: Vec<Vec<f64>> = (0..3).map(|d| vec![1.0; fk[d].len()]).collect();
    // Time step.
    let u_ref = {
        let mut u: f64 = 0.0;
        for d in 0..3 { for id in 0..fk[d].len() { if fk[d][id] == FIXED { u = u.max(fv[d][id].abs()); } } }
        let gmag = geom::norm(vec3(s, "gravity").unwrap_or([0.0, 0.0, -9.80665]));
        if buoyancy { u = u.max((gmag * beta * 30.0 * size * unit).sqrt() * 0.3); }
        u.max(1e-3)
    };
    let hm = h * unit;
    let cfl = model.setting_f("cfl", 1.5);
    let mut dt = cfl * hm / u_ref;
    if !steady { dt = dt.min(model.setting_f("endTime", 1.0) / 20.0); }
    dt = dt.min(0.15 * hm * hm / nu);
    let max_steps = if steady { model.setting_u("maxSteps", 1500) } else { ((model.setting_f("endTime", 1.0) / dt).ceil() as usize).max(1) };
    // A start from an earlier solution (two-way FSI): a third of the steps settle the small change.
    let warm_start = warm.as_deref().map_or(false, |w| w.len() == 3);
    let max_steps = if steady && warm_start { (max_steps / 3).max(50) } else { max_steps };
    if max_steps > 200_000 { return Err("fluid.tooManySteps".into()); }
    // Two-equation turbulence: its fields start at the inflow's level (intensity and viscosity ratio).
    let mut rans = rans_kind.map(|kind| crate::turb::Rans::new(kind, &g, &fk, &fv, side_wall, nu, hm, u_ref,
        model.setting_f("turbulenceIntensity", 0.05).clamp(1e-4, 1.0), model.setting_f("viscosityRatio", 10.0).clamp(0.01, 1e5)));
    // Species: the fuel fraction each cell starts with (a starting region's, else none).
    let mut species = if species_on {
        let mut init = vec![0.0; ncell];
        for bc in &model.job.bcs {
            if !enabled(bc) || kind(bc) != "speciesRegion" { continue; }
            let y = num(bc, "fuelFraction", 1.0);
            for b in model.bodies_of(bc) {
                for c in 0..ncell { if g.cell[c] == 0 { let (i, j, k) = (c % n[0], (c / n[0]) % n[1], c / (n[0] * n[1])); if solids[b as usize].sdf(g.centre(i, j, k)) < 1e-6 * h { init[c] = y; } } }
            }
        }
        Some(crate::species::Species::new(&g, &fk, &fv, &face_fuel, init, crate::species::Fuel::of(&model.setting_s("fuel", "methane")), combustion, model.setting_f("schmidt", 0.7)))
    } else { None };
    // The momentum step's viscosity per cell (the walls' shear is taken with it).
    let mut nu_last = vec![nu; ncell];
    let mut nu_wall_last = vec![nu; ncell];
    let gvec = vec3(s, "gravity").unwrap_or([0.0, 0.0, -9.80665]);
    // Temperature system: all cells (fluid with ρc/dt, solids by conduction, heat sources).
    let t0 = model.setting_f("initialTemperature", t_in);
    let mut temp = vec![t0; ncell];
    let mut tsys: Option<(Csr, Box<dyn crate::sparse::Precond>, Vec<f64>, Vec<bool>, Vec<f64>)> = None;
    if thermal {
        let kcell: Vec<f64> = (0..ncell).map(|c| match g.cell[c] { 0 => kf, u32::MAX => 0.0, b => model.mats[(b - 1) as usize].conductivity.max(1e-6) }).collect();
        let rc: Vec<f64> = (0..ncell).map(|c| match g.cell[c] { 0 => rho * cp, u32::MAX => 0.0, b => { let m = &model.mats[(b - 1) as usize]; if steady { 0.0 } else { m.density * m.specific_heat } } }).collect();
        let mut src = vec![0.0; ncell];
        let mut tfix = vec![false; ncell];
        let mut tval = vec![0.0; ncell];
        for c in 0..ncell { if g.cell[c] == u32::MAX { tfix[c] = true; tval[c] = t0; } }
        for bc in &model.job.bcs {
            if !enabled(bc) { continue; }
            let bodies = model.bodies_of(bc);
            match kind(bc) {
                "heatPower" | "heatGeneration" => {
                    for &b in &bodies {
                        let cells: Vec<usize> = (0..ncell).filter(|&c| g.cell[c] == b + 1).collect();
                        let vol = cells.len() as f64 * hm.powi(3);
                        let q = if kind(bc) == "heatPower" { num(bc, "value", 0.0) / vol.max(1e-300) } else { num(bc, "value", 0.0) };
                        for c in cells { src[c] += q; }
                    }
                }
                "bodyTemperature" => for &b in &bodies { for c in 0..ncell { if g.cell[c] == b + 1 { tfix[c] = true; tval[c] = num(bc, "value", 22.0); } } },
                _ => {}
            }
        }
        // Rows: neighbours with a conductance (harmonic mean), Dirichlet at inlet faces (ghost).
        let mut rows: Vec<Vec<u32>> = Vec::with_capacity(ncell);
        for c in 0..ncell {
            let (i, j, k) = cell_ijk(c);
            let mut r = vec![c as u32];
            for d in 0..3 { for step in [-1isize, 1] {
                let mut q = [i as isize, j as isize, k as isize];
                q[d] += step;
                if q[d] >= 0 && (q[d] as usize) < n[d] { r.push(g.c(q[0] as usize, q[1] as usize, q[2] as usize) as u32); }
            } }
            r.sort_unstable();
            rows.push(r);
        }
        let mut a = Csr::from_rows(rows);
        let mut bnd = vec![0.0; ncell];
        for c in 0..ncell {
            let (i, j, k) = cell_ijk(c);
            a.add(c, c, rc[c] / dt * hm * hm);
            for d in 0..3 { for (side, step) in [(0usize, -1isize), (1, 1)] {
                let mut q = [i as isize, j as isize, k as isize];
                q[d] += step;
                if q[d] >= 0 && (q[d] as usize) < n[d] {
                    let nb = g.c(q[0] as usize, q[1] as usize, q[2] as usize);
                    let (k1, k2) = (kcell[c], kcell[nb]);
                    let kk = if k1 + k2 > 0.0 { 2.0 * k1 * k2 / (k1 + k2) } else { 0.0 };
                    a.add(c, c, kk);
                    a.add(c, nb, -kk);
                } else {
                    let mut fi = [i, j, k];
                    if side == 1 { fi[d] += 1; }
                    let ft = face_temp[d][g.f(d, fi[0], fi[1], fi[2])];
                    if g.cell[c] == 0 && ft.is_finite() { a.add(c, c, 2.0 * kcell[c]); bnd[c] += 2.0 * kcell[c] * ft; }
                }
            } }
            src[c] = src[c] * hm * hm + bnd[c];
        }
        let mut ac = a.clone();
        let mut dummy = vec![0.0; ncell];
        ac.constrain(&tfix, &tval, &mut dummy);
        let coords: Vec<[f64; 3]> = (0..ncell).map(|c| { let (i, j, k) = cell_ijk(c); g.centre(i, j, k) }).collect();
        let pre = crate::sparse::precond(&ac, &coords, 1);
        for c in 0..ncell { if tfix[c] { temp[c] = tval[c]; } }
        tsys = Some((a, pre, src, tfix, tval));
        let _ = rc;
    }
    let t_ref = t_in;
    let mut phi = vec![0.0; np];
    let mut history = Vec::new();
    let mut quiet = 0;
    let mut steps_done = 0;
    for step in 0..max_steps {
        steps_done = step + 1;
        let old = vel.clone();
        // Viscosity per cell: between fluid faces (ν, or ν + ν_t), and into a wall (the same, or with
        // wall functions the value whose flux carries the wall shear).
        let cap = 0.15 * hm * hm / dt;
        let (nu_cell, nu_wallc): (Vec<f64>, Vec<f64>) = if let Some(r) = rans.as_mut() {
            let (a, b) = r.step(&g, &old, dt, hm, unit);
            (a.into_iter().map(|v| v.min(cap)).collect(), b.into_iter().map(|v| v.min(cap)).collect())
        } else { let v: Vec<f64> = if turbulent {
            let cs = 0.17 * hm;
            (0..ncell).map(|c| {
                if g.cell[c] != 0 { return nu; }
                let (i, j, k) = cell_ijk(c);
                let mut grad = [[0.0; 3]; 3];
                for d in 0..3 {
                    // ∂u_d/∂x_d from the faces; cross derivatives from neighbour cell centres.
                    grad[d][d] = (old[d][g.f(d, i + (d == 0) as usize, j + (d == 1) as usize, k + (d == 2) as usize)] - old[d][g.f(d, i, j, k)]) / hm;
                }
                let s2 = 2.0 * (grad[0][0].powi(2) + grad[1][1].powi(2) + grad[2][2].powi(2));
                (nu + cs * cs * s2.sqrt()).min(cap)
            }).collect()
        } else { vec![nu; ncell] }; (v.clone(), v) };
        // Advection (semi-Lagrangian), then diffusion (explicit) of the advected field, buoyancy, the
        // porous sink. (Diffusing the field before advection and adding it to the advected value is
        // unstable once a step carries the flow about a cell: a checkerboard grows ~3× a step.)
        for d in 0..3 {
            let m = g.fdims(d);
            let mut next = old[d].clone();
            for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
                let id = g.f(d, i, j, k);
                if fk[d][id] != OPEN { continue; }
                let p = g.face_pos(d, i, j, k);
                let vp = [sample_face(&g, 0, &old[0], p), sample_face(&g, 1, &old[1], p), sample_face(&g, 2, &old[2], p)];
                // The cells on either side of the face (for the zones).
                let mut ca = [i, j, k];
                if ca[d] > 0 { ca[d] -= 1; }
                let cb = [i.min(n[0] - 1), j.min(n[1] - 1), k.min(n[2] - 1)];
                let (cla, clb) = (g.c(ca[0], ca[1], ca[2]), g.c(cb[0], cb[1], cb[2]));
                let zone = if rot_of[cla] != u32::MAX { rot_of[cla] } else { rot_of[clb] };
                // In a rotating zone the velocity is carried by the motion relative to the frame.
                let rel = |v: V3, q: V3| if zone != u32::MAX { geom::sub(v, frame(zone, q)) } else { v };
                // Back-trace (midpoint).
                let vr = rel(vp, p);
                let pm1 = [p[0] - 0.5 * dt * vr[0] / unit, p[1] - 0.5 * dt * vr[1] / unit, p[2] - 0.5 * dt * vr[2] / unit];
                let vm = rel([sample_face(&g, 0, &old[0], pm1), sample_face(&g, 1, &old[1], pm1), sample_face(&g, 2, &old[2], pm1)], pm1);
                let back = [p[0] - dt * vm[0] / unit, p[1] - dt * vm[1] / unit, p[2] - dt * vm[2] / unit];
                let mut adv = sample_face(&g, d, &old[d], back);
                // Absolute velocity in the turning frame: du/dt = −ω × u, a rotation of the velocity by
                // −ω Δt — done exactly (an explicit step would grow it every step).
                if zone != u32::MAX {
                    let u = [sample_face(&g, 0, &old[0], back), sample_face(&g, 1, &old[1], back), sample_face(&g, 2, &old[2], back)];
                    let w = rz[zone as usize].omega;
                    let wn = geom::norm(w);
                    if wn > 0.0 {
                        let a = geom::scale(w, 1.0 / wn);
                        let (sn, cs) = (-wn * dt).sin_cos();
                        let axu = geom::cross(a, u);
                        let adu = geom::dot(a, u);
                        adv = u[d] * cs + axu[d] * sn + a[d] * adu * (1.0 - cs);
                    }
                }
                next[id] = adv;
            } } }
            let advd = next.clone();
            for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
                let id = g.f(d, i, j, k);
                if fk[d][id] != OPEN { continue; }
                let mut ca = [i, j, k];
                if ca[d] > 0 { ca[d] -= 1; }
                let cb = [i.min(n[0] - 1), j.min(n[1] - 1), k.min(n[2] - 1)];
                let (cla, clb) = (g.c(ca[0], ca[1], ca[2]), g.c(cb[0], cb[1], cb[2]));
                // Diffusion with the neighbours along each axis, conservative: the flux between two faces takes
                // the viscosity of their interface (the mean of the two faces' own), so what one face gives
                // the next one gets — with a viscosity varying from cell to cell (turbulence) a single value
                // per face would destroy momentum where it changes, a drag of its own.
                let nu_at = |arr: &[f64], f: [usize; 3]| -> f64 {
                    let mut lo_ = f;
                    if lo_[d] > 0 { lo_[d] -= 1; }
                    0.5 * (arr[g.c(lo_[0].min(n[0] - 1), lo_[1].min(n[1] - 1), lo_[2].min(n[2] - 1))] + arr[g.c(f[0].min(n[0] - 1), f[1].min(n[1] - 1), f[2].min(n[2] - 1))])
                };
                let nuf = nu_at(&nu_cell, [i, j, k]);
                let nuw = nu_at(&nu_wallc, [i, j, k]);
                let mut lap = 0.0;
                for a in 0..3 { for step2 in [-1isize, 1] {
                    let mut q = [i as isize, j as isize, k as isize];
                    q[a] += step2;
                    // A wall across the neighbour (a fixed face of this component one cell over, along
                    // another axis): the wall lies half way, so the ghost value is 2 u_wall − u (no-slip
                    // there, the wall moving at the fixed face's velocity). Along this component's own axis a
                    // fixed face is the wall itself (no flow through it).
                    // Past the domain's edge: a wall side holds the flow along it (ghost −u, the wall half
                    // a cell away); any other side lets it slide (no change across).
                    let (v, w) = if q[a] < 0 || q[a] as usize >= m[a] { (if a != d && side_wall[2 * a + (q[a] >= 0) as usize] { -advd[id] } else { advd[id] }, nuw) } else {
                        let qid = g.f(d, q[0] as usize, q[1] as usize, q[2] as usize);
                        match fk[d][qid] {
                            OUT => (advd[id], nuf),
                            FIXED if a != d => (2.0 * wallv[d][qid] - advd[id], nuw),
                            _ => (advd[qid], 0.5 * (nuf + nu_at(&nu_cell, [q[0] as usize, q[1] as usize, q[2] as usize]))),
                        }
                    };
                    lap += w * (v - advd[id]);
                } }
                let adv = advd[id];
                let vp = [sample_face(&g, 0, &old[0], g.face_pos(d, i, j, k)), sample_face(&g, 1, &old[1], g.face_pos(d, i, j, k)), sample_face(&g, 2, &old[2], g.face_pos(d, i, j, k))];
                let mut c1 = [i, j, k];
                if c1[d] > 0 { c1[d] -= 1; }
                let mut val = adv + dt * lap / (hm * hm);
                if buoyancy {
                    let tf = 0.5 * (temp[g.c(c1[0], c1[1], c1[2])] + temp[g.c(i.min(n[0] - 1), j.min(n[1] - 1), k.min(n[2] - 1))]);
                    val -= dt * gvec[d] * beta * (tf - t_ref);
                }
                // Porous zones: the Darcy–Forchheimer sink, implicit (stable for any permeability).
                let (a, b) = (face_sink[d][id].0 as f64, face_sink[d][id].1 as f64);
                let _ = (cla, clb);
                if a > 0.0 || b > 0.0 { let f = 1.0 + dt * (a + b * geom::norm(vp)); val /= f; pbeta[d][id] = 1.0 / f; }
                next[id] = val;
            } } }
            // Outlet faces: zero gradient from the inside face.
            for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
                let id = g.f(d, i, j, k);
                if fk[d][id] != OUT { continue; }
                let mut q = [i as isize, j as isize, k as isize];
                q[d] += if i == 0 && d == 0 || j == 0 && d == 1 || k == 0 && d == 2 { 1 } else { -1 };
                if q[d] >= 0 && (q[d] as usize) < m[d] { next[id] = next[g.f(d, q[0] as usize, q[1] as usize, q[2] as usize)]; }
            } } }
            vel[d] = next;
        }
        nu_last = nu_cell;
        nu_wall_last = nu_wallc;
        // Projection: −∇²φ = −div u* h² (φ in m²/s · s … scaled), then u −= ∇φ.
        let mut rhs = vec![0.0; np];
        let mut div_max: f64 = 0.0;
        for (q, &c) in fluid_ids.iter().enumerate() {
            let (i, j, k) = cell_ijk(c);
            let div = (vel[0][g.f(0, i + 1, j, k)] - vel[0][g.f(0, i, j, k)]) + (vel[1][g.f(1, i, j + 1, k)] - vel[1][g.f(1, i, j, k)]) + (vel[2][g.f(2, i, j, k + 1)] - vel[2][g.f(2, i, j, k)]);
            rhs[q] = -div * hm;
            div_max = div_max.max(div.abs());
        }
        if porous_run {
            fill_p(&mut pm, Some(&pbeta));
            // (The preconditioner of the changed matrix now and then: β changes little once the flow settles.)
            if step % 25 == 0 { ppre = crate::sparse::precond(&pm, &pcoords, 1); }
        }
        let info = pcg(&pm, &rhs, &mut phi, ppre.as_ref(), 1e-6, 4000, None)?;
        let _ = info;
        for d in 0..3 {
            let m = g.fdims(d);
            for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
                let id = g.f(d, i, j, k);
                if fk[d][id] == FIXED { continue; }
                let mut a = [i as isize, j as isize, k as isize];
                let b = a;
                a[d] -= 1;
                let pa = if g.fluid(a[0], a[1], a[2]) == Some(true) { phi[pidx[g.c(a[0] as usize, a[1] as usize, a[2] as usize)] as usize] } else { 0.0 };
                let pb = if g.fluid(b[0], b[1], b[2]) == Some(true) { phi[pidx[g.c(b[0] as usize, b[1] as usize, b[2] as usize)] as usize] } else { 0.0 };
                // Outlet faces: φ = 0 at the face (ghost = −inside).
                let grad = if fk[d][id] == OUT {
                    if g.fluid(a[0], a[1], a[2]) == Some(true) { (0.0 - pa) * 2.0 } else { (pb - 0.0) * 2.0 }
                } else { pb - pa };
                vel[d][id] -= pbeta[d][id] * grad / hm;
            } } }
        }
        // Species (carried by the projected flow) and the heat of their burning.
        let heat_q = if let Some(sp) = species.as_mut() {
            let mix = rans.as_ref().map(|r| r.mixing_rate());
            Some(sp.step(&g, &vel, dt, hm, unit, nu, &nu_last, mix.as_deref(), rho))
        } else { None };
        // Temperature.
        if let Some((a, pre, src, tfix, tval)) = tsys.as_ref() {
            let mut b = vec![0.0; ncell];
            // Carried by the flow conservatively (energy balances: a heat source's watts leave with the gas).
            let carried = advect_fv(&g, &vel, &fk, &fv, &face_temp, &temp, dt, hm);
            for c in 0..ncell {
                let tadv = carried[c];
                let rc = if g.cell[c] == 0 { rho * cp } else if g.cell[c] == u32::MAX || steady { 0.0 } else { let m = &model.mats[(g.cell[c] - 1) as usize]; m.density * m.specific_heat };
                b[c] = rc / dt * hm * hm * tadv + src[c] + heat_q.as_ref().map_or(0.0, |q| q[c] * hm * hm);
            }
            let mut am = a.clone();
            am.constrain(tfix, tval, &mut b);
            let mut tn = temp.clone();
            pcg(&am, &b, &mut tn, pre.as_ref(), 1e-8, 4000, None)?;
            temp = tn;
        }
        // Convergence: the largest velocity change per step relative to the reference speed.
        let mut change: f64 = 0.0;
        for d in 0..3 { for id in 0..vel[d].len() { change = change.max((vel[d][id] - old[d][id]).abs()); } }
        let res = change / u_ref;
        if step % 10 == 0 || step + 1 == max_steps { history.push(json!({ "step": step + 1, "time": (step + 1) as f64 * dt, "residual": res, "divergence": div_max })); }
        if step % 5 == 0 { ctx.step(0.1 + 0.78 * (step + 1) as f64 / max_steps as f64, "progress.fluid")?; }
        if vel.iter().any(|v| v.iter().any(|x| !x.is_finite())) { return Err("fluid.diverged".into()); }
        if steady { if res < model.setting_f("residualTarget", 1e-4) { quiet += 1; if quiet > 20 { break; } } else { quiet = 0; } }
    }
    if let Some(w) = warm.as_deref_mut() { *w = vel.clone(); }
    // Cell-centred results.
    let mut ux = vec![0.0; ncell];
    let mut uy = vec![0.0; ncell];
    let mut uz = vec![0.0; ncell];
    let mut pr = vec![0.0; ncell];
    for k in 0..n[2] { for j in 0..n[1] { for i in 0..n[0] {
        let c = g.c(i, j, k);
        if g.cell[c] != 0 { continue; }
        ux[c] = 0.5 * (vel[0][g.f(0, i, j, k)] + vel[0][g.f(0, i + 1, j, k)]);
        uy[c] = 0.5 * (vel[1][g.f(1, i, j, k)] + vel[1][g.f(1, i, j + 1, k)]);
        uz[c] = 0.5 * (vel[2][g.f(2, i, j, k)] + vel[2][g.f(2, i, j, k + 1)]);
        // φ = Δt p / ρ (per unit h scaling above: φ_solver = φ / h).
        pr[c] = phi[pidx[c] as usize] * hm * rho / dt / hm;
    } } }
    // Pressure relative to the outlet level; the pressure field is the projection's φ·ρ/Δt.
    let speed: Vec<f64> = (0..ncell).map(|c| (ux[c] * ux[c] + uy[c] * uy[c] + uz[c] * uz[c]).sqrt()).collect();
    let vort: Vec<f64> = (0..ncell).map(|c| {
        if g.cell[c] != 0 { return 0.0; }
        let (i, j, k) = cell_ijk(c);
        let d = |f: &[f64], a: usize| -> f64 {
            let mut p = [i as isize, j as isize, k as isize];
            let mut q = p;
            p[a] -= 1;
            q[a] += 1;
            let get = |x: [isize; 3]| if g.fluid(x[0], x[1], x[2]).is_some() { f[g.c(x[0] as usize, x[1] as usize, x[2] as usize)] } else { f[c] };
            (get(q) - get(p)) / (2.0 * hm)
        };
        let wx = d(&uz, 1) - d(&uy, 2);
        let wy = d(&ux, 2) - d(&uz, 0);
        let wz = d(&uy, 0) - d(&ux, 1);
        (wx * wx + wy * wy + wz * wz).sqrt()
    }).collect();
    // Forces on bodies: pressure and wall shear over the fluid–solid cell faces.
    // Each body's mean pressure on its wetted faces: taken off before the pressure forces. On a closed
    // surface a uniform pressure gives no force or moment anyway; a body against the walls of an internal
    // flow has an open wetted surface, where the pressure's arbitrary level would give a false moment.
    let mut p_level = vec![0.0; model.bodies.len()];
    {
        let mut cnt = vec![0.0; model.bodies.len()];
        for c in 0..ncell {
            let b = g.cell[c];
            if b == 0 || b == u32::MAX { continue; }
            let (i, j, k) = cell_ijk(c);
            for d in 0..3 { for step in [-1isize, 1] {
                let mut q = [i as isize, j as isize, k as isize];
                q[d] += step;
                if g.fluid(q[0], q[1], q[2]) != Some(true) { continue; }
                p_level[(b - 1) as usize] += pr[g.c(q[0] as usize, q[1] as usize, q[2] as usize)];
                cnt[(b - 1) as usize] += 1.0;
            } }
        }
        for (l, c) in p_level.iter_mut().zip(&cnt) { if *c > 0.0 { *l /= c; } }
    }
    let mut forces = vec![[0.0; 3]; model.bodies.len()];
    let mut torques = vec![[0.0; 3]; model.bodies.len()];
    // Torques about the first rotating zone's centre (else the origin).
    let t_origin = rz.first().map(|z| z.origin).unwrap_or([0.0; 3]);
    let mut heat = vec![0.0; model.bodies.len()];
    for c in 0..ncell {
        let b = g.cell[c];
        if b == 0 || b == u32::MAX { continue; }
        let (i, j, k) = cell_ijk(c);
        for d in 0..3 { for step in [-1isize, 1] {
            let mut q = [i as isize, j as isize, k as isize];
            q[d] += step;
            if g.fluid(q[0], q[1], q[2]) != Some(true) { continue; }
            let nb = g.c(q[0] as usize, q[1] as usize, q[2] as usize);
            let area = hm * hm;
            // Outward normal of the body face: towards the fluid cell.
            let mut nrm = [0.0; 3];
            nrm[d] = step as f64;
            let mut df = [0.0; 3];
            for a in 0..3 { df[a] -= (pr[nb] - p_level[(b - 1) as usize]) * nrm[a] * area; }
            // Shear: μ (u − u_wall)_tangential / (h/2), acting along the flow (a turning wall moves).
            // The face between the body cell and the fluid (the wall) and its velocity.
            let mut arm = g.centre(q[0] as usize, q[1] as usize, q[2] as usize);
            arm[d] -= 0.5 * h * step as f64;
            for a in 0..3 { forces[(b - 1) as usize][a] += df[a]; }
            let t = geom::cross(geom::scale(geom::sub(arm, t_origin), unit), df);
            for a in 0..3 { torques[(b - 1) as usize][a] += t[a]; }
            if thermal { let kb = model.mats[(b - 1) as usize].conductivity.max(1e-6); let kk = 2.0 * kb * kf / (kb + kf); heat[(b - 1) as usize] += kk * (temp[c] - temp[nb]) / hm * area; }
        } }
    }
    // Shear: exactly the viscous flux the momentum step puts through the walls — between each open face
    // and the wall across from it (a fixed face of the same component one cell over along another
    // axis), μ (u − u_wall) / (h/2) on the h² between them. (So drag and torque balance the flow's own
    // momentum; a shear guessed on the cells' steps would not.)
    for d in 0..3 {
        let m = g.fdims(d);
        for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
            let id = g.f(d, i, j, k);
            if fk[d][id] != OPEN { continue; }
            for a in 0..3 { if a == d { continue; } for step in [-1isize, 1] {
                let mut q = [i as isize, j as isize, k as isize];
                q[a] += step;
                if q[a] < 0 || q[a] as usize >= m[a] { continue; }
                let qid = g.f(d, q[0] as usize, q[1] as usize, q[2] as usize);
                if fk[d][qid] != FIXED { continue; }
                // The body behind the wall: a cell next to the ghost face along d.
                let mut cb = [q[0], q[1], q[2]];
                let mut owner = u32::MAX;
                for back in [0isize, -1] {
                    cb[d] = [q[0], q[1], q[2]][d] + back;
                    if cb[d] < 0 || cb[d] as usize >= n[d] { continue; }
                    let cv = g.cell[g.c(cb[0] as usize, cb[1] as usize, cb[2] as usize)];
                    if cv != 0 && cv != u32::MAX { owner = cv - 1; break; }
                }
                if owner == u32::MAX { continue; }
                // (The viscosity the momentum step used on this face: μ, or with turbulence the eddy or
                // wall-function value.)
                let mut c1 = [i, j, k];
                if c1[d] > 0 { c1[d] -= 1; }
                let nuf = 0.5 * (nu_wall_last[g.c(c1[0].min(n[0] - 1), c1[1].min(n[1] - 1), c1[2].min(n[2] - 1))] + nu_wall_last[g.c(i.min(n[0] - 1), j.min(n[1] - 1), k.min(n[2] - 1))]);
                let fd = rho * nuf * (vel[d][id] - wallv[d][qid]) / (0.5 * hm) * hm * hm;
                let mut df = [0.0; 3];
                df[d] = fd;
                forces[owner as usize][d] += fd;
                let mut arm = g.face_pos(d, i, j, k);
                arm[a] += 0.5 * h * step as f64;
                let t = geom::cross(geom::scale(geom::sub(arm, t_origin), unit), df);
                for c3 in 0..3 { torques[owner as usize][c3] += t[c3]; }
            } }
        } } }
    }
    let flow_dir = geom::normalize(if geom::norm(inlet_v) > 0.0 { inlet_v } else { [1.0, 0.0, 0.0] });
    let a_ref = s.get("referenceArea").and_then(|v| v.as_f64()).filter(|a| *a > 0.0).map(|a| a * unit * unit);
    let qdyn = 0.5 * rho * u_ref * u_ref;
    let body_forces: Vec<Value> = model.bodies.iter().enumerate().filter(|(bi, _)| Some(*bi) != fluid_body && !pz.iter().any(|z| z.body == *bi) && !rz.iter().any(|z| z.body == *bi)).map(|(bi, b)| {
        let f = forces[bi];
        // Frontal area: the body's projection across the flow (from its cells).
        let mut proj = std::collections::HashSet::new();
        let dmain = (0..3).max_by(|&a, &c| flow_dir[a].abs().partial_cmp(&flow_dir[c].abs()).unwrap()).unwrap();
        for c in 0..ncell { if g.cell[c] == bi as u32 + 1 { let (i, j, k) = cell_ijk(c); let mut key = [i, j, k]; key[dmain] = 0; proj.insert(key); } }
        let area = a_ref.unwrap_or(proj.len() as f64 * hm * hm);
        let drag = geom::dot(f, flow_dir);
        let lift_v = geom::sub(f, geom::scale(flow_dir, drag));
        // The torque about the rotating zone's axis (or the moment's size without one).
        let axial = rz.first().map(|z| geom::dot(torques[bi], geom::normalize(z.omega))).unwrap_or_else(|| geom::norm(torques[bi]));
        json!({ "body": b.id, "force": f, "drag": drag, "lift": geom::norm(lift_v), "cd": if area > 0.0 { drag / (qdyn * area) } else { 0.0 }, "cl": if area > 0.0 { geom::norm(lift_v) / (qdyn * area) } else { 0.0 }, "area": area, "heat": heat[bi], "torque": torques[bi], "axialTorque": axial })
    }).collect();
    // Porous zones: the pressure drop between the fluid entering and leaving each (flux-weighted means
    // of the cells next to it), the flow through it and the resistance force.
    let porous_out: Vec<Value> = pz.iter().enumerate().map(|(zi, z)| {
        let (mut pin, mut win, mut pout, mut wout, mut force) = (0.0, 0.0, 0.0, 0.0, [0.0; 3]);
        for c in 0..ncell {
            if porous_of[c] != zi as u32 { continue; }
            let (i, j, k) = cell_ijk(c);
            let u = [ux[c], uy[c], uz[c]];
            let f = rho * (sink_a[c] + sink_b[c] * geom::norm(u)) * hm.powi(3);
            for a in 0..3 { force[a] += f * u[a]; }
            for d in 0..3 { for step in [-1isize, 1] {
                let mut q = [i as isize, j as isize, k as isize];
                q[d] += step;
                if g.fluid(q[0], q[1], q[2]) != Some(true) { continue; }
                let nb = g.c(q[0] as usize, q[1] as usize, q[2] as usize);
                if porous_of[nb] == zi as u32 { continue; }
                let mut fi = [i, j, k];
                if step == 1 { fi[d] += 1; }
                // Velocity through the face, positive leaving the zone.
                let un = vel[d][g.f(d, fi[0], fi[1], fi[2])] * step as f64;
                if un < 0.0 { pin += pr[nb] * -un; win += -un; } else { pout += pr[nb] * un; wout += un; }
            } }
        }
        let dp = if win > 0.0 && wout > 0.0 { pin / win - pout / wout } else { 0.0 };
        json!({ "body": model.bodies[z.body].id, "pressureDrop": dp, "flow": win * hm * hm, "force": force })
    }).collect();
    // Flow through the outlet and inlet faces.
    let (mut q_in, mut q_out) = (0.0, 0.0);
    // Signed: positive when leaving the fluid through the face.
    for d in 0..3 { let m = g.fdims(d); for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
        let id = g.f(d, i, j, k);
        if !(fk[d][id] == OUT || (fk[d][id] == FIXED && fv[d][id] != 0.0)) { continue; }
        let mut a = [i as isize, j as isize, k as isize];
        a[d] -= 1;
        let lower_fluid = g.fluid(a[0], a[1], a[2]) == Some(true);
        let outward = if lower_fluid { vel[d][id] } else { -vel[d][id] } * hm * hm;
        if fk[d][id] == OUT { q_out += outward; } else { q_in -= outward; }
    } } } }
    let p_in = {
        let mut acc = (0.0, 0.0);
        for d in 0..3 { let m = g.fdims(d); for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
            let id = g.f(d, i, j, k);
            if fk[d][id] == FIXED && fv[d][id] != 0.0 {
                let mut a = [i as isize, j as isize, k as isize];
                let b = a;
                a[d] -= 1;
                for x in [a, b] { if g.fluid(x[0], x[1], x[2]) == Some(true) { acc.0 += pr[g.c(x[0] as usize, x[1] as usize, x[2] as usize)]; acc.1 += 1.0; } }
            }
        } } } }
        if acc.1 > 0.0 { acc.0 / acc.1 } else { 0.0 }
    };
    // Streamlines from the inlet (or through the domain centre plane).
    let lines = streamlines(&g, &vel, &fk, &fv, unit, model.setting_u("streamlines", 12).clamp(2, 40));
    // Particles carried by the flow (one way: they do not change it).
    let particles = if model.setting_b("particles", false) {
        let spec = ParticleSpec {
            count: model.setting_u("particleCount", 60).clamp(1, 2000),
            diameter: model.setting_f("particleDiameter", 0.1).max(1e-9) * unit,
            density: model.setting_f("particleDensity", 1000.0).max(1e-6),
            gravity: gvec,
            max_time: model.setting_f("particleTime", 0.0),
        };
        // Where a point is in a wall: outside the fluid body (internal flow) or inside a solid (not a zone).
        let solid_at = |p: V3| -> Option<usize> {
            if let Some(fb) = fluid_body { if solids[fb].sdf(p) > 0.0 { return Some(fb); } }
            (0..solids.len()).find(|&bi| Some(bi) != fluid_body && !pz.iter().any(|z| z.body == bi) && !rz.iter().any(|z| z.body == bi) && solids[bi].inside(p))
        };
        Some(track_particles(&g, &vel, &fk, &fv, unit, rho, mu, u_ref, &spec, model, &solid_at))
    } else { None };
    // Surface values on the body mesh (pressure, temperature) by sampling the nearest fluid cells.
    let nc = model.mesh.ncorner;
    let at = |i: usize| moved.as_ref().map(|m| m.node(i)).unwrap_or(model.mesh.nodes[i]);
    let psurf: Vec<f64> = (0..nc).map(|i| sample_cell(&g, &pr, at(i), true)).collect();
    let tsurf: Vec<f64> = (0..nc).map(|i| sample_cell(&g, &temp, at(i), false)).collect();
    let cells_u32: Vec<u32> = g.cell.iter().map(|c| if *c == u32::MAX { 0xFFFF } else { *c }).collect();
    let mut fields = serde_json::Map::new();
    fields.insert("speed".into(), out.f32s(&speed));
    fields.insert("ux".into(), out.f32s(&ux));
    fields.insert("uy".into(), out.f32s(&uy));
    fields.insert("uz".into(), out.f32s(&uz));
    fields.insert("pressure".into(), out.f32s(&pr));
    fields.insert("vorticity".into(), out.f32s(&vort));
    if thermal { fields.insert("temperature".into(), out.f32s(&temp)); }
    // Turbulence: eddy viscosity over molecular (any turbulent run), k, ε and the wall cells' y⁺ (two-
    // equation models), with the y⁺ range of the walls (wall functions want 30–300).
    let mut turb_json = Value::Null;
    if turbulent || rans.is_some() {
        let ratio: Vec<f64> = (0..ncell).map(|c| if g.cell[c] == 0 { (nu_last[c] / nu - 1.0).max(0.0) } else { 0.0 }).collect();
        fields.insert("eddyViscosity".into(), out.f32s(&ratio));
    }
    if let Some(r) = rans.as_ref() {
        let fl = |v: &[f64]| -> Vec<f64> { (0..ncell).map(|c| if g.cell[c] == 0 { v[c] } else { 0.0 }).collect() };
        fields.insert("turbulentEnergy".into(), out.f32s(&fl(&r.k)));
        fields.insert("dissipation".into(), out.f32s(&fl(&r.epsilon())));
        fields.insert("yPlus".into(), out.f32s(&r.yplus));
        let wall: Vec<f64> = r.yplus.iter().cloned().filter(|y| *y > 0.0).collect();
        let mean = if wall.is_empty() { 0.0 } else { wall.iter().sum::<f64>() / wall.len() as f64 };
        turb_json = json!({ "model": r.kind.name(), "yPlusMin": wall.iter().cloned().fold(f64::INFINITY, f64::min).min(1e30), "yPlusMax": wall.iter().cloned().fold(0.0, f64::max), "yPlusMean": mean,
            "maxEnergy": r.k.iter().cloned().fold(0.0, f64::max) });
    } else if turbulent {
        turb_json = json!({ "model": "les" });
    }
    let mut species_json = Value::Null;
    if let Some(sp) = species.as_ref() {
        let fl = |v: &[f64]| -> Vec<f64> { (0..ncell).map(|c| if g.cell[c] == 0 { v[c] } else { 0.0 }).collect() };
        fields.insert("fuel".into(), out.f32s(&fl(&sp.fuel)));
        fields.insert("oxygen".into(), out.f32s(&fl(&sp.ox)));
        fields.insert("products".into(), out.f32s(&fl(&sp.prod)));
        if sp.combustion { fields.insert("reaction".into(), out.f32s(&sp.rate)); }
        // The fuel coming in through the inlets (kg/s), from the inflow faces' fractions.
        let mut fuel_in = 0.0;
        for d in 0..3 { for id in 0..fk[d].len() { if fk[d][id] == FIXED && fv[d][id] != 0.0 && face_fuel[d][id].is_finite() { fuel_in += rho * fv[d][id].abs() * hm * hm * face_fuel[d][id]; } } }
        species_json = json!({ "fuel": model.setting_s("fuel", "methane"), "combustion": sp.combustion, "burned": sp.burned, "heatRelease": sp.heat, "fuelIn": fuel_in,
            "efficiency": if fuel_in > 0.0 { (sp.burned / fuel_in).min(1.0) } else { 0.0 }, "maxFuel": sp.fuel.iter().cloned().fold(0.0, f64::max) });
    }
    let cells_ref = out.u32s(&cells_u32);
    let ps = out.f32s(&psurf);
    let ts = out.f32s(&tsurf);
    let line_pts = out.f32s(&lines.0);
    let line_speed = out.f32s(&lines.1);
    let line_off = out.u32s(&lines.2);
    let fluid_speed_max = speed.iter().cloned().fold(0.0, f64::max);
    let particles_json = particles.map(|p| p.to_json(out));
    out.set("fluid", json!({
        "dims": n, "origin": lo, "cellSize": h, "cells": cells_ref, "fields": Value::Object(fields),
        "steps": steps_done, "timeStep": dt, "history": history, "forces": body_forces,
        "inflow": q_in * rho, "outflow": q_out * rho, "inletPressure": p_in, "pressureDrop": p_in,
        "reference": { "speed": u_ref, "density": rho, "viscosity": mu, "reynolds": rho * u_ref * size * unit / mu },
        "streamlines": { "points": line_pts, "speed": line_speed, "offsets": line_off },
        "particles": particles_json,
        "max": { "speed": fluid_speed_max, "temperature": temp.iter().cloned().fold(f64::NEG_INFINITY, f64::max), "pressure": pr.iter().cloned().fold(f64::NEG_INFINITY, f64::max) },
        "min": { "pressure": pr.iter().cloned().fold(f64::INFINITY, f64::min), "temperature": temp.iter().cloned().fold(f64::INFINITY, f64::min) },
        "turbulent": turbulent || rans.is_some(), "turbulence": turb_json, "species": species_json, "thermal": thermal, "porous": porous_out, "rotating": !rz.is_empty(),
    }));
    out.set("result", json!({ "fields": { "pressure": ps, "temperature": ts }, "max": { "pressure": psurf.iter().cloned().fold(f64::NEG_INFINITY, f64::max) } }));
    Ok(psurf)
}

/// Particles carried by the flow.
pub(crate) struct ParticleSpec {
    pub(crate) count: usize,
    /// Diameter (m) and density (kg/m³).
    pub(crate) diameter: f64,
    pub(crate) density: f64,
    pub(crate) gravity: V3,
    /// Longest time followed (s); 0: ten times the time the flow takes through the domain.
    pub(crate) max_time: f64,
}

/// Particle paths and where they ended.
pub(crate) struct Particles {
    points: Vec<f64>,
    speed: Vec<f64>,
    time: Vec<f64>,
    offsets: Vec<u32>,
    /// 0 left through an outlet or an open side, 1 stopped on a wall or a body, 2 still in the flow.
    fate: Vec<u32>,
    residence: Vec<f64>,
    /// Particles stopped on each body.
    on_body: Vec<usize>,
}

impl Particles {
    fn to_json(&self, out: &mut Out) -> Value {
        let n = self.fate.len().max(1) as f64;
        let count = |f: u32| self.fate.iter().filter(|x| **x == f).count();
        let left: Vec<f64> = self.fate.iter().zip(&self.residence).filter(|(f, _)| **f == 0).map(|(_, t)| *t).collect();
        json!({
            "points": out.f32s(&self.points), "speed": out.f32s(&self.speed), "time": out.f32s(&self.time), "offsets": out.u32s(&self.offsets),
            "fate": out.u32s(&self.fate), "residence": out.f32s(&self.residence),
            "escaped": count(0) as f64 / n, "deposited": count(1) as f64 / n, "suspended": count(2) as f64 / n,
            "meanResidence": if left.is_empty() { 0.0 } else { left.iter().sum::<f64>() / left.len() as f64 },
            "onBody": self.on_body,
        })
    }
}

/// Follows particles from the inlets through the steady flow: drag (Schiller–Naumann, relaxation time
/// τ = ρp d² / (18 μ f), f = 1 + 0.15 Re^0.687) towards the fluid's velocity, gravity less buoyancy.
/// Each step solves dv/dt = (u − v)/τ + g′ exactly over the step (stable however small τ is).
#[allow(clippy::too_many_arguments)]
pub(crate) fn track_particles(g: &Grid, vel: &[Vec<f64>], fk: &[Vec<u8>], fv: &[Vec<f64>], unit: f64, rho: f64, mu: f64, u_ref: f64, spec: &ParticleSpec, model: &Model, solid_at: &dyn Fn(V3) -> Option<usize>) -> Particles {
    // Start points: the inlet faces, spread like the streamlines' seeds.
    let mut starts: Vec<(V3, usize)> = Vec::new();
    for d in 0..3 {
        let m = g.fdims(d);
        for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
            let id = g.f(d, i, j, k);
            if fk[d][id] == FIXED && fv[d][id] != 0.0 {
                let mut a = [i as isize, j as isize, k as isize];
                a[d] -= 1;
                // Half a cell into the fluid.
                let mut p = g.face_pos(d, i, j, k);
                p[d] += if g.fluid(a[0], a[1], a[2]) == Some(true) { -0.5 * g.h } else { 0.5 * g.h };
                starts.push((p, d));
            }
        } } }
    }
    // The requested number of particles, spread evenly over the inlet faces: each face gets its share,
    // placed over the face by a low-discrepancy (R2) sequence so a coarse inlet still releases them all.
    // A staircase cell can stick out of the real geometry: points outside it (in a wall) are skipped.
    let nf = starts.len();
    let mut seeds: Vec<V3> = Vec::new();
    let tries = if nf == 0 { 0 } else { 20 * spec.count };
    for q in 0..tries {
        if seeds.len() >= spec.count { break; }
        let (mut p, d) = starts[(q % spec.count) * nf / spec.count.max(1)];
        let (a1, a2) = (0.754_877_666_246_692_7, 0.569_840_290_998_053_3);
        let (u, w) = (((q as f64 + 0.5) * a1).fract() - 0.5, ((q as f64 + 0.5) * a2).fract() - 0.5);
        p[(d + 1) % 3] += 0.9 * u * g.h;
        p[(d + 2) % 3] += 0.9 * w * g.h;
        if solid_at(p).is_none() { seeds.push(p); }
    }
    let starts = seeds;
    let hi = [g.lo[0] + g.n[0] as f64 * g.h, g.lo[1] + g.n[1] as f64 * g.h, g.lo[2] + g.n[2] as f64 * g.h];
    let span = (0..3).map(|k| hi[k] - g.lo[k]).fold(0.0, f64::max) * unit;
    let t_end = if spec.max_time > 0.0 { spec.max_time } else { 10.0 * span / u_ref.max(1e-6) };
    let tau0 = spec.density * spec.diameter * spec.diameter / (18.0 * mu);
    let gp = geom::scale(spec.gravity, 1.0 - rho / spec.density);
    let vat = |p: V3| [sample_face(g, 0, &vel[0], p), sample_face(g, 1, &vel[1], p), sample_face(g, 2, &vel[2], p)];
    let mut out = Particles { points: Vec::new(), speed: Vec::new(), time: Vec::new(), offsets: vec![0], fate: Vec::new(), residence: Vec::new(), on_body: vec![0; model.bodies.len()] };
    for s0 in starts {
        let mut p = s0;
        let mut v = vat(p);
        let mut t = 0.0;
        let mut fate = 2u32;
        let mut kept = 0usize;
        let mut step = 0usize;
        let cell_of = |p: V3| [((p[0] - g.lo[0]) / g.h).floor() as isize, ((p[1] - g.lo[1]) / g.h).floor() as isize, ((p[2] - g.lo[2]) / g.h).floor() as isize];
        let mut pc = cell_of(p);
        let mut through_open = false;
        let record = |out: &mut Particles, p: V3, v: V3, t: f64| { out.points.extend_from_slice(&p); out.speed.push(geom::norm(v)); out.time.push(t); };
        record(&mut out, p, v, t);
        while t < t_end && step < 200_000 {
            step += 1;
            let u = vat(p);
            let rel = geom::norm(geom::sub(u, v));
            let re = rho * rel * spec.diameter / mu;
            let tau = tau0 / (1.0 + 0.15 * re.powf(0.687));
            // A step of at most a third of a cell (and a few relaxation times: the exact update keeps it stable).
            let speed = geom::norm(v).max(geom::norm(u)).max(1e-9);
            let dt = (0.3 * g.h * unit / speed).min(t_end - t).max(1e-12);
            let e = (-dt / tau).exp();
            let target = geom::add(u, geom::scale(gp, tau));
            let v_new = geom::add(target, geom::scale(geom::sub(v, target), e));
            // Position: the exact integral of the velocity over the step.
            let disp = geom::add(geom::scale(target, dt), geom::scale(geom::sub(v, target), tau * (1.0 - e)));
            p = geom::add(p, geom::scale(disp, 1.0 / unit));
            v = v_new;
            t += dt;
            if (0..3).any(|k| p[k] < g.lo[k] || p[k] > hi[k]) { fate = 0; break; }
            let ci = cell_of(p);
            // Crossing an open face (outlet, opening) into a cell that is not fluid: it left the domain.
            let crossed_open = (0..3).any(|d| {
                if ci[d] == pc[d] || pc.iter().any(|&x| x < 0) { return false; }
                let mut f = [pc[0] as usize, pc[1] as usize, pc[2] as usize];
                f[d] = ci[d].max(pc[d]) as usize;
                let m = g.fdims(d);
                f[0] < m[0] && f[1] < m[1] && f[2] < m[2] && fk[d][g.f(d, f[0], f[1], f[2])] != FIXED
            });
            // The real geometry: a particle in a wall stopped on it, unless it is on its way out through an
            // open face of its cell (the outlet plane need not match the cell faces).
            if g.fluid(ci[0], ci[1], ci[2]) == Some(true) {
                if let Some(bi) = solid_at(p) {
                    let leaving = (0..3).any(|d| (0..2).any(|side| {
                        if v[d] == 0.0 || (side == 1) != (v[d] > 0.0) { return false; }
                        let mut f = [ci[0] as usize, ci[1] as usize, ci[2] as usize];
                        f[d] += side;
                        fk[d][g.f(d, f[0], f[1], f[2])] != FIXED
                    }));
                    if !leaving {
                        if bi < out.on_body.len() { out.on_body[bi] += 1; }
                        fate = 1;
                        break;
                    }
                }
            }
            match g.fluid(ci[0], ci[1], ci[2]) {
                Some(true) => { pc = ci; }
                Some(false) | None if crossed_open => { fate = 0; through_open = true; break; }
                Some(false) => {
                    let cv = g.cell[g.c(ci[0] as usize, ci[1] as usize, ci[2] as usize)];
                    if cv != u32::MAX && (cv as usize) <= out.on_body.len() { out.on_body[(cv - 1) as usize] += 1; }
                    fate = 1;
                    break;
                }
                None => { fate = 0; break; }
            }
            // Leaving through an outlet face: the cell next to the domain side or a picked outlet.
            if step % 3 == 0 { kept += 1; if kept % 2 == 0 || kept < 400 { record(&mut out, p, v, t); } }
            if out.speed.len() - *out.offsets.last().unwrap() as usize > 400 { break; }
        }
        record(&mut out, p, v, t);
        out.offsets.push(out.speed.len() as u32);
        // A particle that left at a wall-side of an internal flow (no outlet there) stopped on it.
        if fate == 0 && !through_open {
            let nearest = (0..3).flat_map(|d| [(d, 0usize), (d, 1)]).min_by(|a, b| {
                let da = if a.1 == 0 { p[a.0] - g.lo[a.0] } else { hi[a.0] - p[a.0] };
                let db = if b.1 == 0 { p[b.0] - g.lo[b.0] } else { hi[b.0] - p[b.0] };
                da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
            });
            if let Some((d, side)) = nearest {
                // An open side (outlet / opening) lets it out; a wall side stops it.
                let ci = [((p[0] - g.lo[0]) / g.h).floor().clamp(0.0, (g.n[0] - 1) as f64) as usize, ((p[1] - g.lo[1]) / g.h).floor().clamp(0.0, (g.n[1] - 1) as f64) as usize, ((p[2] - g.lo[2]) / g.h).floor().clamp(0.0, (g.n[2] - 1) as f64) as usize];
                let mut fi = ci;
                if side == 1 { fi[d] = g.n[d]; } else { fi[d] = 0; }
                let id = g.f(d, fi[0], fi[1], fi[2]);
                if fk[d][id] == FIXED && fv[d][id] == 0.0 { fate = 1; }
            }
        }
        out.fate.push(fate);
        out.residence.push(t);
    }
    out
}

pub(crate) fn point_tri(p: V3, t: &[V3; 3]) -> f64 {
    // Distance to the triangle's plane within its bounding box (enough to tell faces apart).
    let n = geom::normalize(geom::cross(geom::sub(t[1], t[0]), geom::sub(t[2], t[0])));
    let d = geom::dot(geom::sub(p, t[0]), n).abs();
    let q = geom::sub(p, geom::scale(n, geom::dot(geom::sub(p, t[0]), n)));
    let inside = (0..3).all(|i| { let a = t[i]; let b = t[(i + 1) % 3]; geom::dot(geom::cross(geom::sub(b, a), geom::sub(q, a)), n) >= -1e-9 * geom::norm(geom::sub(b, a)).powi(2) });
    if inside { d } else { f64::INFINITY }
}

/// RK2 streamlines seeded on the inlet faces (or the upstream plane): (points xyz, speed, offsets).
pub(crate) fn streamlines(g: &Grid, vel: &[Vec<f64>], fk: &[Vec<u8>], fv: &[Vec<f64>], unit: f64, seeds: usize) -> (Vec<f64>, Vec<f64>, Vec<u32>) {
    let mut starts: Vec<V3> = Vec::new();
    for d in 0..3 {
        let m = g.fdims(d);
        for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
            let id = g.f(d, i, j, k);
            if fk[d][id] == FIXED && fv[d][id] != 0.0 { starts.push(g.face_pos(d, i, j, k)); }
        } } }
    }
    let target = seeds * seeds;
    let stride = (starts.len() / target.max(1)).max(1);
    let starts: Vec<V3> = starts.into_iter().step_by(stride).take(target).collect();
    let (mut pts, mut sp, mut off) = (Vec::new(), Vec::new(), vec![0u32]);
    let hi = [g.lo[0] + g.n[0] as f64 * g.h, g.lo[1] + g.n[1] as f64 * g.h, g.lo[2] + g.n[2] as f64 * g.h];
    let vat = |p: V3| [sample_face(g, 0, &vel[0], p), sample_face(g, 1, &vel[1], p), sample_face(g, 2, &vel[2], p)];
    for s0 in starts {
        let mut p = s0;
        // Step half a cell inwards.
        let v0 = vat(p);
        let vm = geom::norm(v0).max(1e-12);
        p = geom::add(p, geom::scale(v0, 0.5 * g.h / vm));
        for _ in 0..4000 {
            if (0..3).any(|k| p[k] < g.lo[k] || p[k] > hi[k]) { break; }
            let ci = [((p[0] - g.lo[0]) / g.h) as isize, ((p[1] - g.lo[1]) / g.h) as isize, ((p[2] - g.lo[2]) / g.h) as isize];
            if g.fluid(ci[0], ci[1], ci[2]) != Some(true) { break; }
            let v = vat(p);
            let speed = geom::norm(v);
            if speed < 1e-6 { break; }
            pts.extend_from_slice(&p);
            sp.push(speed);
            let dt = 0.5 * g.h / speed;
            let mid = geom::add(p, geom::scale(v, 0.5 * dt));
            let v2 = vat(mid);
            p = geom::add(p, geom::scale(v2, dt));
        }
        let _ = unit;
        off.push((sp.len()) as u32);
    }
    (pts, sp, off)
}

#[cfg(test)]
mod tests {
    use crate::out::decode;
    use crate::run_job_json;

    #[test]
    fn flow_around_a_cube_has_drag() {
        let job = r#"{ "analysis": "fluid", "unit": 0.001,
          "bodies": [{ "id": "cube", "material": "steel", "shape": { "type": "box", "size": [40, 40, 40] } }],
          "mesh": { "size": 10 },
          "settings": { "inletVelocity": [2, 0, 0], "cellSize": 8, "maxSteps": 300, "turbulence": "turbulent" } }"#;
        let (v, _) = decode(&run_job_json(job, &mut |_, _| true).unwrap()).unwrap();
        let f = &v["fluid"]["forces"][0];
        let cd = f["cd"].as_f64().unwrap();
        assert!(cd > 0.3 && cd < 3.0, "cd {cd}");
        let qin = v["fluid"]["inflow"].as_f64().unwrap();
        let qout = v["fluid"]["outflow"].as_f64().unwrap();
        assert!((qin - qout).abs() / qin < 0.02, "mass {qin} {qout}");
    }

    #[test]
    fn heated_block_warms_the_air() {
        let job = r#"{ "analysis": "fluid", "unit": 0.001,
          "bodies": [{ "id": "chip", "material": "aluminum", "shape": { "type": "box", "size": [30, 30, 10] } }],
          "mesh": { "size": 10 },
          "bcs": [ { "type": "heatPower", "bodies": ["chip"], "value": 5 } ],
          "settings": { "inletVelocity": [1, 0, 0], "cellSize": 6, "maxSteps": 250, "thermal": true, "buoyancy": false } }"#;
        let (v, _) = decode(&run_job_json(job, &mut |_, _| true).unwrap()).unwrap();
        let tmax = v["fluid"]["max"]["temperature"].as_f64().unwrap();
        assert!(tmax > 23.0, "tmax {tmax}");
    }

    #[test]
    fn a_porous_plug_drops_the_darcy_forchheimer_pressure() {
        // A square duct (air) with a 20 mm porous plug: Δp = (μ/K) U L + ½ ρ C₂ U² L.
        let job = r#"{ "analysis": "fluid", "unit": 0.001,
          "bodies": [{ "id": "duct", "material": "air", "shape": { "type": "box", "size": [160, 20, 20] } },
                     { "id": "plug", "material": "air", "shape": { "type": "box", "size": [20, 20, 20] } }],
          "mesh": { "size": 10 },
          "bcs": [ { "type": "inlet", "speed": 0.1, "faces": [{ "body": "duct", "c": [-80, 0, 0], "n": [-1, 0, 0], "a": 400 }] },
                     { "type": "outlet", "faces": [{ "body": "duct", "c": [80, 0, 0], "n": [1, 0, 0], "a": 400 }] },
                     { "type": "porous", "bodies": ["plug"], "permeability": 1e-8, "inertial": 2000 } ],
          "settings": { "flowType": "internal", "fluidBody": "duct", "fluid": "air", "cellSize": 2.5, "maxSteps": 3000, "turbulence": "laminar" } }"#;
        let (v, _) = decode(&run_job_json(job, &mut |_, _| true).unwrap()).unwrap();
        let z = &v["fluid"]["porous"][0];
        let dp = z["pressureDrop"].as_f64().unwrap();
        // All the inflow passes through the plug (the grid's cross-section is the duct's to a cell).
        let q = z["flow"].as_f64().unwrap();
        let qin = v["fluid"]["inflow"].as_f64().unwrap() / 1.225;
        assert!((q - qin).abs() < 0.02 * qin, "flow {q} vs {qin}");
        let (mu, rho, u, l) = (1.81e-5, 1.225, 0.1, 0.02);
        let expect = mu / 1e-8 * u * l + 0.5 * rho * 2000.0 * u * u * l;
        assert!((dp - expect).abs() < 0.1 * expect, "Δp {dp} vs {expect}");
    }

    #[test]
    fn a_rotating_zone_turns_the_fluid_like_couette_flow() {
        // An inner cylinder turning slowly (2 rpm, Re ≈ 6) inside a fixed outer one (air): the swirl
        // falls from the rotor's speed to zero at the outer wall like u_θ = A r + B / r, and the torque on
        // the rotor is 4π μ ω r₁² r₂² L / (r₂² − r₁²). On a 2.5 mm grid (8 cells across the gap) the
        // stepped walls cost some swirl in the bulk; the torque and the speed next to the rotor hold.
        let job = r#"{ "analysis": "fluid", "unit": 0.001,
          "bodies": [{ "id": "rotor", "material": "steel", "shape": { "type": "cylinder", "radius": 20, "height": 80 } },
                     { "id": "gap", "material": "air", "shape": { "type": "cylinder", "radius": 40, "height": 80 } },
                     { "id": "zone", "material": "air", "shape": { "type": "cylinder", "radius": 28, "height": 90 } }],
          "mesh": { "size": 10 },
          "bcs": [ { "type": "rotatingZone", "bodies": ["zone"], "rpm": 2, "axis": [0, 0, 1], "origin": [0, 0, 0] } ],
          "settings": { "flowType": "internal", "fluidBody": "gap", "fluid": "air", "cellSize": 2.5, "maxCells": 200000, "maxSteps": 700, "turbulence": "laminar", "residualTarget": 1e-9 } }"#;
        let (v, blobs) = decode(&run_job_json(job, &mut |_, _| true).unwrap()).unwrap();
        let f = &v["fluid"];
        let w = 2.0 * std::f64::consts::PI / 30.0;
        let (r1, r2) = (0.02, 0.04);
        let a = -w * r1 * r1 / (r2 * r2 - r1 * r1);
        let b = w * r1 * r1 * r2 * r2 / (r2 * r2 - r1 * r1);
        let dims: Vec<usize> = f["dims"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as usize).collect();
        let lo: Vec<f64> = f["origin"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let hc = f["cellSize"].as_f64().unwrap();
        let uy = crate::out::read_f32(&blobs, &f["fields"]["uy"]);
        let j = ((0.0 - lo[1]) / hc).floor() as usize;
        let k = ((0.0 - lo[2]) / hc).floor() as usize;
        // The swirl along +x and −x at mid-height (r from the axis, the azimuthal speed).
        let side = |sign: f64| -> Vec<(f64, f64)> {
            (0..dims[0]).filter_map(|i| {
                let x = lo[0] + (i as f64 + 0.5) * hc;
                let y = lo[1] + (j as f64 + 0.5) * hc;
                let r = (x * x + y * y).sqrt() * 1e-3;
                (x * sign > 0.0 && r > r1 && r < r2).then(|| (r, uy[(k * dims[1] + j) * dims[0] + i] as f64 * sign))
            }).collect()
        };
        let (pos, mut neg) = (side(1.0), side(-1.0));
        neg.sort_by(|p, q| p.0.partial_cmp(&q.0).unwrap());
        assert!(pos.len() >= 6 && neg.len() >= 6);
        for s in [&pos, &neg] {
            for wdw in s.windows(2) { assert!(wdw[1].1 < wdw[0].1 + 1e-6, "not falling outward: {s:?}"); }
            assert!(s.iter().all(|p| p.1 > -1e-5), "against the rotor: {s:?}");
            let (r, u) = s[0];
            let expect = a * r + b / r;
            assert!((u - expect).abs() < 0.25 * expect, "next to the rotor: {u} vs {expect} at r = {r}");
        }
        // The two sides turn alike.
        assert!((pos[0].1 - neg[0].1).abs() < 0.15 * pos[0].1, "{pos:?} {neg:?}");
        let t = f["forces"][0]["axialTorque"].as_f64().unwrap();
        let expect = 4.0 * std::f64::consts::PI * 1.81e-5 * w * r1 * r1 * r2 * r2 * 0.08 / (r2 * r2 - r1 * r1);
        // The fluid holds the turning rotor back: a torque against ω.
        assert!(t < 0.0 && (t.abs() - expect).abs() < 0.25 * expect, "torque {t} vs {expect}");
        // The zone is fluid: no force entry of its own.
        assert!(f["forces"].as_array().unwrap().iter().all(|x| x["body"] != "zone"));
    }

    #[test]
    fn particles_settle_at_their_terminal_speed_and_land_on_the_floor() {
        // 50 µm sand-like particles (2500 kg/m³) in a slow air duct: they fall at the drag-limited speed
        // (ρp − ρ) g d² / (18 μ f), f = 1 + 0.15 Re^0.687 ≈ 1.10 here, while the air carries them along.
        let job = r#"{ "analysis": "fluid", "unit": 0.001,
          "bodies": [{ "id": "duct", "material": "air", "shape": { "type": "box", "size": [200, 40, 40] } }],
          "mesh": { "size": 10 },
          "bcs": [ { "type": "inlet", "speed": 0.5, "faces": [{ "body": "duct", "c": [-100, 0, 0], "n": [-1, 0, 0], "a": 1600 }] },
                     { "type": "outlet", "faces": [{ "body": "duct", "c": [100, 0, 0], "n": [1, 0, 0], "a": 1600 }] } ],
          "settings": { "flowType": "internal", "fluidBody": "duct", "fluid": "air", "cellSize": 4, "maxSteps": 400, "turbulence": "laminar",
                         "particles": true, "particleCount": 40, "particleDiameter": 0.05, "particleDensity": 2500, "gravity": [0, 0, -9.80665] } }"#;
        let (v, blobs) = decode(&run_job_json(job, &mut |_, _| true).unwrap()).unwrap();
        let p = &v["fluid"]["particles"];
        let pts = crate::out::read_f32(&blobs, &p["points"]);
        let time = crate::out::read_f32(&blobs, &p["time"]);
        let off: Vec<usize> = { let r = &p["offsets"]; let o = r["$u32"].as_u64().unwrap() as usize; let n = r["n"].as_u64().unwrap() as usize; (0..n).map(|i| u32::from_le_bytes([blobs[o + 4 * i], blobs[o + 4 * i + 1], blobs[o + 4 * i + 2], blobs[o + 4 * i + 3]]) as usize).collect() };
        assert!(off.len() > 10);
        let (mu, rho, d, rp, g): (f64, f64, f64, f64, f64) = (1.81e-5, 1.225, 5e-5, 2500.0, 9.80665);
        let mut vt = (rp - rho) * g * d * d / (18.0 * mu);
        for _ in 0..20 { let re = rho * vt * d / mu; vt = (rp - rho) * g * d * d / (18.0 * mu * (1.0 + 0.15 * re.powf(0.687))); }
        // The fall speed between 0.05 s in (past the 0.02 s relaxation) and the last point on the way.
        let mut checked = 0;
        for w in off.windows(2) {
            let (a, b) = (w[0], w[1]);
            let i0 = (a..b).find(|&i| time[i] > 0.05).unwrap_or(b);
            let i1 = b.saturating_sub(3);
            if i1 <= i0 + 2 || time[i1] - time[i0] < 0.03 { continue; }
            let vz = (pts[3 * i1 + 2] - pts[3 * i0 + 2]) as f64 * 1e-3 / (time[i1] - time[i0]) as f64;
            assert!((vz + vt).abs() < 0.1 * vt, "fall speed {vz} vs {vt}");
            checked += 1;
        }
        assert!(checked >= 5, "{checked} paths long enough");
        // Falling 20 mm at 0.17 m/s takes ~0.12 s, ~60 mm at 0.5 m/s: most land before the 200 mm outlet.
        let dep = p["deposited"].as_f64().unwrap();
        let esc = p["escaped"].as_f64().unwrap();
        assert!(dep > 0.5 && (dep + esc + p["suspended"].as_f64().unwrap() - 1.0).abs() < 1e-9, "deposited {dep}, escaped {esc}");
    }
    /// Turbulent water flow between parallel walls (Re 20 000 on twice the gap) with a two-equation model
    /// and wall functions: a plate through the middle of the domain, the domain's top and bottom no-slip
    /// walls, its sides slip (no corners), so two channels 10 mm high. Once the flow is developed the
    /// pressure falls by dp/dx = 2 τ_w / H with Dean's skin friction C_f = 0.073 Re^-1/4, and the wall cells
    /// sit in the log layer.
    fn channel_friction(model: &str) -> (f64, f64, f64) {
        let job = format!(r#"{{ "analysis": "fluid", "unit": 0.001,
          "bodies": [{{ "id": "plate", "material": "steel", "shape": {{ "type": "box", "size": [500.6, 8.6, 2] }} }}],
          "mesh": {{ "size": 10 }},
          "enclosure": {{ "padding": [0.2, 0.2, 0.2, 0.2, 10, 10] }},
          "settings": {{ "fluid": "water", "inletVelocity": [1, 0, 0], "boundaries": {{ "zmin": {{ "type": "wall" }}, "zmax": {{ "type": "wall" }} }}, "cellSize": 1, "maxCells": 200000,
                         "maxSteps": 2000, "turbulence": "{model}", "residualTarget": 1e-6 }} }}"#);
        let (v, blobs) = decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap();
        let f = &v["fluid"];
        let dims: Vec<usize> = f["dims"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as usize).collect();
        let lo: Vec<f64> = f["origin"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let hc = f["cellSize"].as_f64().unwrap();
        assert_eq!(dims, vec![501, 9, 22], "grid");
        let p = crate::out::read_f32(&blobs, &f["fields"]["pressure"]);
        // The mean pressure of the two channels' cross-section at x (mm).
        let mean_at = |x: f64| -> f64 {
            let i = ((x - lo[0]) / hc).floor() as usize;
            let (mut s, mut n) = (0.0, 0.0);
            for k in 0..dims[2] { for j in 0..dims[1] {
                let z = lo[2] + (k as f64 + 0.5) * hc;
                if z.abs() > 1.0 { s += p[(k * dims[1] + j) * dims[0] + i] as f64; n += 1.0; }
            } }
            s / n
        };
        let (x1, x2) = (0.0, 200.0);
        let dpdx = (mean_at(x1) - mean_at(x2)) / ((x2 - x1) * 1e-3);
        let (rho, u, gap, nu): (f64, f64, f64, f64) = (998.0, 1.0, 0.01, 1.0e-3 / 998.0);
        let cf = 0.073 * (u * 2.0 * gap / nu).powf(-0.25);
        let expect = 2.0 * cf * 0.5 * rho * u * u / gap;
        (dpdx, expect, f["turbulence"]["yPlusMean"].as_f64().unwrap())
    }

    #[test]
    fn k_omega_sst_channel_flow_has_deans_friction() {
        let (dpdx, expect, yplus) = channel_friction("kOmegaSST");
        assert!((dpdx - expect).abs() < 0.1 * expect, "dp/dx {dpdx} vs {expect}");
        assert!(yplus > 15.0 && yplus < 100.0, "y+ {yplus}");
    }

    #[test]
    fn k_epsilon_channel_flow_has_deans_friction() {
        let (dpdx, expect, yplus) = channel_friction("kEpsilon");
        assert!((dpdx - expect).abs() < 0.1 * expect, "dp/dx {dpdx} vs {expect}");
        assert!(yplus > 15.0 && yplus < 100.0, "y+ {yplus}");
    }
    /// erfc(x), Abramowitz and Stegun 7.1.26 (error below 1.5e-7).
    fn erfc(x: f64) -> f64 {
        let z = x.abs();
        let t = 1.0 / (1.0 + 0.3275911 * z);
        let y = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * (-z * z).exp();
        if x >= 0.0 { y } else { 2.0 - y }
    }

    /// Fuel filling the left half of a closed box of still air spreads into the right half by diffusion
    /// (D = ν/Sc): Y = ½ erfc((x − x₀) / (2 √(D t))).
    #[test]
    fn a_fuel_step_diffuses_like_the_error_function() {
        let job = r#"{ "analysis": "fluid", "unit": 0.001,
          "bodies": [{ "id": "box", "material": "air", "shape": { "type": "box", "size": [200, 10, 10] } },
                     { "id": "zone", "material": "air", "shape": { "type": "box", "size": [100, 10, 10], "placement": { "position": [-50, 0, 0] } } }],
          "mesh": { "size": 10 },
          "bcs": [ { "type": "speciesRegion", "bodies": ["zone"], "fuelFraction": 1 } ],
          "settings": { "flowType": "internal", "fluidBody": "box", "fluid": "air", "cellSize": 1, "maxCells": 100000, "turbulence": "laminar",
                        "steady": false, "endTime": 0.5, "species": true, "schmidt": 0.7 } }"#;
        let (v, blobs) = decode(&run_job_json(job, &mut |_, _| true).unwrap()).unwrap();
        let f = &v["fluid"];
        let dims: Vec<usize> = f["dims"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as usize).collect();
        let lo: Vec<f64> = f["origin"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let hc = f["cellSize"].as_f64().unwrap();
        let t = f["steps"].as_f64().unwrap() * f["timeStep"].as_f64().unwrap();
        let y = crate::out::read_f32(&blobs, &f["fields"]["fuel"]);
        let (j, k) = (((0.0 - lo[1]) / hc) as usize, ((0.0 - lo[2]) / hc) as usize);
        // The starting step lies on the cell face nearest x = 0.
        let x0 = lo[0] + ((0.0 - lo[0]) / hc).round() * hc;
        let d = 1.81e-5 / 1.225 / 0.7;
        let spread = 2.0 * (d * t).sqrt() * 1e3;
        let mut worst: f64 = 0.0;
        for i in 0..dims[0] {
            let x = lo[0] + (i as f64 + 0.5) * hc;
            if (x - x0).abs() > 3.0 * spread { continue; }
            let exact = 0.5 * erfc((x - x0) / spread);
            worst = worst.max((y[(k * dims[1] + j) * dims[0] + i] as f64 - exact).abs());
        }
        assert!(t > 0.45, "time {t}");
        assert!(worst < 0.02, "worst {worst} (spread {spread} mm)");
    }

    /// A lean premixed methane–air stream (Y_F = 0.005) through an adiabatic duct with k-ω SST and
    /// eddy-dissipation combustion: the fuel burns out, the heat released is the fuel's Δh_c, and the gas
    /// leaves Y_F Δh_c / c_p ≈ 249 K hotter.
    #[test]
    fn a_lean_premixed_flame_burns_out_and_heats_the_gas_by_its_fuel() {
        let job = r#"{ "analysis": "fluid", "unit": 0.001,
          "bodies": [{ "id": "duct", "material": "air", "shape": { "type": "box", "size": [300, 20, 20] } }],
          "mesh": { "size": 10 },
          "bcs": [ { "type": "inlet", "speed": 2.0, "fuelFraction": 0.005, "faces": [{ "body": "duct", "c": [-150, 0, 0], "n": [-1, 0, 0], "a": 400 }] },
                   { "type": "outlet", "faces": [{ "body": "duct", "c": [150, 0, 0], "n": [1, 0, 0], "a": 400 }] } ],
          "settings": { "flowType": "internal", "fluidBody": "duct", "fluid": "air", "cellSize": 2, "maxSteps": 1500, "turbulence": "kOmegaSST",
                        "species": true, "combustion": true, "fuel": "methane", "thermal": true, "buoyancy": false, "inletTemperature": 22, "residualTarget": 1e-6 } }"#;
        let (v, blobs) = decode(&run_job_json(job, &mut |_, _| true).unwrap()).unwrap();
        let f = &v["fluid"];
        let sp = &f["species"];
        let eff = sp["efficiency"].as_f64().unwrap();
        assert!(eff > 0.98, "burned {eff}");
        let fuel_in = sp["fuelIn"].as_f64().unwrap();
        let heat = sp["heatRelease"].as_f64().unwrap();
        assert!((heat - fuel_in * 50e6).abs() < 0.03 * fuel_in * 50e6, "heat {heat} W vs {}", fuel_in * 50e6);
        // The outlet's mass-weighted temperature, a few cells before it.
        let dims: Vec<usize> = f["dims"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as usize).collect();
        let lo: Vec<f64> = f["origin"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let hc = f["cellSize"].as_f64().unwrap();
        let temp = crate::out::read_f32(&blobs, &f["fields"]["temperature"]);
        let ux = crate::out::read_f32(&blobs, &f["fields"]["ux"]);
        let i = ((130.0 - lo[0]) / hc) as usize;
        let (mut s, mut w) = (0.0, 0.0);
        for k in 0..dims[2] { for j in 0..dims[1] { let c = (k * dims[1] + j) * dims[0] + i; if ux[c] > 0.0 { s += temp[c] as f64 * ux[c] as f64; w += ux[c] as f64; } } }
        let rise = s / w - 22.0;
        let expect = 0.005 * 50e6 / 1006.0;
        assert!((rise - expect).abs() < 0.05 * expect, "ΔT {rise} vs {expect}");
    }
}
