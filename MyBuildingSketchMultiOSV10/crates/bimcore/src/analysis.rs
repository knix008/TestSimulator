//! The structure as lines and nodes, loaded by its floors, solved as an elastic frame in space.
//! For early design: linear, gross sections, vertical loads. Not a code check.
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug)]
pub struct Section {
    /// N/mm², mm², mm⁴
    pub e: f64,
    pub g: f64,
    pub a: f64,
    pub iy: f64,
    pub iz: f64,
    pub j: f64,
    /// Section moduli, mm³
    pub wy: f64,
    pub wz: f64,
    /// Weight N/mm³ and the stress allowed, N/mm²
    pub weight: f64,
    pub allow: f64,
}

pub fn section(d: &Doc, e: &Elem) -> Section {
    if e.cat == "truss" {
        let w = d.num(e, "width");
        return section_of(w, w, d.text(e, "material"), d.text(e, "section"));
    }
    section_of(d.num(e, "width"), d.num(e, "depth"), d.text(e, "material"), d.text(e, "shape"))
}
fn section_of(w: f64, h: f64, material: &str, shape: &str) -> Section {
    let (em, g, weight, allow) = match material {
        "steel" => (205_000., 79_000., 77e-6, 183.),
        "wood" => (11_000., 700., 5e-6, 10.),
        _ => (26_000., 11_000., 24e-6, 12.),
    };
    // iy bends about the level axis (depth counts), iz sideways.
    let (a, iy, iz, j) = match shape {
        "round" if material == "steel" => {
            // A tube with a wall of 1/20.
            let (r, q) = (w / 2., w * 0.45);
            let i = std::f64::consts::FRAC_PI_4 * (r.powi(4) - q.powi(4));
            (std::f64::consts::PI * (r * r - q * q), i, i, 2. * i)
        }
        "round" => {
            let i = std::f64::consts::PI * w.powi(4) / 64.;
            (std::f64::consts::PI * w * w / 4., i, i, 2. * i)
        }
        "h" => {
            let (f, t) = ((h * 0.05).max(9.), (w * 0.05).max(7.));
            (2. * w * f + (h - 2. * f) * t, (w * h.powi(3) - (w - t) * (h - 2. * f).powi(3)) / 12., (2. * f * w.powi(3) + (h - 2. * f) * t.powi(3)) / 12., (2. * w * f.powi(3) + h * t.powi(3)) / 3.)
        }
        _ => {
            let (b, s) = (w.max(h), w.min(h));
            (w * h, w * h.powi(3) / 12., h * w.powi(3) / 12., b * s.powi(3) * (1. / 3. - 0.21 * s / b))
        }
    };
    let side = if shape == "round" { w } else { h };
    Section { e: em, g, a, iy, iz, j, wy: iy / (side / 2.), wz: iz / (w / 2.), weight, allow }
}

#[derive(Clone, Debug)]
pub struct Member {
    pub id: Id,
    pub a: usize,
    pub b: usize,
    /// Downward load, N/mm
    pub q: f64,
    pub s: Section,
    /// The part of `q` that is there all the time.
    pub dead: f64,
    /// Floors rest on it.
    pub carries: bool,
    pub upright: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Frame {
    pub nodes: Vec<V3>,
    pub members: Vec<Member>,
    /// Which of the six movements are held.
    pub held: BTreeMap<usize, [bool; 6]>,
    /// Forces on nodes, N
    pub push: Vec<(usize, V3)>,
    /// Load that found no beam, N
    pub lost: f64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Force {
    pub id: Id,
    /// kN and kNm, the largest along the element
    pub axial: f64,
    pub shear: f64,
    pub moment: f64,
    pub stress: f64,
    /// Stress over what is allowed
    pub ratio: f64,
    /// Sag against its ends, mm
    pub sag: f64,
    /// The combination that strains it most
    pub combo: String,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    pub forces: Vec<Force>,
    /// kN
    pub load: f64,
    pub reaction: f64,
    pub lost: f64,
    pub sway: f64,
    pub nodes: usize,
    pub supports: usize,
    /// (combination, highest ratio, sway)
    pub combos: Vec<(String, f64, f64)>,
}

/// How much of each kind of load counts: dead, live, wind, seismic, or a name the user gave.
pub type Factors = BTreeMap<String, f64>;

/// Lines and nodes from columns, beams, braces, joists and trusses, loads from the floors above the beams.
/// `live`: kN/m² where a floor does not say it (`load`).
pub fn frame(d: &Doc, live: f64) -> Frame {
    frame_with(d, live, &Factors::from([("dead".into(), 1.), ("live".into(), 1.)]))
}

/// What goes together: `info.combos` = [{name, f: {dead: 1, live: 1}}], or the usual ones.
pub fn combos(d: &Doc) -> Vec<(String, Factors)> {
    let own: Vec<(String, Factors)> = d.info.get("combos").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|c| Some((c["name"].as_str()?.to_string(), serde_json::from_value(c["f"].clone()).ok()?))).collect();
    if !own.is_empty() {
        return own;
    }
    let mut out = vec![("D+L", vec![("dead", 1.), ("live", 1.)])];
    let has = |k: &str| d.elems.values().any(|e| e.cat == "load" && d.text(e, "case") == k);
    if has("snow") {
        out.push(("D+S", vec![("dead", 1.), ("snow", 1.)]));
    }
    if has("wind") || d.info.get("windLoad").and_then(|v| v.as_f64()).unwrap_or(0.) > 0. {
        out.push(("D+0.75(L+W)", vec![("dead", 1.), ("live", 0.75), ("wind", 0.75)]));
        out.push(("0.6D+W", vec![("dead", 0.6), ("wind", 1.)]));
    }
    if has("seismic") || d.info.get("seismic").and_then(|v| v.as_f64()).unwrap_or(0.) > 0. {
        out.push(("D+0.75L+0.7E", vec![("dead", 1.), ("live", 0.75), ("seismic", 0.7)]));
    }
    out.into_iter().map(|(n, f)| (n.to_string(), f.into_iter().map(|(k, v)| (k.to_string(), v)).collect())).collect()
}

/// Every combination solved; each member keeps the forces of the one that strains it most.
pub fn envelope(d: &Doc, live: f64) -> Result<Report, String> {
    let mut best: Option<Report> = None;
    for (name, f) in combos(d) {
        let mut r = solve(&frame_with(d, live, &f)).map_err(|e| format!("{name}: {e}"))?;
        r.forces.iter_mut().for_each(|f| f.combo = name.clone());
        r.combos = vec![(name, r.forces.iter().map(|f| f.ratio).fold(0., f64::max), r.sway)];
        best = Some(match best {
            None => r,
            Some(mut b) => {
                for (x, y) in b.forces.iter_mut().zip(r.forces) {
                    if y.ratio > x.ratio {
                        *x = Force { sag: x.sag.max(y.sag), ..y };
                    }
                }
                b.sway = b.sway.max(r.sway);
                b.combos.extend(r.combos);
                b
            }
        });
    }
    best.ok_or_else(|| "there is no combination".into())
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Beam,
    Upright,
    Top,
    Web,
}

pub fn frame_with(d: &Doc, live: f64, by: &Factors) -> Frame {
    let factor = |k: &str| by.get(k).copied().unwrap_or(0.0);
    let mut f = Frame::default();
    let mut ends: Vec<(Id, V3, V3, Kind)> = vec![];
    for e in d.elems.values() {
        let base = d.base(e);
        match (e.cat.as_str(), &e.path[..]) {
            ("column", [p, ..]) => ends.push((e.id, at(*p, base), at(*p, base + d.num(e, "height")), Kind::Upright)),
            ("beam", [p, q, ..]) => ends.push((e.id, at(*p, base), at(*q, base), Kind::Beam)),
            ("brace", [p, q, ..]) => ends.push((e.id, at(*p, base), at(*q, base + d.val(e, "height").and_then(|v| v.as_f64()).unwrap_or(3300.)), Kind::Upright)),
            ("joists", _) => ends.extend(crate::framing::bars(d, e).into_iter().map(|b| (e.id, b.a, b.b, Kind::Beam))),
            // A shallow truss works as one beam; a deep one as its bars.
            ("truss", [p, q, ..]) if d.num(e, "depth") < 750. => ends.push((e.id, at(*p, base), at(*q, base), Kind::Beam)),
            ("truss", _) => ends.extend(crate::framing::bars(d, e).into_iter().map(|b| (e.id, b.a, b.b, if b.part == crate::framing::Part::Top { Kind::Top } else { Kind::Web }))),
            _ => {}
        }
    }
    // Ends that almost meet are one node: a storey's slab may lie between two columns.
    let mut cells: BTreeMap<(i64, i64), Vec<usize>> = BTreeMap::new();
    let mut nodes: Vec<V3> = vec![];
    let mut node = |p: V3| {
        let c = ((p[0] / 500.).floor() as i64, (p[1] / 500.).floor() as i64);
        for i in -1..=1 {
            for j in -1..=1 {
                if let Some(k) = cells.get(&(c.0 + i, c.1 + j)).and_then(|v| v.iter().find(|k| { let q = nodes[**k]; (q[0] - p[0]).hypot(q[1] - p[1]) < 150. && (q[2] - p[2]).abs() < 700. })) {
                    return *k;
                }
            }
        }
        nodes.push(p);
        cells.entry(c).or_default().push(nodes.len() - 1);
        nodes.len() - 1
    };
    let mut lines: Vec<(Id, usize, usize, Kind)> = ends.iter().map(|(i, a, b, c)| (*i, node(*a), node(*b), *c)).filter(|l| l.1 != l.2).collect();
    // Loads the user drew, as single forces: (where, N). A force over a beam gets a node there.
    let mut forces: Vec<(V3, V3)> = vec![];
    for e in d.elems.values().filter(|e| e.cat == "load") {
        let k = factor(Some(d.text(e, "case")).filter(|c| !c.is_empty()).unwrap_or("live")) * 1000.0;
        let way = [d.num(e, "fx") * k, d.num(e, "fy") * k, d.num(e, "fz") * k];
        let z = d.base(e);
        if way == [0.0; 3] {
            continue;
        }
        match e.path[..] {
            [p] => {
                let on = ends.iter().filter(|b| b.3 == Kind::Beam && (b.1[2] - z).abs() < 700.).map(|b| project(p2(b.1[0], b.1[1]), p2(b.2[0], b.2[1]), p).0).min_by(|x, y| x.dist(p).total_cmp(&y.dist(p))).filter(|q| q.dist(p) < 3000.);
                let q = at(on.unwrap_or(p), z);
                // Only on a beam: a node with nothing on it would leave the frame loose.
                if on.is_some() {
                    node(q);
                }
                forces.push((q, way));
            }
            [p, q] => {
                let n = (p.dist(q) / 500.).ceil().max(1.) as usize;
                let each = p.dist(q) / 1000. / n as f64;
                forces.extend((0..n).map(|i| (at(p.lerp(q, (i as f64 + 0.5) / n as f64), z), way.map(|v| v * each))));
            }
            _ if e.path.len() > 2 => {
                let (lo, hi) = bounds(e.path.iter().copied()).unwrap();
                let step = ((hi.x - lo.x).max(hi.y - lo.y) / 30.).max(400.);
                let spots: Vec<P2> = (0..((hi.x - lo.x) / step).ceil() as usize).flat_map(|i| (0..((hi.y - lo.y) / step).ceil() as usize).map(move |j| lo + p2(i as f64 + 0.5, j as f64 + 0.5) * step)).filter(|p| contains(&e.path, *p)).collect();
                let each = area(&e.path) / 1e6 / spots.len().max(1) as f64;
                forces.extend(spots.into_iter().map(|p| (at(p, z), way.map(|v| v * each))));
            }
            _ => {}
        }
    }
    f.nodes = nodes;
    // A beam is cut where a column or another beam meets it.
    lines = lines
        .into_iter()
        .flat_map(|(id, a, b, kind)| {
            let (p, q) = (f.nodes[a], f.nodes[b]);
            if kind != Kind::Beam {
                return vec![(id, a, b, kind)];
            }
            let mut on: Vec<(f64, usize)> = f.nodes.iter().enumerate().filter(|(k, n)| *k != a && *k != b && (n[2] - p[2]).abs() < 700.).filter_map(|(k, n)| { let (x, t) = project(p2(p[0], p[1]), p2(q[0], q[1]), p2(n[0], n[1])); (x.dist(p2(n[0], n[1])) < 150. && t > 0.01 && t < 0.99).then_some((t, k)) }).collect();
            on.sort_by(|x, y| x.0.total_cmp(&y.0));
            let mut from = a;
            let mut out = vec![];
            for k in on.into_iter().map(|o| o.1).chain([b]) {
                out.push((id, from, k, kind));
                from = k;
            }
            out
        })
        .collect();
    f.members = lines.iter().map(|(id, a, b, k)| { let s = section(d, &d.elems[id]); let q = s.a * s.weight; Member { id: *id, a: *a, b: *b, q: q * factor("dead"), dead: q, s, carries: matches!(k, Kind::Beam | Kind::Top), upright: *k == Kind::Upright } }).collect();
    // Beams by place, to find the nearest one below a spot of floor.
    const C: f64 = 3000.;
    let mut near: BTreeMap<(i64, i64), Vec<usize>> = BTreeMap::new();
    for (i, m) in f.members.iter().enumerate().filter(|(_, m)| m.carries) {
        let (p, q) = (f.nodes[m.a], f.nodes[m.b]);
        let n = (sub(q, p)[0].hypot(sub(q, p)[1]) / 1000.).ceil().max(1.) as usize;
        for k in 0..=n {
            let t = k as f64 / n as f64;
            let v = near.entry((((p[0] + (q[0] - p[0]) * t) / C).floor() as i64, ((p[1] + (q[1] - p[1]) * t) / C).floor() as i64)).or_default();
            if v.last() != Some(&i) {
                v.push(i);
            }
        }
    }
    for e in d.elems.values().filter(|e| matches!(e.cat.as_str(), "floor" | "roof") && e.path.len() > 2) {
        let z = d.base(e);
        let Some((lo, hi)) = bounds(e.path.iter().copied()) else { continue };
        let own = d.thickness(e) * if e.cat == "roof" { 12e-6 } else { 22e-6 };
        let live = d.val(e, "load").and_then(|v| v.as_f64()).unwrap_or(if e.cat == "roof" { 1.0 } else { live });
        let step = (((hi.x - lo.x) * (hi.y - lo.y)).sqrt() / 60.).clamp(400., 1500.);
        let mut spots = vec![];
        for i in 0..((hi.x - lo.x) / step).ceil() as usize {
            for j in 0..((hi.y - lo.y) / step).ceil() as usize {
                let p = lo + p2(i as f64 + 0.5, j as f64 + 0.5) * step;
                if contains(&e.path, p) && !e.holes.iter().any(|h| contains(h, p)) {
                    spots.push(p);
                }
            }
        }
        // The spots stand for the exact area.
        let each = (area(&e.path) - crate::build::holes(d, e).iter().map(|h| area(h)).sum::<f64>()) / spots.len().max(1) as f64 ; let (own, live) = (each * own, each * live * 1e-3);
        let each = own * factor("dead") + live * factor("live");
        for p in spots {
            let c = ((p.x / C).floor() as i64, (p.y / C).floor() as i64);
            let best = (-2..=2)
                .flat_map(|i| (-2..=2).map(move |j| (c.0 + i, c.1 + j)))
                .filter_map(|c| near.get(&c))
                .flatten()
                .filter(|i| (f.nodes[f.members[**i].a][2] - z).abs() < 1200.)
                .map(|i| { let m = &f.members[*i]; let (a, b) = (f.nodes[m.a], f.nodes[m.b]); (project(p2(a[0], a[1]), p2(b[0], b[1]), p).0.dist(p), *i) })
                .min_by(|x, y| x.0.total_cmp(&y.0));
            match best.filter(|b| b.0 < 7000.) {
                Some((_, i)) => {
                    let l = p2(f.nodes[f.members[i].a][0], f.nodes[f.members[i].a][1]).dist(p2(f.nodes[f.members[i].b][0], f.nodes[f.members[i].b][1]));
                    f.members[i].q += each / l;
                    f.members[i].dead += own / l;
                }
                None => f.lost += each,
            }
        }
    }
    // Upright forces go to the beam below, sideways ones to the nearest ends.
    for (p, way) in forces {
        let at_node = f.nodes.iter().position(|n| (n[0] - p[0]).hypot(n[1] - p[1]) < 150. && (n[2] - p[2]).abs() < 700.).filter(|k| f.members.iter().any(|m| m.a == *k || m.b == *k));
        if let Some(k) = at_node {
            f.push.push((k, way));
            continue;
        }
        let best = f.members.iter().enumerate().filter(|(_, m)| m.carries && (f.nodes[m.a][2] - p[2]).abs() < 1200.).map(|(i, m)| { let (a, b) = (f.nodes[m.a], f.nodes[m.b]); let (q, t) = project(p2(a[0], a[1]), p2(b[0], b[1]), p2(p[0], p[1])); (q.dist(p2(p[0], p[1])), i, t.clamp(0., 1.), p2(a[0], a[1]).dist(p2(b[0], b[1]))) }).min_by(|x, y| x.0.total_cmp(&y.0)).filter(|b| b.0 < 7000.);
        match best {
            Some((_, i, t, l)) => {
                f.members[i].q -= way[2] / l;
                let (a, b) = (f.members[i].a, f.members[i].b);
                f.push.push((a, [way[0] * (1. - t), way[1] * (1. - t), 0.]));
                f.push.push((b, [way[0] * t, way[1] * t, 0.]));
            }
            None => f.lost += dot(way, way).sqrt(),
        }
    }
    let num = |k: &str| d.info.get(k).and_then(|v| v.as_f64()).unwrap_or(0.);
    let side = |k: &str| { let a = num(k).to_radians(); p2(a.cos(), a.sin()) };
    // Wind on the breadth of the building (`windLoad` kN/m², from `windFrom` degrees), storey by storey.
    if num("windLoad") > 0. && factor("wind") != 0. {
        let u = side("windFrom");
        for (i, l) in d.levels.iter().enumerate().filter(|(_, l)| l.z > 100.) {
            let wide: Vec<f64> = d.elems.values().filter(|e| e.cat == "floor" && e.level == l.id || e.cat == "roof" && (d.base(e) - l.z).abs() < 700.).flat_map(|e| e.path.iter().map(|p| p.dot(u.left())).collect::<Vec<_>>()).collect();
            let (lo, hi) = wide.iter().fold((f64::MAX, f64::MIN), |r, v| (r.0.min(*v), r.1.max(*v)));
            let nodes: Vec<usize> = (0..f.nodes.len()).filter(|k| (f.nodes[*k][2] - l.z).abs() < 700. && f.members.iter().any(|m| m.upright && (m.a == *k || m.b == *k))).collect();
            if hi <= lo || nodes.is_empty() {
                continue;
            }
            let below = if i > 0 { l.z - d.levels[i - 1].z.max(0.) } else { 0. };
            let above = d.levels.get(i + 1).map_or(0., |n| n.z - l.z);
            let all = num("windLoad") * 1e-3 * (hi - lo) * (below + above) / 2. * factor("wind") / nodes.len() as f64;
            f.push.extend(nodes.into_iter().map(|k| (k, [u.x * all, u.y * all, 0.])));
        }
    }
    // An earthquake as a share of the weight, sideways.
    if num("seismic") > 0. && factor("seismic") != 0. {
        let u = side("windFrom");
        let more: Vec<(usize, V3)> = f.members.iter().flat_map(|m| { let (a, b) = (f.nodes[m.a], f.nodes[m.b]); let v = sub(b, a); let w = m.dead * dot(v, v).sqrt() * num("seismic") * factor("seismic") / 2.; [(m.a, [u.x * w, u.y * w, 0.]), (m.b, [u.x * w, u.y * w, 0.])] }).collect();
        f.push.extend(more);
    }
    // Held: the feet of the lowest columns, and beam ends that rest on something that is no column.
    let mut count = vec![(0, false, false); f.nodes.len()];
    for m in &f.members {
        for (k, n) in [(m.a, 0), (m.b, 1)] {
            count[k].0 += 1;
            count[k].1 |= m.upright && n == 1;
            count[k].2 |= m.upright && n == 0;
        }
    }
    for (i, (n, top, foot)) in count.iter().enumerate() {
        if *foot && !*top {
            f.held.insert(i, [true; 6]);
        } else if *n == 1 && !*top && !*foot {
            f.held.insert(i, [true, true, true, true, false, false]);
        }
    }
    // A truss without a column under its ends rests on walls there.
    for e in d.elems.values().filter(|e| e.cat == "truss" && d.num(e, "depth") >= 750.) {
        for p in e.path.iter().take(2) {
            let z = d.base(e);
            if let Some(k) = f.nodes.iter().position(|n| (n[0] - p.x).hypot(n[1] - p.y) < 150. && (n[2] - z).abs() < 700.).filter(|k| !count[*k].1 && !count[*k].2) {
                f.held.insert(k, [true, true, true, true, false, true]);
            }
        }
    }
    f
}

type M12 = [[f64; 12]; 12];

/// Stiffness in the member's own axes, its turn into space, its length, and the loads its ends would hold.
fn member(f: &Frame, m: &Member) -> (M12, [V3; 3], f64, [f64; 12]) {
    let (p, q) = (f.nodes[m.a], f.nodes[m.b]);
    let v = sub(q, p);
    let l = dot(v, v).sqrt();
    let x = norm(v);
    let y = if x[2].abs() > 0.999 { [0., 1., 0.] } else { norm(cross([0., 0., 1.], x)) };
    let z = cross(x, y);
    let s = &m.s;
    let mut k = [[0.; 12]; 12];
    let mut put = |i: usize, j: usize, v: f64| {
        k[i][j] = v;
        k[j][i] = v;
    };
    for (i, v) in [(0, s.e * s.a / l), (3, s.g * s.j / l)] {
        put(i, i, v);
        put(i + 6, i + 6, v);
        put(i, i + 6, -v);
    }
    // Bending: about z moves y, about y moves z (with the other sign).
    for (t, r, i, sign) in [(1, 5, s.iz, 1.), (2, 4, s.iy, -1.)] {
        let e = s.e * i;
        let (a, b, c, d) = (12. * e / l.powi(3), 6. * e / l.powi(2) * sign, 4. * e / l, 2. * e / l);
        for (i, j, v) in [(t, t, a), (t + 6, t + 6, a), (t, t + 6, -a), (t, r, b), (t, r + 6, b), (r, t + 6, -b), (t + 6, r + 6, -b), (r, r, c), (r + 6, r + 6, c), (r, r + 6, d)] {
            put(i, j, v);
        }
    }
    // The load hangs straight down along the length.
    let w = [x, y, z].map(|a| -m.q * a[2]);
    let mut fix = [0.; 12];
    for i in 0..3 {
        fix[i] = w[i] * l / 2.;
        fix[i + 6] = w[i] * l / 2.;
    }
    (fix[5], fix[11]) = (w[1] * l * l / 12., -w[1] * l * l / 12.);
    (fix[4], fix[10]) = (-w[2] * l * l / 12., w[2] * l * l / 12.);
    (k, [x, y, z], l, fix)
}

pub fn solve(f: &Frame) -> Result<Report, String> {
    let n = f.nodes.len();
    if f.members.is_empty() {
        return Err("there are no columns or beams".into());
    }
    if n > 6000 {
        return Err("the frame is too big".into());
    }
    // Nodes in an order that keeps neighbours together, so that the matrix stays narrow.
    let mut next: Vec<Vec<usize>> = vec![vec![]; n];
    for m in &f.members {
        next[m.a].push(m.b);
        next[m.b].push(m.a);
    }
    let mut order: Vec<usize> = vec![];
    let mut seen = vec![false; n];
    let mut starts: Vec<usize> = (0..n).collect();
    starts.sort_by(|a, b| (f.nodes[*a][0] + f.nodes[*a][1] * 0.3).total_cmp(&(f.nodes[*b][0] + f.nodes[*b][1] * 0.3)));
    for s in starts {
        if seen[s] {
            continue;
        }
        seen[s] = true;
        let mut i = order.len();
        order.push(s);
        while i < order.len() {
            let mut k: Vec<usize> = next[order[i]].iter().copied().filter(|k| !seen[*k]).collect();
            k.sort_by_key(|k| next[*k].len());
            for k in k {
                if !std::mem::replace(&mut seen[k], true) {
                    order.push(k);
                }
            }
            i += 1;
        }
    }
    let mut dof = vec![[usize::MAX; 6]; n];
    let mut size = 0;
    for i in &order {
        for c in 0..6 {
            if !f.held.get(i).is_some_and(|h| h[c]) {
                dof[*i][c] = size;
                size += 1;
            }
        }
    }
    let parts: Vec<_> = f.members.iter().map(|m| member(f, m)).collect();
    let ends = |m: &Member| -> [usize; 12] { std::array::from_fn(|i| if i < 6 { dof[m.a][i] } else { dof[m.b][i - 6] }) };
    let mut first: Vec<usize> = (0..size).collect();
    for m in &f.members {
        let e = ends(m);
        let lo = e.iter().copied().min().unwrap_or(0);
        e.iter().filter(|i| **i < size).for_each(|i| first[*i] = first[*i].min(lo));
    }
    // Rows of the lower half, from the first entry that is not zero.
    let mut a: Vec<Vec<f64>> = first.iter().enumerate().map(|(i, f)| vec![0.; i + 1 - f]).collect();
    let mut b = vec![0.; size];
    let space = |t: &[V3; 3], v: &[f64; 12]| -> [f64; 12] { std::array::from_fn(|i| { let (g, c) = (i / 3 * 3, i % 3); (0..3).map(|k| t[k][c] * v[g + k]).sum() }) };
    for (m, (k, t, _, fix)) in f.members.iter().zip(&parts) {
        let e = ends(m);
        // T' K T by blocks of three.
        let mut kt = [[0.; 12]; 12];
        for i in 0..12 {
            for j in 0..12 {
                let g = j / 3 * 3;
                kt[i][j] = (0..3).map(|c| k[i][g + c] * t[c][j % 3]).sum();
            }
        }
        for i in (0..12).filter(|i| e[*i] < size) {
            let g = i / 3 * 3;
            for j in (0..12).filter(|j| e[*j] < size && e[*j] <= e[i]) {
                a[e[i]][e[j] - first[e[i]]] += (0..3).map(|c| t[c][i % 3] * kt[g + c][j]).sum::<f64>();
            }
        }
        let load = space(t, fix);
        (0..12).filter(|i| e[*i] < size).for_each(|i| b[e[i]] += load[i]);
    }
    for (k, way) in &f.push {
        (0..3).filter(|c| dof[*k][*c] < size).for_each(|c| b[dof[*k][c]] += way[c]);
    }
    // Cholesky inside the envelope.
    for i in 0..size {
        let fi = first[i];
        for j in fi..=i {
            let from = fi.max(first[j]);
            let sum: f64 = if from < j { a[i][from - fi..j - fi].iter().zip(&a[j][from - first[j]..j - first[j]]).map(|(x, y)| x * y).sum() } else { 0. };
            let v = a[i][j - fi] - sum;
            if i == j {
                if v <= 1e-6 {
                    return Err("the frame can move: something is not held".into());
                }
                a[i][j - fi] = v.sqrt();
            } else {
                a[i][j - fi] = v / a[j][j - first[j]];
            }
        }
    }
    for i in 0..size {
        let s: f64 = (first[i]..i).map(|j| a[i][j - first[i]] * b[j]).sum();
        b[i] = (b[i] - s) / a[i][i - first[i]];
    }
    for i in (0..size).rev() {
        b[i] /= a[i][i - first[i]];
        for j in first[i]..i {
            b[j] -= a[i][j - first[i]] * b[i];
        }
    }
    let mut r = Report { lost: f.lost / 1e3, nodes: n, supports: f.held.len(), ..Default::default() };
    let mut by: BTreeMap<Id, Force> = BTreeMap::new();
    for (m, (k, t, l, fix)) in f.members.iter().zip(&parts) {
        let e = ends(m);
        let u: [f64; 12] = std::array::from_fn(|i| if e[i] < size { b[e[i]] } else { 0. });
        let own: [f64; 12] = std::array::from_fn(|i| { let g = i / 3 * 3; (0..3).map(|c| t[i % 3][c] * u[g + c]).sum() });
        let s: [f64; 12] = std::array::from_fn(|i| (0..12).map(|j| k[i][j] * own[j]).sum::<f64>() - fix[i]);
        r.load += m.q * l / 1e3;
        for (end, g) in [(m.a, 0), (m.b, 6)] {
            if f.held.contains_key(&end) {
                r.reaction += (0..3).map(|c| t[c][2] * s[g + c]).sum::<f64>() / 1e3;
            }
        }
        r.sway = r.sway.max(u[0].hypot(u[1])).max(u[6].hypot(u[7]));
        let w = -m.q * t[2][2];
        let f = by.entry(m.id).or_insert(Force { id: m.id, ..Default::default() });
        for i in 0..=8 {
            let x = l * i as f64 / 8.;
            let my = s[4] + s[2] * x + w * x * x / 2.;
            let mz = s[5] - s[1] * x;
            let stress = (s[0].abs().max(s[6].abs())) / m.s.a + my.abs() / m.s.wy + mz.abs() / m.s.wz;
            f.moment = f.moment.max(my.hypot(mz) / 1e6);
            f.shear = f.shear.max((s[2] + w * x).hypot(s[1]) / 1e3);
            if stress > f.stress {
                (f.stress, f.ratio) = (stress, stress / m.s.allow);
            }
        }
        // Pressed is positive.
        if s[0].abs() / 1e3 > f.axial.abs() {
            f.axial = s[0] / 1e3;
        }
        // The middle against the straight line between the ends.
        let mid = w * l.powi(4) / (384. * m.s.e * m.s.iy) + l / 8. * (own[10] - own[4]);
        f.sag = f.sag.max(mid.abs());
    }
    for (_, way) in &f.push {
        r.load -= way[2] / 1e3;
    }
    r.forces = by.into_values().collect();
    Ok(r)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn el(cat: &str, ty: &str, path: &[(f64, f64)], p: serde_json::Value) -> Elem {
        Elem { cat: cat.into(), ty: ty.into(), level: 1, path: path.iter().map(|q| p2(q.0, q.1)).collect(), p: p.as_object().cloned().unwrap(), ..Default::default() }
    }

    #[test]
    fn loads_combine_and_systems_carry() {
        // One bay with a truss of joists between two beams.
        let mut d = Doc::default();
        for p in [(0., 0.), (8000., 0.), (8000., 6000.), (0., 6000.)] {
            d.add(el("column", "k-steel", &[p], json!({"height": 3300})));
        }
        for (a, b) in [((0., 0.), (8000., 0.)), ((0., 6000.), (8000., 6000.)), ((0., 0.), (0., 6000.)), ((8000., 0.), (8000., 6000.))] {
            d.add(Elem { level: 2, ..el("beam", "b-steel", &[a, b], json!({})) });
        }
        let plain = solve(&frame(&d, 0.)).unwrap();
        d.add(Elem { level: 2, ..el("joists", "js-steel", &[(0., 0.), (8000., 0.), (8000., 6000.), (0., 6000.)], json!({"count": 3})) });
        d.add(Elem { level: 2, ..el("load", "", &[(4000., 3000.)], json!({"fz": -30, "case": "live"})) });
        let r = solve(&frame(&d, 0.)).unwrap();
        assert!((r.load - r.reaction).abs() < 1e-3 * r.load, "{} {}", r.load, r.reaction);
        assert!(r.load > plain.load + 30.);
        // The joist under the force: P L / 4 = 45 kNm and a little for its own weight.
        let m = r.forces.iter().find(|f| d.elems[&f.id].cat == "joists").unwrap().moment;
        assert!(m > 45. && m < 48., "{m}");
        // Wind pushes the frame over; the envelope says which combination counts.
        d.info.insert("windLoad".into(), json!(1.2));
        d.add(Elem { level: 2, ..el("floor", "f-conc", &[(0., 0.), (8000., 0.), (8000., 6000.), (0., 6000.)], json!({})) });
        let e = envelope(&d, 2.5).unwrap();
        assert_eq!(e.combos.len(), 3);
        // Sideways: 16 kN at the top of four stiff columns.
        assert!(e.combos[2].2 > e.combos[0].2 * 2., "{:?}", e.combos);
        // A storm on such a frame rules the columns, but not the joist.
        d.info.insert("windLoad".into(), json!(20.));
        let e = envelope(&d, 2.5).unwrap();
        assert!(e.forces.iter().any(|f| d.elems[&f.id].cat == "column" && f.combo != "D+L"));
        assert!(e.forces.iter().any(|f| d.elems[&f.id].cat == "joists" && f.combo == "D+L"));
        d.info.insert("combos".into(), json!([{"name": "only", "f": {"dead": 1.4}}]));
        assert_eq!(envelope(&d, 2.5).unwrap().combos[0].0, "only");
        // A truss on two columns: chord force = M / depth.
        let mut d = Doc::default();
        for x in [0., 18000.] {
            d.add(el("column", "k-rc", &[(x, 0.)], json!({"height": 3300})));
        }
        let t = d.add(Elem { level: 2, ..el("truss", "ts-pratt", &[(0., 0.), (18000., 0.)], json!({"panel": 1500, "width": 160})) });
        d.add(Elem { level: 2, ..el("load", "", &[(0., 0.), (18000., 0.)], json!({"fz": -10, "case": "live"})) });
        let r = solve(&frame(&d, 0.)).unwrap();
        let f = r.forces.iter().find(|f| f.id == t).unwrap();
        let want = 10. * 18. * 18. / 8. / 1.5;
        assert!((f.axial.abs() / want - 1.).abs() < 0.25, "{} {want}", f.axial);
    }

    #[test]
    fn frames_are_solved() {
        let near = |a: f64, b: f64, what: &str| assert!((a / b - 1.).abs() < 1e-3, "{what}: {a} {b}");
        // A beam on two walls: wl²/8 and 5wl⁴/384EI.
        let mut d = Doc::default();
        d.add(el("beam", "b-steel", &[(0., 0.), (8000., 0.)], json!({})));
        let mut f = frame(&d, 0.);
        f.members[0].q = 20.;
        let s = f.members[0].s;
        let r = solve(&f).unwrap();
        near(r.forces[0].moment, 20. * 64. / 8., "moment");
        near(r.forces[0].shear, 80., "shear");
        near(r.forces[0].sag, 5. * 20. * 8000f64.powi(4) / 384. / s.e / s.iy, "sag");
        near(r.reaction, 160., "reaction");
        // Held at both ends: wl²/12.
        f.held.values_mut().for_each(|h| *h = [true; 6]);
        f.members.push(Member { a: 0, b: 1, q: 0., ..f.members[0].clone() });
        f.nodes.push([4000., 0., 0.]);
        f.members = vec![Member { a: 0, b: 2, ..f.members[0].clone() }, Member { a: 2, b: 1, ..f.members[0].clone() }];
        let r = solve(&f).unwrap();
        near(r.forces[0].moment, 20. * 64. / 12., "held moment");
        // One end free: wl²/2.
        f.held.remove(&1);
        near(solve(&f).unwrap().forces[0].moment, 20. * 64. / 2., "cantilever");
    }

    #[test]
    fn floors_load_the_frame() {
        let mut d = Doc::default();
        let c = [(0., 0.), (6000., 0.), (6000., 5000.), (0., 5000.)];
        for (i, p) in c.iter().enumerate() {
            d.add(el("column", "k-steel", &[*p], json!({"height": 3300})));
            d.add(el("beam", "b-steel", &[*p, c[(i + 1) % 4]], json!({"offset": 3300})));
        }
        let id = d.add(el("floor", "f-conc", &c, json!({"load": 3})));
        d.elems.get_mut(&id).unwrap().level = 2;
        let f = frame(&d, 2.5);
        assert_eq!((f.nodes.len(), f.held.len(), f.lost), (8, 4, 0.));
        let r = solve(&f).unwrap();
        let steel: f64 = f.members.iter().map(|m| { let v = sub(f.nodes[m.a], f.nodes[m.b]); m.s.a * m.s.weight * dot(v, v).sqrt() }).sum::<f64>() / 1e3;
        assert!((r.load - steel - 30. * (0.2 * 22. + 3.)).abs() < 1e-6, "{} {steel}", r.load);
        assert!((r.reaction - r.load).abs() < 1e-3);
        assert!(r.forces.iter().all(|f| f.ratio > 0. && f.ratio < 1.), "{:?}", r.forces);
        d.elems.clear();
        assert!(solve(&frame(&d, 2.5)).is_err());
    }
}
