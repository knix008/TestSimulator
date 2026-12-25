//! What the ground bears: footings under columns and walls, and slabs under whole buildings as plates
//! on springs. Working loads against the bearing capacity, factored ones against the concrete.
use crate::analysis::Force;
use crate::check::Issue;
use crate::design;
use crate::mesh::V3;
use crate::geom::*;
use crate::model::*;
use crate::structure::*;
use std::collections::{BTreeSet, HashMap};

/// What the ground gives each foot: upward force, moments about x and y. N, N mm
pub type Feet = HashMap<usize, V3>;
/// A sum over the feet, in each case and in an earthquake along x and y.
pub struct Pushes<'a> {
    pub now: &'a [Feet],
    pub quake: &'a dyn Fn(&dyn Fn(&Feet) -> f64) -> [f64; 2],
}

/// Loads as they are, with what wind and earthquake may add: name, dead, live, snow, wind, earthquake, and
/// how much more the ground takes for a moment.
const WORK: [(&str, f64, f64, f64, f64, f64, f64); 6] = [("D+L", 1., 1., 0., 0., 0., 1.), ("D+0.75L+0.75S", 1., 0.75, 0.75, 0., 0., 1.), ("D+0.75L+0.49W", 1., 0.75, 0., 0.49, 0., 1.33), ("D+0.75L+0.53E", 1., 0.75, 0., 0., 0.53, 1.33), ("0.6D+0.65W", 0.6, 0., 0., 0.65, 0., 1.33), ("0.6D+0.7E", 0.6, 0., 0., 0., 0.7, 1.33)];

struct Foot<'a> {
    f: &'a Frame,
    p: &'a Pushes<'a>,
    /// Which feet, and the share of each that rests here
    nodes: Vec<(usize, f64)>,
    mid: P2,
    u: P2,
}
impl Foot<'_> {
    /// Force, and moments along and across, about the middle.
    fn sum(&self, m: &Feet) -> V3 {
        let mut s = [0.; 3];
        for (n, k) in &self.nodes {
            let Some(r) = m.get(n) else { continue };
            let at = p2(self.f.nodes[*n][0], self.f.nodes[*n][1]) - self.mid;
            // As a force up at a place: (Mx, My) = (y N, -x N); along `u` the arm of the force is what counts.
            let arm = p2(at.x * r[0] - r[2], at.y * r[0] + r[1]) * *k;
            s = [s[0] + r[0] * k, s[1] + arm.dot(self.u), s[2] + arm.dot(self.u.left())];
        }
        s
    }
    /// Each working combination: name, force, moments, what more the ground takes.
    fn work(&self) -> Vec<(&'static str, V3, f64)> {
        let now: Vec<V3> = self.p.now.iter().map(|m| self.sum(m)).collect();
        let shaken: [[f64; 2]; 3] = std::array::from_fn(|i| (self.p.quake)(&|m| self.sum(m)[i]));
        let mut out = vec![];
        for (name, d, l, s, w, e, more) in WORK {
            let base: V3 = std::array::from_fn(|i| now[DEAD][i] * d + now[LIVE][i] * l + now[SNOW][i] * s);
            if w > 0. {
                for a in 0..2 {
                    for sign in [1., -1.] {
                        out.push((name, std::array::from_fn(|i| base[i] + sign * w * (now[WIND[a]][i] + now[WIND_OWN][i])), more));
                    }
                }
            } else if e > 0. {
                for q in [[1., 0.3], [0.3, 1.]] {
                    for sign in [1., -1.] {
                        // The push up or down, with the moments that make it worse.
                        out.push((name, std::array::from_fn(|i| { let v = e * (q[0] * shaken[i][0] + q[1] * shaken[i][1]); if i == 0 { base[0] + sign * v } else { base[i].abs() + v } }), more));
                    }
                }
            } else {
                out.push((name, base, more));
            }
        }
        out
    }
    fn hard(&self) -> f64 {
        let v = |c: usize| -> f64 { self.sum(&self.p.now[c])[0] };
        (1.2 * v(DEAD) + 1.6 * v(LIVE) + 0.5 * v(SNOW)).max(1.4 * v(DEAD))
    }
}

/// Pressure under a stiff rectangle, over the part that is pressed. N/mm²
fn pressure(n: f64, m: [f64; 2], w: f64, h: f64) -> f64 {
    if n <= 0. {
        return f64::MAX;
    }
    let (a, b) = (w - 2. * m[0].abs() / n, h - 2. * m[1].abs() / n);
    if a <= w * 0.05 || b <= h * 0.05 { f64::MAX } else { n / (a * b) }
}

pub fn check(d: &Doc, basis: &Basis, f: &Frame, p: &Pushes, issues: &mut Vec<Issue>) -> Vec<Force> {
    let mut out = vec![];
    let spot = |n: usize| p2(f.nodes[n][0], f.nodes[n][1]);
    let columns: HashMap<usize, Id> = f.bars.iter().filter(|b| b.kind == Kind::Column).flat_map(|b| [(b.a, b.id), (b.b, b.id)]).filter(|x| f.held.contains_key(&x.0)).collect();
    let feet: BTreeSet<usize> = f.feet.iter().copied().collect();
    let level = |e: &Elem, n: usize| (d.base(e) - f.nodes[n][2]).abs() < 2000.;
    let of = |cat: &'static str| d.elems.values().filter(move |e| e.cat == cat && !e.path.is_empty());
    // Which foot rests on what; a pad comes first, then what lies under a wall, then the slab.
    let mut rests: HashMap<Id, Vec<(usize, f64)>> = HashMap::new();
    let mut bare = BTreeSet::new();
    for n in &feet {
        let q = spot(*n);
        let pad = of("foundation").filter(|e| columns.contains_key(n) && level(e, *n) && e.path[0].dist(q) < 600.).min_by(|a, b| a.path[0].dist(q).total_cmp(&b.path[0].dist(q)));
        if let Some(e) = pad {
            rests.entry(e.id).or_default().push((*n, 1.));
            continue;
        }
        let strips: Vec<Id> = of("strip").filter(|e| level(e, *n) && e.path.windows(2).any(|s| project(s[0], s[1], q).0.dist(q) < d.num(e, "width") / 2. + 100.)).map(|e| e.id).collect();
        if !strips.is_empty() {
            strips.iter().for_each(|i| rests.entry(*i).or_default().push((*n, 1. / strips.len() as f64)));
            continue;
        }
        if let Some(e) = of("mat").find(|e| level(e, *n) && e.path.len() > 2 && (contains(&e.path, q) || (0..e.path.len()).any(|i| project(e.path[i], e.path[(i + 1) % e.path.len()], q).0.dist(q) < 400.))) {
            rests.entry(e.id).or_default().push((*n, 1.));
            continue;
        }
        bare.extend(columns.get(n));
        bare.extend(f.panels.iter().filter(|p| p.n[..2].contains(n)).map(|p| p.id));
    }
    if !bare.is_empty() {
        issues.push(Issue { level: "warning", rule: "no-footing", ids: bare.into_iter().collect(), value: 0. });
    }
    let v_c = 0.75 / 6. * basis.fc.sqrt();
    let punched = 0.75 * 0.33 * basis.fc.sqrt();
    for (id, nodes) in rests {
        let e = &d.elems[&id];
        let high = d.num(e, "height").max(50.);
        let depth = (high - 90.).max(high * 0.5);
        let mut force = Force { id, ..Default::default() };
        let mut worst = |v: f64, by: &str, combo: &str| if v > force.ratio { (force.ratio, force.by, force.combo) = (v.min(99.), by.into(), combo.into()) };
        let mut bend = 0_f64;
        let push;
        let size = |n: usize| columns.get(&n).map(|c| (d.num(&d.elems[c], "width"), d.num(&d.elems[c], "depth")));
        match e.cat.as_str() {
            "foundation" | "strip" => {
                let pad = e.cat == "foundation";
                let segments: Vec<(P2, P2, f64, f64)> = if pad { vec![(e.path[0], p2(1., 0.).rotated(d.num(e, "rot").to_radians()), d.num(e, "width"), d.num(e, "depth"))] } else { e.path.windows(2).filter(|s| s[0].dist(s[1]) > 100.).map(|s| (s[0].lerp(s[1], 0.5), (s[1] - s[0]).unit(), s[0].dist(s[1]), d.num(e, "width"))).collect() };
                let mut all = 0.;
                for (mid, u, w, h) in segments {
                    let here: Vec<(usize, f64)> = nodes.iter().copied().filter(|n| pad || ((spot(n.0) - mid).dot(u).abs() < w / 2. + 200. && (spot(n.0) - mid).dot(u.left()).abs() < h / 2. + 100.)).collect();
                    if here.is_empty() {
                        continue;
                    }
                    let foot = Foot { f, p, nodes: here.clone(), mid, u };
                    let own = w * h * high * 24e-6;
                    for (name, s, more) in foot.work() {
                        let n = s[0] + own * if name.starts_with("0.6") { 0.6 } else { 1. };
                        // A wall and its footing are held across by the floor.
                        let q = pressure(n, [s[1], if pad { s[2] } else { 0. }], w, h);
                        worst(q * 1e3 / basis.soil / more, if q > 1e6 { "lifts" } else { "ground" }, name);
                        if name == "D+L" {
                            all += s[0];
                        }
                    }
                    let hard = foot.hard().max(0.) / (w * h);
                    let (cw, ch) = if pad { size(here[0].0).unwrap_or((300., 300.)) } else { (w, f.panels.iter().find(|p| p.n[..2].contains(&here[0].0)).map_or(200., |p| p.t)) };
                    if pad {
                        worst(hard * (w * h - (cw + depth) * (ch + depth)).max(0.) / (punched * 2. * (cw + ch + 2. * depth) * depth), "punch", "1.2D+1.6L");
                    }
                    let arm = if pad { ((w - cw) / 2.).max((h - ch) / 2.) } else { (h - ch) / 2. }.max(0.);
                    worst(hard * (arm - depth).max(0.) / (v_c * depth), "shear", "1.2D+1.6L");
                    bend = bend.max(hard * arm * arm / 2.);
                }
                push = all;
            }
            _ => {
                let mid = centroid(&e.path);
                let foot = Foot { f, p, nodes: nodes.clone(), mid, u: p2(1., 0.) };
                // Springs: the ground gives about 8 mm at what it bears.
                let bed = basis.soil * 120e-6;
                let own = high * 24e-6;
                let points: Vec<(P2, Case)> = nodes.iter().map(|(n, _)| { let mut c = [0.; CASES]; (DEAD..=SNOW).for_each(|k| c[k] = p.now[k].get(n).map_or(0., |r| r[0])); (spot(*n), c) }).collect();
                let step = (area(&e.path) / 3000.).sqrt().clamp(400., 1500.);
                let r = plate(&e.path, &e.holes, step, concrete_e(basis.fc) * high.powi(3) / 12. / 0.96, |_| [own, 0., 0.], &points, &[], bed);
                let most = |k: V3| r.down.iter().map(|u| bed * (0..3).map(|c| u[c] * k[c]).sum::<f64>()).fold(0., f64::max);
                let spots = scatter(&e.path, &e.holes, 500.);
                let each = area(&e.path) / spots.len().max(1) as f64;
                let turn = |k: usize| { let c = |q: &P2| if k == 0 { q.x - mid.x } else { q.y - mid.y }; let far = spots.iter().map(|q| c(q).abs()).fold(1., f64::max); far / spots.iter().map(|q| c(q).powi(2) * each).sum::<f64>().max(1.) };
                // As a rectangle of the same stiffness it must not lose its hold.
                let (sx, sy) = { let i = |k: usize| spots.iter().map(|q| if k == 0 { q.x - mid.x } else { q.y - mid.y }.powi(2)).sum::<f64>() / spots.len().max(1) as f64; ((12. * i(0)).sqrt(), (12. * i(1)).sqrt()) };
                let still = [foot.sum(&p.now[DEAD]), foot.sum(&p.now[LIVE]), foot.sum(&p.now[SNOW])];
                let (tx, ty) = (turn(0), turn(1));
                for (name, s, more) in foot.work() {
                    let (_, a, b, c, ..) = *WORK.iter().find(|w| w.0 == name).unwrap();
                    // What wind and earthquake turn it by comes on top of the springs.
                    let extra = |i: usize| (s[i].abs() - (still[0][i] * a + still[1][i] * b + still[2][i] * c).abs()).max(0.);
                    let n = s[0] + own * area(&e.path) * a;
                    if pressure(n, [s[1], s[2]], sx, sy) > 1e6 {
                        worst(99., "lifts", name);
                    }
                    if a == 1. {
                        worst((most([a, b, c]) + extra(1) * tx + extra(2) * ty) * 1e3 / basis.soil / more, "ground", name);
                    }
                }
                push = still[0][0] + still[1][0];
                for q in &r.fields {
                    let m: V3 = std::array::from_fn(|i| (1.2 * q[0][i] + 1.6 * q[1][i] + 0.5 * q[2][i]) * if 1.4 * q[0][i].abs() > (1.2 * q[0][i] + 1.6 * q[1][i]).abs() { 1.17 } else { 1. });
                    bend = bend.max(m[0].abs() + m[2].abs()).max(m[1].abs() + m[2].abs());
                }
                for (n, _) in &nodes {
                    let Some((cw, ch)) = size(*n) else { continue };
                    let v = |c: usize| -> f64 { p.now[c].get(n).map_or(0., |r| r[0]) };
                    let hard = 1.2 * v(DEAD) + 1.6 * v(LIVE) + 0.5 * v(SNOW);
                    // The ground takes what stands on the cone itself.
                    let under = most([1.2, 1.6, 0.5]).min(basis.soil * 1.5e-3) * (cw + depth) * (ch + depth);
                    worst((hard - under).max(0.) / (punched * 2. * (cw + ch + 2. * depth) * depth), "punch", "1.2D+1.6L");
                }
            }
        }
        worst(bend / design::bend_most(depth, basis.fc, basis.fy), "bend", "1.2D+1.6L");
        let need = design::bend(bend, depth, basis.fc, basis.fy).unwrap_or(design::most(basis.fc, basis.fy) * depth).max(0.0018 * high);
        (force.axial, force.moment, force.steel, force.bars) = (push / 1e3, bend / 1e3, need * 1000., design::mesh(need));
        out.push(force);
    }
    out
}
