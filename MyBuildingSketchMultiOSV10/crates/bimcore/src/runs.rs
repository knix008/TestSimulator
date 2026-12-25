//! What belongs to ducts, pipes and cables beside the runs themselves: flexible runs, insulation,
//! valves and dampers, wires between the pieces of a circuit.
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use serde_json::json;
use std::collections::BTreeMap;

pub fn is_run(cat: &str) -> bool {
    matches!(cat, "duct" | "pipe" | "tray" | "conduit")
}

/// The line of a run: a flexible one bends softly through its points.
pub fn line(d: &Doc, e: &Elem) -> Vec<P2> {
    let p = &e.path;
    if !d.flag(e, "flex") || p.len() < 3 {
        return p.clone();
    }
    let n = p.len();
    let mut out = vec![p[0]];
    for i in 0..n - 1 {
        let (a, b, c, e) = (p[i.saturating_sub(1)], p[i], p[i + 1], p[(i + 2).min(n - 1)]);
        for k in 1..=8 {
            let t = k as f64 / 8.0;
            let (t2, t3) = (t * t, t * t * t);
            out.push((b * 2.0 + (c - a) * t + (a * 2.0 - b * 5.0 + c * 4.0 - e) * t2 + (b * 3.0 - a - c * 3.0 + e) * t3) * 0.5);
        }
    }
    out
}

pub fn length(d: &Doc, e: &Elem) -> f64 {
    line(d, e).windows(2).map(|s| s[0].dist(s[1])).sum()
}

/// The point, the direction and the height of the middle of a run at a distance from its start.
pub fn place(d: &Doc, e: &Elem, s: f64) -> Option<(P2, P2, f64)> {
    let l = line(d, e);
    let mut left = s.clamp(0.0, length(d, e));
    let z = d.base(e) - d.num(e, "fall") / 1000.0 * left;
    for (i, w) in l.windows(2).enumerate() {
        let k = w[0].dist(w[1]);
        if left <= k || i + 2 == l.len() {
            let u = (w[1] - w[0]).unit();
            return Some((w[0] + u * left.min(k), u, z));
        }
        left -= k;
    }
    None
}

/// How far along a run a point lies, and how far beside it.
pub fn along(d: &Doc, e: &Elem, p: P2) -> (f64, f64) {
    let (mut best, mut run) = ((0.0, f64::MAX), 0.0);
    for w in line(d, e).windows(2) {
        let (q, t) = project(w[0], w[1], p);
        if q.dist(p) < best.1 {
            best = (run + t * w[0].dist(w[1]), q.dist(p));
        }
        run += w[0].dist(w[1]);
    }
    best
}

/// An outline around another one with a slit between them, so that a sleeve is one solid.
fn ring(outer: Vec<P2>, inner: Vec<P2>) -> Vec<P2> {
    let mut v = ccw(&outer);
    v.push(v[0]);
    let mut i = ccw(&inner);
    i.reverse();
    let k = (0..i.len()).min_by(|a, b| i[*a].dist(v[0]).total_cmp(&i[*b].dist(v[0]))).unwrap_or(0);
    v.extend((0..=i.len()).map(|j| i[(k + j) % i.len()]));
    v
}

fn section(d: &Doc, e: &Elem, grow: f64) -> Vec<P2> {
    let (w, h) = (d.num(e, "width") + 2.0 * grow, d.num(e, "depth") + 2.0 * grow);
    if e.cat == "duct" && d.text(e, "shape") != "round" { rect(p2(0., 0.), w, h, 0.0) } else { circle(p2(0., 0.), w / 2.0, 16) }
}

/// The insulation around a duct or pipe, as a profile: `insul` mm thick.
pub fn sleeve(d: &Doc, e: &Elem) -> Option<Vec<P2>> {
    let t = d.num(e, "insul").min(300.0);
    (matches!(e.cat.as_str(), "duct" | "pipe") && t > 0.5).then(|| ring(section(d, e, t), section(d, e, 0.5)))
}

/// A flexible duct or pipe, with its ribs.
pub fn flexible(d: &Doc, e: &Elem, mat: &str) -> Mesh {
    let mut m = Mesh::default();
    let (l, w, base) = (line(d, e), d.num(e, "width"), d.base(e));
    let (body, sleeve) = (circle(p2(0., 0.), w / 2.0, 14), sleeve(d, e));
    for s in l.windows(2) {
        m.sweep(mat, &body, at(s[0], base), at(s[1], base));
        if let Some(k) = &sleeve {
            m.sweep("insulation", k, at(s[0], base), at(s[1], base));
        }
    }
    if sleeve.is_none() {
        let long = length(d, e);
        let gap = (long / 150.0).max(w * 0.4).max(40.0);
        let rib = ring(circle(p2(0., 0.), w * 0.53 + 2.0, 12), circle(p2(0., 0.), w / 2.0 - 1.0, 12));
        let mut s = gap / 2.0;
        while s < long {
            if let Some((p, u, z)) = place(d, e, s) {
                m.sweep(mat, &rib, at(p - u * (gap * 0.12), z), at(p + u * (gap * 0.12), z));
            }
            s += gap;
        }
    }
    m
}

/// How long an accessory is along its run.
pub fn accessory_length(d: &Doc, e: &Elem) -> f64 {
    let own = d.num(e, "length");
    if own > 1.0 {
        return own;
    }
    let w = e.host.and_then(|h| d.elems.get(&h)).map_or(100.0, |h| d.num(h, "width"));
    match d.text(e, "kind") {
        "volume" => 200.0,
        "fire" => 300.0,
        "silencer" => 900.0,
        "check" => w * 1.2 + 60.0,
        _ => w * 1.6 + 80.0,
    }
}

pub fn accessory(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    let Some(h) = e.host.and_then(|h| d.elems.get(&h)).filter(|h| h.path.len() > 1) else { return m };
    let Some((p, u, z)) = place(d, h, d.num(e, "at")) else { return m };
    let (w, l) = (d.num(h, "width"), accessory_length(d, e));
    let kind = d.text(e, "kind");
    let body = |m: &mut Mesh, mat: &str, grow: f64, from: f64, to: f64| m.sweep(mat, &section(d, h, grow), [from, 0., 0.], [to, 0., 0.]);
    let half = l / 2.0;
    if h.cat == "duct" {
        let red = kind == "fire";
        body(&mut m, if red { "pipe-red" } else { "galvanized" }, if kind == "silencer" { 100.0 } else { 25.0 }, -half, half);
        for x in [-half, half] {
            body(&mut m, "steel", if kind == "silencer" { 120.0 } else { 45.0 }, x - 12.0, x + 12.0);
        }
        if kind != "silencer" {
            // The lever or the drive on the side.
            let y = if d.text(h, "shape") == "round" { w / 2.0 } else { w / 2.0 } + 25.0;
            m.prism("dark", &rect(p2(0.0, y + 40.0), if red { 140.0 } else { 40.0 }, 80.0, 0.0), -60.0, 60.0);
        }
    } else {
        for x in [-half, half] {
            m.sweep("steel", &circle(p2(0., 0.), w * 0.8 + 12.0, 16), [x - 8.0, 0., 0.], [x + 8.0, 0., 0.]);
        }
        let round = |m: &mut Mesh, mat: &str, r: f64, a: V3, b: V3| m.sweep(mat, &circle(p2(0., 0.), r, 14), a, b);
        round(&mut m, "steel", w * 0.68 + 4.0, [-half * 0.75, 0., 0.], [half * 0.75, 0., 0.]);
        match kind {
            "gate" | "globe" => {
                let top = w * if kind == "gate" { 2.0 } else { 1.6 } + 60.0;
                round(&mut m, "steel", w * 0.18 + 5.0, [0., 0., w * 0.5], [0., 0., top]);
                round(&mut m, "pipe-red", w * 0.7 + 25.0, [0., 0., top], [0., 0., top + 14.0]);
            }
            "strainer" => round(&mut m, "steel", w * 0.45 + 3.0, [0., 0., 0.], [half * 0.8, 0., -w * 1.2 - 40.0]),
            "meter" => {
                round(&mut m, "pipe-blue", w * 0.75 + 20.0, [0., 0., w * 0.5], [0., 0., w * 0.9 + 60.0]);
                round(&mut m, "white", w * 0.65 + 16.0, [0., 0., w * 0.9 + 60.0], [0., 0., w * 0.9 + 66.0]);
            }
            _ => m.prism("steel", &rect(p2(0., 0.), w * 0.6 + 10.0, w * 0.6 + 10.0, 0.0), w * 0.5, w * 0.9 + 20.0),
        }
    }
    let ang = u.y.atan2(u.x);
    m.map(|v| at(p + p2(v[0], v[1]).rotated(ang), z + v[2]));
    m
}

/// Walls of 60 minutes and more that a duct runs through: (duct, distance along it, wall).
pub fn crossings(d: &Doc) -> Vec<(Id, f64, Id)> {
    let mut out = vec![];
    let walls: Vec<&Elem> = d.elems.values().filter(|w| w.cat == "wall" && w.path.len() > 1 && d.num(w, "fire") >= 90.0 && !d.flag(w, "exterior")).collect();
    for e in d.elems.values().filter(|e| e.cat == "duct" && e.path.len() > 1) {
        for w in walls.iter().filter(|w| w.level == e.level && d.base(e) > d.base(w) && d.base(e) < d.base(w) + d.num(w, "height")) {
            let (t, mut run) = (d.track(w).points(), 0.0);
            for s in line(d, e).windows(2) {
                for k in t.windows(2) {
                    if let Some((x, y)) = line_hit(s[0], s[1] - s[0], k[0], k[1] - k[0]) {
                        if x > 0.0 && x < 1.0 && (0.0..1.0).contains(&y) {
                            out.push((e.id, run + x * s[0].dist(s[1]), w.id));
                        }
                    }
                }
                run += s[0].dist(s[1]);
            }
        }
    }
    out
}

/// The crossings where no fire damper sits.
pub fn undamped(d: &Doc) -> Vec<(Id, f64, Id)> {
    crossings(d).into_iter().filter(|(e, s, _)| !d.hosted(*e).any(|k| k.cat == "inline" && d.text(k, "kind") == "fire" && (d.num(k, "at") - s).abs() < 700.0)).collect()
}

/// Puts a fire damper wherever a duct runs through a fire wall.
pub fn dampers(d: &mut Doc) -> usize {
    let list = undamped(d);
    for (e, s, _) in &list {
        let level = d.elems[e].level;
        d.add(Elem { cat: "inline".into(), ty: "in-fire".into(), level, host: Some(*e), p: json!({"at": s}).as_object().cloned().unwrap(), ..Default::default() });
    }
    list.len()
}

/// Draws the wires of every circuit of a level: from piece to piece, and home to the board.
pub fn wires(d: &mut Doc, level: Id) -> usize {
    let old: Vec<Id> = d.elems.values().filter(|e| e.cat == "wire" && e.level == level && d.flag(e, "auto")).map(|e| e.id).collect();
    d.remove(&old);
    let mut by: BTreeMap<String, Vec<P2>> = BTreeMap::new();
    for e in d.elems.values().filter(|e| e.cat == "asset" && e.level == level && !e.path.is_empty()) {
        if let Some(c) = e.p.get("circuit").and_then(|v| v.as_str()).filter(|c| !c.is_empty()) {
            by.entry(c.into()).or_default().push(e.path[0]);
        }
    }
    let board = board_at(d, level);
    let n = by.len();
    for (c, mut left) in by {
        let mut at = board.unwrap_or(left[0]);
        let mut path = vec![];
        while !left.is_empty() {
            let i = (0..left.len()).min_by(|a, b| left[*a].dist(at).total_cmp(&left[*b].dist(at))).unwrap();
            at = left.swap_remove(i);
            path.push(at);
        }
        if let Some(b) = board {
            path.insert(0, b);
        }
        if path.len() < 2 {
            path.push(path[0] + p2(600.0, 600.0));
        }
        d.add(Elem { cat: "wire".into(), ty: "wr-branch".into(), level, path, p: json!({"circuit": c, "auto": true, "offset": 2600, "home": true}).as_object().cloned().unwrap(), ..Default::default() });
    }
    n
}

/// The switchboard that serves a level: on it, or the nearest one below or above.
pub fn board_at(d: &Doc, level: Id) -> Option<P2> {
    let z = d.level_z(level);
    d.elems.values().filter(|e| e.ty == "eps" && !e.path.is_empty()).min_by(|a, b| (d.level_z(a.level) - z).abs().total_cmp(&(d.level_z(b.level) - z).abs())).map(|e| e.path[0])
}

/// A wire as it is drawn: bows between the pieces, and strokes for its conductors near the board.
pub fn drawn(e: &Elem) -> Vec<Vec<P2>> {
    let mut out = vec![];
    for s in e.path.windows(2) {
        let l = s[0].dist(s[1]);
        if l < 1.0 {
            continue;
        }
        out.push(Track { a: s[0], b: s[1], bulge: (l * 0.12).max(2.0) }.points());
    }
    if let Some(first) = out.first().filter(|f| f.len() > 2) {
        let (p, q) = (first[1], first[2]);
        let u = (q - p).unit();
        let strokes: Vec<Vec<P2>> = (0..3).map(|i| p + u * (90.0 * i as f64)).map(|c| vec![c - (u + u.left()) * 90.0, c + (u + u.left()) * 90.0]).collect();
        out.extend(strokes);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn el(cat: &str, ty: &str, path: &[P2], p: serde_json::Value) -> Elem {
        Elem { cat: cat.into(), ty: ty.into(), level: 1, path: path.to_vec(), p: p.as_object().cloned().unwrap(), ..Default::default() }
    }

    #[test]
    fn accessories_sit_on_their_run() {
        let mut d = Doc::default();
        let duct = d.add(el("duct", "du-supply", &[p2(0., 0.), p2(6000., 0.), p2(6000., 6000.)], json!({"insul": 25})));
        let pipe = d.add(el("pipe", "pi-cold", &[p2(0., 2000.), p2(6000., 2000.)], json!({"insul": 30})));
        let j = crate::build::Joins::new(&d);
        for t in default_types().iter().filter(|t| t.cat == "inline") {
            let host = if t.p["on"] == "duct" { duct } else { pipe };
            let mut e = el("inline", &t.id, &[], json!({"at": 7000}));
            e.host = Some(host);
            let id = d.add(e);
            let m = crate::build::element(&d, &d.elems[&id], &j);
            let (lo, hi) = m.bounds().unwrap();
            let want = if host == duct { p2(6000., 1000.) } else { p2(6000., 2000.) };
            assert!(m.volume() > 0. && lo[0] < want.x && hi[0] >= want.x && lo[1] < want.y && hi[1] > want.y, "{} {lo:?} {hi:?}", t.id);
        }
        // Insulation: the ring around the pipe.
        let m = crate::build::element(&d, &d.elems[&pipe], &j);
        let skin: f64 = m.tris["insulation"].iter().map(|t| dot(t[0], cross(t[1], t[2])) / 6.0).sum();
        let want = std::f64::consts::PI * (70f64.powi(2) - 40f64.powi(2)) * 6000.;
        assert!((skin / want - 1.).abs() < 0.06, "{}", skin / want);
    }

    #[test]
    fn flexible_runs_pass_through_their_points() {
        let mut d = Doc::default();
        let p = [p2(0., 0.), p2(2000., 800.), p2(4000., 0.), p2(5000., 2000.)];
        let id = d.add(el("duct", "du-flex", &p, json!({})));
        let l = line(&d, &d.elems[&id]);
        assert!(p.iter().all(|q| l.iter().any(|k| k.dist(*q) < 1e-6)));
        assert!(length(&d, &d.elems[&id]) > 6000. && crate::build::element(&d, &d.elems[&id], &crate::build::Joins::new(&d)).volume() > 0.);
    }

    #[test]
    fn fire_dampers_go_where_ducts_cross_fire_walls() {
        let mut d = Doc::default();
        d.add(el("wall", "w-core", &[p2(3000., -3000.), p2(3000., 3000.)], json!({"height": 3300})));
        d.add(el("wall", "w-part", &[p2(4000., -3000.), p2(4000., 3000.)], json!({"height": 3300})));
        d.add(el("duct", "du-supply", &[p2(0., 0.), p2(6000., 0.)], json!({})));
        assert_eq!(undamped(&d).len(), 1);
        assert_eq!(dampers(&mut d), 1);
        assert!(undamped(&d).is_empty());
        assert_eq!(d.elems.values().find(|e| e.cat == "inline").unwrap().p["at"], json!(3000.0));
    }

    #[test]
    fn wires_join_the_pieces_of_a_circuit() {
        let mut d = Doc::default();
        for x in [2000., 4000., 6000.] {
            d.add(el("asset", "pendant", &[p2(x, 1000.)], json!({"circuit": "1L-01"})));
        }
        d.add(el("asset", "eps", &[p2(0., 0.)], json!({})));
        assert_eq!(wires(&mut d, 1), 1);
        assert_eq!(wires(&mut d, 1), 1);
        let w: Vec<&Elem> = d.elems.values().filter(|e| e.cat == "wire").collect();
        assert!(w.len() == 1 && w[0].path.len() == 4 && w[0].path[0] == p2(0., 0.));
        assert!(drawn(w[0]).len() == 6);
    }
}
