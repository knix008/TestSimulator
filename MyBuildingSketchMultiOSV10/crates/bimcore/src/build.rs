//! From elements to solids.
use crate::assets;
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use std::collections::HashMap;

/// The footprint of a wall: [start left, start right, end right, end left], ends mitred.
pub type Foot = [P2; 4];

fn key(level: Id, p: P2) -> (Id, i64, i64) {
    (level, (p.x / 5.0).round() as i64, (p.y / 5.0).round() as i64)
}
const CELL: f64 = 2000.0;
fn cell(level: Id, p: P2) -> (Id, i64, i64) {
    (level, (p.x / CELL).floor() as i64, (p.y / CELL).floor() as i64)
}

/// Knows which walls meet, so that corners are mitred and a wall that ends at another stops at its
/// face; made once for a whole model.
pub struct Joins {
    ends: HashMap<(Id, i64, i64), Vec<(Id, bool)>>,
    near: HashMap<(Id, i64, i64), Vec<Id>>,
    /// Voids: the solid, and what it cuts beside masses and free forms.
    voids: Vec<(Id, Mesh, Vec<Id>)>,
    shafts: Vec<Id>,
    /// Skylights and dormers with the roof they open.
    lights: Vec<(Id, Id)>,
}

impl Joins {
    pub fn new(d: &Doc) -> Joins {
        let mut ends: HashMap<_, Vec<(Id, bool)>> = HashMap::new();
        let mut near: HashMap<_, Vec<Id>> = HashMap::new();
        for e in d.elems.values().filter(|e| e.cat == "wall" && e.path.len() == 2) {
            ends.entry(key(e.level, e.path[0])).or_default().push((e.id, true));
            ends.entry(key(e.level, e.path[1])).or_default().push((e.id, false));
            let t = d.track(e);
            let n = (t.len() / (CELL / 2.0)).ceil().clamp(1.0, 5000.0);
            for i in 0..=n as usize {
                let v = near.entry(cell(e.level, t.at(t.len() * i as f64 / n).0)).or_default();
                if v.last() != Some(&e.id) {
                    v.push(e.id);
                }
            }
        }
        let voids = d.elems.values().filter(|e| is_void(d, e)).map(|e| (e.id, crate::forms::body(d, e), e.p.get("cuts").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default())).collect();
        let shafts = d.elems.values().filter(|e| e.cat == "shaft" && e.path.len() > 2).map(|e| e.id).collect();
        let lights = d.elems.values().filter(|e| matches!(e.cat.as_str(), "skylight" | "dormer")).filter_map(|e| Some((e.host?, e.id))).collect();
        Joins { ends, near, voids, shafts, lights }
    }

    /// The wall into whose side a wall ends, and the direction of that wall there.
    fn into(&self, d: &Doc, w: &Elem, p: P2) -> Option<(P2, P2, f64)> {
        let (l, x, y) = cell(w.level, p);
        let mut ids: Vec<Id> = (-1..=1).flat_map(|i| (-1..=1).map(move |j| (l, x + i, y + j))).filter_map(|c| self.near.get(&c)).flatten().copied().collect();
        ids.sort_unstable();
        ids.dedup();
        ids.into_iter().filter(|i| *i != w.id).filter_map(|i| d.elems.get(&i)).find_map(|o| {
            let t = d.track(o);
            let (q, s) = t.nearest(p);
            let half = d.thickness(o) / 2.0;
            (q.dist(p) < 20.0 && s > half && s < t.len() - half).then(|| (q, t.at(s).1, half))
        })
    }

    pub fn foot(&self, d: &Doc, w: &Elem) -> Foot {
        let h = d.thickness(w) / 2.0;
        self.foot_with(d, w, h, h)
    }

    /// The footprint when the faces lie `hl` and `hr` to the left and right of the line.
    fn foot_with(&self, d: &Doc, w: &Elem, hl: f64, hr: f64) -> Foot {
        let (t, h) = (d.track(w), d.thickness(w));
        let end = |start: bool| -> (P2, P2) {
            let (p, u) = t.at(if start { 0.0 } else { t.len() });
            // Seen from the corner, looking into the wall.
            let (dir, l, r) = if start { (u, hl, hr) } else { (u * -1.0, hr, hl) };
            let side = dir.left();
            let (pl, pr) = (p + side * l, p - side * r);
            let plain = (pl, pr);
            let others: Vec<_> = self.ends.get(&key(w.level, p)).map(|v| v.iter().filter(|(id, s)| !(*id == w.id && *s == start)).collect()).unwrap_or_default();
            if others.is_empty() {
                let Some((q, od, half)) = self.into(d, w, p) else { return plain };
                if dir.cross(od).abs() < 0.17 {
                    return plain;
                }
                let n = if dir.dot(od.left()) > 0.0 { od.left() } else { od.left() * -1.0 };
                let meet = |a: P2| line_hit(a, dir, q + n * half, od).map_or(a, |(k, _)| a + dir * k);
                let (a, b) = (meet(pl), meet(pr));
                return if a.dist(p) < half * 6.0 + hl + hr && b.dist(p) < half * 6.0 + hl + hr { (a, b) } else { plain };
            }
            let [(id, at_start)] = others[..] else { return plain };
            let Some(o) = d.elems.get(id) else { return plain };
            let ot = d.track(o);
            let od = if *at_start { ot.at(0.0).1 } else { ot.at(ot.len()).1 * -1.0 };
            if dir.cross(od).abs() < 0.17 {
                return plain;
            }
            // A wall of the same make has the same steps in its faces.
            let (ol, or) = if o.ty == w.ty && d.flag(o, "flip") == d.flag(w, "flip") { if *at_start { (hl, hr) } else { (hr, hl) } } else { (d.thickness(o) / 2.0, d.thickness(o) / 2.0) };
            // Both directions leave the corner: our left face meets the other's right face.
            let meet = |q: P2, r: P2| line_hit(q, dir, r, od).map(|(t, _)| q + dir * t);
            // A single layer reaches as far round the corner as its whole wall.
            let far = (hl + hr).max(h) * 4.0;
            match (meet(pl, p - od.left() * or), meet(pr, p + od.left() * ol)) {
                (Some(l), Some(r)) if l.dist(p) < far && r.dist(p) < far => (l, r),
                _ => plain,
            }
        };
        let (sl, sr) = end(true);
        let (er, el) = end(false);
        [sl, sr, er, el]
    }

    /// How a leaning wall moves the points of a solid that stands in it: sideways by their height, at
    /// a corner along both walls. Nothing for an upright one.
    pub fn lean(&self, d: &Doc, w: &Elem) -> Option<impl Fn(V3) -> V3> {
        let out = |w: &Elem| d.num(w, "lean").clamp(-60.0, 60.0).to_radians().tan() * if d.flag(w, "flip") { -1.0 } else { 1.0 };
        let k = out(w);
        let t = d.track(w);
        let corner = |start: bool| -> P2 {
            let (p, u) = t.at(if start { 0.0 } else { t.len() });
            let n = u.left();
            let others: Vec<_> = self.ends.get(&key(w.level, p)).map(|v| v.iter().filter(|(id, _)| *id != w.id).collect()).unwrap_or_default();
            let [(id, at_start)] = others[..] else { return n * k };
            let Some(o) = d.elems.get(id) else { return n * k };
            let ot = d.track(o);
            let (m, j) = (ot.at(if *at_start { 0.0 } else { ot.len() }).1.left(), out(o));
            // Moves by k across this wall and by j across the other.
            let c = n.cross(m);
            if c.abs() < 0.17 { n * k } else { p2(k * m.y - j * n.y, j * n.x - k * m.x) * (1.0 / c) }
        };
        let (a, b) = (corner(true), corner(false));
        if k == 0.0 && a.len() + b.len() < 1e-9 {
            return None;
        }
        let (foot, base) = (self.foot(d, w), d.base(w));
        Some(move |v: V3| {
            let q = p2(v[0], v[1]);
            let by = if q.dist(foot[0]) < 1.0 || q.dist(foot[1]) < 1.0 { a } else if q.dist(foot[2]) < 1.0 || q.dist(foot[3]) < 1.0 { b } else { t.at(t.nearest(q).1).1.left() * k };
            at(q + by * (v[2] - base), v[2])
        })
    }

    /// The outline in plan between two distances along the wall, following an arc.
    pub fn strip(&self, d: &Doc, w: &Elem, from: f64, to: f64) -> Vec<P2> {
        let (t, h, f) = (d.track(w), d.thickness(w) / 2.0, self.foot(d, w));
        let len = t.len();
        let mut s: Vec<f64> = t.stations().into_iter().filter(|s| *s > from + 1.0 && *s < to - 1.0).collect();
        s.insert(0, from);
        s.push(to);
        let side = |s: f64, k: f64| {
            let (p, u) = t.at(s);
            p + u.left() * (h * k)
        };
        let left = |s: f64| if s < 0.5 { f[0] } else if s > len - 0.5 { f[3] } else { side(s, 1.0) };
        let right = |s: f64| if s < 0.5 { f[1] } else if s > len - 0.5 { f[2] } else { side(s, -1.0) };
        s.iter().map(|s| right(*s)).chain(s.iter().rev().map(|s| left(*s))).collect()
    }
}

pub fn is_void(d: &Doc, e: &Elem) -> bool {
    matches!(e.cat.as_str(), "mass" | "form") && d.flag(e, "void")
}

/// Does a shaft run through a floor, ceiling or roof at its height?
fn pierces(d: &Doc, s: &Elem, e: &Elem) -> bool {
    let (z, z0) = (d.base(e), d.base(s));
    matches!(e.cat.as_str(), "floor" | "ceiling" | "roof") && z > z0 - 1.0 && z < z0 + d.num(s, "height") + 1.0
}
fn crosses(a: &[P2], b: &[P2]) -> bool {
    let edges = |p: &[P2]| (0..p.len()).map(|i| (p[i], p[(i + 1) % p.len()])).collect::<Vec<_>>();
    let b = edges(b);
    edges(a).iter().any(|(p, q)| b.iter().any(|(r, s)| line_hit(*p, *q - *p, *r, *s - *r).is_some_and(|(t, u)| (0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&u))))
}
/// A shaft that lies wholly inside an outline and touches no other hole is simply one more hole.
fn clean_hole(e: &Elem, s: &Elem) -> bool {
    s.path.iter().all(|p| contains(&e.path, *p)) && !crosses(&s.path, &e.path) && !e.holes.iter().any(|h| crosses(h, &s.path) || contains(h, s.path[0]) || contains(&s.path, h[0]))
}

/// The holes of a floor, ceiling or roof, with the shafts that run through it.
pub fn holes(d: &Doc, e: &Elem) -> Vec<Vec<P2>> {
    let mut out = e.holes.clone();
    if matches!(e.cat.as_str(), "floor" | "ceiling" | "roof") && e.path.len() > 2 {
        for s in d.elems.values().filter(|s| s.cat == "shaft" && s.path.len() > 2 && pierces(d, s, e) && clean_hole(e, s)) {
            if !out.iter().skip(e.holes.len()).any(|h| crosses(h, &s.path) || contains(h, s.path[0])) {
                out.push(s.path.clone());
            }
        }
    }
    out
}

/// Cuts shafts that no hole could stand for, and voids, out of a solid.
fn carve(d: &Doc, e: &Elem, joins: &Joins, mut m: Mesh) -> Mesh {
    if joins.shafts.is_empty() && joins.voids.is_empty() && joins.lights.is_empty() || m.count() == 0 {
        return m;
    }
    if e.cat == "roof" {
        let (lo, hi) = m.bounds().unwrap_or_default();
        for (_, id) in joins.lights.iter().filter(|l| l.0 == e.id) {
            if let Some(hole) = d.elems.get(id).and_then(|s| crate::roofs::cut(d, s)) {
                let mut k = Mesh::default();
                k.prism("x", &hole, lo[2] - 500.0, hi[2] + 500.0);
                m = crate::csg::subtract(&m, &k, None);
            }
        }
    }
    if matches!(e.cat.as_str(), "floor" | "ceiling" | "roof") && e.path.len() > 2 {
        let done = holes(d, e);
        let sloped = e.cat == "roof" && roof_planes(d, e).len() > 1;
        for s in joins.shafts.iter().filter_map(|i| d.elems.get(i)).filter(|s| pierces(d, s, e)) {
            if sloped || !done.contains(&s.path) {
                let mut k = Mesh::default();
                k.prism("x", &s.path, d.base(s) - 5000.0, d.base(s) + d.num(s, "height") + 9000.0);
                m = crate::csg::subtract(&m, &k, None);
            }
        }
    }
    let plain = matches!(e.cat.as_str(), "mass" | "form") && !is_void(d, e);
    for (_, v, also) in joins.voids.iter().filter(|v| v.0 != e.id && (plain || v.2.contains(&e.id))) {
        m = crate::csg::subtract(&m, v, None);
        let _ = also;
    }
    m
}

/// The hole a door, window or opening makes: from, to along the wall, bottom, top above the wall's base.
pub fn hole(d: &Doc, e: &Elem) -> [f64; 4] {
    let (w, at) = (d.num(e, "width"), d.num(e, "at"));
    let sill = d.num(e, "sill");
    [at - w / 2.0, at + w / 2.0, sill, sill + d.num(e, "height")]
}

/// A height range of a wall with its own faces: stacked walls and grooves have several.
struct Band {
    z0: f64,
    z1: f64,
    lm: String,
    rm: String,
    core: String,
    hl: f64,
    hr: f64,
}

fn bands(d: &Doc, w: &Elem, height: f64) -> Vec<Band> {
    let make = |ty: &str, z0: f64, z1: f64| {
        let t = d.ty(ty);
        let mat = |last: bool| t.and_then(|t| if last { t.layers.last() } else { t.layers.first() }).map_or("plaster", |l| l.material.as_str()).to_string();
        // `flip` turns the outside to the right of the line.
        let (lm, rm) = if d.flag(w, "flip") { (mat(true), mat(false)) } else { (mat(false), mat(true)) };
        let h = t.map_or(0.0, |t| t.thickness());
        let h = if h > 0.0 { h } else { d.thickness(w) } / 2.0;
        Band { z0, z1, lm, rm, core: t.and_then(|t| t.layers.iter().find(|l| l.role == "structure")).map_or("concrete", |l| l.material.as_str()).into(), hl: h, hr: h }
    };
    let mut out = vec![];
    if let Some(stack) = d.val(w, "stack").and_then(|v| v.as_array()).filter(|s| !s.is_empty()) {
        // From the bottom up; the last one takes what is left.
        let mut z = 0.0;
        for (i, s) in stack.iter().enumerate() {
            let h = s["h"].as_f64().unwrap_or(1000.0).max(10.0);
            let to = if i + 1 == stack.len() { height } else { (z + h).min(height) };
            if to > z + 0.5 {
                out.push(make(s["ty"].as_str().unwrap_or(""), z, to));
            }
            z = to;
        }
    } else {
        out.push(make(&w.ty, 0.0, height));
    }
    // A groove (a sweep with a negative depth) thins the wall between two heights.
    for s in d.val(w, "sweeps").and_then(|v| v.as_array()).into_iter().flatten() {
        let (z, h, by) = (s["z"].as_f64().unwrap_or(0.0), s["h"].as_f64().unwrap_or(50.0).max(1.0), -s["depth"].as_f64().unwrap_or(0.0));
        if by <= 0.0 {
            continue;
        }
        let left = (s["side"].as_str() != Some("in")) != d.flag(w, "flip");
        out = out
            .into_iter()
            .flat_map(|b| {
                let (lo, hi) = (z.max(b.z0), (z + h).min(b.z1));
                if hi - lo < 0.5 {
                    return vec![b];
                }
                let piece = |z0: f64, z1: f64, cut: f64| {
                    let cut = cut.min(b.hl + b.hr - 10.0).max(0.0);
                    Band { z0, z1, lm: b.lm.clone(), rm: b.rm.clone(), core: b.core.clone(), hl: b.hl - if left { cut } else { 0.0 }, hr: b.hr - if left { 0.0 } else { cut } }
                };
                [(b.z0, lo, 0.0), (lo, hi, by), (hi, b.z1, 0.0)].into_iter().filter(|p| p.1 - p.0 > 0.5).map(|p| piece(p.0, p.1, p.2)).collect()
            })
            .collect();
    }
    out
}

fn wall(d: &Doc, w: &Elem, joins: &Joins) -> Mesh {
    let mut m = Mesh::default();
    let track = d.track(w);
    let len = track.len();
    if w.path.len() < 2 || len < 1.0 {
        return m;
    }
    let base = d.base(w);
    let height = d.num(w, "height").max(1.0);
    let holes = wall_holes(d, w, &track, base);
    let list = bands(d, w, height);
    let n = list.len();
    for (i, b) in list.iter().enumerate() {
        band(d, w, joins, &track, b, (i == 0, i + 1 == n), base, height, &holes, &mut m);
    }
    // Mouldings run along a face and stop at the openings.
    for s in d.val(w, "sweeps").and_then(|v| v.as_array()).into_iter().flatten() {
        let (z, h, dp) = (s["z"].as_f64().unwrap_or(0.0), s["h"].as_f64().unwrap_or(50.0).clamp(1.0, 5000.0), s["depth"].as_f64().unwrap_or(0.0));
        if dp <= 0.0 {
            continue;
        }
        let left = (s["side"].as_str() != Some("in")) != d.flag(w, "flip");
        let half = list.iter().find(|b| b.z0 <= z + h / 2.0 && b.z1 >= z + h / 2.0).map_or(d.thickness(w) / 2.0, |b| if left { b.hl } else { b.hr });
        let mut cuts = track.stations();
        cuts.extend(holes.iter().flat_map(|h| [h[0], h[1]]));
        cuts.sort_by(f64::total_cmp);
        cuts.dedup_by(|x, y| (*x - *y).abs() < 0.5);
        for c in cuts.windows(2) {
            let mid = (c[0] + c[1]) / 2.0;
            if holes.iter().any(|o| o[0] < mid && o[1] > mid && o[2] < base + z + h && o[3] > base + z) {
                continue;
            }
            let at_face = |s: f64, out: f64| {
                let (p, u) = track.at(s);
                p + u.left() * (if left { half + out } else { -half - out })
            };
            let poly = [at_face(c[0], 0.0), at_face(c[1], 0.0), at_face(c[1], dp), at_face(c[0], dp)];
            m.prism(s["material"].as_str().unwrap_or("white"), &poly, base + z, base + z + h);
        }
    }
    if let Some(f) = joins.lean(d, w) {
        m.map(f);
    }
    m
}

#[allow(clippy::too_many_arguments)]
fn band(d: &Doc, w: &Elem, joins: &Joins, track: &Track, b: &Band, (lowest, highest): (bool, bool), floor: f64, height: f64, holes: &[[f64; 4]], m: &mut Mesh) {
    let len = track.len();
    let foot = joins.foot_with(d, w, b.hl, b.hr);
    let base = floor + b.z0;
    // `peak`: a gable, higher in the middle by so much. `height2`: another height at the end.
    let (peak, end) = (d.num(w, "peak").max(0.0), d.val(w, "height2").and_then(|v| v.as_f64()).unwrap_or(height));
    // `tops`: what a wall that follows a roof reaches along its length, [[distance, height], …].
    let tops: Vec<[f64; 2]> = if highest && w.p.contains_key("attach") { d.val(w, "tops").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default() } else { vec![] };
    // `way`: seen from the piece before (-1) or after (1) where the height jumps.
    let top_from = |s: f64, way: f64| {
        if !highest {
            return floor + b.z1;
        }
        if tops.len() > 1 {
            let q = (s + way * 0.6).clamp(0.0, len);
            let k = tops.windows(2).filter(|k| k[1][0] - k[0][0] > 0.5).min_by(|x, y| (q - q.clamp(x[0][0], x[1][0])).abs().total_cmp(&(q - q.clamp(y[0][0], y[1][0])).abs()));
            if let Some(k) = k {
                return (floor + k[0][1] + (k[1][1] - k[0][1]) * (s - k[0][0]) / (k[1][0] - k[0][0])).max(base + 1.0);
            }
        }
        let t = (s / len).clamp(0.0, 1.0);
        floor + height + (end - height) * t + peak * (1.0 - (2.0 * t - 1.0).abs())
    };
    let top = |s: f64| top_from(s, if s > len / 2.0 { -1.0 } else { 1.0 });
    let highest_at = tops.iter().map(|t| floor + t[1]).fold(f64::MIN, f64::max);
    let mut cuts = track.stations();
    if peak > 0.0 {
        cuts.push(len / 2.0);
    }
    cuts.extend(tops.iter().map(|t| t[0].clamp(0.0, len)));
    cuts.extend(holes.iter().flat_map(|h| [h[0], h[1]]));
    cuts.sort_by(f64::total_cmp);
    cuts.dedup_by(|x, y| (*x - *y).abs() < 0.5);
    // Where the height jumps, the higher piece shows its side.
    let jumps: Vec<(f64, f64, f64)> = if tops.is_empty() { vec![] } else { cuts[1..cuts.len() - 1].iter().map(|s| (*s, top_from(*s, -1.0), top_from(*s, 1.0))).filter(|j| (j.1 - j.2).abs() > 0.5).collect() };
    let (lm, rm, core) = (b.lm.as_str(), b.rm.as_str(), b.core.as_str());
    let n_cuts = cuts.len();
    let face = |s: f64, off: f64| {
        let (p, u) = track.at(s);
        p + u.left() * off
    };
    // The ends of the faces follow the mitre; everything between is square.
    let left = |i: usize| if i == 0 { foot[0] } else if i == n_cuts - 1 { foot[3] } else { face(cuts[i], b.hl) };
    let right = |i: usize| if i == 0 { foot[1] } else if i == n_cuts - 1 { foot[2] } else { face(cuts[i], -b.hr) };
    for i in 0..n_cuts - 1 {
        let (s0, s1) = (cuts[i], cuts[i + 1]);
        let mid = (s0 + s1) / 2.0;
        let (l0, l1, r0, r1) = (left(i), left(i + 1), right(i), right(i + 1));
        // The solid parts of this strip, from the bottom up: (z at s0, z at s1) pairs.
        let (t0, t1) = (top_from(s0, 1.0), top_from(s1, -1.0));
        let mut open: Vec<(f64, f64)> = holes.iter().filter(|h| h[0] < mid && h[1] > mid).map(|h| (h[2].max(base), h[3].min(t0).min(t1))).filter(|h| h.1 > h.0).collect();
        open.sort_by(|x, y| x.0.total_cmp(&y.0));
        let mut z = base;
        let mut parts = vec![];
        for (o0, o1) in open {
            if o0 > z + 0.5 {
                parts.push(([z, z], [o0, o0]));
            }
            z = z.max(o1);
        }
        if t0.max(t1) > z + 0.5 {
            parts.push(([z, z], [t0, t1]));
        }
        for (lo, hi) in parts {
            m.quad(lm, at(l1, lo[1]), at(l0, lo[0]), at(l0, hi[0]), at(l1, hi[1]));
            m.quad(rm, at(r0, lo[0]), at(r1, lo[1]), at(r1, hi[1]), at(r0, hi[0]));
            m.quad(core, at(l0, hi[0]), at(r0, hi[0]), at(r1, hi[1]), at(l1, hi[1]));
            m.quad(core, at(r0, lo[0]), at(l0, lo[0]), at(l1, lo[1]), at(r1, lo[1]));
            for (p, q) in [(l0, l1), (r0, r1)] {
                if (hi[0] - t0).abs() < 0.5 {
                    m.edge(at(p, hi[0]), at(q, hi[1]));
                }
                if lowest && (lo[0] - base).abs() < 0.5 {
                    m.edge(at(p, base), at(q, base));
                }
            }
        }
    }
    // The ends, and the sides of the holes.
    m.quad(core, at(foot[0], base), at(foot[1], base), at(foot[1], top(0.0)), at(foot[0], top(0.0)));
    m.quad(core, at(foot[2], base), at(foot[3], base), at(foot[3], top(len)), at(foot[2], top(len)));
    for (p, t) in [(foot[0], 0.0), (foot[1], 0.0), (foot[2], len), (foot[3], len)] {
        m.edge(at(p, base), at(p, top(t)));
    }
    for (s, before, after) in jumps {
        let (l, r, lo, hi) = (face(s, b.hl), face(s, -b.hr), before.min(after), before.max(after));
        if after > before {
            m.quad(core, at(l, lo), at(r, lo), at(r, hi), at(l, hi));
        } else {
            m.quad(core, at(r, lo), at(l, lo), at(l, hi), at(r, hi));
        }
        m.edge(at(l, lo), at(l, hi));
        m.edge(at(r, lo), at(r, hi));
    }
    for (k, h) in holes.iter().enumerate() {
        let covered = |s: f64| holes.iter().enumerate().any(|(j, o)| j != k && o[0] < s && o[1] > s && o[2] < h[3] && o[3] > h[2]);
        let z0 = h[2].max(base);
        for (s, out) in [(h[0], true), (h[1], false)] {
            let z1 = h[3].min(top_from(s, if out { -1.0 } else { 1.0 }));
            if z1 < z0 + 0.5 {
                continue;
            }
            let (l, r) = (face(s, b.hl), face(s, -b.hr));
            m.edge(at(l, z0), at(l, z1));
            m.edge(at(r, z0), at(r, z1));
            if s <= 0.5 || s >= len - 0.5 || covered(s) {
                continue;
            }
            if out {
                m.quad(core, at(r, z0), at(l, z0), at(l, z1), at(r, z1));
            } else {
                m.quad(core, at(l, z0), at(r, z0), at(r, z1), at(l, z1));
            }
        }
        let along: Vec<f64> = cuts.iter().copied().filter(|s| *s >= h[0] - 0.5 && *s <= h[1] + 0.5).collect();
        for (off, z) in [b.hl, -b.hr].into_iter().flat_map(|o| [(o, h[2]), (o, h[3])]) {
            if z >= base && z <= (floor + b.z1).max(highest_at) {
                for c in along.windows(2) {
                    m.edge(at(face(c[0], off), z), at(face(c[1], off), z));
                }
            }
        }
    }
}

/// Doors and windows are made along x and then put into their wall.
fn in_wall(d: &Doc, e: &Elem, joins: &Joins) -> Option<Mesh> {
    let w = d.elems.get(&e.host?)?;
    if w.path.len() < 2 {
        return None;
    }
    let (o, u) = d.track(w).at(d.num(e, "at"));
    let base = d.base(w) + d.num(e, "sill");
    let (wd, ht, t) = (d.num(e, "width"), d.num(e, "height"), d.thickness(w));
    let mut m = Mesh::default();
    let ang = u.y.atan2(u.x);
    let put = |mut m: Mesh| {
        m.map(|p| at(o + p2(p[0], p[1]).rotated(ang), base + p[2]));
        if let Some(f) = joins.lean(d, w) {
            m.map(f);
        }
        Some(m)
    };
    if e.cat == "decal" {
        // A thin board on one face; the page puts the picture on it.
        let y = (t / 2.0 + 3.0) * if d.flag(e, "flip") != d.flag(w, "flip") { -1.0 } else { 1.0 };
        m.prism("white", &rect(p2(0.0, y), wd, 6.0, 0.0), 0.0, ht);
        return put(m);
    }
    let (f, fd) = (50.0_f64.min(wd / 6.0), (t * 0.6).clamp(60.0, 160.0));
    let frame = if d.text(e, "frame").is_empty() { "white" } else { d.text(e, "frame") };
    let mut bar = |mat: &str, x: f64, z: f64, w: f64, h: f64, dy: f64, depth: f64| m.prism(mat, &rect(p2(x, dy), w, depth, 0.0), z, z + h);
    bar(frame, -(wd - f) / 2.0, 0.0, f, ht, 0.0, fd);
    bar(frame, (wd - f) / 2.0, 0.0, f, ht, 0.0, fd);
    bar(frame, 0.0, ht - f, wd - 2.0 * f, f, 0.0, fd);
    if e.cat == "window" {
        bar(frame, 0.0, 0.0, wd - 2.0 * f, f, 0.0, fd);
        // `cols` and `rows`: a grid of fixed panes, as in a shop front; otherwise sashes side by side.
        let (cols, rows) = (d.num(e, "cols").clamp(0.0, 40.0) as usize, d.num(e, "rows").clamp(1.0, 20.0) as usize);
        let n = if cols > 0 { cols } else { d.num(e, "sashes").max(1.0).min(12.0) as usize };
        for k in 1..rows {
            bar(frame, 0.0, f + (ht - 2.0 * f) * k as f64 / rows as f64 - 20.0, wd - 2.0 * f, 40.0, 0.0, fd * 0.7);
        }
        let sw = (wd - 2.0 * f) / n as f64;
        for i in 0..n {
            let x = -wd / 2.0 + f + sw * (i as f64 + 0.5);
            bar("glass", x, f, sw, ht - 2.0 * f, 0.0, 24.0);
            if i > 0 {
                bar(frame, x - sw / 2.0, f, 40.0, ht - 2.0 * f, 0.0, 60.0);
            }
        }
        bar("stone", 0.0, -30.0, wd, 30.0, if d.flag(e, "flip") { -t / 2.0 } else { t / 2.0 }, 120.0);
    } else {
        let leaf = if d.text(e, "material").is_empty() { "wood" } else { d.text(e, "material") };
        let n = d.num(e, "leaves").max(1.0).min(6.0) as usize;
        let lw = (wd - 2.0 * f) / n as f64;
        let op = operation(d, e);
        for i in 0..if matches!(op, "swing" | "pocket") { n } else { 0 } {
            let x = -wd / 2.0 + f + lw * (i as f64 + 0.5);
            bar(leaf, x, 5.0, lw - 6.0, ht - f - 8.0, 0.0, 45.0);
            let hx = if (i % 2 == 0) != d.flag(e, "mirror") { x + lw / 2.0 - 90.0 } else { x - lw / 2.0 + 90.0 };
            bar("steel", hx, 980.0_f64.min(ht / 2.0), 24.0, 180.0, 0.0, 130.0);
        }
        let clear = wd - 2.0 * f;
        match op {
            // Leaves that pass each other.
            "slide" => {
                let n = n.max(2);
                let lw = clear / n as f64;
                for i in 0..n {
                    let y = if i % 2 == 0 { 26.0 } else { -26.0 };
                    bar(leaf, -clear / 2.0 + lw * (i as f64 + 0.5), 5.0, lw + 40.0_f64.min(lw / 4.0), ht - f - 8.0, y, 40.0);
                    bar("steel", -clear / 2.0 + lw * (i as f64 + if i % 2 == 0 { 0.15 } else { 0.85 }), 950.0_f64.min(ht / 2.0), 20.0, 260.0, y, 60.0);
                }
            }
            // Leaves in pairs, drawn a little folded.
            "fold" => {
                let n = n.max(2);
                let lw = clear / n as f64;
                for i in 0..n {
                    let a: f64 = if i % 2 == 0 { 0.22 } else { -0.22 };
                    m.prism(leaf, &rect(p2(-clear / 2.0 + lw * (i as f64 + 0.5), lw / 2.0 * a.abs().tan()), lw / a.cos() - 4.0, 36.0, a), 5.0, ht - f - 3.0);
                }
            }
            // A drum with four wings.
            "revolve" => {
                let r = clear / 2.0;
                for side in [0.0, std::f64::consts::PI] {
                    for i in 0..8 {
                        let a = side + 0.79 + 1.5708 * (i as f64 + 0.5) / 8.0;
                        m.prism("glass", &rect(p2(r, 0.0).rotated(a), 20.0, r * 0.2, a), 0.0, ht - 150.0);
                    }
                }
                m.prism("steel", &circle(p2(0., 0.), r, 32), ht - 150.0, ht - f);
                m.prism("steel", &circle(p2(0., 0.), 40.0, 12), 0.0, ht - 150.0);
                for i in 0..4 {
                    let a = 0.4 + std::f64::consts::FRAC_PI_2 * i as f64;
                    m.prism(leaf, &rect(p2(r / 2.0, 0.0).rotated(a), r - 60.0, 40.0, a), 10.0, ht - 160.0);
                }
            }
            // Sections that rise under the ceiling, with their rails.
            "overhead" => {
                let k = ((ht - f) / 500.0).round().max(1.0);
                let h = (ht - f) / k;
                for i in 0..k as usize {
                    m.prism(leaf, &rect(p2(0.0, 0.0), clear, 45.0, 0.0), h * i as f64 + 3.0, h * (i + 1) as f64 - 5.0);
                }
                let y = if d.flag(e, "flip") { 1.0 } else { -1.0 };
                for x in [-clear / 2.0 - 30.0, clear / 2.0 + 30.0] {
                    m.prism("steel", &rect(p2(x, y * (t / 2.0 + 30.0)), 50.0, 50.0, 0.0), 0.0, ht);
                    m.prism("steel", &rect(p2(x, y * (t / 2.0 + ht / 2.0)), 50.0, ht, 0.0), ht, ht + 50.0);
                }
            }
            _ => {}
        }
    }
    put(m)
}

/// How a door opens: swing, slide, pocket, fold, revolve or overhead.
pub fn operation<'a>(d: &'a Doc, e: &'a Elem) -> &'a str {
    match d.text(e, "op") {
        "" if d.flag(e, "slide") => "slide",
        "" => "swing",
        o => o,
    }
}

/// How many panels a curtain wall has along its length and height.
pub fn panels(d: &Doc, e: &Elem) -> (usize, usize) {
    let part = |total: f64, want: f64| (total / want.max(200.0)).round().clamp(1.0, 400.0) as usize;
    (part(d.track(e).len(), d.num(e, "panel")), part(d.num(e, "height"), d.num(e, "row")))
}

/// `panels`: {"column,row": glass, empty, door, louver or a material} for single panels.
fn curtain(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    if e.path.len() < 2 {
        return m;
    }
    let t = d.track(e);
    let (len, base, h) = (t.len(), d.base(e), d.num(e, "height"));
    if len < 1.0 || h < 1.0 {
        return m;
    }
    let (mu, fin) = (d.num(e, "mullion").max(20.0), d.num(e, "fin").max(0.0));
    let (nx, nz) = panels(d, e);
    let own = d.val(e, "panels").and_then(|v| v.as_object()).filter(|p| !p.is_empty());
    let turn = |u: P2| u.y.atan2(u.x);
    // One straight piece between two distances: middle, length, angle.
    let piece = |s0: f64, s1: f64| {
        let (p, q) = (t.at(s0).0, t.at(s1).0);
        (p.lerp(q, 0.5), p.dist(q), turn(q - p))
    };
    let whole: Vec<(P2, f64, f64)> = if t.bulge.abs() < 1.0 { vec![piece(0.0, len)] } else { (0..nx).map(|i| piece(len * i as f64 / nx as f64, len * (i + 1) as f64 / nx as f64)).collect() };
    match own {
        None => whole.iter().for_each(|(c, l, a)| m.block("glass", *c, [*l, 30.0, h], base, *a)),
        Some(own) => {
            let (pw, ph) = (len / nx as f64, h / nz as f64);
            for i in 0..nx {
                let (c, l, a) = piece(pw * i as f64, pw * (i + 1) as f64);
                for k in 0..nz {
                    let z = base + ph * k as f64;
                    match own.get(&format!("{i},{k}")).and_then(|v| v.as_str()).unwrap_or("glass") {
                        "empty" => {}
                        "glass" => m.block("glass", c, [l, 30.0, ph], z, a),
                        "louver" => (0..(ph / 120.0) as usize).for_each(|j| m.block("aluminium", c, [l, 90.0, 20.0], z + 60.0 + 120.0 * j as f64, a)),
                        "door" => {
                            m.block("glass", c, [l - 160.0, 24.0, ph - 200.0], z + 100.0, a);
                            for (x, zz, w2, hh) in [(-l / 2.0 + 80.0, 0.0, 60.0, ph), (l / 2.0 - 80.0, 0.0, 60.0, ph), (0.0, 0.0, l - 100.0, 100.0), (0.0, ph - 100.0, l - 100.0, 100.0)] {
                                m.block("steel", c + p2(x, 0.0).rotated(a), [w2, 60.0, hh], z + zz, a);
                            }
                            m.block("steel", c + p2(l / 2.0 - 160.0, 0.0).rotated(a), [30.0, 160.0, (ph * 0.3).min(900.0)], z + (ph * 0.3).min(800.0), a);
                        }
                        mat => m.block(mat, c, [l, 80.0, ph], z, a),
                    }
                }
            }
        }
    }
    for i in 0..=nx {
        let (p, u) = t.at((len - mu) * i as f64 / nx as f64 + mu / 2.0);
        m.block("aluminium", p + u.left() * (fin / 2.0), [mu, mu * 2.0 + fin, h], base, turn(u));
    }
    for k in 0..=nz {
        for (c, l, a) in &whole {
            m.block("aluminium", *c, [*l, mu * 1.8, mu], base + (h - mu) * k as f64 / nz as f64, *a);
        }
    }
    m
}

/// The planes of a roof: an outline, the slope as a vector (mm per mm) and the height at the origin.
pub type Plane = (Vec<P2>, P2, f64);

pub fn roof_planes(d: &Doc, e: &Elem) -> Vec<Plane> {
    let base = d.base(e);
    let out = offset(&e.path, d.num(e, "overhang"));
    let shape = d.text(e, "shape");
    let slope = d.num(e, "slope").clamp(0.0, 75.0).to_radians().tan();
    if e.path.len() > 2 && d.val(e, "eaves").is_some_and(|v| v.is_array()) {
        return crate::roofs::footprint(d, e);
    }
    if e.path.len() < 3 || shape.is_empty() || shape == "flat" || (slope < 1e-3 && shape != "profile") {
        return vec![(out, p2(0., 0.), base)];
    }
    if shape != "profile" && shape != "shed" && (d.val(e, "eaves").is_some_and(|v| v.is_array()) || d.num(e, "cut") > 1.0 || crate::roofs::concave(&e.path)) {
        return crate::roofs::footprint(d, e);
    }
    // Axes along the first edge of the outline, or turned a quarter with `turn`.
    let mut ax = (e.path[1] - e.path[0]).unit();
    if d.flag(e, "turn") {
        ax = ax.left();
    }
    let ang = ax.y.atan2(ax.x);
    let local: Vec<P2> = out.iter().map(|p| p.rotated(-ang)).collect();
    let (lo, hi) = bounds(local.iter().copied()).unwrap_or_default();
    if shape == "profile" {
        // `profile`: [[place across 0…1, height 0…1], …], `peak` high, drawn along the first edge.
        let mut prof: Vec<P2> = d.val(e, "profile").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
        prof.retain(|p| p.x.is_finite() && p.y.is_finite());
        prof.sort_by(|a, b| a.x.total_cmp(&b.x));
        if prof.len() < 2 {
            prof = (0..=16).map(|i| i as f64 / 16.0).map(|t| p2(t, (4.0 * t * (1.0 - t)).sqrt())).collect();
        }
        prof[0].x = 0.0;
        prof.last_mut().unwrap().x = 1.0;
        let rise = d.val(e, "peak").and_then(|v| v.as_f64()).unwrap_or((hi.y - lo.y) * 0.25);
        let w = hi.y - lo.y;
        return prof
            .windows(2)
            .filter(|s| s[1].x - s[0].x > 1e-4)
            .filter_map(|s| {
                let (y0, y1) = (lo.y + s[0].x * w, lo.y + s[1].x * w);
                let part = clip_left(&clip_left(&ccw(&out), p2(0., y0).rotated(ang), p2(1., y0).rotated(ang)), p2(1., y1).rotated(ang), p2(0., y1).rotated(ang));
                let k = (s[1].y - s[0].y) * rise / (y1 - y0);
                (part.len() > 2 && area(&part) > 1.0).then(|| (part, p2(0., k).rotated(ang), base + s[0].y * rise - k * y0))
            })
            .collect();
    }
    // Planes: height = (distance from the eaves line) × slope.
    let (south, north, west, east) = ((lo, p2(0., 1.)), (hi, p2(0., -1.)), (lo, p2(1., 0.)), (hi, p2(-1., 0.)));
    let planes = match shape {
        "shed" => vec![south],
        "gable" => vec![south, north],
        _ => vec![south, north, west, east],
    };
    let mut parts = vec![];
    for (i, pl) in planes.iter().enumerate() {
        // Keep what is nearer to this eaves line than to any other.
        let mut part = ccw(&out);
        for (j, other) in planes.iter().enumerate() {
            if i == j || part.len() < 3 {
                continue;
            }
            // (p-o1)·n1 <= (p-o2)·n2  ⇔  p·(n1-n2) <= o1·n1 - o2·n2
            let g = pl.1 - other.1;
            let c = pl.0.dot(pl.1) - other.0.dot(other.1);
            let q = g * (c / g.dot(g));
            // Left of a→b is where p·g < c: the direction is g turned to the left.
            part = clip_left(&part, q.rotated(ang), (q + g.left()).rotated(ang));
        }
        if part.len() >= 3 && area(&part) > 1.0 {
            parts.push((part, pl.1.rotated(ang) * slope, base - pl.0.dot(pl.1) * slope));
        }
    }
    parts
}

fn roof(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    if e.path.len() < 3 {
        return m;
    }
    let t = d.thickness(e);
    let mat = d.ty(&e.ty).and_then(|t| t.layers.first()).map_or("rooftile", |l| l.material.as_str());
    let planes = roof_planes(d, e);
    let one = planes.len() == 1;
    let open = holes(d, e);
    for (part, g, c) in &planes {
        m.slab(mat, part, if one { &open } else { &[] }, |p| p.dot(*g) + c, |p| p.dot(*g) + c + t);
    }
    // `fascia`: a board of this height along every edge. `gutter`: a channel this wide at the eaves.
    let (fascia, gutter) = (d.num(e, "fascia"), d.num(e, "gutter"));
    if fascia < 1.0 && gutter < 1.0 {
        return m;
    }
    let out = ccw(&offset(&e.path, d.num(e, "overhang")));
    for (part, g, c) in &planes {
        let part = ccw(part);
        for i in 0..part.len() {
            let (p, q) = (part[i], part[(i + 1) % part.len()]);
            let on = |p: P2| (0..out.len()).any(|k| project(out[k], out[(k + 1) % out.len()], p).0.dist(p) < 1.0);
            if p.dist(q) < 1.0 || !on(p) || !on(q) || !on(p.lerp(q, 0.5)) {
                continue;
            }
            let n = (q - p).unit().left() * -1.0;
            let z = |p: P2| p.dot(*g) + c;
            if fascia >= 1.0 {
                m.sweep("white", &rect(p2(12.5, 0.), 25., fascia, 0.), at(p, z(p) + t - fascia / 2.0), at(q, z(q) + t - fascia / 2.0));
            }
            // Water runs outwards over a level edge.
            if gutter >= 1.0 && (z(p) - z(q)).abs() < 1.0 && g.dot(n) <= 1e-6 {
                let w = gutter;
                let u = [(0., 0.), (w, 0.), (w, w * 0.8), (w - 5., w * 0.8), (w - 5., 5.), (5., 5.), (5., w * 0.8), (0., w * 0.8)].map(|(x, y)| p2(x + 25.0 * f64::from(fascia >= 1.0), y));
                m.sweep("zinc", &u, at(p, z(p) - w * 0.4), at(q, z(q) - w * 0.4));
            }
        }
    }
    m
}

fn h_profile(w: f64, h: f64) -> Vec<P2> {
    let (f, t) = ((h * 0.05).max(9.0), (w * 0.05).max(7.0));
    let (x, y, k) = (w / 2.0, h / 2.0, t / 2.0);
    [(-x, -y), (x, -y), (x, -y + f), (k, -y + f), (k, y - f), (x, y - f), (x, y), (-x, y), (-x, y - f), (-k, y - f), (-k, -y + f), (-x, -y + f)].map(|(x, y)| p2(x, y)).to_vec()
}

pub fn profile(shape: &str, w: f64, h: f64) -> Vec<P2> {
    match shape {
        "round" => circle(p2(0., 0.), w / 2.0, 20),
        "h" => h_profile(w, h),
        _ => rect(p2(0., 0.), w, h, 0.0),
    }
}

/// The steps of a stair: how many, the riser and the tread that come out.
pub fn steps(d: &Doc, e: &Elem) -> (usize, f64, f64) {
    let h = d.num(e, "height").max(1.0);
    let n = (h / d.num(e, "riser").clamp(100.0, 400.0)).ceil().max(2.0) as usize;
    (n, h / n as f64, d.num(e, "tread").clamp(150.0, 600.0))
}

/// Every tread and landing of a stair: outline, top, underside. It starts at path[0] and runs
/// towards path[1]. `shape`: straight, u (turns back at a landing), l (turns right at a landing),
/// winder (turns right over wedge-shaped steps), spiral (around path[0], starting at path[1]).
/// `storeys`: the same flight again above itself, so many in all.
pub fn treads(d: &Doc, e: &Elem) -> Vec<(Vec<P2>, f64, f64)> {
    let one = flight(d, e);
    let h = d.num(e, "height").max(1.0);
    (0..storeys(d, e)).flat_map(|i| one.iter().map(move |(p, z, low)| (p.clone(), z + h * i as f64, low + h * i as f64))).collect()
}

pub fn storeys(d: &Doc, e: &Elem) -> usize {
    d.num(e, "storeys").clamp(1.0, 60.0) as usize
}

fn flight(d: &Doc, e: &Elem) -> Vec<(Vec<P2>, f64, f64)> {
    if e.path.len() < 2 {
        return vec![];
    }
    let (n, riser, tread) = steps(d, e);
    let (w, base) = (d.num(e, "width").max(300.0), d.base(e));
    let open = d.flag(e, "open");
    // Closed steps reach down to a sloping underside.
    let low = |z: f64| if open { z - 50.0 } else { (z - riser * 2.0 - 60.0).max(base) };
    let (o, u, shape) = (e.path[0], (e.path[1] - e.path[0]).unit(), d.text(e, "shape"));
    let mut out = vec![];
    if shape == "spiral" {
        let r = e.path[0].dist(e.path[1]).max(w / 2.0 + 60.0);
        let turn = tread / r * if d.flag(e, "mirror") { -1.0 } else { 1.0 };
        for i in 0..n {
            let (a, b) = (u.rotated(turn * i as f64), u.rotated(turn * (i + 1) as f64));
            let m = u.rotated(turn * (i as f64 + 0.5));
            let (ri, ro) = (r - w / 2.0, r + w / 2.0);
            let z = base + riser * (i + 1) as f64;
            out.push((ccw(&[o + a * ri, o + a * ro, o + m * ro, o + b * ro, o + b * ri]), z, z - 60.0));
        }
        return out;
    }
    if shape == "winder" {
        // Three wedges turn the corner around the inner post.
        const WEDGES: usize = 3;
        let a = (n.saturating_sub(WEDGES)) / 2;
        let turn = if d.flag(e, "mirror") { 1.0 } else { -1.0 };
        let side = u.left() * turn;
        let step = |i: usize| base + riser * (i + 1) as f64;
        let mut straight = |o: P2, dir: P2, side: P2, from: usize, to: usize| {
            for i in from..to {
                let (p, q) = (o + dir * (tread * (i - from) as f64), o + dir * (tread * (i - from + 1) as f64));
                out.push((ccw(&[p - side * (w / 2.0), q - side * (w / 2.0), q + side * (w / 2.0), p + side * (w / 2.0)]), step(i), low(step(i))));
            }
        };
        straight(o, u, side, 0, a);
        let land = o + u * (tread * a as f64);
        let post = land + side * (w / 2.0);
        straight(land + u * (w / 2.0) + side * (w / 2.0), side, u * -1.0, a + WEDGES, n);
        // Around the post, from the edge of the first flight to that of the second.
        let far = [post - side * w, post - side * w + u * w, post + u * w];
        let rim = |k: f64| if k < 0.5 { far[0].lerp(far[1], k * 2.0) } else { far[1].lerp(far[2], k * 2.0 - 1.0) };
        for i in 0..WEDGES.min(n - a) {
            let (k0, k1) = (i as f64 / WEDGES as f64, (i + 1) as f64 / WEDGES as f64);
            let mut poly = vec![post, rim(k0)];
            if k0 < 0.5 && k1 > 0.5 {
                poly.push(far[1]);
            }
            poly.push(rim(k1));
            out.push((ccw(&poly), step(a + i), low(step(a + i))));
        }
        return out;
    }
    let first = if matches!(shape, "u" | "l") { n / 2 } else { n };
    let mut run = |o: P2, dir: P2, from: usize, to: usize| {
        let r = dir.left() * -1.0;
        for i in from..to {
            let k = (i - from) as f64;
            let (p, q) = (o + dir * (tread * k), o + dir * (tread * (k + 1.0)));
            let z = base + riser * (i + 1) as f64;
            out.push((vec![p + r * (w / 2.0), q + r * (w / 2.0), q - r * (w / 2.0), p - r * (w / 2.0)], z, low(z)));
        }
    };
    run(o, u, 0, first);
    let side = u.left() * -1.0;
    let land = o + u * (tread * first as f64);
    let z = base + riser * first as f64;
    if shape == "u" {
        let gap = 150.0;
        run(land + side * (w + gap), u * -1.0, first, n);
        out.push((vec![land - side * (w / 2.0), land + side * (w * 1.5 + gap), land + side * (w * 1.5 + gap) + u * w, land - side * (w / 2.0) + u * w], z, z - 180.0));
    } else if shape == "l" {
        let side = if d.flag(e, "mirror") { side * -1.0 } else { side };
        run(land + u * (w / 2.0) + side * (w / 2.0), side, first, n);
        out.push((rect(land + u * (w / 2.0), w, w, u.y.atan2(u.x)), z, z - 180.0));
    }
    out
}

/// The railings of a stair (`rail`: in, out or both sides): line, height above the level, rise.
/// They run along the noses of the steps, and level around the landings.
pub fn rails(d: &Doc, e: &Elem) -> Vec<(Vec<P2>, f64, f64)> {
    let side = d.text(e, "rail");
    if !matches!(side, "in" | "out" | "both") || e.path.len() < 2 {
        return vec![];
    }
    let (n, riser, tread) = steps(d, e);
    let (w, shape) = (d.num(e, "width").max(300.0), d.text(e, "shape"));
    let (o, u, off) = (e.path[0], (e.path[1] - e.path[0]).unit(), d.base(e) - d.level_z(e.level));
    let edge = w / 2.0 - 40.0;
    let mirror = d.flag(e, "mirror");
    let mut out: Vec<(bool, Vec<P2>, f64, f64)> = vec![];
    // `inner`: which hand lies towards the turn; +1 left, −1 right.
    let mut flight = |o: P2, dir: P2, from: usize, to: usize, inner: f64| {
        if to <= from {
            return;
        }
        for k in [1.0, -1.0] {
            let s = o + dir.left() * (edge * k);
            let last = tread * (to - from - 1) as f64;
            if to - from > 1 {
                out.push((k == inner, vec![s, s + dir * last], riser * (from + 1) as f64, riser * (to - from - 1) as f64));
            }
            out.push((k == inner, vec![s + dir * last, s + dir * (last + tread)], riser * to as f64, 0.0));
        }
    };
    match shape {
        "spiral" => {
            let r = o.dist(e.path[1]).max(w / 2.0 + 60.0);
            let turn = tread / r * if mirror { -1.0 } else { 1.0 };
            let arc = |r: f64| (0..n).map(|i| o + u.rotated(turn * i as f64) * r).collect::<Vec<_>>();
            out.push((false, arc(r + edge), riser, riser * (n - 1) as f64));
        }
        "u" => {
            let (first, side) = (n / 2, u.left() * -1.0);
            let land = o + u * (tread * first as f64);
            let z = riser * first as f64;
            let across = w + 150.0;
            flight(o, u, 0, first, -1.0);
            flight(land + side * across, u * -1.0, first, n, -1.0);
            let (a, b) = (land - side * edge, land + side * (across + edge));
            out.push((false, vec![a, a + u * (w - 40.0), b + u * (w - 40.0), b], z, 0.0));
            out.push((true, vec![land + side * edge, land + side * (across - edge)], z, 0.0));
        }
        "l" | "winder" => {
            let wind = shape == "winder";
            // The turn goes right unless it is mirrored.
            let inner = if mirror { 1.0 } else { -1.0 };
            let side = u.left() * inner;
            let first = if wind { n.saturating_sub(3) / 2 } else { n / 2 };
            let next = if wind { first + 3 } else { first };
            let land = o + u * (tread * first as f64);
            flight(o, u, 0, first, inner);
            flight(land + u * (w / 2.0) + side * (w / 2.0), side, next, n, inner);
            let a = land - side * edge;
            let c = a + u * (w / 2.0 + edge);
            out.push((false, vec![a, c, c + side * (w / 2.0 + edge)], riser * if wind { first + 1 } else { first } as f64, if wind { riser * 2.0 } else { 0.0 }));
        }
        _ => flight(o, u, 0, n, -1.0),
    }
    let h = d.num(e, "height").max(1.0);
    (0..storeys(d, e)).flat_map(|i| out.iter().filter(|r| side == "both" || r.0 == (side == "in")).map(move |r| (r.1.clone(), off + r.2 + h * i as f64, r.3))).collect()
}

#[cfg(test)]
fn riser_of(d: &Doc, e: &Elem) -> f64 {
    steps(d, e).1
}

fn stair(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    let mat = if d.text(e, "material").is_empty() { "concrete" } else { d.text(e, "material") };
    for (poly, z, low) in treads(d, e) {
        m.prism(mat, &poly, low, z);
    }
    if d.text(e, "shape") == "spiral" && !e.path.is_empty() {
        m.prism("steel", &circle(e.path[0], 60., 16), d.base(e), d.base(e) + d.num(e, "height") * storeys(d, e) as f64 + 1000.0);
    }
    for (path, z, rise) in rails(d, e) {
        let r = Elem { cat: "railing".into(), level: e.level, path, p: serde_json::json!({"offset": z, "rise": rise, "height": Some(d.num(e, "railHeight")).filter(|h| *h > 100.0).unwrap_or(1100.0), "glass": d.flag(e, "railGlass"), "gap": 120}).as_object().cloned().unwrap_or_default(), ..Default::default() };
        m.add(railing(d, &r));
    }
    m
}

/// Reinforcing bars as (from, to, diameter): of a column, beam, footing, wall or floor.
pub fn bars(d: &Doc, e: &Elem) -> Vec<(V3, V3, f64)> {
    let Some(h) = e.host.and_then(|h| d.elems.get(&h)).filter(|h| !h.path.is_empty()) else { return vec![] };
    let (dia, tie, gap, c) = (d.num(e, "bar").clamp(6.0, 60.0), d.num(e, "tie").clamp(6.0, 40.0), d.num(e, "gap").clamp(50.0, 1000.0), d.num(e, "cover").clamp(10.0, 200.0));
    let mut out = vec![];
    // Points along a line of length l, evenly spaced, inside the cover.
    let places = |l: f64| {
        let n = ((l - 2.0 * c) / gap).ceil().clamp(1.0, 2000.0);
        (0..=n as usize).map(move |i| c + (l - 2.0 * c).max(0.0) * i as f64 / n)
    };
    match h.cat.as_str() {
        "column" | "foundation" => {
            let (w, dp, ht) = (d.num(h, "width"), d.num(h, "depth"), d.num(h, "height"));
            let (rot, o) = (d.num(h, "rot").to_radians(), h.path[0]);
            let z = if h.cat == "foundation" { d.base(h) - ht } else { d.base(h) };
            if h.cat == "foundation" {
                for (l, k, turn, up) in [(w, dp, 0.0, 0.0), (dp, w, std::f64::consts::FRAC_PI_2, dia)] {
                    for y in places(k) {
                        let p = |x: f64| at(o + p2(x, y - k / 2.0).rotated(turn + rot), z + c + up);
                        out.push((p(c - l / 2.0), p(l / 2.0 - c), dia));
                    }
                }
                return out;
            }
            // Bars around the edge, `count` in all, held by ties.
            let ring = rect(o, w - 2.0 * c, dp - 2.0 * c, rot);
            let n = (d.num(e, "count").clamp(4.0, 60.0) / 4.0).ceil() as usize;
            for i in 0..4 {
                for k in 0..n {
                    let p = ring[i].lerp(ring[(i + 1) % 4], k as f64 / n as f64);
                    out.push((at(p, z), at(p, z + ht), dia));
                }
            }
            for s in places(ht) {
                (0..4).for_each(|i| out.push((at(ring[i], z + s), at(ring[(i + 1) % 4], z + s), tie)));
            }
        }
        "beam" if h.path.len() > 1 => {
            let (w, dp, a, b) = (d.num(h, "width"), d.num(h, "depth"), h.path[0], h.path[1]);
            let (u, l, top) = ((b - a).unit(), a.dist(b), d.base(h));
            let (x, n) = (w / 2.0 - c, (d.num(e, "count").clamp(4.0, 40.0) / 2.0).ceil() as usize);
            for z in [top - c, top - dp + c] {
                for i in 0..n {
                    let s = u.left() * (-x + 2.0 * x * i as f64 / (n - 1) as f64);
                    out.push((at(a + s + u * c, z), at(b + s - u * c, z), dia));
                }
            }
            for s in places(l) {
                let q = [(-x, top - c), (x, top - c), (x, top - dp + c), (-x, top - dp + c)].map(|(k, z)| at(a + u * s + u.left() * k, z));
                (0..4).for_each(|i| out.push((q[i], q[(i + 1) % 4], tie)));
            }
        }
        "wall" => {
            let (t, z, ht) = (d.track(h), d.base(h), d.num(h, "height"));
            let half = d.thickness(h) / 2.0 - c;
            // A net stands in the middle unless it is told to lie at both faces.
            let at_faces = if e.cat == "fabric" && d.text(e, "face") != "both" { vec![0.0] } else { vec![-half, half] };
            for k in at_faces {
                let p = |s: f64, z: f64| {
                    let (q, u) = t.at(s);
                    at(q + u.left() * k, z)
                };
                let inside = |s: f64, zz: f64| d.hosted(h.id).filter(|o| o.cat != "rebar").map(|o| hole(d, o)).any(|o| s > o[0] - c && s < o[1] + c && zz > o[2] - c && zz < o[3] + c);
                // Broken where there is an opening.
                for s in places(t.len()) {
                    let z1: Vec<f64> = places(ht).collect();
                    z1.windows(2).filter(|w| !inside(s, (w[0] + w[1]) / 2.0)).for_each(|w| out.push((p(s, z + w[0]), p(s, z + w[1]), dia)));
                }
                for v in places(ht) {
                    let s1: Vec<f64> = places(t.len()).collect();
                    s1.windows(2).filter(|w| !inside((w[0] + w[1]) / 2.0, v)).for_each(|w| out.push((p(w[0], z + v), p(w[1], z + v), dia)));
                }
            }
        }
        "floor" | "mat" if h.path.len() > 2 => {
            // Both ways, near the underside or the top, cut to the outline and the holes.
            let (top, t) = (d.base(h), if h.cat == "mat" { d.num(h, "height") } else { d.thickness(h) });
            let sides: &[bool] = match d.text(e, "face") { "top" => &[true], "both" => &[false, true], _ => &[false] };
            let u = (h.path[1] - h.path[0]).unit();
            let ang = u.y.atan2(u.x);
            for (turn, up) in [(ang, 0.0), (ang + std::f64::consts::FRAC_PI_2, dia)] {
                let ring = |r: &Vec<P2>| r.iter().map(|p| p.rotated(-turn)).collect::<Vec<_>>();
                let rings: Vec<Vec<P2>> = std::iter::once(&h.path).chain(&h.holes).map(ring).collect();
                let (lo, hi) = bounds(rings[0].iter().copied()).unwrap_or_default();
                for y in places(hi.y - lo.y).map(|y| y + lo.y) {
                    let mut xs: Vec<f64> = rings.iter().flat_map(|r| (0..r.len()).filter_map(|i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); ((a.y > y) != (b.y > y)).then(|| a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)) }).collect::<Vec<_>>()).collect();
                    xs.sort_by(f64::total_cmp);
                    for w in xs.chunks_exact(2).filter(|w| w[1] - w[0] > 2.5 * c) {
                        for upper in sides {
                        let z = |p: P2| if *upper { top - c - up } else { top - t + c + up } + floor_rise(d, h, p);
                        let (a, b) = (p2(w[0] + c, y).rotated(turn), p2(w[1] - c, y).rotated(turn));
                        out.push((at(a, z(a)), at(b, z(b)), dia));
                        }
                    }
                }
            }
        }
        _ => {}
    }
    out
}

/// How much higher a sloping floor is at a point than at its first corner. `slope` in percent,
/// `dir` the way up in degrees.
pub fn floor_rise(d: &Doc, e: &Elem, p: P2) -> f64 {
    let s = d.num(e, "slope");
    if s == 0.0 || e.path.is_empty() { 0.0 } else { (p - e.path[0]).dot(p2(1., 0.).rotated(d.num(e, "dir").to_radians())) * s / 100.0 }
}

/// A steel connection at one end of a beam or at the foot of a column: plates and bolts.
fn joint(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    let Some(h) = e.host.and_then(|h| d.elems.get(&h)).filter(|h| !h.path.is_empty()) else { return m };
    let (t, bolt) = (d.num(e, "thick").clamp(4.0, 80.0), d.num(e, "bolt").clamp(8.0, 48.0));
    let rows = d.num(e, "rows").clamp(1.0, 12.0) as usize;
    let (w, dp) = (d.num(h, "width"), d.num(h, "depth"));
    if h.cat == "column" {
        let (c, z, rot) = (h.path[0], d.base(h), d.num(h, "rot").to_radians());
        let (pw, pd) = (w + 200.0, dp + 200.0);
        m.prism("steel", &rect(c, pw, pd, rot), z, z + t);
        for (x, y) in [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)] {
            let p = c + p2(x * (pw / 2.0 - 50.0), y * (pd / 2.0 - 50.0)).rotated(rot);
            m.prism("dark", &circle(p, bolt / 2.0, 10), z - 300.0, z + t + bolt * 1.6);
            m.prism("dark", &circle(p, bolt * 0.85, 6), z + t, z + t + bolt * 0.8);
        }
        return m;
    }
    if h.path.len() < 2 {
        return m;
    }
    let far = d.num(e, "end") > 0.5;
    let (p, q) = if far { (h.path[1], h.path[0]) } else { (h.path[0], h.path[1]) };
    let u = (q - p).unit();
    // The plate lies at the face of the column that the beam runs into.
    let back = d.elems.values().filter(|c| c.cat == "column" && c.path.first().is_some_and(|x| x.dist(p) < 50.0)).map(|c| d.num(c, "width").max(d.num(c, "depth")) / 2.0).fold(0.0, f64::max);
    let (o, top) = (p + u * back, d.base(h));
    let ang = u.y.atan2(u.x);
    let place = |v: V3| at(o + p2(v[0], v[1]).rotated(ang), top + v[2]);
    let mut b = Mesh::default();
    let fin = d.text(e, "shape") == "fin";
    let pitch = (dp - 100.0) / rows as f64;
    if fin {
        // A tab beside the web, bolted through it.
        b.block("steel", p2(80.0, 12.0 + t / 2.0), [160.0, t, dp - 100.0], -dp + 50.0, 0.0);
        for i in 0..rows {
            let z = -dp + 50.0 + pitch * (i as f64 + 0.5);
            b.sweep("dark", &circle(p2(0., 0.), bolt / 2.0, 10), [100.0, -30.0, z], [100.0, 40.0 + t, z]);
            b.sweep("dark", &circle(p2(0., 0.), bolt * 0.85, 6), [100.0, 12.0 + t, z], [100.0, 12.0 + t + bolt * 0.7, z]);
        }
    } else {
        // A plate across the end of the beam, bolted on both sides of the web.
        b.block("steel", p2(t / 2.0, 0.0), [t, w, dp + 40.0], -dp - 20.0, 0.0);
        for i in 0..rows {
            let z = -dp + 50.0 + pitch * (i as f64 + 0.5);
            for y in [-w / 4.0, w / 4.0] {
                b.sweep("dark", &circle(p2(0., 0.), bolt / 2.0, 10), [-40.0, y, z], [t + bolt, y, z]);
                b.sweep("dark", &circle(p2(0., 0.), bolt * 0.85, 6), [t, y, z], [t + bolt * 0.7, y, z]);
            }
        }
    }
    b.map(place);
    b
}

/// Elbows and couplings where a duct, pipe or tray turns or meets another: (place, size, kind).
pub fn fittings(d: &Doc, e: &Elem) -> Vec<(V3, &'static str)> {
    let z = |i: usize| d.base(e) - d.num(e, "fall") / 1000.0 * e.path[..=i].windows(2).map(|s| s[0].dist(s[1])).sum::<f64>();
    let mut out: Vec<(V3, &'static str)> = (1..e.path.len().saturating_sub(1)).map(|i| (at(e.path[i], z(i)), "elbow")).collect();
    let system = d.text(e, "system");
    for o in d.elems.values().filter(|o| o.id != e.id && o.cat == e.cat && o.level == e.level && d.text(o, "system") == system && o.path.len() > 1) {
        for p in [o.path[0], o.path[o.path.len() - 1]] {
            // Another one ends in the middle of this run.
            if e.path.windows(2).any(|s| { let (q, t) = project(s[0], s[1], p); q.dist(p) < 30.0 && t > 1e-3 && t < 1.0 - 1e-3 }) && (d.base(o) - d.base(e)).abs() < d.num(e, "depth").max(d.num(e, "width")) {
                out.push((at(p, d.base(e)), "tee"));
            }
        }
    }
    out
}

fn railing(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    let (h, base) = (d.num(e, "height"), d.base(e));
    // `rise`: how much higher the end is than the start (along a stair or ramp).
    let rise = d.num(e, "rise");
    let total: f64 = e.path.windows(2).map(|s| s[0].dist(s[1])).sum::<f64>().max(1.0);
    let glass = d.flag(e, "glass");
    let mat = if d.text(e, "material").is_empty() { "steel" } else { d.text(e, "material") };
    let mut done = 0.0;
    for s in e.path.windows(2) {
        let l = s[0].dist(s[1]);
        if l < 1.0 {
            continue;
        }
        let z = |t: f64| base + rise * (done + l * t) / total;
        m.sweep(mat, &rect(p2(0., 0.), 50., 40., 0.), at(s[0], z(0.) + h), at(s[1], z(1.) + h));
        let n = (l / if glass { 1200.0 } else { d.num(e, "gap").max(60.0) }).ceil().min(2000.0) as usize;
        for i in 0..=n {
            let t = i as f64 / n as f64;
            m.prism(mat, &rect(s[0].lerp(s[1], t), if glass { 40. } else { 14. }, if glass { 40. } else { 14. }, 0.), z(t), z(t) + h);
        }
        if glass {
            m.sweep("glass", &rect(p2(0., 0.), 12., h * 0.8, 0.), at(s[0], z(0.) + h * 0.5), at(s[1], z(1.) + h * 0.5));
        }
        done += l;
    }
    m
}

/// The size of an asset: its own, or what the element says.
pub fn asset_size(d: &Doc, e: &Elem, a: &assets::Asset) -> [f64; 3] {
    let pick = |k: &str, v: f64| d.val(e, k).and_then(|v| v.as_f64()).filter(|v| *v >= 5.0).unwrap_or(v);
    [pick("width", a.size[0]), pick("depth", a.size[1]), pick("height", a.size[2])]
}

/// The solid of one element.
pub fn element(d: &Doc, e: &Elem, joins: &Joins) -> Mesh {
    let m = whole(d, e, joins);
    if e.cat == "load" || e.cat == "asset" { m } else { carve(d, e, joins, m) }
}

/// A layer of a wall, floor, ceiling or roof: from … to millimetres in from the outside or down from the top.
pub fn slice(d: &Doc, e: &Elem, joins: &Joins, from: f64, to: f64, mat: &str) -> Mesh {
    let mut m = Mesh::default();
    let base = d.base(e);
    match e.cat.as_str() {
        "wall" => {
            let (track, half) = (d.track(e), d.thickness(e) / 2.0);
            if e.path.len() < 2 || track.len() < 1.0 {
                return m;
            }
            let (a, b) = (half - from, to - half);
            let (hl, hr) = if d.flag(e, "flip") { (b, a) } else { (a, b) };
            let height = d.num(e, "height").max(1.0);
            let k = Band { z0: 0.0, z1: height, lm: mat.into(), rm: mat.into(), core: mat.into(), hl, hr };
            band(d, e, joins, &track, &k, (true, true), base, height, &wall_holes(d, e, &track, base), &mut m);
        }
        "floor" => {
            let t = d.thickness(e);
            floor(d, e, mat, &holes(d, e), base, |z| z - from, |z| z - to.min(t), &mut m);
        }
        "ceiling" => {
            let t = d.thickness(e);
            m.slab(mat, &e.path, &holes(d, e), |_| base + t - to, |_| base + t - from);
        }
        "roof" => {
            let t = d.thickness(e);
            let planes = roof_planes(d, e);
            let one = planes.len() == 1;
            let h = holes(d, e);
            for (part, g, c) in &planes {
                m.slab(mat, part, if one { &h } else { &[] }, |p| p.dot(*g) + c + t - to, |p| p.dot(*g) + c + t - from);
            }
        }
        _ => {}
    }
    carve(d, e, joins, m)
}

fn wall_holes(d: &Doc, w: &Elem, track: &Track, base: f64) -> Vec<[f64; 4]> {
    let len = track.len();
    d.hosted(w.id).filter(|e| matches!(e.cat.as_str(), "door" | "window" | "opening")).map(|e| hole(d, e)).map(|h| [h[0].max(0.0), h[1].min(len), base + h[2].max(0.0), base + h[3]]).filter(|h| h[1] - h[0] > 1.0).collect()
}

/// A floor, level, sloping or shaped by `points` ([[x, y, higher by], …]). `flat`: its underside stays level.
#[allow(clippy::too_many_arguments)]
fn floor(d: &Doc, e: &Elem, mat: &str, holes: &[Vec<P2>], base: f64, top: impl Fn(f64) -> f64, low: impl Fn(f64) -> f64, m: &mut Mesh) {
    let pts: Vec<V3> = d.val(e, "points").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
    if pts.is_empty() {
        m.slab(mat, &e.path, holes, |p| low(base + floor_rise(d, e, p)), |p| top(base + floor_rise(d, e, p)));
        return;
    }
    let level = d.flag(e, "flat");
    let tris = crate::forms::shaped(&ccw(&e.path), holes, &pts);
    let up = |p: V3| [p[0], p[1], top(base + p[2])];
    let down = |p: V3| [p[0], p[1], low(base + if level { 0.0 } else { p[2] })];
    let mut open: HashMap<[i64; 4], (V3, V3)> = HashMap::new();
    let k = |p: V3| [(p[0] * 10.0).round() as i64, (p[1] * 10.0).round() as i64];
    for t in &tris {
        m.tri(mat, up(t[0]), up(t[1]), up(t[2]));
        m.tri(mat, down(t[0]), down(t[2]), down(t[1]));
        for i in 0..3 {
            let (a, b) = (t[i], t[(i + 1) % 3]);
            let (x, y) = (k(a), k(b));
            if open.remove(&[y[0], y[1], x[0], x[1]]).is_none() {
                open.insert([x[0], x[1], y[0], y[1]], (a, b));
            } else if (a[2] - b[2]).abs() > 0.5 || t[(i + 2) % 3][2] != a[2] {
                m.edge(up(a), up(b));
            }
        }
    }
    for (a, b) in open.into_values() {
        m.quad(mat, down(a), down(b), up(b), up(a));
        m.edge(up(a), up(b));
        m.edge(down(a), down(b));
        m.edge(down(a), up(a));
    }
}

fn whole(d: &Doc, e: &Elem, joins: &Joins) -> Mesh {
    let mut m = Mesh::default();
    let base = d.base(e);
    let first = d.ty(&e.ty).and_then(|t| t.layers.first()).map(|l| l.material.clone());
    let given = d.text(e, "material");
    let mat = if !given.is_empty() { given.to_string() } else { first.unwrap_or_else(|| "concrete".into()) };
    let line = e.path.len() > 1;
    match e.cat.as_str() {
        "shaft" | "divider" | "area" | "image" => return m,
        "wall" => return wall(d, e, joins),
        "curtain" => return curtain(d, e),
        "door" | "window" | "decal" => return in_wall(d, e, joins).unwrap_or_default(),
        "skylight" | "dormer" => return crate::roofs::solid(d, e),
        "inline" => return crate::runs::accessory(d, e),
        "wire" => {
            // On the ceiling: seen as a line.
            for s in e.path.windows(2) {
                m.edge(at(s[0], base), at(s[1], base));
            }
        }
        "mline" => {
            // `rise`: how much higher the end lies than the start.
            let (total, rise) = (e.path.windows(2).map(|s| s[0].dist(s[1])).sum::<f64>().max(1.0), d.num(e, "rise"));
            let mut run = 0.0;
            for s in e.path.windows(2) {
                let l = s[0].dist(s[1]);
                m.edge(at(s[0], base + rise * run / total), at(s[1], base + rise * (run + l) / total));
                run += l;
            }
        }
        "letters" => return crate::parking::letters(d, e),
        "parking" => return crate::parking::solid(d, e),
        "roof" => return roof(d, e),
        "stair" => return stair(d, e),
        "railing" => return railing(d, e),
        "terrain" => return crate::terrain::solid(d, e),
        "joint" => return joint(d, e),
        "rebar" | "fabric" => bars(d, e).into_iter().for_each(|(a, b, dia)| m.sweep("rebar", &circle(p2(0., 0.), dia / 2.0, if dia > 12.0 { 6 } else { 4 }), a, b)),
        "solid" => {
            // Triangles from another program, around path[0].
            let o = e.path.first().copied().unwrap_or_default();
            let rot = d.num(e, "rot").to_radians();
            for (mat, list) in e.p.get("tris").and_then(|v| v.as_object()).into_iter().flatten() {
                let v: Vec<f64> = list.as_array().into_iter().flatten().filter_map(|v| v.as_f64()).collect();
                for t in v.chunks_exact(9) {
                    m.tri(mat, [t[0], t[1], t[2]], [t[3], t[4], t[5]], [t[6], t[7], t[8]]);
                }
            }
            m.sharp_edges();
            m.map(|p| at(o + p2(p[0], p[1]).rotated(rot), base + p[2]));
        }
        // The top of a floor is its level; a ceiling and a site have theirs at the offset too.
        "floor" => {
            let (t, h) = (d.thickness(e), holes(d, e));
            floor(d, e, &mat, &h, base, |z| z, |z| z - t, &mut m);
            // `edge`: a thicker rim this deep below the slab.
            let (deep, wide) = (d.num(e, "edge"), d.num(e, "edgeWidth").max(20.0));
            if deep > 1.0 && e.path.len() > 2 {
                let inner = offset(&ccw(&e.path), -wide);
                let rim: Vec<Vec<P2>> = if inner.len() > 2 && signed_area(&inner) > 100.0 && !self_crossing(&inner) { vec![inner] } else { vec![] };
                let mat = d.ty(&e.ty).and_then(|t| t.layers.iter().find(|l| l.role == "structure")).map_or(mat.clone(), |l| l.material.clone());
                m.slab(&mat, &e.path, &rim, |p| base + floor_rise(d, e, p) - t - deep, |p| base + floor_rise(d, e, p) - t);
            }
        }
        "ceiling" => m.slab(&mat, &e.path, &holes(d, e), |_| base, |_| base + d.thickness(e)),
        "site" => m.slab(&mat, &e.path, &e.holes, |_| base - d.num(e, "thick"), |_| base),
        "mass" | "form" => return crate::forms::body(d, e),
        "skin" => return crate::forms::skin(d, e),
        "joists" | "truss" => return crate::framing::solid(d, e),
        // Lines on the ground and arrows: seen, but no solids.
        "lot" => {
            for i in 0..e.path.len() {
                m.edge(at(e.path[i], base), at(e.path[(i + 1) % e.path.len()], base));
            }
        }
        "load" => {
            let way = [d.num(e, "fx"), d.num(e, "fy"), d.num(e, "fz")];
            let size = dot(way, way).sqrt();
            if size < 1e-9 {
                return m;
            }
            let (u, l) = (norm(way), 700.0 + 500.0 * (1.0 + size).log10());
            let spots: Vec<P2> = match e.path.len() {
                2 => { let n = (e.path[0].dist(e.path[1]) / 1000.0).ceil().clamp(1.0, 40.0) as usize; (0..=n).map(|i| e.path[0].lerp(e.path[1], i as f64 / n as f64)).collect() }
                0 | 1 => e.path.clone(),
                _ => e.path.iter().copied().chain([centroid(&e.path)]).collect(),
            };
            for p in &spots {
                let tip = at(*p, base);
                let from = |k: f64| [0, 1, 2].map(|c| tip[c] - u[c] * k);
                m.sweep("load", &circle(p2(0., 0.), 18.0, 6), from(l), from(160.0));
                m.sweep("load", &circle(p2(0., 0.), 60.0, 6), from(170.0), from(10.0));
            }
            for w in spots.windows(2).filter(|_| e.path.len() == 2) {
                m.edge(at(w[0], base), at(w[1], base));
            }
        }
        "column" | "foundation" => {
            let Some(&c) = e.path.first() else { return m };
            let (w, dp, h) = (d.num(e, "width"), d.num(e, "depth"), d.num(e, "height"));
            let rot = d.num(e, "rot").to_radians();
            let poly: Vec<P2> = profile(d.text(e, "shape"), w, dp).iter().map(|p| c + p.rotated(rot)).collect();
            // A foundation hangs below its level.
            let z0 = if e.cat == "foundation" { base - h } else { base };
            m.prism(&mat, &poly, z0, z0 + h);
        }
        // Under a wall, and under a whole building: their top is their level.
        "strip" if line => {
            let h = d.num(e, "height");
            e.path.windows(2).for_each(|s| m.sweep(&mat, &rect(p2(0., 0.), d.num(e, "width"), h, 0.), at(s[0], base - h / 2.0), at(s[1], base - h / 2.0)));
        }
        "mat" if e.path.len() > 2 => m.slab(&mat, &e.path, &e.holes, |_| base - d.num(e, "height"), |_| base),
        "beam" if line => {
            // The top of a beam is its level; `offset2` moves the far end.
            let dp = d.num(e, "depth");
            let z1 = d.level_z(e.level) + d.val(e, "offset2").and_then(|v| v.as_f64()).unwrap_or_else(|| d.num(e, "offset"));
            m.sweep(&mat, &profile(d.text(e, "shape"), d.num(e, "width"), dp), at(e.path[0], base - dp / 2.0), at(e.path[1], z1 - dp / 2.0));
        }
        "brace" if line => {
            let h = d.val(e, "height").and_then(|v| v.as_f64()).unwrap_or(3300.0);
            m.sweep(&mat, &profile(d.text(e, "shape"), d.num(e, "width"), d.num(e, "depth")), at(e.path[0], base), at(e.path[1], base + h));
        }
        "ramp" if line => {
            let u = (e.path[1] - e.path[0]).unit();
            let (n, l, h, t) = (u.left() * (d.num(e, "width") / 2.0), e.path[0].dist(e.path[1]).max(1.0), d.num(e, "height"), d.num(e, "thick"));
            let poly = [e.path[0] - n, e.path[1] - n, e.path[1] + n, e.path[0] + n];
            let o = e.path[0];
            m.slab(&mat, &poly, &[], |p| base + h * (p - o).dot(u) / l - t, |p| base + h * (p - o).dot(u) / l);
        }
        "duct" | "pipe" if line && d.flag(e, "flex") => return crate::runs::flexible(d, e, &mat),
        "duct" | "pipe" | "tray" | "conduit" if line => {
            let (w, dp) = (d.num(e, "width"), d.num(e, "depth"));
            let prof = match e.cat.as_str() {
                "pipe" | "conduit" => circle(p2(0., 0.), w / 2.0, 12),
                "tray" => [(-0.5, 0.), (0.5, 0.), (0.5, 1.), (0.48, 1.), (0.48, 0.1), (-0.48, 0.1), (-0.48, 1.), (-0.5, 1.)].map(|(x, y)| p2(x * w, y * dp)).to_vec(),
                _ if d.text(e, "shape") == "round" => circle(p2(0., 0.), w / 2.0, 20),
                _ => rect(p2(0., 0.), w, dp, 0.),
            };
            let sleeve = crate::runs::sleeve(d, e);
            // `fall`: mm per metre. `rise`: an upright piece at the start.
            let (fall, mut run) = (d.num(e, "fall") / 1000.0, 0.0);
            for s in e.path.windows(2) {
                let l = s[0].dist(s[1]);
                m.sweep(&mat, &prof, at(s[0], base - run * fall), at(s[1], base - (run + l) * fall));
                if let Some(sleeve) = &sleeve {
                    m.sweep("insulation", sleeve, at(s[0], base - run * fall), at(s[1], base - (run + l) * fall));
                }
                run += l;
            }
            // Collars at the turns.
            let (cw, cd) = (w * 1.12 + 10.0, if matches!(e.cat.as_str(), "pipe" | "conduit") { w } else { dp } * 1.12 + 10.0);
            for i in 1..e.path.len() - 1 {
                let z = base - fall * e.path[..=i].windows(2).map(|s| s[0].dist(s[1])).sum::<f64>();
                let up = if e.cat == "tray" { 0.0 } else { cd / 2.0 };
                m.block(&mat, e.path[i], [cw, cw, cd], z - up, { let u = (e.path[i] - e.path[i - 1]).unit(); u.y.atan2(u.x) });
            }
            let rise = d.num(e, "rise");
            if rise.abs() > 1.0 {
                m.sweep(&mat, &prof, at(e.path[0], base), at(e.path[0], base + rise));
            }
        }
        "asset" => {
            let Some(&c) = e.path.first() else { return m };
            let rot = d.num(e, "rot").to_radians();
            if let Some(k) = d.components.iter().find(|k| k.id == e.ty) {
                m = crate::component::mesh(k, &e.p).unwrap_or_default();
                m.map(|p| at(c + p2(p[0], p[1]).rotated(rot), base + p[2]));
                return m;
            }
            let Some(a) = assets::find(&e.ty) else { return m };
            m = assets::mesh(a, asset_size(d, e, a));
            let z = base + if e.p.contains_key("offset") { 0.0 } else { a.lift };
            m.map(|p| at(c + p2(p[0], p[1]).rotated(rot), z + p[2]));
        }
        _ => {}
    }
    m
}

pub fn all(d: &Doc) -> Vec<(Id, Mesh)> {
    let j = Joins::new(d);
    // Voids, loads and lines are no part of the building.
    d.elems.values().map(|e| (e.id, if is_void(d, e) || matches!(e.cat.as_str(), "load" | "lot") { Mesh::default() } else { element(d, e, &j) })).collect()
}

/// The solids of the building and of the ones linked to it, which carry the number of their link.
pub fn with_links(d: &Doc) -> Vec<(Id, Mesh)> {
    [all(d), linked(d)].concat()
}
pub fn linked(d: &Doc) -> Vec<(Id, Mesh)> {
    let mut out = vec![];
    for l in &d.links {
        let r = l.rot.to_radians();
        out.extend(all(&l.doc).into_iter().map(|(_, mut m)| {
            m.map(|p| at(l.at + p2(p[0], p[1]).rotated(r), p[2] + l.z));
            (l.id, m)
        }));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn el(cat: &str, ty: &str, path: &[(f64, f64)], p: serde_json::Value) -> Elem {
        Elem { cat: cat.into(), ty: ty.into(), level: 1, path: path.iter().map(|q| p2(q.0, q.1)).collect(), p: p.as_object().cloned().unwrap(), ..Default::default() }
    }
    fn vol(d: &Doc, id: Id) -> f64 {
        element(d, &d.elems[&id], &Joins::new(d)).volume()
    }

    #[test]
    fn railings_follow_the_steps() {
        for (shape, sides) in [("", 1), ("u", 1), ("l", 1), ("winder", 1), ("spiral", 0)] {
            let mut d = Doc::default();
            let id = d.add(el("stair", "s-conc", &[(0., 0.), (1100., 0.)], json!({"height": 3300, "shape": shape, "rail": "both"})));
            let e = d.elems[&id].clone();
            let t = treads(&d, &e);
            for (path, z, rise) in rails(&d, &e) {
                // Both ends of every piece stand on a step at their height.
                for (p, z) in [(path[0], z), (*path.last().unwrap(), z + rise)] {
                    assert!(t.iter().any(|t| (t.1 - z).abs() < riser_of(&d, &e) * 1.01 && offset(&ccw(&t.0), 5.0).len() > 2 && (contains(&t.0, p) || (0..t.0.len()).any(|i| project(t.0[i], t.0[(i + 1) % t.0.len()], p).0.dist(p) < 45.0))), "{shape} {p:?} {z}");
                }
            }
            let mut only = e.clone();
            only.p.insert("rail".into(), json!("in"));
            assert_eq!(!rails(&d, &only).is_empty(), sides == 1, "{shape}");
            assert!(element(&d, &e, &Joins::new(&d)).count() > 500);
        }
    }

    #[test]
    fn walls_are_solid_with_corners_and_holes() {
        let mut d = Doc::default();
        let c = [(0., 0.), (6000., 0.), (6000., 4000.), (0., 4000.)];
        let ids: Vec<Id> = (0..4).map(|i| d.add(el("wall", "w-core", &[c[i], c[(i + 1) % 4]], json!({"height": 3000})))).collect();
        // Mitred corners: together exactly the ring between two rectangles.
        let ring = (6200. * 4200. - 5800. * 3800.) * 3000.;
        let sum: f64 = ids.iter().map(|i| vol(&d, *i)).sum();
        assert!((sum - ring).abs() < 1., "{sum} {ring}");
        for (cat, ty, p) in [("window", "n-fixed", json!({"at": 3000})), ("door", "d-single", json!({"at": 1000})), ("window", "n-high", json!({"at": 3000, "sill": 2500}))] {
            let mut e = el(cat, ty, &[], p);
            e.host = Some(ids[0]);
            d.add(e);
        }
        let holes = (1500. * 1500. + 900. * 2100. + 1200. * 500.) * 200.;
        let sum: f64 = ids.iter().map(|i| vol(&d, *i)).sum();
        assert!((sum - (ring - holes)).abs() < 1., "{}", sum - ring + holes);
    }

    #[test]
    fn walls_that_end_at_a_wall_stop_at_its_face() {
        let mut d = Doc::default();
        d.add(el("wall", "w-core", &[(0., 0.), (6000., 0.)], json!({"height": 3000})));
        let id = d.add(el("wall", "w-part", &[(3000., 0.), (3000., 4000.)], json!({"height": 3000})));
        assert!((vol(&d, id) - 3900. * 100. * 3000.).abs() < 1., "{}", vol(&d, id));
    }

    #[test]
    fn curved_walls_take_openings() {
        let mut d = Doc::default();
        // Half a circle of radius 3 m.
        let id = d.add(el("wall", "w-core", &[(-3000., 0.), (3000., 0.)], json!({"height": 3000, "bulge": 3000})));
        let t = d.track(&d.elems[&id]);
        assert!((t.len() - std::f64::consts::PI * 3000.).abs() < 1e-6);
        assert!(t.at(t.len() / 2.).0.dist(p2(0., 3000.)) < 1e-6 && t.at(t.len()).0.dist(p2(3000., 0.)) < 1e-6);
        let full = t.len() * 200. * 3000.;
        let v = vol(&d, id);
        assert!((v / full - 1.).abs() < 0.004, "{}", v / full);
        let mut w = el("window", "n-fixed", &[], json!({"at": t.len() / 2.}));
        w.host = Some(id);
        d.add(w);
        assert!(((v - vol(&d, id)) / (1500. * 1500. * 200.) - 1.).abs() < 0.01);
    }

    #[test]
    fn stacked_walls_with_mouldings_and_grooves() {
        let mut d = Doc::default();
        let id = d.add(el("wall", "w-core", &[(0., 0.), (5000., 0.)], json!({"height": 3000, "stack": [{"ty": "w-ext", "h": 1000}, {"ty": "w-part"}]})));
        assert!((vol(&d, id) - 5000. * (350. * 1000. + 100. * 2000.)).abs() < 1.);
        let id = d.add(el("wall", "w-core", &[(0., 9000.), (5000., 9000.)], json!({"height": 3000, "sweeps": [{"z": 2000, "h": 100, "depth": 50}, {"z": 500, "h": 20, "depth": -10}]})));
        assert!((vol(&d, id) - 5000. * (200. * 3000. + 100. * 50. - 20. * 10.)).abs() < 1., "{}", vol(&d, id) / 5000.);
    }

    #[test]
    fn curtain_panels_change_one_by_one() {
        let mut d = Doc::default();
        let id = d.add(el("curtain", "cw-glass", &[(0., 0.), (6000., 0.)], json!({"height": 3300, "panels": {"0,0": "door", "1,1": "empty", "2,1": "brick", "3,0": "louver"}})));
        assert_eq!(panels(&d, &d.elems[&id]), (4, 2));
        let m = element(&d, &d.elems[&id], &Joins::new(&d));
        assert!(m.tris.contains_key("brick") && m.tris.contains_key("steel"));
        d.elems.get_mut(&id).unwrap().p.insert("bulge".into(), json!(1500));
        assert!(vol(&d, id) > 0.);
    }

    #[test]
    fn floors_can_slope() {
        let mut d = Doc::default();
        let id = d.add(el("floor", "f-conc", &[(0., 0.), (10000., 0.), (10000., 6000.), (0., 6000.)], json!({"slope": 2, "dir": 0})));
        let (lo, hi) = element(&d, &d.elems[&id], &Joins::new(&d)).bounds().unwrap();
        assert!((hi[2] - 200.).abs() < 1e-6 && (lo[2] + 200.).abs() < 1e-6);
        assert!((vol(&d, id) - 6e7 * 200.).abs() < 1.);
    }

    #[test]
    fn roofs_from_a_profile_with_fascia_and_gutter() {
        let mut d = Doc::default();
        let o = [(0., 0.), (12000., 0.), (12000., 8000.), (0., 8000.)];
        let plain = d.add(el("roof", "r-shed", &o, json!({"shape": "profile", "peak": 2000, "profile": [[0, 1], [0.5, 0], [1, 1]]})));
        assert!((vol(&d, plain) - 9.6e7 * 200.).abs() < 1.);
        let (lo, hi) = element(&d, &d.elems[&plain], &Joins::new(&d)).bounds().unwrap();
        assert!((hi[2] - lo[2] - 2200.).abs() < 1e-6);
        for (ty, eaves) in [("r-gable", 2), ("r-hip", 4), ("r-barrel", 2)] {
            let a = d.add(el("roof", ty, &o, json!({})));
            let b = d.add(el("roof", ty, &o, json!({"gutter": 120})));
            let u = (120. * 5. + 2. * 91. * 5.) * 12000. * 2. + if eaves == 4 { (120. * 5. + 2. * 91. * 5.) * 8000. * 2. } else { 0. };
            assert!((vol(&d, b) - vol(&d, a) - u).abs() < 1., "{ty} {}", vol(&d, b) - vol(&d, a) - u);
            let f = d.add(el("roof", ty, &o, json!({"fascia": 200})));
            assert!(vol(&d, f) > vol(&d, a));
        }
    }

    #[test]
    fn spiral_and_turning_stairs_arrive() {
        let mut d = Doc::default();
        for shape in ["spiral", "l"] {
            let id = d.add(el("stair", "s-conc", &[(0., 0.), (1100., 0.)], json!({"height": 3300, "shape": shape, "width": 900})));
            let t = treads(&d, &d.elems[&id]);
            assert!((t.iter().map(|t| t.1).fold(0., f64::max) - 3300.).abs() < 1e-6);
            // Every step can be reached from the one before.
            for w in t.windows(2).filter(|w| w[1].1 > w[0].1) {
                assert!(centroid(&w[0].0).dist(centroid(&w[1].0)) < 1000., "{shape}");
            }
        }
    }

    #[test]
    fn reinforcement_in_every_host() {
        let mut d = Doc::default();
        let o = [(0., 0.), (6000., 0.), (6000., 4000.), (0., 4000.)];
        let mut hosts = vec![d.add(el("column", "k-rc", &[(0., 0.)], json!({"height": 3000}))), d.add(el("beam", "b-rc", &[(0., 0.), (6000., 0.)], json!({})))];
        hosts.push(d.add(el("foundation", "fd-pad", &[(0., 0.)], json!({}))));
        hosts.push(d.add(el("wall", "w-core", &[(0., 0.), (6000., 0.)], json!({"height": 3000}))));
        let f = d.add(el("floor", "f-conc", &o, json!({})));
        d.elems.get_mut(&f).unwrap().holes = vec![rect(p2(3000., 2000.), 1000., 1000., 0.)];
        hosts.push(f);
        for h in hosts {
            let mut e = el("rebar", "", &[], json!({}));
            e.host = Some(h);
            let id = d.add(e);
            let (host, b) = (d.elems[&h].clone(), bars(&d, &d.elems[&id]));
            let (lo, hi) = element(&d, &host, &Joins::new(&d)).bounds().unwrap();
            assert!(b.len() > 8, "{}: {}", host.cat, b.len());
            for p in b.iter().flat_map(|b| [b.0, b.1]) {
                assert!((0..3).all(|k| p[k] > lo[k] - 1.0 && p[k] < hi[k] + 1.0), "{} {p:?}", host.cat);
            }
            assert!(vol(&d, id) > 0.);
        }
        // No bar crosses the hole.
        let id = *d.elems.keys().last().unwrap();
        assert!(bars(&d, &d.elems[&id]).iter().all(|b| { let m = p2((b.0[0] + b.1[0]) / 2., (b.0[1] + b.1[1]) / 2.); !contains(&rect(p2(3000., 2000.), 900., 900., 0.), m) }));
    }

    #[test]
    fn steel_connections() {
        let mut d = Doc::default();
        let c = d.add(el("column", "k-steel", &[(0., 0.)], json!({"height": 3000})));
        let b = d.add(el("beam", "b-steel", &[(0., 0.), (6000., 0.)], json!({"offset": 3000})));
        for (h, ty) in [(c, "j-base"), (b, "j-end"), (b, "j-fin")] {
            let mut e = el("joint", ty, &[], json!({}));
            e.host = Some(h);
            let id = d.add(e);
            assert!(vol(&d, id) > 1e5, "{ty}");
        }
        // The end plate stands at the face of the column.
        let id = d.elems.values().find(|e| e.ty == "j-end").unwrap().id;
        let m = element(&d, &d.elems[&id], &Joins::new(&d));
        let x = m.tris["steel"].iter().flatten().map(|p| p[0]).fold(f64::MAX, f64::min);
        assert!((x - 150.).abs() < 1e-6, "{x}");
    }

    #[test]
    fn gables_and_roofs() {
        let mut d = Doc::default();
        let g = d.add(el("wall", "w-core", &[(0., 0.), (6000., 0.)], json!({"height": 3000, "peak": 2000})));
        assert!((vol(&d, g) - (3000. * 6000. + 6000.) * 0. - 6000. * 4000. * 200.).abs() < 1.);
        let o = [(0., 0.), (10000., 0.), (10000., 6000.), (0., 6000.)];
        for t in ["r-flat", "r-gable", "r-hip", "r-shed"] {
            let r = d.add(el("roof", t, &o, json!({})));
            let want = 6e7 * d.thickness(&d.elems[&r]);
            assert!((vol(&d, r) - want).abs() < want * 1e-6, "{t}: {} {want}", vol(&d, r));
        }
    }

    #[test]
    fn every_category_has_a_solid() {
        let mut d = Doc::default();
        let l = [(0., 0.), (5000., 0.)];
        let o = [(0., 0.), (5000., 0.), (5000., 4000.), (0., 4000.)];
        for (cat, _, _, kind) in CATEGORIES {
            if matches!(*kind, "hosted" | "host" | "roof" | "run") || matches!(*cat, "room" | "note" | "solid") {
                continue;
            }
            let t = if *cat == "asset" { "sofa3".to_string() } else { d.types.iter().find(|t| t.cat == *cat).map(|t| t.id.clone()).unwrap_or_default() };
            let path = match *kind { "line" => &l[..], "area" => &o[..], _ => &l[..1] };
            let id = d.add(el(cat, &t, path, json!({"height": 1500})));
            // These are drawn or worked with, not built.
            let made = !matches!(*cat, "shaft" | "divider" | "area" | "lot" | "load" | "image" | "wire" | "mline");
            assert!(!made || vol(&d, id) > 0., "{cat}: {}", vol(&d, id));
        }
        let back = Doc::parse(&d.to_json()).unwrap();
        assert_eq!(back, d);
    }
}
