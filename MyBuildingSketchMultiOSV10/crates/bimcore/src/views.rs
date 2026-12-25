//! Drawings: plans, sections and elevations as lines and filled shapes, in millimetres.
use crate::build::{self, Joins};
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use serde::Serialize;

/// cut: what the plane cuts. see: what lies beyond. sym: symbols such as door swings. room, axis.
#[derive(Clone, Debug, Serialize)]
pub struct Shape {
    pub id: Id,
    pub cat: String,
    pub kind: &'static str,
    pub pts: Vec<P2>,
    pub closed: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub text: String,
    /// Filled with this material, or with nothing.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub fill: String,
    /// Drawn in this colour instead of the usual one.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub color: String,
}

fn shape(e: &Elem, kind: &'static str, pts: Vec<P2>, closed: bool) -> Shape {
    Shape { id: e.id, cat: e.cat.clone(), kind, pts, closed, text: String::new(), fill: String::new(), color: String::new() }
}

fn arc(c: P2, from: P2, turn: f64) -> Vec<P2> {
    (0..=12).map(|i| c + (from - c).rotated(turn * i as f64 / 12.0)).collect()
}

/// The plan of a level, cut 1.2 m above it.
pub fn plan(d: &Doc, level: Id) -> Vec<Shape> {
    plan_with(d, level, false)
}

/// `fine`: with the layers of the walls.
pub fn plan_with(d: &Doc, level: Id, fine: bool) -> Vec<Shape> {
    plan_at(d, level, fine, CUT)
}

/// Where a plan is cut when nobody says otherwise, above its level.
pub const CUT: f64 = 1200.0;

/// What hangs over a level, seen in a mirror on its floor: ceilings with their net, lights and outlets
/// of air, beams, and the walls cut below the ceiling.
pub fn ceiling(d: &Doc, level: Id) -> Vec<Shape> {
    let mut out: Vec<Shape> = plan_at(d, level, false, 2300.0).into_iter().filter(|s| matches!(s.cat.as_str(), "wall" | "curtain" | "column" | "beam" | "duct" | "pipe" | "tray" | "conduit" | "inline" | "grid" | "shaft" | "room") && s.kind != "sym").map(|s| if s.cat == "room" { Shape { text: String::new(), ..s } } else { s }).collect();
    let joins = Joins::new(d);
    for e in d.elems.values().filter(|e| e.level == level && !e.path.is_empty()) {
        match e.cat.as_str() {
            "ceiling" if e.path.len() > 2 => {
                out.push(Shape { text: format!("CH {:.0}", d.num(e, "offset")), ..shape(e, "see", e.path.clone(), true) });
                out.extend(build::holes(d, e).into_iter().map(|h| shape(e, "see", h, true)));
                // The net of a suspended ceiling, from the middle of the room.
                let net = d.val(e, "module").and_then(|v| v.as_f64()).unwrap_or(if e.ty == "c-tile" { 600.0 } else { 0.0 });
                let u = (e.path[1] - e.path[0]).unit();
                if net > 100.0 && area(&e.path) / net < 5e6 {
                    let a = u.y.atan2(u.x);
                    for turn in [a, a + std::f64::consts::FRAC_PI_2] {
                        let ring: Vec<P2> = e.path.iter().map(|p| p.rotated(-turn)).collect();
                        let (lo, hi) = bounds(ring.iter().copied()).unwrap_or_default();
                        let mid = (lo.y + hi.y) / 2.0;
                        let n = ((hi.y - lo.y) / 2.0 / net).floor() as i64;
                        for k in -n..=n {
                            let y = mid + net * k as f64;
                            let mut xs: Vec<f64> = (0..ring.len()).filter_map(|i| { let (a, b) = (ring[i], ring[(i + 1) % ring.len()]); ((a.y > y) != (b.y > y)).then(|| a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)) }).collect();
                            xs.sort_by(f64::total_cmp);
                            out.extend(xs.chunks_exact(2).map(|w| shape(e, "layer", vec![p2(w[0], y).rotated(turn), p2(w[1], y).rotated(turn)], false)));
                        }
                    }
                }
            }
            "asset" if build::element(d, e, &joins).bounds().is_some_and(|b| b.1[2] > d.level_z(level) + 1900.0 && b.0[2] > d.level_z(level) + 1200.0) => {
                let m = build::element(d, e, &joins);
                let c = e.path[0];
                let rot = d.num(e, "rot").to_radians();
                if let Some((lo, hi)) = bounds(m.all().flatten().map(|p| (p2(p[0], p[1]) - c).rotated(-rot))) {
                    let r = [lo, p2(hi.x, lo.y), hi, p2(lo.x, hi.y)].map(|p| c + p.rotated(rot));
                    out.push(Shape { color: "#c98a1b".into(), ..shape(e, "see", r.to_vec(), true) });
                    out.push(Shape { color: "#c98a1b".into(), ..shape(e, "see", vec![r[0], r[2]], false) });
                    out.push(Shape { color: "#c98a1b".into(), ..shape(e, "see", vec![r[1], r[3]], false) });
                }
            }
            _ => {}
        }
    }
    out
}

/// The plan of a level cut at a height above it.
pub fn plan_at(d: &Doc, level: Id, fine: bool, at_height: f64) -> Vec<Shape> {
    let joins = Joins::new(d);
    let mut out = vec![];
    let order = ["image", "terrain", "site", "lot", "area", "room", "floor", "stair", "ramp", "asset", "mat", "strip", "foundation", "wall", "curtain", "door", "window", "opening", "decal", "column", "railing", "mass", "form", "beam", "joists", "truss", "shaft", "divider", "duct", "tray", "pipe", "conduit", "inline", "skylight", "dormer", "fabric", "parking", "letters", "mline", "wire"];
    let mut elems: Vec<&Elem> = d.elems.values().filter(|e| e.level == level && !e.path.is_empty() || e.host.and_then(|h| d.elems.get(&h)).is_some_and(|h| h.level == level)).collect();
    elems.sort_by_key(|e| order.iter().position(|c| *c == e.cat).unwrap_or(99));
    for e in elems {
        match e.cat.as_str() {
            "wall" if e.path.len() > 1 => {
                // The pieces between the openings that the cut meets.
                let len = d.track(e).len();
                let mut gaps: Vec<[f64; 4]> = d.hosted(e.id).filter(|o| matches!(o.cat.as_str(), "door" | "window" | "opening")).map(|o| build::hole(d, o)).filter(|h| h[2] < at_height && h[3] > at_height).collect();
                gaps.sort_by(|x, y| x[0].total_cmp(&y[0]));
                let fill = d.ty(&e.ty).and_then(|t| t.layers.iter().find(|l| l.role == "structure")).map_or("concrete".into(), |l| l.material.clone());
                let mut s = 0.0;
                // A leaning wall is met further out.
                let lean = joins.lean(d, e);
                let cut_z = d.level_z(level) + at_height;
                let mut piece = |s0: f64, s1: f64| {
                    let mut pts = joins.strip(d, e, s0, s1);
                    if let Some(f) = &lean {
                        pts.iter_mut().for_each(|p| { let q = f(at(*p, cut_z)); *p = p2(q[0], q[1]); });
                    }
                    out.push(Shape { fill: fill.clone(), ..shape(e, "cut", pts, true) })
                };
                for g in gaps {
                    let (g0, g1) = (g[0].max(0.0), g[1].min(len));
                    if g0 > s + 1.0 {
                        piece(s, g0);
                    }
                    s = f64::max(s, g1);
                }
                if s < len - 1.0 {
                    piece(s, len);
                }
                if let Some(t) = d.ty(&e.ty).filter(|t| fine && t.layers.len() > 1) {
                    let (track, half) = (d.track(e), d.thickness(e) / 2.0);
                    let holes: Vec<_> = d.hosted(e.id).filter(|o| matches!(o.cat.as_str(), "door" | "window" | "opening")).map(|o| build::hole(d, o)).filter(|h| h[2] < at_height && h[3] > at_height).collect();
                    let mut cuts = track.stations();
                    cuts.extend(holes.iter().flat_map(|h| [h[0], h[1]]));
                    cuts.sort_by(f64::total_cmp);
                    let mut off = 0.0;
                    for l in &t.layers[..t.layers.len() - 1] {
                        off += l.t;
                        let k = if d.flag(e, "flip") { off - half } else { half - off };
                        for c in cuts.windows(2).filter(|c| c[1] - c[0] > 1.0 && !holes.iter().any(|h| h[0] < (c[0] + c[1]) / 2.0 && h[1] > (c[0] + c[1]) / 2.0)) {
                            out.push(shape(e, "layer", c.iter().map(|s| track.at(*s)).map(|(p, u)| p + u.left() * k).collect(), false));
                        }
                    }
                }
            }
            "curtain" if e.path.len() > 1 => {
                let t = d.track(e);
                for k in [-60.0, 0.0, 60.0] {
                    out.push(shape(e, "cut", t.stations().iter().map(|s| t.at(*s)).map(|(p, u)| p + u.left() * k).collect(), false));
                }
            }
            "door" | "window" | "opening" => {
                let Some(w) = e.host.and_then(|h| d.elems.get(&h)).filter(|w| w.path.len() > 1) else { continue };
                let (c, u) = d.track(w).at(d.num(e, "at"));
                let (t, wd) = (d.thickness(w) / 2.0, d.num(e, "width"));
                let side = if d.flag(e, "flip") { -1.0 } else { 1.0 };
                let n = u.left() * side;
                let (p, q) = (c - u * (wd / 2.0), c + u * (wd / 2.0));
                for k in [-t, t] {
                    out.push(shape(e, "see", vec![p + n * k, q + n * k], false));
                }
                if e.cat == "window" {
                    out.push(shape(e, "sym", vec![p, q], false));
                } else if e.cat == "door" {
                    match build::operation(d, e) {
                    "slide" => {
                        out.push(shape(e, "sym", vec![p + n * 30.0, c + n * 30.0], false));
                        out.push(shape(e, "sym", vec![c - n * 30.0, q - n * 30.0], false));
                    }
                    // The leaf half out of its pocket.
                    "pocket" => {
                        let way = if d.flag(e, "mirror") { -1.0 } else { 1.0 };
                        let edge = if way > 0.0 { p } else { q };
                        out.push(shape(e, "sym", vec![edge + u * (wd * 0.5 * way), edge], false));
                        out.push(shape(e, "hidden", rect(edge - u * (wd * 0.5 * way), wd, 60.0, u.y.atan2(u.x)), true));
                    }
                    "fold" => {
                        let k = (d.num(e, "leaves").max(2.0) as usize).min(12);
                        let l = wd / k as f64;
                        out.push(shape(e, "sym", (0..=k).map(|i| p + u * (l * i as f64 * 0.7) + n * if i % 2 == 1 { l * 0.71 } else { 0.0 }).collect(), false));
                    }
                    "revolve" => {
                        out.push(shape(e, "sym", circle(c, wd / 2.0, 32), true));
                        for i in 0..2 {
                            let v = u.rotated(0.4 + std::f64::consts::FRAC_PI_2 * i as f64) * (wd / 2.0);
                            out.push(shape(e, "sym", vec![c - v, c + v], false));
                        }
                    }
                    // It lies under the ceiling when it is open.
                    "overhead" => {
                        let h = d.num(e, "height");
                        out.push(shape(e, "sym", vec![p, q], false));
                        out.push(shape(e, "hidden", vec![p + n * t, q + n * t, q + n * (t + h), p + n * (t + h)], true));
                    }
                    _ => {
                        let leaves = if d.num(e, "leaves") > 1.0 { 2 } else { 1 };
                        let l = wd / leaves as f64;
                        // (hinge, closed leaf direction): one leaf, or two that meet in the middle.
                        let hinges = if leaves == 2 { vec![(p, u), (q, u * -1.0)] } else if d.flag(e, "mirror") { vec![(q, u * -1.0)] } else { vec![(p, u)] };
                        for (h, dir) in hinges {
                            let turn = if dir.cross(n) > 0.0 { 1.0 } else { -1.0 };
                            let sweep = arc(h, h + dir * l, turn * std::f64::consts::FRAC_PI_2);
                            out.push(shape(e, "sym", vec![h, *sweep.last().unwrap()], false));
                            out.push(shape(e, "sym", sweep, false));
                        }
                    }
                    }
                }
            }
            "column" => {
                let m = build::element(d, e, &joins);
                let z = (d.level_z(level) + at_height).clamp(d.base(e) + 1.0, d.base(e) + d.num(e, "height").max(3.0) - 1.0);
                let pts = section_loops(&m, z);
                let fill = d.text(e, "material").to_string();
                out.extend(pts.into_iter().map(|p| Shape { fill: fill.clone(), ..shape(e, "cut", p, true) }));
            }
            "stair" if e.path.len() > 1 => {
                let t = build::treads(d, e);
                out.extend(t.iter().map(|t| shape(e, "see", t.0.clone(), true)));
                // The line walked, from the bottom to the top.
                let mut walk: Vec<(f64, P2)> = t.iter().map(|t| (t.1, centroid(&t.0))).collect();
                walk.sort_by(|a, b| a.0.total_cmp(&b.0));
                out.push(Shape { text: "UP".into(), ..shape(e, "sym", walk.into_iter().map(|w| w.1).collect(), false) });
            }
            "asset" => {
                let m = build::element(d, e, &joins);
                let c = e.path[0];
                let rot = d.num(e, "rot").to_radians();
                let pts: Vec<P2> = m.all().flatten().map(|p| (p2(p[0], p[1]) - c).rotated(-rot)).collect();
                if let Some((lo, hi)) = bounds(pts) {
                    let r = [lo, p2(hi.x, lo.y), hi, p2(lo.x, hi.y)].map(|p| c + p.rotated(rot));
                    out.push(shape(e, "see", r.to_vec(), true));
                    // A line near the back tells which way it faces.
                    let y = lo.y + (hi.y - lo.y) * 0.8;
                    out.push(shape(e, "see", vec![c + p2(lo.x, y).rotated(rot), c + p2(hi.x, y).rotated(rot)], false));
                }
            }
            "room" => {
                let a = crate::rooms::net_area(d, level, &e.path) / 1e6;
                out.push(Shape { text: format!("{}\n{}\n{a:.1} m²", d.text(e, "name"), d.text(e, "number")), ..shape(e, "room", e.path.clone(), true) });
            }
            "floor" | "site" => {
                let fill = if e.cat == "site" { d.text(e, "material").to_string() } else { String::new() };
                out.push(Shape { fill, ..shape(e, "see", e.path.clone(), true) });
                out.extend(build::holes(d, e).into_iter().map(|h| shape(e, "see", h, true)));
            }
            "mat" => out.push(shape(e, "hidden", e.path.clone(), true)),
            "foundation" | "strip" | "beam" | "ramp" | "duct" | "tray" | "pipe" | "conduit" => {
                let w = d.num(e, "width") / 2.0;
                let line = crate::runs::line(d, e);
                if e.path.len() < 2 {
                    out.push(shape(e, "hidden", rect(e.path[0], w * 2.0, d.num(e, "depth"), d.num(e, "rot").to_radians()), true));
                }
                for s in line.windows(2) {
                    let n = (s[1] - s[0]).unit().left() * w;
                    let kind = if matches!(e.cat.as_str(), "beam" | "strip") { "hidden" } else { "see" };
                    out.push(shape(e, kind, vec![s[0] + n, s[1] + n, s[1] - n, s[0] - n], true));
                }
            }
            "terrain" => {
                out.push(Shape { fill: d.text(e, "material").into(), ..shape(e, "see", e.path.clone(), true) });
                out.extend(crate::terrain::contours(d, e, 500.0).into_iter().map(|(_, p, q)| shape(e, "see", vec![p, q], false)));
                // Every second line says how high it lies.
                let mut long: std::collections::BTreeMap<i64, (P2, P2)> = Default::default();
                for (z, p, q) in crate::terrain::contours(d, e, 1000.0) {
                    let l = long.entry(z.round() as i64).or_insert((p, q));
                    if p.dist(q) > l.0.dist(l.1) {
                        *l = (p, q);
                    }
                }
                out.extend(long.into_iter().map(|(z, (p, q))| Shape { text: format!("{:.1}", z as f64 / 1000.0), color: "#8a6a3a".into(), ..shape(e, "text", vec![p.lerp(q, 0.5)], false) }));
            }
            "joint" | "rebar" | "solid" => {
                let m = build::element(d, e, &joins);
                if let Some((lo, hi)) = bounds(m.all().flatten().map(|p| p2(p[0], p[1]))) {
                    out.push(shape(e, "hidden", vec![lo, p2(hi.x, lo.y), hi, p2(lo.x, hi.y)], true));
                }
            }
            "mass" | "form" => {
                let m = crate::forms::body(d, e);
                let cuts = section_loops(&m, d.level_z(level) + at_height);
                let kind = if build::is_void(d, e) { "hidden" } else if e.cat == "mass" { "see" } else { "cut" };
                let fill = if kind == "cut" { d.text(e, "material").to_string() } else { String::new() };
                if cuts.is_empty() {
                    if let Some((lo, hi)) = bounds(m.all().flatten().map(|p| p2(p[0], p[1]))) {
                        out.push(shape(e, "hidden", if e.path.len() > 2 { e.path.clone() } else { vec![lo, p2(hi.x, lo.y), hi, p2(lo.x, hi.y)] }, true));
                    }
                }
                out.extend(cuts.into_iter().map(|p| Shape { fill: fill.clone(), ..shape(e, kind, p, true) }));
            }
            "joists" => {
                out.push(shape(e, "hidden", e.path.clone(), true));
                out.extend(crate::framing::bars(d, e).iter().map(|b| shape(e, "hidden", vec![p2(b.a[0], b.a[1]), p2(b.b[0], b.b[1])], false)));
            }
            "truss" if e.path.len() > 1 => {
                let n = (e.path[1] - e.path[0]).unit().left() * (d.num(e, "width") / 2.0);
                out.push(shape(e, "hidden", vec![e.path[0] + n, e.path[1] + n, e.path[1] - n, e.path[0] - n], true));
                out.push(shape(e, "axis", e.path.clone(), false));
            }
            "divider" => out.push(shape(e, "hidden", e.path.clone(), false)),
            "area" => out.push(Shape { text: format!("{}\n{:.1} m²", d.text(e, "name"), area(&e.path) / 1e6), color: match d.text(e, "use") { "parking" => "#7d848a", "common" => "#c98a1b", "none" => "#b0b4b9", _ => "#2f6fbf" }.into(), ..shape(e, "area", e.path.clone(), true) }),
            "lot" => out.push(Shape { color: "#c03030".into(), text: format!("{:.1} m²", area(&e.path) / 1e6), ..shape(e, "lot", e.path.clone(), true) }),
            "load" => {
                let v = [d.num(e, "fx"), d.num(e, "fy"), d.num(e, "fz")];
                let unit = match e.path.len() { 1 => "kN", 2 => "kN/m", _ => "kN/m²" };
                let text = format!("{} {:.1} {unit}", d.text(e, "case"), dot(v, v).sqrt());
                let p = if e.path.len() > 2 { centroid(&e.path) } else { e.path.iter().fold(p2(0., 0.), |s, p| s + *p) * (1.0 / e.path.len() as f64) };
                if e.path.len() > 1 {
                    out.push(Shape { color: "#d2463c".into(), ..shape(e, "see", e.path.clone(), e.path.len() > 2) });
                }
                for k in [0.0, 1.5707963] {
                    let u = p2(180., 180.).rotated(k);
                    out.push(Shape { color: "#d2463c".into(), ..shape(e, "see", vec![p - u, p + u], false) });
                }
                out.push(Shape { color: "#d2463c".into(), text, ..shape(e, "text", vec![p + p2(0., 350.)], false) });
            }
            "image" => {
                let (w, h) = (d.num(e, "width"), d.num(e, "width") * d.val(e, "ratio").and_then(|v| v.as_f64()).unwrap_or(0.7));
                out.push(Shape { text: d.text(e, "data").into(), ..shape(e, "image", rect(e.path[0], w, h, d.num(e, "rot").to_radians()), true) });
            }
            "skylight" => {
                if let Some(r) = crate::roofs::cut(d, e) {
                    out.push(shape(e, "see", vec![r[0], r[2]], false));
                    out.push(shape(e, "see", vec![r[1], r[3]], false));
                    out.push(shape(e, "see", r, true));
                }
            }
            "dormer" => {
                let m = build::element(d, e, &joins);
                for t in m.edges.iter().filter(|t| t[0][2].max(t[1][2]) > d.base(e)) {
                    let (p, q) = (p2(t[0][0], t[0][1]), p2(t[1][0], t[1][1]));
                    if p.dist(q) > 200.0 {
                        out.push(shape(e, "see", vec![p, q], false));
                    }
                }
            }
            "decal" => {
                if let Some(w) = e.host.and_then(|h| d.elems.get(&h)).filter(|w| w.path.len() > 1) {
                    let (c, u) = d.track(w).at(d.num(e, "at"));
                    let n = u.left() * ((d.thickness(w) / 2.0 + 20.0) * if d.flag(e, "flip") != d.flag(w, "flip") { -1.0 } else { 1.0 });
                    let half = u * (d.num(e, "width") / 2.0);
                    out.push(Shape { color: "#7a4fb0".into(), ..shape(e, "see", vec![c + n - half, c + n + half], false) });
                }
            }
            // A bow tie for a valve, a slanted blade for a damper.
            "inline" => {
                let Some(h) = e.host.and_then(|h| d.elems.get(&h)) else { continue };
                let Some((p, u, _)) = crate::runs::place(d, h, d.num(e, "at")) else { continue };
                let (l, w, n) = (crate::runs::accessory_length(d, e) / 2.0, d.num(h, "width") / 2.0 + 30.0, u.left());
                if h.cat == "duct" {
                    out.push(shape(e, "see", vec![p - u * l - n * w, p + u * l - n * w, p + u * l + n * w, p - u * l + n * w], true));
                    out.push(shape(e, "see", vec![p - u * l * 0.8 - n * w * 0.8, p + u * l * 0.8 + n * w * 0.8], false));
                } else {
                    let (l, w) = (l.max(120.0), w.max(90.0));
                    out.push(shape(e, "see", vec![p - u * l - n * w, p + u * l + n * w, p + u * l - n * w, p - u * l + n * w], true));
                }
                let tag = match d.text(e, "kind") { "fire" => "FD", "volume" => "VD", "silencer" => "SA", "check" => "CV", "strainer" => "STR", "meter" => "M", _ => "" };
                if !tag.is_empty() {
                    out.push(Shape { text: tag.into(), ..shape(e, "text", vec![p + n * (w + 200.0)], false) });
                }
            }
            "wire" => {
                out.extend(crate::runs::drawn(e).into_iter().map(|p| Shape { color: "#2f7d4f".into(), ..shape(e, "see", p, false) }));
                if d.flag(e, "home") && e.path.len() > 1 {
                    out.push(Shape { text: d.text(e, "circuit").into(), color: "#2f7d4f".into(), ..shape(e, "text", vec![e.path[0].lerp(e.path[1], 0.5) + p2(0.0, 250.0)], false) });
                }
            }
            "fabric" => {
                for r in crate::bending::sheets(d, e) {
                    out.push(shape(e, "hidden", vec![r[0], r[2]], false));
                    out.push(shape(e, "hidden", r, true));
                }
            }
            "parking" => {
                let list = crate::parking::stalls(d, e);
                let first = d.num(e, "first").max(1.0) as usize;
                for (i, (p, wide)) in list.into_iter().enumerate() {
                    let c = centroid(&p);
                    out.push(Shape { text: format!("{}{}", if wide { "♿ " } else { "" }, first + i), ..shape(e, "text", vec![c], false) });
                    out.push(shape(e, "see", vec![p[1], p[2], p[3], p[0]], false));
                }
            }
            "letters" => {
                if let Some((lo, hi)) = bounds(build::element(d, e, &joins).all().flatten().map(|p| p2(p[0], p[1]))) {
                    out.push(shape(e, "see", vec![lo, p2(hi.x, lo.y), hi, p2(lo.x, hi.y)], true));
                    out.push(Shape { text: d.text(e, "text").into(), ..shape(e, "text", vec![lo.lerp(hi, 0.5) - p2(0.0, 250.0)], false) });
                }
            }
            "mline" => out.push(Shape { color: d.text(e, "color").into(), ..shape(e, "see", e.path.clone(), false) }),
            "railing" => out.push(shape(e, "see", e.path.clone(), false)),
            _ => {}
        }
    }
    let z = d.level_z(level);
    for e in d.elems.values().filter(|e| e.cat == "shaft" && e.path.len() > 2 && d.base(e) <= z + 1.0 && d.base(e) + d.num(e, "height") >= z - 1.0) {
        out.push(shape(e, "hidden", e.path.clone(), true));
        let (a, b) = (e.path[0], e.path[e.path.len() / 2]);
        out.push(shape(e, "hidden", vec![a, b], false));
        if e.path.len() > 3 {
            out.push(shape(e, "hidden", vec![e.path[1], e.path[(e.path.len() / 2 + 1) % e.path.len()]], false));
        }
    }
    // Scanned points about the height of the cut.
    for c in &d.clouds {
        out.push(Shape { id: c.id, cat: "cloud".into(), kind: "points", pts: c.slice(z + 900.0, z + 1500.0, 15_000), closed: false, text: String::new(), fill: String::new(), color: "#5b7fa6".into() });
    }
    // Linked buildings: the level of theirs that lies at this height.
    for l in &d.links {
        let Some(near) = l.doc.levels.iter().min_by(|a, b| (a.z + l.z - z).abs().total_cmp(&(b.z + l.z - z).abs())).filter(|n| (n.z + l.z - z).abs() < 1500.0) else { continue };
        for mut s in plan(&l.doc, near.id).into_iter().filter(|s| s.kind != "axis") {
            s.pts.iter_mut().for_each(|p| *p = l.at + p.rotated(l.rot.to_radians()));
            out.push(Shape { id: l.id, cat: "link".into(), color: "#6a7f99".into(), ..s });
        }
    }
    for g in &d.grids {
        out.push(Shape { id: g.id, cat: "grid".into(), kind: "axis", pts: vec![g.a, g.b], closed: false, text: g.name.clone(), fill: String::new(), color: String::new() });
    }
    out
}

/// The outlines where a solid meets the height z.
fn section_loops(m: &Mesh, z: f64) -> Vec<Vec<P2>> {
    let segs = m.all().filter_map(|t| cut(t, |p| p[2] - z).map(|(a, b)| (p2(a[0], a[1]), p2(b[0], b[1])))).collect();
    chain(segs)
}

fn cut(t: &[V3; 3], side: impl Fn(V3) -> f64) -> Option<(V3, V3)> {
    let s = t.map(&side);
    let mut hit = vec![];
    for i in 0..3 {
        let (a, b) = (s[i], s[(i + 1) % 3]);
        if (a > 0.0) != (b > 0.0) {
            let k = a / (a - b);
            let (p, q) = (t[i], t[(i + 1) % 3]);
            hit.push([0, 1, 2].map(|c| p[c] + (q[c] - p[c]) * k));
        }
    }
    (hit.len() == 2).then(|| (hit[0], hit[1]))
}

/// Joins loose pieces into closed outlines.
pub fn chain(mut segs: Vec<(P2, P2)>) -> Vec<Vec<P2>> {
    segs.retain(|s| s.0.dist(s.1) > 1e-3);
    let mut out = vec![];
    while let Some((a, b)) = segs.pop() {
        let mut l = vec![a, b];
        while let Some(i) = segs.iter().position(|s| s.0.dist(l[l.len() - 1]) < 0.5 || s.1.dist(l[l.len() - 1]) < 0.5) {
            let s = segs.swap_remove(i);
            let end = l[l.len() - 1];
            l.push(if s.0.dist(end) < 0.5 { s.1 } else { s.0 });
        }
        if l[0].dist(l[l.len() - 1]) < 0.5 {
            l.pop();
            let l = clean(&l);
            if l.len() > 2 {
                out.push(l);
            }
        }
    }
    out
}

/// Looks from the line a→b to its left. Drawing x runs along the line, y is the height. `depth`:
/// how far it sees. What the plane cuts is filled; the rest are its visible edges.
pub fn section(d: &Doc, a: P2, b: P2, depth: f64) -> Vec<Shape> {
    let u = (b - a).unit();
    let n = u.left();
    let len = a.dist(b);
    // Along the line (looking left of a→b, the right hand is b): x, height, distance.
    let view = |p: V3| {
        let q = p2(p[0], p[1]) - a;
        [q.dot(u), p[2], q.dot(n)]
    };
    let solids: Vec<(&Elem, Mesh)> = build::all(d)
        .into_iter()
        .filter_map(|(id, mut m)| {
            m.map(view);
            let (lo, hi) = m.bounds()?;
            (hi[2] > 0.0 && lo[2] < depth && hi[0] > 0.0 && lo[0] < len).then_some((&d.elems[&id], m))
        })
        .collect();
    let mut out = picture(&solids, len, depth);
    if out.is_empty() {
        return out;
    }
    for l in &d.levels {
        out.push(Shape { id: l.id, cat: "level".into(), kind: "axis", pts: vec![p2(0.0, l.z), p2(len, l.z)], closed: false, text: l.name.clone(), fill: String::new(), color: String::new() });
    }
    out
}

/// The building from a camera as lines: `eye`, `look` (mm), `fov` degrees; without an angle a parallel view.
pub fn camera(d: &Doc, eye: V3, look: V3, fov: f64, bounds_box: Option<(V3, V3)>) -> Vec<Shape> {
    let way = norm(sub(look, eye));
    let mut right = norm(cross(way, [0., 0., 1.]));
    if dot(right, right) < 0.5 {
        right = [1., 0., 0.];
    }
    let up = cross(right, way);
    let near = 300.0;
    let mut list: Vec<(&Elem, Mesh)> = vec![];
    for (id, mut m) in build::all(d) {
        if let Some((lo, hi)) = bounds_box {
            m = crate::csg::in_box(&m, lo, hi, None);
        }
        // What stands beside the camera is cut off in front of it.
        if fov > 1.0 {
            m = crate::csg::half(&m, way.map(|v| -v), -(dot(way, eye) + near), None);
        }
        if m.count() > 0 {
            m.map(|p| { let q = sub(p, eye); [dot(q, right), dot(q, up), dot(q, way)] });
            list.push((&d.elems[&id], m));
        }
    }
    let far = list.iter().filter_map(|s| s.1.bounds()).map(|b| (b.0[2], b.1[2])).fold((f64::MAX, f64::MIN), |r, b| (r.0.min(b.0), r.1.max(b.1)));
    let mid = dot(sub(look, eye), way).max(1000.0);
    if fov > 1.0 {
        // Straight lines stay straight, and so does 1/distance along them.
        let edge = mid * (fov.min(120.0).to_radians() / 2.0).tan();
        for (_, m) in &mut list {
            m.map(|p| { let z = p[2].max(near * 0.5); [p[0] * mid / z, p[1] * mid / z, mid * mid * (1.0 / near - 1.0 / z)] });
        }
        list = list.into_iter().map(|(e, m)| (e, crate::csg::in_box(&m, [-edge * 1.5, -edge, -1e12], [edge * 1.5, edge, 1e12], None))).filter(|x| x.1.count() > 0).collect();
    } else {
        for (_, m) in &mut list {
            m.map(|p| [p[0], p[1], p[2] - far.0 + 100.0]);
        }
    }
    let Some((lo, hi)) = list.iter().filter_map(|s| s.1.bounds()).reduce(|x, y| ([0, 1, 2].map(|k| x.0[k].min(y.0[k])), [0, 1, 2].map(|k| x.1[k].max(y.1[k])))) else { return vec![] };
    for (_, m) in &mut list {
        m.map(|p| [p[0] - lo[0], p[1], p[2]]);
    }
    let mut out = picture(&list, hi[0] - lo[0], 1e15);
    out.retain(|s| s.kind != "cut");
    out
}

/// The visible edges of solids that were turned to (right, up, away), and what the plane away = 0 cuts.
fn picture(solids: &[(&Elem, Mesh)], len: f64, depth: f64) -> Vec<Shape> {
    // A depth picture hides the edges that lie behind something.
    let (zlo, zhi) = solids.iter().filter_map(|s| s.1.bounds()).fold((f64::MAX, f64::MIN), |r, b| (r.0.min(b.0[1]), r.1.max(b.1[1])));
    if solids.is_empty() || zhi <= zlo {
        return vec![];
    }
    let cell = ((len * (zhi - zlo)) / 600_000.0).sqrt().max(12.0);
    let (nx, ny) = ((len / cell).ceil() as usize + 1, ((zhi - zlo) / cell).ceil() as usize + 1);
    let mut far = vec![f32::MAX; nx * ny];
    for t in solids.iter().filter(|s| s.0.cat != "room").flat_map(|(_, m)| m.tris.iter().filter(|(k, _)| *k != "glass").flat_map(|(_, t)| t)) {
        let g = t.map(|p| [p[0] / cell, (p[1] - zlo) / cell, p[2]]);
        let det = (g[1][0] - g[0][0]) * (g[2][1] - g[0][1]) - (g[2][0] - g[0][0]) * (g[1][1] - g[0][1]);
        if det.abs() < 1e-9 {
            continue;
        }
        let span = |k: usize, max: usize| {
            let (lo, hi) = g.iter().fold((f64::MAX, f64::MIN), |r, p| (r.0.min(p[k]), r.1.max(p[k])));
            (lo.ceil().max(0.0) as usize, hi.floor().min(max as f64 - 1.0))
        };
        let ((x0, x1), (y0, y1)) = (span(0, nx), span(1, ny));
        if x1 < 0.0 || y1 < 0.0 {
            continue;
        }
        for y in y0..=y1 as usize {
            for x in x0..=x1 as usize {
                let (px, py) = (x as f64 - g[0][0], y as f64 - g[0][1]);
                let v = (px * (g[2][1] - g[0][1]) - (g[2][0] - g[0][0]) * py) / det;
                let w = ((g[1][0] - g[0][0]) * py - px * (g[1][1] - g[0][1])) / det;
                if v < -1e-9 || w < -1e-9 || v + w > 1.0 + 1e-9 {
                    continue;
                }
                let z = g[0][2] + v * (g[1][2] - g[0][2]) + w * (g[2][2] - g[0][2]);
                if z >= 0.0 {
                    let c = &mut far[y * nx + x];
                    *c = c.min(z as f32);
                }
            }
        }
    }
    let seen = |p: V3| {
        let (x, y) = ((p[0] / cell).round(), ((p[1] - zlo) / cell).round());
        if x < 0.0 || y < 0.0 || x as usize >= nx || y as usize >= ny {
            return p[0] >= 0.0 && p[0] <= len;
        }
        far[y as usize * nx + x as usize] as f64 >= p[2] - 40.0 - cell
    };
    let mut out = vec![];
    for (e, m) in solids {
        for [p, q] in &m.edges {
            // Keep the part in front of the plane and within the depth.
            let (mut p, mut q) = (*p, *q);
            if p[2] < 0.0 && q[2] < 0.0 || p[2] > depth && q[2] > depth {
                continue;
            }
            let mix = |p: V3, q: V3, k: f64| [0, 1, 2].map(|c| p[c] + (q[c] - p[c]) * k);
            if p[2] < 0.0 {
                p = mix(p, q, -p[2] / (q[2] - p[2]));
            } else if q[2] < 0.0 {
                q = mix(q, p, -q[2] / (p[2] - q[2]));
            }
            let l = p2(p[0], p[1]).dist(p2(q[0], q[1]));
            if l < 2.0 {
                continue;
            }
            let steps = ((l / (cell * 2.0)).ceil() as usize).clamp(1, 400);
            let mut from = None;
            for i in 0..=steps {
                let vis = i < steps && seen(mix(p, q, (i as f64 + 0.5) / steps as f64));
                match (vis, from) {
                    (true, None) => from = Some(i),
                    (false, Some(s)) => {
                        let (r, t) = (mix(p, q, s as f64 / steps as f64), mix(p, q, i as f64 / steps as f64));
                        out.push(shape(e, "see", vec![p2(r[0].clamp(0., len), r[1]), p2(t[0].clamp(0., len), t[1])], false));
                        from = None;
                    }
                    _ => {}
                }
            }
        }
    }
    for (e, m) in solids {
        for (mat, tris) in &m.tris {
            let _ = tris;
            let segs = m.tris[mat].iter().filter_map(|t| cut(t, |p| p[2] - 0.01)).map(|(p, q)| (p2(p[0], p[1]), p2(q[0], q[1]))).collect::<Vec<_>>();
            if segs.is_empty() {
                continue;
            }
            // The outline of the whole solid once, under its first material.
            let all: Vec<_> = m.all().filter_map(|t| cut(t, |p| p[2] - 0.01)).map(|(p, q)| (p2(p[0], p[1]), p2(q[0], q[1]))).collect();
            out.extend(chain(all).into_iter().map(|p| Shape { fill: mat.clone(), ..shape(e, "cut", p, true) }));
            break;
        }
    }
    out
}

/// The sheets, or the views, of the project as a table.
pub fn listed(d: &Doc, sheets: bool) -> crate::schedule::Table {
    let t = |v: &serde_json::Value, k: &str| v[k].as_str().unwrap_or("").to_string();
    let list = || d.views.iter().filter(|v| v["kind"] == "sheet");
    if sheets {
        let mut rows: Vec<Vec<String>> = list().map(|v| { let r = v["revisions"].as_array().and_then(|r| r.last()).map_or(String::new(), |r| format!("{} {}", t(r, "no"), t(r, "date"))); vec![t(v, "number"), t(v, "name"), t(v, "size"), v["places"].as_array().map_or(0, Vec::len).to_string(), r] }).collect();
        rows.sort();
        return crate::schedule::Table { columns: vec!["number", "name", "size", "views", "revision"], rows };
    }
    // Where each view lies: by its id, or for plans and elevations by its key.
    let on = |key: String| list().filter(|s| s["places"].as_array().into_iter().flatten().any(|p| p["key"] == key || p["view"] == key.trim_start_matches("view:"))).map(|s| t(s, "number")).collect::<Vec<_>>().join(", ");
    let mut rows: Vec<Vec<String>> = d.levels.iter().map(|l| vec![l.name.clone(), "plan".into(), on(format!("plan:{}", l.id))]).collect();
    rows.extend(["south", "north", "east", "west"].map(|s| vec![s.into(), "elevation".into(), on(format!("side:{s}"))]));
    rows.extend(d.views.iter().filter(|v| !matches!(v["kind"].as_str(), Some("sheet" | "template") | None)).map(|v| vec![t(v, "name"), t(v, "kind"), on(format!("view:{}", t(v, "id")))]));
    crate::schedule::Table { columns: vec!["name", "kind", "sheet"], rows }
}

/// A façade seen from outside: "south", "north", "east" or "west".
pub fn elevation(d: &Doc, side: &str) -> Vec<Shape> {
    let pts = d.elems.values().filter(|e| !matches!(e.cat.as_str(), "site" | "lot" | "terrain" | "image" | "note")).flat_map(|e| e.path.iter().copied());
    let Some((lo, hi)) = bounds(pts) else { return vec![] };
    let k = 3000.0;
    let (lo, hi) = (lo - p2(k, k), hi + p2(k, k));
    let (a, b, depth) = match side {
        "north" => (hi, p2(lo.x, hi.y), hi.y - lo.y),
        "east" => (p2(hi.x, lo.y), hi, hi.x - lo.x),
        "west" => (p2(lo.x, hi.y), lo, hi.x - lo.x),
        _ => (lo, p2(hi.x, lo.y), hi.y - lo.y),
    };
    section(d, a, b, depth)
}
