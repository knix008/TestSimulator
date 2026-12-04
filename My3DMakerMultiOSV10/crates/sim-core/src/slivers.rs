//! Repair of flat elements (slivers) that snapping leaves behind: four corners pulled onto one curved
//! surface (a cylinder's side seen by a Kuhn tetrahedron), or two corners pulled onto the same point
//! where the surface's normal runs along a grid line. Their quality is next to nothing, and one such
//! element spoils a field solution's conditioning and its picture.
//!
//! Three local operations, each taken only when it raises the worst quality among the elements it
//! replaces, and never moving a body's surface off the points it already lies on:
//! - collapse of an edge next to no length (one corner joins the other; the elements on the edge go),
//! - 3→2 flip: an edge with three elements around it is removed (two elements on the triangle of the
//!   three far corners),
//! - 2→3 flip: a face is removed (three elements around the edge between the two far corners).
//!
//! A flip may hand a sliver's place to the other side of a surface only when all four of its corners lie
//! on surfaces (it then fills the space between two triangulations of the same surface points).

use crate::geom::{dot, norm, sub, V3};
use crate::mesh::{volume, Mesh, NONE};
use std::collections::HashSet;

/// Quality of a tetrahedron from its corners (1 regular, 0 flat or turned over): as `Mesh::quality`.
pub fn quality(p: [V3; 4]) -> f64 {
    let v = volume(p[0], p[1], p[2], p[3]);
    let mut s = 0.0;
    for (a, b) in [(0, 1), (1, 2), (0, 2), (0, 3), (1, 3), (2, 3)] { let d = sub(p[a], p[b]); s += dot(d, d); }
    if v <= 0.0 || s <= 0.0 { 0.0 } else { 12.0 * (3.0 * v).powf(2.0 / 3.0) / s }
}

/// Repairs the elements of quality below `limit`. `keep`: nodes that must stay (contact twins, the hex
/// method's whole cells); empty: none. Changes `mesh.tets` and `mesh.region` only (a collapsed node is
/// left unused): the caller finds the boundary again and compacts the nodes. Returns whether anything
/// changed.
pub fn clean(mesh: &mut Mesh, limit: f64, keep: &[bool]) -> bool {
    let mut changed = false;
    for _round in 0..6 {
        let n = clean_round(mesh, limit, keep);
        if n == 0 { break; }
        changed = true;
    }
    changed
}

fn kept(keep: &[bool], n: u32) -> bool { keep.get(n as usize).copied().unwrap_or(false) }

/// One sweep over the worst elements; returns the number of operations done.
fn clean_round(mesh: &mut Mesh, limit: f64, keep: &[bool]) -> usize {
    let ne = mesh.tets.len();
    let q: Vec<f64> = (0..ne).map(|e| mesh.quality(e)).collect();
    let mut bad: Vec<usize> = (0..ne).filter(|&e| q[e] < limit).collect();
    if bad.is_empty() { return 0; }
    bad.sort_by(|a, b| q[*a].partial_cmp(&q[*b]).unwrap().then(a.cmp(b)));
    let mut inc: Vec<Vec<u32>> = vec![Vec::new(); mesh.nodes.len()];
    for (e, t) in mesh.tets.iter().enumerate() { for &n in t { inc[n as usize].push(e as u32); } }
    // Surface (and interface) nodes and edges.
    let mut on_surface = vec![false; mesh.nodes.len()];
    let mut surface_edges: HashSet<(u32, u32)> = HashSet::new();
    // The region pairs each node lies between (a surface's two sides; NONE outside the mesh).
    let mut sides: Vec<Vec<(u32, u32)>> = vec![Vec::new(); mesh.nodes.len()];
    for (ti, t) in mesh.tris.iter().enumerate() {
        let (a, b) = (mesh.tri_region[ti], mesh.tri_other[ti]);
        for &n in t { let s = &mut sides[n as usize]; if !s.contains(&(a.min(b), a.max(b))) { s.push((a.min(b), a.max(b))); } }
    }
    for t in &mesh.tris {
        for i in 0..3 {
            on_surface[t[i] as usize] = true;
            let (a, b) = (t[i], t[(i + 1) % 3]);
            surface_edges.insert((a.min(b), a.max(b)));
        }
    }
    let mut dead = vec![false; ne];
    let mut touched = vec![false; ne];
    let mut new_tets: Vec<([u32; 4], u32)> = Vec::new();
    let mut ops = 0;
    let pts = |mesh: &Mesh, t: [u32; 4]| t.map(|i| mesh.nodes[i as usize]);
    // A positive (right-handed) element from four corners, or None when flat or turned over.
    let oriented = |mesh: &Mesh, t: [u32; 4]| -> Option<([u32; 4], f64)> {
        let p = pts(mesh, t);
        let v = volume(p[0], p[1], p[2], p[3]);
        let t = if v < 0.0 { [t[1], t[0], t[2], t[3]] } else { t };
        let qq = quality(pts(mesh, t));
        (qq > 0.0).then_some((t, qq))
    };
    // Collapses first, in a sweep of their own (they change the elements around both corners, which
    // the flips below look up).
    let collapses = std::cell::Cell::new(0usize);
    for phase in 0..2 {
    if phase == 1 && collapses.get() > 0 { break; }
    for &e in &bad {
        if touched[e] { continue; }
        let t = mesh.tets[e];
        let p = pts(mesh, t);
        // 1. An edge next to no length: collapse it.
        let mut edges: Vec<(f64, u32, u32)> = Vec::new();
        for i in 0..4 { for j in i + 1..4 { edges.push((norm(sub(p[i], p[j])), t[i], t[j])); } }
        edges.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        let longest = edges[5].0;
        if phase == 0 {
            if edges[0].0 < 0.05 * longest {
            let (_, u, v) = edges[0];
            if let Some(done) = try_collapse(mesh, &inc, &on_surface, &surface_edges, &touched, &dead, keep, u, v) {
                for &x in &done.removed { dead[x as usize] = true; touched[x as usize] = true; }
                for &(x, tt) in &done.changed { mesh.tets[x as usize] = tt; touched[x as usize] = true; }
                ops += 1;
                collapses.set(collapses.get() + 1);
            }
            }
            continue;
        }
        // The sliver may change sides when it is flat (its height a tenth of its longest edge at most)
        // and its four corners lie on one surface between its region and another.
        let height = { let a = (0..4).map(|i| { let f = crate::mesh::TET_FACES[i]; let (x, y, z) = (p[f[0]], p[f[1]], p[f[2]]); 0.5 * norm(crate::geom::cross(sub(y, x), sub(z, x))) }).fold(0.0, f64::max); if a > 0.0 { 3.0 * volume(p[0], p[1], p[2], p[3]).abs() / a } else { 0.0 } };
        let flat = height < 0.1 * longest;
        let between = |other: u32| -> bool { let r = mesh.region[e]; let k = (r.min(other), r.max(other)); flat && t.iter().all(|&n| sides[n as usize].contains(&k)) };
        // 2. Edge removal on the element's edges (3→2 for a ring of three, n→2n−4 in general).
        let mut done = false;
        for (_, u, v) in edges.iter().copied() {
            let ring: Vec<u32> = inc[u as usize].iter().copied().filter(|x| !dead[*x as usize] && mesh.tets[*x as usize].contains(&v)).collect();
            if ring.len() < 3 || ring.len() > 7 || ring.iter().any(|x| touched[*x as usize]) { continue; }
            let Some(poly) = ring_polygon(mesh, &ring, u, v) else { continue };
            let Some(region) = flip_region(mesh, &ring, e as u32, &between) else { continue };
            let old = ring.iter().map(|x| q[*x as usize]).fold(1.0, f64::min);
            let Some((worst, made)) = best_removal(mesh, &poly, u, v) else { continue };
            if worst <= old * 1.05 { continue; }
            for &x in &ring { dead[x as usize] = true; touched[x as usize] = true; }
            for t in made { new_tets.push((t, region)); }
            ops += 1;
            done = true;
            break;
        }
        if done { continue; }
        // 3. 2→3 flips across the element's faces.
        for lf in crate::mesh::TET_FACES {
            let face = [t[lf[0]], t[lf[1]], t[lf[2]]];
            let other: Vec<u32> = inc[face[0] as usize].iter().copied()
                .filter(|&x| x as usize != e && !dead[x as usize] && { let tt = mesh.tets[x as usize]; tt.contains(&face[1]) && tt.contains(&face[2]) }).collect();
            if other.len() != 1 || touched[other[0] as usize] { continue; }
            let o = other[0];
            let Some(region) = flip_region(mesh, &[e as u32, o], e as u32, &between) else { continue };
            let d = *t.iter().find(|c| !face.contains(c)).unwrap();
            let f = *mesh.tets[o as usize].iter().find(|c| !face.contains(c)).unwrap();
            let old = q[e].min(q[o as usize]);
            let made: Vec<Option<([u32; 4], f64)>> = (0..3).map(|i| oriented(mesh, [face[i], face[(i + 1) % 3], d, f])).collect();
            if made.iter().any(|m| m.is_none()) { continue; }
            // All three on the same side: the segment between the far corners passes through the face.
            let vols: Vec<f64> = (0..3).map(|i| { let p = pts(mesh, [face[i], face[(i + 1) % 3], d, f]); volume(p[0], p[1], p[2], p[3]) }).collect();
            if !(vols.iter().all(|v| *v > 0.0) || vols.iter().all(|v| *v < 0.0)) { continue; }
            let worst = made.iter().map(|m| m.unwrap().1).fold(1.0, f64::min);
            if worst <= old * 1.05 { continue; }
            dead[e] = true; touched[e] = true;
            dead[o as usize] = true; touched[o as usize] = true;
            for m in made { new_tets.push((m.unwrap().0, region)); }
            ops += 1;
            break;
        }
    }
    }
    if ops == 0 { return 0; }
    let mut tets = Vec::with_capacity(mesh.tets.len());
    let mut region = Vec::with_capacity(mesh.tets.len());
    for e in 0..ne { if !dead[e] { tets.push(mesh.tets[e]); region.push(mesh.region[e]); } }
    for (t, r) in new_tets { tets.push(t); region.push(r); }
    mesh.tets = tets;
    mesh.region = region;
    ops
}

/// The far corners of the elements around edge u–v in order round the edge (each element gives one
/// side of the polygon); None when the ring is not closed (the edge is on the mesh's outside).
fn ring_polygon(mesh: &Mesh, ring: &[u32], u: u32, v: u32) -> Option<Vec<u32>> {
    let sides: Vec<[u32; 2]> = ring.iter().map(|x| {
        let f: Vec<u32> = mesh.tets[*x as usize].iter().copied().filter(|c| *c != u && *c != v).collect();
        [f[0], f[1]]
    }).collect();
    let mut poly = vec![sides[0][0], sides[0][1]];
    let mut used = vec![false; sides.len()];
    used[0] = true;
    while poly.len() < sides.len() {
        let last = *poly.last().unwrap();
        let i = (0..sides.len()).find(|&i| !used[i] && sides[i].contains(&last))?;
        used[i] = true;
        let next = if sides[i][0] == last { sides[i][1] } else { sides[i][0] };
        if poly.contains(&next) { return None; }
        poly.push(next);
    }
    // The last side closes the polygon.
    let i = (0..sides.len()).find(|&i| !used[i])?;
    let (a, b) = (poly[0], *poly.last().unwrap());
    (sides[i].contains(&a) && sides[i].contains(&b)).then_some(poly)
}

/// The triangulation of the ring polygon whose elements (each triangle joined to u and to v) have the
/// best worst quality: (that quality, the elements, right-handed). None when every one turns over.
fn best_removal(mesh: &Mesh, poly: &[u32], u: u32, v: u32) -> Option<(f64, Vec<[u32; 4]>)> {
    let m = poly.len();
    // Which way the ring turns about u → v (Newell normal): every triangle, its corners in ring order,
    // must turn the same way and so lie between u and v; a triangle folded the other way would make
    // elements overlap and leave a gap.
    let x = |i: u32| mesh.nodes[i as usize];
    let mut nrm = [0.0; 3];
    for i in 0..m {
        let (a, b) = (x(poly[i]), x(poly[(i + 1) % m]));
        nrm = crate::geom::add(nrm, crate::geom::cross(a, b));
    }
    let turn = dot(nrm, sub(x(v), x(u)));
    if turn == 0.0 { return None; }
    let tri_q = |a: u32, b: u32, c: u32| -> f64 {
        let (pa, pb, pc) = (x(a), x(b), x(c));
        let tn = crate::geom::cross(sub(pb, pa), sub(pc, pa));
        if dot(tn, sub(x(v), pa)) * turn <= 0.0 || dot(tn, sub(x(u), pa)) * turn >= 0.0 { return 0.0; }
        let mut w = 1.0f64;
        for apex in [u, v] {
            let p = [a, b, c, apex].map(|i| mesh.nodes[i as usize]);
            let vol = volume(p[0], p[1], p[2], p[3]);
            let p = if vol < 0.0 { [p[1], p[0], p[2], p[3]] } else { p };
            w = w.min(quality(p));
        }
        // The two elements must lie on either side of the triangle (u and v apart): else they overlap.
        let side = |apex: u32| { let p = [a, b, c, apex].map(|i| mesh.nodes[i as usize]); volume(p[0], p[1], p[2], p[3]) };
        if side(u) * side(v) >= 0.0 { 0.0 } else { w }
    };
    // best[i][j]: the best worst quality triangulating poly[i..=j] (j − i ≥ 2), with the chosen apex.
    let mut best = vec![vec![(1.0f64, usize::MAX); m]; m];
    for len in 2..m {
        for i in 0..m - len {
            let j = i + len;
            let mut top = (0.0f64, usize::MAX);
            for k in i + 1..j {
                let mut w = tri_q(poly[i], poly[k], poly[j]);
                if k - i >= 2 { w = w.min(best[i][k].0); }
                if j - k >= 2 { w = w.min(best[k][j].0); }
                if w > top.0 { top = (w, k); }
            }
            best[i][j] = top;
        }
    }
    let worst = best[0][m - 1].0;
    if !(worst > 0.0) { return None; }
    let mut out = Vec::new();
    let mut stack = vec![(0usize, m - 1)];
    while let Some((i, j)) = stack.pop() {
        if j - i < 2 { continue; }
        let k = best[i][j].1;
        for apex in [u, v] {
            let t = [poly[i], poly[k], poly[j], apex];
            let p = t.map(|x| mesh.nodes[x as usize]);
            out.push(if volume(p[0], p[1], p[2], p[3]) < 0.0 { [t[1], t[0], t[2], t[3]] } else { t });
        }
        stack.push((i, k));
        stack.push((k, j));
    }
    Some((worst, out))
}

/// The region of the elements a flip makes from `ring` (which holds the sliver `sliver`): all of one
/// region; or the sliver alone on another side when `between` says it may join that side.
fn flip_region(mesh: &Mesh, ring: &[u32], sliver: u32, between: &dyn Fn(u32) -> bool) -> Option<u32> {
    let regions: Vec<u32> = ring.iter().map(|x| mesh.region[*x as usize]).collect();
    if regions.iter().all(|r| *r == regions[0]) { return Some(regions[0]); }
    let others: Vec<u32> = ring.iter().filter(|x| **x != sliver).map(|x| mesh.region[*x as usize]).collect();
    if others.iter().all(|r| *r == others[0]) && others[0] != NONE && between(others[0]) { Some(others[0]) } else { None }
}

struct Collapse { removed: Vec<u32>, changed: Vec<(u32, [u32; 4])> }

/// Joins `u` and `v` (an edge next to no length): the corner that stays is the one on a surface (or
/// the lower number). Refused when it would pinch the mesh (the corners' common neighbours must be the
/// edge's own), join two surfaces across an edge that is not on one, or turn an element over.
#[allow(clippy::too_many_arguments)]
fn try_collapse(mesh: &Mesh, inc: &[Vec<u32>], on_surface: &[bool], surface_edges: &HashSet<(u32, u32)>, touched: &[bool], dead: &[bool], keep: &[bool], u: u32, v: u32) -> Option<Collapse> {
    let (su, sv) = (on_surface[u as usize], on_surface[v as usize]);
    if su && sv && !surface_edges.contains(&(u.min(v), u.max(v))) { return None; }
    // `gone` joins `stay`.
    let (stay, gone) = if sv && !su { (v, u) } else if su && !sv { (u, v) } else if kept(keep, v) { (v, u) } else { (u.min(v), u.max(v)) };
    if kept(keep, gone) { return None; }
    let live = |n: u32| inc[n as usize].iter().copied().filter(|x| !dead[*x as usize]).collect::<Vec<u32>>();
    let (tu, tv) = (live(stay), live(gone));
    if tu.iter().chain(&tv).any(|x| touched[*x as usize]) { return None; }
    let shared: Vec<u32> = tv.iter().copied().filter(|x| mesh.tets[*x as usize].contains(&stay)).collect();
    if shared.is_empty() { return None; }
    // Link condition (by corners).
    let nbrs = |ts: &[u32], me: u32| -> HashSet<u32> { ts.iter().flat_map(|x| mesh.tets[*x as usize]).filter(|c| *c != me).collect() };
    let (nu, nv) = (nbrs(&tu, stay), nbrs(&tv, gone));
    let common: HashSet<u32> = nu.intersection(&nv).copied().filter(|c| *c != stay && *c != gone).collect();
    let edge_link: HashSet<u32> = shared.iter().flat_map(|x| mesh.tets[*x as usize]).filter(|c| *c != stay && *c != gone).collect();
    if common != edge_link { return None; }
    let mut changed = Vec::new();
    for &x in &tv {
        if shared.contains(&x) { continue; }
        let t = mesh.tets[x as usize].map(|c| if c == gone { stay } else { c });
        let p = t.map(|i| mesh.nodes[i as usize]);
        // Stays right-handed and not worse than flat.
        if volume(p[0], p[1], p[2], p[3]) <= 0.0 || quality(p) <= 0.0 { return None; }
        changed.push((x, t));
    }
    Some(Collapse { removed: shared, changed })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mesh_of(nodes: Vec<V3>, tets: Vec<[u32; 4]>, region: Vec<u32>) -> Mesh {
        let mut m = Mesh::empty(1.0);
        m.nodes = nodes;
        m.tets = tets;
        m.region = region;
        let (tris, tr, to) = crate::mesh::boundary(&m.tets, &m.region);
        m.tris = tris;
        m.tri_region = tr;
        m.tri_other = to;
        m
    }
    fn total_volume(m: &Mesh, r: u32) -> f64 { (0..m.tets.len()).filter(|&e| m.region[e] == r).map(|e| m.tet_volume(e)).sum() }
    fn min_quality(m: &Mesh) -> f64 { (0..m.tets.len()).map(|e| m.quality(e)).fold(1.0, f64::min) }

    /// A flat element on a face of a good one (a 2→3 configuration): the face goes, three good elements
    /// fill the same space.
    #[test]
    fn a_sliver_on_a_face_goes() {
        let nodes = vec![[0.0, 0.0, 0.0], [2.0, 0.0, 0.0], [1.0, 1.8, 0.0], [1.0, 0.6, 0.002], [1.0, 0.6, -1.5]];
        let mut m = mesh_of(nodes, vec![], vec![]);
        let fix = |m: &Mesh, t: [u32; 4]| { let p = t.map(|i| m.nodes[i as usize]); if volume(p[0], p[1], p[2], p[3]) < 0.0 { [t[1], t[0], t[2], t[3]] } else { t } };
        m.tets = vec![fix(&m, [0, 1, 2, 3]), fix(&m, [0, 1, 2, 4])];
        m.region = vec![0, 0];
        let (tris, tr, to) = crate::mesh::boundary(&m.tets, &m.region);
        m.tris = tris; m.tri_region = tr; m.tri_other = to;
        let v0 = total_volume(&m, 0);
        assert!(min_quality(&m) < 0.02);
        assert!(clean(&mut m, 0.02, &[]));
        assert_eq!(m.tets.len(), 3);
        assert!(min_quality(&m) > 0.05, "{}", min_quality(&m));
        assert!((total_volume(&m, 0) - v0).abs() < 1e-12);
    }

    /// Two corners at the same point (a zero-length edge): joined, the flat elements gone.
    #[test]
    fn a_zero_length_edge_is_collapsed() {
        let nodes = vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0], [1.0, 1.0, 1.0], [1.0, 1.0, 1.0 + 1e-7]];
        // Two elements sharing the face (1, 2, 3); the far corner 4 of the second has a twin 5 nearly on it.
        let mut m = mesh_of(nodes, vec![], vec![]);
        let fix = |m: &Mesh, t: [u32; 4]| { let p = t.map(|i| m.nodes[i as usize]); if volume(p[0], p[1], p[2], p[3]) < 0.0 { [t[1], t[0], t[2], t[3]] } else { t } };
        m.tets = vec![fix(&m, [0, 1, 2, 3]), fix(&m, [1, 2, 3, 4]), fix(&m, [1, 2, 4, 5])];
        m.region = vec![0, 0, 0];
        let (tris, tr, to) = crate::mesh::boundary(&m.tets, &m.region);
        m.tris = tris; m.tri_region = tr; m.tri_other = to;
        assert!(min_quality(&m) < 1e-3);
        assert!(clean(&mut m, 0.02, &[]));
        assert_eq!(m.tets.len(), 2);
        assert!(m.tets.iter().all(|t| !t.contains(&5) || !t.contains(&4)));
        assert!(min_quality(&m) > 0.1);
    }

    /// A flat element of the air whose four corners lie on a body's curved surface: replaced by the
    /// body's two elements under it (3→2), so no element is flat and both regions keep their volume
    /// to the sliver's.
    #[test]
    fn an_interface_sliver_goes_to_the_side_under_it() {
        // Four points on a cylinder r = 10 (axis y), nearly coplanar; x apex inside the body, w in the air.
        let r = 10.0f64;
        let on = |ang: f64, y: f64| [r * ang.sin(), y, r * ang.cos()];
        let nodes = vec![on(-0.05, 0.0), on(0.05, 0.0), on(0.05, 1.0), on(-0.05, 1.0), [0.0, 0.5, 9.0], [0.0, 0.5, 11.0]];
        let (a, b, c, d, x, w) = (0u32, 1u32, 2u32, 3u32, 4u32, 5u32);
        let mut m = mesh_of(nodes, vec![], vec![]);
        let fix = |m: &Mesh, t: [u32; 4]| { let p = t.map(|i| m.nodes[i as usize]); if volume(p[0], p[1], p[2], p[3]) < 0.0 { [t[1], t[0], t[2], t[3]] } else { t } };
        // Body (region 0) under the diagonal a–c; the sliver (air, region 1) between the diagonals; air above b–d.
        m.tets = vec![fix(&m, [a, b, c, x]), fix(&m, [a, c, d, x]), fix(&m, [a, b, c, d]), fix(&m, [a, b, d, w]), fix(&m, [b, c, d, w])];
        m.region = vec![0, 0, 1, 1, 1];
        let (tris, tr, to) = crate::mesh::boundary(&m.tets, &m.region);
        m.tris = tris; m.tri_region = tr; m.tri_other = to;
        let all = total_volume(&m, 0) + total_volume(&m, 1);
        assert!(min_quality(&m) < 0.01);
        assert!(clean(&mut m, 0.02, &[]));
        assert_eq!(m.tets.len(), 4);
        assert!(min_quality(&m) > 0.02, "{}", min_quality(&m));
        assert!((total_volume(&m, 0) + total_volume(&m, 1) - all).abs() < 1e-9);
        // The body now lies under the other diagonal b–d.
        assert!(m.tets.iter().zip(&m.region).any(|(t, r)| *r == 0 && t.contains(&b) && t.contains(&d)));
    }
}
