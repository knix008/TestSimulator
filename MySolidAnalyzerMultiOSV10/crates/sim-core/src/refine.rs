//! Local refinement of the tetrahedral mesh: longest-edge bisection (Rivara) wherever the elements are
//! larger than a size field asks. The field comes from sizing controls on faces and edges (picked by the
//! user) and from balls around elements an error estimate marked (adaptive refinement). Every split
//! bisects an edge in all the elements sharing it, so the mesh stays conforming (air included); an
//! edge is only split once it is the longest of each of them, which keeps the elements' shapes
//! bounded. A new node on a body's surface goes onto it: onto its face, or onto the edge where two faces
//! meet.
use crate::geom::{dot, norm, sub, Solid, V3, NO_PATCH};
use crate::mesh::{boundary, onto_patch, volume, BodyMesh, Mesh, NONE};
use std::collections::HashMap;

/// Where the elements should be smaller (sizes in model units).
#[derive(Clone, Debug)]
pub enum SizeSource {
    /// A face: a geometric patch of a body (the body's index among the meshed solids).
    Patch { body: u32, patch: u32, size: f64 },
    /// An edge: where two patches of a body meet.
    Edge { body: u32, patches: [u32; 2], size: f64 },
    /// A ball around a point (adaptive refinement).
    Ball { center: V3, radius: f64, size: f64 },
}

impl SizeSource {
    pub fn size(&self) -> f64 { match self { SizeSource::Patch { size, .. } | SizeSource::Edge { size, .. } | SizeSource::Ball { size, .. } => *size } }
}

/// How fast the size grows away from a source (size per unit distance).
pub const GRADE: f64 = 0.5;

/// The element size wanted at a point: the smallest over the sources of their size plus GRADE times the
/// distance to them, never above the mesh size `h`.
pub struct SizeField<'a> {
    pub sources: &'a [SizeSource],
    pub bodies: &'a [BodyMesh<'a>],
    pub h: f64,
    /// The balls by grid cell (cells of size h): an error estimate gives thousands of them.
    balls: HashMap<(i64, i64, i64), Vec<u32>>,
}

impl<'a> SizeField<'a> {
    pub fn new(sources: &'a [SizeSource], bodies: &'a [BodyMesh<'a>], h: f64) -> SizeField<'a> {
        let mut balls: HashMap<(i64, i64, i64), Vec<u32>> = HashMap::new();
        for (i, s) in sources.iter().enumerate() {
            if let SizeSource::Ball { center, radius, size } = *s {
                // Every cell the ball can still matter in: its radius plus how far its size takes to grow to h.
                let r = radius + ((h - size) / GRADE).max(0.0);
                let lo = [0, 1, 2].map(|k| ((center[k] - r) / h).floor() as i64);
                let hi = [0, 1, 2].map(|k| ((center[k] + r) / h).floor() as i64);
                for a in lo[0]..=hi[0] { for b in lo[1]..=hi[1] { for c in lo[2]..=hi[2] { balls.entry((a, b, c)).or_default().push(i as u32); } } }
            }
        }
        SizeField { sources, bodies, h, balls }
    }

    pub fn at(&self, p: V3) -> f64 {
        let mut best = self.h;
        let key = ((p[0] / self.h).floor() as i64, (p[1] / self.h).floor() as i64, (p[2] / self.h).floor() as i64);
        for &i in self.balls.get(&key).map(|v| v.as_slice()).unwrap_or(&[]) {
            if let SizeSource::Ball { center, radius, size } = self.sources[i as usize] {
                if size >= best { continue; }
                let d = (norm(sub(p, center)) - radius).max(0.0);
                best = best.min(size + GRADE * d);
            }
        }
        for s in self.sources {
            if matches!(s, SizeSource::Ball { .. }) { continue; }
            let size = s.size();
            if !(size > 0.0) || size >= best { continue; }
            // Farther than this from the source it no longer matters.
            let reach = (best - size) / GRADE;
            let d = match *s {
                SizeSource::Ball { .. } => continue,
                SizeSource::Patch { body, patch, .. } => match self.solid(body) { Some(solid) => patch_distance(solid, p, patch, reach, self.h), None => continue },
                SizeSource::Edge { body, patches, .. } => match self.solid(body) { Some(solid) => edge_distance(solid, p, patches, reach, self.h), None => continue },
            };
            if d < reach { best = best.min(size + GRADE * d); }
        }
        best
    }

    fn solid(&self, body: u32) -> Option<&Solid> { self.bodies.get(body as usize).map(|b| b.solid) }
}

/// Distance from p to a body's face (its patch), or infinity when p is not near it.
fn patch_distance(solid: &Solid, p: V3, patch: u32, reach: f64, h: f64) -> f64 {
    let d0 = solid.sdf(p).abs();
    if d0 > reach { return f64::INFINITY; }
    let tol = 1e-3 * h;
    // The nearest point of the face's own surface, when it is on the body (not on the surface's
    // continuation beyond the face).
    if let Some(q) = onto_patch(solid, p, patch, h * 1e-4) {
        if solid.sdf(q).abs() < tol && solid.patch(q) == patch { return norm(sub(p, q)); }
    }
    let q = solid.project(p, h * 1e-4);
    if solid.patch(q) == patch { norm(sub(p, q)) } else { f64::INFINITY }
}

/// Distance from p to the edge where two patches meet on the body, or infinity.
fn edge_distance(solid: &Solid, p: V3, patches: [u32; 2], reach: f64, h: f64) -> f64 {
    if solid.sdf(p).abs() > reach { return f64::INFINITY; }
    let Some(m) = solid.meet_patches(p, &patches, reach.max(h)) else { return f64::INFINITY };
    if solid.sdf(m).abs() > 1e-3 * h { return f64::INFINITY; }
    norm(sub(p, m))
}

const TET_EDGES: [(usize, usize); 6] = [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)];
const TET_FACES: [[usize; 3]; 4] = [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]];

fn ekey(a: u32, b: u32) -> (u32, u32) { (a.min(b), a.max(b)) }
fn fkey(a: u32, b: u32, c: u32) -> [u32; 3] { let mut k = [a, b, c]; k.sort_unstable(); k }

/// The size of an element: the edge of the regular tetrahedron of its volume (a grid cell of size h
/// gives tetrahedra of 1.12 h; each bisection divides it by 2^(1/3)). Its longest edge would not do:
/// that is a grid cell's diagonal, √3 h.
pub fn tet_size(p: [V3; 4]) -> f64 { (6.0 * std::f64::consts::SQRT_2 * volume(p[0], p[1], p[2], p[3]).abs()).cbrt() }

fn tet_quality(p: [V3; 4]) -> f64 {
    let v = volume(p[0], p[1], p[2], p[3]);
    let mut sum = 0.0;
    for (i, j) in TET_EDGES { let d = sub(p[i], p[j]); sum += dot(d, d); }
    if v <= 0.0 || sum <= 0.0 { -1.0 } else { 12.0 * (3.0 * v).powf(2.0 / 3.0) / sum }
}

struct Work<'m, 'b> {
    mesh: &'m mut Mesh,
    hloc: &'m mut Vec<f64>,
    node_grid: &'m mut Vec<u32>,
    bodies: &'b [BodyMesh<'b>],
    air: u32,
    edges: HashMap<(u32, u32), Vec<u32>>,
    faces: HashMap<[u32; 3], Vec<u32>>,
}

impl<'m, 'b> Work<'m, 'b> {
    fn len(&self, e: (u32, u32)) -> f64 { norm(sub(self.mesh.nodes[e.0 as usize], self.mesh.nodes[e.1 as usize])) }

    /// Order of edges by length, ties broken by node numbers (a strict order: no cycles in Rivara's recursion).
    fn longer(&self, a: (u32, u32), b: (u32, u32)) -> bool {
        let (la, lb) = (self.len(a), self.len(b));
        if (la - lb).abs() > 1e-12 * la.max(lb) { la > lb } else { a > b }
    }

    fn longest(&self, t: [u32; 4]) -> (u32, u32) {
        let mut best = ekey(t[0], t[1]);
        for (i, j) in TET_EDGES { let e = ekey(t[i], t[j]); if self.longer(e, best) { best = e; } }
        best
    }

    fn add_tet(&mut self, e: u32) {
        let t = self.mesh.tets[e as usize];
        for (i, j) in TET_EDGES { self.edges.entry(ekey(t[i], t[j])).or_default().push(e); }
        for f in TET_FACES { self.faces.entry(fkey(t[f[0]], t[f[1]], t[f[2]])).or_default().push(e); }
    }

    fn remove_tet(&mut self, e: u32) {
        let t = self.mesh.tets[e as usize];
        for (i, j) in TET_EDGES {
            let k = ekey(t[i], t[j]);
            if let Some(v) = self.edges.get_mut(&k) { v.retain(|&x| x != e); if v.is_empty() { self.edges.remove(&k); } }
        }
        for f in TET_FACES {
            let k = fkey(t[f[0]], t[f[1]], t[f[2]]);
            if let Some(v) = self.faces.get_mut(&k) { v.retain(|&x| x != e); if v.is_empty() { self.faces.remove(&k); } }
        }
    }

    /// The body whose surface an edge lies on (an element of it has a face with the edge that is on the
    /// outside or against another region): the lowest such body; None for an inner edge.
    fn surface_body(&self, e: (u32, u32), tets: &[u32]) -> Option<u32> {
        let mut best: Option<u32> = None;
        for &t in tets {
            let r = self.mesh.region[t as usize];
            if r == self.air || r as usize >= self.bodies.len() { continue; }
            let n = self.mesh.tets[t as usize];
            for f in TET_FACES {
                let v = [n[f[0]], n[f[1]], n[f[2]]];
                if !(v.contains(&e.0) && v.contains(&e.1)) { continue; }
                let owners = self.faces.get(&fkey(v[0], v[1], v[2])).map(|x| x.as_slice()).unwrap_or(&[]);
                let outer = owners.len() == 1 || owners.iter().any(|&o| self.mesh.region[o as usize] != r);
                if outer && best.map_or(true, |b| r < b) { best = Some(r); }
            }
        }
        best
    }

    /// Where the new node of a surface edge goes: onto the face both ends are on, onto the edge both
    /// ends lie along, else onto the nearest surface.
    fn surface_point(&self, body: u32, a: V3, b: V3, mid: V3) -> Option<V3> {
        let solid = self.bodies[body as usize].solid;
        let len = norm(sub(a, b));
        let tol = 1e-3 * len.max(1e-12);
        if solid.sdf(a).abs() > tol || solid.sdf(b).abs() > tol { return None; }
        let (pa, pb) = (solid.patch(a), solid.patch(b));
        let on = |p: V3, q: u32| q != NO_PATCH && solid.patch_surface(p, q).map_or(false, |d| d.abs() < tol);
        let q = if pa == pb {
            onto_patch(solid, mid, pa, len * 1e-5)?
        } else if on(a, pb) && on(b, pa) {
            solid.meet_patches(mid, &[pa, pb], len)?
        } else {
            solid.project(mid, len * 1e-5)
        };
        (solid.sdf(q).abs() < tol && norm(sub(q, mid)) < 0.5 * len).then_some(q)
    }

    /// Splits edge e at its middle (or the surface point there) in every element sharing it.
    fn split(&mut self, e: (u32, u32)) {
        let Some(tets) = self.edges.get(&e).cloned() else { return };
        let (pa, pb) = (self.mesh.nodes[e.0 as usize], self.mesh.nodes[e.1 as usize]);
        let mid = [0, 1, 2].map(|k| 0.5 * (pa[k] + pb[k]));
        let m = self.mesh.nodes.len() as u32;
        let halves = |t: [u32; 4]| -> [[u32; 4]; 2] { [t.map(|i| if i == e.1 { m } else { i }), t.map(|i| if i == e.0 { m } else { i })] };
        let fits = |nodes: &Vec<V3>, c: V3| tets.iter().all(|&t| {
            let n = self.mesh.tets[t as usize];
            let before = tet_quality(n.map(|i| nodes[i as usize]));
            halves(n).iter().all(|h| tet_quality(h.map(|i| if i == m { c } else { nodes[i as usize] })) >= (0.25 * before).min(0.05))
        });
        let at = self.surface_body(e, &tets).and_then(|b| self.surface_point(b, pa, pb, mid)).filter(|&c| fits(&self.mesh.nodes, c)).unwrap_or(mid);
        self.mesh.nodes.push(at);
        self.hloc.push(0.5 * (self.hloc[e.0 as usize].min(self.hloc[e.1 as usize])).max(0.5 * self.len(e)).min(self.hloc[e.0 as usize].max(self.hloc[e.1 as usize])));
        self.node_grid.push(NONE);
        for t in tets {
            let n = self.mesh.tets[t as usize];
            let r = self.mesh.region[t as usize];
            self.remove_tet(t);
            let [h1, h2] = halves(n);
            self.mesh.tets[t as usize] = h1;
            self.add_tet(t);
            let t2 = self.mesh.tets.len() as u32;
            self.mesh.tets.push(h2);
            self.mesh.region.push(r);
            self.add_tet(t2);
        }
    }

    /// Rivara: first the longer edges of the elements around e (recursively), then e.
    fn bisect(&mut self, e: (u32, u32)) {
        let mut stack = vec![e];
        while let Some(&top) = stack.last() {
            let Some(tets) = self.edges.get(&top) else { stack.pop(); continue };
            let deeper = tets.iter().map(|&t| self.longest(self.mesh.tets[t as usize])).find(|&l| l != top && self.longer(l, top));
            match deeper {
                Some(l) => stack.push(l),
                None => { self.split(top); stack.pop(); }
            }
        }
    }
}

/// Refines the mesh where its elements are larger than the field asks (an element's size, tet_size,
/// more than 1.25 times the size at its centre), bisecting its longest edge. Returns whether anything was split. The boundary triangles
/// are found again afterwards.
pub fn refine(mesh: &mut Mesh, hloc: &mut Vec<f64>, node_grid: &mut Vec<u32>, bodies: &[BodyMesh], air: u32, field: &SizeField, max_nodes: usize) -> bool {
    if field.sources.is_empty() { return false; }
    let mut w = Work { mesh, hloc, node_grid, bodies, air, edges: HashMap::new(), faces: HashMap::new() };
    for e in 0..w.mesh.tets.len() as u32 { w.add_tet(e); }
    let start = w.mesh.nodes.len();
    for _pass in 0..40 {
        let mut marked: Vec<(f64, u32)> = Vec::new();
        for (e, t) in w.mesh.tets.iter().enumerate() {
            let p = t.map(|i| w.mesh.nodes[i as usize]);
            let c = [0, 1, 2].map(|k| 0.25 * (p[0][k] + p[1][k] + p[2][k] + p[3][k]));
            let l = tet_size(p);
            let want = field.at(c);
            if l > 1.25 * want { marked.push((l / want, e as u32)); }
        }
        if marked.is_empty() { break; }
        // Largest first (they split their neighbours' edges on the way).
        marked.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
        let before = w.mesh.nodes.len();
        for (_, e) in marked {
            if w.mesh.nodes.len() >= max_nodes { break; }
            let t = w.mesh.tets[e as usize];
            let l = w.longest(t);
            let p = t.map(|i| w.mesh.nodes[i as usize]);
            let c = [0, 1, 2].map(|k| 0.25 * (p[0][k] + p[1][k] + p[2][k] + p[3][k]));
            if tet_size(p) > 1.25 * field.at(c) { w.bisect(l); }
        }
        if w.mesh.nodes.len() == before || w.mesh.nodes.len() >= max_nodes { break; }
    }
    let changed = w.mesh.nodes.len() > start;
    if changed {
        let (tris, tri_region, tri_other) = boundary(&w.mesh.tets, &w.mesh.region);
        w.mesh.tris = tris;
        w.mesh.tri_region = tri_region;
        w.mesh.tri_other = tri_other;
    }
    changed
}

#[cfg(test)]
mod tests {
    use crate::geom::{norm, sub, Solid};
    use crate::model::{Job, Model};

    fn plate_job(sizing: &str, refine: &str) -> Job {
        // A 60 × 40 × 10 plate with a 10 mm hole through it.
        let json = format!(r#"{{ "analysis": "mesh", "bodies": [{{ "id": "p", "material": "steel", "shape": {{ "type": "subtract", "children": [
            {{ "type": "box", "size": [60, 40, 10] }}, {{ "type": "cylinder", "radius": 5, "height": 14 }} ] }} }}],
            "mesh": {{ "size": 4, "order": 1, "sizings": [{sizing}], "refinePoints": [{refine}] }} }}"#);
        serde_json::from_str(&json).unwrap()
    }

    /// Size of each element (super::tet_size) with its centre.
    fn elements(m: &Model) -> Vec<(f64, [f64; 3])> {
        m.mesh.tets.iter().map(|t| {
            let p = t.map(|i| m.mesh.nodes[i as usize]);
            (super::tet_size(p), [0, 1, 2].map(|k| 0.25 * (p[0][k] + p[1][k] + p[2][k] + p[3][k])))
        }).collect()
    }

    fn volume(m: &Model) -> f64 { (0..m.mesh.tets.len()).map(|e| m.mesh.tet_volume(e)).sum() }

    fn qmin(m: &Model) -> f64 { (0..m.mesh.tets.len()).map(|e| m.mesh.quality(e)).fold(1.0, f64::min) }

    #[test]
    fn face_sizing_refines_at_the_face_only() {
        let base = Model::build(plate_job("", ""), &mut crate::Ctx::silent()).unwrap();
        // The hole's face: its signature as the user would pick it (centroid on the axis, area 2πrh).
        let hole = r#"{ "faces": [{ "body": "p", "c": [0, 0, 0], "n": [0, 0, 0], "a": 314.159 }], "size": 1 }"#;
        let m = Model::build(plate_job(hole, ""), &mut crate::Ctx::silent()).unwrap();
        assert!(2 * m.mesh.tets.len() > 3 * base.mesh.tets.len(), "{} vs {}", m.mesh.tets.len(), base.mesh.tets.len());
        let els = elements(&m);
        let r = |c: [f64; 3]| (c[0] * c[0] + c[1] * c[1]).sqrt();
        // Next to the hole the elements are about the size asked (the 1.3 margin, the grading and the
        // smoothing after the refinement change them a little; unrefined they are about 4.5).
        let near: Vec<f64> = els.iter().filter(|e| r(e.1) < 5.6).map(|e| e.0).collect();
        assert!(!near.is_empty());
        let worst = near.iter().cloned().fold(0.0, f64::max);
        assert!(worst < 1.8, "largest element at the hole {worst}");
        let base_near = elements(&base).iter().filter(|e| r(e.1) < 5.6).map(|e| e.0).fold(0.0, f64::max);
        assert!(base_near > 3.0, "unrefined {base_near}");
        // Far from it they stay at the mesh size.
        let far: Vec<f64> = els.iter().filter(|e| r(e.1) > 22.0).map(|e| e.0).collect();
        let far_mean = far.iter().sum::<f64>() / far.len() as f64;
        let base_far: Vec<f64> = elements(&base).iter().filter(|e| r(e.1) > 22.0).map(|e| e.0).collect();
        let base_mean = base_far.iter().sum::<f64>() / base_far.len() as f64;
        assert!((far_mean - base_mean).abs() < 0.15 * base_mean, "far {far_mean} vs {base_mean}");
        // The volume is still the body's and the elements stay well shaped.
        let exact = 60.0 * 40.0 * 10.0 - std::f64::consts::PI * 25.0 * 10.0;
        assert!((volume(&m) - exact).abs() < 0.01 * exact, "volume {} vs {exact}", volume(&m));
        assert!(qmin(&m) > 0.04, "quality {}", qmin(&m));
        // The new nodes on the hole lie on it.
        let s = Solid::new(&m.bodies[0].shape).unwrap();
        for t in &m.mesh.tris { for &n in t { let p = m.mesh.nodes[n as usize]; if r(p) < 5.5 { assert!(s.sdf(p).abs() < 0.02, "node off the hole {p:?} {}", s.sdf(p)); } } }
    }

    #[test]
    fn edge_sizing_refines_along_the_edge() {
        // The edge where the top face meets the hole.
        let edge = r#"{ "edges": [[{ "body": "p", "c": [0, 0, 5], "n": [0, 0, 1], "a": 2321.46 }, { "body": "p", "c": [0, 0, 0], "n": [0, 0, 0], "a": 314.159 }]], "size": 0.8 }"#;
        let m = Model::build(plate_job(edge, ""), &mut crate::Ctx::silent()).unwrap();
        let els = elements(&m);
        let r = |c: [f64; 3]| (c[0] * c[0] + c[1] * c[1]).sqrt();
        let at_edge: Vec<f64> = els.iter().filter(|e| (r(e.1) - 5.0).abs() < 0.7 && (e.1[2] - 5.0).abs() < 0.7).map(|e| e.0).collect();
        assert!(!at_edge.is_empty());
        assert!(at_edge.iter().cloned().fold(0.0, f64::max) < 1.7, "{at_edge:?}");
        // The bottom edge of the hole is not refined (that is the other edge).
        let bottom: Vec<f64> = els.iter().filter(|e| (r(e.1) - 5.5).abs() < 1.0 && (e.1[2] + 4.0).abs() < 1.0).map(|e| e.0).collect();
        assert!(bottom.iter().cloned().fold(0.0, f64::max) > 3.0, "{bottom:?}");
        assert!(qmin(&m) > 0.04, "quality {}", qmin(&m));
    }

    #[test]
    fn refinement_balls_and_no_controls() {
        let base = Model::build(plate_job("", ""), &mut crate::Ctx::silent()).unwrap();
        let again = Model::build(plate_job("", ""), &mut crate::Ctx::silent()).unwrap();
        assert_eq!(base.mesh.nodes, again.mesh.nodes, "no controls: the same mesh every time");
        let m = Model::build(plate_job("", "[20, 10, 0, 2, 0.75]"), &mut crate::Ctx::silent()).unwrap();
        let inside: Vec<f64> = elements(&m).iter().filter(|e| norm(sub(e.1, [20.0, 10.0, 0.0])) < 2.0).map(|e| e.0).collect();
        assert!(!inside.is_empty() && inside.iter().cloned().fold(0.0, f64::max) < 1.25 * (0.75 + 0.5 * 0.5) + 0.2, "{inside:?}");
        let exact = 60.0 * 40.0 * 10.0 - std::f64::consts::PI * 25.0 * 10.0;
        assert!((volume(&m) - exact).abs() < 0.01 * exact);
        assert!(qmin(&m) > 0.04);
    }
}
