//! Submodeling: a coarse static solution of the whole model, then a fine mesh of a box-shaped region of
//! it (each body cut by the box) driven by the coarse displacements on the cut faces. The supports and
//! surface loads that lie inside the region are carried over by place (forces as their traction);
//! body loads (gravity, acceleration, rotation) act as given. The output is the submodel's mesh and
//! stresses, with the coarse peak for comparison.

use crate::cfd::point_tri;
use crate::geom::{self, Node, Placement, Shape, Solid, V3};
use crate::model::{enabled, kind, num, vec3, Job, Model};
use crate::out::Out;
use crate::structural::{assemble, put_fields, solve_static, stresses, summary};
use crate::Ctx;
use serde_json::json;

pub fn run_submodel(job: Job, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let s = &job.settings;
    let centre = vec3(s, "regionCenter").unwrap_or([0.0; 3]);
    let size = vec3(s, "regionSize").unwrap_or([20.0; 3]);
    let half = [0.5 * size[0].abs(), 0.5 * size[1].abs(), 0.5 * size[2].abs()];
    if half.iter().any(|h| *h <= 0.0) { return Err("submodel.region".into()); }
    let global_size = s.get("globalSize").and_then(|v| v.as_f64()).unwrap_or(0.0);
    // The whole model, coarse.
    let mut gjob = job.clone();
    gjob.analysis = "static".into();
    gjob.mesh.size = if global_size > 0.0 { global_size } else { job.mesh.size * 3.0 };
    let g = ctx.sub(0.0, 0.15, |c| Model::build(gjob, c))?;
    let gasm = ctx.sub(0.15, 0.2, |c| assemble(&g, false, None, c))?;
    let ug = ctx.sub(0.2, 0.4, |c| solve_static(&g, &gasm, c))?;
    let gst = stresses(&g, &ug, None)?;
    let gmax = gst.s[..g.mesh.ncorner].iter().map(crate::fem::von_mises).fold(0.0, f64::max);
    // The region: each body cut by the box (bodies outside it dropped).
    let boxnode = Node { shape: Shape::Box { size }, placement: Placement { position: centre, rotation: [0.0; 3] } };
    let in_box = |p: V3| (0..3).map(|k| (p[k] - centre[k]).abs() - half[k]).fold(f64::NEG_INFINITY, f64::max);
    let mut sjob = job.clone();
    sjob.analysis = "static".into();
    let originals: Vec<Solid> = job.bodies.iter().map(|b| Solid::new(&b.shape)).collect::<Result<_, _>>()?;
    let mut keep = Vec::new();
    sjob.bodies = job.bodies.iter().zip(&originals).filter_map(|(b, sd)| {
        let (lo, hi) = sd.bbox;
        if (0..3).any(|k| hi[k] < centre[k] - half[k] || lo[k] > centre[k] + half[k]) { return None; }
        let mut nb = b.clone();
        nb.shape = Node { shape: Shape::Intersect { children: vec![b.shape.clone(), boxnode.clone()] }, placement: Placement::default() };
        keep.push(sd);
        Some(nb)
    }).collect();
    if sjob.bodies.is_empty() { return Err("submodel.empty".into()); }
    // Body loads stay; supports and surface loads are carried over by place below.
    sjob.bcs = job.bcs.iter().filter(|b| b.get("faces").and_then(|f| f.as_array()).map_or(true, |f| f.is_empty()) && b.get("bodies").is_none()).cloned().collect();
    sjob.contacts.clear();
    let sm = ctx.sub(0.4, 0.55, |c| Model::build(sjob, c))?;
    crate::report::mesh_info(&sm, out);
    let mut asm = ctx.sub(0.55, 0.6, |c| assemble(&sm, false, None, c))?;
    let mesh = &sm.mesh;
    let hs = mesh.h;
    let unit = sm.unit();
    // The coarse displacement at a point (its element's shape functions; the nearest node outside it).
    let loc = crate::slice::Locator::new(&g);
    let coarse = |p: V3| -> V3 {
        if let Some((e, l)) = loc.locate(&g, p) {
            let conn = g.mesh.element(e);
            let x: Vec<V3> = conn.iter().map(|&i| g.mesh.nodes[i as usize]).collect();
            if let Ok(gp) = crate::fem::point(&x, &l, 1.0) {
                let mut u = [0.0; 3];
                for (a, &n) in conn.iter().enumerate() { for c in 0..3 { u[c] += gp.n[a] * ug[3 * n as usize + c]; } }
                return u;
            }
        }
        let n = (0..g.mesh.ncorner).min_by(|&a, &b| geom::norm(geom::sub(g.mesh.nodes[a], p)).partial_cmp(&geom::norm(geom::sub(g.mesh.nodes[b], p))).unwrap()).unwrap_or(0);
        [ug[3 * n], ug[3 * n + 1], ug[3 * n + 2]]
    };
    // Boundary triangles on the cut (on the box, inside the original body) take the coarse displacements.
    let quad = mesh.order() == 2;
    let tri_nodes = |ti: usize| -> Vec<u32> { let mut v = mesh.tris[ti].to_vec(); if quad { v.extend_from_slice(&mesh.tri_mid[ti]); } v };
    let mut on_cut = vec![false; mesh.tris.len()];
    let mut cut_nodes = 0usize;
    for ti in 0..mesh.tris.len() {
        if mesh.tri_other[ti] != crate::mesh::NONE { continue; }
        let t = mesh.tris[ti];
        let c: V3 = std::array::from_fn(|k| (mesh.nodes[t[0] as usize][k] + mesh.nodes[t[1] as usize][k] + mesh.nodes[t[2] as usize][k]) / 3.0);
        let r = mesh.tri_region[ti] as usize;
        if in_box(c).abs() < 0.05 * hs && keep[r].sdf(c) < -0.05 * hs {
            on_cut[ti] = true;
            for n in tri_nodes(ti) {
                let u = coarse(mesh.nodes[n as usize]);
                for k in 0..3 { let d = 3 * n as usize + k; if !asm.fixed[d] { cut_nodes += usize::from(k == 0); } asm.fixed[d] = true; asm.values[d] = u[k]; }
            }
        }
    }
    if cut_nodes == 0 { return Err("submodel.noCut".into()); }
    // Supports and surface loads by place: a submodel face triangle on a loaded face of the whole model.
    let hg = g.mesh.h;
    for bc in &job.bcs {
        if !enabled(bc) { continue; }
        let k = kind(bc);
        if !matches!(k, "fixed" | "pressure" | "force") { continue; }
        let faces = g.faces_of(bc);
        let gtris: Vec<[V3; 3]> = faces.iter().flat_map(|&f| g.mesh.faces[f].tris.iter().map(|&t| { let q = g.mesh.tris[t as usize]; [g.mesh.nodes[q[0] as usize], g.mesh.nodes[q[1] as usize], g.mesh.nodes[q[2] as usize]] })).collect();
        if gtris.is_empty() { continue; }
        let area_g: f64 = faces.iter().map(|&f| g.mesh.faces[f].area).sum::<f64>() * unit * unit;
        let traction = match k { "force" => geom::scale(vec3(bc, "vector").unwrap_or([0.0; 3]), 1.0 / area_g.max(1e-300)), _ => [0.0; 3] };
        let p = num(bc, "value", 0.0);
        for ti in 0..mesh.tris.len() {
            if on_cut[ti] || mesh.tri_other[ti] != crate::mesh::NONE { continue; }
            let t = mesh.tris[ti];
            let x = [mesh.nodes[t[0] as usize], mesh.nodes[t[1] as usize], mesh.nodes[t[2] as usize]];
            let c: V3 = std::array::from_fn(|q| (x[0][q] + x[1][q] + x[2][q]) / 3.0);
            if !gtris.iter().any(|gt| point_tri(c, gt) < 0.3 * hg) { continue; }
            let nrm = geom::cross(geom::sub(x[1], x[0]), geom::sub(x[2], x[0]));
            let area = 0.5 * geom::norm(nrm) * unit * unit;
            let n = geom::normalize(nrm);
            match k {
                "fixed" => for nd in tri_nodes(ti) { for q in 0..3 { let d = 3 * nd as usize + q; asm.fixed[d] = true; asm.values[d] = 0.0; } },
                _ => {
                    let fv = if k == "pressure" { geom::scale(n, -p * area) } else { geom::scale(traction, area) };
                    let targets: Vec<u32> = if quad { mesh.tri_mid[ti].to_vec() } else { t.to_vec() };
                    for nd in targets { for q in 0..3 { asm.f[3 * nd as usize + q] += fv[q] / 3.0; } }
                }
            }
        }
    }
    let u = ctx.sub(0.6, 0.9, |c| solve_static(&sm, &asm, c))?;
    let st = stresses(&sm, &u, None)?;
    // The cut faces carry the coarse solution's error: the peak is read two elements away from them.
    let smax_all = st.s[..mesh.ncorner].iter().map(crate::fem::von_mises).fold(0.0, f64::max);
    let away = |p: V3| in_box(p) < -2.0 * hs;
    let smax = (0..mesh.ncorner).filter(|&i| away(mesh.nodes[i])).map(|i| crate::fem::von_mises(&st.s[i])).fold(0.0, f64::max);
    let res = put_fields(&sm, out, &u, &st, "");
    out.set("result", res);
    summary(&sm, out)?;
    out.set("submodel", json!({ "region": { "center": centre, "size": size }, "cutNodes": cut_nodes, "globalElements": g.mesh.nelems(), "globalSize": g.mesh.h,
        "globalMaxVonMises": gmax, "maxVonMises": smax, "maxVonMisesAll": smax_all }));
    ctx.step(1.0, "progress.results")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::out::decode;
    use crate::run_job_json;

    fn plate(analysis: &str, size: f64, settings: &str) -> serde_json::Value {
        // A 200 × 60 × 8 mm plate with a Ø20 hole, fixed at one end, pulled with 24 kN at the other.
        let job = format!(r#"{{ "analysis": "{analysis}", "unit": 0.001,
          "bodies": [{{ "id": "p", "material": "steel", "shape": {{ "type": "subtract", "children": [
            {{ "type": "box", "size": [200, 60, 8] }}, {{ "type": "cylinder", "radius": 10, "height": 12 }} ] }} }}],
          "mesh": {{ "size": {size}, "order": 2 }},
          "bcs": [
            {{ "type": "fixed", "faces": [{{ "body": "p", "c": [-100, 0, 0], "n": [-1, 0, 0], "a": 480 }}] }},
            {{ "type": "force", "vector": [24000, 0, 0], "faces": [{{ "body": "p", "c": [100, 0, 0], "n": [1, 0, 0], "a": 480 }}] }} ],
          "settings": {settings} }}"#);
        decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0
    }

    #[test]
    fn a_submodel_finds_the_fine_models_peak_on_a_coarse_global_mesh() {
        let fine = plate("static", 2.0, "{}");
        let reference = fine["result"]["max"]["vonMises"].as_f64().unwrap();
        let sub = plate("submodel", 2.0, r#"{ "regionCenter": [0, 0, 0], "regionSize": [44, 44, 10], "globalSize": 8 }"#);
        let s = &sub["submodel"];
        let peak = s["maxVonMises"].as_f64().unwrap();
        assert!((peak - reference).abs() / reference < 0.05, "submodel {peak} vs fine {reference} ({s})");
        // The coarse model alone misses it; net section stress 75 MPa × Kt ≈ 2.3.
        let coarse = s["globalMaxVonMises"].as_f64().unwrap();
        assert!((coarse - reference).abs() > (peak - reference).abs(), "coarse {coarse}");
        assert!(peak > 140e6 && peak < 210e6, "{peak}");
        assert!(s["cutNodes"].as_u64().unwrap() > 20);
        // The submodel's mesh covers the region only.
        assert!(sub["mesh"]["nodes"].as_u64().unwrap() < fine["mesh"]["nodes"].as_u64().unwrap() / 2);
    }
}
