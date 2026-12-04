//! Structural members: beams (line bodies with a cross-section) and shells (surface bodies with a
//! thickness), meshed into 2-node beam and 3-node shell elements that share the model's nodes.
//!
//! Every member node has three rotations besides its three translations; they live in extra
//! "rotation nodes" after the mesh nodes (as the pilot nodes of remote points do), so the global system
//! keeps three unknowns a node. Beams: Timoshenko (shear factor from the section), consistent mass,
//! geometric stiffness from the axial force. Shells: flat triangles, CST membrane + DKT plate bending
//! (Batoz) + a small drilling stiffness, lumped mass, geometric stiffness from the membrane forces.
//! Nodes of members that meet (frame corners, plate edges) are one node.

use crate::geom::{self, cross, dot, norm, normalize, sub, Node, Shape, V3};
use crate::mesh::{Face, Mesh, NONE};
use serde::Deserialize;
use std::collections::HashMap;

/// A beam cross-section, sizes in model units (local y across, local z up).
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Section {
    Rect { width: f64, height: f64 },
    Circle { diameter: f64 },
    Tube { diameter: f64, wall: f64 },
    #[serde(rename = "ibeam")]
    IBeam { height: f64, width: f64, web: f64, flange: f64 },
    #[serde(rename = "box")]
    BoxSection { width: f64, height: f64, wall: f64 },
}

/// Section properties in SI (m², m⁴): area, second moments about local y and z, torsion constant,
/// shear areas (for shear along y and z), extreme fibre distances, torsion stress factor (τ = T · ct).
#[derive(Clone, Copy, Debug)]
pub struct Props {
    pub a: f64,
    pub iy: f64,
    pub iz: f64,
    pub j: f64,
    pub asy: f64,
    pub asz: f64,
    pub cy: f64,
    pub cz: f64,
    pub ct: f64,
    pub round: bool,
}

impl Section {
    pub fn props(&self, unit: f64) -> Result<Props, String> {
        let pos = |v: f64| if v > 0.0 { Ok(v * unit) } else { Err("member.badSection".to_string()) };
        Ok(match *self {
            Section::Rect { width, height } => {
                let (b, h) = (pos(width)?, pos(height)?);
                let (a, c) = (b.max(h), b.min(h));
                let j = a * c.powi(3) * (1.0 / 3.0 - 0.21 * (c / a) * (1.0 - c.powi(4) / (12.0 * a.powi(4))));
                let alpha = 1.0 / (3.0 + 1.8 * c / a);
                Props { a: b * h, iy: b * h.powi(3) / 12.0, iz: h * b.powi(3) / 12.0, j, asy: 5.0 / 6.0 * b * h, asz: 5.0 / 6.0 * b * h, cy: b / 2.0, cz: h / 2.0, ct: 1.0 / (alpha * a * c * c), round: false }
            }
            Section::Circle { diameter } => {
                let d = pos(diameter)?;
                let i = std::f64::consts::PI * d.powi(4) / 64.0;
                let a = std::f64::consts::PI * d * d / 4.0;
                Props { a, iy: i, iz: i, j: 2.0 * i, asy: 0.9 * a, asz: 0.9 * a, cy: d / 2.0, cz: d / 2.0, ct: (d / 2.0) / (2.0 * i), round: true }
            }
            Section::Tube { diameter, wall } => {
                let (dd, t) = (pos(diameter)?, pos(wall)?);
                if 2.0 * t >= dd { return Err("member.badSection".into()); }
                let di = dd - 2.0 * t;
                let i = std::f64::consts::PI * (dd.powi(4) - di.powi(4)) / 64.0;
                let a = std::f64::consts::PI * (dd * dd - di * di) / 4.0;
                Props { a, iy: i, iz: i, j: 2.0 * i, asy: 0.5 * a, asz: 0.5 * a, cy: dd / 2.0, cz: dd / 2.0, ct: (dd / 2.0) / (2.0 * i), round: true }
            }
            Section::IBeam { height, width, web, flange } => {
                let (h, b, tw, tf) = (pos(height)?, pos(width)?, pos(web)?, pos(flange)?);
                if 2.0 * tf >= h || tw >= b { return Err("member.badSection".into()); }
                let hw = h - 2.0 * tf;
                let a = 2.0 * b * tf + hw * tw;
                let iy = (b * h.powi(3) - (b - tw) * hw.powi(3)) / 12.0;
                let iz = (2.0 * tf * b.powi(3) + hw * tw.powi(3)) / 12.0;
                let j = (2.0 * b * tf.powi(3) + (h - tf) * tw.powi(3)) / 3.0;
                Props { a, iy, iz, j, asy: 5.0 / 6.0 * 2.0 * b * tf, asz: h * tw, cy: b / 2.0, cz: h / 2.0, ct: tf.max(tw) / j, round: false }
            }
            Section::BoxSection { width, height, wall } => {
                let (b, h, t) = (pos(width)?, pos(height)?, pos(wall)?);
                if 2.0 * t >= b.min(h) { return Err("member.badSection".into()); }
                let a = b * h - (b - 2.0 * t) * (h - 2.0 * t);
                let iy = (b * h.powi(3) - (b - 2.0 * t) * (h - 2.0 * t).powi(3)) / 12.0;
                let iz = (h * b.powi(3) - (h - 2.0 * t) * (b - 2.0 * t).powi(3)) / 12.0;
                let am = (b - t) * (h - t);
                let j = 4.0 * am * am * t / (2.0 * ((b - t) + (h - t)));
                Props { a, iy, iz, j, asy: 2.0 * b * t, asz: 2.0 * h * t, cy: b / 2.0, cz: h / 2.0, ct: 1.0 / (2.0 * t * am), round: false }
            }
        })
    }

    /// The outline in local (y, z), model units, counter-clockwise (holes not drawn).
    pub fn outline(&self) -> Vec<[f64; 2]> {
        let circle = |r: f64| (0..32).map(|k| { let a = 2.0 * std::f64::consts::PI * k as f64 / 32.0; [r * a.cos(), r * a.sin()] }).collect::<Vec<_>>();
        match *self {
            Section::Rect { width, height } | Section::BoxSection { width, height, .. } => { let (b, h) = (width / 2.0, height / 2.0); vec![[-b, -h], [b, -h], [b, h], [-b, h]] }
            Section::Circle { diameter } | Section::Tube { diameter, .. } => circle(diameter / 2.0),
            Section::IBeam { height, width, web, flange } => {
                let (h, b, w, f) = (height / 2.0, width / 2.0, web / 2.0, flange);
                vec![[-b, -h], [b, -h], [b, -h + f], [w, -h + f], [w, h - f], [b, h - f], [b, h], [-b, h], [-b, h - f], [-w, h - f], [-w, -h + f], [-b, -h + f]]
            }
        }
    }
    /// Size across local z (model units): the width a line pressure on the beam's side acts over.
    pub fn depth(&self) -> f64 {
        match *self {
            Section::Rect { height, .. } | Section::IBeam { height, .. } | Section::BoxSection { height, .. } => height,
            Section::Circle { diameter } | Section::Tube { diameter, .. } => diameter,
        }
    }
    pub fn area_model(&self) -> f64 { self.props(1.0).map(|p| p.a).unwrap_or(0.0) }
}

#[derive(Clone, Debug)]
pub enum Kind {
    /// Local y axis of the section (unit, world) for every element comes from this direction.
    Beam { section: Section, y: V3 },
    /// Thickness in model units; the plies (thickness in model units, angle in degrees from `xref`), if laminated.
    Shell { thickness: f64, layup: Vec<[f64; 2]>, xref: V3 },
}

#[derive(Clone, Debug)]
pub struct Member {
    pub region: u32,
    pub kind: Kind,
    /// Beam: [a, b, NONE]; shell: [a, b, c] (counter-clockwise about the surface normal).
    pub elems: Vec<[u32; 3]>,
}

/// Whether a body's shape is a member (meshed here, not as a solid).
pub fn is_member(node: &Node) -> bool { matches!(node.shape, Shape::Beam { .. } | Shape::ShellPlate { .. } | Shape::ShellCylinder { .. }) }

/// Whether an analysis solves beams and shells as members (the structural and thermal ones). The others
/// (fields, flow, piezoelectric, acoustic) mesh them as the solids they are: see [`as_solid`].
pub fn takes_members(analysis: &str) -> bool {
    matches!(analysis, "mesh" | "static" | "modal" | "buckling" | "harmonic" | "transient" | "spectrum" | "random" | "rotor"
        | "thermal" | "thermalTransient" | "thermalStress" | "nonlinear" | "explicit" | "rigid" | "topology")
}

/// A member's true solid: a beam is its section swept along its length (a box, a round bar, a pipe, a
/// hollow box, an I section), a flat shell a slab of its thickness, a cylindrical shell a tube. None for
/// any other shape.
pub fn as_solid(node: &Node) -> Option<Node> {
    let leaf = |shape: Shape| Node { shape, placement: geom::Placement::default() };
    // Axis Z of a cylinder, tube or extrusion turned onto the beam's axis X (local Y stays Y).
    let along_x = |shape: Shape| Node { shape, placement: geom::Placement { position: [0.0; 3], rotation: [0.0, 90.0, 0.0] } };
    let shape = match &node.shape {
        Shape::Beam { length, section } => {
            let l = *length;
            match *section {
                Section::Rect { width, height } => Shape::Box { size: [l, width, height] },
                Section::Circle { diameter } => Shape::Union { children: vec![along_x(Shape::Cylinder { radius: diameter / 2.0, height: l })] },
                Section::Tube { diameter, wall } => Shape::Union { children: vec![along_x(Shape::Tube { outer: diameter / 2.0, inner: (diameter / 2.0 - wall).max(0.0), height: l })] },
                Section::BoxSection { width, height, wall } => Shape::Subtract { children: vec![
                    leaf(Shape::Box { size: [l, width, height] }),
                    // Longer than the beam: open ends with no skin left over.
                    leaf(Shape::Box { size: [l + 2.0 * width.max(height), width - 2.0 * wall, height - 2.0 * wall] }),
                ] },
                Section::IBeam { .. } => {
                    // The section (y, z) as the extrusion's profile: after the turn, profile (a, b) lies at
                    // (y, z) = (b, −a).
                    let points = section.outline().iter().map(|q| [-q[1], q[0]]).collect();
                    Shape::Union { children: vec![along_x(Shape::Extrude { points, height: l })] }
                }
            }
        }
        Shape::ShellPlate { width, depth, thickness, layup } => Shape::Box { size: [*width, *depth, laminate_thickness(*thickness, layup)] },
        Shape::ShellCylinder { radius, height, thickness, layup } => {
            let t = laminate_thickness(*thickness, layup);
            Shape::Tube { outer: radius + t / 2.0, inner: (radius - t / 2.0).max(0.0), height: *height }
        }
        _ => return None,
    };
    Some(Node { shape, placement: node.placement.clone() })
}

/// Meshes the member bodies (region index, shape) into `mesh`: nodes (welded where members meet,
/// inserted among the corner nodes), shell triangles on the surface, the members' faces (beam ends and
/// side; shell surface and edges). `h`: element size (model units).
pub fn add_members(mesh: &mut Mesh, bodies: &[(u32, &Node, Option<f64>)], h: f64) -> Result<(), String> {
    if bodies.is_empty() { return Ok(()); }
    // Weld tolerance from the model size.
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for (_, n, _) in bodies { if let Ok(s) = geom::Solid::new(n) { for k in 0..3 { lo[k] = lo[k].min(s.bbox.0[k]); hi[k] = hi[k].max(s.bbox.1[k]); } } }
    let tol = (norm(sub(hi, lo)) * 1e-7).max(1e-12);
    let mut pts: Vec<V3> = Vec::new();
    let mut weld: HashMap<[i64; 3], u32> = HashMap::new();
    let mut node_at = |p: V3, pts: &mut Vec<V3>| -> u32 {
        let k = [0, 1, 2].map(|i| (p[i] / (tol * 10.0)).round() as i64);
        for dx in -1..=1 { for dy in -1..=1 { for dz in -1..=1 {
            if let Some(&i) = weld.get(&[k[0] + dx, k[1] + dy, k[2] + dz]) { if norm(sub(pts[i as usize], p)) <= tol * 10.0 { return i; } }
        } } }
        pts.push(p);
        let i = (pts.len() - 1) as u32;
        weld.insert(k, i);
        i
    };
    struct Pending { region: u32, kind: Kind, elems: Vec<[u32; 3]>, faces: Vec<(FaceSpec, V3, V3, f64)> }
    enum FaceSpec { Point(u32), Lines(Vec<[u32; 2]>, f64), Surface }
    let mut pending: Vec<Pending> = Vec::new();
    for &(region, node, size) in bodies {
        let r = geom::rotation(node.placement.rotation);
        let t = node.placement.position;
        let world = |p: V3| -> V3 { let q = [dot(r[0], p), dot(r[1], p), dot(r[2], p)]; [q[0] + t[0], q[1] + t[1], q[2] + t[2]] };
        let dir = |v: V3| -> V3 { normalize([dot(r[0], v), dot(r[1], v), dot(r[2], v)]) };
        let hs = size.filter(|v| *v > 0.0).unwrap_or(h).max(1e-9);
        match &node.shape {
            Shape::Beam { length, section } => {
                if !(*length > 0.0) { return Err("member.badSize".into()); }
                section.props(1.0)?;
                let n = ((length / hs).ceil() as usize).max(4);
                let ids: Vec<u32> = (0..=n).map(|i| node_at(world([-length / 2.0 + length * i as f64 / n as f64, 0.0, 0.0]), &mut pts)).collect();
                let elems: Vec<[u32; 3]> = ids.windows(2).map(|w| [w[0], w[1], NONE]).collect();
                let ax = dir([1.0, 0.0, 0.0]);
                let a = section.area_model();
                let faces = vec![
                    (FaceSpec::Point(ids[0]), world([-length / 2.0, 0.0, 0.0]), geom::scale(ax, -1.0), a),
                    (FaceSpec::Point(ids[n]), world([length / 2.0, 0.0, 0.0]), ax, a),
                    (FaceSpec::Lines(ids.windows(2).map(|w| [w[0], w[1]]).collect(), section.depth()), world([0.0, 0.0, 0.0]), dir([0.0, 0.0, 1.0]), length * section.depth()),
                ];
                pending.push(Pending { region, kind: Kind::Beam { section: section.clone(), y: dir([0.0, 1.0, 0.0]) }, elems, faces });
            }
            Shape::ShellPlate { width, depth, thickness, layup } => {
                let thickness = &laminate_thickness(*thickness, layup);
                if !(*width > 0.0 && *depth > 0.0 && *thickness > 0.0) { return Err("member.badSize".into()); }
                let nx = ((width / hs).ceil() as usize).max(4);
                let ny = ((depth / hs).ceil() as usize).max(4);
                let grid: Vec<Vec<u32>> = (0..=nx).map(|i| (0..=ny).map(|j| node_at(world([-width / 2.0 + width * i as f64 / nx as f64, -depth / 2.0 + depth * j as f64 / ny as f64, 0.0]), &mut pts)).collect()).collect();
                let mut elems = Vec::new();
                for i in 0..nx { for j in 0..ny {
                    let (a, b, c, d) = (grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]);
                    // Alternating diagonals (no preferred direction).
                    if (i + j) % 2 == 0 { elems.push([a, b, c]); elems.push([a, c, d]); } else { elems.push([a, b, d]); elems.push([b, c, d]); }
                } }
                let edge = |list: Vec<u32>| list.windows(2).map(|w| [w[0], w[1]]).collect::<Vec<_>>();
                let z = dir([0.0, 0.0, 1.0]);
                let faces = vec![
                    (FaceSpec::Surface, world([0.0, 0.0, 0.0]), z, width * depth),
                    (FaceSpec::Lines(edge((0..=nx).map(|i| grid[i][0]).collect()), *thickness), world([0.0, -depth / 2.0, 0.0]), dir([0.0, -1.0, 0.0]), width * thickness),
                    (FaceSpec::Lines(edge((0..=ny).map(|j| grid[nx][j]).collect()), *thickness), world([width / 2.0, 0.0, 0.0]), dir([1.0, 0.0, 0.0]), depth * thickness),
                    (FaceSpec::Lines(edge((0..=nx).map(|i| grid[i][ny]).collect()), *thickness), world([0.0, depth / 2.0, 0.0]), dir([0.0, 1.0, 0.0]), width * thickness),
                    (FaceSpec::Lines(edge((0..=ny).map(|j| grid[0][j]).collect()), *thickness), world([-width / 2.0, 0.0, 0.0]), dir([-1.0, 0.0, 0.0]), depth * thickness),
                ];
                pending.push(Pending { region, kind: Kind::Shell { thickness: *thickness, layup: layup.clone(), xref: dir([1.0, 0.0, 0.0]) }, elems, faces });
            }
            Shape::ShellCylinder { radius, height, thickness, layup } => {
                let thickness = &laminate_thickness(*thickness, layup);
                if !(*radius > 0.0 && *height > 0.0 && *thickness > 0.0) { return Err("member.badSize".into()); }
                let nt = ((2.0 * std::f64::consts::PI * radius / hs).ceil() as usize).max(16);
                let nz = ((height / hs).ceil() as usize).max(2);
                let grid: Vec<Vec<u32>> = (0..nt).map(|i| { let a = 2.0 * std::f64::consts::PI * i as f64 / nt as f64; (0..=nz).map(|j| node_at(world([radius * a.cos(), radius * a.sin(), -height / 2.0 + height * j as f64 / nz as f64]), &mut pts)).collect() }).collect();
                let mut elems = Vec::new();
                for i in 0..nt { for j in 0..nz {
                    let i2 = (i + 1) % nt;
                    // Counter-clockwise seen from outside (normal outward).
                    let (a, b, c, d) = (grid[i][j], grid[i2][j], grid[i2][j + 1], grid[i][j + 1]);
                    if (i + j) % 2 == 0 { elems.push([a, b, c]); elems.push([a, c, d]); } else { elems.push([a, b, d]); elems.push([b, c, d]); }
                } }
                let ring = |j: usize| (0..nt).map(|i| [grid[i][j], grid[(i + 1) % nt][j]]).collect::<Vec<_>>();
                let circ = 2.0 * std::f64::consts::PI * radius;
                let faces = vec![
                    (FaceSpec::Surface, world([*radius, 0.0, 0.0]), dir([1.0, 0.0, 0.0]), circ * height),
                    (FaceSpec::Lines(ring(0), *thickness), world([0.0, 0.0, -height / 2.0]), dir([0.0, 0.0, -1.0]), circ * thickness),
                    (FaceSpec::Lines(ring(nz), *thickness), world([0.0, 0.0, height / 2.0]), dir([0.0, 0.0, 1.0]), circ * thickness),
                ];
                pending.push(Pending { region, kind: Kind::Shell { thickness: *thickness, layup: layup.clone(), xref: dir([0.0, 0.0, 1.0]) }, elems, faces });
            }
            _ => {}
        }
    }
    // Insert the member nodes among the corner nodes (mid-side nodes of quadratic solids move up).
    let base = mesh.ncorner as u32;
    let k = pts.len() as u32;
    let shift = |i: u32| if i != NONE && i >= base { i + k } else { i };
    for t in mesh.tet10.iter_mut() { for v in t.iter_mut() { *v = shift(*v); } }
    for t in mesh.tri_mid.iter_mut() { for v in t.iter_mut() { *v = shift(*v); } }
    for c in mesh.contact_nodes.iter_mut() { c.a = shift(c.a); c.b = shift(c.b); }
    let tail = mesh.nodes.split_off(mesh.ncorner);
    mesh.nodes.extend(pts.iter().copied());
    mesh.nodes.extend(tail);
    mesh.ncorner += pts.len();
    let quad = !mesh.tet10.is_empty();
    for p in pending {
        let g = |i: u32| if i == NONE { NONE } else { i + base };
        let elems: Vec<[u32; 3]> = p.elems.iter().map(|e| [g(e[0]), g(e[1]), g(e[2])]).collect();
        for (spec, c, n, a) in p.faces {
            let fi = mesh.faces.len() as u32;
            let mut face = Face { region: p.region, other: NONE, area: a, centroid: c, normal: n, ..Face::default() };
            match spec {
                FaceSpec::Point(i) => face.points = vec![g(i)],
                FaceSpec::Lines(l, w) => { face.lines = l.iter().map(|s| [g(s[0]), g(s[1])]).collect(); face.width = w; }
                FaceSpec::Surface => {
                    for e in &elems {
                        mesh.tris.push(*e);
                        if quad { mesh.tri_mid.push(*e); }
                        mesh.tri_region.push(p.region);
                        mesh.tri_other.push(NONE);
                        mesh.tri_face.push(fi);
                        face.tris.push((mesh.tris.len() - 1) as u32);
                    }
                }
            }
            mesh.faces.push(face);
        }
        mesh.members.push(Member { region: p.region, kind: p.kind, elems });
    }
    Ok(())
}

/// A shell's thickness: the sum of its plies when it has any.
pub fn laminate_thickness(t: f64, layup: &[[f64; 2]]) -> f64 { let s: f64 = layup.iter().map(|p| p[0].max(0.0)).sum(); if s > 0.0 { s } else { t } }

/// Rotation unknowns: for each node (index < mesh.nnodes()) its rotation node number counted from the
/// end of the mesh nodes (NONE: no rotations), and how many there are.
pub fn rotation_nodes(mesh: &Mesh) -> (Vec<u32>, usize) {
    let mut rot = vec![NONE; mesh.nnodes()];
    let mut n = 0u32;
    for m in &mesh.members { for e in &m.elems { for &v in e { if v != NONE && rot[v as usize] == NONE { rot[v as usize] = n; n += 1; } } } }
    (rot, n as usize)
}

// ───────────────────────── element matrices (SI)

pub type Mat = Vec<Vec<f64>>;
fn zeros(n: usize) -> Mat { vec![vec![0.0; n]; n] }
fn sym(k: &mut Mat, i: usize, j: usize, v: f64) { k[i][j] = v; k[j][i] = v; }

/// Local axes of a beam element (rows: x along the element, y, z of the section).
pub fn beam_axes(xa: V3, xb: V3, yref: V3) -> [V3; 3] {
    let x = normalize(sub(xb, xa));
    let mut y = sub(yref, geom::scale(x, dot(yref, x)));
    if norm(y) < 1e-6 { let alt = if x[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [0.0, 1.0, 0.0] }; y = cross(alt, x); }
    let y = normalize(y);
    [x, y, cross(x, y)]
}

/// Beam stiffness, consistent mass and geometric stiffness (axial force p, tension positive) in local axes:
/// dofs [u1 v1 w1 θx1 θy1 θz1  u2 v2 w2 θx2 θy2 θz2].
pub fn beam_local(e: f64, nu: f64, rho: f64, s: &Props, l: f64, p: f64) -> (Mat, Mat, Mat) {
    let g = e / (2.0 * (1.0 + nu));
    let mut k = zeros(12);
    let ea = e * s.a / l;
    sym(&mut k, 0, 0, ea); sym(&mut k, 6, 6, ea); sym(&mut k, 0, 6, -ea);
    let gj = g * s.j / l;
    sym(&mut k, 3, 3, gj); sym(&mut k, 9, 9, gj); sym(&mut k, 3, 9, -gj);
    // Bending in the x–y plane (v, θz) about z; in x–z (w, θy) about y. Shear deformation Φ.
    let phy = 12.0 * e * s.iz / (g * s.asy * l * l);
    let phz = 12.0 * e * s.iy / (g * s.asz * l * l);
    let a = e * s.iz / (l.powi(3) * (1.0 + phy));
    sym(&mut k, 1, 1, 12.0 * a); sym(&mut k, 1, 5, 6.0 * l * a); sym(&mut k, 1, 7, -12.0 * a); sym(&mut k, 1, 11, 6.0 * l * a);
    sym(&mut k, 5, 5, (4.0 + phy) * l * l * a); sym(&mut k, 5, 7, -6.0 * l * a); sym(&mut k, 5, 11, (2.0 - phy) * l * l * a);
    sym(&mut k, 7, 7, 12.0 * a); sym(&mut k, 7, 11, -6.0 * l * a); sym(&mut k, 11, 11, (4.0 + phy) * l * l * a);
    let b = e * s.iy / (l.powi(3) * (1.0 + phz));
    sym(&mut k, 2, 2, 12.0 * b); sym(&mut k, 2, 4, -6.0 * l * b); sym(&mut k, 2, 8, -12.0 * b); sym(&mut k, 2, 10, -6.0 * l * b);
    sym(&mut k, 4, 4, (4.0 + phz) * l * l * b); sym(&mut k, 4, 8, 6.0 * l * b); sym(&mut k, 4, 10, (2.0 - phz) * l * l * b);
    sym(&mut k, 8, 8, 12.0 * b); sym(&mut k, 8, 10, 6.0 * l * b); sym(&mut k, 10, 10, (4.0 + phz) * l * l * b);
    // Consistent mass.
    let mut m = zeros(12);
    let mm = rho * s.a * l;
    sym(&mut m, 0, 0, mm / 3.0); sym(&mut m, 6, 6, mm / 3.0); sym(&mut m, 0, 6, mm / 6.0);
    let mi = rho * (s.iy + s.iz) * l;
    sym(&mut m, 3, 3, mi / 3.0); sym(&mut m, 9, 9, mi / 3.0); sym(&mut m, 3, 9, mi / 6.0);
    let c = mm / 420.0;
    sym(&mut m, 1, 1, 156.0 * c); sym(&mut m, 1, 5, 22.0 * l * c); sym(&mut m, 1, 7, 54.0 * c); sym(&mut m, 1, 11, -13.0 * l * c);
    sym(&mut m, 5, 5, 4.0 * l * l * c); sym(&mut m, 5, 7, 13.0 * l * c); sym(&mut m, 5, 11, -3.0 * l * l * c);
    sym(&mut m, 7, 7, 156.0 * c); sym(&mut m, 7, 11, -22.0 * l * c); sym(&mut m, 11, 11, 4.0 * l * l * c);
    sym(&mut m, 2, 2, 156.0 * c); sym(&mut m, 2, 4, -22.0 * l * c); sym(&mut m, 2, 8, 54.0 * c); sym(&mut m, 2, 10, 13.0 * l * c);
    sym(&mut m, 4, 4, 4.0 * l * l * c); sym(&mut m, 4, 8, -13.0 * l * c); sym(&mut m, 4, 10, -3.0 * l * l * c);
    sym(&mut m, 8, 8, 156.0 * c); sym(&mut m, 8, 10, 22.0 * l * c); sym(&mut m, 10, 10, 4.0 * l * l * c);
    // Geometric stiffness.
    let mut kg = zeros(12);
    let q = p / (30.0 * l);
    sym(&mut kg, 1, 1, 36.0 * q); sym(&mut kg, 1, 5, 3.0 * l * q); sym(&mut kg, 1, 7, -36.0 * q); sym(&mut kg, 1, 11, 3.0 * l * q);
    sym(&mut kg, 5, 5, 4.0 * l * l * q); sym(&mut kg, 5, 7, -3.0 * l * q); sym(&mut kg, 5, 11, -l * l * q);
    sym(&mut kg, 7, 7, 36.0 * q); sym(&mut kg, 7, 11, -3.0 * l * q); sym(&mut kg, 11, 11, 4.0 * l * l * q);
    sym(&mut kg, 2, 2, 36.0 * q); sym(&mut kg, 2, 4, -3.0 * l * q); sym(&mut kg, 2, 8, -36.0 * q); sym(&mut kg, 2, 10, -3.0 * l * q);
    sym(&mut kg, 4, 4, 4.0 * l * l * q); sym(&mut kg, 4, 8, 3.0 * l * q); sym(&mut kg, 4, 10, -l * l * q);
    sym(&mut kg, 8, 8, 36.0 * q); sym(&mut kg, 8, 10, 3.0 * l * q); sym(&mut kg, 10, 10, 4.0 * l * l * q);
    (k, m, kg)
}

/// R^T K R for block-diagonal R (3 × 3 blocks).
pub fn to_global(k: &Mat, axes: &[V3; 3]) -> Mat {
    let n = k.len();
    let nb = n / 3;
    // T: local = T global, T = diag(R) with R rows = axes.
    let mut kt = zeros(n); // K T
    for i in 0..n { for b in 0..nb { for c in 0..3 {
        let mut s = 0.0;
        for r in 0..3 { s += k[i][3 * b + r] * axes[r][c]; }
        kt[i][3 * b + c] = s;
    } } }
    let mut out = zeros(n);
    for b in 0..nb { for c in 0..3 { for j in 0..n {
        let mut s = 0.0;
        for r in 0..3 { s += axes[r][c] * kt[3 * b + r][j]; }
        out[3 * b + c][j] = s;
    } } }
    out
}

/// Local frame of a shell triangle: axes (x along edge 1–2, z normal) and the 2D corner coordinates.
pub fn shell_frame(x: [V3; 3]) -> ([V3; 3], [[f64; 2]; 3]) {
    let e1 = normalize(sub(x[1], x[0]));
    let e3 = normalize(cross(sub(x[1], x[0]), sub(x[2], x[0])));
    let e2 = cross(e3, e1);
    let loc = |p: V3| { let d = sub(p, x[0]); [dot(d, e1), dot(d, e2)] };
    ([e1, e2, e3], [loc(x[0]), loc(x[1]), loc(x[2])])
}

/// Plane stress matrix (E/(1−ν²) …).
fn plane(e: f64, nu: f64) -> [[f64; 3]; 3] { let f = e / (1.0 - nu * nu); [[f, f * nu, 0.0], [f * nu, f, 0.0], [0.0, 0.0, f * (1.0 - nu) / 2.0]] }

/// CST membrane strain–displacement (3 × 6, dofs u1 v1 u2 v2 u3 v3) and the area.
fn cst_b(p: &[[f64; 2]; 3]) -> ([[f64; 6]; 3], f64) {
    let (x1, y1, x2, y2, x3, y3) = (p[0][0], p[0][1], p[1][0], p[1][1], p[2][0], p[2][1]);
    let a2 = (x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1);
    let (b1, b2, b3) = (y2 - y3, y3 - y1, y1 - y2);
    let (c1, c2, c3) = (x3 - x2, x1 - x3, x2 - x1);
    let f = 1.0 / a2;
    ([[b1 * f, 0.0, b2 * f, 0.0, b3 * f, 0.0], [0.0, c1 * f, 0.0, c2 * f, 0.0, c3 * f], [c1 * f, b1 * f, c2 * f, b2 * f, c3 * f, b3 * f]], a2 / 2.0)
}

/// DKT curvature–displacement (3 × 9, dofs w1 θx1 θy1 … with θx = ∂w/∂y, θy = −∂w/∂x) at (ξ, η).
fn dkt_b(p: &[[f64; 2]; 3], xi: f64, eta: f64) -> [[f64; 9]; 3] {
    let (x1, y1, x2, y2, x3, y3) = (p[0][0], p[0][1], p[1][0], p[1][1], p[2][0], p[2][1]);
    let (x23, x31, x12) = (x2 - x3, x3 - x1, x1 - x2);
    let (y23, y31, y12) = (y2 - y3, y3 - y1, y1 - y2);
    let l = |x: f64, y: f64| x * x + y * y;
    let (l23, l31, l12) = (l(x23, y23), l(x31, y31), l(x12, y12));
    let (p4, p5, p6) = (-6.0 * x23 / l23, -6.0 * x31 / l31, -6.0 * x12 / l12);
    let (t4, t5, t6) = (-6.0 * y23 / l23, -6.0 * y31 / l31, -6.0 * y12 / l12);
    let (q4, q5, q6) = (3.0 * x23 * y23 / l23, 3.0 * x31 * y31 / l31, 3.0 * x12 * y12 / l12);
    let (r4, r5, r6) = (3.0 * y23 * y23 / l23, 3.0 * y31 * y31 / l31, 3.0 * y12 * y12 / l12);
    let (a, b) = (1.0 - 2.0 * xi, 1.0 - 2.0 * eta);
    let hx_xi = [p6 * a + (p5 - p6) * eta, q6 * a - (q5 + q6) * eta, -4.0 + 6.0 * (xi + eta) + r6 * a - eta * (r5 + r6), -p6 * a + eta * (p4 + p6), q6 * a - eta * (q6 - q4), -2.0 + 6.0 * xi + r6 * a + eta * (r4 - r6), -eta * (p5 + p4), eta * (q4 - q5), -eta * (r5 - r4)];
    let hy_xi = [t6 * a + (t5 - t6) * eta, 1.0 + r6 * a - (r5 + r6) * eta, -q6 * a + eta * (q5 + q6), -t6 * a + eta * (t4 + t6), -1.0 + r6 * a + eta * (r4 - r6), -q6 * a - eta * (q4 - q6), -eta * (t4 + t5), eta * (r4 - r5), -eta * (q4 - q5)];
    let hx_eta = [-p5 * b - xi * (p6 - p5), q5 * b - xi * (q5 + q6), -4.0 + 6.0 * (xi + eta) + r5 * b - xi * (r5 + r6), xi * (p4 + p6), xi * (q4 - q6), -xi * (r6 - r4), p5 * b - xi * (p4 + p5), q5 * b + xi * (q4 - q5), -2.0 + 6.0 * eta + r5 * b + xi * (r4 - r5)];
    let hy_eta = [-t5 * b - xi * (t6 - t5), 1.0 + r5 * b - xi * (r5 + r6), -q5 * b + xi * (q5 + q6), xi * (t4 + t6), xi * (r4 - r6), -xi * (q4 - q6), t5 * b - xi * (t4 + t5), -1.0 + r5 * b + xi * (r4 - r5), -q5 * b - xi * (q4 - q5)];
    let a2 = x31 * y12 - x12 * y31;
    let mut out = [[0.0; 9]; 3];
    for j in 0..9 {
        out[0][j] = (y31 * hx_xi[j] + y12 * hx_eta[j]) / a2;
        out[1][j] = (-x31 * hy_xi[j] - x12 * hy_eta[j]) / a2;
        out[2][j] = (-x31 * hx_xi[j] - x12 * hx_eta[j] + y31 * hy_xi[j] + y12 * hy_eta[j]) / a2;
    }
    out
}

/// A ply of a laminate: its span through the thickness (m, from the mid-surface), its fibre angle in the
/// element's frame (rad), its stiffness in its own axes and turned into the element's (plane stress,
/// engineering shear), and its strengths (Xt Xc Yt Yc S; zero: no failure check).
pub struct Ply { pub z0: f64, pub z1: f64, pub angle: f64, pub q: [[f64; 3]; 3], pub qbar: [[f64; 3]; 3], pub strength: [f64; 5] }

/// Classical laminate theory: N = A ε⁰ + B κ, M = B ε⁰ + D κ.
pub struct Laminate { pub a: [[f64; 3]; 3], pub b: [[f64; 3]; 3], pub d: [[f64; 3]; 3], pub plies: Vec<Ply>, pub t: f64, pub e_ref: f64 }

impl Laminate {
    /// Membrane forces (N/m) of mid-surface strains and curvatures.
    pub fn forces(&self, em: [f64; 3], k: [f64; 3]) -> [f64; 3] {
        let mut n = [0.0; 3];
        for i in 0..3 { for j in 0..3 { n[i] += self.a[i][j] * em[j] + self.b[i][j] * k[j]; } }
        n
    }
}

/// The stiffness of a ply turned by `ang` (Q̄).
pub fn turn_q(q: &[[f64; 3]; 3], ang: f64) -> [[f64; 3]; 3] {
    let (c, s) = (ang.cos(), ang.sin());
    let (c2, s2) = (c * c, s * s);
    let (q11, q12, q22, q66) = (q[0][0], q[0][1], q[1][1], q[2][2]);
    let b11 = q11 * c2 * c2 + 2.0 * (q12 + 2.0 * q66) * s2 * c2 + q22 * s2 * s2;
    let b12 = (q11 + q22 - 4.0 * q66) * s2 * c2 + q12 * (s2 * s2 + c2 * c2);
    let b22 = q11 * s2 * s2 + 2.0 * (q12 + 2.0 * q66) * s2 * c2 + q22 * c2 * c2;
    let b16 = (q11 - q12 - 2.0 * q66) * s * c2 * c + (q12 - q22 + 2.0 * q66) * s2 * s * c;
    let b26 = (q11 - q12 - 2.0 * q66) * s2 * s * c + (q12 - q22 + 2.0 * q66) * s * c2 * c;
    let b66 = (q11 + q22 - 2.0 * q12 - 2.0 * q66) * s2 * c2 + q66 * (s2 * s2 + c2 * c2);
    [[b11, b12, b16], [b12, b22, b26], [b16, b26, b66]]
}

/// Element-frame strains (εx εy γxy) in a ply's own axes (ε1 ε2 γ12).
pub fn to_ply_axes(e: [f64; 3], ang: f64) -> [f64; 3] {
    let (c, s) = (ang.cos(), ang.sin());
    [c * c * e[0] + s * s * e[1] + s * c * e[2], s * s * e[0] + c * c * e[1] - s * c * e[2], -2.0 * s * c * e[0] + 2.0 * s * c * e[1] + (c * c - s * s) * e[2]]
}

/// Tsai–Wu inverse reserve factor of ply stresses (σ1 σ2 τ12): 1 at failure, above it failed.
pub fn tsai_wu(s: [f64; 3], st: [f64; 5]) -> f64 {
    let [xt, xc, yt, yc, sh] = st;
    if !(xt > 0.0 && xc > 0.0 && yt > 0.0 && yc > 0.0 && sh > 0.0) { return 0.0; }
    let (f1, f2) = (1.0 / xt - 1.0 / xc, 1.0 / yt - 1.0 / yc);
    let (f11, f22, f66) = (1.0 / (xt * xc), 1.0 / (yt * yc), 1.0 / (sh * sh));
    let f12 = -0.5 * (f11 * f22).sqrt();
    // a R² + b R = 1 for the load factor R; the reserve factor's inverse 1 / R.
    let a = f11 * s[0] * s[0] + f22 * s[1] * s[1] + f66 * s[2] * s[2] + 2.0 * f12 * s[0] * s[1];
    let b = f1 * s[0] + f2 * s[1];
    if a <= 0.0 { return if b > 0.0 { b } else { 0.0 }; }
    let r = (-b + (b * b + 4.0 * a).sqrt()) / (2.0 * a);
    if r > 0.0 { 1.0 / r } else { 0.0 }
}

/// The laminate of a shell element: its plies (model units and degrees, bottom first; none: one isotropic
/// or orthotropic layer of the whole thickness), `phi` the angle of the 0° direction in the element frame.
pub fn laminate(mat: &crate::model::Material, thickness: f64, layup: &[[f64; 2]], unit: f64, phi: f64) -> Laminate {
    let ortho = mat.e1 > 0.0 && mat.e2 > 0.0 && mat.g12 > 0.0;
    let q = if ortho {
        let nu21 = mat.nu12 * mat.e2 / mat.e1;
        let den = 1.0 - mat.nu12 * nu21;
        [[mat.e1 / den, mat.nu12 * mat.e2 / den, 0.0], [mat.nu12 * mat.e2 / den, mat.e2 / den, 0.0], [0.0, 0.0, mat.g12]]
    } else { plane(mat.young, mat.poisson) };
    let strength = if ortho { [mat.xt, mat.xc, mat.yt, mat.yc, mat.s12] } else { [0.0; 5] };
    let list: Vec<[f64; 2]> = if layup.iter().any(|p| p[0] > 0.0) { layup.iter().filter(|p| p[0] > 0.0).map(|p| [p[0] * unit, p[1]]).collect() } else { vec![[thickness, 0.0]] };
    let t: f64 = list.iter().map(|p| p[0]).sum();
    let mut z = -t / 2.0;
    let (mut a, mut b, mut d) = ([[0.0; 3]; 3], [[0.0; 3]; 3], [[0.0; 3]; 3]);
    let mut plies = Vec::new();
    for p in &list {
        let (z0, z1) = (z, z + p[0]);
        z = z1;
        let ang = phi + p[1].to_radians();
        let qb = turn_q(&q, ang);
        for i in 0..3 { for j in 0..3 {
            a[i][j] += qb[i][j] * (z1 - z0);
            b[i][j] += qb[i][j] * (z1 * z1 - z0 * z0) / 2.0;
            d[i][j] += qb[i][j] * (z1.powi(3) - z0.powi(3)) / 3.0;
        } }
        plies.push(Ply { z0, z1, angle: ang, q, qbar: qb, strength });
    }
    Laminate { a, b, d, plies, t, e_ref: if ortho { mat.e1.max(mat.e2) } else { mat.young } }
}

/// The angle of a reference direction (world) in a shell element's frame (its projection on the plane).
pub fn ply_angle0(ax: &[V3; 3], xref: V3) -> f64 { dot(xref, ax[1]).atan2(dot(xref, ax[0])) }

/// Shell triangle stiffness in local axes (18 × 18, per node u v w θx θy θz) of a laminate, and the area.
pub fn shell_local(lam: &Laminate, p: &[[f64; 2]; 3]) -> (Mat, f64) {
    let mut k = zeros(18);
    let (bm, area) = cst_b(p);
    let mi = [0usize, 1, 6, 7, 12, 13];
    let bi = [2usize, 3, 4, 8, 9, 10, 14, 15, 16];
    // Membrane (A).
    for i in 0..6 { for j in 0..6 {
        let mut s = 0.0;
        for a in 0..3 { for b in 0..3 { s += bm[a][i] * lam.a[a][b] * bm[b][j]; } }
        k[mi[i]][mi[j]] += s * area;
    } }
    // Bending (D) and membrane–bending coupling (B), three-point rule.
    for (xi, eta) in [(1.0 / 6.0, 1.0 / 6.0), (2.0 / 3.0, 1.0 / 6.0), (1.0 / 6.0, 2.0 / 3.0)] {
        let bb = dkt_b(p, xi, eta);
        for i in 0..9 { for j in 0..9 {
            let mut s = 0.0;
            for a in 0..3 { for b in 0..3 { s += bb[a][i] * lam.d[a][b] * bb[b][j]; } }
            k[bi[i]][bi[j]] += s * area / 3.0;
        } }
        for i in 0..6 { for j in 0..9 {
            let mut s = 0.0;
            for a in 0..3 { for b in 0..3 { s += bm[a][i] * lam.b[a][b] * bb[b][j]; } }
            let v = s * area / 3.0;
            k[mi[i]][bi[j]] += v;
            k[bi[j]][mi[i]] += v;
        } }
    }
    // A small drilling stiffness keeps the in-plane rotation from floating.
    let kd = 1e-3 * lam.e_ref * lam.t.powi(3);
    for n in 0..3 { k[6 * n + 5][6 * n + 5] += kd; }
    (k, area)
}

/// Mid-surface strains and curvatures of a shell element at its centre from local displacements.
pub fn shell_strains(p: &[[f64; 2]; 3], ul: &[f64]) -> ([f64; 3], [f64; 3]) {
    let (bm, _) = cst_b(p);
    let um = [ul[0], ul[1], ul[6], ul[7], ul[12], ul[13]];
    let ub = [ul[2], ul[3], ul[4], ul[8], ul[9], ul[10], ul[14], ul[15], ul[16]];
    let bb = dkt_b(p, 1.0 / 3.0, 1.0 / 3.0);
    let mut em = [0.0; 3];
    let mut ka = [0.0; 3];
    for a in 0..3 { em[a] = (0..6).map(|i| bm[a][i] * um[i]).sum(); ka[a] = (0..9).map(|i| bb[a][i] * ub[i]).sum(); }
    (em, ka)
}

/// The ply surface with the largest equivalent stress (element-frame plane stress) and the largest
/// Tsai–Wu inverse reserve factor of all plies.
pub fn shell_stress(lam: &Laminate, em: [f64; 3], ka: [f64; 3]) -> ([f64; 3], f64) {
    let mut best = ([0.0; 3], -1.0);
    let mut irf: f64 = 0.0;
    for ply in &lam.plies {
        for z in [ply.z0, ply.z1] {
            let e = [em[0] + z * ka[0], em[1] + z * ka[1], em[2] + z * ka[2]];
            let mut s = [0.0; 3];
            for i in 0..3 { for j in 0..3 { s[i] += ply.qbar[i][j] * e[j]; } }
            let vm = (s[0] * s[0] - s[0] * s[1] + s[1] * s[1] + 3.0 * s[2] * s[2]).sqrt();
            if vm > best.1 { best = (s, vm); }
            if ply.strength[0] > 0.0 {
                let e1 = to_ply_axes(e, ply.angle);
                let mut s1 = [0.0; 3];
                for i in 0..3 { for j in 0..3 { s1[i] += ply.q[i][j] * e1[j]; } }
                irf = irf.max(tsai_wu(s1, ply.strength));
            }
        }
    }
    (best.0, irf)
}

/// Shell membrane geometric stiffness from membrane forces (N/m: nx, ny, nxy) on w (18 × 18, local).
pub fn shell_geometric(p: &[[f64; 2]; 3], n: [f64; 3]) -> Mat {
    let (bm, area) = cst_b(p);
    // ∂N_i/∂x = bm[0][2i], ∂N_i/∂y = bm[1][2i+1].
    let gx = [bm[0][0], bm[0][2], bm[0][4]];
    let gy = [bm[1][1], bm[1][3], bm[1][5]];
    let mut kg = zeros(18);
    for i in 0..3 { for j in 0..3 {
        let v = area * (gx[i] * (n[0] * gx[j] + n[2] * gy[j]) + gy[i] * (n[2] * gx[j] + n[1] * gy[j]));
        // The same on all three translations keeps it invariant under the frame (in-plane terms small).
        for c in 0..3 { kg[6 * i + c][6 * j + c] += v; }
    } }
    kg
}

/// A local plane stress (sx, sy, sxy) in the frame as a global 6-vector (xx yy zz xy yz zx).
pub fn plane_to_global(s: [f64; 3], ax: &[V3; 3]) -> [f64; 6] {
    let mut g = [[0.0; 3]; 3];
    let loc = [[s[0], s[2], 0.0], [s[2], s[1], 0.0], [0.0, 0.0, 0.0]];
    for i in 0..3 { for j in 0..3 {
        let mut v = 0.0;
        for a in 0..3 { for b in 0..3 { v += ax[a][i] * loc[a][b] * ax[b][j]; } }
        g[i][j] = v;
    } }
    [g[0][0], g[1][1], g[2][2], g[0][1], g[1][2], g[2][0]]
}

/// A beam fibre stress σ along the axis with a shear τ as a global 6-vector.
pub fn axial_to_global(sigma: f64, tau: f64, ax: &[V3; 3]) -> [f64; 6] {
    let (x, y) = (ax[0], ax[1]);
    let mut g = [[0.0; 3]; 3];
    for i in 0..3 { for j in 0..3 { g[i][j] = sigma * x[i] * x[j] + tau * (x[i] * y[j] + y[i] * x[j]); } }
    [g[0][0], g[1][1], g[2][2], g[0][1], g[1][2], g[2][0]]
}

// ───────────────────────── with the model (SI)

use crate::model::Model;

/// Global dofs of a member element: per node three translations, then its three rotations.
pub fn elem_dofs(e: &[u32; 3], nmesh: usize, rot: &[u32]) -> Vec<usize> {
    e.iter().filter(|&&v| v != NONE).flat_map(|&a| {
        let r = nmesh + rot[a as usize] as usize;
        [3 * a as usize, 3 * a as usize + 1, 3 * a as usize + 2, 3 * r, 3 * r + 1, 3 * r + 2]
    }).collect()
}

/// Node lists of the member elements for the sparsity pattern (nodes and their rotation nodes).
pub fn pattern_lists(model: &Model, nmesh: usize, rot: &[u32]) -> Vec<Vec<u32>> {
    model.mesh.members.iter().flat_map(|m| m.elems.iter().map(|e| {
        let nodes: Vec<u32> = e.iter().copied().filter(|&v| v != NONE).collect();
        let mut out = nodes.clone();
        out.extend(nodes.iter().map(|&a| (nmesh + rot[a as usize] as usize) as u32));
        out
    })).collect()
}

fn flat(m: &Mat) -> Vec<f64> { m.iter().flatten().copied().collect() }

/// One element in global axes: dofs, stiffness (or geometric stiffness) and mass, flat row-major.
pub struct Elem { pub dofs: Vec<usize>, pub k: Vec<f64>, pub m: Vec<f64> }

/// Every member element's stiffness and mass — or, with `pre` (the displacements of a prestress), its
/// geometric stiffness in place of the stiffness.
pub fn elements(model: &Model, nmesh: usize, rot: &[u32], pre: Option<&[f64]>) -> Result<Vec<Elem>, String> {
    let u = model.unit();
    let mut out = Vec::new();
    for mem in &model.mesh.members {
        let mat = &model.mats[mem.region as usize];
        mat.check_structural()?;
        let (e, nu, rho) = (mat.young, mat.poisson, mat.density);
        for el in &mem.elems {
            let dofs = elem_dofs(el, nmesh, rot);
            let _ = (e, nu);
            match &mem.kind {
                Kind::Beam { section, y } => {
                    let s = section.props(u)?;
                    let (xa, xb) = (model.x[el[0] as usize], model.x[el[1] as usize]);
                    let l = norm(sub(xb, xa));
                    let ax = beam_axes(xa, xb, *y);
                    let p = match pre { Some(d) => beam_forces(d, &dofs, &ax, e, nu, &s, l)[0][0], None => 0.0 };
                    let (k, m, kg) = beam_local(e, nu, rho, &s, l, p);
                    let k = if pre.is_some() { to_global(&kg, &ax) } else { to_global(&k, &ax) };
                    out.push(Elem { dofs, k: flat(&k), m: flat(&to_global(&m, &ax)) });
                }
                Kind::Shell { thickness, layup, xref } => {
                    let x = [model.x[el[0] as usize], model.x[el[1] as usize], model.x[el[2] as usize]];
                    let (ax, p) = shell_frame(x);
                    let lam = laminate(mat, thickness * u, layup, u, ply_angle0(&ax, *xref));
                    let t = lam.t;
                    let (k, area) = shell_local(&lam, &p);
                    let k = match pre {
                        Some(d) => {
                            let (em, ka) = shell_strains(&p, &local_dofs(d, &dofs, &ax));
                            shell_geometric(&p, lam.forces(em, ka))
                        }
                        None => k,
                    };
                    // Lumped mass: translations rho t A / 3, rotations with the rotary inertia of the thickness.
                    let mut m = vec![0.0; 18 * 18];
                    let mt = rho * t * area / 3.0;
                    for n in 0..3 { for c in 0..3 { m[(6 * n + c) * 18 + 6 * n + c] = mt; m[(6 * n + 3 + c) * 18 + 6 * n + 3 + c] = mt * t * t / 12.0; } }
                    out.push(Elem { dofs, k: flat(&to_global(&k, &ax)), m });
                }
            }
        }
    }
    Ok(out)
}

/// Element displacements in local axes (blocks of three turned by the axes).
fn local_dofs(u: &[f64], dofs: &[usize], ax: &[V3; 3]) -> Vec<f64> {
    let g: Vec<f64> = dofs.iter().map(|&d| u.get(d).copied().unwrap_or(0.0)).collect();
    let mut out = vec![0.0; g.len()];
    for b in 0..g.len() / 3 { for r in 0..3 { out[3 * b + r] = (0..3).map(|c| ax[r][c] * g[3 * b + c]).sum(); } }
    out
}

/// Section forces of a beam element at its two ends in local axes: [N (tension +), Vy, Vz, T, My, Mz].
pub fn beam_forces(u: &[f64], dofs: &[usize], ax: &[V3; 3], e: f64, nu: f64, s: &Props, l: f64) -> [[f64; 6]; 2] {
    beam_end_forces(&local_dofs(u, dofs, ax), e, nu, s, l)
}

/// Section forces at the ends from the element's local displacements.
fn beam_end_forces(ul: &[f64], e: f64, nu: f64, s: &Props, l: f64) -> [[f64; 6]; 2] {
    let (k, _, _) = beam_local(e, nu, 0.0, s, l, 0.0);
    let f: Vec<f64> = (0..12).map(|i| (0..12).map(|j| k[i][j] * ul[j]).sum()).collect();
    [[-f[0], f[1], f[2], f[3], f[4], f[5]], [f[6], f[7], f[8], f[9], f[10], f[11]]]
}

// ───────────────────────── large rotations (corotational)

pub type M3 = [[f64; 3]; 3];

/// Rotation matrix of a rotation vector (Rodrigues).
pub fn rot_matrix(t: V3) -> M3 {
    let a2 = dot(t, t);
    let a = a2.sqrt();
    let (s, c) = if a < 1e-6 { (1.0 - a2 / 6.0, 0.5 - a2 / 24.0) } else { (a.sin() / a, (1.0 - a.cos()) / a2) };
    let k = [[0.0, -t[2], t[1]], [t[2], 0.0, -t[0]], [-t[1], t[0], 0.0]];
    let mut r = [[0.0; 3]; 3];
    for i in 0..3 { for j in 0..3 {
        let kk: f64 = (0..3).map(|m| k[i][m] * k[m][j]).sum();
        r[i][j] = if i == j { 1.0 } else { 0.0 } + s * k[i][j] + c * kk;
    } }
    r
}

/// Rotation vector of a rotation matrix (angles below π).
pub fn rot_vector(r: &M3) -> V3 {
    let w = [r[2][1] - r[1][2], r[0][2] - r[2][0], r[1][0] - r[0][1]];
    let cos = ((r[0][0] + r[1][1] + r[2][2] - 1.0) / 2.0).clamp(-1.0, 1.0);
    let sin = 0.5 * norm(w);
    let a = sin.atan2(cos);
    let f = if sin < 1e-6 { 0.5 * (1.0 + a * a / 6.0) } else { 0.5 * a / sin };
    w.map(|v| v * f)
}

pub fn mat_vec(m: &M3, v: V3) -> V3 { [0, 1, 2].map(|i| m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]) }
pub fn mat_mul(a: &M3, b: &M3) -> M3 { [0, 1, 2].map(|i| [0, 1, 2].map(|j| (0..3).map(|k| a[i][k] * b[k][j]).sum())) }

/// A node's rotation `r` seen from an element's current axes `ax`, relative to its initial axes `ax0`
/// (rows): the rotation vector of A R A0ᵀ.
fn relative_rotation(ax: &[V3; 3], r: &M3, ax0: &[V3; 3]) -> V3 {
    let ra: [V3; 3] = [0, 1, 2].map(|j| mat_vec(r, ax0[j]));
    let l: M3 = [0, 1, 2].map(|i| [0, 1, 2].map(|j| dot(ax[i], ra[j])));
    rot_vector(&l)
}

/// One member element seen from its own axes: the axes (rows) and the element's displacements in them.
/// Small rotations: the initial axes and the displacements turned into them. Large (corotational): the
/// axes follow the element and the displacements are what is left once its rigid motion is taken out —
/// a beam's stretch and its ends' rotations against the axes, a shell's in-plane strain and its corners'
/// rotations against its plane. The rotation unknowns are rotation vectors.
fn local_state(model: &Model, kind: &Kind, el: &[u32; 3], dofs: &[usize], u: &[f64], large: bool) -> ([V3; 3], Vec<f64>) {
    local_state_with(model, kind, el, dofs, u, large, None)
}

/// As `local_state`; `rots` (the rotation matrices of the rotation nodes, and the number of mesh nodes)
/// in place of the rotation vectors in `u`.
fn local_state_with(model: &Model, kind: &Kind, el: &[u32; 3], dofs: &[usize], u: &[f64], large: bool, rots: Option<(&[M3], usize)>) -> ([V3; 3], Vec<f64>) {
    let g = |d: usize| u.get(d).copied().unwrap_or(0.0);
    let rm = |d: usize| -> M3 { match rots { Some((r, nm)) => r[d / 3 - nm], None => rot_matrix([g(d), g(d + 1), g(d + 2)]) } };
    let moved = |p: V3, k: usize| -> V3 { [p[0] + g(dofs[k]), p[1] + g(dofs[k + 1]), p[2] + g(dofs[k + 2])] };
    match kind {
        Kind::Beam { y, .. } => {
            let (xa, xb) = (model.x[el[0] as usize], model.x[el[1] as usize]);
            let ax0 = beam_axes(xa, xb, *y);
            if !large { return (ax0, local_dofs(u, dofs, &ax0)); }
            let (ra, rb) = (rm(dofs[3]), rm(dofs[9]));
            let (pa, pb) = (moved(xa, 0), moved(xb, 6));
            // The section's y axis: the mean of the two ends' turned y axes.
            let q = geom::scale(geom::add(mat_vec(&ra, ax0[1]), mat_vec(&rb, ax0[1])), 0.5);
            let ax = beam_axes(pa, pb, q);
            let stretch = norm(sub(pb, pa)) - norm(sub(xb, xa));
            let mut ul = vec![0.0; 12];
            ul[0] = -0.5 * stretch;
            ul[6] = 0.5 * stretch;
            ul[3..6].copy_from_slice(&relative_rotation(&ax, &ra, &ax0));
            ul[9..12].copy_from_slice(&relative_rotation(&ax, &rb, &ax0));
            (ax, ul)
        }
        Kind::Shell { .. } => {
            let x = [model.x[el[0] as usize], model.x[el[1] as usize], model.x[el[2] as usize]];
            let (ax0, p0) = shell_frame(x);
            if !large { return (ax0, local_dofs(u, dofs, &ax0)); }
            let (ax, p) = shell_frame([moved(x[0], 0), moved(x[1], 6), moved(x[2], 12)]);
            let mut ul = vec![0.0; 18];
            for n in 0..3 {
                ul[6 * n] = p[n][0] - p0[n][0];
                ul[6 * n + 1] = p[n][1] - p0[n][1];
                let r = rm(dofs[6 * n + 3]);
                ul[6 * n + 3..6 * n + 6].copy_from_slice(&relative_rotation(&ax, &r, &ax0));
            }
            (ax, ul)
        }
    }
}

/// A member element ready for repeated internal force evaluations: its dofs and local stiffness, the
/// section (beams) or laminate (shells), the initial corner coordinates in its plane (shells), its lumped
/// translational mass per node and the rotary inertia per node (kg, kg·m²).
pub struct Prepared {
    pub dofs: Vec<usize>,
    member: usize,
    elem: usize,
    kl: Mat,
    section: Option<Props>,
    lam: Option<Laminate>,
    p0: [[f64; 2]; 3],
    len: f64,
    pub mass: f64,
    pub inertia: f64,
}

pub fn prepare(model: &Model, nmesh: usize, rot: &[u32]) -> Result<Vec<Prepared>, String> {
    let unit = model.unit();
    let mut out = Vec::new();
    for (mi, mem) in model.mesh.members.iter().enumerate() {
        let mat = &model.mats[mem.region as usize];
        mat.check_structural()?;
        for (ei, el) in mem.elems.iter().enumerate() {
            let dofs = elem_dofs(el, nmesh, rot);
            out.push(match &mem.kind {
                Kind::Beam { section, .. } => {
                    let s = section.props(unit)?;
                    let l = norm(sub(model.x[el[1] as usize], model.x[el[0] as usize]));
                    let (kl, _, _) = beam_local(mat.young, mat.poisson, 0.0, &s, l, 0.0);
                    let m = mat.density * s.a * l / 2.0;
                    Prepared { dofs, member: mi, elem: ei, kl, section: Some(s), lam: None, p0: [[0.0; 2]; 3], len: l, mass: m, inertia: mat.density * (s.iy + s.iz) * l / 2.0 }
                }
                Kind::Shell { thickness, layup, xref } => {
                    let x = [model.x[el[0] as usize], model.x[el[1] as usize], model.x[el[2] as usize]];
                    let (ax, p) = shell_frame(x);
                    let lam = laminate(mat, thickness * unit, layup, unit, ply_angle0(&ax, *xref));
                    let (kl, area) = shell_local(&lam, &p);
                    let m = mat.density * lam.t * area / 3.0;
                    let len = (0..3).map(|i| norm(sub(x[(i + 1) % 3], x[i]))).fold(f64::INFINITY, f64::min);
                    let inertia = m * lam.t * lam.t / 12.0;
                    Prepared { dofs, member: mi, elem: ei, kl, section: None, lam: Some(lam), p0: p, len, mass: m, inertia }
                }
            });
        }
    }
    Ok(out)
}

impl Prepared {
    /// The shortest side (m): a beam's length, a shell triangle's shortest edge.
    pub fn size(&self) -> f64 { self.len }

    /// An upper bound of the element's highest natural frequency (rad/s) with lumped masses `mass`
    /// (translations) and `inertia` (rotations) at its nodes (Gershgorin on M^-1/2 K M^-1/2).
    pub fn omega_max(&self, mass: f64, inertia: f64) -> f64 {
        let n = self.kl.len();
        let m = |i: usize| if i % 6 < 3 { mass } else { inertia }.max(1e-300);
        (0..n).map(|i| (0..n).map(|j| self.kl[i][j].abs() / (m(i) * m(j)).sqrt()).sum::<f64>()).fold(0.0, f64::max).sqrt()
    }
}

/// Internal force (global axes, the element's dofs) and, with `tangent`, the tangent stiffness (flat,
/// row-major) of a prepared member element at displacements `u`; `large`: corotational.
pub fn internal(model: &Model, pe: &Prepared, u: &[f64], large: bool, tangent: bool) -> (Vec<f64>, Option<Vec<f64>>) {
    internal_with(model, pe, u, large, tangent, None)
}

/// As `internal`, corotational, with the rotation nodes' rotation matrices (and the number of mesh nodes).
pub fn internal_rot(model: &Model, pe: &Prepared, u: &[f64], rots: &[M3], nmesh: usize) -> Vec<f64> {
    internal_with(model, pe, u, true, false, Some((rots, nmesh))).0
}

fn internal_with(model: &Model, pe: &Prepared, u: &[f64], large: bool, tangent: bool, rots: Option<(&[M3], usize)>) -> (Vec<f64>, Option<Vec<f64>>) {
    let mem = &model.mesh.members[pe.member];
    let el = &mem.elems[pe.elem];
    let (ax, ul) = local_state_with(model, &mem.kind, el, &pe.dofs, u, large, rots);
    let n = ul.len();
    let fl: Vec<f64> = (0..n).map(|i| (0..n).map(|j| pe.kl[i][j] * ul[j]).sum()).collect();
    let mut f = vec![0.0; n];
    for b in 0..n / 3 { for c in 0..3 { f[3 * b + c] = (0..3).map(|r| ax[r][c] * fl[3 * b + r]).sum(); } }
    if !tangent { return (f, None); }
    if large && rots.is_none() && pe.section.is_some() {
        // The corotational beam tangent: central differences of the internal force (the turning of the frame
        // with the displacements is in it, so Newton converges quadratically, also near limit points),
        // symmetrised for the solvers.
        let ue: Vec<f64> = pe.dofs.iter().map(|&d| u.get(d).copied().unwrap_or(0.0)).collect();
        let loc: Vec<usize> = (0..n).collect();
        let size = (0..el.len()).flat_map(|a| (0..el.len()).map(move |b| (a, b))).filter(|(a, b)| a < b && (el[*a] as usize) < model.x.len() && (el[*b] as usize) < model.x.len())
            .map(|(a, b)| norm(sub(model.x[el[a] as usize], model.x[el[b] as usize]))).fold(0.0, f64::max).max(1e-9);
        let force = |v: &[f64]| -> Vec<f64> {
            let (ax, ul) = local_state_with(model, &mem.kind, el, &loc, v, true, None);
            let fl: Vec<f64> = (0..n).map(|i| (0..n).map(|j| pe.kl[i][j] * ul[j]).sum()).collect();
            let mut g = vec![0.0; n];
            for b in 0..n / 3 { for c in 0..3 { g[3 * b + c] = (0..3).map(|r| ax[r][c] * fl[3 * b + r]).sum(); } }
            g
        };
        let mut kg = vec![0.0; n * n];
        let mut v = ue.clone();
        for j in 0..n {
            let h = if j % 6 < 3 { 1e-6 * size } else { 1e-6 };
            v[j] = ue[j] + h;
            let fp = force(&v);
            v[j] = ue[j] - h;
            let fm = force(&v);
            v[j] = ue[j];
            for i in 0..n { kg[i * n + j] = (fp[i] - fm[i]) / (2.0 * h); }
        }
        for i in 0..n { for j in 0..i { let s = 0.5 * (kg[i * n + j] + kg[j * n + i]); kg[i * n + j] = s; kg[j * n + i] = s; } }
        return (f, Some(kg));
    }
    let mut k = pe.kl.clone();
    if large {
        // The geometric stiffness of the current axial force (beams) or membrane forces (shells).
        let kg = match (&pe.section, &pe.lam) {
            (Some(s), _) => { let mat = &model.mats[mem.region as usize]; beam_local(mat.young, mat.poisson, 0.0, s, pe.len, fl[6]).2 }
            (_, Some(lam)) => { let (em, ka) = shell_strains(&pe.p0, &ul); shell_geometric(&pe.p0, lam.forces(em, ka)) }
            _ => zeros(n),
        };
        for i in 0..n { for j in 0..n { k[i][j] += kg[i][j]; } }
    }
    (f, Some(flat(&to_global(&k, &ax))))
}

/// Stresses at the member nodes (averaged over their elements): shells the surface with the larger
/// equivalent stress, beams the extreme fibre with the shear of torsion. Nodes of solid elements keep theirs.
pub fn stresses(model: &Model, u: &[f64], s: &mut [[f64; 6]], eps: &mut [[f64; 6]], has_solid: &[bool]) -> Result<(), String> {
    stresses_thermal(model, u, s, eps, has_solid, None)
}

/// As `stresses`, less the thermal strain of a temperature rise `dt` at each node.
pub fn stresses_thermal(model: &Model, u: &[f64], s: &mut [[f64; 6]], eps: &mut [[f64; 6]], has_solid: &[bool], dt: Option<&dyn Fn(usize) -> f64>) -> Result<(), String> {
    stresses_with(model, u, s, eps, has_solid, dt, false)
}

/// As `stresses`, the displacements taken as large rotations (corotational) with `large`.
pub fn stresses_large(model: &Model, u: &[f64], s: &mut [[f64; 6]], eps: &mut [[f64; 6]], has_solid: &[bool], large: bool) -> Result<(), String> {
    stresses_with(model, u, s, eps, has_solid, None, large)
}

fn stresses_with(model: &Model, u: &[f64], s: &mut [[f64; 6]], eps: &mut [[f64; 6]], has_solid: &[bool], dt: Option<&dyn Fn(usize) -> f64>, large: bool) -> Result<(), String> {
    if model.mesh.members.is_empty() { return Ok(()); }
    let (rot, _) = rotation_nodes(&model.mesh);
    let nmesh = model.mesh.nnodes();
    let unit = model.unit();
    let mut acc = vec![[0.0; 6]; s.len()];
    let mut cnt = vec![0.0; s.len()];
    let mut reg = vec![0usize; s.len()];
    for mem in &model.mesh.members {
        let mat = &model.mats[mem.region as usize];
        let (e, nu) = (mat.young, mat.poisson);
        for el in &mem.elems {
            let dofs = elem_dofs(el, nmesh, &rot);
            let per_node: Vec<(u32, [f64; 6])> = match &mem.kind {
                Kind::Beam { section, .. } => {
                    let sp = section.props(unit)?;
                    let (xa, xb) = (model.x[el[0] as usize], model.x[el[1] as usize]);
                    let (ax, ul) = local_state(model, &mem.kind, el, &dofs, u, large);
                    let f = beam_end_forces(&ul, e, nu, &sp, norm(sub(xb, xa)));
                    let n_th = dt.map_or(0.0, |d| e * sp.a * mat.cte * 0.5 * (d(el[0] as usize) + d(el[1] as usize)));
                    [0usize, 1].iter().map(|&k| {
                        let [n, _, _, t, my, mz] = f[k];
                        let n = n - n_th;
                        let bend = if sp.round { (my * my + mz * mz).sqrt() * sp.cz / sp.iy } else { my.abs() * sp.cz / sp.iy + mz.abs() * sp.cy / sp.iz };
                        let a = n / sp.a;
                        let sigma = if (a + bend).abs() >= (a - bend).abs() { a + bend } else { a - bend };
                        (el[k], axial_to_global(sigma, t * sp.ct, &ax))
                    }).collect()
                }
                Kind::Shell { thickness, layup, xref } => {
                    let x = [model.x[el[0] as usize], model.x[el[1] as usize], model.x[el[2] as usize]];
                    let (ax0, p) = shell_frame(x);
                    let lam = laminate(mat, thickness * unit, layup, unit, ply_angle0(&ax0, *xref));
                    let (ax, ul) = local_state(model, &mem.kind, el, &dofs, u, large);
                    let (mut em, ka) = shell_strains(&p, &ul);
                    if let Some(d) = dt { let th = mat.cte * el.iter().map(|&n| d(n as usize)).sum::<f64>() / 3.0; em[0] -= th; em[1] -= th; }
                    let (s, _) = shell_stress(&lam, em, ka);
                    let g = plane_to_global(s, &ax);
                    el.iter().map(|&n| (n, g)).collect()
                }
            };
            for (n, g) in per_node {
                let n = n as usize;
                if has_solid[n] { continue; }
                for c in 0..6 { acc[n][c] += g[c]; }
                cnt[n] += 1.0;
                reg[n] = mem.region as usize;
            }
        }
    }
    for n in 0..s.len() {
        if cnt[n] == 0.0 { continue; }
        let v = acc[n].map(|x| x / cnt[n]);
        s[n] = v;
        // Strains of the isotropic material (engineering shears).
        let mat = &model.mats[reg[n]];
        let (e, nu) = (mat.young, mat.poisson);
        let g = e / (2.0 * (1.0 + nu));
        eps[n] = [(v[0] - nu * (v[1] + v[2])) / e, (v[1] - nu * (v[2] + v[0])) / e, (v[2] - nu * (v[0] + v[1])) / e, v[3] / g, v[4] / g, v[5] / g];
    }
    Ok(())
}

/// Heat conduction and capacity of the members (scalar, one dof a node): a beam as a two-node bar
/// (k A / L), a shell triangle as a plane conductor of its thickness. Per element: (nodes, K, C) for
/// conductivity k and capacity ρc = 1 (the caller scales); `None` from `coef` skips the region.
pub fn scalar_elements(model: &Model, coef: &dyn Fn(u32) -> Option<(f64, f64)>) -> Result<Vec<(Vec<usize>, Vec<f64>, Vec<f64>)>, String> {
    let u = model.unit();
    let mut out = Vec::new();
    for mem in &model.mesh.members {
        let Some((k, c)) = coef(mem.region) else { continue };
        for el in &mem.elems {
            match &mem.kind {
                Kind::Beam { section, .. } => {
                    let a = section.props(u)?.a;
                    let len = norm(sub(model.x[el[1] as usize], model.x[el[0] as usize])).max(1e-300);
                    let kk = k * a / len;
                    let cc = c * a * len / 6.0;
                    out.push((vec![el[0] as usize, el[1] as usize], vec![kk, -kk, -kk, kk], vec![2.0 * cc, cc, cc, 2.0 * cc]));
                }
                Kind::Shell { thickness, .. } => {
                    let t = thickness * u;
                    let x = [model.x[el[0] as usize], model.x[el[1] as usize], model.x[el[2] as usize]];
                    let (g, area) = tri_gradients(x);
                    let mut ke = vec![0.0; 9];
                    let mut ce = vec![0.0; 9];
                    for i in 0..3 { for j in 0..3 { ke[i * 3 + j] = k * t * area * dot(g[i], g[j]); ce[i * 3 + j] = c * t * area / 12.0 * if i == j { 2.0 } else { 1.0 }; } }
                    out.push((el.iter().map(|&n| n as usize).collect(), ke, ce));
                }
            }
        }
    }
    Ok(out)
}

/// Gradients of a triangle's three linear shape functions (in its plane) and its area.
fn tri_gradients(x: [V3; 3]) -> ([V3; 3], f64) {
    let n2 = cross(sub(x[1], x[0]), sub(x[2], x[0]));
    let two_a = norm(n2).max(1e-300);
    let n = geom::scale(n2, 1.0 / two_a);
    let g = [0usize, 1, 2].map(|i| geom::scale(cross(n, sub(x[(i + 2) % 3], x[(i + 1) % 3])), 1.0 / two_a));
    (g, 0.5 * two_a)
}

/// Volume of the members of a region (m³) and the share of a volume source each node takes there
/// (∫ N dV): (volume, [(node, share)]).
pub fn region_volume_shares(model: &Model, region: u32) -> Result<(f64, Vec<(usize, f64)>), String> {
    let u = model.unit();
    let (mut vol, mut shares) = (0.0, Vec::new());
    for mem in model.mesh.members.iter().filter(|m| m.region == region) {
        for el in &mem.elems {
            match &mem.kind {
                Kind::Beam { section, .. } => {
                    let v = section.props(u)?.a * norm(sub(model.x[el[1] as usize], model.x[el[0] as usize]));
                    vol += v;
                    shares.push((el[0] as usize, v / 2.0));
                    shares.push((el[1] as usize, v / 2.0));
                }
                Kind::Shell { thickness, .. } => {
                    let x = [model.x[el[0] as usize], model.x[el[1] as usize], model.x[el[2] as usize]];
                    let v = thickness * u * tri_gradients(x).1;
                    vol += v;
                    for &n in el { shares.push((n as usize, v / 3.0)); }
                }
            }
        }
    }
    Ok((vol, shares))
}

/// Loads of the members' thermal strain (temperature rise `dt` at each node, isotropic expansion):
/// a beam's axial E A α ΔT pushing its ends apart, a shell's in-plane E t α ΔT / (1 − ν) on its edges.
pub fn thermal_loads(model: &Model, dt: &dyn Fn(usize) -> f64, f: &mut [f64]) -> Result<(), String> {
    let u = model.unit();
    for mem in &model.mesh.members {
        let mat = &model.mats[mem.region as usize];
        if mat.cte == 0.0 { continue; }
        for el in &mem.elems {
            match &mem.kind {
                Kind::Beam { section, .. } => {
                    let (xa, xb) = (model.x[el[0] as usize], model.x[el[1] as usize]);
                    let e = normalize(sub(xb, xa));
                    let n = mat.young * section.props(u)?.a * mat.cte * 0.5 * (dt(el[0] as usize) + dt(el[1] as usize));
                    for q in 0..3 { f[3 * el[0] as usize + q] -= n * e[q]; f[3 * el[1] as usize + q] += n * e[q]; }
                }
                Kind::Shell { thickness, .. } => {
                    let x = [model.x[el[0] as usize], model.x[el[1] as usize], model.x[el[2] as usize]];
                    let (g, area) = tri_gradients(x);
                    let davg = el.iter().map(|&n| dt(n as usize)).sum::<f64>() / 3.0;
                    let s0 = mat.young * mat.cte * davg / (1.0 - mat.poisson);
                    for (i, &n) in el.iter().enumerate() { for q in 0..3 { f[3 * n as usize + q] += s0 * thickness * u * area * g[i][q]; } }
                }
            }
        }
    }
    Ok(())
}

/// Mass (kg), volume (m³) and the first moment of mass (kg·m, for the centre of gravity) of the members.
/// Mass (kg), first moment (kg·m) and second moment ∫ x xᵀ dm (kg·m²) of each member's body:
/// (region, mass, first, second). Beams as lines with their section's own second moments, shells as
/// surfaces with their thickness's.
pub fn mass_moments(model: &Model) -> Result<Vec<(u32, f64, V3, M3)>, String> {
    let u = model.unit();
    let mut out: Vec<(u32, f64, V3, M3)> = Vec::new();
    for mem in &model.mesh.members {
        let rho = model.mats[mem.region as usize].density;
        let (mut m, mut f, mut s) = (0.0, [0.0; 3], [[0.0; 3]; 3]);
        for el in &mem.elems {
            match &mem.kind {
                Kind::Beam { section, y } => {
                    let p = section.props(u)?;
                    let (a, b) = (model.x[el[0] as usize], model.x[el[1] as usize]);
                    let l = norm(sub(b, a));
                    let me = rho * p.a * l;
                    m += me;
                    for k in 0..3 { f[k] += me * 0.5 * (a[k] + b[k]); }
                    let ax = beam_axes(a, b, *y);
                    for i in 0..3 { for j in 0..3 {
                        s[i][j] += me * ((a[i] * a[j] + b[i] * b[j]) / 3.0 + (a[i] * b[j] + b[i] * a[j]) / 6.0)
                            + rho * l * (p.iz * ax[1][i] * ax[1][j] + p.iy * ax[2][i] * ax[2][j]);
                    } }
                }
                Kind::Shell { thickness, .. } => {
                    let x = [model.x[el[0] as usize], model.x[el[1] as usize], model.x[el[2] as usize]];
                    let nrm = cross(sub(x[1], x[0]), sub(x[2], x[0]));
                    let area = 0.5 * norm(nrm);
                    let t = thickness * u;
                    let me = rho * t * area;
                    m += me;
                    let c: V3 = [0, 1, 2].map(|k| x[0][k] + x[1][k] + x[2][k]);
                    for k in 0..3 { f[k] += me * c[k] / 3.0; }
                    let n = normalize(nrm);
                    for i in 0..3 { for j in 0..3 {
                        s[i][j] += me / 12.0 * (x.iter().map(|q| q[i] * q[j]).sum::<f64>() + c[i] * c[j]) + me * t * t / 12.0 * n[i] * n[j];
                    } }
                }
            }
        }
        out.push((mem.region, m, f, s));
    }
    Ok(out)
}

pub fn mass(model: &Model) -> Result<(f64, f64, V3), String> {
    let (mut m, mut v, mut c) = (0.0, 0.0, [0.0; 3]);
    let u = model.unit();
    for mem in &model.mesh.members {
        let rho = model.mats[mem.region as usize].density;
        for el in &mem.elems {
            let (vol, mid) = match &mem.kind {
                Kind::Beam { section, .. } => {
                    let (a, b) = (model.x[el[0] as usize], model.x[el[1] as usize]);
                    (section.props(u)?.a * norm(sub(b, a)), geom::scale(geom::add(a, b), 0.5))
                }
                Kind::Shell { thickness, .. } => {
                    let (a, b, cc) = (model.x[el[0] as usize], model.x[el[1] as usize], model.x[el[2] as usize]);
                    (thickness * u * 0.5 * norm(cross(sub(b, a), sub(cc, a))), geom::scale(geom::add(geom::add(a, b), cc), 1.0 / 3.0))
                }
            };
            v += vol;
            m += rho * vol;
            for k in 0..3 { c[k] += rho * vol * mid[k]; }
        }
    }
    Ok((m, v, c))
}

/// The largest Tsai–Wu inverse reserve factor at each corner node (of the composite shells around it);
/// None when no shell has ply strengths.
pub fn failure(model: &Model, u: &[f64]) -> Option<Vec<f64>> {
    let unit = model.unit();
    let any = model.mesh.members.iter().any(|m| matches!(m.kind, Kind::Shell { .. }) && model.mats[m.region as usize].xt > 0.0 && model.mats[m.region as usize].e1 > 0.0);
    if !any { return None; }
    let (rot, _) = rotation_nodes(&model.mesh);
    let nmesh = model.mesh.nnodes();
    let mut out = vec![0.0; model.mesh.ncorner];
    for mem in &model.mesh.members {
        let Kind::Shell { thickness, layup, xref } = &mem.kind else { continue };
        let mat = &model.mats[mem.region as usize];
        for el in &mem.elems {
            let dofs = elem_dofs(el, nmesh, &rot);
            let x = [model.x[el[0] as usize], model.x[el[1] as usize], model.x[el[2] as usize]];
            let (ax, p) = shell_frame(x);
            let lam = laminate(mat, thickness * unit, layup, unit, ply_angle0(&ax, *xref));
            let (em, ka) = shell_strains(&p, &local_dofs(u, &dofs, &ax));
            let (_, irf) = shell_stress(&lam, em, ka);
            for &n in el { let n = n as usize; if n < out.len() { out[n] = f64::max(out[n], irf); } }
        }
    }
    Some(out)
}

// ───────────────────────── display (model units)

/// A member body for the 3D view: triangles (positions, normals), edge lines, the member node each
/// vertex follows (three nodes and weights a vertex, as the display layer reads them) and each triangle's face.
pub struct Display { pub pos: Vec<f64>, pub nrm: Vec<f64>, pub edges: Vec<f64>, pub nodes: Vec<u32>, pub weights: Vec<f64>, pub tri_face: Vec<u32> }

impl Display {
    fn tri(&mut self, p: [V3; 3], n: [V3; 3], nodes: [u32; 3], face: u32) {
        // Wound counter-clockwise toward the normals.
        let fwd = dot(cross(sub(p[1], p[0]), sub(p[2], p[0])), geom::add(geom::add(n[0], n[1]), n[2])) >= 0.0;
        let order = if fwd { [0, 1, 2] } else { [0, 2, 1] };
        for &k in &order {
            self.pos.extend_from_slice(&p[k]);
            self.nrm.extend_from_slice(&n[k]);
            self.nodes.extend_from_slice(&[nodes[k], nodes[k], nodes[k]]);
            self.weights.extend_from_slice(&[1.0, 0.0, 0.0]);
        }
        self.tri_face.push(face);
    }
    fn line(&mut self, a: V3, b: V3) { self.edges.extend_from_slice(&a); self.edges.extend_from_slice(&b); }
}

/// Ear clipping of a simple polygon (counter-clockwise), index triples.
fn ears(poly: &[[f64; 2]]) -> Vec<[usize; 3]> {
    let mut idx: Vec<usize> = (0..poly.len()).collect();
    let mut out = Vec::new();
    let cross2 = |a: [f64; 2], b: [f64; 2], c: [f64; 2]| (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let mut guard = 0;
    while idx.len() > 3 && guard < 10_000 {
        guard += 1;
        let n = idx.len();
        let mut cut = false;
        for i in 0..n {
            let (a, b, c) = (idx[(i + n - 1) % n], idx[i], idx[(i + 1) % n]);
            if cross2(poly[a], poly[b], poly[c]) <= 1e-12 { continue; }
            let inside = idx.iter().any(|&p| p != a && p != b && p != c && cross2(poly[a], poly[b], poly[p]) > 0.0 && cross2(poly[b], poly[c], poly[p]) > 0.0 && cross2(poly[c], poly[a], poly[p]) > 0.0);
            if inside { continue; }
            out.push([a, b, c]);
            idx.remove(i);
            cut = true;
            break;
        }
        if !cut { break; }
    }
    if idx.len() == 3 { out.push([idx[0], idx[1], idx[2]]); }
    out
}

/// The display of the member body of `region` (None: not a member).
pub fn display(model: &Model, region: u32) -> Option<Display> {
    let mesh = &model.mesh;
    let mem = mesh.members.iter().find(|m| m.region == region)?;
    let faces: Vec<u32> = (0..mesh.faces.len() as u32).filter(|&f| mesh.faces[f as usize].region == region).collect();
    let p = |i: u32| mesh.nodes[i as usize];
    let mut d = Display { pos: Vec::new(), nrm: Vec::new(), edges: Vec::new(), nodes: Vec::new(), weights: Vec::new(), tri_face: Vec::new() };
    match &mem.kind {
        Kind::Beam { section, y } => {
            let (end_a, end_b, side) = (faces[0], faces[1], faces[2]);
            let outline = section.outline();
            let round = matches!(section, Section::Circle { .. } | Section::Tube { .. });
            let n = outline.len();
            let last = mem.elems.len() - 1;
            for (k, el) in mem.elems.iter().enumerate() {
                let (a, b) = (el[0], el[1]);
                let ax = beam_axes(p(a), p(b), *y);
                let at = |o: [f64; 2], base: V3| geom::add(base, geom::add(geom::scale(ax[1], o[0]), geom::scale(ax[2], o[1])));
                let dir = |v: [f64; 2]| normalize(geom::add(geom::scale(ax[1], v[0]), geom::scale(ax[2], v[1])));
                for i in 0..n {
                    let (o0, o1) = (outline[i], outline[(i + 1) % n]);
                    // Outward normal of the outline edge (counter-clockwise outline): (dz, −dy); round: radial.
                    let en = dir([o1[1] - o0[1], -(o1[0] - o0[0])]);
                    let (n0, n1) = if round { (dir(o0), dir(o1)) } else { (en, en) };
                    let (pa0, pa1, pb0, pb1) = (at(o0, p(a)), at(o1, p(a)), at(o0, p(b)), at(o1, p(b)));
                    d.tri([pa0, pb0, pb1], [n0, n0, n1], [a, b, b], side);
                    d.tri([pa0, pb1, pa1], [n0, n1, n1], [a, b, a], side);
                    if !round && k == 0 { d.line(pa0, at(o0, p(mem.elems[last][1]))); }
                }
                // End caps and outlines.
                for (node, face, sign, show) in [(a, end_a, -1.0, k == 0), (b, end_b, 1.0, k == last)] {
                    if !show { continue; }
                    let cn = geom::scale(ax[0], sign);
                    for t in ears(&outline) { d.tri([at(outline[t[0]], p(node)), at(outline[t[1]], p(node)), at(outline[t[2]], p(node))], [cn, cn, cn], [node, node, node], face); }
                    for i in 0..n { d.line(at(outline[i], p(node)), at(outline[(i + 1) % n], p(node))); }
                }
            }
        }
        Kind::Shell { thickness, .. } => {
            let h = thickness / 2.0;
            let surface = faces[0];
            // Node normals: the elements around a node.
            let mut nn: HashMap<u32, V3> = HashMap::new();
            for el in &mem.elems {
                let f = cross(sub(p(el[1]), p(el[0])), sub(p(el[2]), p(el[0])));
                for &v in el { let e = nn.entry(v).or_insert([0.0; 3]); *e = geom::add(*e, f); }
            }
            let nrm = |v: u32| normalize(nn[&v]);
            // Boundary edges (one element) and the edge face that holds each.
            let mut count: HashMap<(u32, u32), u32> = HashMap::new();
            for el in &mem.elems { for (a, b) in [(el[0], el[1]), (el[1], el[2]), (el[2], el[0])] { *count.entry((a.min(b), a.max(b))).or_insert(0) += 1; } }
            let mut edge_face: HashMap<(u32, u32), u32> = HashMap::new();
            for &f in &faces[1..] { for l in &mesh.faces[f as usize].lines { edge_face.insert((l[0].min(l[1]), l[0].max(l[1])), f); } }
            for el in &mem.elems {
                let top = el.map(|v| geom::add(p(v), geom::scale(nrm(v), h)));
                let bot = el.map(|v| geom::sub(p(v), geom::scale(nrm(v), h)));
                let nt = el.map(nrm);
                let nb = nt.map(|v| geom::scale(v, -1.0));
                d.tri(top, nt, *el, surface);
                d.tri([bot[0], bot[2], bot[1]], [nb[0], nb[2], nb[1]], [el[0], el[2], el[1]], surface);
                for (i, j) in [(0usize, 1usize), (1, 2), (2, 0)] {
                    let (a, b) = (el[i], el[j]);
                    if count[&(a.min(b), a.max(b))] != 1 { continue; }
                    let face = edge_face.get(&(a.min(b), a.max(b))).copied().unwrap_or(surface);
                    // Outward in the surface: away from the element's third corner.
                    let k = 3 - i - j;
                    let mid = geom::scale(geom::add(p(a), p(b)), 0.5);
                    let mut out = normalize(cross(sub(p(b), p(a)), nt[i]));
                    if dot(out, sub(mid, p(el[k]))) < 0.0 { out = geom::scale(out, -1.0); }
                    d.tri([top[i], bot[i], bot[j]], [out, out, out], [a, a, b], face);
                    d.tri([top[i], bot[j], top[j]], [out, out, out], [a, b, b], face);
                    d.line(top[i], top[j]);
                    d.line(bot[i], bot[j]);
                }
            }
        }
    }
    Some(d)
}

#[cfg(test)]
mod tests {
    use crate::out::{decode, read_f32};
    use crate::run_job_json;
    use serde_json::Value;

    /// Runs a job; the decoded JSON and its binary blobs.
    fn run(job: &str) -> (Value, Vec<u8>) {
        let bytes = run_job_json(job, &mut |_, _| true).unwrap_or_else(|e| panic!("job failed: {e}"));
        decode(&bytes).unwrap()
    }
    fn field(v: &(Value, Vec<u8>), path: &[&str]) -> Vec<f64> {
        let mut r = &v.0;
        for p in path { r = &r[*p]; }
        read_f32(&v.1, r).iter().map(|x| *x as f64).collect()
    }
    /// Index of the mesh node nearest a point (model units).
    fn node_at(v: &(Value, Vec<u8>), p: [f64; 3]) -> usize {
        let pos = field(v, &["mesh", "positions"]);
        (0..pos.len() / 3).min_by(|&a, &b| {
            let d = |i: usize| (pos[3 * i] - p[0]).powi(2) + (pos[3 * i + 1] - p[1]).powi(2) + (pos[3 * i + 2] - p[2]).powi(2);
            d(a).partial_cmp(&d(b)).unwrap()
        }).unwrap()
    }
    fn face(body: &str, c: [f64; 3], n: [f64; 3], a: f64) -> String { format!(r#"{{ "body": "{body}", "c": [{}, {}, {}], "n": [{}, {}, {}], "a": {a} }}"#, c[0], c[1], c[2], n[0], n[1], n[2]) }

    const E: f64 = 200e9;
    const NU: f64 = 0.3;
    const RHO: f64 = 7850.0;

    fn beam_job(analysis: &str, load: &str, settings: &str) -> String {
        format!(r#"{{ "analysis": "{analysis}", "unit": 0.001,
          "bodies": [{{ "id": "b1", "material": "steel", "shape": {{ "type": "beam", "length": 100, "section": {{ "kind": "rect", "width": 10, "height": 10 }}, "placement": {{ "position": [50, 0, 0] }} }} }}],
          "mesh": {{ "size": 10 }},
          "bcs": [ {{ "type": "fixed", "faces": [{}] }} {load} ],
          "settings": {{ {settings} }} }}"#, face("b1", [0.0, 0.0, 0.0], [-1.0, 0.0, 0.0], 100.0))
    }

    #[test]
    fn a_cantilever_beam_bends_as_timoshenko_says() {
        let tip = face("b1", [100.0, 0.0, 0.0], [1.0, 0.0, 0.0], 100.0);
        let v = run(&beam_job("static", &format!(r#", {{ "type": "force", "vector": [0, 0, -1000], "faces": [{tip}] }}"#), ""));
        let i = 0.01f64.powi(4) / 12.0;
        let a = 1e-4;
        let g = E / (2.0 * (1.0 + NU));
        let exact = 1000.0 * 0.1f64.powi(3) / (3.0 * E * i) + 1000.0 * 0.1 / (5.0 / 6.0 * g * a);
        let d = v.0["result"]["max"]["displacement"].as_f64().unwrap();
        assert!((d - exact).abs() / exact < 2e-3, "tip {d} vs {exact}");
        // Root stress M c / I and the support's reaction.
        let s = v.0["result"]["max"]["vonMises"].as_f64().unwrap();
        let sigma = 1000.0 * 0.1 * 0.005 / i;
        assert!((s - sigma).abs() / sigma < 2e-3, "stress {s} vs {sigma}");
        let r = v.0["reactions"][0]["force"][2].as_f64().unwrap();
        assert!((r - 1000.0).abs() < 1e-6, "reaction {r}");
        // Mass of the beam: rho A L.
        let m = v.0["mass"].as_f64().unwrap();
        assert!((m - RHO * a * 0.1).abs() < 1e-9, "mass {m}");
    }

    #[test]
    fn beam_frequency_and_buckling_load() {
        let i = 0.01f64.powi(4) / 12.0;
        let a = 1e-4;
        let f1 = 1.875f64.powi(2) / (2.0 * std::f64::consts::PI) * (E * i / (RHO * a * 0.1f64.powi(4))).sqrt();
        let v = run(&beam_job("modal", "", r#""modes": 4"#));
        let f = v.0["modes"][0]["frequency"].as_f64().unwrap();
        // Shear and rotary inertia make a short beam a little softer than Euler–Bernoulli.
        assert!(f < f1 && (f - f1).abs() / f1 < 0.015, "f1 {f} vs {f1}");
        let f2 = v.0["modes"][1]["frequency"].as_f64().unwrap();
        assert!((f2 - f).abs() / f < 1e-6, "square section: a pair ({f}, {f2})");
        // Effective mass of the bending modes is a share of the beam's mass.
        let tip = face("b1", [100.0, 0.0, 0.0], [1.0, 0.0, 0.0], 100.0);
        let b = run(&beam_job("buckling", &format!(r#", {{ "type": "force", "vector": [-1000, 0, 0], "faces": [{tip}] }}"#), r#""modes": 2"#));
        let pcr = std::f64::consts::PI.powi(2) * E * i / (4.0 * 0.1f64.powi(2));
        let p = b.0["modes"][0]["factor"].as_f64().unwrap() * 1000.0;
        assert!((p - pcr).abs() / pcr < 0.01, "Pcr {p} vs {pcr}");
    }

    #[test]
    fn beams_that_meet_are_joined() {
        // Two halves end to end: the same as one beam.
        let tip = face("b2", [100.0, 0.0, 0.0], [1.0, 0.0, 0.0], 100.0);
        let job = format!(r#"{{ "analysis": "static", "unit": 0.001,
          "bodies": [
            {{ "id": "b1", "material": "steel", "shape": {{ "type": "beam", "length": 50, "section": {{ "kind": "rect", "width": 10, "height": 10 }}, "placement": {{ "position": [25, 0, 0] }} }} }},
            {{ "id": "b2", "material": "steel", "shape": {{ "type": "beam", "length": 50, "section": {{ "kind": "rect", "width": 10, "height": 10 }}, "placement": {{ "position": [75, 0, 0] }} }} }}],
          "mesh": {{ "size": 10 }},
          "bcs": [ {{ "type": "fixed", "faces": [{}] }}, {{ "type": "force", "vector": [0, 0, -1000], "faces": [{tip}] }} ] }}"#, face("b1", [0.0, 0.0, 0.0], [-1.0, 0.0, 0.0], 100.0));
        let two = run(&job).0["result"]["max"]["displacement"].as_f64().unwrap();
        let tip1 = face("b1", [100.0, 0.0, 0.0], [1.0, 0.0, 0.0], 100.0);
        let one = run(&beam_job("static", &format!(r#", {{ "type": "force", "vector": [0, 0, -1000], "faces": [{tip1}] }}"#), "")).0["result"]["max"]["displacement"].as_f64().unwrap();
        assert!((two - one).abs() / one < 1e-9, "{two} vs {one}");
    }

    /// An L of two members at a right angle: a column (fixed at its foot, length b up Z) and an arm (length a
    /// along X) with a load P down at the arm's end: δ = P a³ / 3EI + P a² b / EI (the column turns the arm).
    fn l_frame_tip(beams: bool) -> f64 {
        let (a, b) = (100.0, 100.0);
        let bodies = if beams {
            r#"{ "id": "col", "material": "m0", "shape": { "type": "beam", "length": 100, "section": { "kind": "rect", "width": 20, "height": 2 }, "placement": { "position": [0, 0, 50], "rotation": [0, -90, 0] } } },
               { "id": "arm", "material": "m0", "shape": { "type": "beam", "length": 100, "section": { "kind": "rect", "width": 20, "height": 2 }, "placement": { "position": [50, 0, 100] } } }"#
        } else {
            r#"{ "id": "col", "material": "m0", "shape": { "type": "shellPlate", "width": 100, "depth": 20, "thickness": 2, "placement": { "position": [0, 0, 50], "rotation": [0, -90, 0] } } },
               { "id": "arm", "material": "m0", "shape": { "type": "shellPlate", "width": 100, "depth": 20, "thickness": 2, "placement": { "position": [50, 0, 100] } } }"#
        };
        let (foot, end) = if beams {
            (face("col", [0.0, 0.0, 0.0], [0.0, 0.0, -1.0], 40.0), face("arm", [100.0, 0.0, 100.0], [1.0, 0.0, 0.0], 40.0))
        } else {
            (face("col", [0.0, 0.0, 0.0], [0.0, 0.0, -1.0], 40.0), face("arm", [100.0, 0.0, 100.0], [1.0, 0.0, 0.0], 40.0))
        };
        let job = format!(r#"{{ "analysis": "static", "unit": 0.001,
          "materials": {{ "m0": {{ "name": "m0", "young": 2e11, "poisson": 0.0, "density": 7850 }} }},
          "bodies": [ {bodies} ],
          "mesh": {{ "size": 5 }},
          "bcs": [ {{ "type": "fixed", "faces": [{foot}] }}, {{ "type": "force", "vector": [0, 0, -10], "faces": [{end}] }} ] }}"#);
        let v = run(&job);
        let i = 0.02 * 0.002f64.powi(3) / 12.0;
        let exact = 10.0 * (a / 1000.0f64).powi(3) / (3.0 * 2e11 * i) + 10.0 * (a / 1000.0f64).powi(2) * (b / 1000.0) / (2e11 * i);
        let n = node_at(&v, [100.0, 0.0, 100.0]);
        let uz = field(&v, &["result", "fields", "uz"])[n];
        -uz / exact
    }

    #[test]
    fn a_right_angle_turns_the_moment_beams_and_shells() {
        let b = l_frame_tip(true);
        assert!((b - 1.0).abs() < 0.01, "beam L-frame {b} of the exact tip deflection");
        let s = l_frame_tip(false);
        assert!((s - 1.0).abs() < 0.03, "shell L-bracket {s} of the exact tip deflection");
    }

    fn plate(edges: &str, size: f64) -> (Value, Vec<u8>) {
        let e = |c: [f64; 3], n: [f64; 3]| face("p", c, n, 100.0);
        let faces = [e([0.0, -50.0, 0.0], [0.0, -1.0, 0.0]), e([50.0, 0.0, 0.0], [1.0, 0.0, 0.0]), e([0.0, 50.0, 0.0], [0.0, 1.0, 0.0]), e([-50.0, 0.0, 0.0], [-1.0, 0.0, 0.0])].join(",");
        run(&format!(r#"{{ "analysis": "static", "unit": 0.001,
          "bodies": [{{ "id": "p", "material": "steel", "shape": {{ "type": "shellPlate", "width": 100, "depth": 100, "thickness": 1 }} }}],
          "mesh": {{ "size": {size} }},
          "bcs": [ {{ "type": "{edges}", "x": 0, "y": 0, "z": 0, "faces": [{faces}] }}, {{ "type": "pressure", "value": 10000, "faces": [{}] }} ] }}"#, face("p", [0.0, 0.0, 0.0], [0.0, 0.0, 1.0], 10000.0)))
    }

    #[test]
    fn square_plates_under_pressure_match_the_plate_series() {
        // w_max = α q a⁴ / D: simply supported α = 0.00406, clamped 0.00126 (ν = 0.3).
        let d = E * 1e-9 / (12.0 * (1.0 - NU * NU));
        let q = 1e4;
        for (edges, alpha) in [("displacement", 0.00406), ("fixed", 0.00126)] {
            let v = plate(edges, 5.0);
            let w = v.0["result"]["max"]["displacement"].as_f64().unwrap();
            let exact = alpha * q * 0.1f64.powi(4) / d;
            assert!((w - exact).abs() / exact < 0.03, "{edges}: {w} vs {exact}");
            // Downwards (the pressure pushes against the surface normal +Z).
            let n = node_at(&v, [0.0, 0.0, 0.0]);
            assert!(field(&v, &["result", "fields", "uz"])[n] < 0.0);
        }
        // Simply supported plate: centre bending stress σ = β q a² / t², β = 0.2874 (ν = 0.3).
        let v = plate("displacement", 5.0);
        let n = node_at(&v, [0.0, 0.0, 0.0]);
        let sx = field(&v, &["result", "fields", "sx"])[n].abs();
        let exact = 0.2874 * q * 0.01 / 1e-6;
        assert!((sx - exact).abs() / exact < 0.05, "centre stress {sx} vs {exact}");
    }

    #[test]
    fn a_plate_vibrates_at_its_first_frequency() {
        // Simply supported square plate: f11 = (π / a²) √(D / ρ t).
        let e = |c: [f64; 3], n: [f64; 3]| face("p", c, n, 100.0);
        let faces = [e([0.0, -50.0, 0.0], [0.0, -1.0, 0.0]), e([50.0, 0.0, 0.0], [1.0, 0.0, 0.0]), e([0.0, 50.0, 0.0], [0.0, 1.0, 0.0]), e([-50.0, 0.0, 0.0], [-1.0, 0.0, 0.0])].join(",");
        let v = run(&format!(r#"{{ "analysis": "modal", "unit": 0.001,
          "bodies": [{{ "id": "p", "material": "steel", "shape": {{ "type": "shellPlate", "width": 100, "depth": 100, "thickness": 1 }} }}],
          "mesh": {{ "size": 5 }},
          "bcs": [ {{ "type": "displacement", "x": 0, "y": 0, "z": 0, "faces": [{faces}] }} ], "settings": {{ "modes": 2 }} }}"#));
        let d = E * 1e-9 / (12.0 * (1.0 - NU * NU));
        let exact = std::f64::consts::PI / 0.01 * (d / (RHO * 1e-3)).sqrt();
        let f = v.0["modes"][0]["frequency"].as_f64().unwrap();
        assert!((f - exact).abs() / exact < 0.03, "f11 {f} vs {exact}");
    }

    #[test]
    fn a_cylinder_under_pressure_carries_hoop_stress() {
        // Free ends, held at the bottom rim: at mid-height σθ = p r / t, nothing along the axis.
        let job = format!(r#"{{ "analysis": "static", "unit": 0.001,
          "bodies": [{{ "id": "c", "material": "steel", "shape": {{ "type": "shellCylinder", "radius": 50, "height": 300, "thickness": 2 }} }}],
          "mesh": {{ "size": 6 }},
          "bcs": [ {{ "type": "fixed", "faces": [{}] }}, {{ "type": "pressure", "value": -1e6, "faces": [{}] }} ] }}"#,
            face("c", [0.0, 0.0, -150.0], [0.0, 0.0, -1.0], 628.3), face("c", [50.0, 0.0, 0.0], [1.0, 0.0, 0.0], 94248.0));
        let v = run(&job);
        let n = node_at(&v, [50.0, 0.0, 0.0]);
        let vm = field(&v, &["result", "fields", "vonMises"])[n];
        let exact = 1e6 * 0.05 / 0.002;
        assert!((vm - exact).abs() / exact < 0.03, "hoop {vm} vs {exact}");
        // Grows outward: u_r = p r² / (E t).
        let ux = field(&v, &["result", "fields", "ux"])[n];
        let ur = 1e6 * 0.05f64.powi(2) / (E * 0.002);
        assert!((ux - ur).abs() / ur < 0.03, "radial {ux} vs {ur}");
    }
}

#[cfg(test)]
mod composite_tests {
    use crate::out::{decode, read_f32};
    use crate::run_job_json;
    use serde_json::Value;

    fn run(job: &str) -> (Value, Vec<u8>) {
        let bytes = run_job_json(job, &mut |_, _| true).unwrap_or_else(|e| panic!("job failed: {e}"));
        decode(&bytes).unwrap()
    }
    fn field(v: &(Value, Vec<u8>), path: &[&str]) -> Vec<f64> {
        let mut r = &v.0;
        for p in path { r = &r[*p]; }
        read_f32(&v.1, r).iter().map(|x| *x as f64).collect()
    }
    fn node_at(v: &(Value, Vec<u8>), p: [f64; 3]) -> usize {
        let pos = field(v, &["mesh", "positions"]);
        (0..pos.len() / 3).min_by(|&a, &b| {
            let d = |i: usize| (pos[3 * i] - p[0]).powi(2) + (pos[3 * i + 1] - p[1]).powi(2) + (pos[3 * i + 2] - p[2]).powi(2);
            d(a).partial_cmp(&d(b)).unwrap()
        }).unwrap()
    }

    /// A strip 100 × 10 mm along X held at x = −50, loaded at x = +50 (force vector), with the given plies.
    fn strip(material: &str, layup: &str, force: &str, materials: &str) -> (Value, Vec<u8>) {
        run(&format!(r#"{{ "analysis": "static", "unit": 0.001, "materials": {{ {materials} }},
          "bodies": [{{ "id": "s", "material": "{material}", "shape": {{ "type": "shellPlate", "width": 100, "depth": 10, "thickness": 1, "layup": {layup} }} }}],
          "mesh": {{ "size": 2.5 }},
          "bcs": [ {{ "type": "fixed", "faces": [{{ "body": "s", "c": [-50, 0, 0], "n": [-1, 0, 0], "a": 10 }}] }},
                   {{ "type": "force", "vector": {force}, "faces": [{{ "body": "s", "c": [50, 0, 0], "n": [1, 0, 0], "a": 10 }}] }} ] }}"#))
    }

    #[test]
    fn an_isotropic_layup_behaves_as_the_plain_shell() {
        // Orthotropic entries equal to an isotropic steel: any ply angles give the plain plate.
        let iso = r#""iso": { "name": "iso", "young": 2e11, "poisson": 0.3, "density": 7850, "e1": 2e11, "e2": 2e11, "g12": 7.6923076923e10, "nu12": 0.3 }"#;
        let plain = strip("steel", "[]", "[0, 0, -10]", "").0["result"]["max"]["displacement"].as_f64().unwrap();
        let lay = strip("iso", "[[0.25, 0], [0.25, 45], [0.25, -30], [0.25, 90]]", "[0, 0, -10]", iso).0["result"]["max"]["displacement"].as_f64().unwrap();
        assert!((lay - plain).abs() / plain < 1e-6, "{lay} vs {plain}");
    }

    #[test]
    fn fibres_along_or_across_the_strip_set_its_bending_stiffness() {
        // Narrow strip: δ = 4 P L³ / (E b t³) with E = E1 (0° plies) or E2 (90°).
        let p = 1.0;
        let (l, b, t) = (0.1f64, 0.01f64, 0.001f64);
        for (ang, e) in [(0.0, 135e9), (90.0, 10e9)] {
            let v = strip("cfrp", &format!("[[0.5, {ang}], [0.5, {ang}]]"), &format!("[0, 0, -{p}]"), "");
            let d = v.0["result"]["max"]["displacement"].as_f64().unwrap();
            let exact = 4.0 * p * l.powi(3) / (e * b * t.powi(3));
            assert!((d - exact).abs() / exact < 0.05, "{ang}°: {d} vs {exact}");
        }
    }

    #[test]
    fn tension_along_the_fibres_fails_at_the_fibre_strength() {
        // σ1 = F / (b t) far from the clamp; Tsai–Wu's inverse reserve factor σ1 / Xt there.
        let v = strip("cfrp", "[[0.5, 0], [0.5, 0]]", "[500, 0, 0]", "");
        let n = node_at(&v, [40.0, 0.0, 0.0]);
        let irf = field(&v, &["result", "fields", "failure"])[n];
        let exact = 500.0 / (0.01 * 0.001) / 1500e6;
        assert!((irf - exact).abs() / exact < 0.02, "IRF {irf} vs {exact}");
        // Across the fibres the same pull is near the (much lower) transverse strength.
        let w = strip("cfrp", "[[0.5, 90], [0.5, 90]]", "[500, 0, 0]", "");
        let irf90 = field(&w, &["result", "fields", "failure"])[node_at(&w, [40.0, 0.0, 0.0])];
        let exact90 = 500.0 / (0.01 * 0.001) / 50e6;
        assert!((irf90 - exact90).abs() / exact90 < 0.02, "IRF 90° {irf90} vs {exact90}");
    }
}

#[cfg(test)]
mod thermal_tests {
    use crate::out::decode;
    use crate::run_job_json;

    fn run(job: &str) -> serde_json::Value { decode(&run_job_json(job, &mut |_, _| true).unwrap_or_else(|e| panic!("job failed: {e}"))).unwrap().0 }
    fn face(body: &str, c: [f64; 3], n: [f64; 3], a: f64) -> String { format!(r#"{{ "body": "{body}", "c": [{}, {}, {}], "n": [{}, {}, {}], "a": {a} }}"#, c[0], c[1], c[2], n[0], n[1], n[2]) }
    const BEAM: &str = r#"{ "id": "b1", "material": "steel", "shape": { "type": "beam", "length": 100, "section": { "kind": "rect", "width": 10, "height": 10 }, "placement": { "position": [50, 0, 0] } } }"#;

    #[test]
    fn heat_flows_along_a_beam() {
        // 5 W in at one end, 20 °C at the other: ΔT = Q L / (k A) with steel's k = 60.5 W/m·K.
        let v = run(&format!(r#"{{ "analysis": "thermal", "unit": 0.001, "bodies": [{BEAM}], "mesh": {{ "size": 10 }},
          "bcs": [ {{ "type": "heatFlow", "value": 5, "faces": [{}] }}, {{ "type": "temperature", "value": 20, "faces": [{}] }} ] }}"#,
          face("b1", [0.0, 0.0, 0.0], [-1.0, 0.0, 0.0], 100.0), face("b1", [100.0, 0.0, 0.0], [1.0, 0.0, 0.0], 100.0)));
        let t = v["result"]["max"]["temperature"].as_f64().unwrap();
        let expect = 20.0 + 5.0 * 0.1 / (60.5 * 1e-4);
        assert!((t - expect).abs() < 1e-6 * expect, "T {t} vs {expect}");
    }

    #[test]
    fn a_held_beam_and_plate_heated_up_carry_the_thermal_stress() {
        // Both ends fixed, 100 K warmer: σ = E α ΔT (beam); a plate held on all edges: E α ΔT / (1 − ν).
        let (e, a, nu, dt) = (200e9, 1.2e-5, 0.3, 100.0);
        let beam = run(&format!(r#"{{ "analysis": "static", "unit": 0.001, "bodies": [{BEAM}], "mesh": {{ "size": 10 }},
          "bcs": [ {{ "type": "fixed", "faces": [{}, {}] }}, {{ "type": "thermal", "value": 122 }} ], "settings": {{ "referenceTemperature": 22 }} }}"#,
          face("b1", [0.0, 0.0, 0.0], [-1.0, 0.0, 0.0], 100.0), face("b1", [100.0, 0.0, 0.0], [1.0, 0.0, 0.0], 100.0)));
        let s = beam["result"]["max"]["vonMises"].as_f64().unwrap();
        assert!((s - e * a * dt).abs() / (e * a * dt) < 1e-6, "beam {s}");
        let edge = |c: [f64; 3], n: [f64; 3]| face("p", c, n, 100.0);
        let edges = [edge([0.0, -50.0, 0.0], [0.0, -1.0, 0.0]), edge([50.0, 0.0, 0.0], [1.0, 0.0, 0.0]), edge([0.0, 50.0, 0.0], [0.0, 1.0, 0.0]), edge([-50.0, 0.0, 0.0], [-1.0, 0.0, 0.0])].join(",");
        let plate = run(&format!(r#"{{ "analysis": "static", "unit": 0.001,
          "bodies": [{{ "id": "p", "material": "steel", "shape": {{ "type": "shellPlate", "width": 100, "depth": 100, "thickness": 2 }} }}],
          "mesh": {{ "size": 10 }}, "bcs": [ {{ "type": "fixed", "faces": [{edges}] }}, {{ "type": "thermal", "value": 122 }} ], "settings": {{ "referenceTemperature": 22 }} }}"#));
        let sp = plate["result"]["max"]["vonMises"].as_f64().unwrap();
        let exact = e * a * dt / (1.0 - nu);
        assert!((sp - exact).abs() / exact < 1e-3, "plate {sp} vs {exact}");
    }
}

#[cfg(test)]
mod large_tests {
    use crate::out::decode;
    use crate::run_job_json;
    use serde_json::Value;

    fn run(job: &str) -> Value { decode(&run_job_json(job, &mut |_, _| true).unwrap_or_else(|e| panic!("job failed: {e}"))).unwrap().0 }

    const EI_BEAM: f64 = 200e9 * 1e-8 / 12.0; // 10 × 10 mm steel
    /// Tip drop / L of a cantilever under a fixed-direction tip load P L² / EI = 2 (elastica).
    const DROP_2: f64 = 0.4935;

    fn tip_drop(v: &Value) -> f64 {
        let probe = &v["nonlinear"]["probes"][0]["displacement"];
        probe.as_array().unwrap().last().unwrap().as_f64().unwrap()
    }

    fn beam(analysis: &str, load: f64, settings: &str) -> Value {
        run(&format!(r#"{{ "analysis": "{analysis}", "unit": 0.001,
          "bodies": [{{ "id": "b", "material": "steel", "shape": {{ "type": "beam", "length": 1000, "section": {{ "kind": "rect", "width": 10, "height": 10 }}, "placement": {{ "position": [500, 0, 0] }} }} }}],
          "mesh": {{ "size": 40 }},
          "bcs": [ {{ "type": "fixed", "faces": [{{ "body": "b", "c": [0, 0, 0], "n": [-1, 0, 0], "a": 100 }}] }},
                   {{ "type": "force", "vector": [0, 0, {load}], "faces": [{{ "body": "b", "c": [1000, 0, 0], "n": [1, 0, 0], "a": 100 }}] }} ],
          "probes": [[1000, 0, 0]],
          "settings": {{ {settings} }} }}"#))
    }

    #[test]
    fn a_beam_in_the_nonlinear_analysis_matches_the_linear_one_for_small_loads() {
        let lin = beam("static", -1.0, "");
        let nl = beam("nonlinear", -1.0, r#""steps": 2"#);
        let (a, b) = (lin["result"]["max"]["displacement"].as_f64().unwrap(), nl["result"]["max"]["displacement"].as_f64().unwrap());
        assert!((a - b).abs() / a < 1e-6, "linear {a} nonlinear {b}");
        let (sa, sb) = (lin["result"]["max"]["vonMises"].as_f64().unwrap(), nl["result"]["max"]["vonMises"].as_f64().unwrap());
        assert!((sa - sb).abs() / sa < 1e-6, "stress {sa} {sb}");
    }

    #[test]
    fn a_beam_bends_to_the_elastica_with_large_deflection() {
        let p = 2.0 * EI_BEAM;
        let v = beam("nonlinear", -p, r#""largeDeflection": true, "steps": 10"#);
        let tip = v["nonlinear"]["probes"][0]["point"].clone();
        assert_eq!(tip[0].as_f64().unwrap(), 1000.0);
        // The total displacement of the tip: drop 0.4935 L and pull-in 0.1597 L.
        let d = tip_drop(&v);
        let exact = (DROP_2.powi(2) + 0.1597f64.powi(2)).sqrt();
        assert!((d - exact).abs() / exact < 0.02, "tip {d} vs {exact}");
        // Small-deflection theory would say P L³ / 3EI = 0.667 L.
        let lin = beam("nonlinear", -p, r#""steps": 1"#);
        assert!((tip_drop(&lin) - 2.0 / 3.0).abs() < 0.01, "{}", tip_drop(&lin));
        // The root moment is P times the shortened lever arm (1 − 0.1597) L.
        let s = v["result"]["max"]["vonMises"].as_f64().unwrap();
        let sigma = p * (1.0 - 0.1597) * 0.005 / (1e-8 / 12.0);
        assert!((s - sigma).abs() / sigma < 0.03, "root stress {s} vs {sigma}");
    }

    /// Peak tip drop (m) and its time of a cantilever under gravity switched on at t = 0 (explicit).
    fn drop_under_gravity(body: &str, tip_face: &str, end: f64) -> (f64, f64) {
        let v = run(&format!(r#"{{ "analysis": "explicit", "unit": 0.001, "bodies": [{body}], "mesh": {{ "size": 40 }},
          "bcs": [ {{ "type": "fixed", "faces": [{tip_face}] }}, {{ "type": "gravity", "vector": [0, 0, -9.81] }} ],
          "probes": [[1000, 0, 0]], "settings": {{ "endTime": {end}, "frames": 200 }} }}"#));
        let times: Vec<f64> = v["explicit"]["probeTimes"].as_array().unwrap().iter().map(|t| t.as_f64().unwrap()).collect();
        let z: Vec<f64> = v["explicit"]["probes"][0]["history"][2].as_array().unwrap().iter().map(|t| t.as_f64().unwrap()).collect();
        let k = (0..z.len()).min_by(|&a, &b| z[a].partial_cmp(&z[b]).unwrap()).unwrap();
        (-z[k], times[k])
    }

    #[test]
    fn beams_and_shells_swing_in_the_explicit_analysis() {
        // Suddenly loaded: twice the static drop, at half the first period.
        let beam = r#"{ "id": "b", "material": "steel", "shape": { "type": "beam", "length": 1000, "section": { "kind": "rect", "width": 10, "height": 10 }, "placement": { "position": [500, 0, 0] } } }"#;
        let (d, t) = drop_under_gravity(beam, r#"{ "body": "b", "c": [0, 0, 0], "n": [-1, 0, 0], "a": 100 }"#, 0.075);
        let q = 7850.0 * 1e-4 * 9.81;
        let stat = q / (8.0 * EI_BEAM);
        let half = 0.5 / (1.875f64.powi(2) / (2.0 * std::f64::consts::PI) * (EI_BEAM / (7850.0 * 1e-4)).sqrt());
        assert!((d - 2.0 * stat).abs() / (2.0 * stat) < 0.08, "beam peak {d} vs {}", 2.0 * stat);
        assert!((t - half).abs() / half < 0.08, "beam peak at {t} vs {half}");
        let shell = r#"{ "id": "s", "material": "steel", "shape": { "type": "shellPlate", "width": 1000, "depth": 50, "thickness": 5, "placement": { "position": [500, 0, 0] } } }"#;
        let (d, t) = drop_under_gravity(shell, r#"{ "body": "s", "c": [0, 0, 0], "n": [-1, 0, 0], "a": 250 }"#, 0.15);
        let ei = 200e9 * 0.05 * 0.005f64.powi(3) / 12.0;
        let ra = 7850.0 * 0.05 * 0.005;
        let stat = ra * 9.81 / (8.0 * ei);
        let half = 0.5 / (1.875f64.powi(2) / (2.0 * std::f64::consts::PI) * (ei / ra).sqrt());
        assert!((d - 2.0 * stat).abs() / (2.0 * stat) < 0.08, "shell peak {d} vs {}", 2.0 * stat);
        assert!((t - half).abs() / half < 0.08, "shell peak at {t} vs {half}");
    }

    #[test]
    fn a_beam_swings_as_a_rigid_pendulum() {
        // As the solid bar of the rigid tests: 200 mm, 10 × 10 mm, hinged at its top end, 10° off vertical.
        let v = run(r#"{ "analysis": "rigid", "unit": 0.001,
          "bodies": [{ "id": "rod", "material": "steel", "shape": { "type": "beam", "length": 200, "section": { "kind": "rect", "width": 10, "height": 10 }, "placement": { "position": [17.36, 0, -98.48], "rotation": [0, 80, 0] } } }],
          "mesh": { "size": 10 },
          "bcs": [ { "type": "joint", "joint": "revolute", "bodies": ["rod"], "point": [0, 0, 0], "axis": [0, 1, 0] }, { "type": "gravity", "vector": [0, 0, -9.80665] } ],
          "settings": { "endTime": 2.0, "frames": 400 } }"#);
        let m = v["rigid"]["bodies"][0]["mass"].as_f64().unwrap();
        assert!((m - 7850.0 * 1e-4 * 0.2).abs() < 1e-9, "mass {m}");
        let iyy = v["rigid"]["bodies"][0]["inertia"][1][1].as_f64().unwrap();
        let exact_i = m * (0.04 / 12.0 + 1e-4 / 12.0);
        assert!((iyy - exact_i).abs() / exact_i < 1e-6, "inertia {iyy} vs {exact_i}");
        let h = v["rigid"]["history"].as_array().unwrap();
        let x: Vec<f64> = h.iter().map(|p| p["bodies"][0]["position"][0].as_f64().unwrap()).collect();
        let t: Vec<f64> = h.iter().map(|p| p["time"].as_f64().unwrap()).collect();
        let mut cross = Vec::new();
        for i in 1..x.len() { if x[i - 1] > 0.0 && x[i] <= 0.0 { cross.push(t[i - 1] + (t[i] - t[i - 1]) * x[i - 1] / (x[i - 1] - x[i])); } }
        assert!(cross.len() >= 2, "crossings {cross:?}");
        let exact = 2.0 * std::f64::consts::PI * ((0.04f64 / 3.0 + 1e-4 / 12.0) / (9.80665 * 0.1)).sqrt();
        let period = cross[1] - cross[0];
        assert!((period - exact).abs() / exact < 0.03, "period {period} vs {exact}");
        // The animation moves the beam's nodes: its free end swings through the bottom.
        assert!(v["result"]["max"]["displacement"].as_f64().unwrap() > 0.03);
    }

    #[test]
    fn a_shell_strip_bends_to_the_elastica_with_large_deflection() {
        // A narrow 1000 × 50 × 5 mm strip bends as a beam (its free sides curl the other way): E b t³ / 12.
        let d = 200e9 * 0.005f64.powi(3) / 12.0 * 0.05;
        let p = 2.0 * d;
        let v = run(&format!(r#"{{ "analysis": "nonlinear", "unit": 0.001,
          "bodies": [{{ "id": "s", "material": "steel", "shape": {{ "type": "shellPlate", "width": 1000, "depth": 50, "thickness": 5, "placement": {{ "position": [500, 0, 0] }} }} }}],
          "mesh": {{ "size": 25 }},
          "bcs": [ {{ "type": "fixed", "faces": [{{ "body": "s", "c": [0, 0, 0], "n": [-1, 0, 0], "a": 250 }}] }},
                   {{ "type": "force", "vector": [0, 0, {}], "faces": [{{ "body": "s", "c": [1000, 0, 0], "n": [1, 0, 0], "a": 250 }}] }} ],
          "probes": [[1000, 0, 0]],
          "settings": {{ "largeDeflection": true, "steps": 10 }} }}"#, -p));
        let t = tip_drop(&v);
        let exact = (DROP_2.powi(2) + 0.1597f64.powi(2)).sqrt();
        // Near the clamp the curl is held: a little stiffer there.
        assert!((t - exact).abs() / exact < 0.03, "tip {t} vs {exact}");
    }
    /// In an analysis that does not take members, a beam or shell is meshed as its true solid: inside
    /// its section (turned and placed as the member), outside the section's box corners or bore; the
    /// mesh holds the section's area times the length.
    #[test]
    fn members_become_their_solids_outside_the_member_analyses() {
        use crate::geom::{Node, Solid};
        use crate::model::{Job, Model};
        use std::f64::consts::PI;
        let shape = |s: &str| -> Node { serde_json::from_str(s).unwrap() };
        const SECTIONS: [&str; 5] = [
            r#"{ "kind": "rect", "width": 10, "height": 4 }"#,
            r#"{ "kind": "circle", "diameter": 10 }"#,
            r#"{ "kind": "tube", "diameter": 20, "wall": 2 }"#,
            r#"{ "kind": "box", "width": 20, "height": 10, "wall": 2 }"#,
            r#"{ "kind": "ibeam", "height": 20, "width": 10, "web": 2, "flange": 3 }"#,
        ];
        let beam = |k: usize| shape(&format!(r#"{{ "type": "beam", "length": 100, "section": {}, "placement": {{ "position": [10, 20, 30], "rotation": [0, 0, 90] }} }}"#, SECTIONS[k]));
        // Local (x, y, z) of the member → world (rotation 90° about Z: x → y, y → −x).
        let at = |x: f64, y: f64, z: f64| [10.0 - y, 20.0 + x, 30.0 + z];
        let cases: Vec<(Node, Vec<[f64; 3]>, Vec<[f64; 3]>)> = vec![
            (beam(0), vec![at(40.0, 4.5, 1.5)], vec![at(40.0, 5.5, 0.0), at(40.0, 0.0, 2.5), at(51.0, 0.0, 0.0)]),
            (beam(1), vec![at(-49.0, 3.4, 3.4)], vec![at(0.0, 3.6, 3.6), at(-51.0, 0.0, 0.0)]),
            (beam(2), vec![at(0.0, 9.0, 0.0), at(0.0, 0.0, -9.0)], vec![at(0.0, 0.0, 0.0), at(0.0, 5.0, 5.0), at(0.0, 7.5, 7.5)]),
            (beam(3), vec![at(49.0, 9.0, 0.0), at(0.0, 0.0, 4.5)], vec![at(0.0, 0.0, 0.0), at(50.5, 9.0, 0.0)]),
            (beam(4), vec![at(0.0, 0.0, 0.0), at(0.0, 4.5, 8.5), at(0.0, -4.5, -8.5)], vec![at(0.0, 4.0, 0.0), at(0.0, -2.0, 5.0)]),
            (shape(r#"{ "type": "shellPlate", "width": 100, "depth": 40, "thickness": 2 }"#), vec![[49.0, 19.0, 0.9]], vec![[0.0, 0.0, 1.1], [51.0, 0.0, 0.0]]),
            (shape(r#"{ "type": "shellCylinder", "radius": 30, "height": 100, "thickness": 2 }"#), vec![[30.9, 0.0, 49.0], [0.0, -29.1, 0.0]], vec![[0.0, 0.0, 0.0], [31.1, 0.0, 0.0], [28.9, 0.0, 0.0]]),
        ];
        for (i, (node, ins, outs)) in cases.iter().enumerate() {
            let s = Solid::new(&super::as_solid(node).unwrap()).unwrap();
            for p in ins { assert!(s.inside(*p), "case {i}: {p:?} should be inside ({})", s.sdf(*p)); }
            for p in outs { assert!(!s.inside(*p), "case {i}: {p:?} should be outside ({})", s.sdf(*p)); }
        }
        // Meshed for a piezoelectric analysis (and in the mesh preview of such a system): a solid of the
        // section's area times the length; in a static analysis still a member.
        let areas = [(1usize, 25.0 * PI), (2, PI * (100.0 - 64.0)), (4, 2.0 * 30.0 + 2.0 * 14.0)];
        for (k, area) in areas {
            let job = |analysis: &str, mesh_for: &str| -> Job {
                serde_json::from_str(&format!(r#"{{ "analysis": "{analysis}", {mesh_for} "bodies": [{{ "id": "b", "material": "steel", "shape": {{ "type": "beam", "length": 100, "section": {} }} }}], "mesh": {{ "size": 2, "order": 1 }} }}"#, SECTIONS[k])).unwrap()
            };
            for j in [job("piezoStatic", ""), job("mesh", r#""meshFor": "piezoStatic","#)] {
                let m = Model::build(j, &mut crate::Ctx::silent()).unwrap();
                assert!(m.mesh.members.is_empty(), "section {k}: no member elements");
                let v: f64 = (0..m.mesh.tets.len()).filter(|&e| m.mesh.region[e] == 0).map(|e| m.mesh.tet_volume(e)).sum();
                assert!((v - area * 100.0).abs() / (area * 100.0) < 0.04, "section {k}: volume {v} vs {}", area * 100.0);
            }
            let m = Model::build(job("static", ""), &mut crate::Ctx::silent()).unwrap();
            assert!(!m.mesh.members.is_empty() && m.mesh.tets.is_empty(), "section {k}: a member in a static analysis");
        }
    }
}
