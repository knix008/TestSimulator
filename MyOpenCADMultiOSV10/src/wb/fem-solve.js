// FEM: from an analysis container in the document to a study the solvers take, and the stored result data.
//
// An analysis (fem.analysis) groups: meshes (fem.mesh: a solid body meshed with tetrahedra; fem.mesh2d: a planar face
// for plane stress, plane strain, axisymmetric, 2D magnetostatic or 2D flow), structural members (fem.beamSection on
// edges) and thin walls (fem.shellThickness on faces), solid materials (fem.material) and a fluid (fem.fluid),
// constraints and loads, local mesh sizes (fem.meshRegion), a solver (fem.solver) and the result objects.
// gatherStudy() turns them into plain data — surfaces, points and face / edge / vertex picks, no kernel shapes — so
// the solving (fem-run.js) can run in the FEM worker; solveAnalysis() does both on this thread.
//
// Units: mm, N, MPa, kg/m³, °C, W, s, V, A, Pa.
import { subElement } from '../core/document.js';
import { featureOf } from './assembly-geom.js';
import { libraryOf, materialObjectOf, valuesOf, solverMaterialOf, DEFAULT_LIBRARY_ID } from './material-lib.js';
import { beamSection } from '../cad/fem/structure.js';
import { refineSurface } from '../cad/fem/shell.js';
import { solveStudy, codedError } from './fem-run.js';

export { boundaryOf, edgeForce, solveStudy } from './fem-run.js';

/** Constraint and load types (members that act on the model). */
export const CONSTRAINT_TYPES = [
  'fem.fixed', 'fem.displacement', 'fem.symmetry', 'fem.force', 'fem.pressure', 'fem.gravity', 'fem.temperature', 'fem.heatFlux', 'fem.convection',
  'fem.contact', 'fem.tie', 'fem.spring', 'fem.initialTemperature', 'fem.bodyHeatSource', 'fem.centrif', 'fem.lineLoad', 'fem.sectionPrint',
  'fem.transform', 'fem.planeRotation', 'fem.electricPotential', 'fem.electricCharge', 'fem.currentSource', 'fem.flowVelocity', 'fem.flowPressure',
  'fem.flowWall', 'fem.currentDensity', 'fem.magneticPotential', 'fem.magneticRegion',
];

/** Solver analysis types → study kinds. */
export const ANALYSIS_KINDS = {
  Static: 'static', Frequency: 'modal', Thermal: 'thermal', Buckling: 'buckling', 'Transient thermal': 'transient', 'Thermo-mechanical': 'thermomech',
  Nonlinear: 'nonlinear', Harmonic: 'harmonic', Electrostatic: 'electrostatic', 'Current flow': 'current', Flow: 'flow', Magnetostatic: 'magnetostatic',
  'Electric force': 'electricforce', 'Magnetostatic 3D': 'magnetostatic3d', 'Magnetodynamic 2D': 'magnetodynamic', 'Transient flow': 'transientflow', 'Magnetodynamic 3D': 'magnetodynamic3d',
};

/**
 * Extension points of the gathering (fem-gaps.js): constraint handlers by type (c, ctx) for types the switch below does
 * not know, `finish` handlers (out, ctx) run on every gathered study, and material handlers by type (doc, m) → values.
 */
export const GATHER_HOOKS = { constraint: new Map(), finish: [], material: new Map() };
export const ANALYSIS_TYPES = Object.keys(ANALYSIS_KINDS);

// ───────────────────────── the analysis and its members

/** The analysis an object belongs to (or the object itself when it is one), else null. */
export function analysisOf(doc, name) {
  const o = doc.get(name);
  if (!o) return null;
  if (o.type === 'fem.analysis') return o.name;
  for (const a of doc.ofType('fem.analysis')) if ((a.props.Group ?? []).includes(name)) return a.name;
  return null;
}

/** The members of an analysis by kind. */
export function membersOf(doc, analysis) {
  const a = doc.get(analysis);
  const list = (a?.props.Group ?? []).map((n) => doc.get(n)).filter(Boolean);
  const of = (...types) => list.filter((o) => types.includes(o.type));
  return {
    meshes: of('fem.mesh'), meshes2d: of('fem.mesh2d'), materials: of('fem.material', ...GATHER_HOOKS.material.keys()), solvers: of('fem.solver'), results: of('fem.result'),
    beams: of('fem.beamSection'), shells: of('fem.shellThickness'), fluids: of('fem.fluid'), regions: of('fem.meshRegion'), groups: of('fem.meshGroup'),
    posts: list.filter((o) => o.type.startsWith('fem.post') || o.type === 'fem.resultCombination'),
    constraints: list.filter((o) => CONSTRAINT_TYPES.includes(o.type)),
  };
}

/** The sub-element references of a linkSubList as [{ obj, sub }]. */
export const refsOf = (value) => (Array.isArray(value) ? value : value?.obj ? [value] : []).flatMap((r) => (r.subs?.length ? r.subs : ['']).map((sub) => ({ obj: r.obj, sub })));

const indexOf = (kind, sub) => { const m = new RegExp(`^${kind}(\\d+)$`).exec(sub ?? ''); return m ? Number(m[1]) - 1 : null; };

/**
 * The triangle surface of a shape for the tetrahedral mesher, its face groups numbered like the shape's faces
 * (Face1 → 0), so the constraints' face references find their triangles.
 */
export function surfaceOf(shape) {
  let size = 1;
  try { const [lo, hi] = shape.boundingBox.bounds; size = Math.max(1e-6, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])); } catch { /* default */ }
  const m = shape.mesh({ tolerance: Math.max(1e-3, size * 0.0015), angularTolerance: 0.2 });
  const index = new Map((shape.faces ?? []).map((f, i) => [f.hashCode, i]));
  return { vertices: Array.from(m.vertices), triangles: Array.from(m.triangles), faceGroups: (m.faceGroups ?? []).map((g) => ({ start: g.start, count: g.count, faceId: index.get(g.faceId) ?? -1 })) };
}

/** The solid material of a body: a FEM material that names it (or names nothing), else its assigned material, else steel. */
export function bodyMaterial(doc, materials, source, warn = () => {}) {
  const own = materials.filter((m) => (m.props.References ?? []).includes(source));
  const general = materials.filter((m) => !(m.props.References ?? []).length);
  const pick = own[own.length - 1] ?? general[general.length - 1] ?? null;
  if (pick) return { ...femMaterialValues(doc, pick), from: pick.name };
  const mo = materialObjectOf(doc, source);
  if (mo) return { ...solverMaterialOf(valuesOf(mo.props)), ...ELECTRIC_DEFAULTS, name: mo.props.MaterialName, from: mo.name };
  warn('fem.noMaterial', source);
  const lib = libraryOf(DEFAULT_LIBRARY_ID);
  return { ...solverMaterialOf(valuesOf(lib)), ...ELECTRIC_DEFAULTS, name: lib.en, from: null };
}

const ELECTRIC_DEFAULTS = { eps: 1, sigma: 5.96e7, mur: 1 };

/** A fem.material's values in solver units (its source: a material object, the library or its own values). */
export function femMaterialValues(doc, m) {
  const hook = GATHER_HOOKS.material.get(m.type);
  if (hook) return hook(doc, m);
  const p = m.props;
  const extra = { eps: Number(p.RelativePermittivity) || 1, sigma: Number(p.ElectricalConductivity) || 5.96e7, mur: Number(p.RelativePermeability) || 1, tangentModulus: Number(p.TangentModulus) || 0 };
  if (p.Source === 'Material object' && doc.get(p.MaterialObject)?.type === 'mat.material') {
    const mo = doc.get(p.MaterialObject);
    return { ...solverMaterialOf(valuesOf(mo.props)), ...extra, name: mo.props.MaterialName };
  }
  if (p.Source === 'Library') {
    const lib = libraryOf(p.Library) ?? libraryOf(DEFAULT_LIBRARY_ID);
    return { ...solverMaterialOf(valuesOf(lib)), ...extra, name: lib.en };
  }
  return { ...solverMaterialOf({ YoungsModulus: p.YoungsModulus, PoissonRatio: p.PoissonRatio, Density: p.Density, YieldStrength: p.YieldStrength, ThermalConductivity: p.ThermalConductivity, SpecificHeat: p.SpecificHeat, ThermalExpansion: p.ThermalExpansion }), ...extra, name: m.label };
}

// ───────────────────────── geometry helpers

const xyz = (p) => (Array.isArray(p) ? [...p] : [p.x, p.y, p.z]);
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => Number(x) / l); };
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** An edge as a polyline: its two ends when straight, else `n` pieces. */
export function edgePoints(edge, n = 24) {
  let straight = false;
  try { straight = edge.geomType === 'LINE'; } catch { straight = false; }
  const k = straight ? 1 : n;
  const out = [];
  for (let i = 0; i <= k; i++) out.push(xyz(edge.pointAt(i / k)));
  return out;
}

/** Size of a shape's bounding box (diagonal). */
function shapeSize(shape) {
  try { const [lo, hi] = shape.boundingBox.bounds; return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]); } catch { return 100; }
}

/** The triangles of chosen faces of a surface, the vertices merged by position: { nodes, triangles, faceOf }. */
function facesMesh(surface, faceIds, tol) {
  const want = new Set(faceIds), nodes = [], triangles = [], faceOf = [], map = new Map();
  const key = (i) => [0, 1, 2].map((k) => Math.round(surface.vertices[3 * i + k] / tol)).join(',');
  const node = (i) => { const k = key(i); let n = map.get(k); if (n === undefined) { n = nodes.length / 3; map.set(k, n); nodes.push(surface.vertices[3 * i], surface.vertices[3 * i + 1], surface.vertices[3 * i + 2]); } return n; };
  for (const g of surface.faceGroups) {
    if (!want.has(g.faceId)) continue;
    for (let t = g.start; t < g.start + g.count; t += 3) {
      const a = node(surface.triangles[t]), b = node(surface.triangles[t + 1]), c = node(surface.triangles[t + 2]);
      if (a === b || b === c || a === c) continue;
      triangles.push(a, b, c); faceOf.push(g.faceId);
    }
  }
  return { nodes, triangles, faceOf };
}

/** The boundary loops of a face's triangles (2D, in a frame): [{ points3: [[x,y,z]…] }] outer first (largest area). */
function boundaryLoops(fm) {
  const count = new Map(), dir = new Map();
  const T = fm.triangles;
  for (let t = 0; t < T.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = T[t + k], b = T[t + (k + 1) % 3], key = a < b ? `${a}_${b}` : `${b}_${a}`;
    count.set(key, (count.get(key) ?? 0) + 1); dir.set(key, [a, b]);
  }
  const next = new Map();
  for (const [key, c] of count) if (c === 1) { const [a, b] = dir.get(key); next.set(a, b); }
  const loops = [], seen = new Set();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop = []; let v = start;
    while (v !== undefined && !seen.has(v)) { seen.add(v); loop.push(v); v = next.get(v); }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** A frame for a planar face from its normal: axis-aligned when the face lies in a coordinate plane. */
export function planeFrame(normal) {
  const n = unit(normal), ax = [0, 1, 2].find((k) => Math.abs(Math.abs(n[k]) - 1) < 1e-6);
  if (ax === 1) return { origin: [0, 0, 0], ex: [1, 0, 0], ey: [0, 0, 1], normal: n };
  if (ax === 2) return { origin: [0, 0, 0], ex: [1, 0, 0], ey: [0, 1, 0], normal: n };
  if (ax === 0) return { origin: [0, 0, 0], ex: [0, 1, 0], ey: [0, 0, 1], normal: n };
  const ex = unit(Math.abs(n[2]) < 0.9 ? cross3([0, 0, 1], n) : cross3([0, 1, 0], n));
  return { origin: [0, 0, 0], ex, ey: cross3(n, ex), normal: n };
}

// ───────────────────────── gathering the study

/**
 * Everything the solvers need from an analysis, as plain data (see fem-run.js). `shapeOf(name)` gives a built shape;
 * R the kernel (vertex picks).
 */
export function gatherStudy(doc, analysis, shapeOf, R = doc.kernel?.()) {
  const warnings = [];
  const warn = (code, detail = '') => warnings.push({ code, detail });
  const M = membersOf(doc, analysis);
  const solver = M.solvers[M.solvers.length - 1] ?? null;
  const sp = solver?.props ?? {};
  const kind = ANALYSIS_KINDS[sp.AnalysisType] ?? 'static';
  const settings = {
    modes: sp.Modes ?? 4, prestress: Boolean(sp.Prestress), duration: Number(sp.Duration) > 0 ? Number(sp.Duration) : 60, steps: Math.max(1, Number(sp.TimeSteps) || 30),
    inertia: Boolean(sp.Inertia), nonlinearMaterial: sp.PlasticMaterial !== false, geometric: sp.LargeDeflection !== false, loadSteps: Math.max(1, Number(sp.LoadSteps) || 8),
    frequencyMin: Number(sp.FrequencyMin) || 0, frequencyMax: Number(sp.FrequencyMax) || 0, frequencySteps: Math.max(10, Number(sp.FrequencySteps) || 120), damping: Number(sp.Damping) > 0 ? Number(sp.Damping) : 0.02,
    tolerance: sp.Tolerance ?? 1e-8, maxIterations: sp.MaxIterations ?? 20000, contacts: (sp.Contacts ?? 'Bonded').toLowerCase(),
  };
  const fluid = M.fluids.at(-1);
  const flowFluid = { name: fluid?.label ?? 'Fluid', viscosity: Number(fluid?.props.Viscosity) > 0 ? Number(fluid.props.Viscosity) : 1e-3, density: Number(fluid?.props.Density) > 0 ? Number(fluid.props.Density) : 1000 };
  const active = M.constraints.filter((c) => !c.props.Suppressed);
  const out = {
    kind, settings, bodies: [], sources: [], meshOptions: { order: 2, curved: true }, fixtures: [], loads: [], edgeLoads: [], gravity: null,
    temperatures: [], fluxes: [], convections: [], generation: [], initialTemperature: null, contactPairs: [], connectors: [], centrifugal: null,
    potentials: [], charges: [], sections: [], flow: { ...flowFluid, velocities: [], walls: [], pressures: [] }, structure: null, plane: null, warnings,
    solver: solver?.name ?? null,
  };
  for (const c of active) {
    if (c.type === 'fem.initialTemperature') out.initialTemperature = Number(c.props.Temperature) || 0;
    if (c.type === 'fem.gravity') { const g = (c.props.Acceleration ?? [0, 0, -9.81]).map(Number); out.gravity = out.gravity ? out.gravity.map((x, i) => x + g[i]) : g; }
  }
  const finish = (ctx) => { for (const h of GATHER_HOOKS.finish) h(out, { doc, analysis, M, active, warn, shapeOf, R, ...ctx }); return out; };
  if (M.meshes2d.length) { gatherPlane(doc, M, out, shapeOf, active, warn); return finish({ plane: true }); }
  if (!M.meshes.length && !M.beams.length && !M.shells.length) throw codedError('fem.noMesh');

  // ── solid bodies
  for (const m of M.meshes) {
    const src = m.props.Source;
    const shape = src ? shapeOf(src) : null;
    if (!shape) throw codedError('fem.noShape', m.label);
    if (out.sources.includes(src)) continue;
    out.sources.push(src);
    const material = bodyMaterial(doc, M.materials, src, warn);
    const refine = [];
    for (const r of M.regions) {
      if (r.props.Suppressed || !(Number(r.props.Size) > 0)) continue;
      if (r.props.Mesh && r.props.Mesh !== m.name) continue;
      const size = Number(r.props.Size);
      if (r.props.UseBox) { refine.push({ box: { min: (r.props.BoxMin ?? [0, 0, 0]).map(Number), max: (r.props.BoxMax ?? [0, 0, 0]).map(Number) }, size }); continue; }
      const faceIds = [];
      for (const ref of refsOf(r.props.References)) {
        if (ref.obj !== src) continue;
        const f = indexOf('Face', ref.sub), e = indexOf('Edge', ref.sub), v = indexOf('Vertex', ref.sub);
        if (f != null) faceIds.push(f);
        else if (e != null) { const edge = subElement(shape, ref.sub); if (edge) for (const p of edgePoints(edge, 16)) refine.push({ point: p, radius: 0, size }); }
        else if (v != null && R) { try { refine.push({ point: featureOf(R, shape, ref.sub).point, radius: 0, size }); } catch { /* not a vertex */ } }
      }
      if (faceIds.length) refine.push({ faceIds, size });
    }
    out.bodies.push({ mesh: surfaceOf(shape), material, name: doc.get(src)?.label ?? src, meshOptions: { size: m.props.ElementSize > 0 ? m.props.ElementSize : null, resolution: m.props.Resolution, ...(refine.length ? { refine } : {}) }, shapeSize: shapeSize(shape) });
  }
  if (M.meshes.length) out.meshOptions = { order: M.meshes[0].props.SecondOrder === false ? 1 : 2, curved: M.meshes[0].props.Curved !== false, recombine: Boolean(M.meshes[0].props.Recombine) };
  const bodyOf = (obj) => out.sources.indexOf(obj);
  const shapes = new Map(out.sources.map((s) => [s, shapeOf(s)]));

  /** Face references → [{ body, faceId }] (solid bodies only). */
  const facesOf = (c) => {
    const list = [];
    for (const r of refsOf(c.props.References)) {
      const body = bodyOf(r.obj);
      const faceId = indexOf('Face', r.sub);
      if (faceId == null) continue;
      if (body < 0) { if (!isStructural(r)) warn('fem.notMeshed', `${c.label}: ${doc.get(r.obj)?.label ?? r.obj}`); continue; }
      list.push({ body, faceId });
    }
    return list;
  };
  const edgesOf = (c) => {
    const list = [];
    for (const r of refsOf(c.props.References)) {
      const body = bodyOf(r.obj);
      if (body < 0 || indexOf('Edge', r.sub) == null) continue;
      const edge = subElement(shapes.get(r.obj), r.sub);
      if (edge) list.push({ body, points: edgePoints(edge, 64) });
    }
    return list;
  };

  // ── beams and shells
  const structural = gatherStructure(doc, M, out, shapeOf, active, warn, R);
  const isStructural = (r) => structural?.keys.has(`${r.obj}:${r.sub}`) || structural?.objects.has(r.obj);

  for (const c of active) {
    const p = c.props;
    switch (c.type) {
      case 'fem.fixed': for (const f of facesOf(c)) out.fixtures.push({ ...f, type: 'fixed', name: c.name }); break;
      case 'fem.symmetry': for (const f of facesOf(c)) out.fixtures.push({ ...f, type: 'roller', name: c.name }); break;
      case 'fem.displacement': {
        const value = [p.FixX ? p.DisplacementX : null, p.FixY ? p.DisplacementY : null, p.FixZ ? p.DisplacementZ : null];
        if (value.every((v) => v == null)) { warn('fem.freeDisplacement', c.label); break; }
        for (const f of facesOf(c)) out.fixtures.push({ ...f, type: 'displacement', value, name: c.name });
        break;
      }
      case 'fem.force': {
        const d = unit(p.Direction ?? [0, 0, -1]);
        const F = d.map((x) => x * (p.Reversed ? -1 : 1) * (Number(p.Force) || 0));
        const faces = facesOf(c), edges = edgesOf(c);
        const share = faces.length / Math.max(1, faces.length + edges.length);
        if (faces.length) out.loads.push({ kind: 'force', faces, force: F, name: c.name, share });
        if (edges.length) out.edgeLoads.push({ edges, force: F, name: c.name, share: 1 - share });
        if (!faces.length && !edges.length && !structural) warn('fem.noReferences', c.label);
        break;
      }
      case 'fem.pressure': for (const f of facesOf(c)) out.loads.push({ ...f, pressure: (p.Reversed ? -1 : 1) * (Number(p.Pressure) || 0), name: c.name }); break;
      case 'fem.temperature': for (const f of facesOf(c)) out.temperatures.push({ ...f, value: Number(p.Temperature) || 0, name: c.name }); break;
      case 'fem.heatFlux': { const faces = facesOf(c); if (faces.length) out.fluxes.push({ faces, power: (Number(p.HeatFlow) || 0), name: c.name }); break; }
      case 'fem.convection': for (const f of facesOf(c)) out.convections.push({ ...f, h: Number(p.FilmCoefficient) || 0, ambient: Number(p.AmbientTemperature) || 0, name: c.name }); break;
      case 'fem.contact': case 'fem.tie': {
        const faces = facesOf(c), bodies = [...new Set(faces.map((f) => f.body))];
        if (bodies.length !== 2) { warn('fem.contactBodies', c.label); break; }
        const [a, b] = bodies;
        out.contactPairs.push({ a, b, type: c.type === 'fem.tie' ? 'bonded' : 'contact', facesA: faces.filter((f) => f.body === a).map((f) => f.faceId), facesB: faces.filter((f) => f.body === b).map((f) => f.faceId), friction: Number(p.Friction) || 0, name: c.name });
        break;
      }
      case 'fem.spring': for (const f of facesOf(c)) out.fixtures.push({ ...f, type: 'elastic', stiffness: Number(p.Stiffness) || 0, name: c.name }); break;
      case 'fem.bodyHeatSource': {
        const list = (p.References ?? []).length ? p.References.map(bodyOf).filter((b) => b >= 0) : out.bodies.map((_, i) => i);
        for (const body of list) out.generation.push({ body, power: Number(p.Power) || 0 });
        break;
      }
      case 'fem.centrif': out.centrifugal = { point: (p.AxisPoint ?? [0, 0, 0]).map(Number), axis: unit(p.AxisDirection ?? [0, 0, 1]), omega: ((Number(p.Speed) || 0) * 2 * Math.PI) / 60 }; break;
      case 'fem.sectionPrint': { const faces = facesOf(c); if (faces.length) out.sections.push({ name: c.label, faces }); break; }
      case 'fem.transform': {
        const vals = [1, 2, 3].map((k) => (p[`Fix${k}`] ? Number(p[`Value${k}`]) || 0 : null));
        if (vals.every((v) => v == null)) { warn('fem.freeDisplacement', c.label); break; }
        if (p.TransformType === 'Cylindrical') { for (const f of facesOf(c)) out.fixtures.push({ ...f, type: 'cylindrical', radial: vals[0], circumferential: vals[1], axial: vals[2], name: c.name }); break; }
        const axes = rotationAxes(p.RotationX, p.RotationY, p.RotationZ);
        for (const f of facesOf(c)) out.fixtures.push({ ...f, type: 'rotated', axes, value: vals, name: c.name });
        break;
      }
      case 'fem.planeRotation': {
        const faces = facesOf(c);
        if (faces.length) out.connectors.push({ type: 'plane', faceA: faces.map((f) => f.faceId), bodyA: faces[0].body, name: c.name });
        break;
      }
      case 'fem.electricPotential': for (const f of facesOf(c)) out.potentials.push({ ...f, value: Number(p.Potential) || 0, name: c.label }); break;
      case 'fem.electricCharge': case 'fem.currentSource': {
        const faces = facesOf(c), v = Number(c.type === 'fem.currentSource' ? p.Current : p.Charge) || 0;
        for (const f of faces) out.charges.push({ ...f, value: v / faces.length, name: c.label });
        break;
      }
      case 'fem.flowVelocity': {
        const value = [p.FixX ? Number(p.VelocityX) || 0 : null, p.FixY ? Number(p.VelocityY) || 0 : null, p.FixZ ? Number(p.VelocityZ) || 0 : null];
        for (const f of facesOf(c)) out.flow.velocities.push({ ...f, value, name: c.label });
        break;
      }
      case 'fem.flowWall': for (const f of facesOf(c)) out.flow.walls.push({ ...f, name: c.label }); break;
      case 'fem.flowPressure': for (const f of facesOf(c)) out.flow.pressures.push({ ...f, value: Number(p.Pressure) || 0, name: c.label }); break;
      default: GATHER_HOOKS.constraint.get(c.type)?.(c, { doc, out, facesOf, edgesOf, warn, shapeOf, R, bodyOf }); break;
    }
  }
  return finish({ facesOf, edgesOf, bodyOf });
}

/** The rows of a rotation by angles about X, then Y, then Z (degrees): the rotated frame's axes. */
export function rotationAxes(ax = 0, ay = 0, az = 0) {
  const [a, b, c] = [ax, ay, az].map((x) => ((Number(x) || 0) * Math.PI) / 180);
  const Rx = [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
  const Ry = [[Math.cos(b), 0, Math.sin(b)], [0, 1, 0], [-Math.sin(b), 0, Math.cos(b)]];
  const Rz = [[Math.cos(c), -Math.sin(c), 0], [Math.sin(c), Math.cos(c), 0], [0, 0, 1]];
  const mul = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const Rm = mul(Rz, mul(Ry, Rx));
  // The rotated axes are the columns of R: as rows of the frame.
  return [0, 1, 2].map((j) => [Rm[0][j], Rm[1][j], Rm[2][j]]);
}

// ───────────────────────── beams and shells

const SECTION_DIMS = (p) => ({ width: p.Width, height: p.Height, diameter: p.Diameter, thickness: p.WallThickness, webThickness: p.WebThickness, flangeThickness: p.FlangeThickness });

/** Beam members and shell walls of an analysis into out.structure; returns { keys, objects } (what they cover) or null. */
function gatherStructure(doc, M, out, shapeOf, active, warn, R) {
  if (!M.beams.length && !M.shells.length) return null;
  const keys = new Set(), objects = new Set();
  const beams = [], shells = [], beamKey = new Map(), shellKey = new Map(), materials = [];
  let size = 0, minEl = Infinity;
  const pointsOfRef = (r) => {
    const shape = shapeOf(r.obj);
    if (!shape) return [];
    size = Math.max(size, shapeSize(shape));
    if (indexOf('Edge', r.sub) != null) { const e = subElement(shape, r.sub); return e ? [edgePoints(e)] : []; }
    if (r.sub) return [];
    objects.add(r.obj);
    return (shape.edges ?? []).map((e) => edgePoints(e));
  };
  for (const b of M.beams) {
    const sec = beamSection(b.props.SectionType, SECTION_DIMS(b.props));
    const o = (b.props.Orientation ?? [0, 0, 0]).map(Number), u = Math.hypot(...o) > 1e-12 ? unit(o) : undefined;
    for (const r of refsOf(b.props.References)) {
      const material = bodyMaterial(doc, M.materials, r.obj, warn);
      if (!materials.some((m) => m.body === r.obj)) materials.push({ body: doc.get(r.obj)?.label ?? r.obj, material: material.name, E: material.E, nu: material.nu, density: material.density, yield: material.yield });
      for (const pts of pointsOfRef(r)) {
        keys.add(`${r.obj}:${r.sub}`);
        beamKey.set(`${r.obj}:${r.sub}`, [...(beamKey.get(`${r.obj}:${r.sub}`) ?? []), beams.length]);
        beams.push({ points: pts, section: sec, u, material, size: b.props.ElementSize > 0 ? b.props.ElementSize : undefined, name: b.label });
        if (b.props.ElementSize > 0) minEl = Math.min(minEl, b.props.ElementSize);
      }
    }
  }
  for (const s of M.shells) {
    const byObj = new Map();
    for (const r of refsOf(s.props.References)) { const f = indexOf('Face', r.sub); if (f == null) continue; if (!byObj.has(r.obj)) byObj.set(r.obj, []); byObj.get(r.obj).push(f); }
    for (const [obj, faceIds] of byObj) {
      const shape = shapeOf(obj);
      if (!shape) continue;
      const D = shapeSize(shape); size = Math.max(size, D);
      const h = s.props.ElementSize > 0 ? s.props.ElementSize : D / 16;
      minEl = Math.min(minEl, h);
      const fm = facesMesh(surfaceOf(shape), faceIds, 1e-6 * D);
      const fine = refineSurface(fm, h, { maxElements: 20000 });
      const material = bodyMaterial(doc, M.materials, obj, warn);
      if (!materials.some((m) => m.body === (doc.get(obj)?.label ?? obj))) materials.push({ body: doc.get(obj)?.label ?? obj, material: material.name, E: material.E, nu: material.nu, density: material.density, yield: material.yield });
      for (const f of faceIds) { keys.add(`${obj}:Face${f + 1}`); shellKey.set(`${obj}:Face${f + 1}`, shells.length); }
      shells.push({ nodes: Float64Array.from(fine.nodes), triangles: Int32Array.from(fine.triangles), thickness: Number(s.props.Thickness) > 0 ? Number(s.props.Thickness) : 1, material, name: s.label });
    }
  }
  if (!beams.length && !shells.length) return null;
  const elSize = Number.isFinite(minEl) ? minEl : size / 30;
  const fixtures = [], loads = [], mixedFixtures = [], mixedLoads = [];
  const vertexPoint = (obj, sub) => { try { return featureOf(R, shapeOf(obj), sub).point; } catch { return null; } };
  /** A reference as structure picks: { points } | { segments } (null when it names neither a vertex nor an edge). */
  const pickOf = (r) => {
    if (indexOf('Vertex', r.sub) != null) { const p = vertexPoint(r.obj, r.sub); return p ? { points: [p] } : null; }
    if (indexOf('Edge', r.sub) != null) { const e = subElement(shapeOf(r.obj), r.sub); return e ? { segments: [edgePoints(e)] } : null; }
    if (indexOf('Face', r.sub) != null && shellKey.has(`${r.obj}:${r.sub}`)) {
      const f = subElement(shapeOf(r.obj), r.sub);
      return f ? { segments: (f.edges ?? []).map((e) => edgePoints(e)) } : null;
    }
    return null;
  };
  const solidFace = (r) => out.sources.includes(r.obj) && indexOf('Face', r.sub) != null;
  const faceTris = (obj, faceId) => {
    const surf = out.bodies[out.sources.indexOf(obj)].mesh, tris = [];
    for (const g of surf.faceGroups) if (g.faceId === faceId) for (let i = g.start; i < g.start + g.count; i += 3) tris.push([0, 1, 2].map((k) => { const v = surf.triangles[i + k]; return [surf.vertices[3 * v], surf.vertices[3 * v + 1], surf.vertices[3 * v + 2]]; }));
    return tris;
  };
  const mixedPick = (r) => {
    if (solidFace(r)) return { tris: faceTris(r.obj, indexOf('Face', r.sub)), tol: 0.02 * elSize, kind: 'solid' };
    const pk = pickOf(r);
    if (!pk) return null;
    if (pk.points) return { points: pk.points, tol: 1e-3 * size };
    // An edge as points every fifth of an element.
    const pts = [];
    for (const seg of pk.segments) for (let i = 1; i < seg.length; i++) { const a = seg[i - 1], b = seg[i], L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.max(1, Math.ceil(L / (0.2 * elSize))); for (let k = 0; k <= n; k++) pts.push([0, 1, 2].map((q) => a[q] + ((b[q] - a[q]) * k) / n)); }
    return { points: pts, tol: 0.12 * elSize };
  };
  for (const c of active) {
    const p = c.props;
    const refs = refsOf(p.References);
    if (c.type === 'fem.fixed' || c.type === 'fem.displacement') {
      let dofs = 'fixed';
      if (c.type === 'fem.displacement') {
        dofs = ['X', 'Y', 'Z'].map((k, i) => (p[`Fix${k}`] ? i : -1)).filter((i) => i >= 0);
        if (['X', 'Y', 'Z'].some((k) => p[`Fix${k}`] && Number(p[`Displacement${k}`]))) warn('fem.structureDisplacement', c.label);
      }
      for (const r of refs) {
        const pk = pickOf(r);
        if (pk) fixtures.push({ ...pk, dofs, name: c.name });
        const mp = mixedPick(r);
        if (mp) mixedFixtures.push({ ...mp, dofs: dofs === 'fixed' ? 'fixed' : 'pinned' });
      }
    } else if (c.type === 'fem.force') {
      const F = unit(p.Direction ?? [0, 0, -1]).map((x) => x * (p.Reversed ? -1 : 1) * (Number(p.Force) || 0));
      const picks = refs.map(pickOf).filter(Boolean);
      // A total force: shared by the picks (points count once each, polylines by their lengths in the solver).
      picks.forEach((pk) => loads.push({ ...pk, force: F.map((x) => x / picks.length), name: c.name }));
      const mps = refs.map(mixedPick).filter(Boolean);
      mps.forEach((mp) => mixedLoads.push({ ...mp, force: F.map((x) => x / mps.length) }));
    } else if (c.type === 'fem.lineLoad') {
      const q = unit(p.Direction ?? [0, 0, -1]).map((x) => x * (Number(p.Load) || 0));
      const idx = refs.flatMap((r) => beamKey.get(`${r.obj}:${r.sub}`) ?? beamKey.get(`${r.obj}:`) ?? []);
      if (idx.length) loads.push({ beams: idx, q, name: c.name }); else warn('fem.noBeam', c.label);
    } else if (c.type === 'fem.pressure') {
      const idx = refs.map((r) => shellKey.get(`${r.obj}:${r.sub}`)).filter((i) => i != null);
      const pr = (p.Reversed ? -1 : 1) * (Number(p.Pressure) || 0);
      if (idx.length) loads.push({ shells: [...new Set(idx)], pressure: pr, name: c.name });
      for (const i of new Set(idx)) mixedLoads.push(...shellPressureLoads(shells[i], pr, 1e-6 * size));
      if (out.bodies.length && refs.some(solidFace)) warn('fem.mixedPressure', c.label);
    }
  }
  const yieldOf = materials.reduce((m, x) => (x.yield > 0 ? (m ? Math.min(m, x.yield) : x.yield) : m), 0);
  let beamWidth = 0;
  for (const b of beams) beamWidth = Math.max(beamWidth, Math.max(b.section.cy ?? 0, b.section.cz ?? 0) * 2);
  out.structure = { beams, shells, fixtures, loads, mixedFixtures, mixedLoads, size: elSize, modelSize: size, beamWidth, yield: yieldOf, materials };
  return { keys, objects };
}

/** Point forces of a pressure on a shell mesh (each node: its share of the facets' p·A along −normal). */
function shellPressureLoads(shell, p, tol) {
  const n = shell.nodes.length / 3, F = new Float64Array(3 * n), T = shell.triangles, X = shell.nodes;
  for (let t = 0; t < T.length; t += 3) {
    const [a, b, c] = [T[t], T[t + 1], T[t + 2]];
    const u = [X[3 * b] - X[3 * a], X[3 * b + 1] - X[3 * a + 1], X[3 * b + 2] - X[3 * a + 2]], v = [X[3 * c] - X[3 * a], X[3 * c + 1] - X[3 * a + 1], X[3 * c + 2] - X[3 * a + 2]];
    const Av = cross3(u, v).map((x) => x / 2);
    for (const q of [a, b, c]) for (let k = 0; k < 3; k++) F[3 * q + k] -= (p * Av[k]) / 3;
  }
  const out = [];
  for (let i = 0; i < n; i++) if (F[3 * i] || F[3 * i + 1] || F[3 * i + 2]) out.push({ points: [[X[3 * i], X[3 * i + 1], X[3 * i + 2]]], tol, force: [F[3 * i], F[3 * i + 1], F[3 * i + 2]] });
  return out;
}

// ───────────────────────── 2D faces

function gatherPlane(doc, M, out, shapeOf, active, warn) {
  const m = M.meshes2d[0], src = m.props.Source;
  const obj = src?.obj ?? null, sub = src?.subs?.[0] ?? 'Face1';
  const shape = obj ? shapeOf(obj) : null;
  if (!shape) throw codedError('fem.noShape', m.label);
  const faceId = indexOf('Face', sub) ?? 0;
  const face = subElement(shape, `Face${faceId + 1}`);
  if (!face) throw codedError('fem.noShape', `${m.label}: ${sub}`);
  const D = shapeSize(shape);
  let normal;
  try { const c = face.center ?? face.pointOnSurface(0.5, 0.5); normal = xyz(face.normalAt(c)); } catch { normal = [0, 0, 1]; }
  const frame = planeFrame(normal);
  const fm = facesMesh(surfaceOf(shape), [faceId], 1e-7 * D);
  const loops3 = boundaryLoops(fm);
  if (!loops3.length) throw codedError('fem.meshFailed', 'no-boundary');
  const to2 = (q) => [dot3(q, frame.ex), dot3(q, frame.ey)];
  const P3 = (i) => [fm.nodes[3 * i], fm.nodes[3 * i + 1], fm.nodes[3 * i + 2]];
  // Tag each boundary segment with the CAD edge it lies on (the nearest sampled edge).
  const edges = (shape.edges ?? []).map((e, i) => ({ i, pts: edgePoints(e, 32) }));
  const segDist = (p, a, b) => { const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = dot3(ab, ab) || 1e-30, t = Math.max(0, Math.min(1, dot3([p[0] - a[0], p[1] - a[1], p[2] - a[2]], ab) / L2)); return Math.hypot(a[0] + t * ab[0] - p[0], a[1] + t * ab[1] - p[1], a[2] + t * ab[2] - p[2]); };
  const tagOf = (p) => { let best = -1, bd = Infinity; for (const e of edges) for (let k = 1; k < e.pts.length; k++) { const d = segDist(p, e.pts[k - 1], e.pts[k]); if (d < bd) { bd = d; best = e.i; } } return best; };
  const area2 = (pts) => { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
  const loops = loops3.map((loop) => {
    const points = loop.map((i) => to2(P3(i)));
    const tags = loop.map((i, k) => { const a = P3(i), b = P3(loop[(k + 1) % loop.length]); return tagOf([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]); });
    return { points, tags, area: Math.abs(area2(points)) };
  }).sort((a, b) => b.area - a.area).map(({ points, tags }) => ({ points, tags }));
  const material = bodyMaterial(doc, M.materials, obj, warn);
  const ax = [0, 1, 2].reduce((best, k) => (Math.abs(frame.ex[k]) > Math.abs(frame.ex[best]) ? k : best), 0);
  const ay = [0, 1, 2].reduce((best, k) => (Math.abs(frame.ey[k]) > Math.abs(frame.ey[best]) ? k : best), 0);
  const AX = ['X', 'Y', 'Z'];
  const tagsOf = (c) => refsOf(c.props.References).filter((r) => r.obj === obj).map((r) => indexOf('Edge', r.sub)).filter((e) => e != null);
  const proj = (v) => [dot3(v, frame.ex), dot3(v, frame.ey)];
  const mode = { 'Plane stress': 'stress', 'Plane strain': 'strain', Axisymmetric: 'axisymmetric' }[m.props.Mode] ?? 'stress';
  const pl = {
    name: doc.get(obj)?.label ?? obj, frame, loops, mode, thickness: Number(m.props.Thickness) > 0 ? Number(m.props.Thickness) : 1, size: Number(m.props.ElementSize) > 0 ? Number(m.props.ElementSize) : null,
    order: m.props.SecondOrder === false ? 1 : 2, recombine: Boolean(m.props.Recombine), material, fixtures: [], loads: [], gravity: out.gravity ? proj(out.gravity) : null, deltaT: null, omega: 0,
    potentialFixtures: [], magneticRegions: [], currentDensity: 0, flow: { ...out.flow, velocities: [], walls: [], pressures: [] },
  };
  let temp = null;
  for (const c of active) {
    const p = c.props, tags = tagsOf(c);
    switch (c.type) {
      case 'fem.fixed': if (tags.length) pl.fixtures.push({ tags, ux: 0, uy: 0 }); break;
      case 'fem.displacement': if (tags.length) pl.fixtures.push({ tags, ux: p[`Fix${AX[ax]}`] ? Number(p[`Displacement${AX[ax]}`]) || 0 : null, uy: p[`Fix${AX[ay]}`] ? Number(p[`Displacement${AX[ay]}`]) || 0 : null }); break;
      case 'fem.symmetry': for (const t of tags) {
        const e = edges[t]?.pts; if (!e) break;
        const d = proj([e.at(-1)[0] - e[0][0], e.at(-1)[1] - e[0][1], e.at(-1)[2] - e[0][2]]);
        pl.fixtures.push(Math.abs(d[0]) < Math.abs(d[1]) ? { tags: [t], ux: 0, uy: null } : { tags: [t], ux: null, uy: 0 });
        break;
      }
      case 'fem.force': if (tags.length) pl.loads.push({ tags, force: proj(unit(p.Direction ?? [0, 0, -1]).map((x) => x * (p.Reversed ? -1 : 1) * (Number(p.Force) || 0))) }); break;
      case 'fem.pressure': if (tags.length) pl.loads.push({ tags, pressure: (p.Reversed ? -1 : 1) * (Number(p.Pressure) || 0) }); break;
      case 'fem.temperature': temp = Number(p.Temperature) || 0; break;
      case 'fem.centrif': pl.omega = ((Number(p.Speed) || 0) * 2 * Math.PI) / 60; break;
      case 'fem.electricPotential': if (tags.length) pl.potentialFixtures.push({ tags, value: Number(p.Potential) || 0 }); break;
      case 'fem.currentDensity': pl.currentDensity = Number(p.CurrentDensity) || 0; break;
      case 'fem.magneticPotential': if (tags.length) pl.potentialFixtures.push({ tags, value: Number(p.Potential) || 0 }); break;
      case 'fem.magneticRegion': {
        const mat = { mur: Number(p.RelativePermeability) > 0 ? Number(p.RelativePermeability) : 1, currentDensity: Number(p.CurrentDensity) || 0, coercivity: Number(p.Coercivity) || 0, direction: proj(p.MagnetizationDirection ?? [1, 0, 0]) };
        const outlines = regionOutlines(c, shapeOf, to2);
        // No region faces: the whole face.
        for (const points of outlines.length ? outlines : [loops[0].points]) pl.magneticRegions.push({ points, ...mat, name: c.label });
        break;
      }
      case 'fem.flowVelocity': if (tags.length) { const v = [p.FixX ? Number(p.VelocityX) || 0 : null, p.FixY ? Number(p.VelocityY) || 0 : null, p.FixZ ? Number(p.VelocityZ) || 0 : null]; pl.flow.velocities.push({ tags, value: [v[ax], v[ay]] }); } break;
      case 'fem.flowWall': if (tags.length) pl.flow.walls.push({ tags }); break;
      case 'fem.flowPressure': if (tags.length) pl.flow.pressures.push({ tags, value: Number(p.Pressure) || 0 }); break;
      default: break;
    }
  }
  if (out.kind === 'thermomech' && temp != null) pl.deltaT = temp - (out.initialTemperature ?? 20);
  out.plane = pl;
}

/**
 * The outlines (outer boundary loops, in the 2D frame) of a magnetic region's faces: each reference's faces, or
 * every face of an object referenced whole.
 */
function regionOutlines(c, shapeOf, to2) {
  const byObj = new Map();
  for (const r of refsOf(c.props.References)) {
    if (!byObj.has(r.obj)) byObj.set(r.obj, new Set());
    const i = indexOf('Face', r.sub);
    if (i != null) byObj.get(r.obj).add(i);
  }
  const out = [];
  for (const [name, ids] of byObj) {
    const shape = shapeOf(name);
    if (!shape) continue;
    const surface = surfaceOf(shape), D = shapeSize(shape);
    const faceIds = ids.size ? [...ids] : [...new Set(surface.faceGroups.map((g) => g.faceId))];
    for (const id of faceIds) {
      const fm = facesMesh(surface, [id], 1e-7 * D);
      let best = null, bestA = 0;
      for (const loop of boundaryLoops(fm)) {
        const pts = loop.map((i) => to2([fm.nodes[3 * i], fm.nodes[3 * i + 1], fm.nodes[3 * i + 2]]));
        let a = 0; for (let k = 0; k < pts.length; k++) { const u = pts[k], v = pts[(k + 1) % pts.length]; a += u[0] * v[1] - v[0] * u[1]; }
        if (Math.abs(a) > bestA) { bestA = Math.abs(a); best = pts; }
      }
      if (best) out.push(best);
    }
  }
  return out;
}

// ───────────────────────── solving

/**
 * Solves an analysis on this thread. `shapeOf(name)` gives the built shape of an object. Returns { data, summary,
 * warnings, ms } (data: what a result object stores) or throws an Error with a code (fem.noMesh, fem.noShape,
 * fem.meshFailed, fem.solveFailed …).
 */
export function solveAnalysis(doc, analysis, { shapeOf, onProgress = null } = {}) {
  return solveStudy(gatherStudy(doc, analysis, shapeOf), { onProgress });
}

/** Solves a gathered study in the FEM worker when the page has one (else here); resolves like solveStudy. */
let femWorker = null;
let femWorkerFailed = false;
export function runFemStudy(study, { onProgress = null } = {}) {
  const here = () => new Promise((resolve, reject) => { setTimeout(() => { try { const r = solveStudy(study, { onProgress }); r.summary.ranIn = 'main'; resolve(r); } catch (error) { reject(error); } }, 0); });
  if (femWorkerFailed || typeof window === 'undefined' || typeof Worker === 'undefined') return here();
  return new Promise((resolve, reject) => {
    try { femWorker ??= new Worker(new URL('../workers/fem-worker.js', import.meta.url), { type: 'module' }); } catch { femWorkerFailed = true; resolve(here()); return; }
    const w = femWorker;
    w.onmessage = (event) => {
      const m = event.data ?? {};
      if (m.type === 'progress') { onProgress?.(m.f, m.stage); return; }
      if (m.type === 'done') resolve(m.result);
      else if (m.type === 'error') reject(Object.assign(new Error(m.message), { code: m.code, detail: m.detail }));
    };
    w.onerror = (event) => { event.preventDefault?.(); femWorkerFailed = true; femWorker = null; resolve(here()); };
    w.postMessage({ study });
  });
}
