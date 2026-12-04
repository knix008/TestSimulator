//! The analysis job as the user interface sends it: bodies, materials, mesh settings, boundary
//! conditions (on faces identified by their signature), and the analysis settings.
//!
//! Lengths come in model units (mm by default, `unit` metres per model unit); everything inside
//! the solvers is SI (m, kg, s, Pa, K-differences in °C, W, V, A, T).

use crate::geom::{self, Node, Solid, V3};
use crate::mesh::{self, BodyMesh, Mesh, MeshOptions, NONE};
use crate::Ctx;
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Body {
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub shape: Node,
    #[serde(default)]
    pub material: String,
    #[serde(default)]
    pub suppressed: bool,
    /// Local element size (model units).
    #[serde(default)]
    pub mesh_size: Option<f64>,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Material {
    pub name: String,
    pub density: f64,
    pub young: f64,
    pub poisson: f64,
    pub cte: f64,
    pub conductivity: f64,
    pub specific_heat: f64,
    #[serde(rename = "yield")]
    pub yield_strength: f64,
    pub ultimate: f64,
    /// Plastic tangent modulus (bilinear isotropic hardening).
    pub tangent: f64,
    /// Basquin S–N curve: S = sf · (2N)^b (Pa).
    pub fatigue_sf: f64,
    pub fatigue_b: f64,
    pub endurance: f64,
    pub resistivity: f64,
    pub permittivity: f64,
    pub permeability: f64,
    /// Fluids and acoustics.
    pub viscosity: f64,
    pub sound_speed: f64,
    pub expansion: f64,
    pub emissivity: f64,
    /// Hyperelastic (Mooney–Rivlin; neo-Hookean when c01 = 0): W = c10 (Ī₁ − 3) + c01 (Ī₂ − 3) + (J − 1)² / d1 (Pa, 1/Pa).
    pub c10: f64,
    pub c01: f64,
    pub d1: f64,
    /// Norton creep, time hardening: ε̇_cr = A σᵛᵐⁿ tᵐ (σ in Pa, t in s).
    pub creep_a: f64,
    pub creep_n: f64,
    pub creep_m: f64,
    /// Strain-life (Coffin–Manson): ductility coefficient ε_f' and exponent c.
    pub fatigue_ef: f64,
    pub fatigue_c: f64,
    /// Orthotropic plies (composite shells, along the fibre 1 and across it 2): moduli, shear modulus,
    /// major Poisson ratio, strengths in tension and compression along and across, in-plane shear (Pa).
    pub e1: f64,
    pub e2: f64,
    pub g12: f64,
    pub nu12: f64,
    pub xt: f64,
    pub xc: f64,
    pub yt: f64,
    pub yc: f64,
    pub s12: f64,
    /// A B-H curve, [H A/m, B T] points (nonlinear magnetostatics); empty: the constant permeability.
    pub bh: Vec<[f64; 2]>,
    /// Piezoelectric ceramics (poled along their local z, transversely isotropic): stiffness at constant
    /// field c^E (Pa), piezoelectric stress constants e (C/m²) and the relative permittivity at constant
    /// strain ε^S/ε₀. Zero c_e33: not piezoelectric.
    pub c_e11: f64,
    pub c_e12: f64,
    pub c_e13: f64,
    pub c_e33: f64,
    pub c_e44: f64,
    pub e31: f64,
    pub e33: f64,
    pub e15: f64,
    pub eps_s11: f64,
    pub eps_s33: f64,
    /// Phase change (melting and solidifying): latent heat (J/kg) released between the solidus and the
    /// liquidus temperatures (°C). Zero latent heat: no phase change.
    pub latent_heat: f64,
    pub solidus: f64,
    pub liquidus: f64,
}

impl Material {
    pub fn lame(&self) -> (f64, f64) {
        let (e, nu) = (self.young, self.poisson);
        (e * nu / ((1.0 + nu) * (1.0 - 2.0 * nu)), e / (2.0 * (1.0 + nu)))
    }
    pub fn is_hyper(&self) -> bool { self.c10 > 0.0 || self.c01 > 0.0 }
    pub fn creeps(&self) -> bool { self.creep_a > 0.0 && self.creep_n > 0.0 }
    pub fn check_structural(&self) -> Result<(), String> {
        if !(self.young > 0.0) || !(self.poisson > -1.0 && self.poisson < 0.5) { return Err(format!("material.badElastic:{}", self.name)); }
        Ok(())
    }
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MeshSpec {
    pub size: f64,
    pub order: u8,
    pub snap: Option<bool>,
    pub smooth: Option<u32>,
    pub feature_angle: Option<f64>,
    pub max_nodes: Option<usize>,
    /// "hex": hexahedra (and wedges) for the analyses that take them; otherwise tetrahedra.
    pub method: Option<String>,
    /// Inflation layers along the body faces (0: none), the first layer's thickness (model units; 0: a
    /// fifth of the element size) and the growth rate.
    pub inflation_layers: Option<usize>,
    pub inflation_first: Option<f64>,
    pub inflation_growth: Option<f64>,
    /// Local sizing: faces or edges (each the pair of faces meeting there) with their element size.
    pub sizings: Vec<SizingSpec>,
    /// Balls with smaller elements: x, y, z, radius, size (model units; adaptive refinement).
    pub refine_points: Vec<[f64; 5]>,
}

/// A sizing control of the mesh (model units).
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SizingSpec {
    pub faces: Vec<FaceSig>,
    pub edges: Vec<[FaceSig; 2]>,
    pub size: f64,
    pub suppressed: bool,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Enclosure {
    pub enabled: bool,
    /// Padding around the bodies: −x, +x, −y, +y, −z, +z (model units).
    pub padding: [f64; 6],
}

/// A face as the user picked it.
#[derive(Deserialize, Clone, Debug)]
pub struct FaceSig {
    pub body: String,
    #[serde(default)]
    pub other: Option<String>,
    pub c: V3,
    pub n: V3,
    pub a: f64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Contact {
    pub a: String,
    pub b: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub friction: f64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub analysis: String,
    pub bodies: Vec<Body>,
    #[serde(default)]
    pub materials: HashMap<String, Material>,
    #[serde(default)]
    pub mesh: MeshSpec,
    #[serde(default)]
    pub enclosure: Enclosure,
    /// Metres per model unit (0.001 for mm).
    #[serde(default = "default_unit")]
    pub unit: f64,
    #[serde(default)]
    pub bcs: Vec<Value>,
    #[serde(default)]
    pub contacts: Vec<Contact>,
    #[serde(default)]
    pub settings: Value,
    /// Probe points (model units) whose histories are reported.
    #[serde(default)]
    pub probes: Vec<V3>,
    /// The analysis a "mesh" job meshes for (the system's own), so the mesh is the one it will solve on.
    #[serde(default, rename = "meshFor")]
    pub mesh_for: Option<String>,
}

fn default_unit() -> f64 { 0.001 }

/// The meshed model ready for a solver.
pub struct Model {
    pub job: Job,
    /// Active (not suppressed) bodies in job order; mesh regions index this.
    pub bodies: Vec<Body>,
    pub mats: Vec<Material>,
    pub mesh: Mesh,
    /// Node coordinates in metres.
    pub x: Vec<V3>,
    pub air: u32,
    pub size: f64,
    /// Job contact index of each split interface (mesh contact pair number → job.contacts).
    pub contact_ids: Vec<usize>,
    /// Regions that are an acoustic fluid in a structure–acoustic analysis (not structural elements).
    pub fluid_regions: Vec<bool>,
}

pub fn material_of(job: &Job, id: &str) -> Material {
    job.materials.get(id).cloned().unwrap_or_else(|| crate::materials::library(id).unwrap_or_else(crate::materials::structural_steel))
}

impl Model {
    pub fn build(job: Job, ctx: &mut Ctx) -> Result<Model, String> {
        // Beams and shells in an analysis that does not take members (a field, a flow): their true solids.
        let members_ok = crate::members::takes_members(job.mesh_for.as_deref().unwrap_or(&job.analysis));
        let bodies: Vec<Body> = job.bodies.iter().filter(|b| !b.suppressed).cloned().map(|mut b| {
            if !members_ok { if let Some(s) = crate::members::as_solid(&b.shape) { b.shape = s; } }
            b
        }).collect();
        if bodies.is_empty() { return Err("model.noBodies".into()); }
        let solids: Vec<Solid> = bodies.iter().map(|b| Solid::new(&b.shape)).collect::<Result<_, _>>()?;
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for s in &solids { for k in 0..3 { lo[k] = lo[k].min(s.bbox.0[k]); hi[k] = hi[k].max(s.bbox.1[k]); } }
        let size = geom::norm(geom::sub(hi, lo));
        let h = if job.mesh.size > 0.0 { job.mesh.size } else { size / 25.0 };
        let enclosure = if job.enclosure.enabled || needs_air(&job.analysis) {
            let p = job.enclosure.padding;
            // Negative: flush with the bodies on that side (a symmetry or slab wall); zero: automatic.
            let pad = |i: usize| if p[i] > 0.0 { p[i] } else if p[i] < 0.0 { 0.0 } else { 0.5 * size };
            Some(([lo[0] - pad(0), lo[1] - pad(2), lo[2] - pad(4)], [hi[0] + pad(1), hi[1] + pad(3), hi[2] + pad(5)]))
        } else { None };
        // Beams and shells are meshed as members; the solids by the solid mesher (its regions are then
        // renumbered to the job's bodies).
        let solid_ids: Vec<usize> = (0..bodies.len()).filter(|&i| !crate::members::is_member(&bodies[i].shape)).collect();
        // A thin curved body (a coil's wall thinner than an element and a half) gets elements of 0.6 of its
        // thickness: with one element across, the triangles of its two sides join across the wall and the
        // surface comes out crumpled. A wall thinner than one element (a shield can, a coil around a core
        // leg) needs more — 0.45 of it, down to a fifth of the element size: there a node in the middle of
        // the wall otherwise lies on both its sides, and wherever it goes a triangle crosses the wall.
        // Bodies of boxes need none (grid planes run through their faces). The grid refines whole slabs
        // across the domain, so the sizes grow until the mesh would be at most 2.5 times as large (5 times
        // for walls thinner than an element).
        let autos: Vec<Option<f64>> = {
            let thin: Vec<Option<(f64, bool)>> = solid_ids.iter().map(|&i| {
                let b = &bodies[i];
                if b.mesh_size.filter(|v| *v > 0.0).is_some() || geom::boxes_only(&b.shape) { return None; }
                // (Also a face narrower than an element, a shaft's shoulder: elements that fit across it.)
                let narrow = narrow_face(&solids[i], h).map(|w| ((0.85 * w).max(h / 3.0), false));
                match (thin_size(&solids[i], h), narrow) {
                    (Some(t), Some(n)) => Some((t.0.min(n.0), t.1)),
                    (t, n) => t.or(n),
                }
            }).collect();
            let base: Vec<Option<f64>> = thin.iter().map(|t| t.map(|x| x.0)).collect();
            let cap = if thin.iter().any(|t| t.map_or(false, |x| x.1)) { 5.0 } else { 2.5 };
            let ext: V3 = match enclosure { Some((a, c)) => [c[0] - a[0], c[1] - a[1], c[2] - a[2]], None => [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
            let growth = |f: f64| -> f64 {
                (0..3).map(|k| {
                    let n0 = (ext[k] / h).max(1.0);
                    let extra: f64 = solid_ids.iter().zip(&base).filter_map(|(&i, a)| a.map(|sz| {
                        let sz = (sz * f).min(h);
                        (solids[i].bbox.1[k] - solids[i].bbox.0[k]) * (1.0 / sz - 1.0 / h)
                    })).sum();
                    (n0 + extra) / n0
                }).product()
            };
            let mut f = 1.0;
            while growth(f) > cap && f < 3.0 { f *= 1.1; }
            base.iter().map(|a| a.map(|sz| sz * f).filter(|sz| *sz < h)).collect()
        };
        // Cracks: a finer grid around each front; a crack plane (and a straight front) square to an axis
        // becomes a grid plane, so the elements meet along it without moving any node.
        let cracks = crate::fracture::cracks_of(&job, &bodies, h)?;
        let mut refine = Vec::new();
        let mut crack_regions = Vec::new();
        let mut crack_planes: Vec<(usize, usize, f64)> = Vec::new();
        for cr in &cracks {
            let si = solid_ids.iter().position(|&i| i == cr.body).ok_or("bc.crackBody")?;
            let (lo, hi) = crate::fracture::front_box(cr, solids[cr.body].bbox);
            refine.push((lo, hi, cr.size));
            crack_regions.push((cr.clone(), si as u32));
            let axis = |v: V3| (0..3).find(|&k| v[k].abs() > 1.0 - 1e-9);
            if let Some(k) = axis(cr.n) { crack_planes.push((si, k, cr.o[k])); }
            if cr.shape == crate::fracture::Shape::Straight { if let Some(k) = axis(cr.d) { crack_planes.push((si, k, cr.o[k] + cr.a * cr.d[k])); } }
        }
        let bm: Vec<BodyMesh> = solid_ids.iter().enumerate().map(|(si, &i)| {
            let (b, s) = (&bodies[i], &solids[i]);
            let mut planes = [Vec::new(), Vec::new(), Vec::new()];
            if geom::axis_aligned(&b.shape) { geom::grid_planes(&b.shape, &mut planes); }
            for &(cs, k, v) in &crack_planes { if cs == si { planes[k].push(v); } }
            BodyMesh { solid: s, planes, size: b.mesh_size.filter(|v| *v > 0.0).or(autos[si]) }
        }).collect();
        // Contacts other than bonded: (job contact index, solid a, solid b) — numbered among the solids.
        let split: Vec<(usize, u32, u32)> = job.contacts.iter().enumerate().filter_map(|(i, c)| {
            if c.kind == "bonded" { return None; }
            let a = solid_ids.iter().position(|&k| bodies[k].id == c.a)? as u32;
            let b = solid_ids.iter().position(|&k| bodies[k].id == c.b)? as u32;
            if a == b { return None; }
            Some((i, a, b))
        }).collect();
        let hex = job.mesh.method.as_deref() == Some("hex") && hex_capable(&job.analysis) && cracks.is_empty();
        let opt = MeshOptions {
            size: h,
            // Hexahedra are linear (with incompatible modes); only some analyses take them.
            order: if job.mesh.order == 2 && !hex { 2 } else { 1 },
            snap: job.mesh.snap.unwrap_or(true),
            smooth: job.mesh.smooth.unwrap_or(2),
            feature_angle: job.mesh.feature_angle.unwrap_or(35.0),
            enclosure,
            max_nodes: job.mesh.max_nodes.unwrap_or(600_000),
            split: split.iter().map(|s| (s.1, s.2)).collect(),
            hex,
            refine,
            sizing: Vec::new(),
            cracks: crack_regions,
            inflation: job.mesh.inflation_layers.filter(|n| *n > 0).map(|n| (n.min(20), job.mesh.inflation_first.filter(|v| *v > 0.0).unwrap_or(h / 5.0), job.mesh.inflation_growth.filter(|v| *v >= 1.0).unwrap_or(1.2))),
        };
        // Local sizing: the picked faces and edges become the bodies' geometric patches (found on a first
        // mesh, as the faces were picked on one), the refinement balls are taken as they are.
        let mut opt = opt;
        opt.sizing = sizing_sources(&job, &bodies, &solids, &solid_ids, &bm, &opt, h, ctx)?;
        let mut mesh = if bm.is_empty() { Mesh::empty(h) } else { mesh::generate(&bm, &opt, ctx)? };
        // Solid mesher regions (solids, then the air) → job bodies (the air after all bodies).
        let nsolid = solid_ids.len() as u32;
        let to_body = |r: u32| -> u32 { if r == NONE { NONE } else if r < nsolid { solid_ids[r as usize] as u32 } else { bodies.len() as u32 } };
        for r in mesh.region.iter_mut() { *r = to_body(*r); }
        for r in mesh.tri_region.iter_mut() { *r = to_body(*r); }
        for c in mesh.cells.iter_mut() { c.region = to_body(c.region); }
        for r in mesh.tri_other.iter_mut() { *r = to_body(*r); }
        for f in mesh.faces.iter_mut() { f.region = to_body(f.region); f.other = to_body(f.other); }
        mesh.nbodies = bodies.len();
        mesh.nregions = bodies.len() + usize::from(enclosure.is_some());
        let members: Vec<(u32, &Node, Option<f64>)> = (0..bodies.len()).filter(|&i| crate::members::is_member(&bodies[i].shape)).map(|i| (i as u32, &bodies[i].shape, bodies[i].mesh_size)).collect();
        crate::members::add_members(&mut mesh, &members, h)?;
        let unit = if job.unit > 0.0 { job.unit } else { 0.001 };
        let x = mesh.nodes.iter().map(|p| [p[0] * unit, p[1] * unit, p[2] * unit]).collect();
        let mats: Vec<Material> = bodies.iter().map(|b| { let mut m = material_of(&job, &b.material); if m.name.is_empty() { m.name = b.material.clone(); } m }).collect();
        let air = if enclosure.is_some() { bodies.len() as u32 } else { NONE };
        let contact_ids = split.iter().map(|s| s.0).collect();
        // Structure–acoustic analyses: the bodies of a fluid with a sound speed (and no stiffness) are the
        // acoustic domain, the others the structure.
        let fluid_regions: Vec<bool> = if job.analysis.starts_with("vibroAcoustic") { mats.iter().map(|m| m.sound_speed > 0.0 && !(m.young > 0.0)).collect() } else { vec![false; mats.len()] };
        Ok(Model { job, bodies, mats, mesh, x, air, size, contact_ids, fluid_regions })
    }

    pub fn unit(&self) -> f64 { if self.job.unit > 0.0 { self.job.unit } else { 0.001 } }

    pub fn body_index(&self, id: &str) -> Option<u32> { self.bodies.iter().position(|b| b.id == id).map(|i| i as u32) }

    /// Region of an "other" id: a body, the air, or none.
    fn other_index(&self, other: &Option<String>) -> u32 {
        match other.as_deref() {
            None | Some("") => NONE,
            Some("air") => self.air,
            Some(id) => self.body_index(id).unwrap_or(NONE),
        }
    }

    /// The mesh face that best matches a picked face.
    pub fn find_face(&self, sig: &FaceSig) -> Option<usize> {
        let body = self.body_index(&sig.body)?;
        let other = self.other_index(&sig.other);
        let n = geom::normalize(sig.n);
        let mut best = (f64::INFINITY, None);
        for (i, f) in self.mesh.faces.iter().enumerate() {
            if f.region != body { continue; }
            // The picked side: outside (none / air) matches outside, a neighbour body matches only it.
            let outside = |r: u32| r == NONE || r == self.air;
            if !(f.other == other || (outside(f.other) && outside(other))) { continue; }
            let dc = geom::norm(geom::sub(f.centroid, sig.c)) / self.size.max(1e-300);
            let dn = 1.0 - geom::dot(f.normal, n);
            let da = (f.area - sig.a).abs() / f.area.max(sig.a).max(1e-300);
            let score = dc + 0.5 * dn + 0.3 * da;
            if score < best.0 { best = (score, Some(i)); }
        }
        best.1
    }

    /// The faces named by a boundary condition's "faces" list.
    pub fn faces_of(&self, bc: &Value) -> Vec<usize> {
        let mut out = Vec::new();
        if let Some(list) = bc.get("faces").and_then(|v| v.as_array()) {
            for f in list {
                if let Ok(sig) = serde_json::from_value::<FaceSig>(f.clone()) {
                    if let Some(i) = self.find_face(&sig) { if !out.contains(&i) { out.push(i); } }
                }
            }
        }
        out
    }

    /// Regions named by a boundary condition's "bodies" list.
    pub fn bodies_of(&self, bc: &Value) -> Vec<u32> {
        bc.get("bodies").and_then(|v| v.as_array()).map(|list| list.iter().filter_map(|b| b.as_str().and_then(|id| self.body_index(id))).collect()).unwrap_or_default()
    }

    /// Whether a region is a solid body (not the surrounding air).
    pub fn is_body(&self, r: u32) -> bool { (r as usize) < self.bodies.len() }

    /// Area-weighted nodal weights of faces (consistent for linear and quadratic triangles, in m²):
    /// node → weight, plus the area-weighted unit normal per node.
    /// As `face_weights`, each face held along its own (mean) normal: a plane such as a symmetry plane,
    /// whose jagged edges on a body turned to the grid would otherwise tilt their nodes' normals.
    pub fn plane_weights(&self, faces: &[usize]) -> Vec<(u32, f64, V3)> {
        faces.iter().flat_map(|&f| {
            let n = geom::normalize(self.mesh.faces[f].normal);
            self.face_weights(&[f]).into_iter().map(move |(node, w, _)| (node, w, n))
        }).collect()
    }

    pub fn face_weights(&self, faces: &[usize]) -> Vec<(u32, f64, V3)> {
        let u = self.unit();
        let mut acc: HashMap<u32, (f64, V3)> = HashMap::new();
        let quad = self.mesh.order() == 2;
        for &f in faces {
            // A hex mesh's quad faces: a quarter of the (bilinear) area at each corner.
            if !self.mesh.tri_pair.is_empty() {
                for poly in self.mesh.face_polys(&self.mesh.faces[f].tris) {
                    let x: Vec<V3> = poly.iter().map(|&q| self.x[q as usize]).collect();
                    let pts = crate::fem::face_points(&x);
                    let nrm = if x.len() == 4 { geom::cross(geom::sub(x[2], x[0]), geom::sub(x[3], x[1])) } else { geom::cross(geom::sub(x[1], x[0]), geom::sub(x[2], x[0])) };
                    let n = geom::normalize(nrm);
                    for (a, &node) in poly.iter().enumerate() {
                        let w: f64 = pts.iter().map(|(wt, nv)| wt * nv[a]).sum();
                        let e = acc.entry(node).or_insert((0.0, [0.0; 3])); e.0 += w; for k in 0..3 { e.1[k] += n[k] * w; }
                    }
                }
                continue;
            }
            for &ti in &self.mesh.faces[f].tris {
                let t = self.mesh.tris[ti as usize];
                let (a, b, c) = (self.x[t[0] as usize], self.x[t[1] as usize], self.x[t[2] as usize]);
                let nrm = geom::cross(geom::sub(b, a), geom::sub(c, a));
                let area = 0.5 * geom::norm(nrm);
                let n = geom::normalize(nrm);
                let _ = u;
                let mut push = |node: u32, w: f64| { let e = acc.entry(node).or_insert((0.0, [0.0; 3])); e.0 += w; for k in 0..3 { e.1[k] += n[k] * w; } };
                if quad {
                    // Quadratic triangle: corner weights 0, mid-sides 1/3 of the area each.
                    let m = self.mesh.tri_mid[ti as usize];
                    for &mn in &m { push(mn, area / 3.0); }
                    for &cn in &t { push(cn, 0.0); }
                } else {
                    for &cn in &t { push(cn, area / 3.0); }
                }
            }
        }
        for &f in faces {
            let face = &self.mesh.faces[f];
            // A beam end: the whole load on its node; segments: by length × width (m²; m for width 0).
            for &p in &face.points { let e = acc.entry(p).or_insert((0.0, [0.0; 3])); e.0 += 1.0; for k in 0..3 { e.1[k] += face.normal[k]; } }
            let wd = if face.width > 0.0 { face.width * u } else { 1.0 };
            for l in &face.lines {
                let w = geom::norm(geom::sub(self.x[l[1] as usize], self.x[l[0] as usize])) * wd / 2.0;
                for &n in l { let e = acc.entry(n).or_insert((0.0, [0.0; 3])); e.0 += w; for k in 0..3 { e.1[k] += face.normal[k] * w; } }
            }
        }
        let mut out: Vec<(u32, f64, V3)> = acc.into_iter().map(|(n, (w, v))| (n, w, geom::normalize(v))).collect();
        out.sort_by_key(|e| e.0);
        out
    }

    /// Total area of faces (m²).
    pub fn faces_area(&self, faces: &[usize]) -> f64 {
        let u = self.unit();
        faces.iter().map(|&f| self.mesh.faces[f].area).sum::<f64>() * u * u
    }

    /// Element connectivity, region and its material.
    pub fn elem(&self, e: usize) -> (Vec<u32>, u32) { (self.mesh.element(e), self.mesh.elem_region(e)) }

    /// Elements of solid bodies (not the air).
    pub fn solid_elements(&self) -> Vec<usize> { (0..self.mesh.nelems()).filter(|&e| { let r = self.mesh.elem_region(e); self.is_body(r) && !self.fluid_regions.get(r as usize).copied().unwrap_or(false) }).collect() }

    pub fn setting_f(&self, key: &str, default: f64) -> f64 { self.job.settings.get(key).and_then(|v| v.as_f64()).unwrap_or(default) }
    pub fn setting_u(&self, key: &str, default: usize) -> usize { self.job.settings.get(key).and_then(|v| v.as_u64()).map(|v| v as usize).unwrap_or(default) }
    pub fn setting_b(&self, key: &str, default: bool) -> bool { self.job.settings.get(key).and_then(|v| v.as_bool()).unwrap_or(default) }
    pub fn setting_s(&self, key: &str, default: &str) -> String { self.job.settings.get(key).and_then(|v| v.as_str()).unwrap_or(default).to_string() }

    /// Nodes of the job's probe points (nearest corner node of each); `default` when none are given.
    pub fn probe_nodes(&self, default: impl FnOnce() -> usize) -> Vec<usize> {
        let list: Vec<usize> = self.job.probes.iter().filter_map(|p| self.nearest_node(*p)).collect();
        if list.is_empty() { vec![default()] } else { list }
    }

    /// The nearest node (of solid bodies) to a point in model units.
    pub fn nearest_node(&self, p: V3) -> Option<usize> {
        let mut best = (f64::INFINITY, None);
        for (i, q) in self.mesh.nodes.iter().enumerate().take(self.mesh.ncorner) {
            let d = geom::norm(geom::sub(*q, p));
            if d < best.0 { best = (d, Some(i)); }
        }
        best.1
    }
}

/// The element size a thin curved body needs (see Model::build): 0.6 of its thickness (twice the deepest
/// point inside, sampled), no smaller than a third of the element size — for a wall thinner than an
/// element 0.45 of it, no smaller than a fifth; None when it is thick enough.
/// (size, whether the wall is thinner than one element)
fn thin_size(s: &Solid, h: f64) -> Option<(f64, bool)> {
    let (lo, hi) = s.bbox;
    let n = 28;
    let mut depth: f64 = 0.0;
    for i in 0..n { for j in 0..n { for k in 0..n {
        let p = [lo[0] + (hi[0] - lo[0]) * (i as f64 + 0.5) / n as f64, lo[1] + (hi[1] - lo[1]) * (j as f64 + 0.5) / n as f64, lo[2] + (hi[2] - lo[2]) * (k as f64 + 0.5) / n as f64];
        depth = depth.max(-s.sdf(p));
    } } }
    let thickness = 2.0 * depth;
    if thickness <= 0.0 || thickness >= 1.5 * h { return None; }
    if thickness < 1.05 * h { Some(((0.45 * thickness).max(h / 5.0), true)) } else { Some(((0.6 * thickness).max(h / 3.0), false)) }
}

/// The width of the body's narrowest face when it is narrower than an element (a 3 mm shoulder on a
/// shaft meshed at 4 mm): the elements there cannot reach across, so the face would be cut off by
/// slanted triangles. Measured from surface samples: per face, the largest distance from one of its
/// points to the nearest point of another face, twice. None when every face is wide enough.
pub fn narrow_face(s: &Solid, h: f64) -> Option<f64> {
    if !(h > 0.0) { return None; }
    let (lo, hi) = s.bbox;
    let ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    // Samples a quarter of an element apart (fewer on a very large body).
    let mut d = h / 4.0;
    while (ext[0] / d + 1.0) * (ext[1] / d + 1.0) * (ext[2] / d + 1.0) > 3.0e5 { d *= 1.25; }
    let n = [0, 1, 2].map(|k| (ext[k] / d).ceil() as usize + 1);
    let mut pts: Vec<(V3, u32)> = Vec::new();
    for i in 0..n[0] { for j in 0..n[1] { for k in 0..n[2] {
        let p = [lo[0] + i as f64 * d, lo[1] + j as f64 * d, lo[2] + k as f64 * d];
        if s.sdf(p).abs() > 0.6 * d { continue; }
        let q = s.project(p, h * 1e-4);
        if s.sdf(q).abs() > 1e-4 * h { continue; }
        // (Not where two parts of a union touch: inside on both sides.)
        let g = geom::normalize(s.gradient(q, h * 1e-3));
        if s.sdf([0, 1, 2].map(|k| q[k] + 0.05 * h * g[k])) <= 0.0 { continue; }
        let pat = s.patch(q);
        if pat != geom::NO_PATCH { pts.push((q, pat)); }
    } } }
    if pts.is_empty() { return None; }
    let r = h;
    let key = |p: V3| ((p[0] / r).floor() as i64, (p[1] / r).floor() as i64, (p[2] / r).floor() as i64);
    let mut grid: std::collections::HashMap<(i64, i64, i64), Vec<u32>> = std::collections::HashMap::new();
    for (i, (p, _)) in pts.iter().enumerate() { grid.entry(key(*p)).or_default().push(i as u32); }
    let mut inner: std::collections::BTreeMap<u32, (f64, usize)> = std::collections::BTreeMap::new();
    for (p, pat) in &pts {
        let (a, b, c) = key(*p);
        let mut best = r;
        for x in -1..=1 { for y in -1..=1 { for z in -1..=1 {
            if let Some(list) = grid.get(&(a + x, b + y, c + z)) {
                for &o in list { let (q, qp) = pts[o as usize]; if qp != *pat { best = best.min(geom::norm(geom::sub(q, *p))); } }
            }
        } } }
        let e = inner.entry(*pat).or_insert((0.0, 0));
        e.0 = e.0.max(best);
        e.1 += 1;
    }
    // (A face with a few dozen samples or fewer is a sliver: a wire end showing beside a plate, a tip.)
    let w = inner.values().filter(|v| v.1 >= 30).map(|v| 2.0 * v.0).fold(f64::INFINITY, f64::min);
    (w < 0.9 * h).then_some(w)
}

/// The size sources of a job's sizing controls and refinement balls (bodies numbered among the meshed
/// solids). Faces are matched on a first mesh without them, like the boundary conditions' faces.
#[allow(clippy::too_many_arguments)]
fn sizing_sources(job: &Job, bodies: &[Body], solids: &[Solid], solid_ids: &[usize], bm: &[BodyMesh], opt: &MeshOptions, h: f64, ctx: &mut Ctx) -> Result<Vec<crate::refine::SizeSource>, String> {
    use crate::refine::SizeSource;
    let mut out = Vec::new();
    let min_size = h / 20.0;
    for b in &job.mesh.refine_points {
        if b[4] > 0.0 && b[3] >= 0.0 { out.push(SizeSource::Ball { center: [b[0], b[1], b[2]], radius: b[3], size: b[4].max(min_size) }); }
    }
    let active: Vec<&SizingSpec> = job.mesh.sizings.iter().filter(|s| !s.suppressed && s.size > 0.0 && (!s.faces.is_empty() || !s.edges.is_empty())).collect();
    if active.is_empty() || bm.is_empty() { return Ok(out); }
    let first = MeshOptions { size: opt.size, order: 1, snap: opt.snap, smooth: opt.smooth, feature_angle: opt.feature_angle, enclosure: opt.enclosure, max_nodes: opt.max_nodes, split: Vec::new(), hex: false, inflation: None, refine: opt.refine.clone(), sizing: Vec::new(), cracks: Vec::new() };
    let pre = mesh::generate(bm, &first, &mut Ctx::silent())?;
    let _ = ctx;
    let nsolid = solid_ids.len() as u32;
    let air = if opt.enclosure.is_some() { nsolid } else { NONE };
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for s in solids { for k in 0..3 { lo[k] = lo[k].min(s.bbox.0[k]); hi[k] = hi[k].max(s.bbox.1[k]); } }
    let size = geom::norm(geom::sub(hi, lo)).max(1e-300);
    // (solid index, patch) of a picked face: the best matching face of the first mesh, the patch most of
    // its triangles lie on.
    let patch_of = |sig: &FaceSig| -> Option<(u32, u32)> {
        let b = bodies.iter().position(|x| x.id == sig.body)?;
        let si = solid_ids.iter().position(|&i| i == b)? as u32;
        let other = match sig.other.as_deref() { None | Some("") | Some("air") => NONE, Some(id) => bodies.iter().position(|x| x.id == id).and_then(|o| solid_ids.iter().position(|&i| i == o)).map(|o| o as u32).unwrap_or(NONE) };
        let outside = |r: u32| r == NONE || r == air;
        let n = geom::normalize(sig.n);
        let mut best = (f64::INFINITY, None);
        for (i, f) in pre.faces.iter().enumerate() {
            if f.region != si || !(f.other == other || (outside(f.other) && outside(other))) { continue; }
            let score = geom::norm(geom::sub(f.centroid, sig.c)) / size + 0.5 * (1.0 - geom::dot(f.normal, n)) + 0.3 * (f.area - sig.a).abs() / f.area.max(sig.a).max(1e-300);
            if score < best.0 { best = (score, Some(i)); }
        }
        let face = &pre.faces[best.1?];
        let solid = &solids[solid_ids[si as usize]];
        let mut votes: HashMap<u32, usize> = HashMap::new();
        for &t in &face.tris {
            let tri = pre.tris[t as usize];
            let c = [0, 1, 2].map(|k| (pre.nodes[tri[0] as usize][k] + pre.nodes[tri[1] as usize][k] + pre.nodes[tri[2] as usize][k]) / 3.0);
            *votes.entry(solid.patch(c)).or_default() += 1;
        }
        let patch = votes.into_iter().filter(|v| v.0 != geom::NO_PATCH).max_by_key(|v| (v.1, std::cmp::Reverse(v.0)))?.0;
        Some((si, patch))
    };
    for s in active {
        let size = s.size.max(min_size);
        for f in &s.faces {
            let (body, patch) = patch_of(f).ok_or("mesh.sizingFace")?;
            out.push(SizeSource::Patch { body, patch, size });
        }
        for e in &s.edges {
            let (b0, p0) = patch_of(&e[0]).ok_or("mesh.sizingFace")?;
            let (b1, p1) = patch_of(&e[1]).ok_or("mesh.sizingFace")?;
            if b0 != b1 || p0 == p1 { return Err("mesh.sizingEdge".into()); }
            out.push(SizeSource::Edge { body: b0, patches: [p0, p1], size });
        }
    }
    Ok(out)
}

/// Analyses that assemble hexahedra and wedges (the structural and thermal ones); the others keep the
/// tetrahedra a hex mesh is also made of.
pub fn hex_capable(analysis: &str) -> bool {
    matches!(analysis, "mesh" | "static" | "modal" | "buckling" | "harmonic" | "transient" | "spectrum" | "random" | "thermal" | "thermalTransient" | "thermalStress")
}

pub fn needs_air(analysis: &str) -> bool {
    matches!(analysis, "electrostatic" | "magnetostatic" | "magneticHarmonic" | "magneticTransient")
}

/// Reads a number from a JSON value.
pub fn num(v: &Value, key: &str, default: f64) -> f64 { v.get(key).and_then(|x| x.as_f64()).unwrap_or(default) }
pub fn vec3(v: &Value, key: &str) -> Option<V3> {
    let a = v.get(key)?.as_array()?;
    if a.len() != 3 { return None; }
    Some([a[0].as_f64().unwrap_or(0.0), a[1].as_f64().unwrap_or(0.0), a[2].as_f64().unwrap_or(0.0)])
}
pub fn kind(v: &Value) -> &str { v.get("type").and_then(|x| x.as_str()).unwrap_or("") }
pub fn enabled(v: &Value) -> bool { !v.get("suppressed").and_then(|x| x.as_bool()).unwrap_or(false) }
