// FEM: from an analysis container in the document to a solved study and the stored result data.
//
// An analysis (fem.analysis) groups: meshes (fem.mesh, one per body: a shape meshed with tetrahedra), solid
// materials (fem.material), constraints (fixed, displacement, symmetry, force, pressure, gravity, temperature,
// heat flux, convection), a solver (fem.solver: static, frequency or steady thermal) and the result objects.
// solveAnalysis() gathers them into the input of the solvers in cad/fem (static.js, modal.js, thermal.js) and
// turns the answer into plain data (the model's boundary as triangles, nodal fields, a summary) that a result
// object keeps in its props — so recomputing the document only recolours, it never solves again.
//
// Units: mm, N, MPa, kg/m³, °C, W, s.
import { buildModel, selectFaces, faceStats, principalField } from '../cad/fem/model.js';
import { linearStatic } from '../cad/fem/static.js';
import { modalStudy } from '../cad/fem/modal.js';
import { heatStudy } from '../cad/fem/thermal.js';
import { subElement } from '../core/document.js';
import { libraryOf, materialObjectOf, valuesOf, solverMaterialOf, DEFAULT_LIBRARY_ID } from './material-lib.js';

export const CONSTRAINT_TYPES = ['fem.fixed', 'fem.displacement', 'fem.symmetry', 'fem.force', 'fem.pressure', 'fem.gravity', 'fem.temperature', 'fem.heatFlux', 'fem.convection'];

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
    meshes: of('fem.mesh'), materials: of('fem.material'), solvers: of('fem.solver'), results: of('fem.result'),
    constraints: list.filter((o) => CONSTRAINT_TYPES.includes(o.type)),
  };
}

/** The sub-element references of a linkSubList as [{ obj, sub }]. */
export const refsOf = (value) => (Array.isArray(value) ? value : value?.obj ? [value] : []).flatMap((r) => (r.subs?.length ? r.subs : ['']).map((sub) => ({ obj: r.obj, sub })));

const faceIndex = (sub) => { const m = /^Face(\d+)$/.exec(sub ?? ''); return m ? Number(m[1]) - 1 : null; };
const edgeIndex = (sub) => { const m = /^Edge(\d+)$/.exec(sub ?? ''); return m ? Number(m[1]) - 1 : null; };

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
  if (mo) return { ...solverMaterialOf(valuesOf(mo.props)), name: mo.props.MaterialName, from: mo.name };
  warn('fem.noMaterial', source);
  const lib = libraryOf(DEFAULT_LIBRARY_ID);
  return { ...solverMaterialOf(valuesOf(lib)), name: lib.en, from: null };
}

/** A fem.material's values in solver units (its source: a material object, the library or its own values). */
export function femMaterialValues(doc, m) {
  const p = m.props;
  if (p.Source === 'Material object' && doc.get(p.MaterialObject)?.type === 'mat.material') {
    const mo = doc.get(p.MaterialObject);
    return { ...solverMaterialOf(valuesOf(mo.props)), name: mo.props.MaterialName };
  }
  if (p.Source === 'Library') {
    const lib = libraryOf(p.Library) ?? libraryOf(DEFAULT_LIBRARY_ID);
    return { ...solverMaterialOf(valuesOf(lib)), name: lib.en };
  }
  return { ...solverMaterialOf({ YoungsModulus: p.YoungsModulus, PoissonRatio: p.PoissonRatio, Density: p.Density, YieldStrength: p.YieldStrength, ThermalConductivity: p.ThermalConductivity, SpecificHeat: p.SpecificHeat, ThermalExpansion: p.ThermalExpansion }), name: m.label };
}

// ───────────────────────── gathering the study

/**
 * Everything the solvers need from an analysis: { kind, bodies, meshOptions, sources, fixtures, loads, edgeLoads,
 * gravity, temperatures, fluxes, convections, modes, contacts, warnings }. `shapeOf(name)` gives a built shape.
 */
export function gatherStudy(doc, analysis, shapeOf) {
  const warnings = [];
  const warn = (code, detail = '') => warnings.push({ code, detail });
  const { meshes, materials, solvers, constraints } = membersOf(doc, analysis);
  const solver = solvers[solvers.length - 1] ?? null;
  const kind = solver?.props.AnalysisType === 'Frequency' ? 'modal' : solver?.props.AnalysisType === 'Thermal' ? 'thermal' : 'static';
  if (!meshes.length) throw codedError('fem.noMesh');
  const sources = [];
  const bodies = [];
  for (const m of meshes) {
    const src = m.props.Source;
    const shape = src ? shapeOf(src) : null;
    if (!shape) throw codedError('fem.noShape', m.label);
    if (sources.includes(src)) continue;
    sources.push(src);
    const material = bodyMaterial(doc, materials, src, warn);
    bodies.push({ mesh: surfaceOf(shape), material, name: doc.get(src)?.label ?? src, meshOptions: { size: m.props.ElementSize > 0 ? m.props.ElementSize : null, resolution: m.props.Resolution }, shape });
  }
  const order = meshes[0].props.SecondOrder === false ? 1 : 2;
  const bodyOf = (obj) => sources.indexOf(obj);
  const out = {
    kind, bodies, sources, meshOptions: { order, curved: meshes[0].props.Curved !== false }, fixtures: [], loads: [], edgeLoads: [], gravity: null,
    temperatures: [], fluxes: [], convections: [], modes: solver?.props.Modes ?? 4, contacts: (solver?.props.Contacts ?? 'Bonded').toLowerCase(),
    tolerance: solver?.props.Tolerance ?? 1e-8, maxIterations: solver?.props.MaxIterations ?? 20000, warnings, solver: solver?.name ?? null,
  };
  // Face references → [{ body, faceId }]; edge references kept with their edge.
  const facesOf = (c) => {
    const list = [];
    for (const r of refsOf(c.props.References)) {
      const body = bodyOf(r.obj);
      if (body < 0) { warn('fem.notMeshed', `${c.label}: ${doc.get(r.obj)?.label ?? r.obj}`); continue; }
      const faceId = faceIndex(r.sub);
      if (faceId != null) list.push({ body, faceId });
    }
    return list;
  };
  const edgesOf = (c) => {
    const list = [];
    for (const r of refsOf(c.props.References)) {
      const body = bodyOf(r.obj);
      const e = edgeIndex(r.sub);
      if (body < 0 || e == null) continue;
      const edge = subElement(bodies[body].shape, r.sub);
      if (edge) list.push({ body, edge });
    }
    return list;
  };
  for (const c of constraints) {
    if (c.props.Suppressed) continue;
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
        // Faces and edges together: each reference carries an equal part of the total.
        const share = faces.length / Math.max(1, faces.length + edges.length);
        if (faces.length) out.loads.push({ kind: 'force', faces, force: F, name: c.name, share });
        if (edges.length) out.edgeLoads.push({ edges, force: F, name: c.name, share: 1 - share });
        if (!faces.length && !edges.length) warn('fem.noReferences', c.label);
        break;
      }
      case 'fem.pressure': for (const f of facesOf(c)) out.loads.push({ ...f, pressure: (p.Reversed ? -1 : 1) * (Number(p.Pressure) || 0), name: c.name }); break;
      case 'fem.gravity': { const g = (p.Acceleration ?? [0, 0, -9.81]).map(Number); out.gravity = out.gravity ? out.gravity.map((x, i) => x + g[i]) : g; break; }
      case 'fem.temperature': for (const f of facesOf(c)) out.temperatures.push({ ...f, value: Number(p.Temperature) || 0, name: c.name }); break;
      case 'fem.heatFlux': { const faces = facesOf(c); if (faces.length) out.fluxes.push({ faces, power: (Number(p.HeatFlow) || 0), name: c.name }); break; }
      case 'fem.convection': for (const f of facesOf(c)) out.convections.push({ ...f, h: Number(p.FilmCoefficient) || 0, ambient: Number(p.AmbientTemperature) || 0, name: c.name }); break;
      default: break;
    }
  }
  return out;
}

const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => Number(x) / l); };

function codedError(code, detail = '') {
  const e = new Error(detail ? `${code}: ${detail}` : code);
  e.code = code; e.detail = detail;
  return e;
}

// ───────────────────────── loads on the built model

/** A total force over several faces as a uniform traction (each face its share by area). */
function forceLoads(model, load) {
  const stats = load.faces.map((f) => faceStats(model, selectFaces(model, f)));
  const area = stats.reduce((s, st) => s + st.area, 0);
  if (!(area > 0)) return [];
  const t = load.force.map((x) => (x * (load.share ?? 1)) / area);
  return load.faces.map((f) => ({ ...f, traction: t }));
}

/** A total heat flow split over faces by area. */
function fluxLoads(model, flux) {
  const stats = flux.faces.map((f) => faceStats(model, selectFaces(model, f)));
  const area = stats.reduce((s, st) => s + st.area, 0);
  if (!(area > 0)) return [];
  return flux.faces.map((f, i) => ({ ...f, power: (flux.power * stats[i].area) / area }));
}

/**
 * Nodal forces of a force on CAD edges: the boundary nodes on the edge (within a tenth of an element) each take a
 * share by the length of edge around them. Returns the count of loaded nodes.
 */
export function edgeForce(model, edgeLoad, f) {
  const picks = [];
  for (const { body, edge } of edgeLoad.edges) {
    const P = [];
    for (let i = 0; i <= 64; i++) { const p = edge.pointAt(i / 64); P.push([p.x, p.y, p.z]); }
    const cum = [0];
    for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]));
    const part = model.bodies[body];
    const tol = 0.1 * model.size;
    const nodes = [];
    for (let n = part.nodeStart; n < part.nodeEnd; n++) {
      if (!model.surfaceNodes[n]) continue;
      const x = [model.nodes[3 * n], model.nodes[3 * n + 1], model.nodes[3 * n + 2]];
      let best = Infinity; let s = 0;
      for (let i = 1; i < P.length; i++) {
        const a = P[i - 1]; const b = P[i]; const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-30;
        const t = Math.max(0, Math.min(1, ((x[0] - a[0]) * ab[0] + (x[1] - a[1]) * ab[1] + (x[2] - a[2]) * ab[2]) / L2));
        const d = Math.hypot(a[0] + t * ab[0] - x[0], a[1] + t * ab[1] - x[1], a[2] + t * ab[2] - x[2]);
        if (d < best) { best = d; s = cum[i - 1] + t * (cum[i] - cum[i - 1]); }
      }
      if (best <= tol) nodes.push({ n, s });
    }
    nodes.sort((a, b) => a.s - b.s);
    const total = cum[cum.length - 1];
    nodes.forEach((x, i) => {
      const lo = i === 0 ? 0 : (x.s + nodes[i - 1].s) / 2;
      const hi = i === nodes.length - 1 ? total : (x.s + nodes[i + 1].s) / 2;
      picks.push({ n: x.n, w: Math.max(0, hi - lo) });
    });
  }
  const W = picks.reduce((s, p) => s + p.w, 0);
  if (!(W > 0)) return 0;
  const F = edgeLoad.force.map((x) => x * (edgeLoad.share ?? 1));
  for (const { n, w } of picks) for (let c = 0; c < 3; c++) f[3 * n + c] += (F[c] * w) / W;
  return picks.length;
}

// ───────────────────────── solving

const r6 = (x) => (Number.isFinite(x) ? Number(Number(x).toPrecision(6)) : 0);

/** The model's boundary as display triangles over a compact node list (quadratic faces split in four). */
export function boundaryOf(model) {
  const { faces } = model;
  const npf = faces.npf;
  const map = new Map();
  const ids = [];
  const tris = [];
  const bodyOfNode = [];
  const id = (n) => { let k = map.get(n); if (k === undefined) { k = ids.length; map.set(n, k); ids.push(n); bodyOfNode.push(model.nodeBody[n]); } return k; };
  for (let f = 0; f < faces.nf; f++) {
    const q = faces.nodes.subarray ? faces.nodes.subarray(npf * f, npf * f + npf) : faces.nodes.slice(npf * f, npf * f + npf);
    if (npf === 6) {
      const [a, b, c, ab, bc, ca] = Array.from(q, id);
      tris.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    } else tris.push(id(q[0]), id(q[1]), id(q[2]));
  }
  const nodes = [];
  for (const n of ids) nodes.push(r6(model.nodes[3 * n]), r6(model.nodes[3 * n + 1]), r6(model.nodes[3 * n + 2]));
  return { ids, nodes, tris, bodyOfNode };
}

const pick = (ids, field, d) => { const out = []; for (const n of ids) for (let c = 0; c < d; c++) out.push(r6(field[d * n + c])); return out; };

/**
 * Solves an analysis. `shapeOf(name)` gives the built shape of an object. Returns { data, summary, warnings, ms }
 * (data: what a result object stores) or throws an Error with a code (fem.noMesh, fem.noShape, fem.meshFailed,
 * fem.solveFailed …).
 */
export function solveAnalysis(doc, analysis, { shapeOf, onProgress = null } = {}) {
  const t0 = Date.now();
  const study = gatherStudy(doc, analysis, shapeOf);
  const model = buildModel(study.bodies.map((b) => ({ mesh: b.mesh, material: b.material, name: b.name, meshOptions: b.meshOptions })), study.meshOptions, onProgress && ((x) => onProgress(0.3 * x, 'mesh')));
  if (!model.ok) throw codedError('fem.meshFailed', model.error);
  const progress = onProgress && ((x, st) => onProgress(0.3 + 0.7 * x, st));
  const common = { bodies: study.bodies.map((b) => ({ mesh: b.mesh, material: b.material, name: b.name })), model, mesh: study.meshOptions, onProgress: progress, contacts: study.bodies.length > 1 ? (study.contacts === 'none' ? 'none' : study.contacts) : 'none' };
  const bnd = boundaryOf(model);
  const meshInfo = { nodes: model.nn, elements: model.ne, order: model.order, elementSize: r6(model.size), quality: r6(model.quality.min), bodies: study.bodies.map((b) => b.name) };
  const data = { version: 1, kind: study.kind, nodes: bnd.nodes, tris: bnd.tris, mesh: meshInfo };
  let summary;
  if (study.kind === 'thermal') {
    const fluxes = study.fluxes.flatMap((fl) => fluxLoads(model, fl));
    const r = heatStudy({ ...common, temperatures: study.temperatures, fluxes, convections: study.convections, tol: Math.min(1e-8, study.tolerance), maxIter: study.maxIterations });
    if (!r.nodeTemperature?.length) throw codedError('fem.solveFailed', r.error ?? '');
    data.T = pick(bnd.ids, r.nodeTemperature, 1);
    summary = { kind: 'thermal', converged: r.ok, min: r6(r.min), max: r6(r.max), minAt: r.minAt.map(r6), maxAt: r.maxAt.map(r6), heatIn: r6(r.heatFlowIn + (r.fluxIn ?? 0)), heatOut: r6(r.heatFlowOut + (r.convectionOut ?? 0)), faceHeatFlow: r.faceHeatFlow.map((x) => r6(x.value)) };
  } else if (study.kind === 'modal') {
    const fixtures = study.fixtures.map((fx) => (fx.type === 'displacement' ? { ...fx, value: fx.value.map((v) => (v == null ? null : 0)) } : fx));
    if (!fixtures.length) throw codedError('fem.solveFailed', 'no-fixtures');
    const r = modalStudy({ ...common, fixtures, modes: Math.max(1, Math.min(12, study.modes)) });
    if (!r.frequencies?.length) throw codedError('fem.solveFailed', r.error ?? '');
    data.modes = r.frequencies.map((freq, i) => ({ frequency: r6(freq), shape: pick(bnd.ids, r.nodeModes[i], 3), effectiveMass: (r.effectiveMass?.[i] ?? []).map(r6) }));
    summary = { kind: 'modal', converged: r.ok, frequencies: r.frequencies.map(r6), totalMass: r6(r.totalMass * 1000) };
  } else {
    const loads = [...study.loads.flatMap((l) => (l.kind === 'force' ? forceLoads(model, l) : [l]))];
    const extra = new Float64Array(3 * model.nn);
    let edgeNodes = 0;
    for (const el of study.edgeLoads) edgeNodes += edgeForce(model, el, extra);
    if (study.edgeLoads.length && !edgeNodes) study.warnings.push({ code: 'fem.edgeNotFound', detail: '' });
    const r = linearStatic({ ...common, fixtures: study.fixtures, loads, gravity: study.gravity, extraForce: extra, tol: study.tolerance, maxIter: study.maxIterations });
    if (!r.displacement?.length) throw codedError('fem.solveFailed', r.error ?? '');
    const vm = r.nodeStress;
    const pr = principalField(r.stress, model.nn);
    const p1 = new Float64Array(model.nn); const p3 = new Float64Array(model.nn);
    for (let n = 0; n < model.nn; n++) { p1[n] = pr[3 * n]; p3[n] = pr[3 * n + 2]; }
    const fos = new Float64Array(model.nn);
    for (let n = 0; n < model.nn; n++) { const y = model.bodies[model.nodeBody[n]].material.yield; fos[n] = y > 0 && vm[n] > 1e-12 ? Math.min(1e6, y / vm[n]) : 1e6; }
    data.disp = pick(bnd.ids, r.displacement, 3);
    data.vm = pick(bnd.ids, vm, 1);
    data.p1 = pick(bnd.ids, p1, 1);
    data.p3 = pick(bnd.ids, p3, 1);
    data.fos = pick(bnd.ids, fos, 1);
    const reaction = [0, 0, 0];
    for (const rc of r.reactions ?? []) for (let c = 0; c < 3; c++) reaction[c] += rc.force[c];
    summary = {
      kind: 'static', converged: r.ok, maxDisplacement: r6(r.maxDisplacement), maxDisplacementAt: r.maxDisplacementAt.map(r6), maxStress: r6(r.maxStress), maxStressAt: r.maxStressAt.map(r6),
      minSafetyFactor: Number.isFinite(r.minFactorOfSafety) ? r6(r.minFactorOfSafety) : null, reaction: reaction.map(r6), appliedForce: (r.externalForce ?? [0, 0, 0]).map(r6), iterations: r.iterations,
    };
  }
  summary.mesh = meshInfo;
  summary.materials = study.bodies.map((b) => ({ body: b.name, material: b.material.name, E: b.material.E, nu: b.material.nu, density: b.material.density, yield: b.material.yield }));
  summary.ms = Date.now() - t0;
  data.summary = summary;
  return { data, summary, warnings: study.warnings, ms: summary.ms, model };
}
