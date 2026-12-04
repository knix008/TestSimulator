//! Error-based adaptive refinement of a linear static analysis. Each round solves, estimates the error
//! of the stresses (Zienkiewicz–Zhu: the elements' own stresses against the smoothed nodal stresses,
//! weighed by the material's compliance — an energy-norm error), and refines the mesh where the error
//! is largest: the worst share of the elements asks for elements half their size there (balls of the
//! mesh's local sizing, src/refine.rs), and the model is meshed again. It stops when the estimated
//! relative error is below the target or after the given number of rounds.
use crate::fem;
use crate::geom::{norm, sub, V3};
use crate::model::{Job, Model};
use crate::out::Out;
use crate::structural::{self, Stress};
use crate::Ctx;
use serde_json::json;

/// Energy-norm error estimate: per element η² (J) and volume (m³), and Σ σᵀCσ dV of the solution's
/// stresses (twice the strain energy, J) over the solid elements.
pub fn zz_error(model: &Model, st: &Stress) -> Result<(Vec<f64>, Vec<f64>, f64), String> {
    let mesh = &model.mesh;
    let mut eta2 = vec![0.0; mesh.nelems()];
    let mut vol = vec![0.0; mesh.nelems()];
    let mut energy = 0.0;
    for el in model.solid_elements() {
        let conn = mesh.element(el);
        let nel = conn.len();
        let mat = &model.mats[mesh.elem_region(el) as usize];
        let (e, nu) = (mat.young, mat.poisson);
        if !(e > 0.0) { continue; }
        // σᵀ C σ with C the compliance (engineering shear strains).
        let csc = |s: &[f64; 6]| -> f64 {
            ((s[0] * s[0] + s[1] * s[1] + s[2] * s[2]) - 2.0 * nu * (s[0] * s[1] + s[1] * s[2] + s[2] * s[0])) / e
                + 2.0 * (1.0 + nu) / e * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5])
        };
        let x: Vec<V3> = conn.iter().map(|&i| model.x[i as usize]).collect();
        let gps = fem::points(&x, fem::stiffness_degree(nel))?;
        let own = st.gp.get(el).map(|v| v.as_slice()).unwrap_or(&[]);
        if own.len() != gps.len() { continue; }
        for (g, gp) in gps.iter().enumerate() {
            let sh = own[g];
            let mut smooth = [0.0; 6];
            for (a, &n) in conn.iter().enumerate() { for c in 0..6 { smooth[c] += gp.n[a] * st.s[n as usize][c]; } }
            let d: [f64; 6] = std::array::from_fn(|c| smooth[c] - sh[c]);
            eta2[el] += gp.w * csc(&d);
            vol[el] += gp.w;
            energy += gp.w * csc(&sh);
        }
    }
    Ok((eta2, vol, energy))
}

/// Relative error √(η² / (U + η²)) of a solution (U = Σ σᵀCσ dV).
pub fn relative_error(eta2: &[f64], energy: f64) -> f64 {
    let e: f64 = eta2.iter().sum();
    if e + energy > 0.0 { (e / (energy + e)).sqrt() } else { 0.0 }
}

/// The element's centre and size (model units): the edge of the regular tetrahedron of its volume (m³).
fn centre_size(model: &Model, el: usize, volume: f64) -> (V3, f64) {
    let corners = model.mesh.corners(el);
    let p: Vec<V3> = corners.iter().map(|&i| model.mesh.nodes[i as usize]).collect();
    let mut c = [0.0; 3];
    for q in &p { for k in 0..3 { c[k] += q[k] / p.len() as f64; } }
    (c, (6.0 * std::f64::consts::SQRT_2 * volume).cbrt() / model.unit())
}

/// Runs the static analysis with adaptive refinement; the last round's model and result are reported.
pub fn run_adaptive_static(job: Job, out: &mut Out, ctx: &mut Ctx) -> Result<(), String> {
    let num = |k: &str| job.settings.get(k).and_then(|v| v.as_f64());
    let rounds = num("adaptiveSteps").unwrap_or(3.0).clamp(1.0, 10.0) as usize;
    let target = num("adaptiveTarget").unwrap_or(0.05).clamp(1e-4, 1.0);
    let fraction = num("adaptiveFraction").unwrap_or(0.3).clamp(0.02, 1.0);
    if num("loadSteps").unwrap_or(1.0) > 1.0 { return Err("adaptive.loadSteps".into()); }
    let max_nodes = job.mesh.max_nodes.unwrap_or(600_000);
    let mut balls: Vec<[f64; 5]> = job.mesh.refine_points.clone();
    let mut history = Vec::new();
    let span = 1.0 / (rounds + 1) as f64;
    for round in 0..=rounds {
        let mut jk = job.clone();
        jk.mesh.refine_points = balls.clone();
        let f0 = round as f64 * span;
        let model = ctx.sub(f0, f0 + 0.3 * span, |c| Model::build(jk, c))?;
        if round == 0 {
            if structural::has_nonlinear_contact(&model) { return Err("adaptive.contact".into()); }
            if !model.mesh.crack_pairs.is_empty() { return Err("adaptive.crack".into()); }
            if model.solid_elements().is_empty() { return Err("adaptive.noSolids".into()); }
        }
        let sol = ctx.sub(f0 + 0.3 * span, f0 + 0.9 * span, |c| structural::linear_static(&model, c))?;
        let (eta2, vols, energy) = zz_error(&model, &sol.st)?;
        let error = relative_error(&eta2, energy);
        let nodes = model.mesh.nnodes();
        let max_vm = (0..model.mesh.ncorner).map(|i| fem::von_mises(&sol.st.s[i])).fold(0.0, f64::max);
        history.push(json!({ "step": round, "nodes": nodes, "elements": model.mesh.nelems(), "error": error, "maxVonMises": max_vm, "energy": 0.5 * energy }));
        let converged = error <= target;
        let full = nodes as f64 > 0.5 * max_nodes as f64;
        if converged || round == rounds || full {
            // The error indicator at the nodes: each element's error density over the mean energy density.
            let solids = model.solid_elements();
            let volume: f64 = solids.iter().map(|&e| vols[e]).sum::<f64>().max(1e-300);
            let mean = (energy / volume).max(1e-300);
            let mut acc = vec![0.0; model.mesh.nnodes()];
            let mut cnt = vec![0.0; model.mesh.nnodes()];
            for &e in &solids {
                let v = vols[e].max(1e-300);
                let rel = (eta2[e] / v / mean).sqrt();
                for &n in &model.mesh.corners(e) { acc[n as usize] += rel; cnt[n as usize] += 1.0; }
            }
            let ind: Vec<f64> = acc.iter().zip(&cnt).map(|(a, c)| if *c > 0.0 { a / c } else { 0.0 }).collect();
            crate::report::mesh_info(&model, out);
            structural::write_static(&model, out, &sol, Some(("error", &ind)))?;
            out.set("adaptive", json!({ "steps": history, "target": target, "error": error, "converged": converged }));
            if !converged { out.note(if full { "adaptive.nodeLimit" } else { "adaptive.notConverged" }); }
            break;
        }
        // The worst share of the elements: elements half their size there next round.
        let mut order: Vec<usize> = model.solid_elements();
        order.sort_by(|a, b| eta2[*b].partial_cmp(&eta2[*a]).unwrap_or(std::cmp::Ordering::Equal).then(a.cmp(b)));
        let take = ((fraction * order.len() as f64).ceil() as usize).max(1).min(order.len());
        for &e in &order[..take] {
            let (c, l) = centre_size(&model, e, vols[e]);
            balls.push([c[0], c[1], c[2], 0.2 * l, 0.5 * l]);
        }
        // Balls inside a smaller ball with as small a size are left out (the next round would add them again).
        balls = merge_balls(balls);
        ctx.step(f0 + span, "progress.adaptive")?;
    }
    Ok(())
}

/// Removes balls covered by another with a size no larger.
fn merge_balls(mut balls: Vec<[f64; 5]>) -> Vec<[f64; 5]> {
    balls.sort_by(|a, b| a[4].partial_cmp(&b[4]).unwrap_or(std::cmp::Ordering::Equal).then(b[3].partial_cmp(&a[3]).unwrap_or(std::cmp::Ordering::Equal)));
    let mut out: Vec<[f64; 5]> = Vec::with_capacity(balls.len());
    let mut grid: std::collections::HashMap<(i64, i64, i64), Vec<usize>> = std::collections::HashMap::new();
    let cell = balls.iter().map(|b| b[3]).fold(0.0, f64::max).max(1e-9) * 2.0;
    let key = |p: &[f64; 5]| ((p[0] / cell).floor() as i64, (p[1] / cell).floor() as i64, (p[2] / cell).floor() as i64);
    for b in balls {
        let (i, j, k) = key(&b);
        let covered = (-1..=1).any(|a| (-1..=1).any(|c| (-1..=1).any(|d| grid.get(&(i + a, j + c, k + d)).map_or(false, |list| list.iter().any(|&o| {
            let q = &out[o];
            q[4] <= b[4] + 1e-12 && norm(sub([b[0], b[1], b[2]], [q[0], q[1], q[2]])) + b[3] <= q[3] + 1e-12
        })))));
        if covered { continue; }
        grid.entry((i, j, k)).or_default().push(out.len());
        out.push(b);
    }
    out
}

#[cfg(test)]
mod tests {
    use crate::out::decode;
    use crate::run_job_json;

    /// A plate with a hole under tension: the stress concentration at the hole is where the error is.
    fn plate_job(adaptive: bool) -> String {
        format!(r#"{{ "analysis": "static", "bodies": [{{ "id": "p", "material": "steel", "shape": {{ "type": "subtract", "children": [
            {{ "type": "box", "size": [80, 40, 5] }}, {{ "type": "cylinder", "radius": 6, "height": 9 }} ] }} }}],
            "mesh": {{ "size": 5, "order": 1 }},
            "bcs": [{{ "type": "fixed", "faces": [{{ "body": "p", "c": [-40, 0, 0], "n": [-1, 0, 0], "a": 200 }}] }},
                    {{ "type": "pressure", "value": -50e6, "faces": [{{ "body": "p", "c": [40, 0, 0], "n": [1, 0, 0], "a": 200 }}] }}],
            "settings": {{ "adaptive": {adaptive}, "adaptiveSteps": 3, "adaptiveTarget": 0.01, "adaptiveFraction": 0.3 }} }}"#)
    }

    #[test]
    fn the_error_falls_and_the_mesh_grows_at_the_hole() {
        let fixed = decode(&run_job_json(&plate_job(false), &mut |_, _| true).unwrap()).unwrap().0;
        let v = decode(&run_job_json(&plate_job(true), &mut |_, _| true).unwrap()).unwrap().0;
        let steps = v["adaptive"]["steps"].as_array().unwrap();
        assert_eq!(steps.len(), 4, "three refinements after the first solution (the target is not reached)");
        let err: Vec<f64> = steps.iter().map(|s| s["error"].as_f64().unwrap()).collect();
        let nodes: Vec<f64> = steps.iter().map(|s| s["nodes"].as_f64().unwrap()).collect();
        for i in 1..err.len() {
            assert!(err[i] < err[i - 1], "error {err:?}");
            assert!(nodes[i] > nodes[i - 1], "nodes {nodes:?}");
        }
        assert!(err[3] < 0.75 * err[0], "error {err:?}");
        // The first round is the plain analysis.
        assert_eq!(steps[0]["nodes"].as_u64().unwrap(), fixed["mesh"]["nodes"].as_u64().unwrap());
        // The peak stress grows towards the concentration's true value as the hole is resolved
        // (Kt ≈ 2.2 for d/W = 0.3 over the net section: ~ 50 MPa × 40/28 × 2.2 ≈ 160 MPa).
        let vm: Vec<f64> = steps.iter().map(|s| s["maxVonMises"].as_f64().unwrap()).collect();
        assert!(vm[3] > vm[0], "{vm:?}");
        assert!(vm[3] > 120e6 && vm[3] < 200e6, "{vm:?}");
        // The reported result is on the last mesh, with the error indicator.
        assert_eq!(v["mesh"]["nodes"].as_u64().unwrap(), steps[3]["nodes"].as_u64().unwrap());
        assert!(v["result"]["fields"]["error"].is_object() || v["result"]["fields"]["error"].is_array() || !v["result"]["fields"]["error"].is_null());
        assert_eq!(v["adaptive"]["converged"].as_bool(), Some(false));
    }

    #[test]
    fn a_loose_target_stops_at_once() {
        let job = plate_job(true).replace(r#""adaptiveTarget": 0.01"#, r#""adaptiveTarget": 0.9"#);
        let v = decode(&run_job_json(&job, &mut |_, _| true).unwrap()).unwrap().0;
        assert_eq!(v["adaptive"]["steps"].as_array().unwrap().len(), 1);
        assert_eq!(v["adaptive"]["converged"].as_bool(), Some(true));
    }

    #[test]
    fn the_estimate_is_zero_for_a_uniform_stress() {
        // A bar in uniform tension: every element has the same stress, the smoothed field equals it.
        let job = r#"{ "analysis": "static", "bodies": [{ "id": "b", "material": "steel", "shape": { "type": "box", "size": [40, 10, 10] } }],
            "mesh": { "size": 5, "order": 1 },
            "bcs": [{ "type": "frictionless", "faces": [{ "body": "b", "c": [-20, 0, 0], "n": [-1, 0, 0], "a": 100 }] },
                    { "type": "frictionless", "faces": [{ "body": "b", "c": [0, -5, 0], "n": [0, -1, 0], "a": 400 }] },
                    { "type": "frictionless", "faces": [{ "body": "b", "c": [0, 0, -5], "n": [0, 0, -1], "a": 400 }] },
                    { "type": "pressure", "value": -10e6, "faces": [{ "body": "b", "c": [20, 0, 0], "n": [1, 0, 0], "a": 100 }] }],
            "settings": { "adaptive": true, "adaptiveSteps": 2, "adaptiveTarget": 0.001 } }"#;
        let v = decode(&run_job_json(job, &mut |_, _| true).unwrap()).unwrap().0;
        let e = v["adaptive"]["steps"][0]["error"].as_f64().unwrap();
        assert!(e < 1e-4, "error {e}");
        assert_eq!(v["adaptive"]["steps"].as_array().unwrap().len(), 1);
    }
}
