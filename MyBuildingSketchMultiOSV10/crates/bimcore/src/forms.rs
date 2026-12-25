//! Free shapes: extruded, blended, lofted, revolved and swept, as solids or as voids that cut
//! others, and curtain systems that cover the faces of such a shape.
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use serde_json::Value;

fn points(v: Option<&Value>) -> Vec<P2> {
    v.and_then(|v| serde_json::from_value::<Vec<P2>>(v.clone()).ok()).unwrap_or_default().into_iter().filter(|p| p.x.is_finite() && p.y.is_finite()).collect()
}

/// `n` points evenly along a closed outline that starts at its corner nearest to `from`.
fn even(ring: &[P2], n: usize, from: P2) -> Vec<P2> {
    let r = ccw(ring);
    let k = (0..r.len()).min_by(|a, b| r[*a].dist(from).total_cmp(&r[*b].dist(from))).unwrap_or(0);
    let r: Vec<P2> = (0..r.len()).map(|i| r[(i + k) % r.len()]).collect();
    let all = perimeter(&r);
    let mut out = vec![];
    let (mut i, mut gone) = (0, 0.0);
    for j in 0..n {
        let s = all * j as f64 / n as f64;
        while gone + r[i].dist(r[(i + 1) % r.len()]) < s - 1e-9 && i + 1 < r.len() {
            gone += r[i].dist(r[i + 1]);
            i += 1;
        }
        let l = r[i].dist(r[(i + 1) % r.len()]).max(1e-9);
        out.push(r[i].lerp(r[(i + 1) % r.len()], ((s - gone) / l).clamp(0.0, 1.0)));
    }
    out
}

/// The sections of a loft from the bottom up: (height, outline), all with as many points.
/// `rings`: [{z, scale, turn, dx, dy, path}] above the outline; a blend has one.
fn rings(d: &Doc, e: &Elem) -> Vec<(f64, Vec<P2>)> {
    let h = d.num(e, "height").max(10.0);
    let base = ccw(&e.path);
    let c = centroid(&base);
    let n = |v: &Value, k: &str, plain: f64| v[k].as_f64().filter(|x| x.is_finite() && x.abs() < 1e7).unwrap_or(plain);
    let mut list: Vec<Value> = d.val(e, "rings").and_then(Value::as_array).cloned().unwrap_or_default();
    if list.is_empty() {
        list.push(serde_json::json!({"z": h, "scale": d.val(e, "scale").and_then(Value::as_f64).unwrap_or(0.6), "turn": d.num(e, "turn"), "dx": d.num(e, "dx"), "dy": d.num(e, "dy"), "path": d.val(e, "top")}));
    }
    list.sort_by(|a, b| n(a, "z", h).total_cmp(&n(b, "z", h)));
    let own = list.iter().any(|r| points(Some(&r["path"])).len() > 2);
    let count = if own { list.iter().map(|r| points(Some(&r["path"])).len()).fold(base.len(), usize::max).max(24) } else { base.len() };
    let first = if own { even(&base, count, base[0]) } else { base.clone() };
    let mut key = vec![(0.0, 1.0, 0.0, p2(0., 0.), first.clone())];
    for r in &list {
        let p = points(Some(&r["path"]));
        let from = if p.len() > 2 { even(&p, count, base[0]) } else { first.clone() };
        key.push((n(r, "z", h).max(1.0), n(r, "scale", 1.0).max(0.001), n(r, "turn", 0.0), p2(n(r, "dx", 0.0), n(r, "dy", 0.0)), from));
    }
    let place = |k: &(f64, f64, f64, P2, Vec<P2>)| k.4.iter().map(|p| c + (*p - c).rotated(k.2.to_radians()) * k.1 + k.3).collect::<Vec<_>>();
    // Between two sections as many steps as asked for, and enough to make a turn smooth.
    let steps = d.num(e, "steps").round().clamp(0.0, 100.0) as usize;
    let mut out = vec![(0.0, place(&key[0]))];
    for w in key.windows(2) {
        let (a, b) = (&w[0], &w[1]);
        let k = steps.max(((b.2 - a.2).abs() / 7.5).ceil() as usize).max(1);
        for i in 1..=k {
            let t = i as f64 / k as f64;
            let m = |x: f64, y: f64| x + (y - x) * t;
            out.push((m(a.0, b.0), place(&(m(a.0, b.0), m(a.1, b.1), m(a.2, b.2), a.3.lerp(b.3, t), a.4.iter().zip(&b.4).map(|(p, q)| p.lerp(*q, t)).collect()))));
        }
    }
    out
}

/// The solid of a mass or a free form, whether it adds or cuts.
pub fn body(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    let base = d.base(e);
    let mat = Some(d.text(e, "material")).filter(|m| !m.is_empty()).unwrap_or("concrete").to_string();
    match d.text(e, "form") {
        "blend" | "loft" if e.path.len() > 2 => {
            let r = rings(d, e);
            for w in r.windows(2) {
                let ((z0, a), (z1, b)) = (&w[0], &w[1]);
                for i in 0..a.len() {
                    let k = (i + 1) % a.len();
                    m.quad(&mat, at(a[i], base + z0), at(a[k], base + z0), at(b[k], base + z1), at(b[i], base + z1));
                }
            }
            for (ring, z, up) in [(&r[0].1, r[0].0, false), (&r[r.len() - 1].1, r[r.len() - 1].0, true)] {
                for [a, b, c] in triangulate(ring, &[]) {
                    let (b, c) = if up { (b, c) } else { (c, b) };
                    m.tri(&mat, at(a, base + z), at(b, base + z), at(c, base + z));
                }
            }
            m.sharp_edges();
        }
        "revolve" if !e.path.is_empty() => {
            // `profile`: an outline of (distance from the middle, height), turned by `arc` degrees.
            let mut prof: Vec<P2> = points(d.val(e, "profile")).into_iter().map(|p| p2(p.x.max(0.0), p.y)).collect();
            if prof.len() < 3 {
                let (r, h) = (bounds(e.path.iter().copied()).map_or(3000.0, |b| (b.1.x - b.0.x).min(b.1.y - b.0.y) / 2.0), d.num(e, "height"));
                // A dome.
                prof = std::iter::once(p2(0., 0.)).chain((0..=12).map(|i| (i as f64 * 7.5).to_radians()).map(|a| p2(r * a.cos(), h * a.sin()))).collect();
            }
            let prof = ccw(&clean(&prof));
            let c = if e.path.len() > 2 { centroid(&e.path) } else { e.path[0] };
            let arc = d.val(e, "arc").and_then(Value::as_f64).unwrap_or(360.0).clamp(5.0, 360.0);
            let n = (arc / 10.0).ceil() as usize;
            let spin = |p: P2, i: usize| at(c + p2(p.x, 0.0).rotated((d.num(e, "rot") + arc * i as f64 / n as f64).to_radians()), base + p.y);
            for i in 0..n {
                for k in 0..prof.len() {
                    let (p, q) = (prof[k], prof[(k + 1) % prof.len()]);
                    // Looking along the turn the profile runs clockwise, so the faces look outwards this way.
                    m.quad(&mat, spin(p, i), spin(p, i + 1), spin(q, i + 1), spin(q, i));
                }
            }
            if arc < 359.9 {
                for [a, b, c] in triangulate(&prof, &[]) {
                    m.tri(&mat, spin(a, 0), spin(b, 0), spin(c, 0));
                    m.tri(&mat, spin(a, n), spin(c, n), spin(b, n));
                }
            }
            m.sharp_edges();
        }
        "sweep" if e.path.len() > 1 => {
            // A section (`shape`, `width`, `depth`, or `profile`) along the path; `heights` lifts its points.
            let own = points(d.val(e, "profile"));
            let (w, dp) = (d.num(e, "width").max(10.0), d.num(e, "depth").max(10.0));
            let prof = ccw(&if own.len() > 2 { own } else if d.text(e, "shape") == "round" { circle(p2(0., 0.), w / 2.0, 20) } else { rect(p2(0., dp / 2.0), w, dp, 0.0) });
            let up: Vec<f64> = d.val(e, "heights").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
            let way: Vec<V3> = e.path.iter().enumerate().map(|(i, p)| at(*p, base + up.get(i).copied().unwrap_or(0.0))).collect();
            let n = way.len();
            // One frame at each point, mitred between the two pieces that meet there.
            let frames: Vec<Vec<V3>> = (0..n)
                .map(|i| {
                    let (p, q) = (way[i.saturating_sub(1)], way[(i + 1).min(n - 1)]);
                    let a = if i > 0 { norm(sub(way[i], p)) } else { norm(sub(q, way[i])) };
                    let b = if i + 1 < n { norm(sub(q, way[i])) } else { a };
                    let mid = norm([0, 1, 2].map(|k| a[k] + b[k]));
                    let mut right = norm(cross(mid, [0., 0., 1.]));
                    if dot(right, right) < 0.5 {
                        right = [1., 0., 0.];
                    }
                    let grow = 1.0 / dot(mid, b).max(0.25);
                    let upv = cross(right, mid);
                    prof.iter().map(|s| [0, 1, 2].map(|k| way[i][k] + right[k] * s.x * grow + upv[k] * s.y)).collect()
                })
                .collect();
            for w in frames.windows(2) {
                for k in 0..prof.len() {
                    let j = (k + 1) % prof.len();
                    m.quad(&mat, w[0][k], w[1][k], w[1][j], w[0][j]);
                }
            }
            let idx = |p: P2| prof.iter().position(|q| q.dist(p) < 1e-6).unwrap_or(0);
            for t in triangulate(&prof, &[]) {
                let [a, b, c] = t.map(idx);
                m.tri(&mat, frames[0][a], frames[0][b], frames[0][c]);
                m.tri(&mat, frames[n - 1][a], frames[n - 1][c], frames[n - 1][b]);
            }
            m.sharp_edges();
        }
        _ if e.path.len() > 2 => m.slab(&mat, &e.path, &e.holes, |_| base, |_| base + d.num(e, "height")),
        _ => {}
    }
    m
}

/// The flat faces of a solid: normal, distance from the origin, triangles.
pub fn faces(m: &Mesh) -> Vec<(V3, f64, Vec<[V3; 3]>)> {
    let mut out: Vec<(V3, f64, Vec<[V3; 3]>)> = vec![];
    for t in m.all() {
        let n = norm(cross(sub(t[1], t[0]), sub(t[2], t[0])));
        let w = dot(n, t[0]);
        match out.iter_mut().find(|f| dot(f.0, n) > 0.99999 && (f.1 - w).abs() < 2.0) {
            Some(f) => f.2.push(*t),
            None => out.push((n, w, vec![*t])),
        }
    }
    out
}

/// The faces a curtain system may cover: which way each looks, its size in m², and whether it is covered.
pub fn coverable(d: &Doc, e: &Elem) -> Vec<(V3, f64, bool)> {
    let Some(h) = e.host.and_then(|h| d.elems.get(&h)) else { return vec![] };
    let least = d.num(e, "flat").to_radians().cos();
    let only: Vec<usize> = d.val(e, "faces").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
    faces(&under(d, h)).iter().enumerate().map(|(i, (n, _, tris))| {
        let size: f64 = tris.iter().map(|t| { let c = cross(sub(t[1], t[0]), sub(t[2], t[0])); dot(c, c).sqrt() / 2e6 }).sum();
        (*n, size, if only.is_empty() { n[2].abs() <= least } else { only.contains(&i) })
    }).collect()
}
fn under(d: &Doc, h: &Elem) -> Mesh {
    if matches!(h.cat.as_str(), "mass" | "form") { body(d, h) } else { crate::build::element(d, h, &crate::build::Joins::new(d)) }
}

/// Glass and mullions over the faces of the host that are steeper than `flat` degrees from level.
pub fn skin(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    let Some(h) = e.host.and_then(|h| d.elems.get(&h)) else { return m };
    let host = under(d, h);
    let (pw, ph, mu) = (d.num(e, "panel").max(200.0), d.num(e, "row").max(200.0), d.num(e, "mullion").clamp(10.0, 400.0));
    let least = d.num(e, "flat").to_radians().cos();
    let only: Vec<usize> = d.val(e, "faces").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
    let pane = Some(d.text(e, "material")).filter(|m| !m.is_empty()).unwrap_or("glass").to_string();
    let bar = rect(p2(0., 0.), mu, mu * 1.6, 0.0);
    for (i, (n, _, tris)) in faces(&host).iter().enumerate() {
        if if only.is_empty() { n[2].abs() > least } else { !only.contains(&i) } {
            continue;
        }
        let out = |p: V3, by: f64| [0, 1, 2].map(|k| p[k] + n[k] * by);
        for t in tris {
            m.tri(&pane, out(t[0], mu), out(t[1], mu), out(t[2], mu));
            m.tri(&pane, out(t[0], mu - 24.0), out(t[2], mu - 24.0), out(t[1], mu - 24.0));
        }
        // u runs level over the face, v up the slope.
        let u = if n[2].abs() > 0.999 { [1., 0., 0.] } else { norm(cross([0., 0., 1.], *n)) };
        let v = cross(*n, u);
        let mut put = |a: V3, b: V3| {
            let l = sub(b, a);
            if dot(l, l) > 100.0 {
                m.sweep("aluminium", &bar, out(a, mu * 0.6), out(b, mu * 0.6));
            }
        };
        for (axis, along, step) in [(u, v, pw), (v, u, ph)] {
            let all = tris.iter().flatten().map(|p| dot(*p, axis));
            let (lo, hi) = all.fold((f64::MAX, f64::MIN), |r, x| (r.0.min(x), r.1.max(x)));
            let k = ((hi - lo) / step).round().clamp(1.0, 400.0) as usize;
            for j in 1..k {
                let c = lo + (hi - lo) * j as f64 / k as f64;
                // The pieces of this line inside the face, joined where triangles meet.
                let mut on: Vec<(f64, f64, V3, V3)> = vec![];
                for t in tris {
                    let s = t.map(|p| dot(p, axis) - c);
                    let hit: Vec<V3> = (0..3).filter(|q| (s[*q] > 0.0) != (s[(q + 1) % 3] > 0.0)).map(|q| { let r = s[q] / (s[q] - s[(q + 1) % 3]); [0, 1, 2].map(|x| t[q][x] + (t[(q + 1) % 3][x] - t[q][x]) * r) }).collect();
                    if let [a, b] = hit[..] {
                        let (x, y) = (dot(a, along), dot(b, along));
                        on.push(if x < y { (x, y, a, b) } else { (y, x, b, a) });
                    }
                }
                on.sort_by(|a, b| a.0.total_cmp(&b.0));
                let mut run: Option<(f64, f64, V3, V3)> = None;
                for s in on {
                    run = match run {
                        Some(r) if s.0 < r.1 + 1.0 => Some(if s.1 > r.1 { (r.0, s.1, r.2, s.3) } else { r }),
                        Some(r) => { put(r.2, r.3); Some(s) }
                        None => Some(s),
                    };
                }
                if let Some(r) = run {
                    put(r.2, r.3);
                }
            }
        }
        let mut one = Mesh::default();
        tris.iter().for_each(|t| one.tri("x", t[0], t[1], t[2]));
        one.sharp_edges();
        one.edges.iter().for_each(|e| put(e[0], e[1]));
    }
    m
}

/// Triangles over an outline that go through extra points, for floors shaped by heights.
/// `points`: [[x, y, higher by], …]; one at a corner lifts that corner.
pub fn shaped(outer: &[P2], holes: &[Vec<P2>], points: &[V3]) -> Vec<[V3; 3]> {
    let near = |p: P2| points.iter().find(|q| p2(q[0], q[1]).dist(p) < 5.0).map_or(0.0, |q| q[2]);
    let mut tris: Vec<[P2; 3]> = triangulate(outer, holes);
    let corner = |p: P2| outer.iter().chain(holes.iter().flatten()).any(|q| q.dist(p) < 5.0);
    for q in points.iter().map(|q| p2(q[0], q[1])).filter(|q| !corner(*q)) {
        let inside = |t: &[P2; 3]| (0..3).all(|i| (t[(i + 1) % 3] - t[i]).cross(q - t[i]) > 1e-6);
        if let Some(i) = tris.iter().position(inside) {
            let [a, b, c] = tris.swap_remove(i);
            tris.extend([[a, b, q], [b, c, q], [c, a, q]]);
        }
    }
    // Turn long edges round until the net is as even as it can be.
    for _ in 0..20 {
        let mut done = true;
        for i in 0..tris.len() {
            for j in i + 1..tris.len() {
                let (s, t) = (tris[i], tris[j]);
                let Some((k, l)) = (0..3).flat_map(|k| (0..3).map(move |l| (k, l))).find(|(k, l)| s[*k].dist(t[(l + 1) % 3]) < 1e-6 && s[(k + 1) % 3].dist(t[*l]) < 1e-6) else { continue };
                let (a, b, c, e) = (s[k], s[(k + 1) % 3], s[(k + 2) % 3], t[(l + 2) % 3]);
                let ang = |p: P2, q: P2, r: P2| { let (x, y) = (q - p, r - p); x.cross(y).abs().atan2(x.dot(y)) };
                let convex = (e - a).cross(c - a) > 1e-6 && (b - e).cross(c - e) > 1e-6;
                if convex && ang(c, a, b) + ang(e, a, b) > std::f64::consts::PI + 1e-9 {
                    (tris[i], tris[j]) = ([c, a, e], [c, e, b]);
                    done = false;
                }
            }
        }
        if done {
            break;
        }
    }
    tris.into_iter().map(|t| t.map(|p| at(p, near(p)))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn form(d: &mut Doc, cat: &str, path: Vec<P2>, p: Value) -> Id {
        d.add(Elem { cat: cat.into(), ty: if cat == "mass" { "m-mass" } else { "fm-form" }.into(), level: 1, path, p: p.as_object().unwrap().clone(), ..Default::default() })
    }

    #[test]
    fn free_forms_have_their_volume() {
        let mut d = Doc::default();
        let sq = rect(p2(0., 0.), 1000., 1000., 0.);
        let vol = |d: &Doc, i: Id| body(d, &d.elems[&i]).volume() / 1e9;
        // A cut pyramid: (1 + 0.25 + 0.5) / 3.
        let i = form(&mut d, "form", sq.clone(), json!({"form": "blend", "scale": 0.5, "height": 1000}));
        assert!((vol(&d, i) - 1.75 / 3.).abs() < 1e-6, "{}", vol(&d, i));
        let i = form(&mut d, "form", sq.clone(), json!({"form": "loft", "rings": [{"z": 500, "scale": 1.0}, {"z": 1000, "scale": 0.5}]}));
        assert!((vol(&d, i) - 0.5 - 1.75 / 6.).abs() < 1e-6);
        // A square that becomes a circle, and a tower that turns.
        let ring: Vec<_> = circle(p2(0., 0.), 500., 32).iter().map(|p| json!([p.x, p.y])).collect();
        let i = form(&mut d, "form", sq.clone(), json!({"form": "blend", "height": 1000, "rings": [{"z": 1000, "path": ring}]}));
        assert!(vol(&d, i) > 0.8 && vol(&d, i) < 1.0, "{}", vol(&d, i));
        let i = form(&mut d, "form", sq.clone(), json!({"form": "blend", "height": 1000, "scale": 1.0, "turn": 90}));
        assert!(vol(&d, i) > 0.9 && vol(&d, i) < 1.01, "{}", vol(&d, i));
        // A ring (Pappus): area × way of its middle.
        let i = form(&mut d, "form", sq.clone(), json!({"form": "revolve", "profile": [[400, 0], [600, 0], [600, 300], [400, 300]]}));
        let want = 0.2 * 0.3 * std::f64::consts::TAU * 0.5;
        assert!((vol(&d, i) / want - 1.).abs() < 0.01, "{} {want}", vol(&d, i));
        let i = form(&mut d, "form", sq.clone(), json!({"form": "revolve", "arc": 90, "profile": [[400, 0], [600, 0], [600, 300], [400, 300]]}));
        assert!((vol(&d, i) / want * 4. - 1.).abs() < 0.01);
        let i = form(&mut d, "form", vec![p2(0., 0.), p2(3000., 0.), p2(3000., 2000.)], json!({"form": "sweep", "width": 200, "depth": 100}));
        assert!((vol(&d, i) - 5. * 0.02).abs() < 1e-6, "{}", vol(&d, i));
    }

    #[test]
    fn a_skin_covers_sloping_faces() {
        let mut d = Doc::default();
        let i = form(&mut d, "mass", rect(p2(0., 0.), 12000., 12000., 0.), json!({"form": "blend", "scale": 0.5, "height": 9000}));
        let s = d.add(Elem { cat: "skin".into(), ty: "sk-glass".into(), level: 1, host: Some(i), ..Default::default() });
        let m = skin(&d, &d.elems[&s]);
        // Four faces of a trapezium each: (12 + 6) / 2 × slant height.
        let glass: f64 = m.tris["glass"].iter().map(|t| { let c = cross(sub(t[1], t[0]), sub(t[2], t[0])); dot(c, c).sqrt() / 2e6 }).sum::<f64>() / 2.;
        assert!((glass - 4. * 9. * (81f64 + 9.).sqrt()).abs() < 0.1, "{glass}");
        assert!(m.tris["aluminium"].len() > 500);
    }

    #[test]
    fn floors_take_heights() {
        let sq = rect(p2(0., 0.), 1000., 1000., 0.);
        let t = shaped(&sq, &[], &[[0., 0., -100.]]);
        // Only that corner is lower, and the net still covers the floor.
        assert_eq!(t.len(), 2);
        assert!(t.iter().flatten().all(|p| (p[2] < 0.) == (p[0] < 1. && p[1] < 1. && p[0].abs() < 1. && p[1].abs() < 1.)) || t.iter().flatten().all(|p| p[2] == 0.));
        let flat: f64 = shaped(&sq, &[rect(p2(200., 200.), 100., 100., 0.)], &[[0., 0., 10.], [-300., 100., 5.], [-500., -500., 30.]]).iter().map(|t| area(&t.map(|p| p2(p[0], p[1])))).sum();
        assert!((flat - 990_000.).abs() < 1.);
    }
}
