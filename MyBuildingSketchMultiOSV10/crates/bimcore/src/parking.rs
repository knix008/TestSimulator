//! Parking stalls along a line, and words as solids.
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;

/// The stalls to the left of a line: outline, and whether it is one of the wide ones for wheelchairs,
/// which come first.
pub fn stalls(d: &Doc, e: &Elem) -> Vec<(Vec<P2>, bool)> {
    if e.path.len() < 2 {
        return vec![];
    }
    let (w, l) = (d.num(e, "width").max(1500.0), d.num(e, "depth").max(2500.0));
    let deg = d.num(e, "angle").clamp(0.0, 90.0);
    let mut wide = d.num(e, "accessible").clamp(0.0, 1000.0) as usize;
    let mut out = vec![];
    for s in e.path.windows(2) {
        let (u, len) = ((s[1] - s[0]).unit(), s[0].dist(s[1]));
        let mut x = 0.0;
        while out.len() < 5000 {
            let width = if wide > 0 { w.max(3300.0) } else { w };
            // Parallel stalls lie lengthwise; slanted ones take more of the line than their width.
            let (step, side) = if deg < 20.0 { (l, u.left() * width) } else { (width / deg.to_radians().sin(), u.rotated(deg.to_radians()) * l) };
            if x + step > len + 1.0 {
                break;
            }
            let p = s[0] + u * x;
            out.push((vec![p, p + u * step, p + u * step + side, p + side], wide > 0));
            wide = wide.saturating_sub(1);
            x += step;
        }
    }
    out
}

/// The painted lines of the stalls.
pub fn solid(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    let z = d.base(e);
    for (p, wide) in stalls(d, e) {
        let mut stripe = |a: P2, b: P2, w: f64| {
            let u = (b - a).unit();
            m.prism(if wide { "pipe-blue" } else { "white" }, &rect(a.lerp(b, 0.5), a.dist(b) + w, w, u.y.atan2(u.x)), z, z + 4.0);
        };
        stripe(p[1], p[2], 100.0);
        stripe(p[3], p[0], 100.0);
        stripe(p[2], p[3], 100.0);
        if wide {
            let c = centroid(&p);
            stripe(c - (p[1] - p[0]) * 0.2, c + (p[1] - p[0]) * 0.2, 160.0);
            stripe(c - (p[2] - p[1]) * 0.12, c + (p[2] - p[1]) * 0.12, 160.0);
        }
    }
    m
}

/// Words as solids. `glyphs`: the outlines of the letters, [{"out": […], "holes": [[…]]}, …], one unit
/// high; the page takes them from the fonts of the system. Without them a plate of that size stands in.
pub fn letters(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    let Some(&c) = e.path.first() else { return m };
    let (h, t) = (d.num(e, "height").clamp(20.0, 20_000.0), d.num(e, "depth").clamp(1.0, 5000.0));
    let given = d.text(e, "material");
    let mat = if given.is_empty() { "steel" } else { given };
    let ring = |v: &serde_json::Value| -> Vec<P2> { serde_json::from_value::<Vec<P2>>(v.clone()).unwrap_or_default().into_iter().filter(|p| p.x.is_finite() && p.y.is_finite()).map(|p| p * h).collect() };
    let glyphs = e.p.get("glyphs").and_then(|v| v.as_array()).filter(|v| !v.is_empty());
    for g in glyphs.into_iter().flatten().take(2000) {
        let holes: Vec<Vec<P2>> = g["holes"].as_array().into_iter().flatten().map(ring).collect();
        m.slab(mat, &ring(&g["out"]), &holes, |_| 0.0, |_| t);
    }
    if m.count() == 0 {
        let n = d.text(e, "text").chars().count().max(1) as f64;
        m.slab(mat, &[p2(0., 0.), p2(n * h * 0.6, 0.), p2(n * h * 0.6, h), p2(0., h)], &[], |_| 0.0, |_| t);
    }
    let (base, rot, flat) = (d.base(e), d.num(e, "rot").to_radians(), d.flag(e, "flat"));
    m.map(|v| {
        let v = if flat { v } else { [v[0], -v[2], v[1]] };
        at(c + p2(v[0], v[1]).rotated(rot), base + v[2])
    });
    m
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn el(ty: &str, cat: &str, path: &[P2], p: serde_json::Value) -> Elem {
        Elem { cat: cat.into(), ty: ty.into(), level: 1, path: path.to_vec(), p: p.as_object().cloned().unwrap(), ..Default::default() }
    }

    #[test]
    fn stalls_fill_a_line() {
        let d = Doc::default();
        let l = [p2(0., 0.), p2(25000., 0.)];
        let n = |ty: &str, p| stalls(&d, &el(ty, "parking", &l, p));
        assert_eq!(n("pk-90", json!({})).len(), 10);
        let s = n("pk-90", json!({"accessible": 2}));
        assert!(s.len() == 9 && s.iter().filter(|s| s.1).count() == 2);
        let s = n("pk-60", json!({}));
        assert!(s.len() == 8 && s.iter().all(|s| (area(&s.0) - 2500. * 5000.).abs() < 1.));
        assert_eq!(n("pk-par", json!({})).len(), 4);
    }

    #[test]
    fn words_stand_upright_with_their_holes() {
        let mut d = Doc::default();
        let o = json!([{"out": [[0, 0], [1, 0], [1, 1], [0, 1]], "holes": [[[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]]]}]);
        let id = d.add(el("lt-steel", "letters", &[p2(0., 0.)], json!({"text": "O", "glyphs": o, "height": 1000, "depth": 100})));
        let m = letters(&d, &d.elems[&id]);
        assert!((m.volume() - 0.75e6 * 100.).abs() < 1., "{}", m.volume());
        let (lo, hi) = m.bounds().unwrap();
        assert!((hi[2] - lo[2] - 1000.).abs() < 1e-6 && (hi[1] - lo[1] - 100.).abs() < 1e-6);
    }
}
