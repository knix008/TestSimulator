//! Mesh description for the user interface: node positions, the visible surface (per face), feature
//! edges, face signatures for picking, element quality.

use crate::mesh::NONE;
use crate::model::Model;
use crate::out::Out;
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn mesh_info(model: &Model, out: &mut Out) {
    let mesh = &model.mesh;
    let nc = mesh.ncorner;
    let pos: Vec<f64> = mesh.nodes[..nc].iter().flat_map(|p| [p[0], p[1], p[2]]).collect();
    // Visible surface: triangles of bodies facing the outside or the air; interface triangles between
    // bodies only from the lower-numbered side (shown as one face, hidden when both bodies are shown).
    let mut tris: Vec<u32> = Vec::new();
    let mut tri_face: Vec<u32> = Vec::new();
    let mut wall_tris: Vec<u32> = Vec::new();
    // A hex mesh: triangle sides that are no element edge (the diagonals splitting its quad faces), as a
    // bit mask per visible triangle (sides ab, bc, ca), hidden in the wireframe.
    let cell_edges: Option<std::collections::HashSet<(u32, u32)>> = if mesh.cells.is_empty() { None } else {
        let mut set = std::collections::HashSet::new();
        for c in &mesh.cells {
            let n = &c.nodes;
            let pairs: &[(usize, usize)] = match n.len() {
                8 => &[(0, 1), (1, 2), (2, 3), (3, 0), (4, 5), (5, 6), (6, 7), (7, 4), (0, 4), (1, 5), (2, 6), (3, 7)],
                6 => &[(0, 1), (1, 2), (2, 0), (3, 4), (4, 5), (5, 3), (0, 3), (1, 4), (2, 5)],
                _ => &[(0, 1), (1, 2), (2, 0), (0, 3), (1, 3), (2, 3)],
            };
            for &(a, b) in pairs { set.insert((n[a].min(n[b]), n[a].max(n[b]))); }
        }
        Some(set)
    };
    let mut tri_diag: Vec<u32> = Vec::new();
    for (ti, t) in mesh.tris.iter().enumerate() {
        let (r, o) = (mesh.tri_region[ti], mesh.tri_other[ti]);
        if model.is_body(r) {
            tris.extend_from_slice(t);
            tri_face.push(mesh.tri_face[ti]);
            if let Some(set) = &cell_edges {
                let m = [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])].iter().enumerate().fold(0u32, |m, (k, &(a, b))| if set.contains(&(a.min(b), a.max(b))) { m } else { m | (1 << k) });
                tri_diag.push(m);
            }
        } else if r == model.air && o == NONE {
            wall_tris.extend_from_slice(t);
        }
    }
    // Feature edges: where two faces of the same body side meet.
    let mut edge_face: HashMap<(u32, u32, u32), u32> = HashMap::new();
    let mut edges: Vec<u32> = Vec::new();
    for (ti, t) in mesh.tris.iter().enumerate() {
        let r = mesh.tri_region[ti];
        if !model.is_body(r) { continue; }
        let f = mesh.tri_face[ti];
        for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
            let key = (a.min(b), a.max(b), r);
            match edge_face.get(&key) {
                Some(&g) if g != f => { edges.push(a); edges.push(b); }
                Some(_) => {}
                None => { edge_face.insert(key, f); }
            }
        }
    }
    let name_of = |r: u32| -> Value {
        if model.is_body(r) { json!(model.bodies[r as usize].id) } else if r == model.air && r != NONE { json!("air") } else { Value::Null }
    };
    let faces: Vec<Value> = mesh.faces.iter().enumerate().map(|(i, f)| json!({
        "id": i, "body": name_of(f.region), "other": name_of(f.other),
        "c": f.centroid, "n": f.normal, "a": f.area, "tris": f.tris.len(),
    })).collect();
    let q: Vec<f64> = (0..mesh.tets.len()).map(|e| mesh.quality(e)).collect();
    let ar: Vec<f64> = (0..mesh.tets.len()).map(|e| mesh.aspect(e)).collect();
    let mut hist = [0usize; 10];
    for v in &q { hist[((v * 10.0) as usize).min(9)] += 1; }
    let avg = q.iter().sum::<f64>() / q.len().max(1) as f64;
    let mut per_body = vec![0usize; mesh.nregions];
    for &r in &mesh.region { if (r as usize) < per_body.len() { per_body[r as usize] += 1; } }
    let positions = out.f32s(&pos);
    let tri_ref = out.u32s(&tris);
    let face_ref = out.u32s(&tri_face);
    let edge_ref = out.u32s(&edges);
    let wall_ref = out.u32s(&wall_tris);
    // Corner connectivity and region of every element (section planes cut through them).
    let tet_list: Vec<u32> = mesh.tets.iter().flat_map(|t| [t[0], t[1], t[2], t[3]]).collect();
    let tet_ref = out.u32s(&tet_list);
    let region_ref = out.u32s(&mesh.region);
    let diag_ref = if cell_edges.is_some() { out.u32s(&tri_diag) } else { Value::Null };
    let (n_tet, n_hex, n_wedge) = mesh.kinds();
    // The exact shape of each body for display, and where it sits on this mesh.
    let display = crate::display::display_info(model, out);
    let merged = crate::display::merged_surfaces(model, out);
    // How well the surface follows the bodies (see mesh::surface_check).
    let solids: Vec<Option<crate::geom::Solid>> = model.bodies.iter().map(|b| if crate::members::is_member(&b.shape) { None } else { crate::geom::Solid::new(&b.shape).ok() }).collect();
    let refs: Vec<Option<&crate::geom::Solid>> = solids.iter().map(|s| s.as_ref()).collect();
    let sc = crate::mesh::surface_check(mesh, &refs, model.air);
    out.set("mesh", json!({
        "nodes": mesh.nnodes(), "corners": nc, "elements": mesh.nelems() + mesh.members.iter().map(|m| m.elems.len()).sum::<usize>(), "order": mesh.order(), "size": mesh.h,
        "positions": positions, "tris": tri_ref, "triFace": face_ref, "edges": edge_ref, "walls": wall_ref, "tets": tet_ref, "tetRegion": region_ref, "triDiag": diag_ref,
        "kinds": { "tet": n_tet, "hex": n_hex, "wedge": n_wedge }, "merged": merged,
        "faces": faces,
        "bodies": model.bodies.iter().enumerate().map(|(i, b)| json!({ "id": b.id, "elements": per_body.get(i).copied().unwrap_or(0) })).collect::<Vec<_>>(),
        "airElements": if model.air != NONE { per_body.get(model.air as usize).copied().unwrap_or(0) } else { 0 },
        // Beam and shell elements are not graded: quality 1 when there are no solid elements.
        "beams": mesh.members.iter().filter(|m| matches!(m.kind, crate::members::Kind::Beam { .. })).map(|m| m.elems.len()).sum::<usize>(),
        "shells": mesh.members.iter().filter(|m| matches!(m.kind, crate::members::Kind::Shell { .. })).map(|m| m.elems.len()).sum::<usize>(),
        "quality": { "min": if q.is_empty() { 1.0 } else { q.iter().cloned().fold(f64::INFINITY, f64::min) }, "avg": if q.is_empty() { 1.0 } else { avg }, "histogram": hist,
                     "aspectMax": ar.iter().cloned().fold(0.0, f64::max), "aspectAvg": ar.iter().sum::<f64>() / ar.len().max(1) as f64 },
        "contacts": mesh.contact_nodes.len(),
        "surfaceCheck": { "offSurface": sc.off, "edgeOff": sc.edge_off, "folded": sc.folded, "wrongSide": sc.wrong, "tilted": sc.tilted, "bridged": sc.bridged },
        "display": display,
    }));
}
