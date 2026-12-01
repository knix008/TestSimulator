//! Compressible flow (Euler, or laminar Navier–Stokes) of an ideal gas on the Cartesian flow grid:
//! cell-centred finite volumes, HLLC fluxes (HLL next to shocks) with MUSCL (minmod)
//! reconstruction of the primitive
//! variables, two-stage SSP Runge–Kutta, local time steps to a steady state (or a global step in
//! time). External flow: a free stream at a Mach number with characteristic far-field sides.
//! Internal flow: total-pressure or velocity inlets and static-pressure outlets on picked faces.
//! Bodies are walls (slip, or no-slip when viscous). Results on the grid (Mach, pressure, density,
//! temperature, velocity), forces and coefficients, mass flow, streamlines, surface pressure.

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
/// pressure is the reflection's along the surface's true normal n (into the wall): a compression
/// p + ρuₙ(2uₙ + c) when the flow runs into the surface, an expansion when it leaves it. On a staircase a
/// step facing the flow then takes only the pressure of the inclined surface, not a stagnation pressure.
fn wall_flux(gas: &Gas, w: &Pr, n: V3, d: usize) -> St {
    let un = w[1] * n[0] + w[2] * n[1] + w[3] * n[2];
    let c = gas.sound(w);
    let p = if un >= 0.0 { w[4] + w[0] * un * (2.0 * un + c) } else { w[4] * (1.0 + 0.5 * (gas.g - 1.0) * un / c).max(0.0).powf(2.0 * gas.g / (gas.g - 1.0)) };
    let mut f = [0.0; 5];
    f[1 + d] = p;
    f
}

fn minmod(a: f64, b: f64) -> f64 { if a * b <= 0.0 { 0.0 } else if a.abs() < b.abs() { a } else { b } }

/// What lies beyond a boundary face.
#[derive(Clone, Copy)]
enum Bc {
    /// A wall of body b (u32::MAX: the duct's wall) with the surface's true normal (from the fluid into the
    /// wall; the face itself is a step of the staircase).
    Wall(u32, V3),
    /// The free stream (external flow sides).
    Far,
    /// A velocity inlet: velocity, static temperature (K).
    Inlet(V3, f64),
    /// A total-pressure inlet: p0, T0 (K).
    Total(f64, f64),
    /// A static-pressure outlet.
    Outlet(f64),
}

/// A face between two fluid cells (l lower, r upper along d), or a boundary face of fluid cell c.
enum Face {
    In { l: usize, r: usize, d: usize },
    Bnd { c: usize, d: usize, upper: bool, bc: Bc },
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
    // Fluid cells.
    let fl: Vec<usize> = (0..ncell).filter(|&c| g.cell[c] == 0).collect();
    let nf = fl.len();
    let mut idx = vec![usize::MAX; ncell];
    for (q, &c) in fl.iter().enumerate() { idx[c] = q; }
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
    // Faces.
    let mut faces: Vec<Face> = Vec::new();
    for &c in &fl {
        let [i, j, k] = ijk(c);
        for d in 0..3 {
            for upper in [false, true] {
                let mut q = [i as isize, j as isize, k as isize];
                q[d] += if upper { 1 } else { -1 };
                let other = g.fluid(q[0], q[1], q[2]);
                if other == Some(true) {
                    if upper { faces.push(Face::In { l: idx[c], r: idx[g.c(q[0] as usize, q[1] as usize, q[2] as usize)], d }); }
                    continue;
                }
                let mut fp = g.centre(i, j, k);
                fp[d] += if upper { 0.5 * h } else { -0.5 * h };
                // The true surface normal from the solids' distance fields (the grid normal where none is found).
                let mut nd = [0.0; 3];
                nd[d] = if upper { 1.0 } else { -1.0 };
                let true_normal = |b: u32| -> V3 {
                    let gr = if b != u32::MAX { geom::scale(solids[b as usize].gradient(fp, h * 1e-3), -1.0) } else if let Some(fb) = fluid_body { solids[fb].gradient(fp, h * 1e-3) } else { nd };
                    let n = geom::normalize(gr);
                    if n.iter().all(|x| x.is_finite()) && geom::dot(n, nd) > 0.0 { n } else { nd }
                };
                let mut bc = match other {
                    None if !internal => Bc::Far,
                    None => Bc::Wall(u32::MAX, true_normal(u32::MAX)),
                    _ => { let cell = g.cell[g.c(q[0] as usize, q[1] as usize, q[2] as usize)]; let b = if cell == u32::MAX { u32::MAX } else { cell - 1 }; Bc::Wall(b, true_normal(b)) }
                };
                for (tris, b) in &patches {
                    if tris.iter().any(|t| point_tri(fp, t) < 0.9 * h) {
                        bc = match *b {
                            Bc::Inlet(v, t) => {
                                let inward = if upper { -1.0 } else { 1.0 };
                                if v[0].is_nan() { let mut u = [0.0; 3]; u[d] = inward * v[1]; Bc::Inlet(u, t) } else { Bc::Inlet(v, t) }
                            }
                            other => other,
                        };
                    }
                }
                faces.push(Face::Bnd { c: idx[c], d, upper, bc });
            }
        }
    }
    if internal && !faces.iter().any(|f| matches!(f, Face::Bnd { bc: Bc::Outlet(_), .. })) { return Err("fluid.outletNotFound".into()); }
    if internal && !faces.iter().any(|f| matches!(f, Face::Bnd { bc: Bc::Inlet(..) | Bc::Total(..), .. })) { return Err("fluid.inletNotFound".into()); }
    // Neighbours of each fluid cell (−x, +x, −y, +y, −z, +z) for the reconstruction slopes.
    let nb: Vec<[usize; 6]> = fl.iter().map(|&c| {
        let [i, j, k] = ijk(c);
        let mut out = [usize::MAX; 6];
        for d in 0..3 { for (s2, step) in [(0usize, -1isize), (1, 1)] {
            let mut q = [i as isize, j as isize, k as isize];
            q[d] += step;
            if g.fluid(q[0], q[1], q[2]) == Some(true) { out[2 * d + s2] = idx[g.c(q[0] as usize, q[1] as usize, q[2] as usize)]; }
        } }
        out
    }).collect();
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
            Bc::Wall(..) => {
                let mut gw = *w;
                if viscous { gw[1] = -w[1]; gw[2] = -w[2]; gw[3] = -w[3]; } else { gw[1 + d] = -w[1 + d]; }
                gw
            }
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
                Face::In { l, r, d } => {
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
                    for v in 0..5 { res[l][v] -= fx[v] / hm; res[r][v] += fx[v] / hm; }
                }
                Face::Bnd { c, d, upper, bc } => {
                    let gw = ghost(&w[c], d, upper, bc, ramp);
                    // Inviscid walls: pressure only, from the Riemann problem along the true normal. Other
                    // boundaries: HLLC (the ghost states are built for the exact wave structure).
                    let mut fx = match bc { Bc::Wall(_, n) if !viscous => wall_flux(&gas, &w[c], n, d), _ => if upper { hllc(&gas, &w[c], &gw, d, false) } else { hllc(&gas, &gw, &w[c], d, false) } };
                    if viscous && matches!(bc, Bc::Wall(..)) {
                        // No-slip, adiabatic: the wall shear from the cell's velocity half a cell away.
                        let sign = if upper { 1.0 } else { -1.0 };
                        let mut gr = [[0.0; 3]; 4];
                        for v in 0..3 { gr[v][d] = sign * (0.0 - w[c][1 + v]) / (0.5 * hm); }
                        let fv = visc(&gr, [0.0; 3], d);
                        for v in 0..5 { fx[v] -= fv[v]; }
                    }
                    let sgn = if upper { -1.0 } else { 1.0 };
                    for v in 0..5 { res[c][v] += sgn * fx[v] / hm; }
                }
            }
        }
        for q in 0..nf {
            let c = gas.sound(&w[q]);
            let sum: f64 = (0..3).map(|d| w[q][1 + d].abs() + c).sum();
            let mut dt = cfl * hm / sum;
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
    let cellv = |f: &dyn Fn(&Pr) -> f64| -> Vec<f64> { let mut v = vec![0.0; ncell]; for (q, &c) in fl.iter().enumerate() { v[c] = f(&w[q]); } v };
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
        if let Face::Bnd { c, d, upper, bc } = *f {
            let gw = ghost(&w[c], d, upper, bc, 1.0);
            let fx = match bc { Bc::Wall(_, n) if !viscous => wall_flux(&gas, &w[c], n, d), _ => if upper { hllc(&gas, &w[c], &gw, d, false) } else { hllc(&gas, &gw, &w[c], d, false) } };
            let out_sign = if upper { 1.0 } else { -1.0 };
            match bc {
                Bc::Wall(b, _) if (b as usize) < forces.len() => {
                    let m2 = (w[c][1] * w[c][1] + w[c][2] * w[c][2] + w[c][3] * w[c][3]) / gas.sound(&w[c]).powi(2);
                    p_wall_max = p_wall_max.max(w[c][4] * (1.0 + 0.5 * (gam - 1.0) * m2).powf(gam / (gam - 1.0)));
                    p_star_max = p_star_max.max(fx[1 + d]);
                    for a in 0..3 { forces[b as usize][a] += out_sign * fx[1 + a] * area; }
                    if viscous { forces[b as usize][(d + 1) % 3] += out_sign * mu * w[c][1 + (d + 1) % 3] / (0.5 * hm) * area; forces[b as usize][(d + 2) % 3] += out_sign * mu * w[c][1 + (d + 2) % 3] / (0.5 * hm) * area; }
                }
                Bc::Wall(..) => {}
                _ => { let mflow = out_sign * fx[0] * area; if mflow > 0.0 { m_out += mflow; } else { m_in -= mflow; } }
            }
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
            Face::In { l, r, d } => {
                let [i, j, k] = ijk(fl[r]);
                let id = g.f(d, i, j, k);
                fk[d][id] = OPEN;
                fvel[d][id] = 0.5 * (w[l][1 + d] + w[r][1 + d]);
            }
            Face::Bnd { c, d, upper, bc } => {
                let mut p = ijk(fl[c]);
                if upper { p[d] += 1; }
                let id = g.f(d, p[0], p[1], p[2]);
                if matches!(bc, Bc::Wall(..)) { continue; }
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
        let v = sphere(2.0, 900, 2.5, 20.0);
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
        // A sphere at Mach 2 has cd ≈ 0.95; stair steps a few cells across add pressure drag (1.2 at 6 cells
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
