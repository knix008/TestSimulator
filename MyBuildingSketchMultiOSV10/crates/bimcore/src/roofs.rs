//! Roofs over any outline, every edge with a slope of its own: the outline shrinks as the roof
//! rises, and what each edge sweeps is its plane. Also what sits on a roof: skylights and dormers.
use crate::build::Plane;
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use std::collections::HashMap;

/// Two points nearer than this are one.
const NEAR: f64 = 0.05;

/// A shrinking outline: corners, and the edge that starts at each.
type Ring = Vec<(P2, usize)>;

/// An edge of the outline: a point on it, the way inwards, and how far it moves while the roof
/// rises by one (nothing for a gable).
#[derive(Clone, Copy)]
struct Edge {
    dir: P2,
    n: P2,
    speed: f64,
}

/// How a corner moves while the roof rises by one.
fn way(a: Edge, b: Edge) -> P2 {
    let k = a.n.cross(b.n);
    if k.abs() < 1e-6 {
        return a.n * ((a.speed + b.speed) / 2.0);
    }
    // w·a.n = a.speed, w·b.n = b.speed
    p2(a.speed * b.n.y - b.speed * a.n.y, b.speed * a.n.x - a.speed * b.n.x) * (1.0 / k)
}

/// Takes out what has shrunk to nothing and parts an outline that touches itself.
fn tidy(ring: Ring, out: &mut Vec<Ring>, depth: usize) {
    let mut v: Ring = vec![];
    for (i, c) in ring.iter().enumerate() {
        if c.0.dist(ring[(i + 1) % ring.len()].0) > NEAR {
            v.push(*c);
        }
    }
    let n = v.len();
    if n < 3 || area(&v.iter().map(|c| c.0).collect::<Vec<_>>()) < 10.0 {
        return;
    }
    if depth < 40 {
        for i in 0..n {
            for j in 0..n {
                let k = (j + 1) % n;
                if j == i || k == i {
                    continue;
                }
                let (q, _) = project(v[j].0, v[k].0, v[i].0);
                if q.dist(v[i].0) > NEAR {
                    continue;
                }
                // Corner i lies on edge j: one part from i round to j, the other from there back to i.
                let walk = |from: usize, to: usize| {
                    let mut r = vec![];
                    let mut c = from;
                    loop {
                        r.push(v[c]);
                        if c == to {
                            return r;
                        }
                        c = (c + 1) % n;
                    }
                };
                let first = walk(i, j);
                let mut second = vec![(v[i].0, v[j].1)];
                second.extend(walk(k, (i + n - 1) % n));
                if first.len() >= n && second.len() >= n {
                    continue;
                }
                tidy(first, out, depth + 1);
                tidy(second, out, depth + 1);
                return;
            }
        }
    }
    out.push(v);
}

/// Strips of one plane put together: edges that two of them share fall away.
fn joined(strips: &[Vec<P2>]) -> Vec<Vec<P2>> {
    let key = |p: P2| ((p.x * 8.0).round() as i64, (p.y * 8.0).round() as i64);
    let mut points: Vec<P2> = strips.iter().flatten().copied().collect();
    points.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
    points.dedup_by(|a, b| a.dist(*b) < NEAR);
    let spot = |p: P2| points.iter().copied().min_by(|a, b| a.dist(p).total_cmp(&b.dist(p))).unwrap_or(p);
    let mut edges: HashMap<_, Vec<P2>> = HashMap::new();
    for s in strips {
        for i in 0..s.len() {
            let (a, b) = (spot(s[i]), spot(s[(i + 1) % s.len()]));
            let mut on: Vec<(f64, P2)> = points.iter().filter_map(|p| { let (q, t) = project(a, b, *p); (q.dist(*p) < NEAR).then_some((t, *p)) }).collect();
            on.sort_by(|x, y| x.0.total_cmp(&y.0));
            for w in on.windows(2).filter(|w| key(w[0].1) != key(w[1].1)) {
                let (p, q) = (w[0].1, w[1].1);
                let back = edges.entry(key(q)).or_default();
                if let Some(k) = back.iter().position(|o| key(*o) == key(p)) {
                    back.remove(k);
                } else {
                    edges.entry(key(p)).or_default().push(q);
                }
            }
        }
    }
    let mut out = vec![];
    while let Some(start) = edges.iter().find(|e| !e.1.is_empty()).map(|e| *e.0) {
        let mut ring: Vec<P2> = vec![];
        let mut at = start;
        while let Some(q) = edges.get_mut(&at).and_then(Vec::pop) {
            ring.push(q);
            at = key(q);
            if at == start {
                break;
            }
        }
        let ring = clean(&ring);
        if ring.len() > 2 && area(&ring) > 10.0 {
            out.push(ring);
        }
    }
    out
}

/// The planes of a roof over an outline (counter-clockwise). `slopes`: rise per run at each edge,
/// nothing for a gable. `cut`: the height above the eaves at which it ends flat.
pub fn skeleton(outline: &[P2], slopes: &[f64], base: f64, cut: Option<f64>) -> Vec<Plane> {
    let n = outline.len();
    let edges: Vec<Edge> = (0..n)
        .map(|i| {
            let dir = (outline[(i + 1) % n] - outline[i]).unit();
            Edge { dir, n: dir.left(), speed: if slopes[i] > 1e-3 { 1.0 / slopes[i] } else { 0.0 } }
        })
        .collect();
    if edges.iter().all(|e| e.speed == 0.0) {
        return vec![(outline.to_vec(), p2(0., 0.), base)];
    }
    let mut strips: Vec<Vec<Vec<P2>>> = vec![vec![]; n];
    let mut flat = vec![];
    let mut rings = vec![];
    tidy((0..n).map(|i| (outline[i], i)).collect(), &mut rings, 0);
    let mut work: Vec<(Ring, f64, usize)> = rings.into_iter().map(|r| (r, 0.0, 0)).collect();
    let end = cut.unwrap_or(f64::MAX);
    while let Some((ring, t0, round)) = work.pop() {
        let m = ring.len();
        let ways: Vec<P2> = (0..m).map(|i| way(edges[ring[(i + m - 1) % m].1], edges[ring[i].1])).collect();
        // The next thing that happens: an edge vanishes, or a corner runs into an edge.
        let mut dt = f64::MAX;
        for i in 0..m {
            let j = (i + 1) % m;
            let e = edges[ring[i].1];
            let (l, k) = ((ring[j].0 - ring[i].0).dot(e.dir), (ways[j] - ways[i]).dot(e.dir));
            if k < -1e-9 {
                dt = dt.min(l / -k);
            }
        }
        for i in 0..m {
            for j in 0..m {
                let k = (j + 1) % m;
                if i == j || i == k {
                    continue;
                }
                let e = edges[ring[j].1];
                let (dist, rate) = ((ring[i].0 - ring[j].0).dot(e.n), ways[i].dot(e.n) - e.speed);
                if rate > -1e-9 || dist < NEAR / 2.0 {
                    continue;
                }
                let t = dist / -rate;
                if t < dt {
                    let (p, a, b) = (ring[i].0 + ways[i] * t, ring[j].0 + ways[j] * t, ring[k].0 + ways[k] * t);
                    let (s, l) = ((p - a).dot(e.dir), (b - a).dot(e.dir));
                    if s > -NEAR && s < l + NEAR {
                        dt = t;
                    }
                }
            }
        }
        let stop = t0 + dt >= end;
        let dt = if stop { end - t0 } else { dt.max(0.0) };
        if !dt.is_finite() || dt > 1e7 || round > 400 {
            flat.push((ring.iter().map(|c| c.0).collect::<Vec<_>>(), t0));
            continue;
        }
        let next: Ring = (0..m).map(|i| (ring[i].0 + ways[i] * dt, ring[i].1)).collect();
        for i in 0..m {
            let j = (i + 1) % m;
            let s = [ring[i].0, ring[j].0, next[j].0, next[i].0];
            if signed_area(&s) > 1.0 {
                strips[ring[i].1].push(s.to_vec());
            }
        }
        if stop {
            flat.push((next.iter().map(|c| c.0).collect(), end));
            continue;
        }
        let mut parts = vec![];
        tidy(next, &mut parts, 0);
        work.extend(parts.into_iter().map(|r| (r, t0 + dt, round + 1)));
    }
    let mut out: Vec<Plane> = vec![];
    for (i, s) in strips.iter().enumerate() {
        let g = edges[i].n * slopes[i];
        out.extend(joined(s).into_iter().map(|r| (r, g, base - outline[i].dot(g))));
    }
    out.extend(flat.into_iter().filter(|f| f.0.len() > 2 && area(&f.0) > 10.0).map(|(r, t)| (r, p2(0., 0.), base + t)));
    out
}

/// The outline counter-clockwise without idle corners, each with the number of its edge in `path`.
fn ring_of(path: &[P2]) -> Ring {
    let n = path.len();
    let back = signed_area(path) < 0.0;
    let mut v: Ring = if back { (0..n).rev().map(|i| (path[i], (i + n - 1) % n)).collect() } else { (0..n).map(|i| (path[i], i)).collect() };
    let mut i = 0;
    while v.len() > 3 && i < v.len() {
        let m = v.len();
        let (a, b, c) = (v[(i + m - 1) % m].0, v[i].0, v[(i + 1) % m].0);
        if b.dist(c) < 1e-3 || (b - a).unit().cross((c - b).unit()).abs() < 1e-7 && (b - a).dot(c - b) > 0.0 {
            v.remove(i);
        } else {
            i += 1;
        }
    }
    v
}

pub fn concave(path: &[P2]) -> bool {
    let v = clean(&ccw(path));
    let n = v.len();
    (0..n).any(|i| (v[(i + 1) % n] - v[i]).unit().cross((v[(i + 2) % n] - v[(i + 1) % n]).unit()) < -1e-3)
}

/// The slope of every edge of an outline in degrees, as the roof says it or as its shape means it;
/// a gable has none. In the order of `path`.
pub fn eaves(d: &Doc, e: &Elem) -> Vec<f64> {
    let n = e.path.len();
    let slope = d.num(e, "slope").clamp(0.0, 80.0);
    let mut out = vec![slope; n];
    if let Some(own) = d.val(e, "eaves").and_then(|v| v.as_array()) {
        for (o, v) in out.iter_mut().zip(own) {
            *o = v.as_f64().unwrap_or(slope).clamp(0.0, 80.0);
        }
        return out;
    }
    if d.text(e, "shape") == "gable" {
        // The ends of the wings: short edges between two that run back beside each other.
        let ring = ring_of(&e.path);
        let m = ring.len();
        let dir = |i: usize| (ring[(i + 1) % m].0 - ring[i % m].0).unit();
        let mut ends: Vec<usize> = (0..m).filter(|i| dir(i + m - 1).cross(dir(*i)) > 0.5 && dir(*i).cross(dir(i + 1)) > 0.5 && dir(i + m - 1).dot(dir(i + 1)) < -0.9).collect();
        ends.sort_by(|a, b| ring[*a].0.dist(ring[(a + 1) % m].0).total_cmp(&ring[*b].0.dist(ring[(b + 1) % m].0)));
        let mut gable = vec![false; m];
        for i in ends {
            if !gable[(i + m - 1) % m] && !gable[(i + 1) % m] {
                gable[i] = true;
                out[ring[i].1] = 0.0;
            }
        }
    }
    out
}

/// The planes of a roof whose edges slope each for itself.
pub fn footprint(d: &Doc, e: &Elem) -> Vec<Plane> {
    let slopes = eaves(d, e);
    let ring = ring_of(&e.path);
    let path: Vec<P2> = ring.iter().map(|c| c.0).collect();
    let out = offset(&path, d.num(e, "overhang"));
    let k: Vec<f64> = ring.iter().map(|c| slopes.get(c.1).copied().unwrap_or(0.0).to_radians().tan()).collect();
    if out.len() != ring.len() {
        return vec![(out, p2(0., 0.), d.base(e))];
    }
    skeleton(&out, &k, d.base(e), Some(d.num(e, "cut")).filter(|c| *c > 1.0))
}

// ───────────── on a roof

/// The roof that a point lies on: the highest one there.
pub fn under(d: &Doc, p: P2) -> Option<Id> {
    d.elems.values().filter(|r| r.cat == "roof").filter_map(|r| plane_at(d, r, p).map(|k| (k.1 + d.thickness(r), r.id))).max_by(|a, b| a.0.total_cmp(&b.0)).map(|r| r.1)
}

/// The slope of a roof and the height of its underside at a point.
pub fn plane_at(d: &Doc, r: &Elem, p: P2) -> Option<(P2, f64)> {
    if r.path.len() < 3 {
        return None;
    }
    crate::build::roof_planes(d, r).into_iter().find(|k| contains(&k.0, p)).map(|k| (k.1, p.dot(k.1) + k.2))
}

/// Where a skylight or dormer sits: place, the way up the roof, rise per run, height of the roof's top.
pub fn seat(d: &Doc, e: &Elem) -> Option<(P2, P2, f64, f64)> {
    let r = d.elems.get(&e.host?).filter(|r| r.cat == "roof")?;
    let p = *e.path.first()?;
    let (g, z) = plane_at(d, r, p)?;
    let m = g.len();
    let up = if m > 1e-6 { g * (1.0 / m) } else { (r.path[1] - r.path[0]).unit().left() };
    Some((p, up.rotated(if m > 1e-6 { 0.0 } else { d.num(e, "rot").to_radians() }), m, z + d.thickness(r)))
}

/// A dormer in its own axes, x to the right and y up the roof: half width, wall height, depth at the
/// eaves and at the middle, slope of its roof.
struct Dormer {
    half: f64,
    h: f64,
    side: f64,
    ridge: f64,
    k: f64,
    shed: bool,
}

fn dormer_size(d: &Doc, e: &Elem, m: f64) -> Dormer {
    let (half, h) = (d.num(e, "width").max(600.0) / 2.0, d.num(e, "height").max(300.0));
    let k = d.num(e, "slope").clamp(0.0, 70.0).to_radians().tan();
    let shed = d.text(e, "shape") == "shed";
    if shed {
        let k = k.min(m * 0.5);
        let y = h / (m - k).max(1e-3);
        return Dormer { half, h, side: y, ridge: y, k, shed };
    }
    Dormer { half, h, side: h / m, ridge: (h + half * k) / m, k, shed }
}

const CHEEK: f64 = 150.0;

/// What a skylight or dormer takes out of its roof, in plan.
pub fn cut(d: &Doc, e: &Elem) -> Option<Vec<P2>> {
    let (p, up, m, _) = seat(d, e)?;
    let right = up.left() * -1.0;
    let put = |v: &[(f64, f64)]| v.iter().map(|(x, y)| p + right * *x + up * *y).collect::<Vec<_>>();
    if e.cat == "skylight" {
        let (w, l) = (d.num(e, "width").max(200.0) / 2.0, d.num(e, "height").max(200.0) / 2.0 / (1.0 + m * m).sqrt());
        return Some(put(&[(-w, -l), (w, -l), (w, l), (-w, l)]));
    }
    if m < 0.05 {
        return None;
    }
    let s = dormer_size(d, e, m);
    let a = s.half - CHEEK;
    Some(if s.shed { put(&[(-a, CHEEK), (a, CHEEK), (a, s.side - 50.0), (-a, s.side - 50.0)]) } else { put(&[(-a, CHEEK), (a, CHEEK), (a, s.side), (0.0, s.ridge - 50.0), (-a, s.side)]) })
}

/// The area of glass in a skylight or in the front of a dormer, m².
pub fn glass(d: &Doc, e: &Elem) -> f64 {
    let f = 60.0;
    let (w, h) = if e.cat == "skylight" { (d.num(e, "width"), d.num(e, "height")) } else { pane(d, e) };
    ((w - 2.0 * f).max(0.0) * (h - 2.0 * f).max(0.0)) / 1e6
}

/// The window in the front of a dormer: width and height.
pub fn pane(d: &Doc, e: &Elem) -> (f64, f64) {
    ((d.num(e, "width") - 2.0 * CHEEK - 100.0).max(300.0), (d.num(e, "height") - 250.0).max(200.0))
}

pub fn solid(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    let Some((p, up, k, z)) = seat(d, e) else { return m };
    let right = up.left() * -1.0;
    let frame = if d.text(e, "frame").is_empty() { "white" } else { d.text(e, "frame") };
    if e.cat == "skylight" {
        // A curb around the hole, a frame on it, glass inside.
        let Some(hole) = cut(d, e) else { return m };
        let t = d.elems.get(&e.host.unwrap_or(0)).map_or(200.0, |r| d.thickness(r));
        let curb = d.num(e, "curb").clamp(0.0, 1000.0);
        let top = |q: P2| z + (q - p).dot(up) * k;
        let inner = offset(&hole, -60.0);
        m.slab(frame, &offset(&hole, 40.0), &[inner.clone()], |q| top(q), |q| top(q) + curb + 60.0);
        m.slab(frame, &hole, &[inner.clone()], |q| top(q) - t, |q| top(q));
        m.slab("glass", &inner, &[], |q| top(q) + curb + 20.0, |q| top(q) + curb + 44.0);
        return m;
    }
    if k < 0.05 {
        return m;
    }
    let s = dormer_size(d, e, k);
    let given = d.text(e, "material");
    let wall = if given.is_empty() { "white" } else { given };
    // Front: a wall with a window, made lying down and set upright.
    let peak = if s.shed { 0.0 } else { s.half * s.k };
    let mut face = vec![p2(-s.half, -60.0), p2(s.half, -60.0), p2(s.half, s.h)];
    if peak > 1.0 {
        face.push(p2(0.0, s.h + peak));
    }
    face.push(p2(-s.half, s.h));
    let (pw, ph) = pane(d, e);
    let sill = (s.h - ph) / 2.0;
    let open = rect(p2(0.0, sill + ph / 2.0), pw, ph, 0.0);
    let inner = offset(&open, -60.0);
    let mut f = Mesh::default();
    f.slab(wall, &face, &[open.clone()], |_| -CHEEK, |_| 0.0);
    f.slab(frame, &open, &[inner.clone()], |_| -110.0, |_| -30.0);
    f.slab("glass", &inner, &[], |_| -80.0, |_| -56.0);
    if pw > 1400.0 {
        f.slab(frame, &rect(p2(0.0, sill + ph / 2.0), 60.0, ph - 120.0, 0.0), &[], |_| -110.0, |_| -30.0);
    }
    f.map(|v| [v[0], -v[2], v[1]]);
    // Cheeks: from the front back to where the roof reaches the eaves.
    let low = |q: P2| q.y * k - 40.0;
    for x in [-s.half + CHEEK / 2.0, s.half - CHEEK / 2.0] {
        let side = [p2(x - CHEEK / 2.0, CHEEK), p2(x + CHEEK / 2.0, CHEEK), p2(x + CHEEK / 2.0, s.side), p2(x - CHEEK / 2.0, s.side)];
        let kk = if s.shed { s.k } else { 0.0 };
        f.slab(wall, &side, &[], low, |q| (s.h + q.y * kk).max(low(q) + 1.0));
    }
    // Its roof runs back until it meets the big one, and out over the front and sides.
    let (over, t) = (d.num(e, "overhang").clamp(0.0, 1500.0), 120.0);
    let cover = d.elems.get(&e.host.unwrap_or(0)).and_then(|r| d.ty(&r.ty)).and_then(|t| t.layers.first()).map_or("rooftile", |l| l.material.as_str());
    let w = s.half + over;
    if s.shed {
        f.slab(cover, &[p2(-w, -over), p2(w, -over), p2(w, s.side), p2(-w, s.side)], &[], |q| s.h + q.y * s.k, |q| s.h + q.y * s.k + t);
    } else {
        let back = (s.h - over * s.k) / k;
        for x in [-1.0, 1.0] {
            f.slab(cover, &[p2(0.0, -over), p2(x * w, -over), p2(x * w, back.max(0.0)), p2(0.0, s.ridge)], &[], |q| s.h + (s.half - q.x.abs()) * s.k, |q| s.h + (s.half - q.x.abs()) * s.k + t);
        }
    }
    f.map(|v| at(p + right * v[0] + up * v[1], z + v[2]));
    f
}

// ───────────── walls that follow a roof

/// How high a wall reaches along its length when it ends at the roofs and floors above it:
/// (distance along, height above its base), two at the same place where it jumps.
pub fn tops(d: &Doc, w: &Elem) -> Vec<[f64; 2]> {
    let (t, base) = (d.track(w), d.base(w));
    let (len, half) = (t.len(), d.thickness(w) / 2.0);
    if w.path.len() < 2 || len < 1.0 {
        return vec![];
    }
    let own = d.num(w, "free").max(d.num(w, "height").min(1000.0)).max(100.0);
    let only = w.p.get("attach").and_then(|v| v.as_u64()).map(|v| v as Id);
    let mut planes: Vec<(Vec<P2>, P2, f64)> = vec![];
    for r in d.elems.values().filter(|r| r.path.len() > 2 && only.is_none_or(|o| o == r.id)) {
        match r.cat.as_str() {
            "roof" => planes.extend(crate::build::roof_planes(d, r)),
            "floor" => planes.push((r.path.clone(), p2(0., 0.), d.base(r) - d.thickness(r))),
            _ => {}
        }
    }
    planes.retain(|k| k.0.iter().any(|p| p.dot(k.1) + k.2 > base + 200.0));
    let st = t.stations();
    let mut cuts = st.clone();
    for s in st.windows(2) {
        let (a, b) = (t.at(s[0]).0, t.at(s[1]).0);
        for k in &planes {
            for i in 0..k.0.len() {
                let (p, q) = (k.0[i], k.0[(i + 1) % k.0.len()]);
                if let Some((x, y)) = line_hit(a, b - a, p, q - p) {
                    if (0.0..=1.0).contains(&x) && (0.0..=1.0).contains(&y) {
                        cuts.push(s[0] + (s[1] - s[0]) * x);
                    }
                }
            }
        }
    }
    cuts.sort_by(f64::total_cmp);
    cuts.dedup_by(|a, b| (*a - *b).abs() < 1.0);
    let height = |s: f64, m: f64| {
        let ((q, _), (c, u)) = (t.at(s), t.at(m));
        // The lowest one above it, measured where the wall is lowest under it.
        planes.iter().filter(|k| contains(&k.0, c)).map(|k| q.dot(k.1) + k.2 - (u.left().dot(k.1) * half).abs() - base).filter(|h| *h > 100.0).fold(f64::MAX, f64::min)
    };
    let mut out: Vec<[f64; 2]> = vec![];
    for c in cuts.windows(2) {
        let m = (c[0] + c[1]) / 2.0;
        for s in [c[0], c[1]] {
            let h = height(s, m);
            let h = if h > 1e6 { own } else { h };
            if out.last().is_none_or(|l| (l[0] - s).abs() > 0.5 || (l[1] - h).abs() > 0.5) {
                out.push([s, h]);
            }
        }
    }
    out
}

/// Brings walls that follow a roof up to date; `height` becomes the mean, so that areas are right.
pub fn settle(d: &mut Doc) {
    let ids: Vec<Id> = d.elems.values().filter(|w| w.cat == "wall" && w.p.get("attach").is_some_and(|v| v.as_bool() != Some(false) && !v.is_null())).map(|w| w.id).collect();
    for id in ids {
        let w = &d.elems[&id];
        let list = tops(d, w);
        let len = d.track(w).len();
        if list.len() < 2 || len < 1.0 {
            continue;
        }
        let mean = list.windows(2).map(|p| (p[1][0] - p[0][0]) * (p[0][1] + p[1][1]) / 2.0).sum::<f64>() / len;
        let round: Vec<[f64; 2]> = list.iter().map(|p| p.map(|v| (v * 100.0).round() / 100.0)).collect();
        let p = &mut d.elems.get_mut(&id).unwrap().p;
        p.insert("tops".into(), serde_json::json!(round));
        p.insert("height".into(), serde_json::json!((mean * 100.0).round() / 100.0));
    }
    // What sits on a roof belongs to the roof it stands on now.
    let moved: Vec<(Id, Id)> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "skylight" | "dormer") && !e.path.is_empty() && seat(d, e).is_none()).filter_map(|e| under(d, e.path[0]).map(|r| (e.id, r))).collect();
    for (id, r) in moved {
        d.elems.get_mut(&id).unwrap().host = Some(r);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn whole(outline: &[P2], slopes: &[f64], cut: Option<f64>) -> Vec<Plane> {
        let k = skeleton(outline, slopes, 0.0, cut);
        let sum: f64 = k.iter().map(|p| area(&p.0)).sum();
        assert!((sum / area(outline) - 1.0).abs() < 1e-3, "{sum} {}", area(outline));
        k
    }
    /// The highest point, and that planes meet without a step wherever no gable stands between.
    fn top(k: &[Plane]) -> f64 {
        k.iter().flat_map(|p| p.0.iter().map(|q| q.dot(p.1) + p.2)).fold(0.0, f64::max)
    }

    #[test]
    fn a_rectangle_has_a_hip_and_a_gable() {
        let r = [p2(0., 0.), p2(10000., 0.), p2(10000., 6000.), p2(0., 6000.)];
        let hip = whole(&r, &[1.0; 4], None);
        assert_eq!(hip.len(), 4);
        assert!((top(&hip) - 3000.).abs() < 1.);
        let gable = whole(&r, &[0.5, 0.0, 0.5, 0.0], None);
        assert_eq!(gable.len(), 2);
        assert!((top(&gable) - 1500.).abs() < 1.);
        // Steeper on one side: the ridge moves over to it.
        let odd = whole(&r, &[1.0, 0.0, 0.5, 0.0], None);
        assert!((top(&odd) - 2000.).abs() < 1.);
        let cut = whole(&r, &[1.0; 4], Some(1000.));
        assert_eq!(cut.len(), 5);
        assert!((area(&cut[4].0) - 8000. * 4000.).abs() < 10. && (top(&cut) - 1000.).abs() < 1.);
        let shed = whole(&r, &[0.1, 0., 0., 0.], None);
        assert!(shed.len() == 1 && (top(&shed) - 600.).abs() < 1.);
    }

    #[test]
    fn outlines_with_wings() {
        let l = [p2(0., 0.), p2(12000., 0.), p2(12000., 5000.), p2(6000., 5000.), p2(6000., 14000.), p2(0., 14000.)];
        let k = whole(&l, &[1.0; 6], None);
        assert_eq!(k.len(), 6);
        assert!((top(&k) - 3000.).abs() < 1., "{}", top(&k));
        // Water runs to the edge of every plane: no point lies higher than its distance from the edge.
        for p in &k {
            for q in &p.0 {
                let near = (0..6).map(|i| project(l[i], l[(i + 1) % 6], *q).0.dist(*q)).fold(f64::MAX, f64::min);
                assert!((q.dot(p.1) + p.2 - near).abs() < 1., "{q:?}");
            }
        }
        let u = [p2(0., 0.), p2(20000., 0.), p2(20000., 12000.), p2(14000., 12000.), p2(14000., 5000.), p2(5000., 5000.), p2(5000., 9000.), p2(0., 9000.)];
        assert_eq!(whole(&u, &[0.7; 8], None).len(), 8);
        let t = [p2(0., 0.), p2(16000., 0.), p2(16000., 6000.), p2(11000., 6000.), p2(11000., 13000.), p2(5000., 13000.), p2(5000., 6000.), p2(0., 6000.)];
        assert_eq!(whole(&t, &[0.7, 0., 0.7, 0.7, 0., 0.7, 0.7, 0.], None).len(), 5);
        let cross: Vec<P2> = [(4., 0.), (8., 0.), (8., 4.), (12., 4.), (12., 8.), (8., 8.), (8., 12.), (4., 12.), (4., 8.), (0., 8.), (0., 4.), (4., 4.)].map(|(x, y)| p2(x * 1000., y * 1000.)).to_vec();
        whole(&cross, &[1.0; 12], None);
        // Skew outlines, and one turned to an odd angle.
        let skew: Vec<P2> = [(0., 0.), (9000., 1200.), (15000., 0.), (14000., 8000.), (8500., 5200.), (7000., 11000.), (-1000., 9000.)].map(|(x, y)| p2(x, y).rotated(0.37)).to_vec();
        whole(&skew, &[0.8, 0.6, 1.1, 0.8, 0.5, 0.9, 0.7], None);
    }

    fn el(cat: &str, ty: &str, path: &[P2], p: serde_json::Value) -> Elem {
        Elem { cat: cat.into(), ty: ty.into(), level: 1, path: path.to_vec(), p: p.as_object().cloned().unwrap(), ..Default::default() }
    }

    #[test]
    fn gables_come_at_the_ends_of_wings() {
        let mut d = Doc::default();
        let l = [p2(0., 0.), p2(12000., 0.), p2(12000., 5000.), p2(6000., 5000.), p2(6000., 14000.), p2(0., 14000.)];
        let id = d.add(el("roof", "r-gable", &l, serde_json::json!({"overhang": 400})));
        assert_eq!(eaves(&d, &d.elems[&id]).iter().filter(|v| **v == 0.0).count(), 2);
        let back: Vec<P2> = l.iter().rev().copied().collect();
        let id2 = d.add(el("roof", "r-gable", &back, serde_json::json!({"overhang": 400})));
        let j = crate::build::Joins::new(&d);
        let v = |i: Id| crate::build::element(&d, &d.elems[&i], &j).volume();
        assert!((v(id) - v(id2)).abs() < v(id) * 1e-6);
        assert!((v(id) / d.thickness(&d.elems[&id]) / area(&offset(&l, 400.)) - 1.).abs() < 1e-3);
    }

    #[test]
    fn skylights_and_dormers_open_the_roof() {
        let mut d = Doc::default();
        let o = [p2(0., 0.), p2(12000., 0.), p2(12000., 9000.), p2(0., 9000.)];
        let r = d.add(el("roof", "r-gable", &o, serde_json::json!({"slope": 40})));
        let vol = |d: &Doc, i: Id| crate::build::element(d, &d.elems[&i], &crate::build::Joins::new(d)).volume();
        let before = vol(&d, r);
        let mut s = el("skylight", "sl-fixed", &[p2(3000., 2000.)], serde_json::json!({"width": 800, "height": 1200}));
        s.host = Some(r);
        let s = d.add(s);
        let hole = area(&cut(&d, &d.elems[&s]).unwrap());
        assert!((hole - 800. * 1200. * 40f64.to_radians().cos()).abs() < 1.);
        assert!((before - vol(&d, r) - hole * d.thickness(&d.elems[&r])).abs() < 1e4, "{}", before - vol(&d, r));
        assert!(vol(&d, s) > 0.0);
        for shape in ["gable", "shed"] {
            let mut k = el("dormer", "dm-gable", &[p2(8000., 1000.)], serde_json::json!({"shape": shape}));
            k.host = Some(r);
            let was = vol(&d, r);
            let k = d.add(k);
            assert!(vol(&d, k) > 1e8 && vol(&d, r) < was - 1e8, "{shape}");
            let (lo, hi) = crate::build::element(&d, &d.elems[&k], &crate::build::Joins::new(&d)).bounds().unwrap();
            assert!(hi[2] < 4500. * 40f64.to_radians().tan() + 1000. && lo[2] > 0., "{shape} {lo:?} {hi:?}");
            d.remove(&[k]);
        }
    }

    #[test]
    fn walls_end_at_the_roof() {
        let mut d = Doc::default();
        let o = [p2(0., 0.), p2(12000., 0.), p2(12000., 8000.), p2(0., 8000.)];
        d.add(el("roof", "r-gable", &o, serde_json::json!({"slope": 45, "offset": 3000})));
        let w = d.add(el("wall", "w-core", &[p2(100., 0.), p2(100., 8000.)], serde_json::json!({"height": 2500, "attach": true})));
        settle(&mut d);
        let h = d.elems[&w].p["height"].as_f64().unwrap();
        assert!((h - 5000.).abs() < 1., "{h}");
        let m = crate::build::element(&d, &d.elems[&w], &crate::build::Joins::new(&d));
        assert!((m.bounds().unwrap().1[2] - 7000.).abs() < 1.);
        assert!((m.volume() - 8000. * 5000. * 200.).abs() < 1e6, "{}", m.volume());
        // Beside the slope the lower face counts.
        let w = d.add(el("wall", "w-core", &[p2(0., 1000.), p2(12000., 1000.)], serde_json::json!({"height": 2500, "attach": true})));
        settle(&mut d);
        assert!((d.elems[&w].p["height"].as_f64().unwrap() - 3900.).abs() < 1.);
    }
}
