//! Solves the finite elements of `structure.rs`: gravity, wind (KDS 41 12 00) and earthquake by the
//! response spectrum of the building's own vibrations (KDS 41 17 00), with the push of the weight on
//! the leaning frame (P-Δ). Every combination is checked against the strength of every member.
use crate::check::Issue;
use crate::design::{self, Curves, Cut, Use};
use crate::fem::*;
use crate::geom::*;
use crate::ground::{self, Feet};
use crate::mesh::*;
use crate::model::*;
use crate::structure::*;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Default, Serialize)]
pub struct Force {
    pub id: Id,
    /// kN and kNm, the largest over all combinations; for slabs kNm for each metre
    pub axial: f64,
    pub shear: f64,
    pub moment: f64,
    /// Use of its strength, what rules it and in which combination
    pub ratio: f64,
    pub by: String,
    pub combo: String,
    /// Sag in use, mm, and what is allowed
    pub sag: f64,
    pub limit: f64,
    /// Bars a concrete member needs, mm², and in words
    pub steel: f64,
    pub bars: String,
    /// Bars that are drawn, mm²
    pub given: f64,
}
#[derive(Clone, Debug, Default, Serialize)]
pub struct Mode {
    /// Seconds, and the share of the weight that moves along x and y
    pub period: f64,
    pub x: f64,
    pub y: f64,
}
#[derive(Clone, Debug, Default, Serialize)]
pub struct Storey {
    pub name: String,
    pub z: f64,
    /// Drift of the storey as a share of its height: wind, earthquake; and the shear of an earthquake, kN
    pub wind: f64,
    pub quake: f64,
    pub shear: f64,
}
#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    pub forces: Vec<Force>,
    /// Dead and live, kN; what the supports take; what found nothing to rest on
    pub load: f64,
    pub reaction: f64,
    pub lost: f64,
    pub dead: f64,
    pub live: f64,
    /// The largest sideways shift under wind, mm
    pub sway: f64,
    pub nodes: usize,
    pub bars: usize,
    pub panels: usize,
    pub unknowns: usize,
    pub supports: usize,
    /// (combination, highest use)
    pub combos: Vec<(String, f64)>,
    pub modes: Vec<Mode>,
    pub storeys: Vec<Storey>,
    /// kN at the foot along x and y
    pub wind: [f64; 2],
    pub quake: [f64; 2],
    /// Response factor used, spectral values SDS and SD1 (g)
    pub r: f64,
    pub sds: f64,
    pub sd1: f64,
    pub issues: Vec<Issue>,
}

/// How much of each kind of load counts: dead, live, snow, wind, seismic.
pub type Factors = BTreeMap<String, f64>;

/// What goes together: `info.combos` = [{name, f: {dead: 1.2, live: 1.6}}], or those of KDS 41 12 00.
pub fn combos(d: &Doc) -> Vec<(String, Factors)> {
    let own: Vec<(String, Factors)> = d.info.get("combos").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|c| Some((c["name"].as_str()?.to_string(), serde_json::from_value(c["f"].clone()).ok()?))).collect();
    if !own.is_empty() {
        return own;
    }
    const LIST: &[(&str, &[(&str, f64)])] = &[
        ("1.4D", &[("dead", 1.4)]),
        ("1.2D+1.6L+0.5S", &[("dead", 1.2), ("live", 1.6), ("snow", 0.5)]),
        ("1.2D+1.6S+L", &[("dead", 1.2), ("snow", 1.6), ("live", 1.)]),
        ("1.2D+1.3W+L+0.5S", &[("dead", 1.2), ("wind", 1.3), ("live", 1.), ("snow", 0.5)]),
        ("1.2D+E+L+0.2S", &[("dead", 1.2), ("seismic", 1.), ("live", 1.), ("snow", 0.2)]),
        ("0.9D+1.3W", &[("dead", 0.9), ("wind", 1.3)]),
        ("0.9D+E", &[("dead", 0.9), ("seismic", 1.)]),
    ];
    LIST.iter().map(|(n, f)| (n.to_string(), f.iter().map(|(k, v)| (k.to_string(), *v)).collect())).collect()
}

/// A combination in one direction: shares of the cases, and of the spectrum along x and y.
struct Mix {
    combo: usize,
    f: Case,
    quake: [f64; 2],
}
fn mixes(list: &[(String, Factors)]) -> Vec<Mix> {
    let mut out = vec![];
    for (combo, (_, f)) in list.iter().enumerate() {
        let k = |n: &str| f.get(n).copied().unwrap_or(0.);
        let mut base = [0.; CASES];
        (base[DEAD], base[LIVE], base[SNOW]) = (k("dead"), k("live"), k("snow"));
        let mut winds = vec![base];
        if k("wind") != 0. {
            winds = [(0, 1.), (0, -1.), (1, 1.), (1, -1.)].iter().map(|(a, s)| { let mut c = base; c[WIND[*a]] = s * k("wind"); c[WIND_OWN] = s * k("wind"); c }).collect();
        }
        for w in winds {
            if k("seismic") == 0. {
                out.push(Mix { combo, f: w, quake: [0.; 2] });
                continue;
            }
            // All of one direction with 30 % of the other.
            for q in [[1., 0.3], [0.3, 1.]] {
                for s in [1., -1.] {
                    let mut c = w;
                    c[QUAKE_OWN] = s * k("seismic");
                    out.push(Mix { combo, f: c, quake: q.map(|v| v * k("seismic")) });
                }
            }
        }
    }
    out
}

/// Site coefficients for ground classes 1 … 5 at 0.1, 0.2 and 0.3 g (KDS 17 10 00).
const FA: [[f64; 3]; 5] = [[1.12; 3], [1.4, 1.4, 1.3], [1.7, 1.5, 1.3], [1.6, 1.4, 1.2], [1.8, 1.3, 1.3]];
const FV: [[f64; 3]; 5] = [[0.84; 3], [1.5, 1.4, 1.3], [1.7, 1.6, 1.5], [2.2, 2., 1.8], [3., 2.7, 2.4]];
fn site(t: &[[f64; 3]; 5], class: usize, s: f64) -> f64 {
    let r = t[class.clamp(1, 5) - 1];
    let x = (s / 0.1 - 1.).clamp(0., 2.);
    let i = (x.floor() as usize).min(1);
    r[i] + (r[i + 1] - r[i]) * (x - i as f64)
}

/// The unknowns, and which of them each movement of a node is.
struct Net {
    dof: Vec<[Dof; 6]>,
    masters: Vec<Option<usize>>,
    size: usize,
}

fn number(f: &Frame) -> Net {
    let n = f.nodes.len();
    let mut deck = vec![usize::MAX; n];
    f.decks.iter().enumerate().for_each(|(i, d)| d.nodes.iter().for_each(|k| deck[*k] = i));
    // Parts that do not touch are numbered one after the other.
    let mut up: Vec<usize> = (0..n + f.decks.len()).collect();
    fn root(up: &mut [usize], mut i: usize) -> usize {
        while up[i] != i {
            up[i] = up[up[i]];
            i = up[i];
        }
        i
    }
    let links = f.bars.iter().map(|b| (b.a, b.b)).chain(f.panels.iter().flat_map(|p| [(p.n[0], p.n[1]), (p.n[1], p.n[2]), (p.n[2], p.n[3])])).chain(f.decks.iter().enumerate().filter(|d| !d.1.held).flat_map(|(i, d)| d.nodes.iter().map(move |k| (*k, n + i))));
    for (a, b) in links {
        let (a, b) = (root(&mut up, a), root(&mut up, b));
        up[a] = b;
    }
    let part: Vec<usize> = (0..n + f.decks.len()).map(|i| root(&mut up, i)).collect();
    let number_by = |axis: usize| -> Net {
        let mut order: Vec<usize> = (0..n + f.decks.len()).filter(|i| *i < n || !f.decks[*i - n].held).collect();
        let place = |i: usize| -> [f64; 3] {
            let p = if i < n { f.nodes[i] } else if axis == 2 { [f64::MAX, 0., f.decks[i - n].z] } else { [f64::MAX; 3] };
            match axis { 2 => [p[2].round(), p[0], p[1]], 0 => [(p[0] / 10.).round(), p[2], p[1]], _ => [(p[1] / 10.).round(), p[2], p[0]] }
        };
        order.sort_by(|a, b| part[*a].cmp(&part[*b]).then(place(*a).partial_cmp(&place(*b)).unwrap()));
        let mut net = Net { dof: vec![[HELD; 6]; n], masters: vec![None; f.decks.len()], size: 0 };
        let mut own = vec![[HELD; 6]; n];
        for i in order {
            if i >= n {
                net.masters[i - n] = Some(net.size);
                net.size += 3;
                continue;
            }
            let held = f.held.get(&i).copied().unwrap_or([false; 6]);
            for c in 0..6 {
                if !held[c] && !(deck[i] != usize::MAX && matches!(c, 0 | 1 | 5)) {
                    own[i][c] = free(net.size);
                    net.size += 1;
                }
            }
        }
        for i in 0..n {
            net.dof[i] = own[i];
            if deck[i] == usize::MAX || f.held.get(&i).is_some_and(|h| h[0]) {
                continue;
            }
            if let Some(m) = net.masters[deck[i]] {
                let r = p2(f.nodes[i][0], f.nodes[i][1]) - f.decks[deck[i]].at;
                net.dof[i][0] = [(m, 1.), (m + 2, -r.y)];
                net.dof[i][1] = [(m + 1, 1.), (m + 2, r.x)];
                net.dof[i][5] = free(m + 2);
            }
        }
        net
    };
    // Whichever way keeps the matrix narrowest.
    (0..3).map(number_by).map(|n| { let c = cost(f, &n); (c, n) }).min_by(|a, b| a.0.total_cmp(&b.0)).unwrap().1
}
fn cost(f: &Frame, net: &Net) -> f64 {
    let mut first: Vec<usize> = (0..net.size).collect();
    let mut widen = |nodes: &[usize]| {
        let all = || nodes.iter().flat_map(|n| net.dof[*n].iter().flatten().filter(|d| d.0 != usize::MAX).map(|d| d.0));
        let lo = all().min().unwrap_or(0);
        all().for_each(|i| first[i] = first[i].min(lo));
    };
    f.bars.iter().for_each(|b| widen(&[b.a, b.b]));
    f.panels.iter().for_each(|p| widen(&p.n));
    first.iter().enumerate().map(|(i, f)| ((i - f) as f64).powi(2)).sum()
}

struct Solver<'a> {
    f: &'a Frame,
    net: Net,
    bar_dofs: Vec<[Dof; 12]>,
    panel_dofs: Vec<[Dof; 24]>,
}
impl<'a> Solver<'a> {
    fn new(f: &'a Frame) -> Solver<'a> {
        let net = number(f);
        let bar_dofs = f.bars.iter().map(|b| std::array::from_fn(|i| if i < 6 { net.dof[b.a][i] } else { net.dof[b.b][i - 6] })).collect();
        let panel_dofs = f.panels.iter().map(|p| std::array::from_fn(|i| net.dof[p.n[i / 6]][i % 6])).collect();
        Solver { f, net, bar_dofs, panel_dofs }
    }
    /// `push`: the force along each bar (pull positive) and the upright stress of each panel.
    fn matrix(&self, push: Option<&(Vec<f64>, Vec<f64>)>) -> (Matrix, Vec<usize>) {
        let mut m = Matrix::new(self.net.size, self.bar_dofs.iter().map(|d| &d[..]).chain(self.panel_dofs.iter().map(|d| &d[..])));
        for (i, (b, d)) in self.f.bars.iter().zip(&self.bar_dofs).enumerate() {
            let mut k = b.k;
            if let Some(p) = push {
                let g = bar_pull(p.0[i], b.l);
                (0..12).for_each(|r| (0..12).for_each(|c| k[r][c] += g[r][c]));
            }
            let k = turned(&k, &b.t);
            m.add(d, |r, c| k[r][c]);
        }
        let mut last: Option<(usize, P2, M24)> = None;
        for (i, (p, d)) in self.f.panels.iter().zip(&self.panel_dofs).enumerate() {
            if !last.as_ref().is_some_and(|l| l.0 == p.k && l.1.dist(p.u) < 1e-9) {
                last = Some((p.k, p.u, panel_turned(&self.f.panel_k[p.k], &panel_axes(p.u))));
            }
            let k = &last.as_ref().unwrap().2;
            m.add(d, |r, c| k[r][c]);
            if let Some(q) = push {
                let g = panel_turned(&panel_pull(q.1[i], p.t, p.a, p.b), &panel_axes(p.u));
                m.add(d, |r, c| g[r][c]);
            }
        }
        let loose = m.factor();
        (m, loose)
    }
    /// The nodes a list of unknowns belongs to.
    fn owners(&self, loose: &[usize]) -> BTreeSet<Id> {
        let set: BTreeSet<usize> = loose.iter().copied().collect();
        let hit = |d: &[Dof]| d.iter().flatten().any(|x| x.1 == 1. && set.contains(&x.0));
        self.f.bars.iter().zip(&self.bar_dofs).filter(|x| hit(&x.1[..])).map(|x| x.0.id).chain(self.f.panels.iter().zip(&self.panel_dofs).filter(|x| hit(&x.1[..])).map(|x| x.0.id)).collect()
    }
    /// Forces a bar puts on its ends for movements `u`, in its own axes.
    fn bar_ends(&self, i: usize, u: &[f64]) -> [f64; 12] {
        let (b, d) = (&self.f.bars[i], &self.bar_dofs[i]);
        let own = into(&b.t, &std::array::from_fn::<f64, 12, _>(|k| moved(u, &d[k])));
        std::array::from_fn(|r| (0..12).map(|c| b.k[r][c] * own[c]).sum())
    }
    fn panel_ends(&self, i: usize, u: &[f64]) -> [f64; 24] {
        let (p, d) = (&self.f.panels[i], &self.panel_dofs[i]);
        let own = into(&panel_axes(p.u), &std::array::from_fn::<f64, 24, _>(|k| moved(u, &d[k])));
        let k = &self.f.panel_k[p.k];
        std::array::from_fn(|r| (0..24).map(|c| k[r][c] * own[c]).sum())
    }
    /// Push, shear and moment at the foot and the head of a pier.
    fn pier(&self, p: &Pier, ends: &[[f64; 24]]) -> [Cut; 2] {
        let mut out = [[0.; 6]; 2];
        let mut x = -p.len / 2.;
        for k in &p.panels {
            let (e, a) = (&ends[*k], self.f.panels[*k].a);
            for (cut, [l, r], s) in [(0, [0, 1], 1.), (1, [3, 2], -1.)] {
                let c = &mut out[cut];
                for (n, at) in [(l, x), (r, x + a)] {
                    c[0] += s * e[n * 6 + 1];
                    c[2] += s * e[n * 6];
                    c[4] += s * (e[n * 6 + 1] * at + e[n * 6 + 5]);
                }
            }
            x += a;
        }
        out
    }
}

const PLACES: usize = 9;
/// Forces inside a bar at evenly spaced cuts, from those on its start and the loads along it.
fn inside(s: &[f64; 12], l: f64, own: V3, points: &[(f64, V3)]) -> [Cut; PLACES] {
    std::array::from_fn(|i| {
        let x = l * i as f64 / (PLACES - 1) as f64;
        let mut c = [s[0] + own[0] * x, s[1] + own[1] * x, s[2] + own[2] * x, s[3], s[4] + s[2] * x + own[2] * x * x / 2., s[5] - s[1] * x - own[1] * x * x / 2.];
        for (a, f) in points.iter().filter(|p| p.0 < x) {
            c[0] += f[0];
            c[1] += f[1];
            c[2] += f[2];
            c[4] += f[2] * (x - a);
            c[5] -= f[1] * (x - a);
        }
        c
    })
}

/// Wind on a face (kN/m²) at a height: front and back together, KDS 41 12 00.
fn gust(b: &Basis, z: f64, top: f64) -> f64 {
    if b.flat_wind > 0. {
        return b.flat_wind;
    }
    let (low, a, k, least) = if b.open { (10., 0.15, 0.71, 1.) } else { (15., 0.22, 0.45, 0.81) };
    let rise = |z: f64| if z <= low { least } else { k * z.powf(a) };
    let q = |z: f64| 0.5 * 1.22 * (b.wind * rise(z)).powi(2) / 1000.;
    2.2 * (0.8 * q(z) + 0.5 * q(top))
}

pub fn run(d: &Doc, live: f64) -> Result<Report, String> {
    let basis = Basis::of(d, live);
    let f = frame(d, &basis);
    if f.bars.is_empty() && f.panels.is_empty() && f.slabs.is_empty() {
        return Err("there are no columns or beams".into());
    }
    solve(d, &basis, f)
}

fn solve(d: &Doc, basis: &Basis, f: Frame) -> Result<Report, String> {
    let s = Solver::new(&f);
    if cost(&f, &s.net) > 1.2e11 {
        return Err("the frame is too big".into());
    }
    let mut issues = f.issues.clone();
    let list = combos(d);
    let mixes = mixes(&list);
    let size = s.net.size;
    let mut r = Report { lost: f.lost / 1e3, nodes: f.nodes.len(), bars: f.bars.len(), panels: f.panels.len(), unknowns: size, supports: f.held.len(), ..Default::default() };

    // ── loads
    let down: Vec<V3> = f.bars.iter().map(|b| b.t.map(|a| -a[2])).collect();
    let mut fixed: Vec<[[f64; 12]; 3]> = vec![];
    let mut u: Vec<Vec<f64>> = vec![vec![0.; size]; CASES];
    for (i, b) in f.bars.iter().enumerate() {
        let g = down[i];
        let mut all = [[0.; 12]; CASES];
        let add = |to: &mut [f64; 12], h: [f64; 12]| to.iter_mut().zip(h).for_each(|(a, b)| *a += b);
        add(&mut all[DEAD], held_along(g.map(|v| v * b.own), b.l));
        for (x, c) in &b.loads {
            for (case, v) in c.iter().enumerate().filter(|v| *v.1 != 0.) {
                add(&mut all[case], held(g.map(|k| k * v), *x, b.l));
            }
        }
        for (case, h) in all.iter().enumerate() {
            let h = out_of(&b.t, h);
            s.bar_dofs[i].iter().zip(h).for_each(|(d, v)| load(&mut u[case], d, v));
        }
        fixed.push([all[DEAD], all[LIVE], all[SNOW]]);
        for (case, to) in [(DEAD, &mut r.dead), (LIVE, &mut r.live)] {
            *to += b.loads.iter().map(|l| l.1[case]).sum::<f64>() / 1e3;
        }
        r.dead += b.own * b.l / 1e3;
    }
    for (n, case, way) in &f.push {
        (0..3).for_each(|c| load(&mut u[*case], &s.net.dof[*n][c], way[c]));
        match *case { DEAD => r.dead -= way[2] / 1e3, LIVE => r.live -= way[2] / 1e3, _ => {} }
    }
    r.load = r.dead + r.live;
    // Decks that move, and what lies above and below each.
    let moving: Vec<usize> = (0..f.decks.len()).filter(|k| s.net.masters[*k].is_some()).collect();
    let top = f.nodes.iter().map(|n| n[2]).fold(0., f64::max);
    let over = |a: &Deck, b: &Deck| a.paths.iter().any(|p| b.paths.iter().any(|q| contains(q, centroid(p)) || contains(p, centroid(q))));
    let under: Vec<Option<usize>> = f.decks.iter().map(|k| (0..f.decks.len()).filter(|j| f.decks[*j].z < k.z - 500. && over(k, &f.decks[*j])).max_by(|a, b| f.decks[*a].z.total_cmp(&f.decks[*b].z))).collect();
    let base = |k: usize| under[k].map_or(0., |j| f.decks[j].z.max(0.));
    for &k in &moving {
        let deck = &f.decks[k];
        let m = s.net.masters[k].unwrap();
        let above = f.decks.iter().enumerate().filter(|(j, _)| under[*j] == Some(k)).map(|(_, a)| a.z - deck.z).fold(0., f64::max);
        let tall = (above + (deck.z - base(k)).max(0.)) / 2.;
        for axis in 0..2 {
            let across = |p: &P2| if axis == 0 { p.y } else { p.x };
            let all = || deck.paths.iter().flatten();
            let (lo, hi) = all().map(across).fold((f64::MAX, f64::MIN), |a, v| (a.0.min(v), a.1.max(v)));
            let push = gust(basis, deck.z / 1e3, top / 1e3) * 1e-3 * (hi - lo) * tall;
            u[WIND[axis]][m + axis] += push;
            let mid = (lo + hi) / 2.;
            u[WIND[axis]][m + 2] += if axis == 0 { -push * (mid - deck.at.y) } else { push * (mid - deck.at.x) };
            r.wind[axis] += push / 1e3;
        }
    }

    // ── the frame as it stands, then with the push of its weight
    let (mut k, loose) = s.matrix(None);
    if !loose.is_empty() {
        let ids: Vec<Id> = s.owners(&loose).into_iter().take(40).collect();
        issues.push(Issue { level: "error", rule: "unstable", ids, value: 0. });
    }
    let mut g: Vec<f64> = u[DEAD].iter().zip(&u[LIVE]).map(|(a, b)| 1.2 * a + 0.5 * b).collect();
    k.solve(&mut g);
    let push = (
        (0..f.bars.len()).map(|i| { let e = s.bar_ends(i, &g); let h: f64 = (0..2).map(|c| [1.2, 0.5][c] * (fixed[i][c][6] - fixed[i][c][0]) / 2.).sum(); (e[6] - e[0]) / 2. - h }).collect::<Vec<_>>(),
        (0..f.panels.len()).map(|i| { let e = s.panel_ends(i, &g); let p = &f.panels[i]; ((e[13] + e[19]) - (e[1] + e[7])) / 2. / (p.a * p.t) }).collect::<Vec<_>>(),
    );
    let (second, loose2) = s.matrix(Some(&push));
    if loose2.len() > loose.len() {
        let ids: Vec<Id> = s.owners(&loose2.iter().copied().filter(|i| !loose.contains(i)).collect::<Vec<_>>()).into_iter().take(40).collect();
        issues.push(Issue { level: "error", rule: "buckles", ids, value: 0. });
    } else {
        k = second;
    }

    // ── vibrations: the decks as masses on the whole frame
    let g0 = 9810.;
    let mass: Vec<f64> = moving.iter().flat_map(|k| { let d = &f.decks[*k]; [d.weight / g0, d.weight / g0, d.turn / g0] }).collect();
    let masters: Vec<usize> = moving.iter().flat_map(|k| { let m = s.net.masters[*k].unwrap(); [m, m + 1, m + 2] }).collect();
    let shapes: Vec<Vec<f64>> = masters.iter().map(|m| { let mut b = vec![0.; size]; b[*m] = 1.; k.solve(&mut b); b }).collect();
    let soft: Vec<Vec<f64>> = (0..mass.len()).map(|i| (0..mass.len()).map(|j| (mass[i] * mass[j]).sqrt() * (shapes[i][masters[j]] + shapes[j][masters[i]]) / 2.).collect()).collect();
    let whole: f64 = moving.iter().map(|k| f.decks[*k].weight / g0).sum();
    let steel_frame = f.bars.iter().filter(|b| b.kind == Kind::Column).filter(|b| b.s.mat == Mat::Steel).count() * 2 > f.bars.iter().filter(|b| b.kind == Kind::Column).count();
    let has_columns = f.bars.iter().any(|b| b.kind == Kind::Column);
    let heavy_walls = f.panels.iter().any(|p| p.mat == Mat::Concrete);
    // Frame with shear walls 5, walls alone 4, plain frames of steel 3.5 or concrete 3, stud walls 6.
    let (rr, cd) = if basis.r > 0. { (basis.r, (basis.r * 0.85).max(1.)) } else if heavy_walls && has_columns { (5., 4.5) } else if heavy_walls { (4., 4.) } else if has_columns { if steel_frame { (3.5, 3.) } else { (3., 2.5) } } else { (6., 4.) };
    (r.r, r.sds, r.sd1) = (rr, basis.quake * 2.5 * site(&FA, basis.ground, basis.quake) * 2. / 3., basis.quake * site(&FV, basis.ground, basis.quake) * 2. / 3.);
    let (ts, t0) = (r.sd1 / r.sds.max(1e-9), 0.2 * r.sd1 / r.sds.max(1e-9));
    let (sds, sd1) = (r.sds, r.sd1);
    let spectrum = |t: f64| (if t < t0 { sds * (0.4 + 0.6 * t / t0) } else if t < ts { sds } else if t < 5. { sd1 / t } else { 5. * sd1 / t / t }) * basis.importance / rr;
    struct Wave {
        w: f64,
        /// Movements of the frame for a unit of the vibration, and how much each direction takes of it
        u: Vec<f64>,
        q: [f64; 2],
        heavy: [f64; 2],
    }
    let mut waves: Vec<Wave> = vec![];
    let mut sum = [0.; 2];
    if basis.quake > 0. && basis.share <= 0. && whole > 0. {
        for (l, y) in eigen(soft).into_iter().filter(|e| e.0 > 0.).take(120) {
            let w = 1. / l.sqrt();
            let phi: Vec<f64> = y.iter().zip(&mass).map(|(y, m)| y / m.sqrt()).collect();
            let take: [f64; 2] = std::array::from_fn(|a| phi.iter().zip(&mass).skip(a).step_by(3).map(|(p, m)| p * m).sum());
            let sa = spectrum(std::f64::consts::TAU / w) * g0;
            let mut v = vec![0.; size];
            for ((p, m), x) in phi.iter().zip(&mass).zip(&shapes) {
                let c = w * w * m * p;
                v.iter_mut().zip(x).for_each(|(a, b)| *a += c * b);
            }
            let share = take.map(|t| t * t / whole);
            r.modes.push(Mode { period: std::f64::consts::TAU / w, x: share[0], y: share[1] });
            waves.push(Wave { w, u: v, q: take.map(|t| t * sa / (w * w)), heavy: take.map(|t| t * t * sa) });
            sum = [sum[0] + share[0], sum[1] + share[1]];
            if waves.len() >= 9 && sum.iter().all(|s| *s > 0.95) {
                break;
            }
        }
        if sum.iter().any(|s| *s < 0.9) {
            issues.push(Issue { level: "warning", rule: "few-modes", ids: vec![], value: (sum[0].min(sum[1]) * 100.).round() });
        }
    }
    // Vibrations add up by how near their periods lie (CQC, 5 % damping).
    let rho: Vec<Vec<f64>> = waves.iter().map(|a| waves.iter().map(|b| { let (x, z) = (a.w.min(b.w) / a.w.max(b.w), 0.05_f64); 8. * z * z * (1. + x) * x.powf(1.5) / ((1. - x * x).powi(2) + 4. * z * z * x * (1. + x).powi(2)) }).collect()).collect();
    let cqc = |v: &dyn Fn(usize) -> f64| -> f64 {
        let v: Vec<f64> = (0..waves.len()).map(v).collect();
        v.iter().enumerate().map(|(i, a)| v.iter().enumerate().map(|(j, b)| rho[i][j] * a * b).sum::<f64>()).sum::<f64>().max(0.).sqrt()
    };
    // Not less than 85 % of the plain formula for the whole building.
    let mut scale = [1.; 2];
    if !waves.is_empty() {
        let h = top / 1e3;
        let about = if heavy_walls || !has_columns { 0.0488 * h.powf(0.75) } else if steel_frame { 0.0724 * h.powf(0.8) } else { 0.0466 * h.powf(0.9) };
        for a in 0..2 {
            let long = r.modes.iter().max_by(|x, y| [x.x, x.y][a].total_cmp(&[y.x, y.y][a])).map_or(about, |m| m.period).min(about * 1.5).max(about.min(ts));
            let (i, w) = (basis.importance, whole * g0);
            let cs = (sds * i / rr).min(sd1 * i / rr / long).max((0.044 * sds * i).max(0.01));
            let v = cqc(&|m| waves[m].heavy[a]);
            scale[a] = (0.85 * cs * w / v.max(1e-9)).max(1.);
            r.quake[a] = v * scale[a] / 1e3;
        }
    }
    // The weight may lie 5 % off its middle; or the share of the dead load the user gave.
    let foot = |k: usize| f.decks[k].weight * f.decks[k].z;
    let turn: f64 = moving.iter().map(|k| foot(*k)).sum();
    for (i, &k) in moving.iter().enumerate() {
        let deck = &f.decks[k];
        for a in 0..2 {
            let all = || deck.paths.iter().flatten().map(|p| if a == 0 { p.y } else { p.x });
            let wide = all().fold(f64::MIN, f64::max) - all().fold(f64::MAX, f64::min);
            if basis.share > 0. {
                r.quake[a] += deck.weight * basis.share / 1e3;
            }
            let force = if basis.share > 0. { deck.weight * basis.share } else { r.quake[a] * 1e3 * foot(k) / turn.max(1.) };
            u[TWIST[a]][masters[i * 3 + 2]] += force * wide * 0.05;
        }
    }
    let plain: [Vec<f64>; 2] = std::array::from_fn(|a| { let mut b = vec![0.; size]; if basis.share > 0. { moving.iter().enumerate().for_each(|(i, k)| b[masters[i * 3 + a]] += f.decks[*k].weight * basis.share); s_solve(&k, &mut b); } b });
    u.iter_mut().for_each(|u| s_solve(&k, u));

    // ── storeys
    let limit = 0.015;
    for &j in &moving {
        let deck = &f.decks[j];
        let h = deck.z - base(j);
        if h < 1500. {
            continue;
        }
        let corners: Vec<P2> = deck.paths.iter().flatten().copied().collect();
        let below = under[j].and_then(|b| s.net.masters[b].map(|m| (m, f.decks[b].at)));
        let m = s.net.masters[j].unwrap();
        let at = |u: &[f64], m: usize, c: P2, p: P2| p2(u[m] - u[m + 2] * (p.y - c.y), u[m + 1] + u[m + 2] * (p.x - c.x));
        let gap = |u: &[f64], p: P2| { let a = at(u, m, deck.at, p); below.map_or(a, |(b, c)| a - at(u, b, c, p)) };
        let mut st = Storey { name: d.levels.iter().min_by(|a, b| (a.z - deck.z).abs().total_cmp(&(b.z - deck.z).abs())).map_or(String::new(), |l| l.name.clone()), z: deck.z, ..Default::default() };
        for p in &corners {
            for a in 0..2 {
                let w = gap(&u[WIND[a]], *p);
                st.wind = st.wind.max(if a == 0 { w.x.abs() } else { w.y.abs() } / h);
                let sway = at(&u[WIND[a]], m, deck.at, *p);
                r.sway = r.sway.max(sway.len());
                let q = if basis.share > 0. { gap(&plain[a], *p).len() } else { let (x, y) = (cqc(&|w| gap(&waves[w].u, *p).x * waves[w].q[a]), cqc(&|w| gap(&waves[w].u, *p).y * waves[w].q[a])); [x, y][a] * scale[a] } + { let t = gap(&u[TWIST[a]], *p); [t.x, t.y][a].abs() };
                st.quake = st.quake.max(q * cd / basis.importance / h);
            }
        }
        if st.quake > limit {
            issues.push(Issue { level: "error", rule: "drift", ids: deck.ids.clone(), value: (st.quake * 1e4).round() / 100. });
        }
        if st.wind > 1. / 400. {
            issues.push(Issue { level: "warning", rule: "wind-drift", ids: deck.ids.clone(), value: (1. / st.wind).round() });
        }
        r.storeys.push(st);
    }
    r.storeys.sort_by(|a, b| b.z.total_cmp(&a.z));

    // ── every member in every combination
    let mut curves = Curves::default();
    let mut by: BTreeMap<Id, Force> = BTreeMap::new();
    let mut uses: BTreeMap<Id, Use> = BTreeMap::new();
    let mut most = vec![0.; list.len()];
    // Many storeys are rarely all full: less live load in columns, by the floor they carry.
    let mean = (r.live * 1e3 / f.decks.iter().flat_map(|k| &k.paths).map(|p| area(p)).sum::<f64>().max(1.)).max(1e-4);
    let mut test = |id: Id, now: &[Cut; CASES], quake: &[Cut; 2], less: f64, check: &mut dyn FnMut(&Cut) -> Use| {
        let force = by.entry(id).or_insert(Force { id, ..Default::default() });
        let all = uses.entry(id).or_default();
        for m in &mixes {
            let c: Cut = std::array::from_fn(|i| (0..CASES).map(|k| now[k][i] * m.f[k] * if k == LIVE { less } else { 1. }).sum());
            let e: Cut = std::array::from_fn(|i| (0..2).map(|a| m.quake[a] * (quake[a][i] + now[TWIST[a]][i].abs())).sum());
            let shaken = m.quake != [0.; 2];
            for sign in if shaken { &[1., -1.][..] } else { &[1.][..] } {
                let c: Cut = std::array::from_fn(|i| if i == 0 { c[0] + sign * e[0] } else { c[i] + c[i].signum() * e[i] });
                if c[0].abs() / 1e3 > force.axial.abs() {
                    force.axial = c[0] / 1e3;
                }
                force.shear = force.shear.max(c[1].hypot(c[2]) / 1e3);
                force.moment = force.moment.max(c[4].hypot(c[5]) / 1e6);
                let u = check(&c);
                most[m.combo] = f64::max(most[m.combo], u.ratio);
                if all.worst(u) {
                    force.combo = list[m.combo].0.clone();
                }
            }
        }
    };
    let quakes = |v: &dyn Fn(usize) -> Cut, still: &dyn Fn(usize) -> Cut| -> [Cut; 2] {
        if basis.share > 0. {
            return [still(0), still(1)].map(|c| c.map(f64::abs));
        }
        let all: Vec<Cut> = (0..waves.len()).map(v).collect();
        std::array::from_fn(|a| std::array::from_fn(|i| cqc(&|m| all[m][i] * waves[m].q[a]) * scale[a]))
    };
    let mut feet: Vec<Feet> = vec![Feet::new(); CASES];
    let mut shaken: Vec<Feet> = vec![Feet::new(); waves.len()];
    let mut part: Vec<Feet> = vec![Feet::new(); 2];
    let stand = |m: &mut Feet, n: usize, v: V3| { let t = m.entry(n).or_default(); (0..3).for_each(|k| t[k] += v[k]) };
    let on_foot = |i: usize, e: &[f64; 12], m: &mut Feet| {
        let b = &f.bars[i];
        let e = out_of(&b.t, e);
        for (n, at) in [(b.a, 0), (b.b, 6)] {
            if f.held.contains_key(&n) {
                stand(m, n, [e[at + 2], e[at + 3], e[at + 4]]);
            }
        }
    };
    for (i, b) in f.bars.iter().enumerate() {
        let g = down[i];
        let cuts: [[Cut; PLACES]; CASES] = std::array::from_fn(|c| {
            let mut e = s.bar_ends(i, &u[c]);
            if c <= SNOW {
                (0..12).for_each(|k| e[k] -= fixed[i][c][k]);
            } else {
                let mut h = [0.; 12];
                b.loads.iter().filter(|l| l.1[c] != 0.).for_each(|(x, v)| h.iter_mut().zip(held(g.map(|k| k * v[c]), *x, b.l)).for_each(|(a, b)| *a += b));
                (0..12).for_each(|k| e[k] -= h[k]);
            }
            on_foot(i, &e, &mut feet[c]);
            let points: Vec<(f64, V3)> = b.loads.iter().filter(|l| l.1[c] != 0.).map(|(x, v)| (*x, g.map(|k| k * v[c]))).collect();
            inside(&e, b.l, if c == DEAD { g.map(|k| k * b.own) } else { [0.; 3] }, &points)
        });
        let moved = |u: &[f64], m: &mut Feet| { let e = s.bar_ends(i, u); on_foot(i, &e, m); inside(&e, b.l, [0.; 3], &[]) };
        let waved: Vec<[Cut; PLACES]> = waves.iter().zip(&mut shaken).map(|(w, m)| moved(&w.u, m)).collect();
        let still: Vec<[Cut; PLACES]> = if basis.share > 0. { plain.iter().zip(&mut part).map(|(p, m)| moved(p, m)).collect() } else { vec![] };
        let upright = b.t[0][2].abs() > 0.7;
        let less = if upright { let wide = 4. * cuts[LIVE][0][0].max(0.) / mean / 1e6; if wide > 36. { (0.3 + 4.2 / wide.sqrt()).clamp(0.4, 1.) } else { 1. } } else { 1. };
        // Twist of whole storeys and slabs hold a beam; alone it may turn over between its nodes.
        let free = if b.braced { 0. } else { b.l };
        for p in 0..PLACES {
            // Columns and light members are ruled at their ends and middle.
            if upright && p % 4 != 0 {
                continue;
            }
            let now: [Cut; CASES] = std::array::from_fn(|c| cuts[c][p]);
            let q = quakes(&|m| waved[m][p], &|a| still[a][p]);
            test(b.id, &now, &q, less, &mut |c| match b.s.mat {
                Mat::Steel => design::steel(&b.s, c, b.l, free, basis),
                Mat::Wood => design::wood(&b.s, c, b.l),
                Mat::Concrete if upright || c[0].abs() > 0.1 * basis.fc * b.s.a => curves.column(&b.s, c, b.l, basis),
                Mat::Concrete => design::beam(&b.s, c, basis),
            });
        }
    }
    let ends = |u: &[f64]| (0..f.panels.len()).map(|i| s.panel_ends(i, u)).collect::<Vec<_>>();
    let still: Vec<Vec<[f64; 24]>> = u.iter().map(|u| ends(u)).collect();
    let waved: Vec<Vec<[f64; 24]>> = waves.iter().map(|w| ends(&w.u)).collect();
    let share: Vec<Vec<[f64; 24]>> = if basis.share > 0. { plain.iter().map(|u| ends(u)).collect() } else { vec![] };
    for p in &f.piers {
        let now: Vec<[Cut; 2]> = still.iter().map(|e| s.pier(p, e)).collect();
        let moved: Vec<[Cut; 2]> = waved.iter().map(|e| s.pier(p, e)).collect();
        let given: Vec<[Cut; 2]> = share.iter().map(|e| s.pier(p, e)).collect();
        let first = &f.panels[p.panels[0]];
        for cut in 0..2 {
            let n: [Cut; CASES] = std::array::from_fn(|c| now[c][cut]);
            let q = quakes(&|m| moved[m][cut], &|a| given[a][cut]);
            // A strip above an opening is no pier.
            if p.height < 1200. && p.len > p.height {
                continue;
            }
            test(p.id, &n, &q, 1., &mut |c| curves.wall(first.mat, first.t, p.len, p.height, c, basis));
        }
    }
    for (i, p) in f.panels.iter().enumerate() {
        for k in (0..2).filter(|k| f.held.contains_key(&p.n[*k])) {
            for (ends, to) in [(&still, &mut feet), (&waved, &mut shaken), (&share, &mut part)] {
                ends.iter().zip(to).for_each(|(e, m)| stand(m, p.n[k], [e[i][k * 6 + 1], 0., 0.]));
            }
        }
    }
    // What was put straight on a held node goes into it as well.
    for (n, case, way) in f.push.iter().filter(|p| f.held.contains_key(&p.0)) {
        stand(&mut feet[*case], *n, [-way[2], 0., 0.]);
    }
    r.reaction = [DEAD, LIVE].iter().flat_map(|c| feet[*c].values()).map(|v| v[0]).sum::<f64>() / 1e3;
    #[allow(clippy::drop_non_drop)]
    drop(test);

    // ── sag in use, between supports
    let stiff: BTreeSet<usize> = f.bars.iter().filter(|b| b.t[0][2].abs() > 0.7).flat_map(|b| [b.a, b.b]).chain(f.panels.iter().flat_map(|p| p.n)).chain(f.held.keys().copied()).collect();
    let mut spans: BTreeMap<Id, Vec<usize>> = BTreeMap::new();
    f.bars.iter().enumerate().filter(|b| matches!(b.1.kind, Kind::Beam | Kind::Top)).for_each(|(i, b)| spans.entry(b.id).or_default().push(i));
    for (id, list) in &spans {
        let mut i = 0;
        while i < list.len() {
            // Pieces that follow each other up to the next support.
            let mut j = i;
            while j + 1 < list.len() && f.bars[list[j]].b == f.bars[list[j + 1]].a && !stiff.contains(&f.bars[list[j]].b) {
                j += 1;
            }
            let run = &list[i..=j];
            let l: f64 = run.iter().map(|k| f.bars[*k].l).sum();
            let (a, z) = (f.bars[run[0]].a, f.bars[run[run.len() - 1]].b);
            let concrete = f.bars[run[0]].s.mat == Mat::Concrete;
            let h = |c: usize, n: usize| moved(&u[c], &s.net.dof[n][2]);
            let ends = match (stiff.contains(&a), stiff.contains(&z)) { (true, false) => [a, a], (false, true) => [z, z], _ => [a, z] };
            // A cantilever is judged by twice its length.
            let limit = l * if ends[0] == ends[1] { 2. } else { 1. } / 240.;
            let mut x = 0.;
            for k in run {
                let b = &f.bars[*k];
                for p in 0..=4 {
                    let t = p as f64 / 4.;
                    let sag: Vec<f64> = [DEAD, LIVE].iter().map(|c| {
                        let v = into(&b.t, &std::array::from_fn::<f64, 12, _>(|m| moved(&u[*c], &s.bar_dofs[*k][m])));
                        let (h1, h2, h3, h4) = (1. - 3. * t * t + 2. * t * t * t, b.l * (t - 2. * t * t + t * t * t), 3. * t * t - 2. * t * t * t, b.l * (t * t * t - t * t));
                        let ei = b.k[4][4] * b.l / 4.;
                        // The curve of its ends, and the sag of a held bar under what lies on it.
                        let y = t * b.l;
                        let own: f64 = b.loads.iter().map(|(a, f)| { let (a, y) = if y <= *a { (*a, y) } else { (b.l - a, b.l - y) }; let q = b.l - a; f[*c] * q * q * y * y * (3. * a * b.l - y * (3. * a + q)) / (6. * ei * b.l.powi(3)) }).sum::<f64>() + if *c == DEAD { b.own * y * y * (b.l - y).powi(2) / (24. * ei) } else { 0. };
                        let height = h1 * v[2] - h2 * v[4] + h3 * v[8] - h4 * v[10];
                        let line = h(*c, ends[0]) + (h(*c, ends[1]) - h(*c, ends[0])) * (x + y) / l;
                        // Straight down is what counts, however the bar slopes.
                        line - height * b.t[2][2] - v[0] * b.t[0][2] + own
                    }).collect();
                    // Concrete creeps: twice the dead sag comes later; cracks are less in use than at the limit.
                    let v = if concrete { (3. * sag[0] + sag[1]) / 1.4 } else { sag[0] + sag[1] };
                    let force = by.entry(*id).or_insert(Force { id: *id, ..Default::default() });
                    if v.abs() / limit > force.sag / force.limit.max(1e-9) {
                        (force.sag, force.limit) = (v.abs(), limit);
                    }
                }
                x += b.l;
            }
            i = j + 1;
        }
    }

    // ── slabs
    for slab in &f.slabs {
        let mut force = Force { id: slab.id, ..Default::default() };
        let mut need = 0.;
        let depth = slab.t - 35.;
        for m in mixes.iter().filter(|m| m.quake == [0.; 2] && m.f[WIND[0]] == 0. && m.f[WIND[1]] == 0.) {
            for v in &slab.fields {
                let q: V3 = std::array::from_fn(|i| (0..3).map(|c| v[c][i] * m.f[c]).sum());
                // Bars both ways, below and above (Wood and Armer).
                let bend = [q[0] + q[2].abs(), q[1] + q[2].abs(), q[2].abs() - q[0], q[2].abs() - q[1]].into_iter().fold(0., f64::max);
                force.moment = force.moment.max(bend / 1e3);
                if !slab.concrete {
                    continue;
                }
                let ratio = bend / design::bend_most(depth, basis.fc, basis.fy);
                need = f64::max(need, design::bend(bend, depth, basis.fc, basis.fy).unwrap_or(design::most(basis.fc, basis.fy) * depth));
                if ratio > force.ratio {
                    (force.ratio, force.by, force.combo) = (ratio, "bend".into(), list[m.combo].0.clone());
                }
                most[m.combo] = most[m.combo].max(ratio);
            }
            for (v, w, h) in &slab.punch {
                let v: f64 = (0..3).map(|c| v[c] * m.f[c]).sum();
                force.shear = force.shear.max(v / 1e3);
                let ratio = v / (0.75 * 0.33 * basis.fc.sqrt() * 2. * (w + h + 2. * depth) * depth);
                if slab.concrete && ratio > force.ratio {
                    (force.ratio, force.by, force.combo) = (ratio, "punch".into(), list[m.combo].0.clone());
                }
            }
        }
        for m in mixes.iter().filter(|m| !slab.concrete && m.quake == [0.; 2] && m.f[WIND[0]] == 0. && m.f[WIND[1]] == 0.) {
            let load: f64 = (0..3).map(|c| slab.press[c] * m.f[c]).sum();
            let Some((u, sag)) = design::panel(&slab.mat, slab.t, slab.span, load, slab.press[DEAD], slab.press[LIVE] + slab.press[SNOW]) else { break };
            force.moment = force.moment.max(load * slab.span * slab.span / 8e3);
            if u.ratio > force.ratio {
                (force.ratio, force.by, force.combo) = (u.ratio, u.by.into(), list[m.combo].0.clone());
            }
            most[m.combo] = most[m.combo].max(u.ratio);
            (force.sag, force.limit) = (sag, slab.span.max(1500.) / 240.);
        }
        if slab.concrete {
            // Where its moment stays under that of the first crack the whole section works, else down to 35 %.
            let first = 0.63 * basis.fc.sqrt() * slab.t * slab.t / 6.;
            let now = slab.fields.iter().flat_map(|v| [0, 1].map(|i| (v[DEAD][i] + v[LIVE][i]).abs())).fold(1., f64::max);
            let k = (first / now).min(1.).powi(3);
            let whole = k + (1. - k) * 0.35;
            for (v, far) in &slab.sags {
                let sag = (3. * v[0] + v[1]) / whole;
                let limit = (2. * far).max(1500.) / 240.;
                if sag.abs() / limit > force.sag / force.limit.max(1e-9) {
                    (force.sag, force.limit) = (sag.abs(), limit);
                }
            }
            need = need.max(0.0018 * slab.t);
            (force.steel, force.bars) = (need * 1000., design::mesh(need));
        }
        by.insert(slab.id, force);
    }

    // ── what the ground bears
    let quake = |g: &dyn Fn(&Feet) -> f64| -> [f64; 2] { std::array::from_fn(|a| g(&feet[TWIST[a]]).abs() + if basis.share > 0. { g(&part[a]).abs() } else { cqc(&|m| g(&shaken[m]) * waves[m].q[a]) * scale[a] }) };
    for force in ground::check(d, basis, &f, &ground::Pushes { now: &feet, quake: &quake }, &mut issues) {
        by.insert(force.id, force);
    }

    // ── bars that are needed against those that are drawn
    let mut given: BTreeMap<Id, f64> = BTreeMap::new();
    for e in d.elems.values().filter(|e| matches!(e.cat.as_str(), "rebar" | "fabric")) {
        let Some(h) = e.host.and_then(|h| d.elems.get(&h)) else { continue };
        let one = std::f64::consts::PI / 4. * d.num(e, "bar").powi(2);
        let n = d.num(e, "count").max(4.);
        *given.entry(h.id).or_default() += one * match h.cat.as_str() { "column" => (n / 4.).ceil() * 4., "beam" => (n / 2.).ceil(), "wall" => (if e.cat == "fabric" && d.text(e, "face") != "both" { 1. } else { 2. }) * d.track(h).len() / d.num(e, "gap").max(50.), _ => 1000. / d.num(e, "gap").max(50.) };
    }
    for (id, force) in by.iter_mut() {
        let e = &d.elems[id];
        if let Some(u) = uses.get(id) {
            (force.ratio, force.by, force.steel) = (u.ratio, u.by.into(), u.steel);
            force.bars = match e.cat.as_str() {
                _ if u.steel <= 0. => String::new(),
                "column" => design::bars(u.steel, d.num(e, "width").min(d.num(e, "depth")), true),
                "wall" => { let p = f.piers.iter().filter(|p| p.id == *id).map(|p| p.len).fold(1000., f64::max); design::mesh(u.steel / p / 2.) }
                _ => design::bars(u.steel, d.num(e, "width"), false),
            } + &if u.ties > 0. && e.cat != "wall" { format!(" / D10@{:.0}", (142.6 / u.ties / 25.).floor().clamp(3., 12.) * 25.) } else { String::new() };
        }
        force.given = given.get(id).copied().unwrap_or(0.);
        if force.ratio > 1.005 {
            let rule = match (e.cat.as_str(), force.by.as_str()) { (_, "ground") => "ground-weak", (_, "lifts") => "lifts", (_, "punch") => "punches", _ => "too-weak" };
            issues.push(Issue { level: "error", rule, ids: vec![*id], value: (force.ratio.min(99.) * 100.).round() });
        }
        if force.limit > 0. && force.sag > force.limit * 1.005 {
            issues.push(Issue { level: "warning", rule: "sags", ids: vec![*id], value: force.sag.round() });
        }
        if force.given > 0. && force.given < force.steel * 0.98 {
            issues.push(Issue { level: "warning", rule: "bars-short", ids: vec![*id], value: (force.steel - force.given).round() });
        }
    }
    let light: Vec<Id> = f.slabs.iter().filter(|s| !s.concrete && !matches!(s.mat.as_str(), "wood" | "steel")).map(|s| s.id).collect();
    if !light.is_empty() {
        issues.push(Issue { level: "hint", rule: "not-checked", ids: light, value: 0. });
    }
    if r.lost > r.load * 0.01 {
        issues.push(Issue { level: "warning", rule: "load-lost", ids: vec![], value: r.lost.round() });
    }
    r.combos = list.iter().map(|l| l.0.clone()).zip(most).collect();
    r.forces = by.into_values().collect();
    r.issues = issues;
    // The shear of each storey, from the top down.
    let all = turn.max(1.);
    let mut above = 0.;
    for st in r.storeys.iter_mut() {
        above += moving.iter().filter(|k| f.decks[**k].z == st.z).map(|k| foot(*k)).sum::<f64>() / r_same(&f, &moving, st.z);
        st.shear = r.quake[0].max(r.quake[1]) * above / all;
    }
    Ok(r)
}
/// How many decks share a height: each has a line of its own in the table.
fn r_same(f: &Frame, moving: &[usize], z: f64) -> f64 {
    moving.iter().filter(|k| f.decks[**k].z == z).count().max(1) as f64
}
fn s_solve(k: &Matrix, b: &mut [f64]) {
    if b.iter().any(|v| *v != 0.) {
        k.solve(b);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::f64::consts::PI;

    fn el(cat: &str, ty: &str, path: &[(f64, f64)], p: serde_json::Value) -> Elem {
        Elem { cat: cat.into(), ty: ty.into(), level: 1, path: path.iter().map(|q| p2(q.0, q.1)).collect(), p: p.as_object().cloned().unwrap(), ..Default::default() }
    }
    fn up(e: Elem) -> Elem {
        Elem { level: 2, ..e }
    }
    fn near(a: f64, b: f64, by: f64, what: &str) {
        assert!((a / b - 1.).abs() < by, "{what}: {a} against {b}");
    }
    fn only(d: &mut Doc, f: serde_json::Value) {
        d.info.insert("combos".into(), json!([{"name": "only", "f": f}]));
    }
    fn of<'a>(r: &'a Report, id: Id) -> &'a Force {
        r.forces.iter().find(|f| f.id == id).unwrap()
    }
    const BAY: [(f64, f64); 4] = [(0., 0.), (8000., 0.), (8000., 6000.), (0., 6000.)];
    /// A deck on four columns that nothing holds at their heads.
    fn table(load: f64) -> (Doc, Vec<Id>) {
        let mut d = Doc::default();
        d.info.insert("importance".into(), json!(1.));
        let k = BAY.iter().map(|p| d.add(el("column", "k-steel", &[*p], json!({"height": 3300})))).collect();
        d.add(up(el("floor", "f-conc", &BAY, json!({"load": 0}))));
        d.add(up(el("load", "", &BAY, json!({"fz": -load, "case": "dead"}))));
        (d, k)
    }

    #[test]
    fn a_beam_as_in_the_books() {
        let mut d = Doc::default();
        let b = d.add(el("beam", "b-steel", &[(0., 0.), (8000., 0.)], json!({})));
        d.add(el("load", "", &[(0., 0.), (8000., 0.)], json!({"fz": -20, "case": "live"})));
        only(&mut d, json!({"dead": 1, "live": 1}));
        let r = run(&d, 0.).unwrap();
        let s = section(&d, &d.elems[&b], &Basis::of(&d, 0.));
        let w = 20. + s.a * s.weight;
        let f = of(&r, b);
        near(f.moment, w * 64. / 8., 2e-3, "wl²/8");
        near(f.shear, w * 4., 2e-3, "wl/2");
        near(f.sag, 5. * w * 8000_f64.powi(4) / 384. / s.e / s.iy, 5e-3, "5wl⁴/384EI");
        near(r.reaction, w * 8., 1e-6, "reaction");
    }

    #[test]
    fn weight_flows_into_the_ground() {
        let (mut d, _) = table(3.);
        for i in 0..4 {
            d.add(up(el("beam", "b-steel", &[BAY[i], BAY[(i + 1) % 4]], json!({}))));
        }
        d.add(up(el("joists", "js-steel", &BAY, json!({"count": 3}))));
        d.add(up(el("load", "", &[(4000., 3000.)], json!({"fz": -30, "case": "live"}))));
        let r = run(&d, 2.5).unwrap();
        near(r.reaction, r.load, 1e-4, "reaction");
        near(r.live, 30., 1e-3, "live");
        assert_eq!((r.lost.round(), r.supports), (0., 4));
        assert!(r.dead > 48. * (0.2 * 23. + 3.) && r.dead < 48. * (0.2 * 25. + 3.5) + 60., "{}", r.dead);
        assert!(run(&Doc::default(), 2.5).is_err());
    }

    #[test]
    fn a_joist_and_a_truss() {
        // Without a floor a force on the middle joist: P L / 4.
        let mut d = Doc::default();
        for i in 0..4 {
            d.add(el("column", "k-steel", &[BAY[i]], json!({"height": 3300})));
            d.add(up(el("beam", "b-steel", &[BAY[i], BAY[(i + 1) % 4]], json!({}))));
        }
        let j = d.add(up(el("joists", "js-steel", &BAY, json!({"count": 3}))));
        d.add(up(el("load", "", &[(4000., 3000.)], json!({"fz": -30, "case": "live"}))));
        only(&mut d, json!({"live": 1}));
        let m = of(&run(&d, 0.).unwrap(), j).moment;
        // The beams it hangs on hold its ends a little.
        assert!(m > 38. && m < 45.1, "{m}");
        let mut d = Doc::default();
        for x in [0., 18000.] {
            // Slender posts, which do not hold its ends sideways.
            d.add(el("column", "k-steel", &[(x, 0.)], json!({"height": 3300, "width": 100, "depth": 100})));
        }
        let t = d.add(up(el("truss", "ts-pratt", &[(0., 0.), (18000., 0.)], json!({"panel": 1500, "width": 160}))));
        d.add(up(el("load", "", &[(0., 0.), (18000., 0.)], json!({"fz": -10, "case": "live"}))));
        only(&mut d, json!({"live": 1}));
        let r = run(&d, 0.).unwrap();
        near(of(&r, t).axial.abs(), 10. * 18. * 18. / 8. / (d.num(&d.elems[&t], "depth") / 1000.), 0.05, "chord");
        assert!(r.combos[0].0 == "only" && r.combos.len() == 1);
    }

    #[test]
    fn an_earthquake_shakes_a_table() {
        let (d, k) = table(5.);
        let b = Basis::of(&d, 0.);
        let r = run(&d, 0.).unwrap();
        let s = section(&d, &d.elems[&k[0]], &b);
        let f = frame(&d, &b);
        let w = f.decks[0].weight;
        // Four posts held at the foot: 3EI/h³ each, less what the weight takes.
        let stiff = |i: f64| 4. * 3. * s.e * i / 3300_f64.powi(3) - 1.2 * 1.2 * w / 3300.;
        let t = |i: f64| 2. * PI * (w / 9810. / stiff(i)).sqrt();
        let want = [t(s.iy.min(s.iz)), t(s.iy.max(s.iz))];
        let (x, y) = (r.modes.iter().find(|m| m.x > 0.9).unwrap().period, r.modes.iter().find(|m| m.y > 0.9).unwrap().period);
        near(x.max(y), want[0], 0.02, "long period");
        near(x.min(y), want[1], 0.02, "short period");
        // One vibration takes it all: V = Sa W.
        for (t, v) in [(x, r.quake[0]), (y, r.quake[1])] {
            let sa = if t < r.sd1 / r.sds { r.sds } else { r.sd1 / t } / r.r;
            assert!(v * 1e3 >= sa * w * 0.98 && v * 1e3 < sa * w * 1.6, "{v} {}", sa * w / 1e3);
        }
        near(r.modes.iter().map(|m| m.x).sum(), 1., 1e-3, "all the weight");
        // KDS 17 10 00: 0.22 g on ground S4.
        near(r.sds, 0.22 * 2.5 * 1.36 * 2. / 3., 1e-6, "SDS");
        near(r.sd1, 0.22 * 1.96 * 2. / 3., 1e-6, "SD1");
        assert!(r.storeys.len() == 1 && r.storeys[0].quake > 0. && r.storeys[0].shear > 0.);
    }

    #[test]
    fn weight_pushes_a_leaning_frame() {
        let sway = |load: f64| { let (mut d, _) = table(load); d.info.insert("windLoad".into(), json!(1.)); let r = run(&d, 0.).unwrap(); (r.sway, r.wind) };
        let (light, wind) = sway(0.01);
        // 1 kN/m² on half the storey: 8 m × 1.65 m on the long face.
        near(wind[1], 8. * 1.65, 1e-6, "wind");
        near(wind[0], 6. * 1.65, 1e-6, "wind");
        let (heavy, _) = sway(200.);
        let (d, k) = table(0.);
        let b = Basis::of(&d, 0.);
        let s = section(&d, &d.elems[&k[0]], &b);
        // Sway grows by 1 / (1 - P / Pcr), Pcr = π²EI / 4h².
        let more = |i: f64, p: f64| 1. / (1. - p / (4. * PI * PI * s.e * i / 4. / 3300_f64.powi(2)));
        let own = frame(&d, &b).decks[0].weight;
        let p = |q: f64| 1.2 * (own + 48e3 * q);
        let (lo, hi) = (more(s.iy.max(s.iz), p(200.)) / more(s.iy.max(s.iz), p(0.)), more(s.iy.min(s.iz), p(200.)) / more(s.iy.min(s.iz), p(0.)));
        assert!(heavy / light > lo * 0.98 && heavy / light < hi * 1.02, "{} {lo} {hi}", heavy / light);
        assert!(lo > 1.1);
    }

    #[test]
    fn problems_are_named() {
        let said = |d: &Doc| run(d, 2.5).unwrap().issues.into_iter().map(|i| i.rule).collect::<BTreeSet<_>>();
        // Heavy loads break the posts and nothing lies under them.
        let (d, _) = table(2000.);
        assert!(said(&d).contains("too-weak") && said(&d).contains("no-footing"), "{:?}", said(&d));
        // A footing that is too small, and one that is not.
        for (size, bad) in [(600., true), (3000., false)] {
            let (mut d, _) = table(5.);
            BAY.iter().for_each(|p| { d.add(el("foundation", "", &[*p], json!({"width": size, "depth": size, "height": 500}))); });
            assert_eq!((said(&d).contains("ground-weak") || said(&d).contains("lifts"), said(&d).contains("no-footing")), (bad, false), "{:?}", said(&d));
        }
    }
}
