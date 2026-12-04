//! Two-equation (RANS) turbulence for the Cartesian flow solver (cfd.rs): the standard k-ε model
//! (Launder–Spalding) and Menter's k-ω SST (2003), on the same grid's cells. Each step the two fields
//! are carried by the flow (semi-Lagrangian, as the temperature), diffused (explicit) and given their
//! sources (implicit sinks, so they stay positive), and the eddy viscosity ν_t goes back to the momentum
//! step. The first fluid cell next to a wall takes wall functions: the friction velocity u_τ from the
//! log law (or the viscous sublayer when y⁺ < 11), k and ε / ω set from it, and the viscosity there
//! chosen so the momentum step's wall flux is the wall shear τ_w = ρ u_τ².

use crate::cfd::{outside_fluid, sample_cell, sample_face, Grid, FIXED};

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Kind {
    KEpsilon,
    KOmegaSst,
}

impl Kind {
    pub(crate) fn of(name: &str) -> Option<Kind> {
        match name {
            "kEpsilon" => Some(Kind::KEpsilon),
            "kOmegaSST" => Some(Kind::KOmegaSst),
            _ => None,
        }
    }
    pub(crate) fn name(self) -> &'static str {
        match self { Kind::KEpsilon => "kEpsilon", Kind::KOmegaSst => "kOmegaSST" }
    }
}

const KAPPA: f64 = 0.41;
const E_LOG: f64 = 9.793;
/// y⁺ where the viscous sublayer and the log law meet (u⁺ = y⁺ = ln(E y⁺)/κ).
const Y_LAM: f64 = 11.06;
// k-ε (standard).
const CMU: f64 = 0.09;
const C1E: f64 = 1.44;
const C2E: f64 = 1.92;
const SIG_K: f64 = 1.0;
const SIG_E: f64 = 1.3;
// k-ω SST (Menter 2003): set 1 (inner, k-ω) and set 2 (outer, k-ε in ω form), blended by F1.
const A1: f64 = 0.31;
const BSTAR: f64 = 0.09;
const ALPHA1: f64 = 5.0 / 9.0;
const BETA1: f64 = 0.075;
const SK1: f64 = 0.85;
const SW1: f64 = 0.5;
const ALPHA2: f64 = 0.44;
const BETA2: f64 = 0.0828;
const SK2: f64 = 1.0;
const SW2: f64 = 0.856;

/// The friction velocity u_τ (m/s) of a wall with the tangential speed `ut` (m/s) at the distance `y`
/// (m): the viscous sublayer u = u_τ² y / ν when y⁺ < 11.06, else the log law u / u_τ = ln(E y⁺) / κ.
pub(crate) fn friction_velocity(ut: f64, y: f64, nu: f64) -> f64 {
    if !(ut > 0.0) || !(y > 0.0) { return 0.0; }
    let lam = (nu * ut / y).sqrt();
    if lam * y / nu < Y_LAM { return lam; }
    let mut u = lam;
    for _ in 0..40 {
        let next = KAPPA * ut / (E_LOG * y * u / nu).ln().max(1e-6);
        if (next - u).abs() < 1e-10 * u { u = next; break; }
        u = next;
    }
    if u * y / nu < Y_LAM { lam } else { u }
}

pub(crate) struct Rans {
    pub(crate) kind: Kind,
    /// Turbulent kinetic energy k (m²/s²) and ε (m²/s³, k-ε) or ω (1/s, SST), per cell.
    pub(crate) k: Vec<f64>,
    pub(crate) w: Vec<f64>,
    /// Eddy viscosity ν_t (m²/s) per cell.
    pub(crate) nut: Vec<f64>,
    /// y⁺ of the cells next to a wall (0 elsewhere).
    pub(crate) yplus: Vec<f64>,
    /// Wall distance (m) per fluid cell.
    pub(crate) y: Vec<f64>,
    /// Per cell: bit 2a (−) / 2a + 1 (+) when that side of the cell is a wall; `inlet` the same for inlets.
    walls: Vec<u8>,
    inlet: Vec<u8>,
    k_in: f64,
    w_in: f64,
    nu: f64,
    k_min: f64,
    w_min: f64,
}

/// The neighbour of cell (i, j, k) on side s (0: −, 1: +) of axis a, if it is inside the grid.
fn neighbour(g: &Grid, ijk: [usize; 3], a: usize, s: usize) -> Option<usize> {
    let mut q = [ijk[0] as isize, ijk[1] as isize, ijk[2] as isize];
    q[a] += if s == 1 { 1 } else { -1 };
    if q[a] < 0 || q[a] as usize >= g.n[a] { return None; }
    Some(g.c(q[0] as usize, q[1] as usize, q[2] as usize))
}

fn ijk_of(g: &Grid, c: usize) -> [usize; 3] { [c % g.n[0], (c / g.n[0]) % g.n[1], c / (g.n[0] * g.n[1])] }

impl Rans {
    /// `fk`, `fv`: the solver's face kinds and fixed velocities; `side_wall`: the domain sides (−x, +x,
    /// −y, +y, −z, +z) that are no-slip walls. The inflow's turbulence: intensity I (k = 1.5 (I U)²) and
    /// the ratio of eddy to molecular viscosity (ν_t = r ν).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn new(kind: Kind, g: &Grid, fk: &[Vec<u8>], fv: &[Vec<f64>], side_wall: [bool; 6], nu: f64, hm: f64, u_ref: f64, intensity: f64, ratio: f64) -> Rans {
        let ncell = g.cell.len();
        let mut walls = vec![0u8; ncell];
        let mut inlet = vec![0u8; ncell];
        for c in 0..ncell {
            if g.cell[c] != 0 { continue; }
            let ijk = ijk_of(g, c);
            for a in 0..3 { for s in 0..2 {
                let mut fi = ijk;
                if s == 1 { fi[a] += 1; }
                let fid = g.f(a, fi[0], fi[1], fi[2]);
                let bit = 1u8 << (2 * a + s);
                match neighbour(g, ijk, a, s) {
                    Some(nb) if g.cell[nb] == 0 => {}
                    Some(_) => {
                        // Fluid against a solid (or the outside of an internal flow's fluid body): a wall,
                        // unless a picked inlet blows in or an outlet lets out there.
                        if fk[a][fid] == FIXED && fv[a][fid] == 0.0 { walls[c] |= bit; } else if fk[a][fid] == FIXED { inlet[c] |= bit; }
                    }
                    None => {
                        if fk[a][fid] == FIXED && fv[a][fid] != 0.0 { inlet[c] |= bit; } else if side_wall[2 * a + s] { walls[c] |= bit; }
                    }
                }
            } }
        }
        // Wall distance: the nearest wall point carried from cell to cell (a vector distance transform;
        // within a fraction of a cell of the true distance).
        let big = 1e10 * hm;
        let mut y = vec![big; ncell];
        let mut seed = vec![[f64::NAN; 3]; ncell];
        let mut queue = std::collections::VecDeque::new();
        for c in 0..ncell {
            if walls[c] == 0 { continue; }
            let ijk = ijk_of(g, c);
            let p = g.centre(ijk[0], ijk[1], ijk[2]);
            for a in 0..3 { for s in 0..2 {
                if walls[c] & (1 << (2 * a + s)) == 0 { continue; }
                let mut q = p;
                q[a] += if s == 1 { 0.5 } else { -0.5 } * g.h;
                if 0.5 * hm < y[c] { y[c] = 0.5 * hm; seed[c] = q; }
            } }
            queue.push_back(c);
        }
        while let Some(c) = queue.pop_front() {
            let ijk = ijk_of(g, c);
            for a in 0..3 { for s in 0..2 {
                let Some(nb) = neighbour(g, ijk, a, s) else { continue };
                if g.cell[nb] != 0 { continue; }
                let q = ijk_of(g, nb);
                let p = g.centre(q[0], q[1], q[2]);
                let d = ((p[0] - seed[c][0]).powi(2) + (p[1] - seed[c][1]).powi(2) + (p[2] - seed[c][2]).powi(2)).sqrt() * hm / g.h;
                if d < y[nb] - 1e-9 * hm { y[nb] = d; seed[nb] = seed[c]; queue.push_back(nb); }
            } }
        }
        let k_in = (1.5 * (intensity * u_ref).powi(2)).max(1e-10);
        let nut_in = (ratio * nu).max(1e-3 * nu);
        let w_in = match kind { Kind::KEpsilon => CMU * k_in * k_in / nut_in, Kind::KOmegaSst => k_in / nut_in };
        let k = vec![k_in; ncell];
        let w = vec![w_in; ncell];
        Rans { kind, k, w, nut: vec![nut_in; ncell], yplus: vec![0.0; ncell], y, walls, inlet, k_in, w_in, nu, k_min: 1e-8 * k_in, w_min: 1e-8 * w_in }
    }

    /// One step with the face velocities `vel` (m/s); returns the momentum viscosity per cell between
    /// fluid faces (ν + ν_t; ν outside the fluid) and into a wall (next to a wall the wall-function value;
    /// elsewhere the same). `unit`: model units to metres.
    pub(crate) fn step(&mut self, g: &Grid, vel: &[Vec<f64>], dt: f64, hm: f64, unit: f64) -> (Vec<f64>, Vec<f64>) {
        let ncell = g.cell.len();
        let nu = self.nu;
        let fluid = |c: usize| g.cell[c] == 0;
        // Cell-centred velocity.
        let mut uc = vec![[0.0; 3]; ncell];
        for c in 0..ncell {
            if !fluid(c) { continue; }
            let [i, j, k] = ijk_of(g, c);
            uc[c] = [
                0.5 * (vel[0][g.f(0, i, j, k)] + vel[0][g.f(0, i + 1, j, k)]),
                0.5 * (vel[1][g.f(1, i, j, k)] + vel[1][g.f(1, i, j + 1, k)]),
                0.5 * (vel[2][g.f(2, i, j, k)] + vel[2][g.f(2, i, j, k + 1)]),
            ];
        }
        // ∂f/∂x_a at a cell: neighbours in the fluid a cell away; a wall's value (`wall`) half a cell
        // away; elsewhere no change across the side.
        let walls = &self.walls;
        let deriv = |c: usize, ijk: [usize; 3], a: usize, val: &dyn Fn(usize) -> f64, wall: Option<f64>| -> f64 {
            let mut v = [0.0; 2];
            let mut d = [0.0; 2];
            for s in 0..2 {
                match neighbour(g, ijk, a, s) {
                    Some(nb) if fluid(nb) => { v[s] = val(nb); d[s] = 1.0; }
                    _ => {
                        if let (Some(wv), true) = (wall, walls[c] & (1 << (2 * a + s)) != 0) { v[s] = wv; d[s] = 0.5; } else { v[s] = val(c); d[s] = 1.0; }
                    }
                }
            }
            (v[1] - v[0]) / ((d[0] + d[1]) * hm)
        };
        // Strain rate S = √(2 S_ij S_ij) per cell.
        let mut strain = vec![0.0; ncell];
        for c in 0..ncell {
            if !fluid(c) { continue; }
            let ijk = ijk_of(g, c);
            let mut gr = [[0.0; 3]; 3];
            for comp in 0..3 { for a in 0..3 { gr[comp][a] = deriv(c, ijk, a, &|x| uc[x][comp], Some(0.0)); } }
            let mut s2 = 0.0;
            for p in 0..3 { for q in 0..3 { let sij = 0.5 * (gr[p][q] + gr[q][p]); s2 += 2.0 * sij * sij; } }
            strain[c] = s2.sqrt();
        }
        // Friction velocity of the wall cells (the speed along the walls at half a cell).
        let mut utau = vec![0.0; ncell];
        let mut ut_of = vec![0.0; ncell];
        for c in 0..ncell {
            if !fluid(c) || self.walls[c] == 0 { continue; }
            let mut u = uc[c];
            for a in 0..3 { if self.walls[c] & (0b11 << (2 * a)) != 0 { u[a] = 0.0; } }
            let ut = (u[0] * u[0] + u[1] * u[1] + u[2] * u[2]).sqrt();
            ut_of[c] = ut;
            utau[c] = friction_velocity(ut, self.y[c], nu);
            self.yplus[c] = utau[c] * self.y[c] / nu;
        }
        // SST blending per cell (F1, F2) from the previous fields.
        let (k0, w0) = (self.k.clone(), self.w.clone());
        let mut f1 = vec![0.0; ncell];
        let mut f2 = vec![0.0; ncell];
        let mut cross = vec![0.0; ncell];
        if self.kind == Kind::KOmegaSst {
            for c in 0..ncell {
                if !fluid(c) { continue; }
                let ijk = ijk_of(g, c);
                let (k, w, y) = (k0[c], w0[c].max(self.w_min), self.y[c]);
                let mut dkdw = 0.0;
                for a in 0..3 { dkdw += deriv(c, ijk, a, &|x| k0[x], None) * deriv(c, ijk, a, &|x| w0[x], None); }
                cross[c] = 2.0 * SW2 * dkdw / w;
                let cd = cross[c].max(1e-10);
                let arg1 = ((k.sqrt() / (BSTAR * w * y)).max(500.0 * nu / (y * y * w))).min(4.0 * SW2 * k / (cd * y * y));
                f1[c] = arg1.powi(4).tanh();
                let arg2 = (2.0 * k.sqrt() / (BSTAR * w * y)).max(500.0 * nu / (y * y * w));
                f2[c] = (arg2 * arg2).tanh();
            }
        }
        // Diffusivities of k and of ε / ω per cell (explicit: held below the stability limit).
        let cap = 0.15 * hm * hm / dt;
        let (gk, gw): (Vec<f64>, Vec<f64>) = (0..ncell).map(|c| {
            let nt = self.nut[c];
            match self.kind {
                Kind::KEpsilon => (nu + nt / SIG_K, nu + nt / SIG_E),
                Kind::KOmegaSst => { let b = f1[c]; (nu + (b * SK1 + (1.0 - b) * SK2) * nt, nu + (b * SW1 + (1.0 - b) * SW2) * nt) }
            }
        }).unzip();
        let lap = |c: usize, ijk: [usize; 3], f: &[f64], gam: &[f64], inflow: f64| -> f64 {
            let mut s = 0.0;
            for a in 0..3 { for side in 0..2 {
                match neighbour(g, ijk, a, side) {
                    Some(nb) if fluid(nb) => s += (0.5 * (gam[c] + gam[nb])).min(cap) * (f[nb] - f[c]),
                    _ => if self.inlet[c] & (1 << (2 * a + side)) != 0 { s += gam[c].min(cap) * 2.0 * (inflow - f[c]); },
                }
            } }
            s / (hm * hm)
        };
        let mut kn = k0.clone();
        let mut wn = w0.clone();
        for c in 0..ncell {
            if !fluid(c) { continue; }
            let ijk = ijk_of(g, c);
            let p = g.centre(ijk[0], ijk[1], ijk[2]);
            let vp = [sample_face(g, 0, &vel[0], p), sample_face(g, 1, &vel[1], p), sample_face(g, 2, &vel[2], p)];
            let back = [p[0] - dt * vp[0] / unit, p[1] - dt * vp[1] / unit, p[2] - dt * vp[2] / unit];
            // (From an inlet: the inflow's values.)
            let from_inlet = self.inlet[c] != 0 && outside_fluid(g, back);
            let ka = if from_inlet { self.k_in } else { sample_cell(g, &k0, back, true) };
            let wa = if from_inlet { self.w_in } else { sample_cell(g, &w0, back, true) };
            let dk = lap(c, ijk, &k0, &gk, self.k_in);
            let dw = lap(c, ijk, &w0, &gw, self.w_in);
            let (k, w) = (k0[c].max(self.k_min), w0[c].max(self.w_min));
            let s2 = strain[c] * strain[c];
            match self.kind {
                Kind::KEpsilon => {
                    // P = ν_t S², limited to 10 ε (no runaway k where the flow meets a body head on).
                    let pk = (self.nut[c] * s2).min(10.0 * w);
                    kn[c] = (ka + dt * (dk + pk)) / (1.0 + dt * w / k);
                    wn[c] = (wa + dt * (dw + C1E * w / k * pk)) / (1.0 + dt * C2E * w / k);
                }
                Kind::KOmegaSst => {
                    let b = f1[c];
                    let (alpha, beta) = (b * ALPHA1 + (1.0 - b) * ALPHA2, b * BETA1 + (1.0 - b) * BETA2);
                    let pk = (self.nut[c] * s2).min(10.0 * BSTAR * k * w);
                    kn[c] = (ka + dt * (dk + pk)) / (1.0 + dt * BSTAR * w);
                    // ω's production α P̃_k / ν_t, its sink β ω², and the cross diffusion 2(1−F1)σ_ω2 ∇k·∇ω/ω
                    // (a source when positive, a sink — implicit — when negative).
                    let cd = (1.0 - b) * cross[c];
                    let prod = alpha * pk / self.nut[c].max(1e-12 * nu);
                    wn[c] = (wa + dt * (dw + prod + cd.max(0.0))) / (1.0 + dt * (beta * w + (-cd).max(0.0) / w));
                }
            }
            kn[c] = kn[c].max(self.k_min);
            wn[c] = wn[c].max(self.w_min);
        }
        // Wall functions on the first cell: in the log layer k = u_τ² / √C_μ and ε = u_τ³ / (κ y)
        // (ω = u_τ / (√β* κ y)); in the viscous sublayer k is carried as computed and ε = 2 ν k / y²
        // (ω the blend of 6 ν / (β₁ y²) and the log value).
        for c in 0..ncell {
            if !fluid(c) || self.walls[c] == 0 { continue; }
            let (ut, y) = (utau[c], self.y[c]);
            let log = self.yplus[c] >= Y_LAM;
            match self.kind {
                Kind::KEpsilon => {
                    if log { kn[c] = (ut * ut / CMU.sqrt()).max(self.k_min); wn[c] = (ut.powi(3) / (KAPPA * y)).max(self.w_min); } else { wn[c] = (2.0 * nu * kn[c] / (y * y)).max(self.w_min); }
                }
                Kind::KOmegaSst => {
                    if log { kn[c] = (ut * ut / BSTAR.sqrt()).max(self.k_min); }
                    let (wv, wl) = (6.0 * nu / (BETA1 * y * y), ut / (BSTAR.sqrt() * KAPPA * y));
                    wn[c] = (wv * wv + wl * wl).sqrt().max(self.w_min);
                }
            }
        }
        self.k = kn;
        self.w = wn;
        // Eddy viscosity.
        for c in 0..ncell {
            if !fluid(c) { self.nut[c] = 0.0; continue; }
            let (k, w) = (self.k[c], self.w[c]);
            let nt = match self.kind {
                Kind::KEpsilon => CMU * k * k / w,
                Kind::KOmegaSst => {
                    // F2 from the new fields (the limiter keeps the shear stress at a1 k in boundary layers).
                    let y = self.y[c];
                    let arg2 = (2.0 * k.sqrt() / (BSTAR * w * y)).max(500.0 * nu / (y * y * w));
                    f2[c] = (arg2 * arg2).tanh();
                    A1 * k / (A1 * w).max(strain[c] * f2[c])
                }
            };
            // Realizability (Durbin): the time scale k/ε at most 0.6 / (√3 C_μ S), so ν_t ≤ 0.6 k / (√3 S) —
            // never reached in a boundary layer's log region (there ν_t = κ u_τ y is 1/1.15 of it), but it
            // stops the run-away where ε lags behind k (a stagnation point, a coarse grid's corner): there
            // ν_t = C_μ k²/ε grows, so does its production ν_t S², and k with it. And no more than the
            // momentum step can use (its explicit diffusion's limit).
            let real = if strain[c] > 0.0 { 0.6 * k / (3f64.sqrt() * strain[c]) } else { f64::INFINITY };
            self.nut[c] = nt.min(real).min(0.15 * hm * hm / dt).clamp(0.0, 1e5 * nu);
        }
        // Momentum viscosity: ν + ν_t; into a wall the value whose flux u / (h/2) carries τ_w = u_τ².
        let inner: Vec<f64> = (0..ncell).map(|c| if fluid(c) { nu + self.nut[c] } else { nu }).collect();
        let wall: Vec<f64> = (0..ncell).map(|c| {
            if fluid(c) && self.walls[c] != 0 && ut_of[c] > 0.0 { (utau[c] * utau[c] * self.y[c] / ut_of[c]).max(nu) } else { inner[c] }
        }).collect();
        (inner, wall)
    }

    /// The eddies' mixing rate ε/k (1/s) per cell (SST: β* ω), for the eddy-dissipation combustion.
    pub(crate) fn mixing_rate(&self) -> Vec<f64> {
        match self.kind {
            Kind::KEpsilon => self.k.iter().zip(&self.w).map(|(k, w)| if *k > 0.0 { w / k } else { 0.0 }).collect(),
            Kind::KOmegaSst => self.w.iter().map(|w| BSTAR * w).collect(),
        }
    }

    /// Dissipation rate ε (m²/s³) per cell (SST: β* k ω).
    pub(crate) fn epsilon(&self) -> Vec<f64> {
        match self.kind {
            Kind::KEpsilon => self.w.clone(),
            Kind::KOmegaSst => self.k.iter().zip(&self.w).map(|(k, w)| BSTAR * k * w).collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_log_law_gives_the_friction_velocity() {
        // u_τ = 0.5 m/s, y = 1 mm in air: y⁺ ≈ 33, u = u_τ ln(E y⁺) / κ.
        let (nu, y, ut) = (1.5e-5, 1e-3, 0.5);
        let u = ut * (E_LOG * ut * y / nu).ln() / KAPPA;
        assert!((friction_velocity(u, y, nu) - ut).abs() < 1e-6 * ut);
        // In the viscous sublayer: u = u_τ² y / ν.
        let ut = 0.05;
        let u = ut * ut * 1e-4 / nu;
        assert!((friction_velocity(u, 1e-4, nu) - ut).abs() < 1e-9);
    }

    /// A closed box of still fluid filled with turbulence: no strain, so only decay is left, and it has
    /// closed forms — k-ε: k = k₀ (1 + (C₂−1) ε₀ t / k₀)^(−1/(C₂−1)); SST far from walls (F1 = 0, the
    /// outer set): ω = ω₀ / (1 + β₂ ω₀ t), k = k₀ (1 + β₂ ω₀ t)^(−β*/β₂).
    fn decay(kind: Kind) -> (f64, f64, f64) {
        let n = [6, 6, 6];
        let g = Grid { n, lo: [0.0; 3], h: 1.0, cell: vec![0; 216] };
        let fk: Vec<Vec<u8>> = (0..3).map(|d| vec![FIXED; { let mut m = n; m[d] += 1; m[0] * m[1] * m[2] }]).collect();
        let fv: Vec<Vec<f64>> = fk.iter().map(|v| vec![0.0; v.len()]).collect();
        let nu = 1e-5;
        // Slip sides: no walls, so no wall functions and y is "far" everywhere.
        let mut r = Rans::new(kind, &g, &fk, &fv, [false; 6], nu, 0.01, 1.0, 0.1, 100.0);
        let (k0, w0) = (r.k[0], r.w[0]);
        let dt = 1e-3;
        let steps = 2000;
        for _ in 0..steps { let _ = r.step(&g, &fv, dt, 0.01, 0.01); }
        let t = dt * steps as f64;
        let exact = match kind {
            Kind::KEpsilon => k0 * (1.0 + (C2E - 1.0) * w0 * t / k0).powf(-1.0 / (C2E - 1.0)),
            Kind::KOmegaSst => k0 * (1.0 + BETA2 * w0 * t).powf(-BSTAR / BETA2),
        };
        (r.k[100], exact, k0)
    }

    #[test]
    fn k_epsilon_turbulence_decays_as_its_closed_form() {
        let (k, exact, k0) = decay(Kind::KEpsilon);
        assert!(k < 0.5 * k0, "decays: {k} of {k0}");
        assert!((k - exact).abs() < 0.02 * exact, "k {k} vs {exact}");
    }

    #[test]
    fn sst_turbulence_far_from_walls_decays_as_its_closed_form() {
        let (k, exact, k0) = decay(Kind::KOmegaSst);
        assert!(k < 0.8 * k0, "decays: {k} of {k0}");
        assert!((k - exact).abs() < 0.02 * exact, "k {k} vs {exact}");
    }
}
