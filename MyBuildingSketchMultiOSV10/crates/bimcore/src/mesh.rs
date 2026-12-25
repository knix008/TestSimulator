//! Solids as triangles grouped by material, with the edges that are drawn as lines.
use crate::geom::*;
use std::collections::BTreeMap;

pub type V3 = [f64; 3];

pub fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
pub fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub fn norm(a: V3) -> V3 {
    let l = dot(a, a).sqrt();
    if l < EPS { [0.0; 3] } else { [a[0] / l, a[1] / l, a[2] / l] }
}
pub fn at(p: P2, z: f64) -> V3 {
    [p.x, p.y, z]
}

#[derive(Clone, Debug, Default)]
pub struct Mesh {
    /// Material id → triangles.
    pub tris: BTreeMap<String, Vec<[V3; 3]>>,
    pub edges: Vec<[V3; 2]>,
}

impl Mesh {
    pub fn tri(&mut self, m: &str, a: V3, b: V3, c: V3) {
        let n = cross(sub(b, a), sub(c, a));
        if dot(n, n) > 1e-9 {
            match self.tris.get_mut(m) {
                Some(v) => v.push([a, b, c]),
                None => {
                    self.tris.insert(m.to_string(), vec![[a, b, c]]);
                }
            }
        }
    }
    pub fn quad(&mut self, m: &str, a: V3, b: V3, c: V3, d: V3) {
        self.tri(m, a, b, c);
        self.tri(m, a, c, d);
    }
    pub fn edge(&mut self, a: V3, b: V3) {
        self.edges.push([a, b]);
    }
    pub fn count(&self) -> usize {
        self.tris.values().map(Vec::len).sum()
    }
    pub fn all(&self) -> impl Iterator<Item = &[V3; 3]> {
        self.tris.values().flatten()
    }
    pub fn add(&mut self, o: Mesh) {
        for (m, t) in o.tris {
            self.tris.entry(m).or_default().extend(t);
        }
        self.edges.extend(o.edges);
    }
    /// Every point through `f`, which must keep the handedness.
    pub fn map(&mut self, f: impl Fn(V3) -> V3) {
        for t in self.tris.values_mut().flatten() {
            *t = t.map(&f);
        }
        for e in &mut self.edges {
            *e = e.map(&f);
        }
    }
    pub fn bounds(&self) -> Option<(V3, V3)> {
        let mut b: Option<(V3, V3)> = None;
        for p in self.all().flatten() {
            let (lo, hi) = b.get_or_insert((*p, *p));
            for k in 0..3 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
            }
        }
        b
    }
    /// The volume inside a closed mesh.
    pub fn volume(&self) -> f64 {
        self.all().map(|t| dot(t[0], cross(t[1], t[2])) / 6.0).sum()
    }

    /// A solid between two height functions over a polygon with holes. Both must be planar over it.
    pub fn slab(&mut self, m: &str, outer: &[P2], holes: &[Vec<P2>], bottom: impl Fn(P2) -> f64, top: impl Fn(P2) -> f64) {
        let outer = ccw(&clean(outer));
        if outer.len() < 3 {
            return;
        }
        for [a, b, c] in triangulate(&outer, holes) {
            self.tri(m, at(a, top(a)), at(b, top(b)), at(c, top(c)));
            self.tri(m, at(a, bottom(a)), at(c, bottom(c)), at(b, bottom(b)));
        }
        let mut side = |ring: &[P2]| {
            for i in 0..ring.len() {
                let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
                self.quad(m, at(a, bottom(a)), at(b, bottom(b)), at(b, top(b)), at(a, top(a)));
                self.edge(at(a, bottom(a)), at(b, bottom(b)));
                self.edge(at(a, top(a)), at(b, top(b)));
                self.edge(at(a, bottom(a)), at(a, top(a)));
            }
        };
        side(&outer);
        for h in holes.iter().filter(|h| h.len() > 2 && area(h) > 1.0) {
            let mut h = ccw(h);
            h.reverse();
            side(&h);
        }
    }

    /// Edges where faces meet at an angle, for solids that came as bare triangles.
    pub fn sharp_edges(&mut self) {
        let k = |p: V3| p.map(|v| (v * 10.0).round() as i64);
        let mut seen: std::collections::HashMap<_, (V3, V3, V3, bool)> = Default::default();
        for t in self.tris.values().flatten() {
            let n = norm(cross(sub(t[1], t[0]), sub(t[2], t[0])));
            for i in 0..3 {
                let (a, b) = (t[i], t[(i + 1) % 3]);
                let id = if k(a) < k(b) { (k(a), k(b)) } else { (k(b), k(a)) };
                seen.entry(id).and_modify(|e| e.3 = dot(e.2, n) > 0.95).or_insert((a, b, n, false));
            }
        }
        self.edges.extend(seen.into_values().filter(|e| !e.3).map(|e| [e.0, e.1]));
    }

    pub fn prism(&mut self, m: &str, poly: &[P2], z0: f64, z1: f64) {
        self.slab(m, poly, &[], |_| z0, |_| z1);
    }

    /// A box standing at `c` (middle of its base).
    pub fn block(&mut self, m: &str, c: P2, size: V3, z: f64, angle: f64) {
        self.prism(m, &rect(c, size[0], size[1], angle), z, z + size[2]);
    }

    /// A profile (x to the right, y up) swept straight from a to b.
    pub fn sweep(&mut self, m: &str, profile: &[P2], a: V3, b: V3) {
        let d = norm(sub(b, a));
        let mut right = norm(cross(d, [0.0, 0.0, 1.0]));
        if dot(right, right) < 0.5 {
            right = [1.0, 0.0, 0.0];
        }
        let up = cross(right, d);
        let place = |o: V3, p: P2| [0, 1, 2].map(|k| o[k] + right[k] * p.x + up[k] * p.y);
        let prof = ccw(profile);
        for [p, q, r] in triangulate(&prof, &[]) {
            self.tri(m, place(a, p), place(a, q), place(a, r));
            self.tri(m, place(b, p), place(b, r), place(b, q));
        }
        let round = prof.len() > 8;
        for i in 0..prof.len() {
            let (p, q) = (prof[i], prof[(i + 1) % prof.len()]);
            self.quad(m, place(a, p), place(b, p), place(b, q), place(a, q));
            self.edge(place(a, p), place(a, q));
            self.edge(place(b, p), place(b, q));
            if !round {
                self.edge(place(a, p), place(b, p));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solids_are_closed_and_face_outwards() {
        let mut m = Mesh::default();
        m.slab("a", &rect(p2(0., 0.), 100., 100., 0.2), &[rect(p2(0., 0.), 20., 20., 0.)], |_| 0., |_| 10.);
        assert!((m.volume() - 96000.).abs() < 1e-3, "{}", m.volume());
        for (a, b) in [([0., 0., 0.], [100., 0., 0.]), ([0., 0., 0.], [0., 0., 100.]), ([5., 5., 5.], [65., 85., 5.])] {
            let mut m = Mesh::default();
            m.sweep("a", &rect(p2(0., 0.), 10., 20., 0.), a, b);
            assert!((m.volume() - 20000.).abs() < 1e-3, "{}", m.volume());
        }
    }
}
