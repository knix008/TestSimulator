//! Tetrahedral meshing of bodies given as signed distance functions.
//!
//! 1. A rectilinear background grid covers the domain (the bodies, or the enclosure around them).
//!    Its lines go through every axis-aligned face plane of the bodies, so boxes and caps are
//!    captured exactly, and are spaced at most the element size (finer inside sizing regions).
//! 2. Each grid cell splits into six tetrahedra (Kuhn subdivision, conforming across cells); a
//!    tetrahedron belongs to the first body containing its centroid (or to the surrounding air).
//! 3. Boundary nodes move onto the body surfaces (projection along the SDF gradient), interior
//!    nodes are smoothed; every move keeps all touching elements valid.
//! 4. Boundary triangles are grouped into faces (feature angle), tiny faces merge into neighbours.
//! 5. Second order: a mid-side node per edge, boundary mid-side nodes projected onto the surface.
//! 6. Hex method: a cell belongs to a body as a whole (by its centre), and its six tetrahedra become one
//!    8-node hexahedron for the solvers (`cells`); a cell the snapping distorted too much becomes two
//!    wedges where it lies on the outer boundary, else stays six tetrahedra. Inflation: grid planes in
//!    growing layers on both sides of each body plane (thin cells along the faces).

use crate::geom::{cross, dot, norm, normalize, sub, Solid, V3};
use std::collections::HashMap;

pub const NONE: u32 = u32::MAX;

pub struct BodyMesh<'a> {
    pub solid: &'a Solid,
    /// Grid planes from the body's axis-aligned primitives.
    pub planes: [Vec<f64>; 3],
    /// Local element size (sizing control), if any.
    pub size: Option<f64>,
}

pub struct MeshOptions {
    pub size: f64,
    pub order: u8,
    pub snap: bool,
    pub smooth: u32,
    pub feature_angle: f64,
    /// Air box (lo, hi) around the bodies, meshed as region `bodies.len()`.
    pub enclosure: Option<(V3, V3)>,
    /// Upper bound on nodes (protects the browser from a huge mesh).
    pub max_nodes: usize,
    /// Region pairs (a, b) whose interface gets separate nodes for contact (index = contact number).
    pub split: Vec<(u32, u32)>,
    /// Hexahedra (and wedges) for the solvers, built from the grid cells.
    pub hex: bool,
    /// Inflation layers along the body planes: (layers, first thickness, growth rate).
    pub inflation: Option<(usize, f64, f64)>,
    /// Boxes (lo, hi) with a smaller element size (the grid refines the slabs across them).
    pub refine: Vec<(V3, V3, f64)>,
    /// Local sizing (faces, edges, balls from an error estimate): the elements there are bisected down to it.
    pub sizing: Vec<crate::refine::SizeSource>,
    /// Cracks cut into the mesh, each with the (solid) region it cuts.
    pub cracks: Vec<(crate::fracture::Crack, u32)>,
}

/// A solver element of a hex mesh: 8 (hexahedron), 6 (wedge) or 4 (tetrahedron) corner nodes.
#[derive(Clone, Debug)]
pub struct Cell {
    pub nodes: Vec<u32>,
    pub region: u32,
}

/// A node pair across a contact interface: `a` on the first body, `b` its copy on the second.
#[derive(Clone, Debug)]
pub struct ContactNode {
    pub a: u32,
    pub b: u32,
    pub pair: usize,
    /// From body a towards body b.
    pub normal: V3,
    /// Tributary area (model units²).
    pub area: f64,
}

#[derive(Clone, Debug, Default)]
pub struct Face {
    pub region: u32,
    pub other: u32,
    pub area: f64,
    pub centroid: V3,
    pub normal: V3,
    pub tris: Vec<u32>,
    /// Member faces without triangles: a beam end (one node), beam sides and shell edges (segments whose
    /// loads spread by length × width, width in model units).
    pub points: Vec<u32>,
    pub lines: Vec<[u32; 2]>,
    pub width: f64,
}

pub struct Mesh {
    pub nodes: Vec<V3>,
    /// Corner nodes come first: 0..ncorner.
    pub ncorner: usize,
    pub tets: Vec<[u32; 4]>,
    /// Second order elements (corners, then mid-sides 01, 12, 02, 03, 13, 23).
    pub tet10: Vec<[u32; 10]>,
    pub region: Vec<u32>,
    pub nregions: usize,
    pub nbodies: usize,
    /// Boundary triangles, outward from `tri_region`.
    pub tris: Vec<[u32; 3]>,
    /// Mid-side nodes of each boundary triangle's edges (ab, bc, ca), second order only.
    pub tri_mid: Vec<[u32; 3]>,
    pub tri_region: Vec<u32>,
    pub tri_other: Vec<u32>,
    pub tri_face: Vec<u32>,
    pub faces: Vec<Face>,
    pub h: f64,
    pub contact_nodes: Vec<ContactNode>,
    /// Beams and shells (see members.rs); their nodes are corner nodes.
    pub members: Vec<crate::members::Member>,
    /// Hex method: the solver elements (the tetrahedra above still describe the same volume, for
    /// topology, sections and the analyses that take tetrahedra only). Empty: the tetrahedra are the elements.
    pub cells: Vec<Cell>,
    /// Hex mesh: the boundary triangle across each triangle's hidden diagonal (the two make a quad face),
    /// NONE for a triangle of its own.
    pub tri_pair: Vec<u32>,
    /// Each crack's face node pairs (corner nodes: the negative side's, then its copy on the positive side).
    pub crack_pairs: Vec<Vec<(u32, u32)>>,
}

impl Mesh {
    pub fn order(&self) -> u8 { if self.tet10.is_empty() { 1 } else { 2 } }

    /// No solid elements (a model of beams and shells only).
    pub fn empty(h: f64) -> Mesh {
        Mesh { nodes: Vec::new(), ncorner: 0, tets: Vec::new(), tet10: Vec::new(), region: Vec::new(), nregions: 0, nbodies: 0, tris: Vec::new(), tri_mid: Vec::new(), tri_region: Vec::new(), tri_other: Vec::new(), tri_face: Vec::new(), faces: Vec::new(), h, contact_nodes: Vec::new(), members: Vec::new(), cells: Vec::new(), tri_pair: Vec::new(), crack_pairs: Vec::new() }
    }
    pub fn nnodes(&self) -> usize { self.nodes.len() }

    /// Number of solver elements (cells of a hex mesh, else tetrahedra).
    pub fn nelems(&self) -> usize { if self.cells.is_empty() { self.tets.len() } else { self.cells.len() } }

    /// Region of solver element e.
    pub fn elem_region(&self, e: usize) -> u32 { if self.cells.is_empty() { self.region[e] } else { self.cells[e].region } }

    /// Corner nodes of solver element e.
    pub fn corners(&self, e: usize) -> Vec<u32> { if self.cells.is_empty() { self.tets[e].to_vec() } else { self.cells[e].nodes.clone() } }

    /// The boundary polygons of the given triangles: a hex mesh's quad faces (two triangles, corners in
    /// order, oriented like the first triangle) once each, the other triangles as they are.
    pub fn face_polys(&self, tris: &[u32]) -> Vec<Vec<u32>> {
        let mut out = Vec::with_capacity(tris.len());
        let set: std::collections::HashSet<u32> = tris.iter().copied().collect();
        for &ti in tris {
            let t = self.tris[ti as usize];
            let p = self.tri_pair.get(ti as usize).copied().unwrap_or(NONE);
            if p == NONE || !set.contains(&p) { out.push(t.to_vec()); continue; }
            if p < ti { continue; }
            let o = self.tris[p as usize];
            // The apex of each triangle is the node off the shared diagonal.
            let k = (0..3).find(|&k| !o.contains(&t[k])).unwrap_or(0);
            let w2 = *o.iter().find(|n| !t.contains(n)).unwrap_or(&o[0]);
            out.push(vec![t[k], t[(k + 1) % 3], w2, t[(k + 2) % 3]]);
        }
        out
    }

    /// Solver elements by kind: (tetrahedra, hexahedra, wedges).
    pub fn kinds(&self) -> (usize, usize, usize) {
        if self.cells.is_empty() { return (self.tets.len(), 0, 0); }
        let c = |n: usize| self.cells.iter().filter(|x| x.nodes.len() == n).count();
        (c(4), c(8), c(6))
    }

    /// Element connectivity (4 or 10 nodes; a hex mesh's cells: 8, 6 or 4).
    pub fn element(&self, e: usize) -> Vec<u32> {
        if !self.cells.is_empty() { return self.cells[e].nodes.clone(); }
        if self.tet10.is_empty() { self.tets[e].to_vec() } else { self.tet10[e].to_vec() }
    }

    pub fn elements(&self) -> Box<dyn Iterator<Item = Vec<u32>> + '_> {
        if !self.cells.is_empty() { return Box::new(self.cells.iter().map(|c| c.nodes.clone())); }
        if self.tet10.is_empty() { Box::new(self.tets.iter().map(|t| t.to_vec())) } else { Box::new(self.tet10.iter().map(|t| t.to_vec())) }
    }

    pub fn tet_volume(&self, e: usize) -> f64 {
        let t = self.tets[e];
        volume(self.nodes[t[0] as usize], self.nodes[t[1] as usize], self.nodes[t[2] as usize], self.nodes[t[3] as usize])
    }

    /// Nodes (corner and mid-side) of the given faces.
    pub fn face_nodes(&self, faces: &[usize]) -> Vec<u32> {
        let mut set = Vec::new();
        for &f in faces {
            for &ti in &self.faces[f].tris {
                set.extend_from_slice(&self.tris[ti as usize]);
                if !self.tri_mid.is_empty() { set.extend_from_slice(&self.tri_mid[ti as usize]); }
            }
            set.extend_from_slice(&self.faces[f].points);
            for l in &self.faces[f].lines { set.extend_from_slice(l); }
        }
        set.sort_unstable();
        set.dedup();
        set
    }

    /// Nodes of the elements of a region.
    pub fn region_nodes(&self, region: u32) -> Vec<u32> {
        let mut set = Vec::new();
        for e in 0..self.tets.len() {
            if self.region[e] == region { set.extend(self.element(e)); }
        }
        set.sort_unstable();
        set.dedup();
        set
    }

    /// Element quality 0…1 (1 = regular): 12·(3V)^(2/3) / Σ edge².
    pub fn quality(&self, e: usize) -> f64 {
        let t = self.tets[e];
        let p: Vec<V3> = t.iter().map(|&i| self.nodes[i as usize]).collect();
        let v = volume(p[0], p[1], p[2], p[3]);
        let mut s = 0.0;
        for (a, b) in [(0, 1), (1, 2), (0, 2), (0, 3), (1, 3), (2, 3)] { let d = sub(p[a], p[b]); s += dot(d, d); }
        if v <= 0.0 || s <= 0.0 { 0.0 } else { 12.0 * (3.0 * v).powf(2.0 / 3.0) / s }
    }

    /// Aspect ratio (1 = regular): longest edge / (2√6 · inradius).
    pub fn aspect(&self, e: usize) -> f64 {
        let t = self.tets[e];
        let p: Vec<V3> = t.iter().map(|&i| self.nodes[i as usize]).collect();
        let v = volume(p[0], p[1], p[2], p[3]);
        let mut lmax: f64 = 0.0;
        for (a, b) in [(0, 1), (1, 2), (0, 2), (0, 3), (1, 3), (2, 3)] { lmax = lmax.max(norm(sub(p[a], p[b]))); }
        let area = |a: V3, b: V3, c: V3| 0.5 * norm(cross(sub(b, a), sub(c, a)));
        let s = area(p[0], p[1], p[2]) + area(p[0], p[1], p[3]) + area(p[0], p[2], p[3]) + area(p[1], p[2], p[3]);
        if v <= 0.0 { return 1e9; }
        let r = 3.0 * v / s;
        lmax / (2.0 * 6f64.sqrt() * r)
    }
}

#[inline]
pub fn volume(a: V3, b: V3, c: V3, d: V3) -> f64 {
    dot(cross(sub(b, a), sub(c, a)), sub(d, a)) / 6.0
}

/// Outward faces of a positively oriented tetrahedron (local corner indices).
pub const TET_FACES: [[usize; 3]; 4] = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];
/// Elements of a lower quality are repaired after the snapping and the surface smoothing (slivers.rs).
const SLIVER: f64 = 0.02;

/// Mid-side slots of a TET10 for each corner pair.
pub const TET10_EDGES: [(usize, usize); 6] = [(0, 1), (1, 2), (0, 2), (0, 3), (1, 3), (2, 3)];

fn axis_lines(lo: f64, hi: f64, planes: &[f64], h: f64, sizing: &[(f64, f64, f64)], min_gap: f64) -> Vec<f64> {
    let len = hi - lo;
    let tol = len * 1e-9 + 1e-12;
    let mut br: Vec<f64> = vec![lo, hi];
    for &p in planes { if p > lo + tol && p < hi - tol { br.push(p); } }
    for &(a, b, _) in sizing {
        for p in [a, b] { if p > lo + tol && p < hi - tol { br.push(p); } }
    }
    br.sort_by(|a, b| a.partial_cmp(b).unwrap());
    // Breakpoints closer than a twentieth of an element merge (a sliver layer is worse than a tiny shift).
    let mut merged: Vec<f64> = Vec::new();
    for p in br {
        if let Some(&last) = merged.last() { if p - last < min_gap { continue; } }
        merged.push(p);
    }
    if let Some(last) = merged.last_mut() { *last = hi; }
    let mut lines = vec![merged[0]];
    for w in merged.windows(2) {
        let (a, b) = (w[0], w[1]);
        let mid = 0.5 * (a + b);
        let mut hl = h;
        for &(s0, s1, hs) in sizing { if mid >= s0 - tol && mid <= s1 + tol { hl = hl.min(hs); } }
        let n = ((b - a) / hl - 1e-6).ceil().max(1.0) as usize;
        for i in 1..=n { lines.push(a + (b - a) * i as f64 / n as f64); }
    }
    lines
}

pub fn generate(bodies: &[BodyMesh], opt: &MeshOptions, ctx: &mut crate::Ctx) -> Result<Mesh, String> {
    if bodies.is_empty() { return Err("mesh.noBodies".into()); }
    let h = opt.size;
    if !(h > 0.0) { return Err("mesh.badSize".into()); }
    let nb = bodies.len();
    let air = if opt.enclosure.is_some() { nb as u32 } else { NONE };
    let (mut lo, mut hi) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for b in bodies { for k in 0..3 { lo[k] = lo[k].min(b.solid.bbox.0[k]); hi[k] = hi[k].max(b.solid.bbox.1[k]); } }
    if let Some((a, b)) = opt.enclosure {
        for k in 0..3 { lo[k] = lo[k].min(a[k]); hi[k] = hi[k].max(b[k]); }
    }
    let mut lines: Vec<Vec<f64>> = Vec::with_capacity(3);
    for k in 0..3 {
        let mut planes = Vec::new();
        for b in bodies { planes.extend_from_slice(&b.planes[k]); }
        // Inflation: layers of growing thickness on both sides of each body plane.
        let mut gap = 0.05 * h;
        if let Some((layers, first, growth)) = opt.inflation {
            let base: Vec<f64> = planes.clone();
            for p in base {
                let mut t = 0.0;
                let mut dt = first;
                for _ in 0..layers { t += dt; planes.push(p - t); planes.push(p + t); dt *= growth; }
            }
            gap = gap.min(0.5 * first);
        }
        let mut sizing: Vec<(f64, f64, f64)> = bodies.iter().filter_map(|b| b.size.map(|s| (b.solid.bbox.0[k], b.solid.bbox.1[k], s))).collect();
        sizing.extend(opt.refine.iter().map(|(a, b, s)| (a[k], b[k], *s)));
        lines.push(axis_lines(lo[k], hi[k], &planes, h, &sizing, gap));
    }
    let (nx, ny, nz) = (lines[0].len(), lines[1].len(), lines[2].len());
    if nx * ny * nz > opt.max_nodes.saturating_mul(3) {
        return Err("mesh.tooLarge".into());
    }
    let gid = |i: usize, j: usize, k: usize| (k * ny + j) * nx + i;
    let sp = |l: &Vec<f64>, a: usize| { let mut s = f64::INFINITY; if a > 0 { s = s.min(l[a] - l[a - 1]); } if a + 1 < l.len() { s = s.min(l[a + 1] - l[a]); } s };
    let ghloc = |id: usize| { let (i, j, k) = (id % nx, (id / nx) % ny, id / (nx * ny)); sp(&lines[0], i).min(sp(&lines[1], j)).min(sp(&lines[2], k)) };
    let gbase = |id: usize| -> V3 { [lines[0][id % nx], lines[1][(id / nx) % ny], lines[2][id / (nx * ny)]] };
    ctx.step(0.03, "progress.mesh")?;
    // Stage 1: grid nodes very close to a surface move onto it (a fifth of the local spacing at most:
    // no Kuhn tetrahedron can turn over), so few elements are cut near their corners.
    let mut moved: HashMap<u32, V3> = HashMap::new();
    if opt.snap {
        for b in bodies.iter() {
            let (a, c) = b.solid.bbox;
            let range = |k: usize| -> (usize, usize) {
                let l = &lines[k];
                (l.partition_point(|&x| x < a[k] - h), l.partition_point(|&x| x <= c[k] + h))
            };
            let ((i0, i1), (j0, j1), (k0, k1)) = (range(0), range(1), range(2));
            for k in k0..k1 {
                for j in j0..j1 {
                    for i in i0..i1 {
                        let id = gid(i, j, k);
                        // An earlier body owning this node wins; nodes on the outer box stay on it.
                        if moved.contains_key(&(id as u32)) { continue; }
                        if opt.enclosure.is_some() && (i == 0 || j == 0 || k == 0 || i + 1 == nx || j + 1 == ny || k + 1 == nz) { continue; }
                        let p = gbase(id);
                        let d = b.solid.sdf(p);
                        let hl = ghloc(id);
                        if d.abs() < 1e-12 * hl || d.abs() >= 0.2 * hl { continue; }
                        let q = b.solid.project(p, hl * 1e-3);
                        if norm(sub(q, p)) < 0.25 * hl { moved.insert(id as u32, q); }
                    }
                }
            }
        }
    }
    let gpos = |id: usize| -> V3 { moved.get(&(id as u32)).copied().unwrap_or_else(|| gbase(id)) };
    ctx.step(0.06, "progress.mesh")?;
    // Kuhn subdivision: the six paths from corner 000 to 111.
    const PATHS: [[usize; 3]; 6] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    let mut tets: Vec<[u32; 4]> = Vec::new();
    let mut region: Vec<u32> = Vec::new();
    // Hex method: the grid cells kept whole (as hexahedra), by grid cell number.
    let mut whole_cells: std::collections::HashSet<u32> = std::collections::HashSet::new();
    let total_cells = (nx - 1) * (ny - 1) * (nz - 1);
    let mut done = 0usize;
    for k in 0..nz - 1 {
        for j in 0..ny - 1 {
            for i in 0..nx - 1 {
                done += 1;
                let cmid = [0.5 * (lines[0][i] + lines[0][i + 1]), 0.5 * (lines[1][j] + lines[1][j + 1]), 0.5 * (lines[2][k] + lines[2][k + 1])];
                let csize = (lines[0][i + 1] - lines[0][i]).max(lines[1][j + 1] - lines[1][j]).max(lines[2][k + 1] - lines[2][k]);
                // Cells far from every body: one test for all six tets.
                let mut candidates: Vec<usize> = Vec::new();
                for (bi, b) in bodies.iter().enumerate() {
                    let (a, c) = b.solid.bbox;
                    if (0..3).all(|q| cmid[q] >= a[q] - csize && cmid[q] <= c[q] + csize) { candidates.push(bi); }
                }
                if candidates.is_empty() && air == NONE { continue; }
                // Hex method: a cell wholly inside one body (or wholly outside them all, in the air) stays
                // whole; a cell a surface cuts is meshed like the tetrahedral method, so curved faces are
                // followed as closely (hex-dominant: the solver turns its six tetrahedra into a hexahedron or
                // two wedges where they still form one, else keeps them).
                let cell_id = ((k * (ny - 1) + j) * (nx - 1) + i) as u32;
                let cell_region = if opt.hex {
                    let corners: Vec<V3> = (0..8).map(|b| gpos(gid(i + (b & 1), j + ((b >> 1) & 1), k + ((b >> 2) & 1)))).collect();
                    let tol = 1e-6 * csize;
                    let inside = candidates.iter().copied().find(|&bi| corners.iter().all(|&c| bodies[bi].solid.sdf(c) <= tol));
                    let whole = match inside {
                        Some(bi) => Some(bi as u32),
                        None if air != NONE && candidates.iter().all(|&bi| corners.iter().all(|&c| bodies[bi].solid.sdf(c) >= -tol)) => Some(air),
                        None => None,
                    };
                    if whole.is_some() { whole_cells.insert(cell_id); }
                    whole
                } else { None };
                for (pi, path) in PATHS.into_iter().enumerate() {
                    let mut c = [0usize; 3];
                    let mut ids = [0u32; 4];
                    ids[0] = gid(i, j, k) as u32;
                    for (s, &axis) in path.iter().enumerate() {
                        c[axis] = 1;
                        ids[s + 1] = gid(i + c[0], j + c[1], k + c[2]) as u32;
                    }
                    let p: Vec<V3> = ids.iter().map(|&id| gpos(id as usize)).collect();
                    let cen = [(p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4.0, (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4.0, (p[0][2] + p[1][2] + p[2][2] + p[3][2]) / 4.0];
                    let mut r = air;
                    // A tetrahedron belongs to a body when its centre lies inside it or just outside (within
                    // 0.15 of a cell): near curved surfaces most of such an element is inside, and leaving it
                    // out would leave a notch the snapping cannot close. Spikes this adds are snapped or removed.
                    // (Also when a wall thinner than a cell passes through it off its centre: left out, it
                    // would leave a hole through the wall that the snapping squeezes into a crack.)
                    // A body that holds the centre comes first: next to a touching body (a bolt head on
                    // its plate) the "just outside" rule would hand that body's elements to the other one.
                    if let Some(cr) = cell_region { r = cr; } else if let Some(&bi) = candidates.iter().find(|&&bi| bodies[bi].solid.sdf(cen) < 0.0) { r = bi as u32; } else { for &bi in &candidates {
                        let s = bodies[bi].solid;
                        if s.sdf(cen) < 0.15 * csize || ((0..4).any(|v| s.sdf([0, 1, 2].map(|k| 0.5 * (cen[k] + p[v][k]))) < -0.05 * csize)) { r = bi as u32; break; }
                    } }
                    if r == NONE { continue; }
                    let v = volume(p[0], p[1], p[2], p[3]);
                    if v.abs() < 1e-12 * csize * csize * csize { continue; }
                    if v < 0.0 { ids.swap(1, 2); }
                    let _ = pi;
                    tets.push(ids);
                    region.push(r);
                }
            }
        }
        if k % 4 == 0 { ctx.step(0.06 + 0.24 * done as f64 / total_cells.max(1) as f64, "progress.mesh")?; }
    }
    if tets.is_empty() { return Err("mesh.empty".into()); }
    // Bodies apart by less than a cell (a bolt in its clearance hole) share grid nodes across the gap:
    // one body's snapping takes such a node onto its surface and the other body's elements on it then
    // stick out and go, leaving dents. Each body gets its own copy of a node in a gap (the bodies do
    // not touch there: their distances add up to the gap). Not inside an enclosure: the air fills gaps.
    let mut split_node: HashMap<u32, ()> = HashMap::new();
    if air == NONE && nb > 1 {
        let mut regs: HashMap<u32, (u32, u32)> = HashMap::new();
        for (e, t) in tets.iter().enumerate() {
            for &id in t {
                let s = regs.entry(id).or_insert((region[e], NONE));
                if s.0 != region[e] && s.1 == NONE { s.1 = region[e]; }
            }
        }
        let mut shared: Vec<(u32, (u32, u32))> = regs.into_iter().filter(|(_, s)| s.1 != NONE).collect();
        shared.sort_unstable_by_key(|x| x.0);
        for (id, (a, b)) in shared {
            let p = gbase(id as usize);
            let gap = bodies[a as usize].solid.sdf(p) + bodies[b as usize].solid.sdf(p);
            if gap > 0.1 * ghloc(id as usize) { split_node.insert(id, ()); }
        }
    }
    // Where a body's own copy of a gap node starts: on its surface when close (as in stage 1), else
    // the grid point (the other body may have moved the shared position onto its own surface).
    let own_pos = |id: usize, r: u32| -> V3 {
        let p = gbase(id);
        let s = bodies[r as usize].solid;
        let (d, hl) = (s.sdf(p), ghloc(id));
        if opt.snap && d.abs() > 1e-12 * hl && d.abs() < 0.2 * hl { let q = s.project(p, hl * 1e-3); if norm(sub(q, p)) < 0.25 * hl { return q; } }
        p
    };
    // Renumber the used grid nodes.
    let mut map: HashMap<(u32, u32), u32> = HashMap::new();
    let mut nodes: Vec<V3> = Vec::new();
    let mut hloc: Vec<f64> = Vec::new();
    // Each node's grid node (the hex method finds the cells again from them).
    let mut node_grid: Vec<u32> = Vec::new();
    for (e, t) in tets.iter_mut().enumerate() {
        let r = region[e];
        for id in t.iter_mut() {
            let next = nodes.len() as u32;
            let split = split_node.contains_key(id);
            let e = *map.entry((*id, if split { r } else { NONE })).or_insert_with(|| {
                nodes.push(if split { own_pos(*id as usize, r) } else { gpos(*id as usize) });
                hloc.push(ghloc(*id as usize));
                node_grid.push(*id);
                next
            });
            *id = e;
        }
    }
    if nodes.len() > opt.max_nodes { return Err("mesh.tooLarge".into()); }
    ctx.step(0.32, "progress.mesh")?;

    let (tris, tri_region, tri_other) = boundary(&tets, &region);
    let mut mesh = Mesh {
        nodes, ncorner: 0, tets, tet10: Vec::new(), region, nregions: if air == NONE { nb } else { nb + 1 }, nbodies: nb,
        tris, tri_mid: Vec::new(), tri_region, tri_other, tri_face: Vec::new(), faces: Vec::new(), h, contact_nodes: Vec::new(), members: Vec::new(), cells: Vec::new(), tri_pair: Vec::new(), crack_pairs: Vec::new(),
    };
    ctx.step(0.4, "progress.mesh")?;
    // Hex method: the corners of the whole cells stay where the grid put them (the hexahedra stay
    // regular); everything else moves as in the tetrahedral method.
    let frozen_of = |node_grid: &[u32]| -> Vec<bool> {
        if !opt.hex { return Vec::new(); }
        node_grid.iter().map(|&g| {
            if g == NONE { return false; }
            let (i, j, k) = ((g as usize) % nx, (g as usize / nx) % ny, g as usize / (nx * ny));
            (0..8).any(|b: usize| {
                let (di, dj, dk) = (b & 1, (b >> 1) & 1, (b >> 2) & 1);
                if i < di || j < dj || k < dk { return false; }
                let (ci, cj, ck) = (i - di, j - dj, k - dk);
                ci + 1 < nx && cj + 1 < ny && ck + 1 < nz && whole_cells.contains(&(((ck * (ny - 1) + cj) * (nx - 1) + ci) as u32))
            })
        }).collect()
    };
    let mut frozen = frozen_of(&node_grid);
    let movable = |frozen: &[bool], n: usize| !frozen.get(n).copied().unwrap_or(false);
    if opt.snap {
        // Stage 2: the remaining boundary nodes onto the surfaces (each move keeps its elements valid);
        // elements flattened against a surface are dropped and the boundary found again.
        for round in 0..5 {
            let incident = node_tets(&mesh);
            let stuck = snap(&mut mesh, bodies, &hloc, &incident, air, &frozen);
            // (The inner nodes around surface nodes that could not move make room, and those try again.)
            if (opt.hex || opt.inflation.is_none()) && stuck.iter().any(|s| *s) {
                let mut room = vec![false; mesh.nodes.len()];
                for n in 0..room.len() { if stuck[n] { for &e in &incident[n] { for &m in &mesh.tets[e as usize] { room[m as usize] = movable(&frozen, m as usize); } } } }
                smooth(&mut mesh, &incident, 2, Some(&room));
                let _ = snap(&mut mesh, bodies, &hloc, &incident, air, &frozen);
            }
            // Spikes: elements near a surface with a corner still well outside their body (a node the
            // snapping could not move) go, so the surface is found again without them.
            let dropped = {
                let spikes = drop_spikes(&mut mesh, bodies, &hloc, air) | drop_folds(&mut mesh, bodies, &hloc, air);
                drop_slivers(&mut mesh, air) || spikes
            };
            if dropped {
                let (tris, tri_region, tri_other) = boundary(&mesh.tets, &mesh.region);
                mesh.tris = tris;
                mesh.tri_region = tri_region;
                mesh.tri_other = tri_other;
            } else if round > 0 {
                break;
            }
        }
        // The faces that the last round's removals brought to the surface snap too.
        let incident = node_tets(&mesh);
        let _ = snap(&mut mesh, bodies, &hloc, &incident, air, &frozen);
        // Flat elements the snapping made (corners pulled onto one curved surface or one point) are
        // repaired by collapses and flips (slivers.rs).
        if crate::slivers::clean(&mut mesh, SLIVER, &frozen) { refresh_boundary(&mut mesh); }
        compact_nodes(&mut mesh, &mut hloc, &mut node_grid);
    }
    if !opt.sizing.is_empty() {
        let field = crate::refine::SizeField::new(&opt.sizing, bodies, h);
        if crate::refine::refine(&mut mesh, &mut hloc, &mut node_grid, bodies, air, &field, opt.max_nodes) { ctx.step(0.5, "progress.mesh")?; }
    }
    let twins = if opt.split.is_empty() { Vec::new() } else { split_interfaces(&mut mesh, &opt.split, &mut hloc, &mut node_grid) };
    frozen = frozen_of(&node_grid);
    mesh.ncorner = mesh.nodes.len();
    ctx.step(0.55, "progress.mesh")?;
    // (Not with inflation: smoothing would undo the thin layers; the hex method keeps its whole cells.)
    if opt.smooth > 0 && (opt.hex || opt.inflation.is_none()) {
        let incident = node_tets(&mesh);
        let only: Vec<bool> = (0..mesh.nodes.len()).map(|n| movable(&frozen, n)).collect();
        smooth(&mut mesh, &incident, opt.smooth, if opt.hex { Some(&only) } else { None });
    }
    ctx.step(0.65, "progress.mesh")?;
    group_faces(&mut mesh, bodies, air, opt.feature_angle);
    if opt.snap && (opt.hex || opt.inflation.is_none()) {
        // Edge nodes land on the edges; the triangles then lie on their true faces, so the faces are
        // grouped again and the edges straightened once more.
        untooth(&mut mesh);
        smooth_surface(&mut mesh, bodies, &hloc, air, &twins, &frozen, 6, 0.15, false);
        group_faces(&mut mesh, bodies, air, opt.feature_angle);
        smooth_surface(&mut mesh, bodies, &hloc, air, &twins, &frozen, 3, 0.3, true);
        bridge_lines(&mut mesh, bodies, &hloc, air, &frozen);
        let mut keep = frozen.clone();
        keep.resize(mesh.nodes.len(), false);
        for &(a, b) in &twins { keep[a as usize] = true; keep[b as usize] = true; }
        if crate::slivers::clean(&mut mesh, SLIVER, &keep) {
            refresh_boundary(&mut mesh);
            group_faces(&mut mesh, bodies, air, opt.feature_angle);
        }
    }
    ctx.step(0.75, "progress.mesh")?;
    if opt.hex {
        let tet_cell = cells_of_tets(&mut mesh, &node_grid, nx, ny);
        build_cells(&mut mesh, &tet_cell);
    }
    if !opt.cracks.is_empty() {
        mesh.crack_pairs = crate::fracture::cut(&mut mesh, &opt.cracks)?;
        mesh.ncorner = mesh.nodes.len();
    }
    if opt.order == 2 && !opt.hex { make_quadratic(&mut mesh, bodies, air); }
    if !opt.split.is_empty() { pair_contact_nodes(&mut mesh, &opt.split); }
    if mesh.nodes.len() > opt.max_nodes * 2 { return Err("mesh.tooLarge".into()); }
    ctx.step(0.85, "progress.mesh")?;
    Ok(mesh)
}

/// Hex method: each tetrahedron's grid cell, Kuhn path and whether its corners 1 and 2 are swapped,
/// found from its nodes' grid nodes; the tetrahedra are sorted by cell so each cell's six are together.
/// A tetrahedron that is not one of a cell's six (a node added off the grid, a copy for contact keeps
/// its grid node) is a cell of its own.
fn cells_of_tets(mesh: &mut Mesh, node_grid: &[u32], nx: usize, ny: usize) -> Vec<(u32, u8, bool)> {
    const PATHS: [[usize; 3]; 6] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    let ijk = |g: u32| { let g = g as usize; (g % nx, (g / nx) % ny, g / (nx * ny)) };
    let mut info: Vec<(u32, u8, bool)> = Vec::with_capacity(mesh.tets.len());
    for (e, t) in mesh.tets.iter().enumerate() {
        let solo = (u32::MAX - e as u32, 0u8, false);
        let g: Vec<u32> = t.iter().map(|&n| node_grid.get(n as usize).copied().unwrap_or(NONE)).collect();
        if g.contains(&NONE) { info.push(solo); continue; }
        let c: Vec<(usize, usize, usize)> = g.iter().map(|&x| ijk(x)).collect();
        let lo = (c.iter().map(|x| x.0).min().unwrap(), c.iter().map(|x| x.1).min().unwrap(), c.iter().map(|x| x.2).min().unwrap());
        let off: Vec<[usize; 3]> = c.iter().map(|x| [x.0 - lo.0, x.1 - lo.1, x.2 - lo.2]).collect();
        if off.iter().any(|o| o.iter().any(|&v| v > 1)) { info.push(solo); continue; }
        let bits = |o: &[usize; 3]| o[0] + o[1] + o[2];
        // Corner 0 is the cell's origin, corner 3 its far corner; 1 and 2 one and two steps along.
        if bits(&off[0]) != 0 || bits(&off[3]) != 3 { info.push(solo); continue; }
        let (one, two, swapped) = if bits(&off[1]) == 1 && bits(&off[2]) == 2 { (off[1], off[2], false) } else if bits(&off[2]) == 1 && bits(&off[1]) == 2 { (off[2], off[1], true) } else { info.push(solo); continue };
        let a0 = (0..3).find(|&k| one[k] == 1).unwrap();
        let a1 = (0..3).find(|&k| two[k] == 1 && k != a0);
        let Some(a1) = a1 else { info.push(solo); continue };
        if two[a0] != 1 { info.push(solo); continue; }
        let a2 = 3 - a0 - a1;
        let Some(pi) = PATHS.iter().position(|p| *p == [a0, a1, a2]) else { info.push(solo); continue };
        let cid = ((lo.2 * (ny - 1) + lo.1) * (nx - 1) + lo.0) as u32;
        info.push((cid, pi as u8, swapped));
    }
    let mut order: Vec<usize> = (0..mesh.tets.len()).collect();
    order.sort_by_key(|&e| (info[e].0, info[e].1));
    mesh.tets = order.iter().map(|&e| mesh.tets[e]).collect();
    mesh.region = order.iter().map(|&e| mesh.region[e]).collect();
    order.iter().map(|&e| info[e]).collect()
}

fn build_cells(mesh: &mut Mesh, tet_cell: &[(u32, u8, bool)]) {
    const PATHS: [[usize; 3]; 6] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    // Hexahedron corner order (natural coordinates) as grid bits x | y << 1 | z << 2.
    const HEX_BITS: [usize; 8] = [0, 1, 3, 2, 4, 5, 7, 6];
    let mut outer: std::collections::HashSet<[u32; 3]> = std::collections::HashSet::new();
    for (ti, t) in mesh.tris.iter().enumerate() { if mesh.tri_other[ti] == NONE { let mut k = *t; k.sort_unstable(); outer.insert(k); } }
    // Valid and not too distorted: every corner's Jacobian at least a tenth of the mean.
    let good = |x: &[V3]| -> bool {
        let Ok(pts) = crate::fem::points(x, 2) else { return false };
        let rule = crate::fem::rule_for(x.len(), 2);
        let mean = pts.iter().zip(&rule).map(|(p, q)| p.w / q.w).sum::<f64>() / pts.len() as f64;
        mean > 0.0 && pts.iter().zip(&rule).all(|(p, q)| p.w / q.w > 0.1 * mean)
            && crate::fem::node_coords(x.len()).iter().all(|l| crate::fem::point(x, l, 1.0).map(|g| g.w > 0.1 * mean).unwrap_or(false))
    };
    // First pass: each cell's corners (when all six tetrahedra are there) and whether it is a good hexahedron.
    struct Group { start: usize, end: usize, corner: Option<[u32; 8]>, hex: bool }
    let mut groups: Vec<Group> = Vec::new();
    let mut e = 0;
    while e < mesh.tets.len() {
        let cid = tet_cell[e].0;
        let mut end = e;
        while end < mesh.tets.len() && tet_cell[end].0 == cid { end += 1; }
        let mut corner = [NONE; 8];
        if end - e == 6 {
            for q in e..end {
                let (_, pi, swapped) = tet_cell[q];
                let t = mesh.tets[q];
                let path = PATHS[pi as usize];
                let (n1, n2) = if swapped { (t[2], t[1]) } else { (t[1], t[2]) };
                corner[0] = t[0];
                corner[7] = t[3];
                corner[1 << path[0]] = n1;
                corner[(1 << path[0]) | (1 << path[1])] = n2;
            }
        }
        let corner = if end - e == 6 && !corner.contains(&NONE) { Some(corner) } else { None };
        let hex = corner.map(|c| { let x: Vec<V3> = HEX_BITS.iter().map(|&b| mesh.nodes[c[b] as usize]).collect(); good(&x) }).unwrap_or(false);
        groups.push(Group { start: e, end, corner, hex });
        e = end;
    }
    // The cells on each side of every quad face (its four corners, sorted).
    let face_key = |c: &[u32; 8], a: usize, side: usize| -> [u32; 4] {
        let mut k = [0u32; 4];
        let mut i = 0;
        for b in 0..8usize { if (b >> a) & 1 == side { k[i] = c[b]; i += 1; } }
        k.sort_unstable();
        k
    };
    let mut across: HashMap<[u32; 4], Vec<usize>> = HashMap::new();
    for (gi, g) in groups.iter().enumerate() {
        if let Some(c) = &g.corner { for a in 0..3 { for side in 0..2 { across.entry(face_key(c, a, side)).or_default().push(gi); } } }
    }
    // Second pass: hexahedra; else two wedges along an axis whose two cut faces lie on the outer boundary or
    // next to cells that are no hexahedra (their faces split by the same Kuhn diagonals); else tetrahedra.
    let mut cells: Vec<Cell> = Vec::with_capacity(mesh.tets.len() / 6 + 1);
    for (gi, g) in groups.iter().enumerate() {
        let region = mesh.region[g.start];
        let as_tets = |cells: &mut Vec<Cell>| for q in g.start..g.end { cells.push(Cell { nodes: mesh.tets[q].to_vec(), region }); };
        let Some(corner) = g.corner else { as_tets(&mut cells); continue };
        if g.hex { cells.push(Cell { nodes: HEX_BITS.iter().map(|&b| corner[b]).collect(), region }); continue; }
        let mut done = false;
        for a in 0..3 {
            let (b, c) = ((a + 1) % 3, (a + 2) % 3);
            let (ea, eb, ec) = (1usize << a, 1usize << b, 1usize << c);
            let face_ok = |side: usize| -> bool {
                let base = if side == 1 { ea } else { 0 };
                let tri = |p: [usize; 3]| { let mut k = [corner[p[0]], corner[p[1]], corner[p[2]]]; k.sort_unstable(); outer.contains(&k) };
                if tri([base, base | eb, base | eb | ec]) && tri([base, base | eb | ec, base | ec]) { return true; }
                across.get(&face_key(&corner, a, side)).map(|list| list.iter().all(|&o| o == gi || !groups[o].hex)).unwrap_or(true)
            };
            if !(face_ok(0) && face_ok(1)) { continue; }
            let mut wedges = Vec::new();
            for tri in [[0, eb, eb | ec], [0, eb | ec, ec]] {
                let mut w: Vec<u32> = tri.iter().map(|&q| corner[q]).chain(tri.iter().map(|&q| corner[q | ea])).collect();
                let mut xw: Vec<V3> = w.iter().map(|&n| mesh.nodes[n as usize]).collect();
                if !good(&xw) { w.swap(1, 2); w.swap(4, 5); xw = w.iter().map(|&n| mesh.nodes[n as usize]).collect(); }
                if good(&xw) { wedges.push(w); }
            }
            if wedges.len() == 2 { for w in wedges { cells.push(Cell { nodes: w, region }); } done = true; break; }
        }
        if !done { as_tets(&mut cells); }
    }
    mesh.cells = cells;
    // Boundary triangles that halve a quad face: the side that is no element edge is the diagonal.
    let mut edges: std::collections::HashSet<(u32, u32)> = std::collections::HashSet::new();
    for c in &mesh.cells {
        let n = &c.nodes;
        let pairs: &[(usize, usize)] = match n.len() {
            8 => &[(0, 1), (1, 2), (2, 3), (3, 0), (4, 5), (5, 6), (6, 7), (7, 4), (0, 4), (1, 5), (2, 6), (3, 7)],
            6 => &[(0, 1), (1, 2), (2, 0), (3, 4), (4, 5), (5, 3), (0, 3), (1, 4), (2, 5)],
            _ => &[(0, 1), (1, 2), (2, 0), (0, 3), (1, 3), (2, 3)],
        };
        for &(a, b) in pairs { edges.insert((n[a].min(n[b]), n[a].max(n[b]))); }
    }
    let mut by_diag: HashMap<(u32, u32, u32, u32), Vec<u32>> = HashMap::new();
    for (ti, t) in mesh.tris.iter().enumerate() {
        let diag: Vec<(u32, u32)> = [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])].iter().map(|&(a, b)| (a.min(b), a.max(b))).filter(|e| !edges.contains(e)).collect();
        if diag.len() == 1 { by_diag.entry((diag[0].0, diag[0].1, mesh.tri_region[ti], mesh.tri_other[ti])).or_default().push(ti as u32); }
    }
    mesh.tri_pair = vec![NONE; mesh.tris.len()];
    for list in by_diag.values() { if list.len() == 2 { mesh.tri_pair[list[0] as usize] = list[1]; mesh.tri_pair[list[1] as usize] = list[0]; } }
}

/// Gives the second body of each pair its own nodes along the interface.
/// Returns each copied node with its copy.
fn split_interfaces(mesh: &mut Mesh, pairs: &[(u32, u32)], hloc: &mut Vec<f64>, node_grid: &mut Vec<u32>) -> Vec<(u32, u32)> {
    let mut twins = Vec::new();
    for &(ra, rb) in pairs {
        let mut copy: HashMap<u32, u32> = HashMap::new();
        for (ti, t) in mesh.tris.iter().enumerate() {
            if mesh.tri_region[ti] == rb && mesh.tri_other[ti] == ra {
                for &n in t {
                    if !copy.contains_key(&n) {
                        let id = mesh.nodes.len() as u32;
                        mesh.nodes.push(mesh.nodes[n as usize]);
                        hloc.push(hloc[n as usize]);
                        node_grid.push(node_grid.get(n as usize).copied().unwrap_or(NONE));
                        copy.insert(n, id);
                    }
                }
            }
        }
        if copy.is_empty() { continue; }
        let mut list: Vec<(u32, u32)> = copy.iter().map(|(&a, &b)| (a, b)).collect();
        list.sort_unstable();
        twins.extend(list);
        for (e, t) in mesh.tets.iter_mut().enumerate() {
            if mesh.region[e] == rb { for n in t.iter_mut() { if let Some(&c) = copy.get(n) { *n = c; } } }
        }
        for (ti, t) in mesh.tris.iter_mut().enumerate() {
            if mesh.tri_region[ti] == rb { for n in t.iter_mut() { if let Some(&c) = copy.get(n) { *n = c; } } }
        }
    }
    twins
}

/// Matches the coincident nodes of each split interface (corners and mid-sides) by position.
fn pair_contact_nodes(mesh: &mut Mesh, pairs: &[(u32, u32)]) {
    let key = |p: V3, h: f64| { let q = h * 1e-4; ((p[0] / q).round() as i64, (p[1] / q).round() as i64, (p[2] / q).round() as i64) };
    let mut out = Vec::new();
    for (pi, &(ra, rb)) in pairs.iter().enumerate() {
        // Side a: node → (area, normal) from its triangles.
        let mut side_a: HashMap<u32, (f64, V3)> = HashMap::new();
        let mut side_b: Vec<u32> = Vec::new();
        for (ti, t) in mesh.tris.iter().enumerate() {
            let (r, o) = (mesh.tri_region[ti], mesh.tri_other[ti]);
            let mut nodes: Vec<u32> = t.to_vec();
            if !mesh.tri_mid.is_empty() { nodes.extend_from_slice(&mesh.tri_mid[ti]); }
            if r == ra && o == rb {
                let (n, area, _) = tri_normal_area(mesh, t);
                let share = area / nodes.len() as f64;
                for nd in nodes { let e = side_a.entry(nd).or_insert((0.0, [0.0; 3])); e.0 += share; for k in 0..3 { e.1[k] += n[k] * share; } }
            } else if r == rb && o == ra {
                side_b.extend(nodes);
            }
        }
        side_b.sort_unstable();
        side_b.dedup();
        let lookup: HashMap<(i64, i64, i64), u32> = side_a.keys().map(|&n| (key(mesh.nodes[n as usize], mesh.h), n)).collect();
        for b in side_b {
            if let Some(&a) = lookup.get(&key(mesh.nodes[b as usize], mesh.h)) {
                if a == b { continue; }
                let (area, n) = side_a[&a];
                out.push(ContactNode { a, b, pair: pi, normal: normalize(n), area });
            }
        }
    }
    mesh.contact_nodes = out;
}

/// Removes elements whose four corners all lie on the boundary and that have become flat
/// (quality below 2 %). Returns whether any went.
/// Whether each element has a face on the boundary (`tris`; not the enclosure's outer walls). Only
/// such an element may flatten or go: one spanning a thin wall with no face on its surface would leave
/// a crack inside the material.
fn skin_elements(mesh: &Mesh, air: u32) -> Vec<bool> {
    let mut faces: std::collections::HashSet<[u32; 3]> = std::collections::HashSet::with_capacity(mesh.tris.len());
    for (ti, t) in mesh.tris.iter().enumerate() {
        if air != NONE && mesh.tri_region[ti] == air && mesh.tri_other[ti] == NONE { continue; }
        let mut k = *t; k.sort_unstable(); faces.insert(k);
    }
    mesh.tets.iter().map(|t| TET_FACES.iter().any(|lf| { let mut k = [t[lf[0]], t[lf[1]], t[lf[2]]]; k.sort_unstable(); faces.contains(&k) })).collect()
}

fn drop_slivers(mesh: &mut Mesh, air: u32) -> bool {
    // Boundary: the bodies' surfaces and interfaces (not a hole in the air, which would let the removal
    // spread round after round and eat the air, e.g. inside a coil's bore).
    let mut on_boundary = vec![false; mesh.nodes.len()];
    for (ti, t) in mesh.tris.iter().enumerate() {
        if air != NONE && mesh.tri_region[ti] == air && mesh.tri_other[ti] == NONE { continue; }
        for &n in t { on_boundary[n as usize] = true; }
    }
    // Flat elements go. Inside an enclosure only those that cannot be integrated; the other flat body
    // elements join the air: a hole there is an internal boundary the field equations see (a cut for
    // magnetic flux).
    let mut to_air = false;
    let skin = skin_elements(mesh, air);
    let keep: Vec<bool> = (0..mesh.tets.len()).map(|e| {
        let t = mesh.tets[e];
        if !(skin[e] && t.iter().all(|&n| on_boundary[n as usize]) && mesh.quality(e) < 0.02) { return true; }
        if air == NONE { return false; }
        let p = |i: usize| mesh.nodes[t[i] as usize];
        let l = (1..4).map(|i| norm(sub(p(i), p(0)))).fold(0.0, f64::max);
        let ok = volume(p(0), p(1), p(2), p(3)) > 1e-9 * l * l * l;
        if ok && mesh.region[e] != air { to_air = true; }
        ok
    }).collect();
    if to_air { for e in 0..mesh.tets.len() { let t = mesh.tets[e]; if keep[e] && skin[e] && mesh.region[e] != air && t.iter().all(|&n| on_boundary[n as usize]) && mesh.quality(e) < 0.02 { mesh.region[e] = air; } } }
    if keep.iter().all(|k| *k) { return to_air; }
    let mut tets = Vec::with_capacity(mesh.tets.len());
    let mut region = Vec::with_capacity(mesh.tets.len());
    for e in 0..mesh.tets.len() { if keep[e] { tets.push(mesh.tets[e]); region.push(mesh.region[e]); } }
    mesh.tets = tets;
    mesh.region = region;
    true
}

/// Removes body elements that stick out of their body: every element of a body that has a corner more
/// than a third of the local size outside it (a node the snapping could not move onto the surface).
/// The faces behind come to the surface and snap in the next round. Returns whether any went.
fn drop_spikes(mesh: &mut Mesh, bodies: &[BodyMesh], hloc: &[f64], air: u32) -> bool {
    // A node's distance once per body (it is shared by a score of elements).
    let mut seen: Vec<(u32, f64)> = vec![(NONE, 0.0); mesh.nodes.len()];
    let keep: Vec<bool> = (0..mesh.tets.len()).map(|e| {
        let r = mesh.region[e];
        if r == air || r as usize >= bodies.len() { return true; }
        let solid = bodies[r as usize].solid;
        mesh.tets[e].iter().all(|&n| {
            let n = n as usize;
            let d = if seen[n].0 == r { seen[n].1 } else { let d = solid.sdf(mesh.nodes[n]); seen[n] = (r, d); d };
            d <= 0.33 * hloc[n]
        })
    }).collect();
    // Never empty a body: a body thinner than a cell keeps its elements.
    let mut left = vec![0usize; bodies.len()];
    for e in 0..mesh.tets.len() { let r = mesh.region[e] as usize; if r < bodies.len() && keep[e] { left[r] += 1; } }
    let keep: Vec<bool> = (0..mesh.tets.len()).map(|e| { let r = mesh.region[e] as usize; keep[e] || (r < bodies.len() && left[r] == 0) }).collect();
    if keep.iter().all(|k| *k) { return false; }
    // Inside an enclosure the element joins the surrounding air (the air volume stays whole).
    if air != NONE {
        for e in 0..mesh.tets.len() { if !keep[e] { mesh.region[e] = air; } }
        return true;
    }
    let mut tets = Vec::with_capacity(mesh.tets.len());
    let mut region = Vec::with_capacity(mesh.tets.len());
    for e in 0..mesh.tets.len() { if keep[e] { tets.push(mesh.tets[e]); region.push(mesh.region[e]); } }
    mesh.tets = tets;
    mesh.region = region;
    true
}

/// Removes folds: elements with all four corners on the surface that show a face turned into their
/// body (the surface folds back over them; drawn as dark specks). Inside an enclosure they join the air.
fn drop_folds(mesh: &mut Mesh, bodies: &[BodyMesh], hloc: &[f64], air: u32) -> bool {
    let mut outer: std::collections::HashSet<[u32; 3]> = std::collections::HashSet::new();
    let mut on_boundary = vec![false; mesh.nodes.len()];
    for (ti, t) in mesh.tris.iter().enumerate() {
        for &n in t { on_boundary[n as usize] = true; }
        if mesh.tri_other[ti] == NONE || mesh.tri_other[ti] == air { let mut k = *t; k.sort_unstable(); outer.insert(k); }
    }
    let mut changed = false;
    let mut keep = vec![true; mesh.tets.len()];
    for e in 0..mesh.tets.len() {
        let r = mesh.region[e];
        if r == air || r as usize >= bodies.len() { continue; }
        let t = mesh.tets[e];
        if !t.iter().all(|&n| on_boundary[n as usize]) { continue; }
        let solid = bodies[r as usize].solid;
        for lf in TET_FACES {
            let f = [t[lf[0]], t[lf[1]], t[lf[2]]];
            let mut k = f; k.sort_unstable();
            if !outer.contains(&k) { continue; }
            let (a, b, c) = (mesh.nodes[f[0] as usize], mesh.nodes[f[1] as usize], mesh.nodes[f[2] as usize]);
            let nrm = cross(sub(b, a), sub(c, a));
            let cen = [0, 1, 2].map(|q| (a[q] + b[q] + c[q]) / 3.0);
            let hl = hloc[f[0] as usize].max(1e-12);
            if dot(nrm, solid.gradient(cen, hl * 1e-3)) < 0.0 { keep[e] = false; changed = true; break; }
        }
    }
    if !changed { return false; }
    if air != NONE {
        for e in 0..mesh.tets.len() { if !keep[e] { mesh.region[e] = air; } }
        return true;
    }
    let mut tets = Vec::with_capacity(mesh.tets.len());
    let mut region = Vec::with_capacity(mesh.tets.len());
    for e in 0..mesh.tets.len() { if keep[e] { tets.push(mesh.tets[e]); region.push(mesh.region[e]); } }
    mesh.tets = tets;
    mesh.region = region;
    true
}

/// Drops nodes no element uses any more.
fn compact_nodes(mesh: &mut Mesh, hloc: &mut Vec<f64>, node_grid: &mut Vec<u32>) {
    let mut used = vec![u32::MAX; mesh.nodes.len()];
    let mut nodes = Vec::new();
    let mut hl = Vec::new();
    let mut ng = Vec::new();
    for t in mesh.tets.iter_mut() {
        for n in t.iter_mut() {
            let i = *n as usize;
            if used[i] == u32::MAX { used[i] = nodes.len() as u32; nodes.push(mesh.nodes[i]); hl.push(hloc[i]); ng.push(node_grid.get(i).copied().unwrap_or(NONE)); }
            *n = used[i];
        }
    }
    for t in mesh.tris.iter_mut() { for n in t.iter_mut() { *n = used[*n as usize]; } }
    mesh.nodes = nodes;
    *hloc = hl;
    *node_grid = ng;
}

/// The surface triangles found again after elements changed.
fn refresh_boundary(mesh: &mut Mesh) {
    let (tris, tri_region, tri_other) = boundary(&mesh.tets, &mesh.region);
    mesh.tris = tris;
    mesh.tri_region = tri_region;
    mesh.tri_other = tri_other;
}

pub(crate) fn boundary(tets: &[[u32; 4]], region: &[u32]) -> (Vec<[u32; 3]>, Vec<u32>, Vec<u32>) {
    let mut faces: HashMap<[u32; 3], (u32, u8)> = HashMap::with_capacity(tets.len() * 2);
    let mut pairs: Vec<(u32, u8, u32, u8)> = Vec::new();
    for (e, t) in tets.iter().enumerate() {
        for (f, lf) in TET_FACES.iter().enumerate() {
            let mut key = [t[lf[0]], t[lf[1]], t[lf[2]]];
            key.sort_unstable();
            if let Some((e2, f2)) = faces.remove(&key) {
                pairs.push((e2, f2, e as u32, f as u8));
            } else {
                faces.insert(key, (e as u32, f as u8));
            }
        }
    }
    let mut tris = Vec::new();
    let mut tr = Vec::new();
    let mut to = Vec::new();
    let tri_of = |e: u32, f: u8| { let t = tets[e as usize]; let lf = TET_FACES[f as usize]; [t[lf[0]], t[lf[1]], t[lf[2]]] };
    // Outer boundary (one side only).
    let mut singles: Vec<(u32, u8)> = faces.into_values().collect();
    singles.sort_unstable();
    for (e, f) in singles {
        tris.push(tri_of(e, f));
        tr.push(region[e as usize]);
        to.push(NONE);
    }
    pairs.sort_unstable();
    for (e1, f1, e2, f2) in pairs {
        let (r1, r2) = (region[e1 as usize], region[e2 as usize]);
        if r1 == r2 { continue; }
        tris.push(tri_of(e1, f1));
        tr.push(r1);
        to.push(r2);
        tris.push(tri_of(e2, f2));
        tr.push(r2);
        to.push(r1);
    }
    (tris, tr, to)
}

/// Evens out the surface after the faces are known: nodes inside a face move towards the average of
/// their neighbours on that face and back onto the true surface (no bumps from uneven triangles); nodes
/// on a convex edge move along it towards their two edge neighbours and land exactly on the edge curve;
/// nodes on a concave edge go onto the meeting of the two faces' tangent planes (a straight line instead
/// of a zigzag), corner nodes where three faces meet. Every move keeps the elements valid.
/// `floor`: a move may not bring the node's worst element below this quality (or its present one).
/// `edges_only`: only nodes on concave edges and corners move (a second pass after the faces were
/// grouped again).
/// `frozen`: nodes that stay (the hex method's whole cells; empty: none).
fn smooth_surface(mesh: &mut Mesh, bodies: &[BodyMesh], hloc: &[f64], air: u32, twins: &[(u32, u32)], frozen: &[bool], rounds: usize, floor: f64, edges_only: bool) {
    if mesh.faces.is_empty() { return; }
    let nn = mesh.nodes.len();
    // Faces and solid side of each surface node (only outer surfaces: not between two bodies).
    let mut node_faces: Vec<Vec<u32>> = vec![Vec::new(); nn];
    let mut node_body = vec![NONE; nn];
    let mut blocked = vec![false; nn];
    let mut on_boundary = vec![false; nn];
    for n in 0..nn { if frozen.get(n).copied().unwrap_or(false) { blocked[n] = true; } }
    for (ti, t) in mesh.tris.iter().enumerate() {
        let (r, o) = (mesh.tri_region[ti], mesh.tri_other[ti]);
        for &n in t { on_boundary[n as usize] = true; }
        let outer = (r as usize) < bodies.len() && (o == NONE || o == air);
        for &n in t {
            let n = n as usize;
            if !outer { if r != air { blocked[n] = true; } continue; }
            if node_body[n] == NONE { node_body[n] = r; } else if node_body[n] != r { blocked[n] = true; }
            let f = mesh.tri_face[ti];
            if !node_faces[n].contains(&f) { node_faces[n].push(f); }
        }
    }
    // Same-face neighbours and feature-edge neighbours.
    let mut face_nbrs: Vec<Vec<u32>> = vec![Vec::new(); nn];
    let mut edge_tris: HashMap<(u32, u32), Vec<u32>> = HashMap::new();
    for (ti, t) in mesh.tris.iter().enumerate() {
        if !((mesh.tri_region[ti] as usize) < bodies.len() && (mesh.tri_other[ti] == NONE || mesh.tri_other[ti] == air)) { continue; }
        for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
            edge_tris.entry((a.min(b), a.max(b))).or_default().push(ti as u32);
        }
    }
    let mut edge_nbrs: Vec<Vec<u32>> = vec![Vec::new(); nn];
    for (&(a, b), ts) in &edge_tris {
        let faces: Vec<u32> = ts.iter().map(|&t| mesh.tri_face[t as usize]).collect();
        let same = faces.iter().all(|f| *f == faces[0]);
        if same {
            if !face_nbrs[a as usize].contains(&b) { face_nbrs[a as usize].push(b); }
            if !face_nbrs[b as usize].contains(&a) { face_nbrs[b as usize].push(a); }
        } else {
            edge_nbrs[a as usize].push(b);
            edge_nbrs[b as usize].push(a);
        }
    }
    // (Same order every run: the lists came from a hash map.)
    for v in face_nbrs.iter_mut().chain(edge_nbrs.iter_mut()) { v.sort_unstable(); }
    let mut node_tris: Vec<Vec<u32>> = vec![Vec::new(); nn];
    for (ti, t) in mesh.tris.iter().enumerate() { for &n in t { node_tris[n as usize].push(ti as u32); } }
    let incident = node_tets(mesh);
    // Each face's geometric patch: edge nodes go onto the true meeting of their faces' surfaces.
    let fpatch = face_patches(mesh, bodies, air);
    // Contact interfaces have a node on each side ("twins", in the same place): they move together.
    let mut root: Vec<u32> = (0..nn as u32).collect();
    for &(a, b) in twins { let ra = root[a as usize]; root[b as usize] = ra; }
    let mut group: Vec<Vec<u32>> = vec![Vec::new(); nn];
    for n in 0..nn { let r = root[n] as usize; if r != n { group[r].push(n as u32); } }
    for _ in 0..rounds {
        let orig: Vec<f64> = (0..mesh.tets.len()).map(|e| mesh.tet_volume(e)).collect();
        // Surface nodes an element kept from moving: their inner neighbours make room afterwards.
        let mut stuck = vec![false; nn];
        for n in 0..nn {
            // A node also on a surface between two bodies (a hole's rim on the face a plate shares with
            // the next): onto the meeting of all its faces' surfaces, of every body there, when one
            // body's two or three faces fix it and the other bodies' faces pass through that point too.
            if blocked[n] && root[n] as usize == n && on_boundary[n] {
                let mut g: Vec<u32> = vec![n as u32];
                g.extend_from_slice(&group[n]);
                let mut cons: Vec<(u32, u32)> = Vec::new();
                let mut known = true;
                for &m in &g {
                    for &t in &node_tris[m as usize] {
                        let r = mesh.tri_region[t as usize];
                        if r as usize >= bodies.len() { continue; }
                        let pat = mesh.tri_face.get(t as usize).and_then(|&f| fpatch.get(f as usize)).copied().unwrap_or(crate::geom::NO_PATCH);
                        if pat == crate::geom::NO_PATCH { known = false; }
                        if !cons.contains(&(r, pat)) { cons.push((r, pat)); }
                    }
                }
                if !known || cons.is_empty() { continue; }
                cons.sort_unstable();
                // The body with the most faces here fixes the point.
                let mut best: Option<(u32, Vec<u32>)> = None;
                for &(r, _) in &cons {
                    let pats: Vec<u32> = cons.iter().filter(|c| c.0 == r).map(|c| c.1).collect();
                    if best.as_ref().map_or(true, |b| pats.len() > b.1.len()) { best = Some((r, pats)); }
                }
                let Some((b, pats)) = best else { continue };
                if !(2..=3).contains(&pats.len()) { continue; }
                let p = mesh.nodes[n];
                let hl = hloc[n].max(0.5 * mesh.h);
                let Some(target) = bodies[b as usize].solid.meet_patches(p, &pats, mesh.h.max(hl)) else { continue };
                if norm(sub(target, p)) > mesh.h.max(hl) || norm(sub(target, p)) < 1e-9 * hl { continue; }
                let on_all = cons.iter().all(|&(r, pat)| {
                    let s = bodies[r as usize].solid;
                    s.sdf(target).abs() <= 0.02 * hl && s.patch_surface(target, pat).map_or(false, |d| d.abs() <= 0.02 * hl)
                });
                if !on_all { continue; }
                let now = g.iter().map(|&m| worst_quality(mesh, &incident[m as usize], m as usize, p)).fold(f64::INFINITY, f64::min).min(0.08);
                let ok = |c: V3| g.iter().all(|&m| {
                    if worst_quality(mesh, &incident[m as usize], m as usize, c) < now { return false; }
                    node_tris[m as usize].iter().all(|&t| {
                        let (r, o) = (mesh.tri_region[t as usize], mesh.tri_other[t as usize]);
                        if !((r as usize) < bodies.len() && (o == NONE || o == air)) { return true; }
                        let tri = mesh.tris[t as usize];
                        let q: Vec<V3> = tri.iter().map(|&i| if i == m { c } else { mesh.nodes[i as usize] }).collect();
                        let nrm = cross(sub(q[1], q[0]), sub(q[2], q[0]));
                        let cen = [0, 1, 2].map(|k| (q[0][k] + q[1][k] + q[2][k]) / 3.0);
                        dot(nrm, bodies[r as usize].solid.gradient(cen, hl * 1e-3)) > 0.0
                    })
                });
                match [1.0, 0.7, 0.4].iter().map(|&f| [0, 1, 2].map(|k| p[k] + f * (target[k] - p[k]))).find(|c| ok(*c)) {
                    Some(c) => { for &m in &g { mesh.nodes[m as usize] = c; } }
                    None => { for &m in &g { stuck[m as usize] = true; } }
                }
                continue;
            }
            if blocked[n] || node_body[n] == NONE { continue; }
            let solid = bodies[node_body[n] as usize].solid;
            let p = mesh.nodes[n];
            let hl = hloc[n].max(0.5 * mesh.h);
            let avg = |list: &[u32]| -> V3 { let mut c = [0.0; 3]; for &m in list { for k in 0..3 { c[k] += mesh.nodes[m as usize][k]; } } c.map(|v| v / list.len() as f64) };
            // Moves onto the meeting of tangent planes (concave edges, corners) must keep the elements good.
            let mut floor = floor;
            let mut pats: Vec<u32> = node_faces[n].iter().map(|&f| fpatch.get(f as usize).copied().unwrap_or(crate::geom::NO_PATCH)).collect();
            pats.sort_unstable();
            pats.dedup();
            let exact = node_faces[n].len() >= 2 && pats.len() == node_faces[n].len() && !pats.contains(&crate::geom::NO_PATCH);
            // (An edge node may lie up to an element off its edge where the grid missed it.)
            let meet = if exact { solid.meet_patches(p, &pats, mesh.h.max(hl)) } else { None };
            let target = match node_faces[n].len() {
                // On an edge or a corner whose faces' surfaces are known: exactly onto their meeting.
                _ if meet.is_some() => meet.unwrap(),
                1 if face_nbrs[n].len() >= 3 && !edges_only => {
                    let c = avg(&face_nbrs[n]);
                    let mid = [0, 1, 2].map(|k| p[k] + 0.5 * (c[k] - p[k]));
                    // Onto the face's own surface (the nearest body surface may be the next face's).
                    let own = fpatch.get(node_faces[n][0] as usize).copied().unwrap_or(crate::geom::NO_PATCH);
                    onto_patch(solid, mid, own, hl * 1e-3).filter(|q| norm(sub(*q, mid)) < 0.5 * hl).unwrap_or_else(|| solid.project(mid, hl * 1e-3))
                }
                // On a convex edge (a cylinder's rim): towards its two edge neighbours, then from outside
                // the corner onto the surface, whose nearest point there is on the edge curve.
                // (Convex or not from the two faces' tangent planes; unclear: whether a point outside the
                // node is farther from the surface than a concave corner would let it be.)
                2 if edge_nbrs[n].len() == 2 && {
                    let pl: Vec<(V3, f64, V3)> = node_faces[n].iter().filter_map(|&f| face_plane(mesh, solid, &node_tris[n], f, hl)).collect();
                    let by_planes = if pl.len() == 2 { edge_convex(&pl[0], &pl[1], 0.02 * hl) } else { None };
                    by_planes.unwrap_or_else(|| {
                        let mut m = [0.0; 3];
                        for &t in &node_tris[n] { let (nr, _, _) = tri_normal_area(mesh, &mesh.tris[t as usize]); for k in 0..3 { m[k] += nr[k]; } }
                        let m = normalize(m);
                        solid.sdf([0, 1, 2].map(|k| p[k] + m[k] * 0.3 * hl)) > 0.25 * hl
                    })
                } => {
                    if edges_only { continue; }
                    let c = avg(&edge_nbrs[n]);
                    let mid = [0, 1, 2].map(|k| p[k] + 0.5 * (c[k] - p[k]));
                    let mut m = [0.0; 3];
                    for &t in &node_tris[n] { let (nr, _, _) = tri_normal_area(mesh, &mesh.tris[t as usize]); for k in 0..3 { m[k] += nr[k]; } }
                    let m = normalize(m);
                    let out = [0, 1, 2].map(|k| mid[k] + m[k] * 0.3 * hl);
                    if solid.sdf(out) <= 0.2 * hl { continue; }
                    let q = solid.project(out, hl * 1e-3);
                    q
                }
                // On a concave edge (where nothing outside is nearest to it) or at a corner of three or
                // more faces: onto the meeting of the faces' tangent planes there.
                k if k >= 2 => {
                    let planes: Vec<(V3, f64)> = node_faces[n].iter().filter_map(|&f| face_plane(mesh, solid, &node_tris[n], f, hl)).map(|x| (x.0, x.1)).collect();
                    // A node of a zigzag lies within an element of its edge; one farther off is inside a
                    // face with a stray triangle of the other (it would be dragged across the face).
                    let nb: Vec<u32> = face_nbrs[n].iter().chain(edge_nbrs[n].iter()).copied().collect();
                    let le = if nb.is_empty() { hl } else { nb.iter().map(|&m| norm(sub(mesh.nodes[m as usize], p))).sum::<f64>() / nb.len() as f64 };
                    floor = 0.15;
                    let start = if k == 2 && edge_nbrs[n].len() == 2 { let c = avg(&edge_nbrs[n]); [0, 1, 2].map(|q| p[q] + 0.5 * (c[q] - p[q])) } else { p };
                    // (On curved faces the planes' meeting lies a little off the surface: back onto it.)
                    match meet_planes(&planes, start) { Some(q) if norm(sub(q, p)) <= le => solid.project(q, hl * 1e-3), _ => continue }
                }
                _ => continue,
            };
            if norm(sub(target, p)) > if meet.is_some() { mesh.h.max(hl) } else { hl } { continue; }
            if solid.sdf(target).abs() > 0.05 * hl { continue; }
            let _ = (&orig, &on_boundary);
            // Onto a true edge the elements under it may get flatter (a crisp edge is worth it), within reason.
            let now = worst_quality(mesh, &incident[n], n, p).min(if meet.is_some() { floor.min(0.08) } else { floor });
            // An edge node that cannot go all the way goes part of it (closer to the edge is better).
            let parts: &[f64] = if meet.is_some() { &[1.0, 0.7, 0.4] } else { &[1.0] };
            // Every surface triangle at the node still faces out of the body.
            let faces_out = |mesh: &Mesh, target: V3| node_tris[n].iter().all(|&t| {
                let tri = mesh.tris[t as usize];
                if !((mesh.tri_region[t as usize] as usize) < bodies.len() && (mesh.tri_other[t as usize] == NONE || mesh.tri_other[t as usize] == air)) { return true; }
                let q: Vec<V3> = tri.iter().map(|&i| if i as usize == n { target } else { mesh.nodes[i as usize] }).collect();
                let nrm = cross(sub(q[1], q[0]), sub(q[2], q[0]));
                let cen = [0, 1, 2].map(|k| (q[0][k] + q[1][k] + q[2][k]) / 3.0);
                dot(nrm, bodies[mesh.tri_region[t as usize] as usize].solid.gradient(cen, hl * 1e-3)) > 0.0
            });
            let Some(target) = parts.iter().map(|&f| [0, 1, 2].map(|k| p[k] + f * (target[k] - p[k]))).find(|c| worst_quality(mesh, &incident[n], n, *c) >= now) else { stuck[n] = true; continue };
            if faces_out(mesh, target) { mesh.nodes[n] = target; }
        }
        // The inner nodes make room (the next round can take the edge nodes further).
        if stuck.iter().any(|s| *s) {
            let mut room = vec![false; nn];
            for n in 0..nn { if stuck[n] { for &e in &incident[n] { for &m in &mesh.tets[e as usize] { room[m as usize] = !frozen.get(m as usize).copied().unwrap_or(false); } } } }
            smooth(mesh, &incident, 1, Some(&room));
        }
    }
    // Face centroids, normals and areas follow the moved nodes.
    refresh_faces(mesh);
}

/// The geometric patch most of each face's triangles lie on (NO_PATCH: none, a triangle mesh body).
fn face_patches(mesh: &Mesh, bodies: &[BodyMesh], air: u32) -> Vec<u32> {
    let mut votes: Vec<HashMap<u32, usize>> = vec![HashMap::new(); mesh.faces.len()];
    for (ti, t) in mesh.tris.iter().enumerate() {
        let (r, o) = (mesh.tri_region[ti], mesh.tri_other[ti]);
        let body = if r != air && r != NONE { r } else { o };
        if body == NONE || body == air || body as usize >= bodies.len() { continue; }
        let f = mesh.tri_face[ti];
        if f == NONE { continue; }
        let (_, _, c) = tri_normal_area(mesh, t);
        *votes[f as usize].entry(bodies[body as usize].solid.patch(c)).or_default() += 1;
    }
    votes.into_iter().map(|v| v.into_iter().max_by_key(|x| (x.1, std::cmp::Reverse(x.0))).map(|x| x.0).unwrap_or(crate::geom::NO_PATCH)).collect()
}

/// Straightens the borders between faces before their nodes go onto the true edges: a triangle with two
/// sides on the border to the same other face (a tooth of a zigzag border on the grid) joins that face.
/// The border gets shorter each time, and no triangle ends up with all three corners on the edge curve
/// (it would be flattened there). Faces of a few triangles stay whole.
fn untooth(mesh: &mut Mesh) {
    let nt = mesh.tris.len();
    if mesh.tri_face.len() != nt || mesh.faces.is_empty() { return; }
    let mut edges: HashMap<(u32, u32, u32, u32), Vec<u32>> = HashMap::with_capacity(nt * 2);
    for (ti, t) in mesh.tris.iter().enumerate() {
        for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
            edges.entry((a.min(b), a.max(b), mesh.tri_region[ti], mesh.tri_other[ti])).or_default().push(ti as u32);
        }
    }
    let mut count = vec![0usize; mesh.faces.len()];
    for &f in &mesh.tri_face { if f != NONE { count[f as usize] += 1; } }
    let mut changed_any = false;
    for _ in 0..20 {
        let mut changed = false;
        for ti in 0..nt {
            let fa = mesh.tri_face[ti];
            if fa == NONE || count[fa as usize] <= 4 { continue; }
            let t = mesh.tris[ti];
            let mut other: [(u32, usize); 3] = [(NONE, 0); 3];
            for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                let Some(list) = edges.get(&(a.min(b), a.max(b), mesh.tri_region[ti], mesh.tri_other[ti])) else { continue };
                for &tj in list {
                    let fb = mesh.tri_face[tj as usize];
                    if tj as usize == ti || fb == fa || fb == NONE { continue; }
                    if let Some(s) = other.iter_mut().find(|s| s.0 == fb || s.0 == NONE) { s.0 = fb; s.1 += 1; }
                }
            }
            if let Some(&(fb, _)) = other.iter().find(|s| s.0 != NONE && s.1 >= 2) {
                mesh.tri_face[ti] = fb;
                count[fa as usize] -= 1;
                count[fb as usize] += 1;
                changed = true;
            }
        }
        if !changed { break; }
        changed_any = true;
    }
    if !changed_any { return; }
    for f in mesh.faces.iter_mut() { f.tris.clear(); }
    for ti in 0..nt { let f = mesh.tri_face[ti]; if f != NONE { mesh.faces[f as usize].tris.push(ti as u32); } }
    refresh_faces(mesh);
}

/// Moves p onto a patch's own surface (Newton steps along its gradient); None: no such surface.
pub(crate) fn onto_patch(solid: &Solid, p: V3, patch: u32, eps: f64) -> Option<V3> {
    let mut x = p;
    for _ in 0..4 {
        let f = solid.patch_surface(x, patch)?;
        if f.abs() < eps * 1e-3 { break; }
        let mut g = [0.0; 3];
        for k in 0..3 {
            let (mut a, mut b) = (x, x);
            a[k] += eps;
            b[k] -= eps;
            g[k] = (solid.patch_surface(a, patch)? - solid.patch_surface(b, patch)?) / (2.0 * eps);
        }
        let gg = dot(g, g);
        if gg < 1e-12 { return None; }
        x = [0, 1, 2].map(|k| x[k] - g[k] * f / gg);
    }
    Some(x)
}

/// How well the outer surface follows the bodies (`solids[r]`: body r's shape; None: not checked):
/// `off` the farthest surface node from its body's surface, `edge_off` the farthest node on a feature
/// edge (between two faces) from that edge — both per element size —, `folded` surface triangles
/// turned against the body, `wrong` triangles lying on another geometric patch than most of their face
/// (a sliver of one face poking into the next), `tilted` triangles turned more than 35° from the
/// surface under them (a bevel cut across an edge, a crumpled spot), `slivers` surface triangles of next
/// to no width (invisible, but their elements are flat), `bridged` triangles closing a crevice narrower
/// than the elements on purpose (crevice_bridge; not counted as folded, tilted or wrong).
#[derive(Default, Debug, Clone)]
pub struct SurfaceCheck { pub off: f64, pub edge_off: f64, pub folded: usize, pub wrong: usize, pub tilted: usize, pub slivers: usize, pub bridged: usize,
    /// Where the folded (0), tilted (1) and wrong-patch (2) triangles are (their centres), for diagnosis.
    pub spots: Vec<(u8, V3)> }

pub fn surface_check(mesh: &Mesh, solids: &[Option<&Solid>], air: u32) -> SurfaceCheck {
    let mut sc = SurfaceCheck::default();
    let outer = |ti: usize| -> Option<&Solid> {
        let (r, o) = (mesh.tri_region[ti], mesh.tri_other[ti]);
        if !(o == NONE || o == air) { return None; }
        solids.get(r as usize).copied().flatten()
    };
    let h = mesh.h;
    let mut patch = vec![crate::geom::NO_PATCH; mesh.tris.len()];
    let mut votes: HashMap<u32, HashMap<u32, usize>> = HashMap::new();
    for (ti, t) in mesh.tris.iter().enumerate() {
        let Some(sd) = outer(ti) else { continue };
        let x = [mesh.nodes[t[0] as usize], mesh.nodes[t[1] as usize], mesh.nodes[t[2] as usize]];
        for p in &x { sc.off = sc.off.max(sd.sdf(*p).abs() / h); }
        let (_, _, c) = tri_normal_area(mesh, t);
        patch[ti] = sd.patch(c);
        if let Some(&f) = mesh.tri_face.get(ti) { *votes.entry(f).or_default().entry(patch[ti]).or_default() += 1; }
    }
    let major: HashMap<u32, u32> = votes.into_iter().filter_map(|(f, v)| v.into_iter().max_by_key(|x| (x.1, std::cmp::Reverse(x.0))).map(|x| (f, x.0))).collect();
    // Each triangle against the surface of its own face's patch (the nearest surface can be the next
    // face's: a thin sliver along a rim lies in its flat face but nearest to the round one).
    let eps = h * 1e-4;
    let own_normal = |sd: &Solid, own: u32, c: V3| -> Option<V3> {
        let mut g = [0.0; 3];
        for k in 0..3 { let (mut a, mut b) = (c, c); a[k] += eps; b[k] -= eps; g[k] = (sd.patch_surface(a, own)? - sd.patch_surface(b, own)?) / (2.0 * eps); }
        (norm(g) > 1e-9).then(|| normalize(g))
    };
    for (ti, t) in mesh.tris.iter().enumerate() {
        let Some(sd) = outer(ti) else { continue };
        let (nrm, area, c) = tri_normal_area(mesh, t);
        let x = [mesh.nodes[t[0] as usize], mesh.nodes[t[1] as usize], mesh.nodes[t[2] as usize]];
        let longest = (0..3).map(|i| norm(sub(x[i], x[(i + 1) % 3]))).fold(0.0, f64::max);
        if crevice_bridge(sd, &x, longest.max(1e-12)).is_some() { sc.bridged += 1; continue; }
        let own = mesh.tri_face.get(ti).and_then(|f| major.get(f)).copied().unwrap_or(crate::geom::NO_PATCH);
        let g = own_normal(sd, own, c).unwrap_or_else(|| normalize(sd.gradient(sd.project(c, h * 1e-3), h * 1e-3)));
        // (Slivers, next to no width, have no meaningful direction: they are counted apart.)
        let l2: f64 = (0..3).map(|i| { let d = sub(x[i], x[(i + 1) % 3]); dot(d, d) }).sum();
        let shape = if l2 > 0.0 { 4.0 * 3f64.sqrt() * area / l2 } else { 0.0 };
        if shape < 0.05 { sc.slivers += 1; } else {
            let cosd = dot(nrm, g);
            if cosd < 0.0 { sc.folded += 1; sc.spots.push((0, c)); } else if cosd < 0.819 { sc.tilted += 1; sc.spots.push((1, c)); }
        }
        // On another patch than its face's: unless it lies on its own face's surface anyway.
        if patch[ti] != crate::geom::NO_PATCH && own != crate::geom::NO_PATCH && own != patch[ti] && sd.patch_surface(c, own).map_or(true, |d| d.abs() > 0.02 * h) { sc.wrong += 1; sc.spots.push((2, c)); }
    }
    // Feature-edge nodes: on two faces; their distance to each face's tangent plane there.
    if mesh.tri_face.len() == mesh.tris.len() {
        let mut node_tris: HashMap<u32, Vec<u32>> = HashMap::new();
        for (ti, t) in mesh.tris.iter().enumerate() { if outer(ti).is_some() { for &n in t { node_tris.entry(n).or_default().push(ti as u32); } } }
        for (&n, ts) in &node_tris {
            let mut fs: Vec<u32> = ts.iter().map(|&t| mesh.tri_face[t as usize]).collect();
            fs.sort_unstable();
            fs.dedup();
            if fs.len() != 2 { continue; }
            let Some(sd) = outer(ts[0] as usize) else { continue };
            let p = mesh.nodes[n as usize];
            let mut worst = 0.0f64;
            for &f in &fs {
                if let Some((nrm, d, _)) = face_plane(mesh, sd, ts, f, h) { worst = worst.max((dot(nrm, p) - d).abs()); }
            }
            sc.edge_off = sc.edge_off.max(worst / h);
        }
    }
    sc
}

/// The tangent plane (unit normal n, offset n·x) of face `f` near a node: the true surface at its
/// triangles there (their centres projected onto the body; a projection that landed on another face,
/// across a concave edge, is left out).
fn face_plane(mesh: &Mesh, solid: &crate::geom::Solid, tris: &[u32], f: u32, hl: f64) -> Option<(V3, f64, V3)> {
    let (mut nsum, mut psum, mut w) = ([0.0; 3], [0.0; 3], 0.0);
    for &t in tris {
        if mesh.tri_face[t as usize] != f { continue; }
        let (nr, area, cen) = tri_normal_area(mesh, &mesh.tris[t as usize]);
        let q = solid.project(cen, hl * 1e-3);
        let g = normalize(solid.gradient(q, hl * 1e-3));
        if dot(g, nr) < 0.7 { continue; }
        for k in 0..3 { nsum[k] += area * g[k]; psum[k] += area * q[k]; }
        w += area;
    }
    if w <= 0.0 { return None; }
    let n = normalize(nsum);
    let c = psum.map(|v| v / w);
    Some((n, dot(n, c), c))
}

/// Whether the edge between two faces (their tangent planes with a point on each, outward normals) is
/// convex — each face behind the other's plane — (Some(true)), concave (Some(false)) or unclear.
fn edge_convex(a: &(V3, f64, V3), b: &(V3, f64, V3), tol: f64) -> Option<bool> {
    let (sa, sb) = (dot(a.0, b.2) - a.1, dot(b.0, a.2) - b.1);
    if sa < -tol && sb < -tol { Some(true) } else if sa > tol && sb > tol { Some(false) } else { None }
}

/// The point nearest `start` on two planes (their line), or where three meet (a corner); planes nearly
/// parallel to an earlier one are left out. None: fewer than two distinct planes.
fn meet_planes(planes: &[(V3, f64)], start: V3) -> Option<V3> {
    let mut list: Vec<(V3, f64)> = Vec::new();
    for &(n, d) in planes { if list.iter().all(|(m, _)| dot(*m, n).abs() < 0.97) { list.push((n, d)); } }
    match list.len() {
        0 | 1 => None,
        2 => {
            let ((a, da), (b, db)) = (list[0], list[1]);
            let ab = dot(a, b);
            let det = 1.0 - ab * ab;
            if det < 1e-3 { return None; }
            let (ra, rb) = (da - dot(a, start), db - dot(b, start));
            let (x, y) = ((ra - ab * rb) / det, (rb - ab * ra) / det);
            Some([0, 1, 2].map(|k| start[k] + x * a[k] + y * b[k]))
        }
        _ => {
            // The best conditioned three.
            let det3 = |a: V3, b: V3, c: V3| dot(a, cross(b, c));
            let mut best: Option<(f64, [usize; 3])> = None;
            for i in 0..list.len() { for j in i + 1..list.len() { for k in j + 1..list.len() {
                let d = det3(list[i].0, list[j].0, list[k].0).abs();
                if best.map_or(true, |b| d > b.0) { best = Some((d, [i, j, k])); }
            } } }
            let (d, [i, j, k]) = best?;
            if d < 0.05 { return None; }
            let ((a, da), (b, db), (c, dc)) = (list[i], list[j], list[k]);
            let det = det3(a, b, c);
            let (bc, ca, ab) = (cross(b, c), cross(c, a), cross(a, b));
            Some([0, 1, 2].map(|q| (da * bc[q] + db * ca[q] + dc * ab[q]) / det))
        }
    }
}

/// The worst quality of a node's elements with the node at `pos` (0 or less when one turns over).
fn worst_quality(mesh: &Mesh, incident: &[u32], node: usize, pos: V3) -> f64 {
    let mut w = f64::INFINITY;
    for &e in incident {
        let t = mesh.tets[e as usize];
        let p: Vec<V3> = t.iter().map(|&i| if i as usize == node { pos } else { mesh.nodes[i as usize] }).collect();
        let v = volume(p[0], p[1], p[2], p[3]);
        let mut sum = 0.0;
        for (a, b) in [(0, 1), (1, 2), (0, 2), (0, 3), (1, 3), (2, 3)] { let d = sub(p[a], p[b]); sum += dot(d, d); }
        w = w.min(if v <= 0.0 || sum <= 0.0 { -1.0 } else { 12.0 * (3.0 * v).powf(2.0 / 3.0) / sum });
    }
    w
}

/// Centroid, area and normal of every face again (after its nodes moved).
/// Gap across a crevice where the mesh's filling ends, in local element sizes.
const BRIDGE_GAP: f64 = 0.5;

/// Crevices narrower than an element (a spring's wire lying on its end plate, meeting it at a few
/// degrees) are filled by the mesh: triangles bridge from one face to the other. Where they attach
/// depends on the grid, so the filling's edge zigzags and notches. Each attaching node goes along its
/// face to where the gap to the other face is half an element: both edges of the filling then run at
/// the same gap and the filling is an even strip. Only crevices (the two faces turned towards each
/// other), not concave edges, whose triangles must stay on the edge.
/// Whether a surface triangle bridges a crevice narrower than the elements (two faces of the body turned
/// towards each other, such as where a spring's wire runs into its end plate at a grazing angle): its
/// centre outside the body, its corners on the two faces. Returns the two faces' patches. Such a
/// triangle closes the crevice on purpose (bridge_lines); it is not a defect of the surface.
pub fn crevice_bridge(solid: &Solid, x: &[V3; 3], hl: f64) -> Option<(u32, u32)> {
    let c = [0, 1, 2].map(|k| (x[0][k] + x[1][k] + x[2][k]) / 3.0);
    if solid.sdf(c) <= 0.05 * hl { return None; }
    let pats: Vec<u32> = x.iter().map(|&p| solid.patch(p)).collect();
    let (a, b) = (pats[0], pats.iter().copied().find(|&q| q != pats[0]).unwrap_or(pats[0]));
    if a == b || a == crate::geom::NO_PATCH || b == crate::geom::NO_PATCH { return None; }
    // The two faces turned towards each other (a crevice, not a concave edge).
    let n_of = |q: u32, at: V3| -> Option<V3> {
        let e = hl * 1e-3;
        let mut g = [0.0; 3];
        for k in 0..3 { let (mut u, mut v) = (at, at); u[k] += e; v[k] -= e; g[k] = (solid.patch_surface(u, q)? - solid.patch_surface(v, q)?) / (2.0 * e); }
        (norm(g) > 1e-9).then(|| normalize(g))
    };
    let (na, nb) = (n_of(a, c)?, n_of(b, c)?);
    (dot(na, nb) <= -0.5).then_some((a, b))
}

fn bridge_lines(mesh: &mut Mesh, bodies: &[BodyMesh], hloc: &[f64], air: u32, frozen: &[bool]) {
    let is_outer: Vec<bool> = (0..mesh.tris.len()).map(|ti| (mesh.tri_region[ti] as usize) < bodies.len() && (mesh.tri_other[ti] == NONE || mesh.tri_other[ti] == air)).collect();
    let outer = |ti: usize| is_outer[ti];
    let nn = mesh.nodes.len();
    // Per node: (body, own patch, other patch) of a bridge it attaches.
    let mut attach: Vec<Option<(u32, u32, u32)>> = vec![None; nn];
    let mut bridge = vec![false; mesh.tris.len()];
    for ti in 0..mesh.tris.len() {
        if !outer(ti) { continue; }
        let r = mesh.tri_region[ti];
        let solid = bodies[r as usize].solid;
        let t = mesh.tris[ti];
        let x = t.map(|n| mesh.nodes[n as usize]);
        let hl = t.iter().map(|&n| hloc[n as usize]).fold(0.0, f64::max).max(1e-12);
        let Some((a, b)) = crevice_bridge(solid, &x, hl) else { continue };
        bridge[ti] = true;
        for (i, &n) in t.iter().enumerate() {
            let p = x[i];
            let on_a = solid.patch_surface(p, a).map_or(false, |d| d.abs() < 0.02 * hl);
            let on_b = solid.patch_surface(p, b).map_or(false, |d| d.abs() < 0.02 * hl);
            if on_a == on_b { continue; }
            if attach[n as usize].is_none() { attach[n as usize] = Some(if on_a { (r, a, b) } else { (r, b, a) }); }
        }
    }
    if attach.iter().all(|a| a.is_none()) { return; }
    // Nodes on two bodies, or on interfaces, stay.
    let mut node_body = vec![NONE; nn];
    for ti in 0..mesh.tris.len() {
        for &n in &mesh.tris[ti] {
            let r = if outer(ti) { mesh.tri_region[ti] } else { NONE - 1 };
            let nb = &mut node_body[n as usize];
            if *nb == NONE { *nb = r; } else if *nb != r { *nb = NONE - 1; }
        }
    }
    let incident = node_tets(mesh);
    let mut node_tris: Vec<Vec<u32>> = vec![Vec::new(); nn];
    for (ti, t) in mesh.tris.iter().enumerate() { for &n in t { node_tris[n as usize].push(ti as u32); } }
    for _ in 0..3 {
        let mut stuck = vec![false; nn];
        for n in 0..nn {
            let Some((r, own, other)) = attach[n] else { continue };
            if node_body[n] != r || frozen.get(n).copied().unwrap_or(false) { continue; }
            let solid = bodies[r as usize].solid;
            let hl = hloc[n].max(0.5 * mesh.h);
            let gap = BRIDGE_GAP * hl;
            let p0 = mesh.nodes[n];
            // Along the own face to the gap: Newton on the distance to the other face, its gradient
            // turned into the face, back onto the face after each step.
            let e = hl * 1e-3;
            let grad = |q: u32, at: V3| -> Option<V3> {
                let mut g = [0.0; 3];
                for k in 0..3 { let (mut u, mut v) = (at, at); u[k] += e; v[k] -= e; g[k] = (solid.patch_surface(u, q)? - solid.patch_surface(v, q)?) / (2.0 * e); }
                Some(g)
            };
            let mut p = p0;
            let mut ok = false;
            for _ in 0..30 {
                let Some(f) = solid.patch_surface(p, other) else { break };
                if (f - gap).abs() < 1e-3 * hl { ok = true; break; }
                let (Some(gf), Some(gn)) = (grad(other, p), grad(own, p)) else { break };
                let nrm = normalize(gn);
                let tg = sub(gf, [0, 1, 2].map(|k| dot(gf, nrm) * nrm[k]));
                let tt = dot(tg, tg);
                if tt < 1e-8 { break; }
                let step = ((f - gap) / tt).clamp(-0.5 * hl / tt.sqrt(), 0.5 * hl / tt.sqrt());
                let q = [0, 1, 2].map(|k| p[k] - step * tg[k]);
                let Some(q) = onto_patch(solid, q, own, e) else { break };
                p = q;
                if norm(sub(p, p0)) > hl { break; }
            }
            if !ok || norm(sub(p, p0)) > hl || norm(sub(p, p0)) < 1e-6 * hl { continue; }
            if solid.sdf(p).abs() > 0.02 * hl { continue; }
            let now = worst_quality(mesh, &incident[n], n, p0).min(0.08);
            let fine = |c: V3| worst_quality(mesh, &incident[n], n, c) >= now && node_tris[n].iter().all(|&t| {
                let t = t as usize;
                if bridge[t] || !outer(t) { return true; }
                let q: Vec<V3> = mesh.tris[t].iter().map(|&i| if i as usize == n { c } else { mesh.nodes[i as usize] }).collect();
                let nrm = cross(sub(q[1], q[0]), sub(q[2], q[0]));
                let cen = [0, 1, 2].map(|k| (q[0][k] + q[1][k] + q[2][k]) / 3.0);
                dot(nrm, solid.gradient(cen, e)) > 0.0
            });
            match [1.0, 0.7, 0.4].iter().map(|&f| [0, 1, 2].map(|k| p0[k] + f * (p[k] - p0[k]))).find(|c| fine(*c)) {
                Some(c) => {
                    // (A partial move leaves the node between the surface's chord and the surface: back on it.)
                    mesh.nodes[n] = onto_patch(solid, c, own, e).filter(|q| fine(*q)).unwrap_or(c);
                }
                None => stuck[n] = true,
            }
        }
        if !stuck.iter().any(|s| *s) { break; }
        let mut room = vec![false; nn];
        for n in 0..nn { if stuck[n] { for &e in &incident[n] { for &m in &mesh.tets[e as usize] { room[m as usize] = !frozen.get(m as usize).copied().unwrap_or(false); } } } }
        smooth(mesh, &incident, 1, Some(&room));
    }
    refresh_faces(mesh);
}

fn refresh_faces(mesh: &mut Mesh) {
    for fi in 0..mesh.faces.len() {
        let mut area = 0.0;
        let mut c = [0.0; 3];
        let mut nrm = [0.0; 3];
        for &t in &mesh.faces[fi].tris {
            let (n, a, cc) = tri_normal_area(mesh, &mesh.tris[t as usize]);
            area += a;
            for k in 0..3 { c[k] += cc[k] * a; nrm[k] += n[k] * a; }
        }
        for k in 0..3 { c[k] /= area.max(1e-300); }
        let f = &mut mesh.faces[fi];
        f.area = area;
        f.centroid = c;
        f.normal = normalize(nrm);
    }
}

fn node_tets(mesh: &Mesh) -> Vec<Vec<u32>> {
    let mut inc = vec![Vec::new(); mesh.nodes.len()];
    for (e, t) in mesh.tets.iter().enumerate() { for &n in t { inc[n as usize].push(e as u32); } }
    inc
}

/// Whether moving `node` to `p` keeps its elements valid. Elements whose four corners all lie on the
/// boundary may flatten (they lie along the surface and are dropped afterwards, drop_slivers).
/// Whether moving `node` to `p` keeps its elements valid. Elements with every corner on a surface may
/// turn slightly (they are dropped as slivers), except inside an enclosure (`strict`): there a dropped
/// element leaves a hole in the air or a thin body, which the field equations see as a cut.
fn valid_after(mesh: &Mesh, incident: &[u32], node: usize, p: V3, min_ratio: f64, orig: &[f64], on_boundary: &[bool], skin: &[bool], strict: bool, hex: bool) -> bool {
    for &e in incident {
        let t = mesh.tets[e as usize];
        let q: Vec<V3> = t.iter().map(|&i| if i as usize == node { p } else { mesh.nodes[i as usize] }).collect();
        let v = volume(q[0], q[1], q[2], q[3]);
        if v >= min_ratio * orig[e as usize] { continue; }
        if !hex && skin[e as usize] && t.iter().all(|&i| on_boundary[i as usize]) && v > if strict { 1e-3 * orig[e as usize].abs() } else { -0.02 * orig[e as usize].abs() } { continue; }
        return false;
    }
    true
}

/// `hex`: every element keeps a tenth of its volume (the hex method drops no slivers afterwards).
/// Returns the nodes an element kept from reaching their surface.
/// `fixed`: nodes that stay (the hex method's whole cells; empty: none).
fn snap(mesh: &mut Mesh, bodies: &[BodyMesh], hloc: &[f64], incident: &[Vec<u32>], air: u32, fixed: &[bool]) -> Vec<bool> {
    let hex = false;
    let orig: Vec<f64> = (0..mesh.tets.len()).map(|e| mesh.tet_volume(e)).collect();
    let mut on_boundary = vec![false; mesh.nodes.len()];
    for t in &mesh.tris { for &n in t { on_boundary[n as usize] = true; } }
    let skin = skin_elements(mesh, air);
    // The body each boundary node lies on (the lowest body index among its solid sides).
    let mut target = vec![NONE; mesh.nodes.len()];
    for (ti, t) in mesh.tris.iter().enumerate() {
        let (r, o) = (mesh.tri_region[ti], mesh.tri_other[ti]);
        if r == air && o == NONE { continue; }
        // A solid side of this triangle.
        let body = if r != air && r != NONE { if o != air && o != NONE { r.min(o) } else { r } } else { o };
        if body == NONE || body == air { continue; }
        for &n in t { let cur = &mut target[n as usize]; if *cur == NONE || body < *cur { *cur = body; } }
    }
    // Nodes on the enclosure's outer walls stay.
    for (ti, t) in mesh.tris.iter().enumerate() {
        if mesh.tri_other[ti] == NONE && mesh.tri_region[ti] == air { for &n in t { target[n as usize] = NONE; } }
    }
    // Which way each node's surface faces (out of its body): in a wall thinner than a cell the nearest
    // surface can be the wall's other side, and a node taken there would fold the surface through it.
    let mut facing = vec![[0.0; 3]; mesh.nodes.len()];
    for (ti, t) in mesh.tris.iter().enumerate() {
        let (r, o) = (mesh.tri_region[ti], mesh.tri_other[ti]);
        let (nr, area, _) = tri_normal_area(mesh, t);
        for &n in t {
            let b = target[n as usize];
            let s = if r == b { 1.0 } else if o == b { -1.0 } else { continue };
            for k in 0..3 { facing[n as usize][k] += s * area * nr[k]; }
        }
    }
    let mut stuck = vec![false; mesh.nodes.len()];
    for pass in 0..3 {
        for n in 0..mesh.nodes.len() {
            let b = target[n];
            if b == NONE || fixed.get(n).copied().unwrap_or(false) { continue; }
            let solid = bodies[b as usize].solid;
            let p = mesh.nodes[n];
            let d = solid.sdf(p);
            let hl = hloc[n];
            // How far a node may travel: a little more than a cell (never less than half the mesh size:
            // next to a body's own grid planes the local spacing can be tiny).
            let reach = 1.2 * hl.max(0.5 * mesh.h);
            if d.abs() < 1e-9 * hl || d.abs() > reach { continue; }
            let mut q = solid.project(p, hl * 1e-3);
            let fa = facing[n];
            if norm(fa) > 0.0 {
                let fa = normalize(fa);
                if dot(normalize(solid.gradient(q, hl * 1e-3)), fa) < 0.0 {
                    // The nearest surface faces the other way (the far side of a thin wall): the surface on
                    // the node's own side instead, along the way it faces (inside → outside).
                    let steps = 24;
                    let at = |s: f64| [0, 1, 2].map(|k| p[k] + s * fa[k]);
                    let mut best: Option<(f64, f64)> = None;
                    for i in 0..steps {
                        let (s0, s1) = (-reach + 2.0 * reach * i as f64 / steps as f64, -reach + 2.0 * reach * (i + 1) as f64 / steps as f64);
                        if solid.sdf(at(s0)) < 0.0 && solid.sdf(at(s1)) >= 0.0 && best.map_or(true, |b| s0.abs().min(s1.abs()) < b.0.abs().min(b.1.abs())) { best = Some((s0, s1)); }
                    }
                    let Some((mut s0, mut s1)) = best else { continue };
                    for _ in 0..30 { let m = 0.5 * (s0 + s1); if solid.sdf(at(m)) < 0.0 { s0 = m; } else { s1 = m; } }
                    q = solid.project(at(0.5 * (s0 + s1)), hl * 1e-3);
                    if dot(normalize(solid.gradient(q, hl * 1e-3)), fa) < 0.0 { continue; }
                }
            }
            if norm(sub(q, p)) > reach { continue; }
            let ratio: f64 = [0.15, 0.05, 0.01][pass];
            let mut whole = false;
            for f in [1.0, 0.75, 0.5, 0.25] {
                let c = [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f];
                if valid_after(mesh, &incident[n], n, c, if hex { ratio.max(0.1) } else { ratio }, &orig, &on_boundary, &skin, air != NONE, hex) { mesh.nodes[n] = c; whole = f == 1.0; break; }
            }
            stuck[n] = !whole;
        }
    }
    stuck
}

/// `only`: just these nodes may move (inner ones next to surface nodes that need room; the rest of the
/// mesh is left alone, which is much cheaper). None: every inner node.

fn smooth(mesh: &mut Mesh, incident: &[Vec<u32>], passes: u32, only: Option<&[bool]>) {
    let mut on_boundary = vec![false; mesh.nodes.len()];
    for t in &mesh.tris { for &n in t { on_boundary[n as usize] = true; } }
    // The nodes that may move: inner ones (of elements touching the surface only, when asked).
    let mut active = only.map_or_else(|| vec![true; mesh.nodes.len()], |o| o.to_vec());
    for n in 0..active.len() { if on_boundary[n] { active[n] = false; } }
    let mut nbrs: Vec<Vec<u32>> = vec![Vec::new(); mesh.nodes.len()];
    for t in &mesh.tets { for &a in t { if !active[a as usize] { continue; } for &b in t { if a != b { nbrs[a as usize].push(b); } } } }
    for v in nbrs.iter_mut() { v.sort_unstable(); v.dedup(); }
    for _ in 0..passes {
        for n in 0..mesh.nodes.len() {
            if !active[n] || nbrs[n].is_empty() { continue; }
            let mut c = [0.0; 3];
            for &m in &nbrs[n] { for k in 0..3 { c[k] += mesh.nodes[m as usize][k]; } }
            for k in 0..3 { c[k] /= nbrs[n].len() as f64; }
            let p = mesh.nodes[n];
            let q = [p[0] + 0.5 * (c[0] - p[0]), p[1] + 0.5 * (c[1] - p[1]), p[2] + 0.5 * (c[2] - p[2])];
            // Accept only if the worst touching element gets better.
            let worst = |pos: V3| -> f64 {
                let mut w = f64::INFINITY;
                for &e in &incident[n] {
                    let t = mesh.tets[e as usize];
                    let pts: Vec<V3> = t.iter().map(|&i| if i as usize == n { pos } else { mesh.nodes[i as usize] }).collect();
                    let v = volume(pts[0], pts[1], pts[2], pts[3]);
                    let mut s = 0.0;
                    for (a, b) in [(0, 1), (1, 2), (0, 2), (0, 3), (1, 3), (2, 3)] { let d = sub(pts[a], pts[b]); s += dot(d, d); }
                    w = w.min(if v <= 0.0 { -1.0 } else { 12.0 * (3.0 * v).powf(2.0 / 3.0) / s });
                }
                w
            };
            if worst(q) > worst(p) { mesh.nodes[n] = q; }
        }
    }
}

fn tri_normal_area(mesh: &Mesh, t: &[u32; 3]) -> (V3, f64, V3) {
    let (a, b, c) = (mesh.nodes[t[0] as usize], mesh.nodes[t[1] as usize], mesh.nodes[t[2] as usize]);
    let n = cross(sub(b, a), sub(c, a));
    let area = 0.5 * norm(n);
    (normalize(n), area, [(a[0] + b[0] + c[0]) / 3.0, (a[1] + b[1] + c[1]) / 3.0, (a[2] + b[2] + c[2]) / 3.0])
}

fn group_faces(mesh: &mut Mesh, bodies: &[BodyMesh], air: u32, feature_angle: f64) {
    let nt = mesh.tris.len();
    let info: Vec<(V3, f64, V3)> = mesh.tris.iter().map(|t| tri_normal_area(mesh, t)).collect();
    // The geometric patch each triangle lies on (from the body's primitives); NO_PATCH: by normals.
    let patch: Vec<u32> = (0..nt).map(|ti| {
        let (r, o) = (mesh.tri_region[ti], mesh.tri_other[ti]);
        let body = if r != air && r != NONE { r } else { o };
        if body == NONE || body == air { crate::geom::NO_PATCH } else { bodies[body as usize].solid.patch(info[ti].2) }
    }).collect();
    // Edge → triangles on the same side (region, other).
    let mut edges: HashMap<(u32, u32, u32, u32), Vec<u32>> = HashMap::with_capacity(nt * 2);
    for (ti, t) in mesh.tris.iter().enumerate() {
        for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
            edges.entry((a.min(b), a.max(b), mesh.tri_region[ti], mesh.tri_other[ti])).or_default().push(ti as u32);
        }
    }
    let cos_limit = feature_angle.to_radians().cos();
    let mut face_of = vec![NONE; nt];
    let mut faces: Vec<Vec<u32>> = Vec::new();
    for seed in 0..nt {
        if face_of[seed] != NONE { continue; }
        let id = faces.len() as u32;
        let mut list = vec![seed as u32];
        face_of[seed] = id;
        let mut i = 0;
        while i < list.len() {
            let ti = list[i] as usize;
            i += 1;
            let t = mesh.tris[ti];
            for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                if let Some(nbr) = edges.get(&(a.min(b), a.max(b), mesh.tri_region[ti], mesh.tri_other[ti])) {
                    for &tj in nbr {
                        let tj = tj as usize;
                        if face_of[tj] != NONE { continue; }
                        let same = if patch[ti] != crate::geom::NO_PATCH || patch[tj] != crate::geom::NO_PATCH { patch[ti] == patch[tj] } else { dot(info[ti].0, info[tj].0) >= cos_limit };
                        if same {
                            face_of[tj] = id;
                            list.push(tj as u32);
                        }
                    }
                }
            }
        }
        faces.push(list);
    }
    // Small faces (snapping leftovers along curved edges) merge into the neighbour they share most edge with.
    let mut side_area: HashMap<(u32, u32), f64> = HashMap::new();
    for ti in 0..nt { *side_area.entry((mesh.tri_region[ti], mesh.tri_other[ti])).or_default() += info[ti].1; }
    // A face that is the only one on its geometric patch (a spring's end disc, a small cap) is real geometry,
    // not a leftover: it stays, however small.
    let mut per_patch: HashMap<u32, usize> = HashMap::new();
    for f in &faces { let p = patch[f[0] as usize]; if p != crate::geom::NO_PATCH { *per_patch.entry(p).or_default() += 1; } }
    let own_patch = |f: &[u32]| { let p = patch[f[0] as usize]; p != crate::geom::NO_PATCH && per_patch.get(&p) == Some(&1) && f.iter().all(|&t| patch[t as usize] == p) };
    for _ in 0..3 {
        let areas: Vec<f64> = faces.iter().map(|f| f.iter().map(|&t| info[t as usize].1).sum()).collect();
        let mut changed = false;
        for fi in 0..faces.len() {
            if faces[fi].is_empty() { continue; }
            let t0 = faces[fi][0] as usize;
            let side = (mesh.tri_region[t0], mesh.tri_other[t0]);
            let total = side_area[&side];
            let small = (areas[fi] <= 0.004 * total || faces[fi].len() <= 6) && !own_patch(&faces[fi]);
            let mut shared: HashMap<u32, f64> = HashMap::new();
            let mut perimeter = 0.0;
            for &ti in &faces[fi] {
                let t = mesh.tris[ti as usize];
                for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                    if let Some(nbr) = edges.get(&(a.min(b), a.max(b), side.0, side.1)) {
                        for &tj in nbr {
                            let g = face_of[tj as usize];
                            if g != fi as u32 && g != NONE {
                                let len = norm(sub(mesh.nodes[a as usize], mesh.nodes[b as usize]));
                                *shared.entry(g).or_default() += len;
                                perimeter += len;
                            }
                        }
                    }
                }
            }
            // A strip narrower than about a third of an element is a snapping leftover, not a face.
            let narrow = perimeter > 0.0 && 2.0 * areas[fi] / perimeter < 0.35 * mesh.h;
            if !small && !narrow { continue; }
            if let Some((&g, _)) = shared.iter().max_by(|a, b| a.1.partial_cmp(b.1).unwrap().then(b.0.cmp(a.0))) {
                let moved = std::mem::take(&mut faces[fi]);
                for &t in &moved { face_of[t as usize] = g; }
                faces[g as usize].extend(moved);
                changed = true;
            }
        }
        if !changed { break; }
    }
    // Compact and describe.
    let mut out: Vec<Face> = Vec::new();
    let mut tri_face = vec![NONE; nt];
    // Order: by region, then other, then size (largest first) — stable ids for the same geometry.
    let mut order: Vec<usize> = (0..faces.len()).filter(|&f| !faces[f].is_empty()).collect();
    order.sort_by(|&a, &b| {
        let (ta, tb) = (faces[a][0] as usize, faces[b][0] as usize);
        (mesh.tri_region[ta], mesh.tri_other[ta]).cmp(&(mesh.tri_region[tb], mesh.tri_other[tb])).then(faces[b].len().cmp(&faces[a].len()))
    });
    for fi in order {
        let list = &faces[fi];
        let mut area = 0.0;
        let mut c = [0.0; 3];
        let mut nrm = [0.0; 3];
        for &t in list {
            let (n, a, cc) = info[t as usize];
            area += a;
            for k in 0..3 { c[k] += cc[k] * a; nrm[k] += n[k] * a; }
        }
        for k in 0..3 { c[k] /= area.max(1e-300); }
        let id = out.len() as u32;
        for &t in list { tri_face[t as usize] = id; }
        let t0 = list[0] as usize;
        out.push(Face { region: mesh.tri_region[t0], other: mesh.tri_other[t0], area, centroid: c, normal: normalize(nrm), tris: list.clone(), ..Face::default() });
    }
    mesh.faces = out;
    mesh.tri_face = tri_face;
}

fn make_quadratic(mesh: &mut Mesh, bodies: &[BodyMesh], air: u32) {
    let mut mid: HashMap<(u32, u32), u32> = HashMap::with_capacity(mesh.tets.len() * 2);
    let mut tet10 = Vec::with_capacity(mesh.tets.len());
    for t in &mesh.tets {
        let mut e10 = [0u32; 10];
        e10[..4].copy_from_slice(t);
        for (s, &(a, b)) in TET10_EDGES.iter().enumerate() {
            let (x, y) = (t[a].min(t[b]), t[a].max(t[b]));
            let next = mesh.nodes.len() as u32;
            let id = *mid.entry((x, y)).or_insert_with(|| {
                let (p, q) = (mesh.nodes[x as usize], mesh.nodes[y as usize]);
                mesh.nodes.push([(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0, (p[2] + q[2]) / 2.0]);
                next
            });
            e10[4 + s] = id;
        }
        tet10.push(e10);
    }
    let mut tri_mid = Vec::with_capacity(mesh.tris.len());
    // The geometric patches on each side of a surface edge (two on a feature edge).
    let fpatch = if mesh.tri_face.len() == mesh.tris.len() { face_patches(mesh, bodies, air) } else { Vec::new() };
    let mut edge_patches: HashMap<(u32, u32), Vec<u32>> = HashMap::new();
    for (ti, t) in mesh.tris.iter().enumerate() {
        let Some(&p) = mesh.tri_face.get(ti).and_then(|&f| fpatch.get(f as usize)) else { continue };
        for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
            let v = edge_patches.entry((a.min(b), a.max(b))).or_default();
            if !v.contains(&p) { v.push(p); }
        }
    }
    for (ti, t) in mesh.tris.iter().enumerate() {
        let mut m = [0u32; 3];
        for (s, (a, b)) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])].into_iter().enumerate() {
            let id = mid[&(a.min(b), a.max(b))];
            m[s] = id;
            // Curved surfaces: the mid-side node goes onto the body surface (a small move only).
            let (r, o) = (mesh.tri_region[ti], mesh.tri_other[ti]);
            let body = if r != air && r != NONE { r } else { o };
            if body != NONE && body != air && !(r == air && o == NONE) {
                let solid = bodies[body as usize].solid;
                let p = mesh.nodes[id as usize];
                let len = norm(sub(mesh.nodes[a as usize], mesh.nodes[b as usize]));
                let d = solid.sdf(p);
                let pats = edge_patches.get(&(a.min(b), a.max(b))).cloned().unwrap_or_default();
                let known = !pats.is_empty() && !pats.contains(&crate::geom::NO_PATCH);
                // (A chord of a rim lies on the flat face, so it looks on the surface: it still has to bow
                // out onto the edge.)
                let feature = known && pats.len() == 2;
                if (d.abs() > 1e-9 * len || feature) && d.abs() < 0.15 * len {
                    // On a feature edge onto the meeting of its two faces' surfaces, inside a face onto
                    // that face's own surface (the nearest body surface may belong to the next face).
                    let q = match pats.len() {
                        2 if known => solid.meet_patches(p, &pats, 0.15 * len),
                        1 if known => onto_patch(solid, p, pats[0], len * 1e-3),
                        _ => None,
                    }.unwrap_or_else(|| solid.project(p, len * 1e-3));
                    if norm(sub(q, p)) < 0.15 * len && solid.sdf(q).abs() < 1e-3 * len { mesh.nodes[id as usize] = q; }
                }
            }
        }
        tri_mid.push(m);
    }
    // Curved edges must not turn an element inside out: where the Jacobian goes negative (at the
    // corners or the integration points), its mid-side nodes go back to the straight edge.
    let straight = |mesh: &Mesh, e: &[u32; 10], s: usize| -> V3 {
        let (a, b) = TET10_EDGES[s];
        let (p, q) = (mesh.nodes[e[a] as usize], mesh.nodes[e[b] as usize]);
        [(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0, (p[2] + q[2]) / 2.0]
    };
    for _ in 0..4 {
        let mut fixed_any = false;
        for e in &tet10 {
            let x: Vec<V3> = e.iter().map(|&n| mesh.nodes[n as usize]).collect();
            let ok = crate::fem::node_coords(10).iter().chain(crate::fem::rule(2).iter().map(|q| &q.l).collect::<Vec<_>>().into_iter())
                .map(|l| crate::fem::point(&x, l, 1.0).map(|g| g.w).unwrap_or(-1.0))
                .fold((f64::INFINITY, 0.0f64), |(lo, hi), d| (lo.min(d), hi.max(d)));
            // Invalid, or so distorted that the strains at its corners would be meaningless.
            let ok = ok.0 > 0.25 * ok.1;
            if !ok {
                for s in 0..6 { let m = straight(mesh, e, s); mesh.nodes[e[4 + s] as usize] = m; }
                fixed_any = true;
            }
        }
        if !fixed_any { break; }
    }
    mesh.tet10 = tet10;
    mesh.tri_mid = tri_mid;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::Node;

    fn solid(json: &str) -> Solid { Solid::new(&serde_json::from_str::<Node>(json).unwrap()).unwrap() }

    fn opts(size: f64) -> MeshOptions {
        MeshOptions { size, order: 1, snap: true, smooth: 2, feature_angle: 35.0, enclosure: None, max_nodes: 2_000_000, split: vec![], hex: false, inflation: None, refine: vec![], sizing: vec![], cracks: vec![] }
    }

    #[test]
    fn box_mesh_has_exact_volume_and_six_faces() {
        let s = solid(r#"{"type":"box","size":[10,4,2]}"#);
        let n: Node = serde_json::from_str(r#"{"type":"box","size":[10,4,2]}"#).unwrap();
        let mut planes = [vec![], vec![], vec![]];
        crate::geom::grid_planes(&n, &mut planes);
        let b = BodyMesh { solid: &s, planes, size: None };
        let mut ctx = crate::Ctx::silent();
        let m = generate(&[b], &opts(1.0), &mut ctx).unwrap();
        let v: f64 = (0..m.tets.len()).map(|e| m.tet_volume(e)).sum();
        assert!((v - 80.0).abs() < 80.0 * 1e-5, "volume {v}");
        assert_eq!(m.faces.len(), 6);
        assert!(m.tets.iter().enumerate().all(|(e, _)| m.tet_volume(e) > 0.0));
    }

    #[test]
    fn cylinder_mesh_is_close_and_valid() {
        let s = solid(r#"{"type":"cylinder","radius":5,"height":10}"#);
        let n: Node = serde_json::from_str(r#"{"type":"cylinder","radius":5,"height":10}"#).unwrap();
        let mut planes = [vec![], vec![], vec![]];
        crate::geom::grid_planes(&n, &mut planes);
        let b = BodyMesh { solid: &s, planes, size: None };
        let mut ctx = crate::Ctx::silent();
        let mut o = opts(0.8);
        o.order = 2;
        let m = generate(&[b], &o, &mut ctx).unwrap();
        let v: f64 = (0..m.tets.len()).map(|e| m.tet_volume(e)).sum();
        let exact = std::f64::consts::PI * 25.0 * 10.0;
        assert!((v - exact).abs() / exact < 0.03, "volume {v} vs {exact}");
        assert!(m.tets.iter().enumerate().all(|(e, _)| m.tet_volume(e) > 0.0));
        // Side, top and bottom.
        assert_eq!(m.faces.len(), 3, "faces {:?}", m.faces.iter().map(|f| (f.area, f.normal)).collect::<Vec<_>>());
        assert!(!m.tet10.is_empty());
    }

    #[test]
    fn curved_surfaces_have_no_spikes() {
        // Every surface node of a sphere and a torus lies on the surface (within a third of a cell):
        // no element corner is left sticking out.
        for (shape, size) in [(r#"{"type":"sphere","radius":25}"#, 2.2), (r#"{"type":"sphere","radius":25}"#, 3.7), (r#"{"type":"torus","major":40,"minor":10}"#, 2.5), (r#"{"type":"cone","r1":25,"r2":10,"height":50}"#, 2.17), (r#"{"type":"cylinder","radius":20,"height":60}"#, 2.06)] {
            let s = solid(shape);
            let b = BodyMesh { solid: &s, planes: [vec![], vec![], vec![]], size: None };
            let m = generate(&[b], &opts(size), &mut crate::Ctx::silent()).unwrap();
            let worst = m.tris.iter().flat_map(|t| t.iter()).map(|&n| s.sdf(m.nodes[n as usize]).abs()).fold(0.0, f64::max);
            assert!(worst < size / 3.0, "{shape} h {size}: a surface node {worst} off the surface");
            // No surface triangle faces into the body (a fold, drawn as a dark speck).
            let folds = m.tris.iter().filter(|t| {
                let (a, b, c) = (m.nodes[t[0] as usize], m.nodes[t[1] as usize], m.nodes[t[2] as usize]);
                let cen = [0, 1, 2].map(|k| (a[k] + b[k] + c[k]) / 3.0);
                dot(cross(sub(b, a), sub(c, a)), s.gradient(cen, size * 1e-3)) < 0.0
            }).count();
            assert_eq!(folds, 0, "{shape} h {size}: folded surface triangles");
            assert!(m.tets.iter().enumerate().all(|(e, _)| m.tet_volume(e) > 0.0));
        }
    }

    #[test]
    fn stepped_shaft_surface_is_whole() {
        // A shaft of three turned cylinders (along X): its own grid planes sit close to the grid lines,
        // which once left a row of nodes unsnapped (a groove along the largest step).
        let job = r#"{ "analysis": "mesh", "unit": 0.001, "mesh": { "size": 5.71, "order": 1 },
          "bodies": [{ "id": "s", "material": "steel", "shape": { "type": "union", "children": [
            { "type": "cylinder", "radius": 20, "height": 80, "placement": { "position": [-90, 0, 0], "rotation": [0, 90, 0] } },
            { "type": "cylinder", "radius": 15, "height": 120, "placement": { "position": [10, 0, 0], "rotation": [0, 90, 0] } },
            { "type": "cylinder", "radius": 12.5, "height": 60, "placement": { "position": [100, 0, 0], "rotation": [0, 90, 0] } } ] } }] }"#;
        let job: crate::model::Job = serde_json::from_str(job).unwrap();
        let solid = crate::geom::Solid::new(&job.bodies[0].shape).unwrap();
        let model = crate::model::Model::build(job, &mut crate::Ctx::silent()).unwrap();
        let m = &model.mesh;
        let worst = m.tris.iter().flat_map(|t| t.iter()).map(|&n| solid.sdf(m.nodes[n as usize]).abs()).fold(0.0, f64::max);
        assert!(worst < 5.71 / 3.0, "a surface node {worst} mm off the surface");
    }

    #[test]
    fn enclosure_adds_air_region() {
        let s = solid(r#"{"type":"sphere","radius":2}"#);
        let b = BodyMesh { solid: &s, planes: [vec![], vec![], vec![]], size: None };
        let mut ctx = crate::Ctx::silent();
        let mut o = opts(0.8);
        o.enclosure = Some(([-5.0; 3], [5.0; 3]));
        let m = generate(&[b], &o, &mut ctx).unwrap();
        assert_eq!(m.nregions, 2);
        let v: f64 = (0..m.tets.len()).map(|e| m.tet_volume(e)).sum();
        // The enclosure stays whole (flat slivers removed at the surface are negligible).
        assert!((v - 1000.0).abs() < 1.0, "volume {v}");
        assert!(m.faces.iter().any(|f| f.region == 1 && f.other == NONE));
        assert!(m.faces.iter().any(|f| f.region == 0 && f.other == 1));
    }

    fn tube_mesh(outer: f64, inner: f64, height: f64, size: f64, order: u8) -> (Solid, Mesh) {
        let json = format!(r#"{{"type":"tube","outer":{outer},"inner":{inner},"height":{height}}}"#);
        let s = solid(&json);
        let n: Node = serde_json::from_str(&json).unwrap();
        let mut planes = [vec![], vec![], vec![]];
        crate::geom::grid_planes(&n, &mut planes);
        let mut o = opts(size);
        o.order = order;
        let m = generate(&[BodyMesh { solid: &s, planes, size: None }], &o, &mut crate::Ctx::silent()).unwrap();
        (s, m)
    }

    #[test]
    fn round_edges_lie_on_the_true_edges() {
        // A disc with a hole: where the flat faces meet the round ones the edge nodes lie on the circles
        // (no notches or bevels), no surface triangle is turned away from the surface under it, and
        // every face is one geometric patch.
        let (s, m) = tube_mesh(70.0, 30.0, 12.0, 8.0, 2);
        let sc = surface_check(&m, &[Some(&s)], NONE);
        assert!(sc.edge_off < 0.2, "edge nodes {} h off their edges", sc.edge_off);
        assert_eq!((sc.folded, sc.tilted, sc.wrong), (0, 0, 0), "{sc:?}");
        assert_eq!(m.faces.len(), 4);
        // A mid-side node between two rim nodes lies on the rim circle too (not on the chord), except in
        // the few elements that bowing would turn inside out (they keep straight sides).
        let on_rim = |p: V3| { let r = (p[0] * p[0] + p[1] * p[1]).sqrt(); (p[2].abs() - 6.0).abs() < 1e-6 && ((r - 70.0).abs() < 1e-6 || (r - 30.0).abs() < 1e-6) };
        let (mut worst, mut rims, mut straight) = (0.0f64, 0, 0);
        for (t, mid) in m.tris.iter().zip(&m.tri_mid) {
            for (k, (a, b)) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])].into_iter().enumerate() {
                let (pa, pb, pm) = (m.nodes[a as usize], m.nodes[b as usize], m.nodes[mid[k] as usize]);
                if !(on_rim(pa) && on_rim(pb)) { continue; }
                rims += 1;
                let r = (pm[0] * pm[0] + pm[1] * pm[1]).sqrt();
                let off = (r - 70.0).abs().min((r - 30.0).abs()).max((pm[2].abs() - 6.0).abs());
                if off > 1e-6 { straight += 1; }
                worst = worst.max(off);
            }
        }
        assert!(rims > 50, "rim edges {rims}");
        assert!(straight * 30 <= rims, "{straight} of {rims} rim mid-side nodes off the circles");
        // Those stay within a chord's sag (edges of about one element, 8, on radius 30).
        assert!(worst < 8.0 * 8.0 / (8.0 * 30.0), "a rim mid-side node {worst} off");
    }

    #[test]
    fn a_wall_thinner_than_a_cell_has_no_cracks() {
        // A pipe wall of 5 at element size 6: no boundary triangle inside the wall (a crack the snapping
        // squeezed out of a hole) and none turned against the surface.
        let (s, m) = tube_mesh(30.0, 25.0, 60.0, 6.0, 1);
        let deep = m.tris.iter().filter(|t| { let c = [0, 1, 2].map(|k| (m.nodes[t[0] as usize][k] + m.nodes[t[1] as usize][k] + m.nodes[t[2] as usize][k]) / 3.0); s.sdf(c) < -0.2 * 6.0 }).count();
        assert_eq!(deep, 0, "boundary triangles inside the wall");
        let sc = surface_check(&m, &[Some(&s)], NONE);
        assert_eq!((sc.folded, sc.tilted), (0, 0), "{sc:?}");
        assert!(m.tets.iter().enumerate().all(|(e, _)| m.tet_volume(e) > 0.0));
    }

    #[test]
    fn the_same_input_gives_the_same_mesh() {
        let (_, a) = tube_mesh(40.0, 25.0, 40.0, 3.0, 2);
        let (_, b) = tube_mesh(40.0, 25.0, 40.0, 3.0, 2);
        assert_eq!(a.nodes, b.nodes);
        assert_eq!(a.tri_face, b.tri_face);
    }
}

