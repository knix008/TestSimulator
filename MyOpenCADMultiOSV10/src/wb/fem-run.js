// FEM: solving a gathered study (plain data, no document, no kernel) — it runs in the FEM worker
// (workers/fem-worker.js) in the app and on the calling thread under Node.
//
// fem-solve.js gathers an analysis into a study: the bodies' surfaces, materials, constraints by face / edge / vertex,
// the solver settings and, for structural members and 2D faces, their geometry as points. solveStudy() picks the
// engine in cad/fem by the analysis kind and the model kind, and returns the plain data a result object stores:
//   { version: 2, kind, dim ('solid' | 'structure' | 'mixed' | 'plane'), nodes (display points), tris, lines (beam
//     elements as node pairs), mesh (info), disp / vm / p1 / p3 / fos / T (per display node), fields (scalar fields by
//     name), vectors (vector fields by name), modes ([{ frequency | factor, shape }]), frames (transient [{ time, T }]),
//     volume (the corner-node tetrahedra and their fields, for clips, cuts, probes and lines), summary }
//
// Units: mm, N, MPa, kg/m³, °C, W, s, V, A, Pa, T.
import { buildModel, selectFaces, faceStats, principalField, integrateFaces, elasticStresses, thermalOffset } from '../cad/fem/model.js';
import { linearStatic } from '../cad/fem/static.js';
import { modalStudy, bucklingStudy, prestressedModalStudy } from '../cad/fem/modal.js';
import { heatStudy } from '../cad/fem/thermal.js';
import { nonlinearStudy } from '../cad/fem/nonlinear.js';
import { dynamicStudy } from '../cad/fem/dynamic.js';
import { potentialStudy } from '../cad/fem/potential.js';
import { stokes3d, stokes2d } from '../cad/fem/flow.js';
import { mesh2d } from '../cad/fem/mesh2d.js';
import { planeStudy, magnetostatic2d } from '../cad/fem/plane.js';
import { structureStudy } from '../cad/fem/structure.js';
import { mixedStatic } from '../cad/fem/mixed.js';
import { electricForces, magnetization3d, harmonic2d } from '../cad/fem/gaps.js';
import { eddy3d } from '../cad/fem/eddy.js';

export const r6 = (x) => (Number.isFinite(x) ? Number(Number(x).toPrecision(6)) : 0);
const pick = (ids, field, d) => { const out = []; for (const n of ids) for (let c = 0; c < d; c++) out.push(r6(field[d * n + c])); return out; };
const all = (field) => Array.from(field, r6);

export function codedError(code, detail = '') {
  const e = new Error(detail ? `${code}: ${detail}` : code);
  e.code = code; e.detail = detail;
  return e;
}

// ───────────────────────── tetrahedral models: display surface and volume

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

// Kept for post-processing up to this many corner nodes (the post objects find their way through it by a uniform
// grid, cad/fem/post.js, so a large model costs storage, not search time).
export const VOLUME_LIMIT = 500000;

/** The corner-node tetrahedra of a model (for post-processing) or null when larger than VOLUME_LIMIT nodes. */
export function volumeOf(model, limit = VOLUME_LIMIT) {
  const npe = model.npe, map = new Int32Array(model.nn).fill(-1), ids = [], tets = new Array(4 * model.ne);
  for (let e = 0; e < model.ne; e++) for (let a = 0; a < 4; a++) {
    const n = model.elements[npe * e + a];
    if (map[n] < 0) { map[n] = ids.length; ids.push(n); }
    tets[4 * e + a] = map[n];
  }
  if (ids.length > limit) return null;
  const tris = [], npf = model.faces.npf;
  for (let f = 0; f < model.faces.nf; f++) for (let a = 0; a < 3; a++) tris.push(map[model.faces.nodes[npf * f + a]]);
  const nodes = [];
  for (const n of ids) nodes.push(r6(model.nodes[3 * n]), r6(model.nodes[3 * n + 1]), r6(model.nodes[3 * n + 2]));
  return { ids, data: { nodes, tets, tris, fields: {} } };
}

/** A nodal field on the volume's nodes (d per node). */
const volField = (vol, field, d) => (vol ? pick(vol.ids, field, d) : null);

/** Display data of a tetrahedral model: { bnd, vol, data } with the common fields filled. */
function solidData(model, kind) {
  const bnd = boundaryOf(model);
  const vol = volumeOf(model);
  const layers = model.bodies.flatMap((b) => b.mesh.boundaryLayers ?? []).filter((x) => x.prisms > 0);
  const mesh = { nodes: model.nn, elements: model.ne, order: model.order, elementSize: r6(model.size), quality: r6(model.quality.min), bodies: model.bodies.map((b) => b.name), ...(model.recombined ? { recombined: { type: model.recombined.type, count: model.recombined.cells.length / (model.recombined.type === 'hex20' ? 20 : 8), quality: r6(model.recombined.quality) } } : {}), ...(layers.length ? { boundaryLayers: layers.map((x) => ({ layers: x.layers, total: r6(x.total), prisms: x.prisms })) } : {}) };
  const data = { version: 2, kind, dim: 'solid', nodes: bnd.nodes, tris: bnd.tris, mesh, fields: {}, vectors: {} };
  if (vol) data.volume = vol.data;
  /** Adds a nodal field: key on the display (disp, vm, T … or a named field) and on the volume. */
  const put = (key, field, d, { named = false, vector = false } = {}) => {
    const v = pick(bnd.ids, field, d);
    if (named) (vector ? data.vectors : data.fields)[key] = v; else data[key] = v;
    if (vol) data.volume.fields[VOLUME_KEYS[key] ?? key] = { d, values: volField(vol, field, d) };
  };
  return { bnd, vol, data, put, mesh };
}

const VOLUME_KEYS = { disp: 'Displacement', vm: 'von Mises stress', p1: 'Max principal stress', p3: 'Min principal stress', fos: 'Safety factor', T: 'Temperature' };

/** Static stress fields (vm, principal, safety factor) into a display. */
function putStress(model, put, vm, nodal) {
  const pr = principalField(nodal, model.nn);
  const p1 = new Float64Array(model.nn), p3 = new Float64Array(model.nn), fos = new Float64Array(model.nn);
  for (let n = 0; n < model.nn; n++) {
    p1[n] = pr[3 * n]; p3[n] = pr[3 * n + 2];
    const y = model.bodies[model.nodeBody[n]].material.yield;
    fos[n] = y > 0 && vm[n] > 1e-12 ? Math.min(1e6, y / vm[n]) : 1e6;
  }
  put('vm', vm, 1); put('p1', p1, 1); put('p3', p3, 1); put('fos', fos, 1);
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
 * Nodal forces of a force on CAD edges (each edge as a polyline of points): the boundary nodes on the edge (within a
 * tenth of an element) each take a share by the length of edge around them. Returns the count of loaded nodes.
 */
export function edgeForce(model, edgeLoad, f) {
  const picks = [];
  for (const { body, points: P } of edgeLoad.edges) {
    if (!P?.length) continue;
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

/** The resultant force and moment (about the faces' centroid) of the stress on faces: ∫ σ·n dA, ∫ (x − c) × σ·n dA. */
export function sectionForces(model, nodal, faces) {
  const st = faceStats(model, faces), c = st.centroid, F = [0, 0, 0], M = [0, 0, 0];
  integrateFaces(model, faces, (ids, N, A, x) => {
    const s = [0, 0, 0, 0, 0, 0];
    for (let q = 0; q < ids.length; q++) for (let k = 0; k < 6; k++) s[k] += N[q] * nodal[6 * ids[q] + k];
    const t = [s[0] * A[0] + s[3] * A[1] + s[5] * A[2], s[3] * A[0] + s[1] * A[1] + s[4] * A[2], s[5] * A[0] + s[4] * A[1] + s[2] * A[2]];
    const r = [x[0] - c[0], x[1] - c[1], x[2] - c[2]];
    for (let k = 0; k < 3; k++) F[k] += t[k];
    M[0] += r[1] * t[2] - r[2] * t[1]; M[1] += r[2] * t[0] - r[0] * t[2]; M[2] += r[0] * t[1] - r[1] * t[0];
  });
  return { force: F.map(r6), moment: M.map(r6), area: r6(st.area), centroid: c.map(r6) };
}

// ───────────────────────── the study

/**
 * Solves a gathered study (fem-solve.js gatherStudy). Returns { data, summary, warnings, ms } or throws an Error with a
 * code (fem.meshFailed, fem.solveFailed …). onProgress(fraction, stage) reports along the way.
 */
export function solveStudy(study, { onProgress = null } = {}) {
  const t0 = Date.now();
  const warnings = [...(study.warnings ?? [])];
  let out;
  if (study.plane) out = solvePlane(study, onProgress);
  else if (study.structure && study.bodies.length) out = solveMixed(study, onProgress);
  else if (study.structure) out = solveStructure(study, onProgress);
  else out = solveSolid(study, onProgress, warnings);
  const { data, summary } = out;
  summary.ms = Date.now() - t0;
  summary.mesh = data.mesh;
  summary.materials ??= (study.bodies ?? []).map((b) => ({ body: b.name, material: b.material.name, E: b.material.E, nu: b.material.nu, density: b.material.density, yield: b.material.yield }));
  data.summary = summary;
  return { data, summary, warnings, ms: summary.ms, model: out.model ?? null };
}

function solidBodies(study, extra = {}) {
  return study.bodies.map((b) => ({ mesh: b.mesh, material: { ...b.material, ...extra }, name: b.name, meshOptions: b.meshOptions }));
}

function solveSolid(study, onProgress, warnings) {
  const kind = study.kind;
  const order = kind === 'flow' || kind === 'transientflow' ? 2 : kind === 'magnetodynamic3d' ? 1 : study.meshOptions.order;
  const nonlinearExtra = kind === 'nonlinear' ? { plastic: study.settings.nonlinearMaterial !== false } : {};
  const model = buildModel(solidBodies(study, nonlinearExtra), { ...study.meshOptions, order }, onProgress && ((x) => onProgress(0.3 * x, 'mesh')));
  if (!model.ok) throw codedError('fem.meshFailed', model.error);
  const progress = onProgress && ((x, st) => onProgress(0.3 + 0.7 * x, st));
  const s = study.settings;
  const common = { bodies: solidBodies(study), model, mesh: study.meshOptions, onProgress: progress, contacts: study.contactPairs?.length ? study.contactPairs : study.bodies.length > 1 ? (s.contacts === 'none' ? 'none' : s.contacts) : 'none' };
  const D = solidData(model, kind);
  const { data, put } = D;
  const staticLoads = () => {
    const loads = [...study.loads.flatMap((l) => (l.kind === 'force' ? forceLoads(model, l) : [l]))];
    if (study.centrifugal) loads.push({ centrifugal: study.centrifugal });
    const extra = new Float64Array(3 * model.nn);
    let edgeNodes = 0;
    for (const el of study.edgeLoads) edgeNodes += edgeForce(model, el, extra);
    if (study.edgeLoads.length && !edgeNodes) warnings.push({ code: 'fem.edgeNotFound', detail: '' });
    return { loads, extraForce: extra };
  };
  const zeroFixtures = () => study.fixtures.map((fx) => (fx.type === 'displacement' || fx.type === 'rotated' ? { ...fx, value: fx.value.map((v) => (v == null ? null : 0)) } : fx));
  const heat = () => {
    const fluxes = study.fluxes.flatMap((fl) => fluxLoads(model, fl));
    const transient = kind === 'transient' ? { duration: s.duration, steps: s.steps, initial: study.initialTemperature ?? 20, samples: Math.min(40, s.steps), frames: true } : null;
    const r = heatStudy({ ...common, temperatures: study.temperatures, fluxes, convections: study.convections, generation: study.generation, transient, tol: Math.min(1e-8, s.tolerance), maxIter: s.maxIterations });
    if (!r.nodeTemperature?.length) throw codedError('fem.solveFailed', r.error ?? '');
    return r;
  };
  const staticSummary = (r, reaction) => ({
    converged: r.ok, maxDisplacement: r6(r.maxDisplacement), maxDisplacementAt: r.maxDisplacementAt.map(r6), maxStress: r6(r.maxStress), maxStressAt: r.maxStressAt.map(r6),
    minSafetyFactor: Number.isFinite(r.minFactorOfSafety) ? r6(r.minFactorOfSafety) : null, reaction: reaction.map(r6), appliedForce: (r.externalForce ?? [0, 0, 0]).map(r6), iterations: r.iterations,
  });
  const reactionOf = (r) => { const rc = [0, 0, 0]; for (const x of r.reactions ?? []) for (let c = 0; c < 3; c++) rc[c] += x.force[c]; return rc; };
  const sections = (nodal) => (study.sections ?? []).map((sp) => ({ name: sp.name, ...sectionForces(model, nodal, sp.faces.flatMap((f) => selectFaces(model, f))) }));
  let summary;
  switch (kind) {
    case 'thermal': case 'transient': {
      const r = heat();
      put('T', r.nodeTemperature, 1);
      if (kind === 'transient') {
        data.frames = (r.frames ?? []).map((fr) => ({ time: r6(fr.time), T: pick(D.bnd.ids, fr.T, 1) }));
        if (D.vol) data.volume.frameT = (r.frames ?? []).map((fr) => volField(D.vol, fr.T, 1));
      }
      summary = { kind, converged: r.ok, min: r6(r.min), max: r6(r.max), minAt: r.minAt.map(r6), maxAt: r.maxAt.map(r6), heatIn: r6(r.heatFlowIn + (r.fluxIn ?? 0)), heatOut: r6(r.heatFlowOut + (r.convectionOut ?? 0)), faceHeatFlow: r.faceHeatFlow.map((x) => r6(x.value)), history: (r.history ?? []).map((h) => ({ time: r6(h.time), min: r6(h.min), max: r6(h.max), mean: r6(h.mean) })), duration: kind === 'transient' ? s.duration : undefined };
      break;
    }
    case 'modal': {
      const fixtures = zeroFixtures();
      if (!fixtures.length) throw codedError('fem.solveFailed', 'no-fixtures');
      const modes = Math.max(1, Math.min(12, s.modes));
      let r;
      if (s.prestress) {
        const { loads, extraForce } = staticLoads();
        r = prestressedModalStudy({ ...common, fixtures: study.fixtures, loads, gravity: study.gravity, extraForce, modes, tol: 1e-4 });
      } else r = modalStudy({ ...common, fixtures, modes });
      if (!r.frequencies?.length) throw codedError('fem.solveFailed', r.error ?? '');
      data.modes = r.frequencies.map((freq, i) => ({ frequency: r6(freq), shape: pick(D.bnd.ids, r.nodeModes[i], 3), effectiveMass: (r.effectiveMass?.[i] ?? []).map(r6) }));
      if (D.vol) data.volume.modes = r.nodeModes.map((m) => volField(D.vol, m, 3));
      summary = { kind, converged: r.ok, frequencies: r.frequencies.map(r6), totalMass: r.totalMass ? r6(r.totalMass * 1000) : undefined, prestressed: Boolean(s.prestress) };
      break;
    }
    case 'buckling': {
      const { loads, extraForce } = staticLoads();
      const r = bucklingStudy({ ...common, fixtures: study.fixtures, loads, gravity: study.gravity, extraForce, modes: Math.max(1, Math.min(6, s.modes)), tol: study.settings.tolerance, maxIter: 200 });
      if (!r.loadFactors?.length) throw codedError('fem.solveFailed', r.error ?? '');
      data.modes = r.loadFactors.map((f, i) => ({ factor: r6(f), shape: pick(D.bnd.ids, r.nodeModes[i], 3) }));
      if (D.vol) data.volume.modes = r.nodeModes.map((m) => volField(D.vol, m, 3));
      const st = r.staticResult;
      summary = { kind, converged: r.ok, loadFactors: r.loadFactors.map(r6), loadFactor: r6(r.loadFactor), appliedForce: (st?.externalForce ?? [0, 0, 0]).map(r6), maxStress: r6(st?.maxStress ?? 0) };
      break;
    }
    case 'harmonic': {
      const { loads } = staticLoads();
      if (!loads.length) throw codedError('fem.solveFailed', 'no-loads');
      const r = dynamicStudy({ ...common, fixtures: zeroFixtures(), kind: 'harmonic', modes: Math.max(2, Math.min(20, s.modes * 2)), damping: s.damping, excitation: { type: 'force', loads }, harmonic: { from: s.frequencyMin > 0 ? s.frequencyMin : undefined, to: s.frequencyMax > 0 ? s.frequencyMax : undefined, steps: s.frequencySteps } });
      if (!r.ok) throw codedError('fem.solveFailed', r.error ?? '');
      put('disp', r.displacement, 3); put('vm', r.nodeStress, 1);
      summary = { kind, converged: true, frequencies: r.frequencies.map(r6), peakFrequency: r6(r.peakFrequency), maxDisplacement: r6(r.maxDisplacement), maxStress: r6(r.maxStress), damping: r.damping, curve: { frequency: r.curve.frequency.map(r6), displacement: r.curve.displacement.map(r6), stress: r.curve.stress.map(r6) } };
      break;
    }
    case 'electrostatic': case 'current': case 'electricforce': {
      const r = potentialStudy({ ...common, physics: kind === 'current' ? 'current' : 'electrostatic', potentials: study.potentials, fluxes: study.charges ?? [], eps0: study.eps0, tol: 1e-12, maxIter: s.maxIterations });
      if (!r.potential?.length) throw codedError('fem.solveFailed', r.error ?? '');
      put('Electric potential', r.potential, 1, { named: true });
      put('Electric field', r.fieldMagnitude, 1, { named: true });
      put('Electric field', r.field, 3, { named: true, vector: true });
      if (kind === 'current') { put('Current density', r.fluxMagnitude, 1, { named: true }); put('Current density', r.flux, 3, { named: true, vector: true }); put('Joule heat', r.jouleHeat, 1, { named: true }); }
      if (D.vol) { data.volume.fields['Electric field vector'] = data.volume.fields['Electric field']; data.volume.fields['Electric field'] = { d: 1, values: volField(D.vol, r.fieldMagnitude, 1) }; }
      summary = { kind, converged: r.ok, min: r6(r.min), max: r6(r.max), maxField: r6(r.maxField), maxFieldAt: r.maxFieldAt.map(r6), electrodes: r.electrodes.map((e) => ({ name: e.name, value: r6(e.value), charge: e.charge != null ? r6(e.charge) : undefined, current: e.current != null ? r6(e.current) : undefined })), energy: r.energy != null ? r6(r.energy) : undefined, power: r.power != null ? r6(r.power) : undefined, capacitance: r.capacitance != null ? r6(r.capacitance) : undefined, resistance: r.resistance != null ? r6(r.resistance) : undefined };
      summary.materials = study.bodies.map((b) => ({ body: b.name, material: b.material.name, eps: b.material.eps, sigma: b.material.sigma }));
      if (kind === 'electricforce') {
        // The Maxwell force on each electrode (the faces of each potential condition).
        const eps0 = Number(study.eps0) > 0 ? Number(study.eps0) * 1e-3 : 8.8541878128e-15;
        const groups = [];
        for (const p of study.potentials) { let g = groups.find((x) => x.name === p.name); if (!g) groups.push((g = { name: p.name, faces: [] })); g.faces.push({ body: p.body, faceId: p.faceId }); }
        const forces = electricForces(model, r.field, model.bodies.map((b) => eps0 * Math.max(1e-6, Number(b.material?.eps ?? 1))), groups);
        summary.kind = 'electrostatic';
        summary.electricForces = forces.map((x) => ({ name: x.name, force: x.force.map(r6), magnitude: r6(x.magnitude), pressure: r6(x.pressure), area: r6(x.area) }));
        summary.extraLines = { ko: forces.map((x) => `정전기력 ${x.name}: (${x.force.map((v) => r6(v)).join(', ')}) N, 크기 ${r6(x.magnitude)} N, 평균 압력 ${r6(x.pressure)} Pa`), en: forces.map((x) => `Electric force ${x.name}: (${x.force.map((v) => r6(v)).join(', ')}) N, size ${r6(x.magnitude)} N, mean pressure ${r6(x.pressure)} Pa`) };
        const top = forces.reduce((a, b) => (b.magnitude > (a?.magnitude ?? -1) ? b : a), null);
        if (top) summary.headline = { ko: `정전기력 ${r6(top.magnitude)} N (${top.name})`, en: `Electric force ${r6(top.magnitude)} N (${top.name})` };
        data.kind = 'electricforce';
      }
      break;
    }
    case 'magnetostatic3d': {
      const r = magnetization3d({ model, materials: study.bodies.map((b) => ({ mur: b.material.mur ?? 1, M: study.magnetization?.[study.bodies.indexOf(b)] ?? [0, 0, 0] })), fixed: study.magneticFixtures ?? [], regions: study.magnetRegions ?? [], tol: 1e-10, maxIter: s.maxIterations });
      if (!r.ok && !r.B) throw codedError('fem.solveFailed', r.error ?? '');
      put('Magnetic flux density', r.Bmag, 1, { named: true });
      put('Magnetic flux density', r.B, 3, { named: true, vector: true });
      put('Magnetic field', r.H, 3, { named: true, vector: true });
      if (D.vol) { data.volume.fields['Magnetic flux density vector'] = data.volume.fields['Magnetic flux density']; data.volume.fields['Magnetic flux density'] = { d: 1, values: volField(D.vol, r.Bmag, 1) }; }
      summary = { kind, converged: r.ok, maxB: r6(r.maxB), maxBAt: r.maxBAt.map(r6), energy: r6(r.energy) };
      summary.headline = { ko: `최대 자속 밀도 ${r6(r.maxB)} T`, en: `Max flux density ${r6(r.maxB)} T` };
      summary.extraLines = { ko: [`최대 자속 밀도: ${r6(r.maxB)} T, 위치 (${r.maxBAt.map(r6).join(', ')}) · 자기 에너지 ${r6(r.energy)} J`], en: [`Max flux density: ${r6(r.maxB)} T at (${r.maxBAt.map(r6).join(', ')}) · magnetic energy ${r6(r.energy)} J`] };
      summary.materials = study.bodies.map((b, i) => ({ body: b.name, material: b.material.name, eps: b.material.mur ?? 1, sigma: Math.hypot(...(study.magnetization?.[i] ?? [0, 0, 0])) }));
      break;
    }
    case 'magnetodynamic3d': {
      // Harmonic eddy currents on edge elements; conductors and coils are regions, the drive an applied field.
      const regions = study.eddyRegions ?? [], B0 = study.appliedField ?? null, f = s.frequency ?? 50;
      if (!(B0 && B0.some((x) => x)) && !regions.some((g) => g.J || g.current)) throw codedError('fem.solveFailed', 'no-eddy-source');
      progress?.(0.1, 'solve');
      const r = eddy3d({ model, frequency: f, materials: study.bodies.map((b) => ({ mur: b.material.mur ?? 1, sigma: s.backgroundConductivity ?? 0 })), regions, appliedField: B0 && B0.some((x) => x) ? B0 : null });
      if (!r.ok) throw codedError('fem.solveFailed', r.error ?? '');
      put('Magnetic flux density', r.Bmag, 1, { named: true });
      put('Magnetic flux density', r.B, 3, { named: true, vector: true });
      put('Eddy current density', r.eddy, 1, { named: true });
      if (D.vol) { data.volume.fields['Magnetic flux density vector'] = data.volume.fields['Magnetic flux density']; data.volume.fields['Magnetic flux density'] = { d: 1, values: volField(D.vol, r.Bmag, 1) }; }
      const skin = Number.isFinite(r.skinDepth) ? r6(r.skinDepth) : null;
      summary = { kind, converged: true, maxB: r6(r.maxB), maxBAt: r.maxBAt.map(r6), loss: r6(r.loss), frequency: f, skinDepth: skin, conductorVolume: r6(r.conductorVolume), edges: r.edges, appliedField: B0 ?? null };
      summary.headline = { ko: `최대 자속 밀도 ${r6(r.maxB)} T · 와전류 손실 ${r6(r.loss)} W`, en: `Max flux density ${r6(r.maxB)} T · eddy loss ${r6(r.loss)} W` };
      summary.extraLines = {
        ko: [`진동수 ${f} Hz · 최대 자속 밀도 (진폭) ${r6(r.maxB)} T, 위치 (${r.maxBAt.map(r6).join(', ')})`, `와전류 손실 (시간 평균): ${r6(r.loss)} W · 도체 부피 ${r6(r.conductorVolume)} mm³`, ...(skin != null ? [`표피 깊이: ${skin} mm`] : []), `미지수: 변 ${r.edges}개 (변 요소)`],
        en: [`Frequency ${f} Hz · max flux density (amplitude) ${r6(r.maxB)} T at (${r.maxBAt.map(r6).join(', ')})`, `Eddy-current loss (time average): ${r6(r.loss)} W · conductor volume ${r6(r.conductorVolume)} mm³`, ...(skin != null ? [`Skin depth: ${skin} mm`] : []), `Unknowns: ${r.edges} edges (edge elements)`],
      };
      summary.materials = study.bodies.map((b) => ({ body: b.name, material: b.material.name, eps: b.material.mur ?? 1, sigma: s.backgroundConductivity ?? 0 }));
      break;
    }
    case 'transientflow': {
      const f = study.flow, steps = Math.max(1, Math.min(400, s.steps)), dt = s.duration / steps;
      const r = stokes3d({ bodies: solidBodies(study), model, mesh: study.meshOptions, viscosity: f.viscosity, density: f.density, velocities: f.velocities, walls: f.walls, pressures: f.pressures, convection: Boolean(s.inertia), onProgress: progress, transient: { dt, steps, initialVelocity: f.initialVelocity ?? null, initialPressure: f.initialPressure ?? 0 } });
      if (!r.velocity?.length) throw codedError('fem.solveFailed', r.error ?? '');
      put('Velocity', r.speed, 1, { named: true }); put('Velocity', r.velocity, 3, { named: true, vector: true }); put('Pressure', r.pressure, 1, { named: true });
      if (D.vol) { data.volume.fields['Velocity vector'] = data.volume.fields.Velocity; data.volume.fields.Velocity = { d: 1, values: volField(D.vol, r.speed, 1) }; }
      summary = transientFlowSummary(kind, r, f, s, study.bodies.map((b) => b.name).join(', '));
      break;
    }
    case 'flow': {
      const f = study.flow;
      const r = stokes3d({ bodies: solidBodies(study), model, mesh: study.meshOptions, viscosity: f.viscosity, density: f.density, velocities: f.velocities, walls: f.walls, pressures: f.pressures, convection: Boolean(s.inertia), onProgress: progress });
      if (!r.velocity?.length) throw codedError('fem.solveFailed', r.error ?? '');
      put('Velocity', r.speed, 1, { named: true }); put('Velocity', r.velocity, 3, { named: true, vector: true }); put('Pressure', r.pressure, 1, { named: true });
      if (D.vol) { data.volume.fields['Velocity vector'] = data.volume.fields.Velocity; data.volume.fields.Velocity = { d: 1, values: volField(D.vol, r.speed, 1) }; }
      summary = { kind, converged: r.ok, maxVelocity: r6(r.maxVelocity), maxVelocityAt: (r.maxVelocityAt ?? [0, 0, 0]).map(r6), flowRates: (r.flowRates ?? []).map((x) => ({ name: x.name, kind: x.kind, rate: r6(x.rate) })), reynolds: r6(r.reynolds), viscosity: f.viscosity, density: f.density, ...inertiaOf(r) };
      summary.materials = [{ body: study.bodies.map((b) => b.name).join(', '), material: f.name, viscosity: f.viscosity, density: f.density }];
      break;
    }
    case 'nonlinear': {
      const { loads, extraForce } = staticLoads();
      const hasExtra = extraForce.some((x) => x);
      if (hasExtra) warnings.push({ code: 'fem.edgeLoadNonlinear', detail: '' });
      const steps = Math.max(1, Math.min(100, s.loadSteps));
      const r = nonlinearStudy({ ...common, bodies: solidBodies(study, nonlinearExtra), fixtures: study.fixtures, loads, gravity: study.gravity, geometric: s.geometric !== false, steps, history: [0, 1], tol: 1e-6, maxNewton: 25 });
      if (!r.displacement?.length) throw codedError('fem.solveFailed', r.error ?? '');
      put('disp', r.displacement, 3);
      putStress(model, put, r.nodeStress, r.stress);
      put('Equivalent plastic strain', r.equivalentPlasticStrain, 1, { named: true });
      summary = { kind, converged: r.ok, maxDisplacement: r6(r.maxDisplacement), maxDisplacementAt: r.maxDisplacementAt.map(r6), maxStress: r6(r.maxStress), maxStressAt: r.maxStressAt.map(r6), minSafetyFactor: Number.isFinite(r.minFactorOfSafety) ? r6(r.minFactorOfSafety) : null, yieldedElements: r.yieldedElements, plasticFraction: r6(r.plasticFraction), newtonIterations: r.newtonIterations, failedAt: r.failedAt != null ? r6(r.failedAt) : null, geometric: s.geometric !== false, plastic: s.nonlinearMaterial !== false, curve: (r.curve ?? []).map((c) => ({ factor: r6(c.factor), maxDisplacement: r6(c.maxDisplacement), maxStress: r6(c.maxStress) })) };
      break;
    }
    default: { // static and thermo-mechanical
      const { loads, extraForce } = staticLoads();
      let T = null;
      if (kind === 'thermomech') {
        const h = heat();
        T = h.nodeTemperature;
        loads.push({ thermal: { temperatures: T, reference: study.initialTemperature ?? 20 } });
      }
      const fixtures = study.fixtures;
      const r = linearStatic({ ...common, fixtures, loads, gravity: study.gravity, extraForce, connectors: study.connectors, tol: s.tolerance, maxIter: s.maxIterations });
      if (!r.displacement?.length) throw codedError('fem.solveFailed', r.error ?? '');
      put('disp', r.displacement, 3);
      putStress(model, put, r.nodeStress, r.stress);
      if (T) put('T', T, 1);
      summary = { kind, ...staticSummary(r, reactionOf(r)), sections: sections(r.stress) };
      if (r.contact?.constraints) summary.contact = { force: r.contact.force.map(r6), area: r6(r.contact.area), maxPressure: r6(r.contact.maxPressure), maxPenetration: r6(r.contact.maxPenetration), iterations: r.contact.iterations };
      if (T) { let lo = Infinity, hi = -Infinity; for (const x of T) { lo = Math.min(lo, x); hi = Math.max(hi, x); } summary.min = r6(lo); summary.max = r6(hi); summary.reference = study.initialTemperature ?? 20; }
      break;
    }
  }
  return { data, summary, model };
}

// ───────────────────────── beams and shells

function structureInput(study) {
  const st = study.structure;
  return { kind: study.kind === 'modal' ? 'modal' : study.kind === 'buckling' ? 'buckling' : 'static', beams: st.beams, shells: st.shells, fixtures: st.fixtures, loads: st.loads, gravity: study.gravity, modes: Math.max(1, Math.min(12, study.settings.modes)) };
}

function solveStructure(study, onProgress) {
  if (!['static', 'modal', 'buckling'].includes(study.kind)) throw codedError('fem.solveFailed', 'kind-not-structural');
  const r = structureStudy({ ...structureInput(study), onProgress });
  if ((!r.ok && !r.nodes?.length) || !r.beamElements) throw codedError('fem.solveFailed', r.error ?? '');
  if (r.error && r.kind === 'static' && !r.displacement?.length) throw codedError('fem.solveFailed', r.error);
  const nn = r.nn;
  const mesh = { nodes: nn, elements: r.elements ?? (r.beamElements.length / 2 + r.shellTriangles.length / 3), order: 1, elementSize: r6(study.structure.size ?? 0), quality: 1, beams: r.beamElements.length / 2, shells: r.shellTriangles.length / 3, bodies: [] };
  const ids = Array.from({ length: nn }, (_, i) => i);
  const data = { version: 2, kind: study.kind, dim: 'structure', nodes: all(r.nodes), tris: Array.from(r.shellTriangles), lines: Array.from(r.beamElements), beamWidth: study.structure.beamWidth ?? 0, mesh, fields: {}, vectors: {} };
  let summary;
  if (study.kind === 'modal') {
    if (!r.frequencies?.length) throw codedError('fem.solveFailed', r.error ?? 'not-converged');
    data.modes = r.frequencies.map((f, i) => ({ frequency: r6(f), shape: all(r.modeShapes[i]) }));
    summary = { kind: 'modal', converged: r.ok, frequencies: r.frequencies.map(r6) };
  } else if (study.kind === 'buckling') {
    if (!r.loadFactors?.length) throw codedError('fem.solveFailed', r.error ?? 'not-converged');
    data.modes = r.loadFactors.map((f, i) => ({ factor: r6(f), shape: all(r.bucklingShapes[i]) }));
    summary = { kind: 'buckling', converged: r.ok, loadFactors: r.loadFactors.map(r6), loadFactor: r6(r.loadFactors[0]), appliedForce: (r.appliedForce ?? [0, 0, 0]).map(r6), maxStress: r6(r.maxStress ?? 0) };
  } else {
    const disp = new Float64Array(3 * nn);
    for (let n = 0; n < nn; n++) for (let c = 0; c < 3; c++) disp[3 * n + c] = r.displacement[6 * n + c];
    data.disp = pick(ids, disp, 3);
    data.vm = all(r.nodeStress);
    const yieldOf = study.structure.yield ?? 0;
    data.fos = Array.from(r.nodeStress, (v) => r6(yieldOf > 0 && v > 1e-12 ? Math.min(1e6, yieldOf / v) : 1e6));
    const reaction = [0, 0, 0]; for (const x of r.reactions ?? []) for (let c = 0; c < 3; c++) reaction[c] += x.force[c];
    summary = { kind: 'static', converged: r.ok, maxDisplacement: r6(r.maxDisplacement), maxDisplacementAt: (r.maxDisplacementAt ?? [0, 0, 0]).map(r6), maxStress: r6(r.maxStress), maxStressAt: (r.maxStressAt ?? [0, 0, 0]).map(r6), minSafetyFactor: Number.isFinite(r.minFactorOfSafety) ? r6(r.minFactorOfSafety) : null, reaction: reaction.map(r6), appliedForce: (r.appliedForce ?? [0, 0, 0]).map(r6), beamForces: (r.beamForces ?? []).slice(0, 400).map((b) => ({ element: b.element, N: b.N.map(r6), My: b.My.map(r6), Mz: b.Mz.map(r6) })) };
  }
  summary.materials = study.structure.materials ?? [];
  return { data, summary };
}

/** A pick limited to one kind of node (solid faces) gets its filter back (functions do not cross to the worker). */
const only = (x) => (x.kind ? { ...x, only: (g) => g.kind === x.kind } : x);

/** Solids with shells and beams (static): one bonded model. */
function solveMixed(study, onProgress) {
  if (study.kind !== 'static') throw codedError('fem.solveFailed', 'mixed-static-only');
  const st = study.structure;
  onProgress?.(0.1, 'mesh');
  const beams = st.beams.flatMap((b) => b.points.slice(1).map((p, i) => ({ a: b.points[i], b: p, u: b.u, section: b.section, material: b.material, divisions: Math.max(2, Math.round(Math.hypot(p[0] - b.points[i][0], p[1] - b.points[i][1], p[2] - b.points[i][2]) / Math.max(1e-9, st.size ?? 10))) })));
  const r = mixedStatic({ solids: study.bodies.map((b) => ({ mesh: b.mesh, material: b.material })), solidMesh: { ...study.meshOptions, size: study.bodies[0].meshOptions?.size, resolution: study.bodies[0].meshOptions?.resolution }, shells: st.shells, beams, fixtures: st.mixedFixtures.map(only), loads: st.mixedLoads.map(only) });
  if (!r.ok) throw codedError('fem.solveFailed', r.error ?? 'not-converged');
  onProgress?.(0.9, 'stress');
  const model = r.model;
  const nodes = [], tris = [], lines = [], disp = [], vm = [];
  let base = 0;
  if (model) {
    const bnd = boundaryOf(model);
    nodes.push(...bnd.nodes); tris.push(...bnd.tris);
    disp.push(...pick(bnd.ids, r.displacement.solid, 3));
    const sres = elasticStresses(model, r.displacement.solid, thermalOffset(model, []));
    vm.push(...pick(bnd.ids, sres.vm, 1));
    base = bnd.ids.length;
  }
  r.shellG.forEach((g, k) => {
    const s = g.src, arr = r.displacement.shells[k];
    for (let i = 0; i < g.n; i++) { nodes.push(...g.pos(i).map(r6)); disp.push(r6(arr[6 * i]), r6(arr[6 * i + 1]), r6(arr[6 * i + 2])); vm.push(0); }
    for (let i = 0; i < s.triangles.length; i++) tris.push(base + s.triangles[i]);
    base += g.n;
  });
  r.beamG.forEach((g, k) => {
    const arr = r.displacement.beams[k];
    for (let i = 0; i < g.n; i++) { nodes.push(...g.pos(i).map(r6)); disp.push(r6(arr[6 * i]), r6(arr[6 * i + 1]), r6(arr[6 * i + 2])); vm.push(0); if (i) lines.push(base + i - 1, base + i); }
    base += g.n;
  });
  const mesh = { nodes: base, elements: (model?.ne ?? 0) + tris.length / 3 + lines.length / 2, order: model?.order ?? 1, elementSize: r6(model?.size ?? 0), quality: r6(model?.quality.min ?? 1), bodies: study.bodies.map((b) => b.name), beams: lines.length / 2 };
  const data = { version: 2, kind: 'static', dim: 'mixed', nodes, tris, lines, beamWidth: st.beamWidth ?? 0, mesh, disp, vm, fields: {}, vectors: {} };
  let smax = 0, at = 0; vm.forEach((v, i) => { if (v > smax) { smax = v; at = i; } });
  const summary = { kind: 'static', converged: r.ok, maxDisplacement: r6(r.maxDisplacement), maxDisplacementAt: [0, 0, 0], maxStress: r6(smax), maxStressAt: nodes.slice(3 * at, 3 * at + 3), minSafetyFactor: null, reaction: [0, 0, 0], appliedForce: [0, 0, 0], mixed: true };
  return { data, summary };
}

// ───────────────────────── 2D faces

/** A 2D point in the face's frame → 3D. */
const to3 = (fr, x, y) => [fr.origin[0] + x * fr.ex[0] + y * fr.ey[0], fr.origin[1] + x * fr.ex[1] + y * fr.ey[1], fr.origin[2] + x * fr.ex[2] + y * fr.ey[2]];

function solvePlane(study, onProgress) {
  const pl = study.plane, kind = study.kind;
  onProgress?.(0.05, 'mesh');
  const order = kind === 'flow' || kind === 'transientflow' ? 2 : kind === 'magnetodynamic' ? 1 : pl.order;
  const regions = kind === 'magnetostatic' || kind === 'magnetodynamic' ? pl.magneticRegions ?? [] : [];
  const mesh = mesh2d(pl.loops, { size: pl.size > 0 ? pl.size : null, order, regions, recombine: Boolean(pl.recombine) });
  if (!mesh.ok) throw codedError('fem.meshFailed', mesh.error);
  onProgress?.(0.3, 'solve');
  const fr = pl.frame, nn = mesh.nn, npe = mesh.npe;
  const nodes = [];
  for (let n = 0; n < nn; n++) nodes.push(...to3(fr, mesh.nodes[2 * n], mesh.nodes[2 * n + 1]).map(r6));
  const tris = [];
  for (let e = 0; e < mesh.ne; e++) {
    const q = Array.from(mesh.elements.subarray(npe * e, npe * e + npe));
    if (npe === 6) { const [a, b, c, ab, bc, ca] = q; tris.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca); } else tris.push(q[0], q[1], q[2]);
  }
  const info = { nodes: nn, elements: mesh.ne, order: mesh.order, elementSize: r6(mesh.size), quality: r6(mesh.quality.min), bodies: [pl.name], plane: pl.mode, ...(mesh.recombined ? { recombined: { type: mesh.recombined.type, count: mesh.recombined.count } } : {}) };
  const data = { version: 2, kind, dim: 'plane', nodes, tris, mesh: info, fields: {}, vectors: {}, plane: { mode: pl.mode, frame: fr } };
  const vec3 = (v2) => { const out = []; for (let n = 0; n < nn; n++) { const x = v2[2 * n], y = v2[2 * n + 1]; out.push(r6(x * fr.ex[0] + y * fr.ey[0]), r6(x * fr.ex[1] + y * fr.ey[1]), r6(x * fr.ex[2] + y * fr.ey[2])); } return out; };
  let summary;
  if (kind === 'magnetostatic') {
    const r = magnetostatic2d({ mesh, mur: pl.material.mur ?? 1, currentDensity: pl.currentDensity ?? 0, fixtures: pl.potentialFixtures ?? [], regions });
    if (!r.ok) throw codedError('fem.solveFailed', r.error ?? '');
    data.fields['Magnetic potential'] = all(r.potential);
    data.fields['Magnetic flux density'] = all(r.Bmag);
    data.vectors['Magnetic flux density'] = vec3(r.B);
    summary = { kind, converged: true, maxB: r6(r.maxB), maxBAt: to3(fr, ...r.maxBAt).map(r6), energy: r6(r.energy), currentDensity: pl.currentDensity ?? 0 };
    if (regions.length) summary.regions = regions.map((g, i) => { let n = 0; for (const x of mesh.region) if (x === i) n++; return { name: g.name ?? '', elements: n, currentDensity: g.currentDensity, mur: g.mur, coercivity: g.coercivity }; });
  } else if (kind === 'magnetodynamic') {
    const r = harmonic2d({ mesh, frequency: study.settings.frequency ?? 50, mur: pl.material.mur ?? 1, sigma: pl.material.sigma ?? 0, currentDensity: pl.currentDensity ?? 0, regions, fixtures: pl.potentialFixtures ?? [], thickness: pl.thickness });
    if (!r.ok && !r.B) throw codedError('fem.solveFailed', r.error ?? '');
    data.fields['Magnetic potential'] = all(r.A);
    data.fields['Magnetic flux density'] = all(r.Bmag);
    data.fields['Eddy current density'] = all(r.eddy);
    data.vectors['Magnetic flux density'] = vec3(r.B);
    const f = study.settings.frequency ?? 50;
    summary = { kind, converged: r.ok, maxB: r6(r.maxB), maxBAt: to3(fr, ...r.maxBAt).map(r6), loss: r6(r.loss), frequency: f, skinDepth: Number.isFinite(r.skinDepth) ? r6(r.skinDepth) : null };
    summary.headline = { ko: `최대 자속 밀도 ${r6(r.maxB)} T · 와전류 손실 ${r6(r.loss)} W`, en: `Max flux density ${r6(r.maxB)} T · eddy loss ${r6(r.loss)} W` };
    summary.extraLines = {
      ko: [`주파수 ${f} Hz · 최대 자속 밀도 (진폭) ${r6(r.maxB)} T`, `와전류 손실: ${r6(r.loss)} W (두께 ${pl.thickness} mm) · ${r6(r.lossPerDepth)} W/m`, ...(Number.isFinite(r.skinDepth) ? [`표피 깊이: ${r6(r.skinDepth)} mm`] : [])],
      en: [`Frequency ${f} Hz · max flux density (amplitude) ${r6(r.maxB)} T`, `Eddy-current loss: ${r6(r.loss)} W (thickness ${pl.thickness} mm) · ${r6(r.lossPerDepth)} W/m`, ...(Number.isFinite(r.skinDepth) ? [`Skin depth: ${r6(r.skinDepth)} mm`] : [])],
    };
    if (regions.length) summary.regions = regions.map((g, i) => { let n = 0; for (const x of mesh.region) if (x === i) n++; return { name: g.name ?? '', elements: n, currentDensity: g.currentDensity, mur: g.mur, sigma: g.sigma }; });
  } else if (kind === 'flow' || kind === 'transientflow') {
    const f = pl.flow, s = study.settings, steps = Math.max(1, Math.min(400, s.steps));
    const r = stokes2d({ mesh, viscosity: f.viscosity, density: f.density, velocities: f.velocities, walls: f.walls, pressures: f.pressures, convection: Boolean(s.inertia), ...(kind === 'transientflow' ? { transient: { dt: s.duration / steps, steps, initialVelocity: f.initialVelocity ? [f.initialVelocity[0], f.initialVelocity[1]] : null, initialPressure: f.initialPressure ?? 0 } } : {}) });
    if (!r.velocity?.length) throw codedError('fem.solveFailed', r.error ?? '');
    data.fields.Velocity = all(r.speed); data.fields.Pressure = all(r.pressure); data.vectors.Velocity = vec3(r.velocity);
    summary = { kind, converged: r.ok, maxVelocity: r6(r.maxVelocity), maxVelocityAt: to3(fr, ...(r.maxVelocityAt ?? [0, 0])).map(r6), flowRates: (r.flowRates ?? []).map((x) => ({ name: String(x.tags ?? ''), kind: x.kind, rate: r6(x.rate) })), reynolds: r6(r.reynolds), viscosity: f.viscosity, density: f.density, ...inertiaOf(r) };
    summary.materials = [{ body: pl.name, material: f.name, viscosity: f.viscosity, density: f.density }];
    if (kind === 'transientflow') Object.assign(summary, transientFlowSummary(kind, r, f, s, pl.name), { flowRates: summary.flowRates, maxVelocityAt: summary.maxVelocityAt });
  } else if (kind === 'static' || kind === 'thermomech') {
    const r = planeStudy({ mesh, mode: pl.mode, thickness: pl.thickness, material: pl.material, fixtures: pl.fixtures, loads: pl.loads, gravity: pl.gravity, deltaT: pl.deltaT, omega: pl.omega ?? 0 });
    if (!r.displacement?.length) throw codedError('fem.solveFailed', r.error ?? '');
    data.disp = vec3(r.displacement);
    data.vm = all(r.vonMises);
    // In-plane principal stresses (the out-of-plane stress is the third).
    const p1 = [], p3 = [], fos = [];
    for (let n = 0; n < nn; n++) {
      const sx = r.stress[4 * n], sy = r.stress[4 * n + 1], sz = r.stress[4 * n + 2], txy = r.stress[4 * n + 3];
      const c = (sx + sy) / 2, R = Math.hypot((sx - sy) / 2, txy), list = [c + R, c - R, sz];
      p1.push(r6(Math.max(...list))); p3.push(r6(Math.min(...list)));
      const y = pl.material.yield;
      fos.push(r6(y > 0 && r.vonMises[n] > 1e-12 ? Math.min(1e6, y / r.vonMises[n]) : 1e6));
    }
    data.p1 = p1; data.p3 = p3; data.fos = fos;
    const reaction = [0, 0]; for (const x of r.reactions ?? []) { reaction[0] += x.force[0]; reaction[1] += x.force[1]; }
    const R3 = (v) => [0, 1, 2].map((k) => r6(v[0] * fr.ex[k] + v[1] * fr.ey[k]));
    let fmin = Infinity; for (const v of fos) fmin = Math.min(fmin, v);
    summary = { kind: 'static', converged: r.ok, maxDisplacement: r6(r.maxDisplacement), maxDisplacementAt: to3(fr, ...r.maxDisplacementAt).map(r6), maxStress: r6(r.maxStress), maxStressAt: to3(fr, ...r.maxStressAt).map(r6), minSafetyFactor: pl.material.yield > 0 ? r6(fmin) : null, reaction: R3(reaction), appliedForce: R3(r.appliedForce ?? [0, 0]), plane: pl.mode };
    data.kind = 'static';
  } else throw codedError('fem.solveFailed', 'kind-not-2d');
  summary.materials ??= [{ body: pl.name, material: pl.material.name, E: pl.material.E, nu: pl.material.nu, density: pl.material.density, yield: pl.material.yield }];
  return { data, summary };
}

/** Whether a flow answer included inertia, and its Picard iterations (steady). */
function inertiaOf(r) {
  if (!r.convection) return { inertia: false };
  return { inertia: true, picard: r.picard ?? 0, inertiaLine: { ko: `관성 포함 (나비에–스토크스)${r.picard ? ` · 피카르 반복 ${r.picard}회` : ''}`, en: `Inertia included (Navier–Stokes)${r.picard ? ` · ${r.picard} Picard iterations` : ''}` } };
}

/** The summary of a transient flow: the flow summary plus the time history of the peak speed. */
function transientFlowSummary(kind, r, f, s, body) {
  const h = (r.history ?? []).map((x) => ({ time: r6(x.time), maxVelocity: r6(x.maxVelocity) }));
  const last = h.at(-1);
  return {
    kind: 'flow', converged: r.ok, maxVelocity: r6(r.maxVelocity), maxVelocityAt: (r.maxVelocityAt ?? [0, 0, 0]).map(r6), flowRates: (r.flowRates ?? []).map((x) => ({ name: x.name ?? String(x.tags ?? ''), kind: x.kind, rate: r6(x.rate) })), reynolds: r6(r.reynolds), viscosity: f.viscosity, density: f.density, duration: s.duration, history: h, ...inertiaOf(r),
    materials: [{ body, material: f.name, viscosity: f.viscosity, density: f.density }],
    extraLines: { ko: [`과도 유동: ${s.duration} s, 단계 ${h.length}개 · 마지막 최대 유속 ${last?.maxVelocity ?? 0} mm/s`], en: [`Transient flow: ${s.duration} s, ${h.length} steps · last peak speed ${last?.maxVelocity ?? 0} mm/s`] },
  };
}

// ───────────────────────── mesh only: quality and exchange data

/** The tetrahedral model of a study's solid bodies (no solving); throws fem.noMesh / fem.meshFailed. */
export function meshStudy(study, { onProgress = null } = {}) {
  if (!study.bodies?.length) throw codedError('fem.noMesh');
  const model = buildModel(solidBodies(study), study.meshOptions, onProgress);
  if (!model.ok) throw codedError('fem.meshFailed', model.error);
  return model;
}

/**
 * A model as mesh exchange data (cad/fem/meshio.js): its tetrahedra, a node and an element group per body and per
 * named face group ([{ name, faces: [{ body, faceId }] }] → the face nodes).
 */
export function modelMeshData(model, faceGroups = []) {
  const npe = model.npe;
  // A recombined mesh is written as its hexahedra (the tetrahedra are only the solvers' split of them).
  const rec = model.recombined;
  const cells = rec ? [{ type: rec.type, conn: Int32Array.from(rec.cells) }] : [{ type: npe === 10 ? 'tet10' : 'tet4', conn: Int32Array.from(model.elements.subarray ? model.elements.subarray(0, npe * model.ne) : model.elements.slice(0, npe * model.ne)) }];
  const cellNodes = rec ? (rec.type === 'hex20' ? 20 : 8) : npe, cellCount = cells[0].conn.length / cellNodes;
  const bodyOfCell = (e) => (rec ? model.nodeBody[rec.cells[cellNodes * e]] : model.elemBody?.[e] ?? 0);
  const groups = [];
  const safe = (s) => String(s ?? '').replace(/[^A-Za-z0-9_.-]+/g, '_') || 'group';
  model.bodies.forEach((b, i) => {
    const nodes = [], elems = [];
    for (let n = 0; n < model.nn; n++) if (model.nodeBody[n] === i) nodes.push(n);
    if (model.elemBody || rec) { for (let e = 0; e < cellCount; e++) if (bodyOfCell(e) === i) elems.push(e); }
    groups.push({ name: safe(b.name ?? `body${i + 1}`), kind: 'node', ids: Int32Array.from(nodes) });
    if (elems.length) groups.push({ name: `${safe(b.name ?? `body${i + 1}`)}_elements`, kind: 'element', ids: Int32Array.from(elems) });
  });
  const npf = model.faces.npf;
  for (const g of faceGroups) {
    const set = new Set();
    for (const ref of g.faces ?? []) for (const f of selectFaces(model, ref)) for (let k = 0; k < npf; k++) set.add(model.faces.nodes[npf * f + k]);
    if (set.size) groups.push({ name: safe(g.name), kind: 'node', ids: Int32Array.from([...set].sort((a, b) => a - b)) });
  }
  return { nodes: Float64Array.from(model.nodes.subarray ? model.nodes.subarray(0, 3 * model.nn) : model.nodes.slice(0, 3 * model.nn)), cells, groups, pointData: {} };
}

const FIELD_NAME = (s) => String(s).replace(/[^A-Za-z0-9_]+/g, '_');

/**
 * A result as mesh exchange data with its fields as point data: the corner-node tetrahedra of a solid (when kept),
 * else the display triangles and beam lines.
 */
export function resultMeshData(data) {
  const vol = data.volume;
  if (vol?.tets?.length) {
    const pointData = {};
    for (const [name, f] of Object.entries(vol.fields ?? {})) pointData[FIELD_NAME(name)] = { components: f.d, values: Float64Array.from(f.values) };
    (vol.modes ?? []).forEach((m, k) => { pointData[`Mode_${k + 1}`] = { components: 3, values: Float64Array.from(m) }; });
    (vol.frameT ?? []).forEach((T, k) => { pointData[`Temperature_step_${k + 1}`] = { components: 1, values: Float64Array.from(T) }; });
    return { nodes: Float64Array.from(vol.nodes), cells: [{ type: 'tet4', conn: Int32Array.from(vol.tets) }], groups: [], pointData };
  }
  const cells = [];
  if (data.tris?.length) cells.push({ type: 'tri3', conn: Int32Array.from(data.tris) });
  if (data.lines?.length) cells.push({ type: 'line2', conn: Int32Array.from(data.lines) });
  const pointData = {};
  const put = (name, values, d) => { if (values?.length) pointData[FIELD_NAME(name)] = { components: d, values: Float64Array.from(values) }; };
  put('Displacement', data.disp, 3);
  for (const [k, name] of [['vm', 'von_Mises_stress'], ['p1', 'Max_principal_stress'], ['p3', 'Min_principal_stress'], ['fos', 'Safety_factor'], ['T', 'Temperature']]) put(name, data[k], 1);
  for (const [name, v] of Object.entries(data.fields ?? {})) put(name, v, 1);
  for (const [name, v] of Object.entries(data.vectors ?? {})) put(`${name}_vector`, v, 3);
  (data.modes ?? []).forEach((m, k) => put(`Mode_${k + 1}`, m.shape, 3));
  return { nodes: Float64Array.from(data.nodes), cells, groups: [], pointData };
}
