// cargo run --release --example meshcheck -- <dir>: meshes every job and prints how far the surface
// nodes are from the true surface (in local element sizes), the worst element quality and the surface
// check (edge nodes off their true edges, triangles on the wrong patch or turned from the surface).
fn main() {
    let dir = std::env::args().nth(1).expect("dir");
    let mut files: Vec<_> = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().map_or(false, |x| x == "json")).collect();
    files.sort();
    for f in files {
        let job: sim_core::model::Job = serde_json::from_str(&std::fs::read_to_string(&f).unwrap()).unwrap();
        let solids: Vec<sim_core::geom::Solid> = job.bodies.iter().map(|b| sim_core::geom::Solid::new(&b.shape).unwrap()).collect();
        let h = job.mesh.size;
        let model = sim_core::model::Model::build(job, &mut sim_core::Ctx::silent()).unwrap();
        let m = &model.mesh;
        let mut worst = 0.0f64;
        let mut bad = 0;
        let mut out_n = 0;
        for (ti, t) in m.tris.iter().enumerate() {
            let r = m.tri_region[ti] as usize;
            if r >= solids.len() { continue; }
            for &n in t {
                let sd = solids[r].sdf(m.nodes[n as usize]) / h;
                let d = sd.abs();
                if d > 0.34 { bad += 1; if sd > 0.0 { out_n += 1; } if std::env::var_os("OFF").is_some() { let p = m.nodes[n as usize]; println!("    off {:.2}h node {} region {} other {} at [{:.2}, {:.2}, {:.2}]", sd, n, r, m.tri_other[ti], p[0], p[1], p[2]); } }
                worst = worst.max(d);
            }
        }
        // Surface triangles turned against the surface (their normal into the body).
        let mut flipped = 0;
        let mut tiny = 0;
        for (ti, t) in m.tris.iter().enumerate() {
            let r = m.tri_region[ti] as usize;
            if r >= solids.len() || m.tri_other[ti] != sim_core::mesh::NONE { continue; }
            let (a, b, c) = (m.nodes[t[0] as usize], m.nodes[t[1] as usize], m.nodes[t[2] as usize]);
            let nrm = sim_core::geom::cross(sim_core::geom::sub(b, a), sim_core::geom::sub(c, a));
            let cen = [0, 1, 2].map(|k| (a[k] + b[k] + c[k]) / 3.0);
            let g = solids[r].gradient(cen, h * 1e-3);
            if sim_core::geom::norm(nrm) < 1e-3 * h * h { tiny += 1; }
            if sim_core::geom::dot(nrm, g) < 0.0 && sim_core::mesh::crevice_bridge(&solids[r], &[a, b, c], h).is_none() { flipped += 1; }
        }
        let qmin = (0..m.tets.len()).map(|e| m.quality(e)).fold(1.0, f64::min);
        // (By the model's bodies: beams and shells have no solid, and the solid regions are numbered without them.)
        let own: Vec<Option<sim_core::geom::Solid>> = model.bodies.iter().map(|b| if sim_core::members::is_member(&b.shape) { None } else { sim_core::geom::Solid::new(&b.shape).ok() }).collect();
        let refs: Vec<Option<&sim_core::geom::Solid>> = own.iter().map(|s| s.as_ref()).collect();
        let sc = sim_core::mesh::surface_check(m, &refs, model.air);
        if std::env::var_os("DUPS").is_some() { let mut seen: std::collections::HashMap<[i64; 3], Vec<usize>> = Default::default(); for (i, p) in m.nodes.iter().enumerate() { seen.entry(p.map(|v| (v * 1e4).round() as i64)).or_default().push(i); } let d: Vec<_> = seen.values().filter(|v| v.len() > 1).collect(); println!("    coincident node groups {}", d.len()); for v in d.iter().take(6) { let regs: Vec<Vec<u32>> = v.iter().map(|&n| { let mut r: Vec<u32> = (0..m.tets.len()).filter(|&e| m.tets[e].contains(&(n as u32))).map(|e| m.region[e]).collect(); r.sort(); r.dedup(); r }).collect(); println!("      {:?} at {:?} regions {:?}", v, m.nodes[v[0]], regs); } }
        if std::env::var_os("SPOTS").is_some() { let mut q: Vec<(f64, usize)> = (0..m.tets.len()).map(|e| (m.quality(e), e)).collect(); q.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap()); for &(qq, e) in q.iter().take(8) { let c = [0, 1, 2].map(|k| m.tets[e].iter().map(|&n| m.nodes[n as usize][k]).sum::<f64>() / 4.0); println!("    q {:.6} vol {:.4} region {} at [{:.1}, {:.1}, {:.1}]", qq, m.tet_volume(e), m.region[e], c[0], c[1], c[2]); if std::env::var_os("NODES").is_some() { for &n in &m.tets[e] { let p = m.nodes[n as usize]; println!("        n{} [{:.3}, {:.3}, {:.3}] r {:.3} sdf {:?} grid? {}", n, p[0], p[1], p[2], (p[0]*p[0]+p[1]*p[1]).sqrt(), solids.iter().map(|s| (s.sdf(p) * 1000.0).round() / 1000.0).collect::<Vec<_>>(), m.tris.iter().any(|tr| tr.contains(&n))); } } } }
        if std::env::var_os("SPOTS").is_some() { for (k, c) in &sc.spots { println!("    {} at [{:.1}, {:.1}, {:.1}]", ["folded", "tilted", "wrong"][*k as usize], c[0], c[1], c[2]); } }
        println!("{:<16} h {:>6.2} worst {:>5.2} h  off-surface nodes {:>4} (outside {:>4})  q min {:.3}  flipped {} tiny {}  edge {:.2} h  wrong patch {}  tilted {}  bridged {}", f.file_stem().unwrap().to_string_lossy(), h, worst, bad, out_n, qmin, flipped, tiny, sc.edge_off, sc.wrong, sc.tilted, sc.bridged);
    }
}
