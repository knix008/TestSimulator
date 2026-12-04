//! Species transport and combustion for the Cartesian flow solver (cfd.rs). Three mass fractions per
//! cell — fuel, oxygen and products (the rest is inert nitrogen) — carried by the flow (semi-Lagrangian),
//! diffused with ν/Sc + ν_t/Sc_t (explicit, in as many sub-steps as stability asks), and, with
//! combustion, burned in one global step fuel + s O₂ → (1 + s) products by the eddy-dissipation model
//! (Magnussen): the rate A (ε/k) min(Y_F, Y_O/s), the mixing of the eddies, so the flame sits where fuel
//! and air meet. The heat it releases, Δh_c per kilogram of fuel, goes to the temperature equation. The
//! flow stays incompressible (the heat does not expand the gas).

use crate::cfd::{Grid, FIXED, OUT};

/// Air's oxygen mass fraction.
pub(crate) const AIR_O2: f64 = 0.233;
/// Eddy-dissipation constant A (Magnussen and Hjertager).
const EDM_A: f64 = 4.0;

#[derive(Clone, Copy, Debug)]
pub(crate) struct Fuel {
    /// Heat of combustion (J/kg of fuel, lower heating value).
    pub(crate) heat: f64,
    /// Oxygen it takes (kg O₂ per kg of fuel).
    pub(crate) stoich: f64,
}

impl Fuel {
    pub(crate) fn of(name: &str) -> Fuel {
        match name {
            // C₃H₈ + 5 O₂: 160/44.
            "propane" => Fuel { heat: 46.35e6, stoich: 3.636 },
            // 2 H₂ + O₂: 32/4.
            "hydrogen" => Fuel { heat: 119.96e6, stoich: 7.937 },
            // C₂H₅OH (vapour) + 3 O₂: 96/46.
            "ethanol" => Fuel { heat: 26.8e6, stoich: 2.084 },
            // CH₄ + 2 O₂: 64/16.
            _ => Fuel { heat: 50.0e6, stoich: 3.989 },
        }
    }
}

pub(crate) struct Species {
    pub(crate) fuel: Vec<f64>,
    pub(crate) ox: Vec<f64>,
    pub(crate) prod: Vec<f64>,
    /// Fuel burned (kg/m³·s) per cell, the last step.
    pub(crate) rate: Vec<f64>,
    /// The inflow's fuel fraction on each inlet side of a cell (bit 2a + s of `inlet`), else none.
    inlet: Vec<u8>,
    /// Per cell: the sides that are outlets (open).
    open: Vec<u8>,
    inflow: std::collections::HashMap<(usize, u8), f64>,
    pub(crate) spec: Fuel,
    pub(crate) combustion: bool,
    schmidt: f64,
    /// Fuel burned (kg/s) and heat released (W), summed the last step.
    pub(crate) burned: f64,
    pub(crate) heat: f64,
}

fn ijk_of(g: &Grid, c: usize) -> [usize; 3] { [c % g.n[0], (c / g.n[0]) % g.n[1], c / (g.n[0] * g.n[1])] }

fn neighbour(g: &Grid, ijk: [usize; 3], a: usize, s: usize) -> Option<usize> {
    let mut q = [ijk[0] as isize, ijk[1] as isize, ijk[2] as isize];
    q[a] += if s == 1 { 1 } else { -1 };
    if q[a] < 0 || q[a] as usize >= g.n[a] { return None; }
    Some(g.c(q[0] as usize, q[1] as usize, q[2] as usize))
}

impl Species {
    /// `face_fuel`: the fuel fraction of each inlet face (NaN where none is given: air); `init`: the fuel
    /// fraction each cell starts with.
    pub(crate) fn new(g: &Grid, fk: &[Vec<u8>], fv: &[Vec<f64>], face_fuel: &[Vec<f64>], init: Vec<f64>, spec: Fuel, combustion: bool, schmidt: f64) -> Species {
        let ncell = g.cell.len();
        let mut inlet = vec![0u8; ncell];
        let mut open = vec![0u8; ncell];
        let mut inflow = std::collections::HashMap::new();
        for c in 0..ncell {
            if g.cell[c] != 0 { continue; }
            let ijk = ijk_of(g, c);
            for a in 0..3 { for s in 0..2 {
                if matches!(neighbour(g, ijk, a, s), Some(nb) if g.cell[nb] == 0) { continue; }
                let mut fi = ijk;
                if s == 1 { fi[a] += 1; }
                let fid = g.f(a, fi[0], fi[1], fi[2]);
                if fk[a][fid] == FIXED && fv[a][fid] != 0.0 {
                    let bit = (2 * a + s) as u8;
                    inlet[c] |= 1 << bit;
                    let y = face_fuel[a][fid];
                    inflow.insert((c, bit), if y.is_finite() { y.clamp(0.0, 1.0) } else { 0.0 });
                } else if fk[a][fid] == OUT {
                    open[c] |= 1 << (2 * a + s);
                }
            } }
        }
        let fuel: Vec<f64> = init.iter().map(|y| y.clamp(0.0, 1.0)).collect();
        let ox: Vec<f64> = fuel.iter().map(|y| AIR_O2 * (1.0 - y)).collect();
        Species { prod: vec![0.0; ncell], rate: vec![0.0; ncell], fuel, ox, inlet, open, inflow, spec, combustion, schmidt: schmidt.max(1e-3), burned: 0.0, heat: 0.0 }
    }

    /// One step with the (projected, divergence-free) face velocities `vel` (m/s); `nu_eff`: the momentum viscosity per cell
    /// (ν + ν_t), so ν_t = nu_eff − ν; `mix`: the eddies' mixing rate ε/k per cell (1/s) from a two-equation
    /// model — without one, the diffusion's own rate over a cell, (ν + ν_t)/h². Returns the heat released
    /// per cell (W/m³), with the gas density `rho`.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn step(&mut self, g: &Grid, vel: &[Vec<f64>], dt: f64, hm: f64, unit: f64, nu: f64, nu_eff: &[f64], mix: Option<&[f64]>, rho: f64) -> Vec<f64> {
        let ncell = g.cell.len();
        let fluid = |c: usize| g.cell[c] == 0;
        // Transport, conservative — finite volumes on the projected (divergence-free) face fluxes, so what
        // leaves a cell enters the next and the elements balance: upwind advection and Γ = ν/Sc + ν_t/Sc_t
        // diffusion, in sub-steps short enough for both (a cell's outflow at most 0.9 of it, Γ Δt ≤ 0.15 h²).
        let _ = unit;
        const SC_T: f64 = 0.7;
        let gam: Vec<f64> = (0..ncell).map(|c| if fluid(c) { nu / self.schmidt + (nu_eff[c] - nu).max(0.0) / SC_T } else { 0.0 }).collect();
        let gmax = gam.iter().cloned().fold(0.0, f64::max);
        // The velocity out of a cell through its side s (0: −, 1: +) of axis a.
        let out_vel = |ijk: [usize; 3], a: usize, s: usize| -> f64 {
            let mut fi = ijk;
            if s == 1 { fi[a] += 1; }
            let u = vel[a][g.f(a, fi[0], fi[1], fi[2])];
            if s == 1 { u } else { -u }
        };
        let mut outflow: f64 = 0.0;
        for c in 0..ncell {
            if !fluid(c) { continue; }
            let ijk = ijk_of(g, c);
            let mut o = 0.0;
            for a in 0..3 { for s in 0..2 { o += out_vel(ijk, a, s).max(0.0); } }
            outflow = outflow.max(o);
        }
        let subs = ((dt * outflow / (0.9 * hm)).ceil().max((dt * gmax / (0.15 * hm * hm)).ceil()) as usize).clamp(1, 400);
        let sdt = dt / subs as f64;
        let cap = 0.15 * hm * hm / sdt;
        let mut fields = [self.fuel.clone(), self.ox.clone(), self.prod.clone()];
        for _ in 0..subs {
            for (fi, f) in fields.iter_mut().enumerate() {
                let old = f.clone();
                for c in 0..ncell {
                    if !fluid(c) { continue; }
                    let ijk = ijk_of(g, c);
                    let (mut adv, mut dif) = (0.0, 0.0);
                    for a in 0..3 { for side in 0..2 {
                        let u = out_vel(ijk, a, side);
                        match neighbour(g, ijk, a, side) {
                            Some(nb) if fluid(nb) => {
                                adv -= u * if u > 0.0 { old[c] } else { old[nb] };
                                dif += (0.5 * (gam[c] + gam[nb])).min(cap) * (old[nb] - old[c]);
                            }
                            _ => {
                                let bit = (2 * a + side) as u8;
                                if self.inlet[c] & (1 << bit) != 0 {
                                    let yf = self.inflow[&(c, bit)];
                                    let y_in = match fi { 0 => yf, 1 => AIR_O2 * (1.0 - yf), _ => 0.0 };
                                    adv -= u * if u > 0.0 { old[c] } else { y_in };
                                    dif += gam[c].min(cap) * 2.0 * (y_in - old[c]);
                                } else if self.open[c] & (1 << bit) != 0 {
                                    // An outlet: out with the cell's value (and back in with it, no change across).
                                    adv -= u * old[c];
                                }
                            }
                        }
                    } }
                    f[c] = (old[c] + sdt * (adv / hm + dif / (hm * hm))).clamp(0.0, 1.0);
                }
            }
        }
        let [mut yf, mut yo, mut yp] = fields;
        // Combustion: the limiting reactant burns as exp(−A (ε/k) Δt) (exact for the step, never more
        // than there is).
        let mut q = vec![0.0; ncell];
        self.burned = 0.0;
        self.heat = 0.0;
        for c in 0..ncell {
            self.rate[c] = 0.0;
            if !self.combustion || !fluid(c) { continue; }
            let r = match mix { Some(m) => m[c], None => nu_eff[c] / (hm * hm) }.max(0.0);
            let m = yf[c].min(yo[c] / self.spec.stoich);
            if m <= 0.0 || r <= 0.0 { continue; }
            let burn = m * (1.0 - (-EDM_A * r * dt).exp());
            yf[c] -= burn;
            yo[c] = (yo[c] - self.spec.stoich * burn).max(0.0);
            yp[c] += (1.0 + self.spec.stoich) * burn;
            self.rate[c] = rho * burn / dt;
            q[c] = self.rate[c] * self.spec.heat;
            self.burned += self.rate[c] * hm.powi(3);
            self.heat += q[c] * hm.powi(3);
        }
        self.fuel = yf;
        self.ox = yo;
        self.prod = yp;
        q
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fuels_burn_with_their_oxygen_and_heat() {
        // Methane: 2 O₂ (64) per CH₄ (16), about 50 MJ/kg.
        let m = Fuel::of("methane");
        assert!((m.stoich - 64.0 / 16.04).abs() < 0.01);
        assert!((m.heat - 50e6).abs() < 1e6);
        // Hydrogen: 8 kg O₂ per kg, 120 MJ/kg.
        let h = Fuel::of("hydrogen");
        assert!((h.stoich - 7.94).abs() < 0.01 && h.heat > 119e6);
    }

    /// A still, closed box (no inlets) with a fixed mixing rate burns its premixed lean charge to
    /// completion, keeping the elements: Y_O falls by s ΔY_F and the products gain (1 + s) ΔY_F.
    #[test]
    fn a_premixed_charge_burns_out_keeping_the_elements() {
        let n = [4, 4, 4];
        let g = Grid { n, lo: [0.0; 3], h: 1.0, cell: vec![0; 64] };
        let fk: Vec<Vec<u8>> = (0..3).map(|d| vec![FIXED; { let mut m = n; m[d] += 1; m[0] * m[1] * m[2] }]).collect();
        let fv: Vec<Vec<f64>> = fk.iter().map(|v| vec![0.0; v.len()]).collect();
        let ff: Vec<Vec<f64>> = fk.iter().map(|v| vec![f64::NAN; v.len()]).collect();
        let spec = Fuel::of("methane");
        let mut s = Species::new(&g, &fk, &fv, &ff, vec![0.02; 64], spec, true, 0.7);
        let (f0, o0) = (s.fuel[0], s.ox[0]);
        let mix = vec![50.0; 64];
        let mut heat = 0.0;
        for _ in 0..200 { let q = s.step(&g, &fv, 1e-3, 0.01, 0.01, 1.5e-5, &vec![1.5e-5; 64], Some(&mix), 1.2); heat += q[0] * 1e-3; }
        assert!(s.fuel[0] < 1e-6 * f0, "fuel left {}", s.fuel[0]);
        assert!((s.ox[0] - (o0 - spec.stoich * f0)).abs() < 1e-9);
        assert!((s.prod[0] - (1.0 + spec.stoich) * f0).abs() < 1e-9);
        // The heat per volume: ρ Y_F Δh_c.
        assert!((heat - 1.2 * f0 * spec.heat).abs() < 1e-6 * heat, "heat {heat}");
    }
}
