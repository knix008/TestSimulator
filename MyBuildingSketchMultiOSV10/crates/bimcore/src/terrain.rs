//! Ground: heights between measured points, graded where buildings and yards need it level.
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use serde_json::Value;

/// A net of heights over the outline. `points`: [[x, y, z], …]; `pads`: [{path, z}, …] are level,
/// and the ground beside them rises or falls no steeper than 1 : `batter`.
pub struct Ground {
    points: Vec<V3>,
    pads: Vec<(Vec<P2>, f64)>,
    batter: f64,
    lo: P2,
    step: f64,
    n: (usize, usize),
}

impl Ground {
    pub fn new(d: &Doc, e: &Elem, graded: bool) -> Ground {
        let points = d.val(e, "points").and_then(|v| serde_json::from_value::<Vec<V3>>(v.clone()).ok()).unwrap_or_default().into_iter().filter(|p| p.iter().all(|v| v.is_finite())).collect();
        let pads = if graded { e.p.get("pads").and_then(Value::as_array).map(|a| a.iter().filter_map(|p| Some((serde_json::from_value::<Vec<P2>>(p["path"].clone()).ok()?, p["z"].as_f64()?))).filter(|p| p.0.len() > 2).collect()).unwrap_or_default() } else { vec![] };
        let (lo, hi) = bounds(e.path.iter().copied()).unwrap_or_default();
        // At most some 90 × 90 cells.
        let step = d.num(e, "step").max(200.0).max((hi.x - lo.x).max(hi.y - lo.y) / 90.0);
        Ground { points, pads, batter: d.num(e, "batter").max(0.1), lo, step, n: (((hi.x - lo.x) / step).ceil() as usize, ((hi.y - lo.y) / step).ceil() as usize) }
    }
    pub fn height(&self, p: P2) -> f64 {
        let (mut sum, mut all) = (0.0, 0.0);
        for q in &self.points {
            let l = p2(q[0], q[1]).dist(p);
            if l < 1.0 {
                (sum, all) = (q[2], 1.0);
                break;
            }
            let w = 1.0 / (l * l * l);
            sum += q[2] * w;
            all += w;
        }
        let mut z = if all > 0.0 { sum / all } else { 0.0 };
        for (path, level) in &self.pads {
            if contains(path, p) {
                return *level;
            }
            let far = (0..path.len()).map(|i| project(path[i], path[(i + 1) % path.len()], p).0.dist(p)).fold(f64::MAX, f64::min);
            z = z.clamp(level - far / self.batter, level + far / self.batter);
        }
        z
    }
    /// The triangles of the net inside the outline.
    fn pieces(&self, outline: &[P2]) -> Vec<Vec<V3>> {
        let node = |i: usize, j: usize| {
            let p = self.lo + p2(i as f64, j as f64) * self.step;
            at(p, self.height(p))
        };
        let row = |j: usize| (0..=self.n.0).map(|i| node(i, j)).collect::<Vec<_>>();
        let (mut out, mut below) = (vec![], row(0));
        for j in 0..self.n.1 {
            let above = row(j + 1);
            for i in 0..self.n.0 {
                for t in [[below[i], below[i + 1], above[i + 1]], [below[i], above[i + 1], above[i]]] {
                    let flat = t.map(|p| p2(p[0], p[1]));
                    let n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
                    let part = clip_convex(outline, &flat);
                    if part.len() > 2 {
                        out.push(part.iter().map(|p| at(*p, t[0][2] - (n[0] * (p.x - t[0][0]) + n[1] * (p.y - t[0][1])) / n[2])).collect());
                    }
                }
            }
            below = above;
        }
        out
    }
}

pub fn solid(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    if e.path.len() < 3 {
        return m;
    }
    let g = Ground::new(d, e, true);
    let mat = if d.text(e, "material").is_empty() { "grass" } else { d.text(e, "material") };
    let up = d.base(e);
    let pieces = g.pieces(&e.path);
    let floor = up + pieces.iter().flatten().map(|p| p[2]).fold(0.0, f64::min) - d.num(e, "base").max(100.0);
    let ring = clean(&e.path);
    for poly in pieces {
        let poly: Vec<V3> = poly.iter().map(|p| [p[0], p[1], p[2] + up]).collect();
        for i in 1..poly.len() - 1 {
            m.tri(mat, poly[0], poly[i], poly[i + 1]);
            let low = |p: V3| [p[0], p[1], floor];
            m.tri("screed", low(poly[0]), low(poly[i + 1]), low(poly[i]));
        }
        for i in 0..poly.len() {
            let (a, b) = (poly[i], poly[(i + 1) % poly.len()]);
            let on = (0..ring.len()).any(|k| [a, b].iter().all(|p| project(ring[k], ring[(k + 1) % ring.len()], p2(p[0], p[1])).0.dist(p2(p[0], p[1])) < 0.5));
            if on {
                m.quad("screed", [a[0], a[1], floor], [b[0], b[1], floor], b, a);
                m.edge(a, b);
            }
        }
    }
    m
}

/// Contour lines every `every` mm of height.
pub fn contours(d: &Doc, e: &Elem, every: f64) -> Vec<(f64, P2, P2)> {
    let every = every.max(50.0);
    let mut out = vec![];
    for t in Ground::new(d, e, true).pieces(&e.path) {
        let (lo, hi) = t.iter().fold((f64::MAX, f64::MIN), |r, p| (r.0.min(p[2]), r.1.max(p[2])));
        let mut z = (lo / every).ceil() * every;
        while z < hi {
            let hit: Vec<P2> = (0..t.len())
                .filter_map(|i| {
                    let (a, b) = (t[i], t[(i + 1) % t.len()]);
                    ((a[2] > z) != (b[2] > z)).then(|| p2(a[0], a[1]).lerp(p2(b[0], b[1]), (z - a[2]) / (b[2] - a[2])))
                })
                .collect();
            if let [p, q] = hit[..] {
                out.push((z, p, q));
            }
            z += every;
        }
    }
    out
}

/// Earth to be dug away and to be filled in (m³) by the grading.
pub fn earthwork(d: &Doc, e: &Elem) -> (f64, f64) {
    let (was, now) = (Ground::new(d, e, false), Ground::new(d, e, true));
    let (mut cut, mut fill) = (0.0, 0.0);
    let step = now.step / 2.0;
    for i in 0..now.n.0 * 2 {
        for j in 0..now.n.1 * 2 {
            let p = now.lo + p2(i as f64 + 0.5, j as f64 + 0.5) * step;
            if contains(&e.path, p) {
                let by = (now.height(p) - was.height(p)) * step * step / 1e9;
                if by > 0.0 { fill += by } else { cut -= by }
            }
        }
    }
    (cut, fill)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn terrain_is_graded() {
        let mut d = Doc::default();
        let e = Elem { cat: "terrain".into(), ty: "tn-ground".into(), level: 1, path: vec![p2(0., 0.), p2(40000., 0.), p2(40000., 30000.), p2(15000., 30000.), p2(0., 15000.)], p: json!({"points": [[0, 0, 0], [40000, 0, 0], [0, 30000, 6000], [40000, 30000, 6000]]}).as_object().unwrap().clone(), ..Default::default() };
        let id = d.add(e);
        let m = solid(&d, &d.elems[&id]);
        assert!(m.volume() > 0.0);
        // Closed: every edge is used once in each direction, so the volume does not depend on the place.
        let v = m.volume();
        let mut far = m.clone();
        far.map(|p| [p[0] + 5e4, p[1] - 3e4, p[2] + 1e4]);
        assert!((far.volume() / v - 1.0).abs() < 1e-3, "{} {v}", far.volume());
        assert!(!contours(&d, &d.elems[&id], 500.).is_empty());
        assert_eq!(earthwork(&d, &d.elems[&id]), (0.0, 0.0));
        let pad = rect(p2(20000., 15000.), 12000., 10000., 0.);
        d.elems.get_mut(&id).unwrap().p.insert("pads".into(), json!([{"path": pad, "z": 2500}]));
        let g = Ground::new(&d, &d.elems[&id], true);
        assert_eq!(g.height(p2(20000., 15000.)), 2500.0);
        assert!((g.height(p2(20000., 21500.)) - 2500.0).abs() <= 1000.1);
        let (cut, fill) = earthwork(&d, &d.elems[&id]);
        assert!(cut > 1.0 && fill > 1.0, "{cut} {fill}");
    }
}
