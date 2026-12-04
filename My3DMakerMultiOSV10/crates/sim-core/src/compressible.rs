//! Compressible flow (Euler, or laminar Navier–Stokes) of an ideal gas on the Cartesian flow grid:
//! cell-centred finite volumes, HLLC fluxes (HLL next to shocks) with MUSCL (minmod)
//! reconstruction of the primitive
//! variables, two-stage SSP Runge–Kutta, local time steps to a steady state (or a global step in
//! time). External flow: a free stream at a Mach number with characteristic far-field sides.
//! Internal flow: total-pressure or velocity inlets and static-pressure outlets on picked faces.
//! Bodies are walls (slip, or no-slip when viscous), cut through the cells where they lie (cut cells):
//! each cell keeps its fluid part and each face its open part (sampled from the bodies' distance
//! fields), the wall closes the cell along the true surface, and a cell with less than half its volume
//! open joins a neighbour, so a curved or inclined body is no staircase of steps facing the flow.
//! Results on the grid (Mach, pressure, density, temperature, velocity), forces and coefficients, mass
//! flow, streamlines, surface pressure.

use crate::cfd::{build_grid, point_tri, sample_cell, streamlines, Grid, FIXED, OPEN, OUT};
use crate::geom::{self, Solid, V3};
use crate::model::{enabled, kind, num, Model};
use crate::out::Out;
use crate::Ctx;
use serde_json::{json, Value};

const KELVIN: f64 = 273.15;
/// Conserved state: ρ, ρu, ρv, ρw, E.
type St = [f64; 5];
/// Primitive state: ρ, u, v, w, p.
type Pr = [f64; 5];

#[derive(Clone, Copy)]
struct Gas { g: f64, r: f64, k: f64 }

impl Gas {
    fn prim(&self, u: &St) -> Pr {
        let r = u[0];
        let (vx, vy, vz) = (u[1] / r, u[2] / r, u[3] / r);
        [r, vx, vy, vz, (self.g - 1.0) * (u[4] - 0.5 * r * (vx * vx + vy * vy + vz * vz))]
    }
    fn cons(&self, w: &Pr) -> St {
        [w[0], w[0] * w[1], w[0] * w[2], w[0] * w[3], w[4] / (self.g - 1.0) + 0.5 * w[0] * (w[1] * w[1] + w[2] * w[2] + w[3] * w[3])]
    }
    fn sound(&self, w: &Pr) -> f64 { (self.g * w[4].max(1e-300) / w[0].max(1e-300)).sqrt() }
    fn temp(&self, w: &Pr) -> f64 { w[4] / (w[0] * self.r) }
}

/// The physical flux along axis d.
fn flux(gas: &Gas, w: &Pr, d: usize) -> St {
    let un = w[1 + d];
    let e = w[4] / (gas.g - 1.0) + 0.5 * w[0] * (w[1] * w[1] + w[2] * w[2] + w[3] * w[3]);
    let mut f = [w[0] * un, w[0] * un * w[1], w[0] * un * w[2], w[0] * un * w[3], un * (e + w[4])];
    f[1 + d] += w[4];
    f
}

/// HLLC flux along axis d between left and right states (Toro), with Davis wave speeds; `hll`: the HLL
/// flux (no contact wave), used next to shocks where HLLC grows the carbuncle (hot, unsteady spots on a
/// grid-aligned shock). HLL alone is too dissipative: in a duct it loses total pressure like friction.
fn hllc(gas: &Gas, l: &Pr, r: &Pr, d: usize, hll: bool) -> St {
    let (cl, cr) = (gas.sound(l), gas.sound(r));
    let (ul, ur) = (l[1 + d], r[1 + d]);
    let sl = (ul - cl).min(ur - cr);
    let sr = (ul + cl).max(ur + cr);
    if sl >= 0.0 { return flux(gas, l, d); }
    if sr <= 0.0 { return flux(gas, r, d); }
    if hll { let (fl, fr, ul_c, ur_c) = (flux(gas, l, d), flux(gas, r, d), gas.cons(l), gas.cons(r)); return std::array::from_fn(|q| (sr * fl[q] - sl * fr[q] + sl * sr * (ur_c[q] - ul_c[q])) / (sr - sl)); }
    let (rl, rr) = (l[0], r[0]);
    let s = (r[4] - l[4] + rl * ul * (sl - ul) - rr * ur * (sr - ur)) / (rl * (sl - ul) - rr * (sr - ur));
    let star = |w: &Pr, sk: f64, uk: f64| -> St {
        let u = gas.cons(w);
        let f = w[0] * (sk - uk) / (sk - s);
        let mut st = [f, f * w[1], f * w[2], f * w[3], f * (u[4] / w[0] + (s - uk) * (s + w[4] / (w[0] * (sk - uk))))];
        st[1 + d] = f * s;
        st
    };
    if s >= 0.0 {
        let (fl, ul_c, us) = (flux(gas, l, d), gas.cons(l), star(l, sl, ul));
        std::array::from_fn(|q| fl[q] + sl * (us[q] - ul_c[q]))
    } else {
        let (fr, ur_c, us) = (flux(gas, r, d), gas.cons(r), star(r, sr, ur));
        std::array::from_fn(|q| fr[q] + sr * (us[q] - ur_c[q]))
    }
}

/// The flux through a wall face along axis d: no mass or energy, the momentum of the wall pressure. That
/// pressure is the reflection's along the surface's normal n (into the wall): a compression
/// p + ρuₙ(2uₙ + c) when the flow runs into the surface, an expansion when it leaves it.
fn wall_pressure(gas: &Gas, w: &Pr, n: V3) -> f64 {
    let un = w[1] * n[0] + w[2] * n[1] + w[3] * n[2];
    let c = gas.sound(w);
    if un >= 0.0 { w[4] + w[0] * un * (2.0 * un + c) } else { w[4] * (1.0 + 0.5 * (gas.g - 1.0) * un / c).max(0.0).powf(2.0 * gas.g / (gas.g - 1.0)) }
}

fn minmod(a: f64, b: f64) -> f64 { if a * b <= 0.0 { 0.0 } else if a.abs() < b.abs() { a } else { b } }

/// What lies beyond a boundary face (walls are not faces: they close the cut cells).
#[derive(Clone, Copy)]
enum Bc {
    /// The free stream (external flow sides).
    Far,
    /// A velocity inlet: velocity, static temperature (K).
    Inlet(V3, f64),
    /// A total-pressure inlet: p0, T0 (K).
    Total(f64, f64),
    /// A static-pressure outlet.
    Outlet(f64),
}

/// A face between two control volumes (l lower, r upper along d), or a boundary face of control volume
/// c; `a`: its open fraction, `gf`: the grid face (direction d).
enum Face {
    In { l: usize, r: usize, d: usize, a: f64, gf: usize },
    Bnd { c: usize, d: usize, upper: bool, bc: Bc, a: f64, gf: usize },
}

pub fn run_compressible(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let unit = model.unit();
    let s = &model.job.settings;
    let internal = model.setting_s("flowType", "external") == "internal";
    let solids: Vec<Solid> = model.bodies.iter().map(|b| Solid::new(&b.shape)).collect::<Result<_, _>>()?;
    let (g, fluid_body, size) = build_grid(model, &solids, internal)?;
    let (n, h) = (g.n, g.h);
    let hm = h * unit;
    let ncell = n[0] * n[1] * n[2];
    let gam = model.setting_f("gamma", 1.4).clamp(1.01, 3.0);
    let rgas = model.setting_f("gasConstant", 287.05).max(1.0);
    let viscous = model.setting_b("viscous", false);
    let fluid_mat = crate::model::material_of(&model.job, s.get("fluid").and_then(|v| v.as_str()).unwrap_or("air"));
    let mu = if viscous { if fluid_mat.viscosity > 0.0 { fluid_mat.viscosity } else { 1.81e-5 } } else { 0.0 };
    let cp = gam * rgas / (gam - 1.0);
    let gas = Gas { g: gam, r: rgas, k: mu * cp / 0.71 };
    // Free stream (external) / outlet state.
    let p_inf = model.setting_f("pressure", 101_325.0).max(1.0);
    let t_inf = model.setting_f("temperature", 20.0) + KELVIN;
    let mach = model.setting_f("mach", 2.0).max(0.0);
    let alpha = model.setting_f("angle", 0.0).to_radians();
    let rho_inf = p_inf / (rgas * t_inf);
    let c_inf = (gam * rgas * t_inf).sqrt();
    let dir = [alpha.cos(), 0.0, alpha.sin()];
    let w_inf: Pr = [rho_inf, mach * c_inf * dir[0], 0.0, mach * c_inf * dir[2], p_inf];
    let ijk = |c: usize| [c % n[0], (c / n[0]) % n[1], c / (n[0] * n[1])];
    // Picked inlet / outlet faces (internal flow).
    let mut patches: Vec<(Vec<[V3; 3]>, Bc)> = Vec::new();
    for bc in &model.job.bcs {
        if !enabled(bc) { continue; }
        let b = match kind(bc) {
            "inlet" => Bc::Inlet([0.0; 3], num(bc, "temperature", 20.0) + KELVIN),
            "pressureInlet" => Bc::Total(num(bc, "totalPressure", 2.0e5), num(bc, "totalTemperature", 20.0) + KELVIN),
            "outlet" | "opening" => Bc::Outlet(num(bc, "pressure", p_inf)),
            _ => continue,
        };
        let faces = model.faces_of(bc);
        let tris: Vec<[V3; 3]> = faces.iter().flat_map(|&f| model.mesh.faces[f].tris.iter().map(|&t| { let tt = model.mesh.tris[t as usize]; [model.mesh.nodes[tt[0] as usize], model.mesh.nodes[tt[1] as usize], model.mesh.nodes[tt[2] as usize]] })).collect();
        // A velocity inlet: the speed along the face's inward normal (or the given vector), set per face below.
        let b = if let Bc::Inlet(_, t) = b { Bc::Inlet(crate::model::vec3(bc, "vector").filter(|_| bc.get("useVector").and_then(|v| v.as_bool()).unwrap_or(false)).unwrap_or([f64::NAN, num(bc, "speed", 10.0), 0.0]), t) } else { b };
        patches.push((tris, b));
    }
    // Cut cells. The fluid region (as the grid's: inside the fluid body, outside the other bodies).
    let (pz, rz) = crate::cfd::zones(model);
    let is_zone = |bi: usize| pz.iter().any(|z| z.body == bi) || rz.iter().any(|z| z.body == bi);
    let fluid_at = |p: V3| -> bool {
        if let Some(fb) = fluid_body { if solids[fb].sdf(p) >= 1e-6 * h { return false; } }
        !solids.iter().enumerate().any(|(bi, sd)| Some(bi) != fluid_body && !is_zone(bi) && sd.inside(p))
    };
    // The nearest wall from a point: its distance (model units) and body (u32::MAX: the duct's wall).
    let wall_of = |p: V3| -> (f64, u32) {
        let mut best = (f64::INFINITY, u32::MAX);
        if let Some(fb) = fluid_body { best = (solids[fb].sdf(p).abs(), u32::MAX); }
        for (bi, sd) in solids.iter().enumerate() {
            if Some(bi) == fluid_body || is_zone(bi) { continue; }
            let d = sd.sdf(p).abs();
            if d < best.0 { best = (d, bi as u32); }
        }
        best
    };
    const SUB: usize = 4;
    // Cells a wall passes through or touches (a fluid centre is at most a cell from the surface beyond
    // its face): their fluid fraction from SUB³ samples; the others all fluid or all solid.
    let near: Vec<bool> = (0..ncell).map(|c| { let [i, j, k] = ijk(c); wall_of(g.centre(i, j, k)).0 < 1.05 * h }).collect();
    let frac: Vec<f64> = (0..ncell).map(|c| {
        if !near[c] { return if g.cell[c] == 0 { 1.0 } else { 0.0 }; }
        let [i, j, k] = ijk(c);
        let o = g.centre(i, j, k);
        let mut inside = 0usize;
        for a in 0..SUB { for b in 0..SUB { for e in 0..SUB {
            let t = |m: usize| ((m as f64 + 0.5) / SUB as f64 - 0.5) * h;
            if fluid_at([o[0] + t(a), o[1] + t(b), o[2] + t(e)]) { inside += 1; }
        } } }
        inside as f64 / (SUB * SUB * SUB) as f64
    }).collect();
    // The open fraction of a face (direction d, on the lower side of cell (i, j, k)), SUB² samples.
    let aperture = |d: usize, i: usize, j: usize, k: usize| -> f64 {
        let o = g.face_pos(d, i, j, k);
        let (d1, d2) = ((d + 1) % 3, (d + 2) % 3);
        let mut open = 0usize;
        for a in 0..SUB { for b in 0..SUB {
            let mut p = o;
            p[d1] += ((a as f64 + 0.5) / SUB as f64 - 0.5) * h;
            p[d2] += ((b as f64 + 0.5) / SUB as f64 - 0.5) * h;
            if fluid_at(p) { open += 1; }
        } }
        open as f64 / (SUB * SUB) as f64
    };
    // Inlets and outlets keep the grid's faces: no cut cell within a cell and a half of their faces.
    let by_patch = |p: V3, reach: f64| patches.iter().any(|(tris, _)| tris.iter().any(|t| point_tri(p, t) < reach));
    let active: Vec<bool> = (0..ncell).map(|c| {
        if g.cell[c] == 0 { return true; }
        if !near[c] || frac[c] < 0.05 { return false; }
        let [i, j, k] = ijk(c);
        !by_patch(g.centre(i, j, k), 1.5 * h)
    }).collect();
    let nbr = |c: usize, d: usize, upper: bool| -> Option<usize> {
        let mut q = ijk(c).map(|x| x as isize);
        q[d] += if upper { 1 } else { -1 };
        if q[d] < 0 || q[d] as usize >= n[d] { return None; }
        Some(g.c(q[0] as usize, q[1] as usize, q[2] as usize))
    };
    // The open fraction of the face between c and its neighbour along d (upper: on c's +d side).
    let shared = |c: usize, d: usize, upper: bool| -> f64 {
        let [i, j, k] = ijk(c);
        let mut q = [i, j, k];
        if upper { q[d] += 1; }
        let other = nbr(c, d, upper);
        let any_near = near[c] || other.map_or(false, |o| near[o]);
        if !any_near { return if g.cell[c] == 0 && other.map_or(!internal, |o| g.cell[o] == 0) { 1.0 } else { 0.0 }; }
        aperture(d, q[0], q[1], q[2])
    };
    // Control volumes: a cell with half its volume open or more (fluid centre) is one; a smaller one joins
    // the neighbour of that kind it shares the most open face with (else a fluid-centred one stays on its
    // own, a solid-centred one joins any fluid-centred neighbour, or is left out).
    let big = |c: usize| active[c] && g.cell[c] == 0 && frac[c] >= 0.5;
    let mut cv = vec![usize::MAX; ncell];
    let mut fl: Vec<usize> = Vec::new();
    let mut joins: Vec<(usize, usize)> = Vec::new();
    for c in 0..ncell {
        if !active[c] { continue; }
        if big(c) { cv[c] = fl.len(); fl.push(c); continue; }
        let mut best: Option<(f64, usize)> = None;
        for d in 0..3 { for upper in [false, true] {
            if let Some(o) = nbr(c, d, upper) { if big(o) { let a = shared(c, d, upper); if a > 1e-9 && best.map_or(true, |b| a > b.0) { best = Some((a, o)); } } }
        } }
        match best {
            Some((_, o)) => joins.push((c, o)),
            None if g.cell[c] == 0 => { cv[c] = fl.len(); fl.push(c); }
            None => joins.push((c, usize::MAX)),
        }
    }
    for (c, o) in joins {
        let target = if o != usize::MAX { cv[o] } else {
            let mut t = usize::MAX;
            for d in 0..3 { for upper in [false, true] { if let Some(x) = nbr(c, d, upper) { if g.cell[x] == 0 && cv[x] != usize::MAX && t == usize::MAX && shared(c, d, upper) > 1e-9 { t = cv[x]; } } } }
            t
        };
        cv[c] = target;
    }
    let nf = fl.len();
    let mut members: Vec<Vec<usize>> = vec![Vec::new(); nf];
    for c in 0..ncell { if cv[c] != usize::MAX { members[cv[c]].push(c); } }
    // Volume (cells) and wall (area vector in cell faces, out of the fluid) of each control volume.
    let mut vol = vec![0.0; nf];
    let mut wall = vec![[0.0f64; 3]; nf];
    let mut faces: Vec<Face> = Vec::new();
    for c in 0..ncell {
        let q = cv[c];
        if q == usize::MAX { continue; }
        vol[q] += frac[c];
        let [i, j, k] = ijk(c);
        for d in 0..3 {
            for upper in [false, true] {
                let other = nbr(c, d, upper);
                let a = shared(c, d, upper);
                let out_sign = if upper { 1.0 } else { -1.0 };
                let mut q3 = [i, j, k];
                if upper { q3[d] += 1; }
                let gf = g.f(d, q3[0], q3[1], q3[2]);
                let o_cv = other.map_or(usize::MAX, |o| cv[o]);
                if o_cv != usize::MAX {
                    // Between two control volumes (or inside one): open to the flow.
                    wall[q][d] -= out_sign * a;
                    if o_cv != q && upper && a > 1e-9 { faces.push(Face::In { l: q, r: o_cv, d, a, gf }); }
                    continue;
                }
                let mut fp = g.centre(i, j, k);
                fp[d] += out_sign * 0.5 * h;
                // An inlet or outlet (the grid's whole face), the free stream, or a wall (part of the closure).
                let mut bc: Option<Bc> = if other.is_none() && !internal { Some(Bc::Far) } else { None };
                for (tris, b) in &patches {
                    if tris.iter().any(|t| point_tri(fp, t) < 0.9 * h) {
                        bc = Some(match *b {
                            Bc::Inlet(v, t) => {
                                let inward = if upper { -1.0 } else { 1.0 };
                                if v[0].is_nan() { let mut u = [0.0; 3]; u[d] = inward * v[1]; Bc::Inlet(u, t) } else { Bc::Inlet(v, t) }
                            }
                            other => other,
                        });
                    }
                }
                let Some(bc) = bc else { continue };
                let a = if matches!(bc, Bc::Far) { a.max(if other.is_none() && !near[c] { 1.0 } else { 0.0 }) } else { 1.0 };
                if a <= 1e-9 { continue; }
                wall[q][d] -= out_sign * a;
                faces.push(Face::Bnd { c: q, d, upper, bc, a, gf });
            }
        }
    }
    // (Round-off of a closed cell: no wall.)
    for wv in wall.iter_mut() { if geom::norm(*wv) < 1e-6 { *wv = [0.0; 3]; } }
    // The body each wall belongs to and the distance from the volume's centre to it (viscous walls).
    let wall_info: Vec<(f64, u32)> = (0..nf).map(|q| {
        if geom::norm(wall[q]) == 0.0 { return (f64::INFINITY, u32::MAX); }
        let [i, j, k] = ijk(fl[q]);
        wall_of(g.centre(i, j, k))
    }).collect();
    if internal && !faces.iter().any(|f| matches!(f, Face::Bnd { bc: Bc::Outlet(_), .. })) { return Err("fluid.outletNotFound".into()); }
    if internal && !faces.iter().any(|f| matches!(f, Face::Bnd { bc: Bc::Inlet(..) | Bc::Total(..), .. })) { return Err("fluid.inletNotFound".into()); }
    // Neighbours of each control volume (−x, +x, −y, +y, −z, +z, from its first cell) for the slopes.
    let nb: Vec<[usize; 6]> = (0..nf).map(|q| {
        let mut out = [usize::MAX; 6];
        for d in 0..3 { for (s2, upper) in [(0usize, false), (1, true)] {
            if let Some(o) = nbr(fl[q], d, upper) { if cv[o] != usize::MAX && cv[o] != q { out[2 * d + s2] = cv[o]; } }
        } }
        out
    }).collect();
    // The pressure at a control volume's wall: the cell's, carried to the wall along the pressure's slope
    // (one-sided where the wall takes a neighbour's place), then the reflection along the true normal.
    let wall_p = |w: &[Pr], q: usize, nrm: V3| -> f64 {
        let dist = wall_info[q].0.min(h) / h;
        let mut p = w[q][4];
        for d in 0..3 {
            let (a, b) = (nb[q][2 * d], nb[q][2 * d + 1]);
            let sl = match (a != usize::MAX, b != usize::MAX) {
                (true, true) => minmod(w[q][4] - w[a][4], w[b][4] - w[q][4]),
                (true, false) => w[q][4] - w[a][4],
                (false, true) => w[b][4] - w[q][4],
                _ => 0.0,
            };
            p += sl * dist * nrm[d];
        }
        let mut wx = w[q];
        wx[4] = p.clamp(0.5 * w[q][4], 2.0 * w[q][4]);
        wall_pressure(&gas, &wx, nrm)
    };
    // Initial state: the free stream (external), or rest at the outlet pressure and the inlet temperature.
    let t_start = patches.iter().find_map(|(_, b)| match b { Bc::Total(_, t) | Bc::Inlet(_, t) => Some(*t), _ => None }).unwrap_or(t_inf);
    let p_start = patches.iter().find_map(|(_, b)| match b { Bc::Outlet(p) => Some(*p), _ => None }).unwrap_or(p_inf);
    let w0: Pr = if internal { [p_start / (rgas * t_start), 0.0, 0.0, 0.0, p_start] } else { w_inf };
    let mut u: Vec<St> = vec![gas.cons(&w0); nf];
    // Ghost state behind a boundary face for the inside state w (`upper`: the face is on the cell's +d side).
    // `ramp` (0–1): the drive grows over the first steps (the free-stream speed, the inlets' total pressure
    // and speed), so the start is no impulsive shock that leaves hot gas in dead-water regions.
    let ghost = |w: &Pr, d: usize, upper: bool, bc: Bc, ramp: f64| -> Pr {
        let out_sign = if upper { 1.0 } else { -1.0 };
        let w_inf: Pr = [w_inf[0], ramp * w_inf[1], ramp * w_inf[2], ramp * w_inf[3], w_inf[4]];
        match bc {
            Bc::Far => {
                // Riemann invariants normal to the side: R+ = uₙ + 2c/(γ−1) from inside, R− = uₙ − 2c/(γ−1) from
                // the free stream (subsonic); the tangential velocity and entropy from where the flow comes.
                let un = w[1 + d] * out_sign;
                let c = gas.sound(w);
                let un_inf = w_inf[1 + d] * out_sign;
                if un_inf.abs() >= c_inf && un.abs() >= c { return if un < 0.0 { w_inf } else { *w }; }
                let k = 2.0 / (gam - 1.0);
                let (rp, rm) = (un + k * c, un_inf - k * c_inf);
                let ub = 0.5 * (rp + rm);
                let cb = 0.25 * (gam - 1.0) * (rp - rm);
                let from = if ub > 0.0 { *w } else { w_inf };
                let ent = from[4] / from[0].powf(gam);
                let rho = (cb * cb / (gam * ent)).powf(1.0 / (gam - 1.0));
                let mut gw = [rho, from[1], from[2], from[3], rho * cb * cb / gam];
                gw[1 + d] = ub * out_sign;
                gw
            }
            Bc::Inlet(v, t) => { let p = w[4]; [p / (rgas * t), ramp * v[0], ramp * v[1], ramp * v[2], p] }
            Bc::Total(p0, t0) => {
                let p0 = p_start + ramp * (p0 - p_start);
                // Inflow normal to the face at the inside speed (≥ 0), T and p from the total values.
                let un = (-w[1 + d] * out_sign).max(0.0);
                let tt = (t0 - un * un / (2.0 * cp)).max(0.05 * t0);
                let p = p0 * (tt / t0).powf(gam / (gam - 1.0));
                let mut gw = [p / (rgas * tt), 0.0, 0.0, 0.0, p];
                gw[1 + d] = -un * out_sign;
                gw
            }
            Bc::Outlet(p) => { let mut gw = *w; if (w[1] * w[1] + w[2] * w[2] + w[3] * w[3]).sqrt() < gas.sound(w) { gw[4] = p; } gw }
        }
    };
    let cfl = model.setting_f("cfl", 0.5).clamp(0.05, 1.0);
    let steady = model.setting_b("steady", true);
    let max_steps = if steady { model.setting_u("maxSteps", 2000).max(1) } else { usize::MAX };
    let end_time = model.setting_f("endTime", 0.01);
    let target = model.setting_f("residualTarget", 1e-4);
    let ramp_steps = (max_steps / 5).clamp(1, 300);
    // A little HLL in every HLLC flux: gas trapped in dead-water regions mixes out slowly (pure HLLC keeps
    // the start-up gas there for ever, hotter than the stagnation temperature).
    let blend = 0.15;
    // The right-hand side −Σ F·A / V per cell and the local time steps.
    let rhs = |u: &[St], res: &mut [St], dts: &mut [f64], ramp: f64| -> Result<(), String> {
        let w: Vec<Pr> = u.iter().map(|x| gas.prim(x)).collect();
        // HLL next to shocks (a pressure jump of a tenth, and the cells beside those: the carbuncle grows
        // just behind a grid-aligned shock), HLLC elsewhere.
        let jump: Vec<bool> = (0..w.len()).map(|q| nb[q].iter().any(|&o| o != usize::MAX && (w[o][4] - w[q][4]).abs() > 0.1 * w[o][4].min(w[q][4]))).collect();
        let shock: Vec<bool> = (0..w.len()).map(|q| jump[q] || nb[q].iter().any(|&o| o != usize::MAX && jump[o])).collect();
        if w.iter().any(|x| !(x[0] > 0.0 && x[4] > 0.0) || x.iter().any(|v| !v.is_finite())) { return Err("fluid.diverged".into()); }
        // Slopes (minmod per axis) of the primitive variables.
        let slope: Vec<[Pr; 3]> = (0..nf).map(|q| {
            let mut sl = [[0.0; 5]; 3];
            for d in 0..3 {
                let (a, b) = (nb[q][2 * d], nb[q][2 * d + 1]);
                if a == usize::MAX || b == usize::MAX { continue; }
                for v in 0..5 { sl[d][v] = minmod(w[q][v] - w[a][v], w[b][v] - w[q][v]); }
            }
            sl
        }).collect();
        // Cell gradients (central) of u, v, w, T for the viscous fluxes.
        let tc: Vec<f64> = w.iter().map(|x| gas.temp(x)).collect();
        let grad: Vec<[[f64; 3]; 4]> = if viscous { (0..nf).map(|q| {
            let mut gr = [[0.0; 3]; 4];
            for d in 0..3 {
                let (a, b) = (nb[q][2 * d], nb[q][2 * d + 1]);
                let val = |x: usize, v: usize| if v < 3 { w[x][1 + v] } else { tc[x] };
                for v in 0..4 {
                    gr[v][d] = match (a != usize::MAX, b != usize::MAX) {
                        (true, true) => (val(b, v) - val(a, v)) / (2.0 * hm),
                        (true, false) => (val(q, v) - val(a, v)) / hm,
                        (false, true) => (val(b, v) - val(q, v)) / hm,
                        _ => 0.0,
                    };
                }
            }
            gr
        }).collect() } else { Vec::new() };
        let visc = |gr: &[[f64; 3]; 4], vel: [f64; 3], d: usize| -> St {
            let div = gr[0][0] + gr[1][1] + gr[2][2];
            let mut f = [0.0; 5];
            for a in 0..3 { f[1 + a] = mu * (gr[a][d] + gr[d][a] - if a == d { 2.0 / 3.0 * div } else { 0.0 }); }
            f[4] = vel[0] * f[1] + vel[1] * f[2] + vel[2] * f[3] + gas.k * gr[3][d];
            f
        };
        for r in res.iter_mut() { *r = [0.0; 5]; }
        for f in &faces {
            match *f {
                Face::In { l, r, d, a, .. } => {
                    let mut wl = w[l]; let mut wr = w[r];
                    for v in 0..5 { wl[v] += 0.5 * slope[l][d][v]; wr[v] -= 0.5 * slope[r][d][v]; }
                    if !(wl[0] > 0.0 && wl[4] > 0.0 && wr[0] > 0.0 && wr[4] > 0.0) { wl = w[l]; wr = w[r]; }
                    let mut fx = if shock[l] || shock[r] { hllc(&gas, &wl, &wr, d, true) } else {
                        let (a, b) = (hllc(&gas, &wl, &wr, d, false), hllc(&gas, &wl, &wr, d, true));
                        std::array::from_fn(|q| (1.0 - blend) * a[q] + blend * b[q])
                    };
                    if viscous {
                        let mut gr = [[0.0; 3]; 4];
                        for v in 0..4 { for a in 0..3 { gr[v][a] = 0.5 * (grad[l][v][a] + grad[r][v][a]); } }
                        for v in 0..3 { gr[v][d] = (w[r][1 + v] - w[l][1 + v]) / hm; }
                        gr[3][d] = (tc[r] - tc[l]) / hm;
                        let vel = [0.5 * (w[l][1] + w[r][1]), 0.5 * (w[l][2] + w[r][2]), 0.5 * (w[l][3] + w[r][3])];
                        let fv = visc(&gr, vel, d);
                        for v in 0..5 { fx[v] -= fv[v]; }
                    }
                    for v in 0..5 { res[l][v] -= fx[v] * a / (hm * vol[l]); res[r][v] += fx[v] * a / (hm * vol[r]); }
                }
                Face::Bnd { c, d, upper, bc, a, .. } => {
                    // HLLC with the ghost state (built for the exact wave structure).
                    let gw = ghost(&w[c], d, upper, bc, ramp);
                    let fx = if upper { hllc(&gas, &w[c], &gw, d, false) } else { hllc(&gas, &gw, &w[c], d, false) };
                    let sgn = if upper { -1.0 } else { 1.0 };
                    for v in 0..5 { res[c][v] += sgn * fx[v] * a / (hm * vol[c]); }
                }
            }
        }
        // Walls (the closure of the cut cells): the reflection's pressure along the true normal; when
        // viscous, no-slip shear from the tangential velocity over the distance to the wall.
        for q in 0..nf {
            let wa = geom::norm(wall[q]);
            if wa == 0.0 { continue; }
            let nrm = geom::scale(wall[q], 1.0 / wa);
            let pw = wall_p(&w, q, nrm);
            for k in 0..3 { res[q][1 + k] -= pw * wall[q][k] / (hm * vol[q]); }
            if viscous {
                let vel = [w[q][1], w[q][2], w[q][3]];
                let vt = geom::sub(vel, geom::scale(nrm, geom::dot(vel, nrm)));
                let dist = wall_info[q].0.clamp(0.1 * h, h) * unit;
                for k in 0..3 { res[q][1 + k] -= mu * vt[k] / dist * wa / (hm * vol[q]); }
            }
        }
        for q in 0..nf {
            let c = gas.sound(&w[q]);
            let sum: f64 = (0..3).map(|d| w[q][1 + d].abs() + c).sum();
            let mut dt = cfl * hm * vol[q].min(1.0) / sum;
            if viscous { dt = dt.min(0.25 * cfl * hm * hm * w[q][0] / (mu * gam / 0.71).max(1e-300)); }
            dts[q] = dt;
        }
        Ok(())
    };
    let mut res = vec![[0.0; 5]; nf];
    let mut res2 = vec![[0.0; 5]; nf];
    let mut dts = vec![0.0; nf];
    let mut dts2 = vec![0.0; nf];
    let mut history = Vec::new();
    let mut first: Option<f64> = None;
    let (mut steps_done, mut time) = (0usize, 0.0);
    let mut residual;
    loop {
        let ramp = if steady { (steps_done as f64 / ramp_steps as f64).min(1.0) } else { 1.0 };
        rhs(&u, &mut res, &mut dts, ramp)?;
        // Steady: each cell its own step; in time: the smallest.
        if !steady { let m = dts.iter().cloned().fold(f64::INFINITY, f64::min).min(end_time - time); for d in dts.iter_mut() { *d = m; } }
        let u1: Vec<St> = (0..nf).map(|q| std::array::from_fn(|v| u[q][v] + dts[q] * res[q][v])).collect();
        rhs(&u1, &mut res2, &mut dts2, ramp)?;
        let rms = (res.iter().map(|r| r[0] * r[0]).sum::<f64>() / nf as f64).sqrt();
        for q in 0..nf { for v in 0..5 { u[q][v] = 0.5 * u[q][v] + 0.5 * (u1[q][v] + dts[q] * res2[q][v]); } }
        steps_done += 1;
        time += dts[0];
        if steps_done <= ramp_steps { first = None; }
        let r0 = *first.get_or_insert(rms.max(1e-300));
        residual = rms / r0;
        if steps_done % 10 == 0 || steps_done == 1 { history.push(json!({ "step": steps_done, "time": time, "residual": residual })); }
        if steps_done % 5 == 0 {
            let frac = if steady { steps_done as f64 / max_steps as f64 } else { time / end_time };
            ctx.step(0.05 + 0.85 * frac.min(1.0), "progress.fluid")?;
        }
        if steady && ((residual < target && steps_done > 2 * ramp_steps) || steps_done >= max_steps) { break; }
        if !steady && (time >= end_time * (1.0 - 1e-12) || steps_done > 200_000) { break; }
    }
    // Cell results.
    let w: Vec<Pr> = u.iter().map(|x| gas.prim(x)).collect();
    let cellv = |f: &dyn Fn(&Pr) -> f64| -> Vec<f64> { let mut v = vec![0.0; ncell]; for (q, m) in members.iter().enumerate() { let x = f(&w[q]); for &c in m { v[c] = x; } } v };
    let ux = cellv(&|x| x[1]);
    let uy = cellv(&|x| x[2]);
    let uz = cellv(&|x| x[3]);
    let speed = cellv(&|x| (x[1] * x[1] + x[2] * x[2] + x[3] * x[3]).sqrt());
    let machf = cellv(&|x| (x[1] * x[1] + x[2] * x[2] + x[3] * x[3]).sqrt() / gas.sound(x));
    let pres = cellv(&|x| x[4]);
    let dens = cellv(&|x| x[0]);
    let temp = cellv(&|x| gas.temp(x) - KELVIN);
    // Forces on the bodies (the wall flux's momentum), mass through the open boundaries.
    let mut forces = vec![[0.0; 3]; model.bodies.len()];
    let (mut m_in, mut m_out) = (0.0, 0.0);
    // The stagnation pressure on the bodies: the largest total pressure p (1 + (γ−1)/2 M²)^(γ/(γ−1)) of the
    // cells beside their walls (at a stagnation point the wall pressure; it does not depend on how far the
    // cell centre sits from the wall).
    let mut p_wall_max: f64 = 0.0;
    let mut p_star_max: f64 = 0.0;
    let area = hm * hm;
    for f in &faces {
        if let Face::Bnd { c, d, upper, bc, a, .. } = *f {
            let gw = ghost(&w[c], d, upper, bc, 1.0);
            let fx = if upper { hllc(&gas, &w[c], &gw, d, false) } else { hllc(&gas, &gw, &w[c], d, false) };
            let out_sign = if upper { 1.0 } else { -1.0 };
            let mflow = out_sign * fx[0] * a * area;
            if mflow > 0.0 { m_out += mflow; } else { m_in -= mflow; }
        }
    }
    for q in 0..nf {
        let wa = geom::norm(wall[q]);
        if wa == 0.0 { continue; }
        let nrm = geom::scale(wall[q], 1.0 / wa);
        let pw = wall_p(&w, q, nrm);
        let m2 = (w[q][1] * w[q][1] + w[q][2] * w[q][2] + w[q][3] * w[q][3]) / gas.sound(&w[q]).powi(2);
        let b = wall_info[q].1;
        if (b as usize) >= forces.len() { continue; }
        p_wall_max = p_wall_max.max(w[q][4] * (1.0 + 0.5 * (gam - 1.0) * m2).powf(gam / (gam - 1.0)));
        p_star_max = p_star_max.max(pw);
        for k in 0..3 { forces[b as usize][k] += pw * wall[q][k] * area; }
        if viscous {
            let vel = [w[q][1], w[q][2], w[q][3]];
            let vt = geom::sub(vel, geom::scale(nrm, geom::dot(vel, nrm)));
            let dist = wall_info[q].0.clamp(0.1 * h, h) * unit;
            for k in 0..3 { forces[b as usize][k] += mu * vt[k] / dist * wa * area; }
        }
    }
    let u_ref = if internal { speed.iter().cloned().fold(0.0, f64::max).max(1e-9) } else { (mach * c_inf).max(1e-9) };
    let rho_ref = if internal { w0[0] } else { rho_inf };
    let qdyn = 0.5 * rho_ref * u_ref * u_ref;
    let a_ref = s.get("referenceArea").and_then(|v| v.as_f64()).filter(|a| *a > 0.0).map(|a| a * unit * unit);
    let body_forces: Vec<Value> = model.bodies.iter().enumerate().filter(|(bi, _)| Some(*bi) != fluid_body).map(|(bi, b)| {
        let f = forces[bi];
        let dmain = (0..3).max_by(|&a, &c| dir[a].abs().partial_cmp(&dir[c].abs()).unwrap()).unwrap();
        let mut proj = std::collections::HashSet::new();
        for c in 0..ncell { if g.cell[c] == bi as u32 + 1 { let mut key = ijk(c); key[dmain] = 0; proj.insert(key); } }
        let ar = a_ref.unwrap_or(proj.len() as f64 * area);
        let drag = geom::dot(f, dir);
        let lift = geom::norm(geom::sub(f, geom::scale(dir, drag)));
        json!({ "body": b.id, "force": f, "drag": drag, "lift": lift, "cd": if ar > 0.0 { drag / (qdyn * ar) } else { 0.0 }, "cl": if ar > 0.0 { lift / (qdyn * ar) } else { 0.0 }, "area": ar })
    }).collect();
    // Staggered velocities (face averages) for the streamlines, seeded on the inflow faces.
    let mut fk: Vec<Vec<u8>> = (0..3).map(|d| { let m = g.fdims(d); vec![FIXED; m[0] * m[1] * m[2]] }).collect();
    let mut fvel: Vec<Vec<f64>> = (0..3).map(|d| { let m = g.fdims(d); vec![0.0; m[0] * m[1] * m[2]] }).collect();
    let mut seed: Vec<Vec<f64>> = fvel.clone();
    for f in &faces {
        match *f {
            Face::In { l, r, d, gf, .. } => {
                let id = gf;
                fk[d][id] = OPEN;
                fvel[d][id] = 0.5 * (w[l][1 + d] + w[r][1 + d]);
            }
            Face::Bnd { c, d, upper, gf, .. } => {
                let id = gf;
                fvel[d][id] = w[c][1 + d];
                let inflow = if upper { w[c][1 + d] < 0.0 } else { w[c][1 + d] > 0.0 };
                if inflow && (internal || (!upper && d == (0..3).max_by(|&a, &b| dir[a].abs().partial_cmp(&dir[b].abs()).unwrap()).unwrap())) { seed[d][id] = 1.0; } else { fk[d][id] = OUT; }
            }
        }
    }
    let _ = &mut fk;
    let lines = streamlines(&g, &fvel, &fk.iter().zip(&seed).map(|(k, sd)| k.iter().zip(sd).map(|(&kk, &x)| if x != 0.0 { FIXED } else if kk == FIXED { OUT } else { kk }).collect()).collect::<Vec<Vec<u8>>>(), &seed, unit, model.setting_u("streamlines", 12).clamp(2, 40));
    let nc = model.mesh.ncorner;
    let psurf: Vec<f64> = (0..nc).map(|i| sample_cell(&g, &pres, model.mesh.nodes[i], true)).collect();
    let tsurf: Vec<f64> = (0..nc).map(|i| sample_cell(&g, &temp, model.mesh.nodes[i], true)).collect();
    let msurf: Vec<f64> = (0..nc).map(|i| sample_cell(&g, &machf, model.mesh.nodes[i], true)).collect();
    let cells_u32: Vec<u32> = g.cell.iter().map(|c| if *c == u32::MAX { 0xFFFF } else { *c }).collect();
    let fmax = |v: &[f64]| fl.iter().map(|&c| v[c]).fold(f64::NEG_INFINITY, f64::max);
    let fmin = |v: &[f64]| fl.iter().map(|&c| v[c]).fold(f64::INFINITY, f64::min);
    let mut fields = serde_json::Map::new();
    for (key, v) in [("speed", &speed), ("ux", &ux), ("uy", &uy), ("uz", &uz), ("pressure", &pres), ("density", &dens), ("temperature", &temp), ("mach", &machf)] { fields.insert(key.into(), out.f32s(v)); }
    let cells_ref = out.u32s(&cells_u32);
    let (ps, ts, ms) = (out.f32s(&psurf), out.f32s(&tsurf), out.f32s(&msurf));
    let (lp, lsp, lo_) = (out.f32s(&lines.0), out.f32s(&lines.1), out.u32s(&lines.2));
    out.set("fluid", json!({
        "dims": n, "origin": g.lo, "cellSize": h, "cells": cells_ref, "fields": Value::Object(fields),
        "steps": steps_done, "time": time, "history": history, "converged": !steady || residual < target, "forces": body_forces,
        "inflow": m_in, "outflow": m_out, "massFlow": m_in, "compressible": true, "viscous": viscous,
        "reference": { "speed": u_ref, "density": rho_ref, "mach": if internal { fmax(&machf) } else { mach }, "pressure": p_inf, "temperature": t_inf - KELVIN,
            "reynolds": if mu > 0.0 { rho_ref * u_ref * size * unit / mu } else { 0.0 } },
        "streamlines": { "points": lp, "speed": lsp, "offsets": lo_ },
        "max": { "speed": fmax(&speed), "mach": fmax(&machf), "stagnationPressure": p_wall_max, "wallPressure": p_star_max, "pressure": fmax(&pres), "temperature": fmax(&temp), "density": fmax(&dens) },
        "min": { "pressure": fmin(&pres), "temperature": fmin(&temp), "density": fmin(&dens), "mach": fmin(&machf) },
        "thermal": true, "turbulent": false,
    }));
    out.set("result", json!({ "fields": { "pressure": ps, "temperature": ts, "mach": ms }, "max": { "pressure": psurf.iter().cloned().fold(f64::NEG_INFINITY, f64::max), "mach": msurf.iter().cloned().fold(0.0, f64::max) } }));
    let _: &Grid = &g;
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::out::decode;
    use crate::run_job_json;

    fn run(job: &str) -> serde_json::Value { decode(&run_job_json(job, &mut |_, _| true).unwrap()).unwrap().0 }

    /// Pitot pressure behind a normal shock over the free-stream pressure (Rayleigh).
    fn pitot(m: f64, g: f64) -> f64 {
        ((g + 1.0) * (g + 1.0) * m * m / (4.0 * g * m * m - 2.0 * (g - 1.0))).powf(g / (g - 1.0)) * (1.0 - g + 2.0 * g * m * m) / (g + 1.0)
    }

    fn sphere(mach: f64, steps: usize, cell: f64, pad: f64) -> serde_json::Value {
        run(&format!(r#"{{ "analysis": "compressible", "unit": 0.001,
          "bodies": [{{ "id": "ball", "material": "steel", "shape": {{ "type": "sphere", "radius": 10 }} }}],
          "mesh": {{ "size": 4 }},
          "enclosure": {{ "enabled": false, "padding": [{pad}, {pad2}, {pad}, {pad}, {pad}, {pad}] }},
          "settings": {{ "mach": {mach}, "pressure": 100000, "temperature": 20, "cellSize": {cell}, "maxCells": 200000, "maxSteps": {steps}, "residualTarget": 1e-5 }} }}"#, pad2 = 2.0 * pad))
    }

    #[test]
    fn mass_is_conserved_and_the_free_stream_kept() {
        let v = sphere(3.0, 600, 2.5, 20.0);
        let f = &v["fluid"];
        let (i, o) = (f["inflow"].as_f64().unwrap(), f["outflow"].as_f64().unwrap());
        assert!((i - o).abs() / i < 0.01, "in {i} out {o}");
        // Nothing speeds the flow past the free stream by much (expansion round the shoulder only).
        assert!(f["max"]["mach"].as_f64().unwrap() < 3.3, "{}", f["max"]);
    }

    #[test]
    fn supersonic_stagnation_pressure_is_the_pitot_pressure() {
        // 6 cells per radius: the bow shock stands about 0.2 R off the nose, so a coarser grid puts the shock
        // and the stagnation point in one cell (the pitot pressure a few % low).
        let v = sphere(2.0, 900, 1.6, 20.0);
        // At the stagnation point the pitot pressure (behind the normal part of the bow shock).
        let pmax = v["fluid"]["max"]["wallPressure"].as_f64().unwrap();
        let expect = pitot(2.0, 1.4) * 1e5;
        assert!((pmax - expect).abs() / expect < 0.04, "p0' {pmax} vs {expect}");
        // Total enthalpy is kept: nowhere hotter than the stagnation temperature (no carbuncle hot spots).
        let t0 = 293.15 * (1.0 + 0.2 * 4.0) - 273.15;
        let tmax = v["fluid"]["max"]["temperature"].as_f64().unwrap();
        assert!(tmax < t0 + 0.05 * (t0 + 273.15), "T {tmax} vs T0 {t0}");
        // A bow shock: the density behind it near the normal-shock ratio (γ+1)M²/((γ−1)M²+2) = 2.67, and drag.
        let rho_inf = 1e5 / (287.05 * 293.15);
        let rmax = v["fluid"]["max"]["density"].as_f64().unwrap() / rho_inf;
        assert!(rmax > 2.4 && rmax < 3.4, "ρ/ρ∞ {rmax}");
        let cd = v["fluid"]["forces"][0]["cd"].as_f64().unwrap();
        // A sphere at Mach 2 has cd ≈ 0.95; stair steps a few cells across add pressure drag (1.1 at 6 cells
        // per radius, 1.6 at 4): only a plausible range here.
        assert!(cd > 0.7 && cd < 1.7, "cd {cd}");
    }

    #[test]
    fn subsonic_stagnation_pressure_is_isentropic() {
        // Far sides well away (the far field passes waves out); the total pressure at the stagnation point.
        let v = sphere(0.4, 1000, 2.5, 40.0);
        let pmax = v["fluid"]["max"]["wallPressure"].as_f64().unwrap();
        let expect = 1e5 * (1.0 + 0.2 * 0.16f64).powf(3.5);
        // (The wall pressure is the reflection of the near-wall flow, a little above the isentropic value.)
        assert!((pmax - expect).abs() / expect < 0.04, "p0 {pmax} vs {expect}");
        let t0 = 293.15 * (1.0 + 0.2 * 0.16);
        let tmax = v["fluid"]["max"]["temperature"].as_f64().unwrap() + 273.15;
        assert!(tmax < 1.03 * t0, "T {tmax} vs {t0}");
    }

    #[test]
    fn a_nozzle_chokes_at_its_throat() {
        // A square duct (20 × 20 mm) narrowing to a 10 × 20 mm throat; 2 bar total in, 0.5 bar out: the mass
        // flow is the choked A* p0 √(γ/RT0) (2/(γ+1))^((γ+1)/2(γ−1)) (a sharp-edged throat contracts a little).
        let v = run(r#"{ "analysis": "compressible", "unit": 0.001,
          "bodies": [
            { "id": "duct", "material": "air", "shape": { "type": "union", "children": [
              { "type": "box", "size": [40, 20, 20], "placement": { "position": [-30, 0, 0] } },
              { "type": "box", "size": [20, 20, 10] },
              { "type": "box", "size": [40, 20, 20], "placement": { "position": [30, 0, 0] } } ] } }
          ],
          "mesh": { "size": 4 },
          "bcs": [
            { "type": "pressureInlet", "faces": [{ "body": "duct", "c": [-50, 0, 0], "n": [-1, 0, 0], "a": 400 }], "totalPressure": 200000, "totalTemperature": 20 },
            { "type": "outlet", "faces": [{ "body": "duct", "c": [50, 0, 0], "n": [1, 0, 0], "a": 400 }], "pressure": 50000 } ],
          "settings": { "flowType": "internal", "cellSize": 2, "maxSteps": 3000, "residualTarget": 1e-5 } }"#);
        let f = &v["fluid"];
        let (g, r, t0, p0, a): (f64, f64, f64, f64, f64) = (1.4, 287.05, 293.15, 2e5, 2e-4);
        let choked = a * p0 * (g / (r * t0)).sqrt() * (2.0 / (g + 1.0)).powf((g + 1.0) / (2.0 * (g - 1.0)));
        let (m_in, m_out) = (f["inflow"].as_f64().unwrap(), f["outflow"].as_f64().unwrap());
        assert!((m_in - m_out).abs() / m_in < 0.01, "in {m_in} out {m_out}");
        assert!(m_in < choked * 1.03 && m_in > 0.8 * choked, "ṁ {m_in} vs choked {choked}");
        // The throat runs near sonic (on this coarse grid the sharp edges keep it a little below).
        assert!(f["max"]["mach"].as_f64().unwrap() > 0.85, "{}", f["max"]);
    }
}
