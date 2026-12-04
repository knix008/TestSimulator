//! Free-surface flow of a liquid and a gas (volume of fluid) in a tank: the tank body is the domain, the
//! other bodies are solid obstacles, bodies under a "liquid region" condition hold the liquid at the
//! start, picked outlet faces of the tank are open to the air (pressure zero). Each step: velocities
//! carried semi-Lagrangian, viscous diffusion of the mixture, gravity, a projection with the variable
//! density −∇·(1/ρ ∇p) = −∇·u*/Δt, and the volume fraction α carried by fluxes through the cell faces
//! (direction by direction, superbee-limited: conservative, bounded, the surface kept a cell or two
//! sharp). Reported: frames of the free surface (α = ½) and of α on the grid, the liquid volume and the
//! front's reach over time, the last speed and pressure fields.
use crate::cfd::{build_grid, point_tri, sample_face, Grid, FIXED, OPEN, OUT};
use crate::geom::{self, Solid, V3};
use crate::model::{enabled, kind, vec3, Model};
use crate::out::Out;
use crate::sparse::{pcg, Csr};
use crate::Ctx;
use serde_json::{json, Value};

/// Superbee limiter of a slope ratio.
fn superbee(r: f64) -> f64 { 0.0f64.max((2.0 * r).min(1.0)).max(r.min(2.0)) }

pub fn run_free_surface(model: &Model, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let unit = model.unit();
    let s = &model.job.settings;
    let solids: Vec<Solid> = model.bodies.iter().map(|b| Solid::new(&b.shape)).collect::<Result<_, _>>()?;
    let liquid = crate::model::material_of(&model.job, s.get("liquid").and_then(|v| v.as_str()).unwrap_or("water"));
    let gas = crate::model::material_of(&model.job, s.get("gas").and_then(|v| v.as_str()).unwrap_or("air"));
    let (rho_l, rho_g) = (if liquid.density > 0.0 { liquid.density } else { 998.0 }, if gas.density > 0.0 { gas.density } else { 1.225 });
    let (mu_l, mu_g) = (if liquid.viscosity > 0.0 { liquid.viscosity } else { 1e-3 }, if gas.viscosity > 0.0 { gas.viscosity } else { 1.81e-5 });
    let gvec = vec3(s, "gravity").unwrap_or([0.0, 0.0, -9.80665]);
    let end_time = model.setting_f("endTime", 0.5).max(1e-6);
    let nframes = model.setting_u("frames", 30).clamp(2, 200);
    // The tank: the fluid body of an internal flow.
    let (g, tank, size) = build_grid(model, &solids, true)?;
    let tank = tank.ok_or("vof.noTank")?;
    let (n, h) = (g.n, g.h);
    let hm = h * unit;
    let ncell = n[0] * n[1] * n[2];
    let cell_ijk = |c: usize| (c % n[0], (c / n[0]) % n[1], c / (n[0] * n[1]));
    ctx.step(0.05, "progress.fluidGrid")?;
    // The liquid at the start: the cells of the liquid-region bodies (α the share of a cell inside, from
    // 64 sub-points, so a level surface starts flat).
    let liquid_bodies: Vec<usize> = model.job.bcs.iter().filter(|b| enabled(b) && kind(b) == "liquidRegion").flat_map(|b| model.bodies_of(b)).map(|b| b as usize).collect();
    if liquid_bodies.is_empty() { return Err("vof.noLiquid".into()); }
    let mut alpha = vec![0.0; ncell];
    for c in 0..ncell {
        if g.cell[c] != 0 { continue; }
        let (i, j, k) = cell_ijk(c);
        let p = g.centre(i, j, k);
        // (Points on the region's surface count as in: a region flush with the tank's walls fills its cells.)
        // (Of the sub-points inside the tank: a cell on the tank's wall reaches past it.)
        let (mut inside, mut in_tank) = (0, 0);
        let sub = [-0.375, -0.125, 0.125, 0.375];
        for a in sub { for b in sub { for cc in sub {
            let q = [p[0] + a * h, p[1] + b * h, p[2] + cc * h];
            if solids[tank].sdf(q) > 1e-6 * h { continue; }
            in_tank += 1;
            if liquid_bodies.iter().any(|&lb| solids[lb].sdf(q) < 1e-6 * h) { inside += 1; }
        } } }
        alpha[c] = if in_tank > 0 { inside as f64 / in_tank as f64 } else { 0.0 };
    }
    // Open faces: picked outlet faces of the tank (the air outside at pressure zero).
    let mut open_tris: Vec<[V3; 3]> = Vec::new();
    for bc in &model.job.bcs {
        if !enabled(bc) || !matches!(kind(bc), "outlet" | "opening") { continue; }
        for f in model.faces_of(bc) { for &t in &model.mesh.faces[f].tris { let tt = model.mesh.tris[t as usize]; open_tris.push([model.mesh.nodes[tt[0] as usize], model.mesh.nodes[tt[1] as usize], model.mesh.nodes[tt[2] as usize]]); } }
    }
    let mut fk: Vec<Vec<u8>> = Vec::with_capacity(3);
    for d in 0..3 {
        let m = g.fdims(d);
        let mut kk = vec![FIXED; m[0] * m[1] * m[2]];
        for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
            let id = g.f(d, i, j, k);
            let mut a = [i as isize, j as isize, k as isize];
            let b = a;
            a[d] -= 1;
            let (fa, fb) = (g.fluid(a[0], a[1], a[2]), g.fluid(b[0], b[1], b[2]));
            if fa == Some(true) && fb == Some(true) { kk[id] = OPEN; continue; }
            if fa == Some(true) || fb == Some(true) {
                let p = g.face_pos(d, i, j, k);
                if open_tris.iter().any(|t| point_tri(p, t) < 0.9 * h && geom::normalize(geom::cross(geom::sub(t[1], t[0]), geom::sub(t[2], t[0])))[d].abs() > 0.7) { kk[id] = OUT; }
            }
        } } }
        fk.push(kk);
    }
    let mut vel: Vec<Vec<f64>> = (0..3).map(|d| vec![0.0; fk[d].len()]).collect();
    // Pressure: fluid cells, Dirichlet (p = 0) at open faces; a closed tank keeps one cell's pressure.
    let fluid_ids: Vec<usize> = (0..ncell).filter(|&c| g.cell[c] == 0).collect();
    let mut pidx = vec![u32::MAX; ncell];
    for (q, &c) in fluid_ids.iter().enumerate() { pidx[c] = q as u32; }
    let np = fluid_ids.len();
    let open = fk.iter().any(|k| k.iter().any(|x| *x == OUT));
    let mut rows: Vec<Vec<u32>> = Vec::with_capacity(np);
    for &c in &fluid_ids {
        let (i, j, k) = cell_ijk(c);
        let mut r = vec![pidx[c]];
        for d in 0..3 { for (side, step) in [(0usize, -1isize), (1, 1)] {
            let mut fi = [i, j, k];
            if side == 1 { fi[d] += 1; }
            if fk[d][g.f(d, fi[0], fi[1], fi[2])] == OPEN { let mut q = [i as isize, j as isize, k as isize]; q[d] += step; r.push(pidx[g.c(q[0] as usize, q[1] as usize, q[2] as usize)]); }
        } }
        r.sort_unstable();
        rows.push(r);
    }
    let mut pm = Csr::from_rows(rows);
    let pcoords: Vec<[f64; 3]> = fluid_ids.iter().map(|&c| { let (i, j, k) = cell_ijk(c); g.centre(i, j, k) }).collect();
    let rho_of = |a: f64| a.clamp(0.0, 1.0) * rho_l + (1.0 - a.clamp(0.0, 1.0)) * rho_g;
    // Face density: the mean of the two cells (a face on a wall: its fluid cell's).
    let face_rho = |alpha: &[f64], d: usize, i: usize, j: usize, k: usize| -> f64 {
        let mut a = [i as isize, j as isize, k as isize];
        let b = a;
        a[d] -= 1;
        let ra = if g.fluid(a[0], a[1], a[2]) == Some(true) { Some(rho_of(alpha[g.c(a[0] as usize, a[1] as usize, a[2] as usize)])) } else { None };
        let rb = if g.fluid(b[0], b[1], b[2]) == Some(true) { Some(rho_of(alpha[g.c(b[0] as usize, b[1] as usize, b[2] as usize)])) } else { None };
        match (ra, rb) { (Some(x), Some(y)) => 0.5 * (x + y), (Some(x), None) | (None, Some(x)) => x, _ => rho_g }
    };
    // −∇·(ρ_g/ρ_f ∇φ) (coefficients scaled by the gas density: of order one in the gas, small in the liquid).
    let fill = |pm: &mut Csr, alpha: &[f64]| {
        for v in pm.val.iter_mut() { *v = 0.0; }
        for (q, &c) in fluid_ids.iter().enumerate() {
            let (i, j, k) = cell_ijk(c);
            for d in 0..3 { for (side, step) in [(0usize, -1isize), (1, 1)] {
                let mut fi = [i, j, k];
                if side == 1 { fi[d] += 1; }
                let fid = g.f(d, fi[0], fi[1], fi[2]);
                let beta = rho_g / face_rho(alpha, d, fi[0], fi[1], fi[2]);
                match fk[d][fid] {
                    OPEN => { let mut nb = [i as isize, j as isize, k as isize]; nb[d] += step; pm.add(q, q, beta); pm.add(q, pidx[g.c(nb[0] as usize, nb[1] as usize, nb[2] as usize)] as usize, -beta); }
                    OUT => pm.add(q, q, 2.0 * beta),
                    _ => {}
                }
            } }
        }
        // (A closed tank: the pressure held softly at one cell; its divergence stays in the right side.)
        if !open { pm.add(0, 0, 1e-6 * rho_g / rho_l); }
    };
    fill(&mut pm, &alpha);
    let mut ppre = crate::sparse::precond(&pm, &pcoords, 1);
    let mut phi = vec![0.0; np];
    let gmag = geom::norm(gvec).max(1e-9);
    let mut t = 0.0;
    let mut step = 0usize;
    let mut frames: Vec<(f64, Vec<f64>)> = vec![(0.0, alpha.clone())];
    let frame_dt = end_time / (nframes - 1) as f64;
    let volume0: f64 = alpha.iter().sum::<f64>() * hm.powi(3);
    let mut history: Vec<Value> = Vec::new();
    // The front: the liquid's farthest reach along the gravity's horizontal… along x (the first axis
    // across gravity).
    let across = (0..3).find(|&k| gvec[k].abs() < 0.5 * gmag).unwrap_or(0);
    let reach = |alpha: &[f64]| -> f64 {
        let mut r = f64::NEG_INFINITY;
        for c in 0..ncell { if g.cell[c] == 0 && alpha[c] > 0.5 { let (i, j, k) = cell_ijk(c); r = r.max(g.centre(i, j, k)[across]); } }
        r
    };
    let mut last_p = vec![0.0; ncell];
    while t < end_time - 1e-12 {
        step += 1;
        if step > 200_000 { return Err("fluid.tooManySteps".into()); }
        // Time step: CFL 0.4 on the faces' speed (α's fluxes stay bounded), the gravity wave, viscosity.
        let umax = vel.iter().flat_map(|v| v.iter()).fold(0.0f64, |m, x| m.max(x.abs()));
        let nu_max = (mu_l / rho_l).max(mu_g / rho_g);
        let mut dt = (0.4 * hm / umax.max(1e-9)).min(0.25 * (hm / gmag).sqrt()).min(0.15 * hm * hm / nu_max).min(frame_dt);
        let next_frame = frames.len() as f64 * frame_dt;
        if t + dt > next_frame { dt = (next_frame - t).max(1e-9); }
        if t + dt > end_time { dt = end_time - t; }
        let old = vel.clone();
        // Momentum: advection, then diffusion (μ/ρ of the mixture) and gravity.
        for d in 0..3 {
            let m = g.fdims(d);
            let mut next = old[d].clone();
            for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
                let id = g.f(d, i, j, k);
                if fk[d][id] != OPEN && fk[d][id] != OUT { continue; }
                let p = g.face_pos(d, i, j, k);
                let vp = [sample_face(&g, 0, &old[0], p), sample_face(&g, 1, &old[1], p), sample_face(&g, 2, &old[2], p)];
                let pm1 = [p[0] - 0.5 * dt * vp[0] / unit, p[1] - 0.5 * dt * vp[1] / unit, p[2] - 0.5 * dt * vp[2] / unit];
                let vm = [sample_face(&g, 0, &old[0], pm1), sample_face(&g, 1, &old[1], pm1), sample_face(&g, 2, &old[2], pm1)];
                let back = [p[0] - dt * vm[0] / unit, p[1] - dt * vm[1] / unit, p[2] - dt * vm[2] / unit];
                next[id] = sample_face(&g, d, &old[d], back);
            } } }
            let advd = next.clone();
            for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
                let id = g.f(d, i, j, k);
                if fk[d][id] != OPEN && fk[d][id] != OUT { continue; }
                let rf = face_rho(&alpha, d, i, j, k);
                let af = ((rf - rho_g) / (rho_l - rho_g)).clamp(0.0, 1.0);
                let nuf = (af * mu_l + (1.0 - af) * mu_g) / rf;
                let mut lap = 0.0;
                for a in 0..3 { for st in [-1isize, 1] {
                    let mut q = [i as isize, j as isize, k as isize];
                    q[a] += st;
                    let v = if q[a] < 0 || q[a] as usize >= m[a] { advd[id] } else {
                        let qid = g.f(d, q[0] as usize, q[1] as usize, q[2] as usize);
                        match fk[d][qid] { OUT => advd[id], FIXED if a != d => -advd[id], _ => advd[qid] }
                    };
                    lap += v - advd[id];
                } }
                next[id] = advd[id] + dt * nuf * lap / (hm * hm) + dt * gvec[d];
            } } }
            vel[d] = next;
        }
        // Projection with the density: u −= Δt/ρ_f ∇p.
        fill(&mut pm, &alpha);
        if step % 10 == 1 { ppre = crate::sparse::precond(&pm, &pcoords, 1); }
        let mut rhs = vec![0.0; np];
        for (q, &c) in fluid_ids.iter().enumerate() {
            let (i, j, k) = cell_ijk(c);
            let div = (vel[0][g.f(0, i + 1, j, k)] - vel[0][g.f(0, i, j, k)]) + (vel[1][g.f(1, i, j + 1, k)] - vel[1][g.f(1, i, j, k)]) + (vel[2][g.f(2, i, j, k + 1)] - vel[2][g.f(2, i, j, k)]);
            rhs[q] = -div * hm;
        }
        pcg(&pm, &rhs, &mut phi, ppre.as_ref(), 1e-8, 6000, None)?;
        for d in 0..3 {
            let m = g.fdims(d);
            for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
                let id = g.f(d, i, j, k);
                if fk[d][id] == FIXED { continue; }
                let mut a = [i as isize, j as isize, k as isize];
                let b = a;
                a[d] -= 1;
                let at = |x: [isize; 3]| if g.fluid(x[0], x[1], x[2]) == Some(true) { Some(phi[pidx[g.c(x[0] as usize, x[1] as usize, x[2] as usize)] as usize]) } else { None };
                let grad = match (at(a), at(b)) { (Some(pa), Some(pb)) => pb - pa, (Some(pa), None) => -2.0 * pa, (None, Some(pb)) => 2.0 * pb, _ => 0.0 };
                vel[d][id] -= rho_g / face_rho(&alpha, d, i, j, k) * grad / hm;
            } } }
        }
        // Volume fraction: fluxes through the faces, one direction after another (the order turning
        // each step), the face value upwind with a superbee-limited slope.
        let order = [[0usize, 1, 2], [1, 2, 0], [2, 0, 1]][step % 3];
        for &d in &order {
            let mut flux = vec![0.0; fk[d].len()];
            let m = g.fdims(d);
            for k in 0..m[2] { for j in 0..m[1] { for i in 0..m[0] {
                let id = g.f(d, i, j, k);
                if fk[d][id] == FIXED { continue; }
                let u = vel[d][id];
                let c_frac = u * dt / hm;
                // Upwind cell, its upwind neighbour and the downwind cell (fluid cells only).
                let mut up = [i as isize, j as isize, k as isize];
                let mut down = up;
                if u >= 0.0 { up[d] -= 1; } else { /* down below */ }
                if u < 0.0 { down[d] -= 1; }
                let val = |x: [isize; 3]| g.fluid(x[0], x[1], x[2]).filter(|f| *f).map(|_| alpha[g.c(x[0] as usize, x[1] as usize, x[2] as usize)]);
                let au = match val(up) { Some(v) => v, None => { // An open face with gas outside.
                    0.0 } };
                let ad = val(down).unwrap_or(au);
                let mut uu = up;
                uu[d] += if u >= 0.0 { -1 } else { 1 };
                let auu = val(uu).unwrap_or(au);
                let dl = au - auu;
                let dr = ad - au;
                let phi_l = if dr.abs() > 1e-12 { superbee(dl / dr) } else { 0.0 };
                let face = au + 0.5 * phi_l * (1.0 - c_frac.abs()) * dr;
                flux[id] = u * face.clamp(0.0, 1.0) * dt / hm;
            } } }
            let mut next = alpha.clone();
            for &c in &fluid_ids {
                let (i, j, k) = cell_ijk(c);
                let mut fi = [i, j, k];
                let fin = flux[g.f(d, fi[0], fi[1], fi[2])];
                fi[d] += 1;
                let fout = flux[g.f(d, fi[0], fi[1], fi[2])];
                // (The face velocities' own divergence along this direction is put back: the split steps
                // then keep α of a uniform region unchanged.)
                let uin = vel[d][g.f(d, i, j, k)];
                let uout = vel[d][g.f(d, fi[0], fi[1], fi[2])];
                next[c] += (fin - fout) + alpha[c] * (uout - uin) * dt / hm;
            }
            for c in 0..ncell { if g.cell[c] == 0 { alpha[c] = next[c].clamp(0.0, 1.0); } }
        }
        t += dt;
        if t >= frames.len() as f64 * frame_dt - 1e-9 * end_time {
            frames.push((t, alpha.clone()));
            let vol: f64 = alpha.iter().sum::<f64>() * hm.powi(3);
            history.push(json!({ "time": t, "volume": vol, "reach": reach(&alpha) * unit }));
            ctx.step(0.08 + 0.84 * (t / end_time).min(1.0), "progress.vof")?;
        }
        if vel.iter().any(|v| v.iter().any(|x| !x.is_finite())) { return Err("fluid.diverged".into()); }
        if t >= end_time - 1e-12 {
            for (q, &c) in fluid_ids.iter().enumerate() { last_p[c] = phi[q] * rho_g / dt; }
        }
    }
    let _ = size;
    // Cell-centred speed and the surfaces α = ½ of the frames.
    let mut speed = vec![0.0; ncell];
    for &c in &fluid_ids {
        let (i, j, k) = cell_ijk(c);
        let ux = 0.5 * (vel[0][g.f(0, i, j, k)] + vel[0][g.f(0, i + 1, j, k)]);
        let uy = 0.5 * (vel[1][g.f(1, i, j, k)] + vel[1][g.f(1, i, j + 1, k)]);
        let uz = 0.5 * (vel[2][g.f(2, i, j, k)] + vel[2][g.f(2, i, j, k + 1)]);
        speed[c] = (ux * ux + uy * uy + uz * uz).sqrt();
    }
    let volume = alpha.iter().sum::<f64>() * hm.powi(3);
    let cells_u32: Vec<u32> = g.cell.iter().map(|c| if *c == u32::MAX { 0xFFFF } else { *c }).collect();
    let frame_json: Vec<Value> = frames.iter().map(|(ft, a)| {
        let tris = surface(&g, a);
        json!({ "time": ft, "alpha": out.f32s(a), "surface": out.f32s(&tris) })
    }).collect();
    let mut fields = serde_json::Map::new();
    fields.insert("alpha".into(), out.f32s(&alpha));
    fields.insert("speed".into(), out.f32s(&speed));
    fields.insert("pressure".into(), out.f32s(&last_p));
    let cells_ref = out.u32s(&cells_u32);
    out.set("fluid", json!({
        "dims": n, "origin": g.lo, "cellSize": h, "cells": cells_ref, "fields": Value::Object(fields),
        "steps": step, "timeStep": end_time / step.max(1) as f64, "history": [],
        "max": { "speed": speed.iter().cloned().fold(0.0, f64::max), "pressure": last_p.iter().cloned().fold(f64::NEG_INFINITY, f64::max) },
        "min": { "pressure": last_p.iter().cloned().fold(f64::INFINITY, f64::min) },
        "vof": true,
    }));
    out.set("vof", json!({ "frames": frame_json, "history": history, "volume": volume, "volume0": volume0, "massError": if volume0 > 0.0 { (volume - volume0) / volume0 } else { 0.0 }, "liquidDensity": rho_l, "gasDensity": rho_g, "tank": model.bodies[tank].id }));
    out.set("result", json!({ "fields": {}, "max": {} }));
    Ok(())
}

/// The surface α = ½ over the fluid cells, as triangles (flat xyz, model units): marching tetrahedra on
/// the cell-centre lattice (each cube of eight centres in six tetrahedra; solid cells count as gas).
fn surface(g: &Grid, alpha: &[f64]) -> Vec<f64> {
    const PATHS: [[usize; 3]; 6] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    let n = g.n;
    let at = |i: usize, j: usize, k: usize| -> f64 { let c = g.c(i, j, k); if g.cell[c] == 0 { alpha[c] } else { 0.0 } };
    let mut out = Vec::new();
    for k in 0..n[2].saturating_sub(1) { for j in 0..n[1].saturating_sub(1) { for i in 0..n[0].saturating_sub(1) {
        let corner = |b: [usize; 3]| -> (V3, f64) { let (a, bb, c) = (i + b[0], j + b[1], k + b[2]); (g.centre(a, bb, c), at(a, bb, c) - 0.5) };
        let base = corner([0, 0, 0]);
        let mut any_pos = false;
        let mut any_neg = false;
        for b in 0..8 { let v = corner([b & 1, (b >> 1) & 1, (b >> 2) & 1]).1; if v > 0.0 { any_pos = true; } else { any_neg = true; } }
        if !(any_pos && any_neg) { continue; }
        for path in PATHS {
            let mut cfx = [0usize; 3];
            let mut tet = vec![base];
            for &ax in &path { cfx[ax] = 1; tet.push(corner(cfx)); }
            let inside: Vec<usize> = (0..4).filter(|&q| tet[q].1 > 0.0).collect();
            let outside: Vec<usize> = (0..4).filter(|&q| tet[q].1 <= 0.0).collect();
            let cut = |a: usize, b: usize| -> V3 { let (pa, va) = tet[a]; let (pb, vb) = tet[b]; let s = va / (va - vb); [pa[0] + s * (pb[0] - pa[0]), pa[1] + s * (pb[1] - pa[1]), pa[2] + s * (pb[2] - pa[2])] };
            let mut push = |p: [V3; 3]| for q in p { out.extend_from_slice(&q); };
            match inside.len() {
                1 => { let a = inside[0]; push([cut(a, outside[0]), cut(a, outside[1]), cut(a, outside[2])]); }
                3 => { let a = outside[0]; push([cut(a, inside[0]), cut(a, inside[1]), cut(a, inside[2])]); }
                2 => {
                    let (a, b, c, d) = (inside[0], inside[1], outside[0], outside[1]);
                    let (p1, p2, p3, p4) = (cut(a, c), cut(a, d), cut(b, d), cut(b, c));
                    push([p1, p2, p3]);
                    push([p1, p3, p4]);
                }
                _ => {}
            }
        }
    } } }
    out
}

#[cfg(test)]
mod tests {
    use crate::out::{decode, read_f32};
    use crate::run_job_json;

    fn tank_job(liquid: [f64; 3], liquid_at: [f64; 3], end: f64, cell: f64) -> String {
        format!(r#"{{ "analysis": "freeSurface", "unit": 0.001,
          "bodies": [{{ "id": "tank", "material": "air", "shape": {{ "type": "box", "size": [300, 40, 150], "placement": {{ "position": [150, 20, 75], "rotation": [0, 0, 0] }} }} }},
                     {{ "id": "water", "material": "water", "shape": {{ "type": "box", "size": [{}, {}, {}], "placement": {{ "position": [{}, {}, {}], "rotation": [0, 0, 0] }} }} }}],
          "mesh": {{ "size": 20 }},
          "bcs": [ {{ "type": "liquidRegion", "bodies": ["water"] }} ],
          "settings": {{ "fluidBody": "tank", "liquid": "water", "gas": "air", "endTime": {end}, "frames": 11, "cellSize": {cell}, "maxCells": 200000 }} }}"#,
          liquid[0], liquid[1], liquid[2], liquid_at[0], liquid_at[1], liquid_at[2])
    }

    #[test]
    fn still_water_stays_still_with_hydrostatic_pressure() {
        // A tank half full: nothing moves (a little: the projection's discrete balance), the pressure at
        // the bottom is ρ g H above the air's, and the volume stays.
        let job = tank_job([300.0, 40.0, 60.0], [150.0, 20.0, 30.0], 0.2, 5.0);
        let (v, blobs) = decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap();
        let vof = &v["vof"];
        assert!(vof["massError"].as_f64().unwrap().abs() < 0.005, "volume {}", vof["massError"]);
        let vmax = v["fluid"]["max"]["speed"].as_f64().unwrap();
        assert!(vmax < 0.02, "still water moves at {vmax} m/s");
        let p = read_f32(&blobs, &v["fluid"]["fields"]["pressure"]);
        let dims: Vec<usize> = v["fluid"]["dims"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as usize).collect();
        let lo: Vec<f64> = v["fluid"]["origin"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        let h = v["fluid"]["cellSize"].as_f64().unwrap();
        // Bottom (z = 2.5 mm) against the top of the air (z = 147.5 mm), middle of the tank.
        let at = |x: f64, z: f64| { let i = ((x - lo[0]) / h) as usize; let j = ((20.0 - lo[1]) / h) as usize; let k = ((z - lo[2]) / h) as usize; p[(k * dims[1] + j) * dims[0] + i] as f64 };
        let dp = at(150.0, 2.5) - at(150.0, 147.5);
        let expect = 998.0 * 9.80665 * 0.0575 + 1.225 * 9.80665 * 0.09;
        assert!((dp - expect).abs() < 0.08 * expect, "Δp {dp} vs {expect}");
    }

    #[test]
    fn a_collapsing_column_runs_out_like_martin_and_moyce() {
        // A 50 mm wide, 100 mm high column against the left wall: the front's reach x/a against
        // T = t √(2g/a) follows the classic dam-break measurements (Z ≈ 1.45 at T = 1, ≈ 2.1 at T = 2;
        // viscosity and the coarse grid slow it a little).
        let job = tank_job([50.0, 40.0, 100.0], [25.0, 20.0, 50.0], 0.11, 5.0);
        let (v, _) = decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap();
        let hist = v["vof"]["history"].as_array().unwrap();
        let a = 0.05;
        let tscale = (2.0 * 9.80665 / a as f64).sqrt();
        let z_at = |tt: f64| -> f64 {
            let p = hist.iter().min_by(|p, q| (p["time"].as_f64().unwrap() - tt).abs().partial_cmp(&(q["time"].as_f64().unwrap() - tt).abs()).unwrap()).unwrap();
            // Reach of the cell centres (+ half a cell: the front cell's far side).
            (p["reach"].as_f64().unwrap() + 0.0025) / a
        };
        let (z1, z2) = (z_at(1.0 / tscale), z_at(2.0 / tscale));
        assert!(z1 > 1.15 && z1 < 1.75, "Z(T=1) = {z1}");
        assert!(z2 > 1.7 && z2 < 2.5, "Z(T=2) = {z2}");
        assert!(v["vof"]["massError"].as_f64().unwrap().abs() < 0.01, "volume {}", v["vof"]["massError"]);
        // Frames carry the surface.
        let frames = v["vof"]["frames"].as_array().unwrap();
        assert_eq!(frames.len(), 11);
        assert!(frames.iter().all(|f| f["surface"]["n"].as_u64().unwrap() > 0));
    }
}
