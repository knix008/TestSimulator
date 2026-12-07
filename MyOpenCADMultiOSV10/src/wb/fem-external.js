// External solver decks of an analysis (fem-gaps.js): the analysis meshed and its conditions resolved to nodes as
// deck data (cad/fem/decks.js), the deck files of each format, and the answers read back as mesh exchange data
// that the FEM workbench imports as a result. Running the program is the desktop shell's job (src-tauri solver.rs);
// nothing here touches files or processes.
import { gatherStudy, ANALYSIS_KINDS, refsOf } from './fem-solve.js';
import { meshStudy, edgeForce } from './fem-run.js';
import { fixtureData, loadVector, selectFaces, faceStats } from '../cad/fem/model.js';
import { writeStructuralDeck, readFrd, writeBulkDeck, readF06, readF06Frequencies, writeCompactDecks, readCompactDisplacements, writeMeshFiles, writeCase, DECK_KINDS } from '../cad/fem/decks.js';
import { readVtu } from '../cad/fem/meshio.js';
import { regionTest, selectNodes, selectElements } from '../cad/fem/gaps.js';

export { DECK_KINDS };

/** Deck formats: the file kind of each and its words. */
export const DECK_FORMATS = ['Structural deck (.inp)', 'Bulk data deck (.bdf)', 'Compact text decks', 'Multiphysics case (.sif)'];
export const FORMAT_KEYS = { 'Structural deck (.inp)': 'inp', 'Bulk data deck (.bdf)': 'bdf', 'Compact text decks': 'z88', 'Multiphysics case (.sif)': 'sif' };
export const FORMAT_LABELS = {
  'Structural deck (.inp)': { ko: '구조 입력 데크 (.inp)', en: 'Structural deck (.inp)' },
  'Bulk data deck (.bdf)': { ko: '벌크 데이터 데크 (.bdf)', en: 'Bulk data deck (.bdf)' },
  'Compact text decks': { ko: '간결 텍스트 데크 (.txt)', en: 'Compact text decks (.txt)' },
  'Multiphysics case (.sif)': { ko: '다중 물리 케이스 (.sif + 메시 파일)', en: 'Multiphysics case (.sif + mesh files)' },
};

/** What each format can solve (study kinds). */
export const FORMAT_KINDS = {
  inp: ['static', 'nonlinear', 'modal', 'buckling', 'thermal'],
  bdf: ['static', 'modal'],
  z88: ['static'],
  sif: ['static', 'nonlinear', 'thermal', 'transient', 'thermomech', 'electrostatic', 'current', 'electricforce', 'flow', 'transientflow', 'magnetostatic3d', 'magnetodynamic', 'magnetodynamic3d', 'modal'],
};

const DECK_ANALYSIS = { static: 'static', nonlinear: 'nonlinear', modal: 'frequency', buckling: 'buckling', thermal: 'thermal', transient: 'thermal', thermomech: 'static' };

/** The equations of a multiphysics case for a study kind. */
export function caseEquations(kind, { flux = false } = {}) {
  const eq = {
    static: ['elasticity'], nonlinear: ['elasticity'], modal: ['elasticity'], buckling: ['elasticity'], harmonic: ['elasticity'], thermal: ['heat'], transient: ['heat'],
    thermomech: ['heat', 'elasticity'], electrostatic: ['electrostatic'], current: ['electrostatic'], electricforce: ['electrostatic', 'electricforce'],
    flow: ['flow'], transientflow: ['flow'], magnetostatic3d: ['magnetodynamic'], magnetodynamic: ['magnetodynamic'], magnetodynamic3d: ['magnetodynamic'],
  }[kind] ?? ['elasticity'];
  return flux && !eq.includes('flux') ? [...eq, 'flux'] : eq;
}

/** The forces of `force` loads spread over their faces by area (as fem-run.js does). */
function forceLoads(model, load) {
  const stats = load.faces.map((f) => faceStats(model, selectFaces(model, f)));
  const area = stats.reduce((s, st) => s + st.area, 0);
  if (!(area > 0)) return [];
  const t = load.force.map((x) => (x * (load.share ?? 1)) / area);
  return load.faces.map((f) => ({ ...f, traction: t }));
}

const faceNodes = (model, faces) => {
  const npf = model.faces.npf, out = new Set();
  for (const f of faces) for (let k = 0; k < npf; k++) out.add(model.faces.nodes[npf * f + k]);
  return [...out];
};

/** The node and element sets of an analysis (fem.nodeSet / fem.elementSet, fem.meshGroup) on a model. */
export function setsOf(doc, analysis, study, model) {
  const a = doc.get(analysis);
  const members = (a?.props.Group ?? []).map((n) => doc.get(n)).filter(Boolean);
  const nodes = model.nodes, npe = model.npe, elements = model.elements;
  const sets = [], erase = new Set();
  for (const o of members) {
    if (o.type === 'fem.nodeSet' || o.type === 'fem.elementSet') {
      const test = regionTest(regionOf(o.props));
      if (o.type === 'fem.nodeSet') sets.push({ name: o.label, kind: 'node', ids: selectNodes(nodes.subarray ? nodes.subarray(0, 3 * model.nn) : nodes, test) });
      else {
        const ids = selectElements(nodes, elements.subarray ? elements.subarray(0, npe * model.ne) : elements, npe, test);
        if (o.props.Erase) for (const e of ids) erase.add(e); else sets.push({ name: o.label, kind: 'element', ids });
      }
    } else if (o.type === 'fem.meshGroup') {
      const faces = [];
      for (const r of refsOf(o.props.References)) {
        const body = study.sources.indexOf(r.obj), m = /^Face(\d+)$/.exec(r.sub ?? '');
        if (body >= 0 && m) faces.push(...selectFaces(model, { body, faceId: Number(m[1]) - 1 }));
      }
      if (faces.length) sets.push({ name: o.props.GroupName || o.label, kind: 'node', ids: faceNodes(model, faces).sort((x, y) => x - y) });
    }
  }
  return { sets, erase };
}

/** The region definition of a set or function object's props. */
export function regionOf(p) {
  return { mode: p.Mode ?? 'Box', min: p.BoxMin, max: p.BoxMax, center: p.Center, radius: p.Radius, points: p.Points ?? [], direction: p.Direction };
}

/**
 * Deck data of a gathered study on its tetrahedral model (see cad/fem/decks.js), with the warnings of what a deck
 * cannot carry. sets / erase: from setsOf.
 */
export function deckData(study, model, { sets = [], erase = new Set(), title = 'analysis', kind = study.kind } = {}) {
  const warnings = [];
  const nn = model.nn, npe = model.npe;
  const keep = [];
  for (let e = 0; e < model.ne; e++) if (!erase.has(e)) keep.push(e);
  const elements = new Int32Array(keep.length * npe), elemBody = new Int32Array(keep.length);
  keep.forEach((e, i) => { for (let a = 0; a < npe; a++) elements[npe * i + a] = model.elements[npe * e + a]; elemBody[i] = model.elemBody?.[e] ?? 0; });
  const renumber = new Map(keep.map((e, i) => [e, i]));
  const outSets = sets.map((s) => (s.kind === 'element' ? { ...s, ids: s.ids.filter((e) => renumber.has(e)).map((e) => renumber.get(e)) } : s));
  // Supports and loads, the way the built-in solver takes them.
  const fx = fixtureData(model, (study.fixtures ?? []).filter((f) => f.type !== 'elastic'));
  if (fx.frames?.size) warnings.push({ code: 'deck.frames', detail: String(fx.frames.size) });
  if ((study.fixtures ?? []).some((f) => f.type === 'elastic')) warnings.push({ code: 'deck.springs' });
  const loads = (study.loads ?? []).flatMap((l) => (l.kind === 'force' ? forceLoads(model, l) : [l]));
  if (study.centrifugal) loads.push({ centrifugal: study.centrifugal });
  const forces = loadVector(model, loads, study.gravity);
  for (const el of study.edgeLoads ?? []) edgeForce(model, el, forces);
  const temperatures = new Map();
  for (const t of study.temperatures ?? []) for (const n of faceNodes(model, selectFaces(model, { body: t.body, faceId: t.faceId }))) temperatures.set(n, t.value);
  const heat = new Float64Array(nn);
  for (const fl of study.fluxes ?? []) {
    const nodes = faceNodes(model, fl.faces.flatMap((f) => selectFaces(model, f)));
    for (const n of nodes) heat[n] += (Number(fl.power) || 0) / Math.max(1, nodes.length);
  }
  // One boundary per CAD face of each body (the multiphysics mesh files).
  const boundaries = [], key = new Map(), npf = model.faces.npf;
  for (let f = 0; f < model.faces.nf; f++) {
    const k = `${model.faces.body[f]}:${model.faces.faceId[f]}`;
    let b = key.get(k);
    if (b == null) { b = boundaries.length; key.set(k, b); boundaries.push({ id: b + 1, name: `body${model.faces.body[f] + 1}_face${model.faces.faceId[f] + 1}`, faces: [] }); }
    const nodes = []; for (let q = 0; q < Math.min(npf, npe === 10 ? 6 : 3); q++) nodes.push(model.faces.nodes[npf * f + q]);
    const el = renumber.get(model.faces.elem?.[f] ?? 0);
    if (el != null) boundaries[b].faces.push({ nodes, elem: el });
  }
  // Heat flux (W spread over the faces' area) and convection, per element face of those CAD faces.
  const faceLoads = [];
  const facesAt = (body, faceId) => boundaries[key.get(`${body}:${faceId}`)]?.faces ?? [];
  for (const fl of study.fluxes ?? []) {
    const A = fl.faces.reduce((sum, f) => sum + faceStats(model, selectFaces(model, f)).area, 0);
    if (A > 0) for (const f of fl.faces) for (const x of facesAt(f.body, f.faceId)) faceLoads.push({ elem: x.elem, corners: x.nodes.slice(0, 3), flux: (Number(fl.power) || 0) / A });
  }
  for (const c of study.convections ?? []) for (const x of facesAt(c.body, c.faceId)) faceLoads.push({ elem: x.elem, corners: x.nodes.slice(0, 3), h: Number(c.h) || 0, ambient: Number(c.ambient) || 0 });
  const bodies = (study.bodies ?? []).map((b) => {
    const m = b.material ?? {};
    return { name: b.name, material: { name: m.name, E: m.E, nu: m.nu, density: m.density, conductivity: m.k, specificHeat: m.cp, expansion: m.alpha, eps: m.eps, sigma: m.sigma, mur: m.mur, yield: m.yield, curve: m.curve, hyperelastic: m.hyperelastic, ...(kind === 'flow' || kind === 'transientflow' ? { viscosity: study.flow?.viscosity, density: study.flow?.density } : {}) } };
  });
  return {
    d: { nodes: model.nodes.subarray ? model.nodes.subarray(0, 3 * nn) : model.nodes.slice(0, 3 * nn), npe, elements, elemBody, bodies, fixed: fx.fixed, value: fx.value, forces, temperatures, heat, faceLoads, sets: outSets, analysis: DECK_ANALYSIS[kind] ?? 'static', modes: study.settings?.modes ?? 6, title, boundaries },
    boundaryOf: (body, faceId) => (key.has(`${body}:${faceId}`) ? key.get(`${body}:${faceId}`) + 1 : null),
    warnings,
  };
}

const K = (c) => c + 273.15;

/** The boundary conditions and initial conditions of a multiphysics case from a study. */
export function caseConditions(study, model, boundaryOf, kind = study.kind) {
  const conditions = [], warnings = [];
  const ids = (list) => [...new Set(list.map((f) => boundaryOf(f.body, f.faceId)).filter((x) => x != null))];
  const areaOf = (faces) => faces.reduce((s, f) => s + faceStats(model, selectFaces(model, f)).area, 0) * 1e-6;
  const add = (name, faces, lines) => { const b = ids(faces); if (b.length && lines.length) conditions.push({ name, boundaries: b, lines }); };
  const thermalKind = ['thermal', 'transient', 'thermomech'].includes(kind), electric = ['electrostatic', 'current', 'electricforce'].includes(kind);
  const flowKind = kind === 'flow' || kind === 'transientflow', magnetic = kind === 'magnetostatic3d' || kind === 'magnetodynamic' || kind === 'magnetodynamic3d';
  if (!thermalKind && !electric && !flowKind && !magnetic || kind === 'thermomech') {
    for (const f of study.fixtures ?? []) {
      if (f.type === 'fixed') add(f.name, [f], ['Displacement 1 = 0', 'Displacement 2 = 0', 'Displacement 3 = 0']);
      else if (f.type === 'roller') add(f.name, [f], ['Normal-Tangential Displacement = True', 'Displacement 1 = 0']);
      else if (f.type === 'displacement') add(f.name, [f], (f.value ?? []).map((v, c) => (v == null ? null : `Displacement ${c + 1} = ${Number(v) * 1e-3}`)).filter(Boolean));
      else warnings.push({ code: 'deck.fixture', detail: `${f.name}: ${f.type}` });
    }
    for (const l of study.loads ?? []) {
      if (l.kind === 'force') { const A = areaOf(l.faces); if (A > 0) add(l.name, l.faces, l.force.map((v, c) => `Force ${c + 1} = ${((v * (l.share ?? 1)) / A)}`)); }
      else if (l.pressure != null) add(l.name, [l], [`Normal Force = ${-(Number(l.pressure) || 0) * 1e6}`]);
      else warnings.push({ code: 'deck.load', detail: l.name ?? '' });
    }
  }
  if (thermalKind) {
    for (const t of study.temperatures ?? []) add(t.name, [t], [`Temperature = ${K(t.value)}`]);
    for (const c of study.convections ?? []) add(c.name, [c], [`Heat Transfer Coefficient = ${c.h}`, `External Temperature = ${K(c.ambient)}`]);
    for (const fl of study.fluxes ?? []) { const A = areaOf(fl.faces); if (A > 0) add(fl.name, fl.faces, [`Heat Flux = ${fl.power / A}`]); }
  }
  if (electric) {
    for (const p of study.potentials ?? []) add(p.name, [p], [`Potential = ${p.value}`, ...(kind === 'electricforce' ? ['Calculate Electric Force = True'] : [])]);
    for (const q of study.charges ?? []) { const A = areaOf([q]); if (A > 0) add(q.name, [q], [kind === 'current' ? `Current Density BC = Logical True` : `Surface Charge Density = ${q.value / A}`, ...(kind === 'current' ? [`Current Density = ${q.value / A}`] : [])]); }
  }
  if (flowKind) {
    const f = study.flow ?? {};
    for (const v of f.velocities ?? []) add(v.name, [v], (v.value ?? []).map((x, c) => (x == null ? null : `Velocity ${c + 1} = ${Number(x) * 1e-3}`)).filter(Boolean));
    for (const w of f.walls ?? []) add(w.name, [w], ['Noslip wall BC = True']);
    for (const p of f.pressures ?? []) add(p.name, [p], [`External Pressure = ${p.value}`]);
  }
  if (magnetic) for (const m of study.magneticFixtures ?? []) add(m.name ?? 'A = 0', [m], ['AV {e} = Real 0', 'AV = Real 0']);
  const initial = [];
  if (kind === 'transientflow' && (study.flow?.initialVelocity || study.flow?.initialPressure)) {
    const v = study.flow.initialVelocity ?? [0, 0, 0];
    initial.push({ lines: [...v.map((x, c) => `Velocity ${c + 1} = ${Number(x) * 1e-3}`), `Pressure = ${Number(study.flow.initialPressure) || 0}`] });
  }
  if ((kind === 'transient' || kind === 'thermomech') && study.initialTemperature != null) initial.push({ lines: [`Temperature = ${K(study.initialTemperature)}`] });
  return { conditions, initial, warnings };
}

/**
 * The deck files of an analysis in a format: { files: { name: text }, deck (deck data), warnings, kind }. The study
 * kind comes from the analysis's solver unless `kind` names another; equations (multiphysics case) by kind unless
 * given.
 */
export function writeDecks(doc, analysis, R, { format = 'inp', kind = null, equations = null, flux = false, title = null, frequency = 0 } = {}) {
  const study = gatherStudy(doc, analysis, (n) => doc.results.get(n)?.shape ?? null, R);
  if (study.plane || !study.bodies?.length) throw Object.assign(new Error('deck.solidOnly'), { code: 'deck.solidOnly' });
  const k = kind ?? study.kind;
  const model = meshStudy(study);
  const { sets, erase } = setsOf(doc, analysis, study, model);
  const label = title ?? doc.get(analysis)?.label ?? 'analysis';
  const { d, boundaryOf, warnings } = deckData(study, model, { sets, erase, title: label, kind: k });
  if (!FORMAT_KINDS[format]?.includes(k)) warnings.push({ code: 'deck.kind', detail: `${format}: ${k}` });
  let files;
  if (format === 'inp') files = { [DECK_KINDS.inp.input]: writeStructuralDeck(d) };
  else if (format === 'bdf') files = { [DECK_KINDS.bdf.input]: writeBulkDeck(d) };
  else if (format === 'z88') files = writeCompactDecks(d);
  else {
    const c = caseConditions(study, model, boundaryOf, k);
    warnings.push(...c.warnings);
    const eqs = equations?.length ? equations : caseEquations(k, { flux });
    const transient = k === 'transient' || k === 'transientflow' ? { dt: study.settings.duration / study.settings.steps, steps: study.settings.steps } : null;
    files = { ...writeMeshFiles(d), [DECK_KINDS.sif.input]: writeCase({ title: label, equations: eqs, bodies: d.bodies, conditions: c.conditions, initial: c.initial, transient, eps0: Number(study.eps0) > 0 ? Number(study.eps0) : 8.8541878128e-12, frequency: Number(frequency) || Number(study.settings?.frequency) || 0 }) };
  }
  return { files, deck: d, warnings: [...(study.warnings ?? []), ...warnings], kind: k, nodes: model.nn, elements: d.elements.length / d.npe };
}

/**
 * The multiphysics case is written in SI units (coordinates scaled by 0.001, temperatures in kelvin), so its answer
 * comes back in them: mm, °C, MPa, mm/s and V/mm again, under the names the built-in results use.
 */
const CASE_FIELDS = {
  displacement: ['Displacement', (v) => v * 1e3], temperature: ['Temperature', (v) => v - 273.15], vonmises: ['von Mises stress', (v) => v * 1e-6],
  velocity: ['Velocity', (v) => v * 1e3], pressure: ['Pressure', (v) => v], potential: ['Electric potential', (v) => v],
  'electric field': ['Electric field', (v) => v * 1e-3], 'magnetic flux density': ['Magnetic flux density', (v) => v], 'magnetic flux density e': ['Magnetic flux density', (v) => v],
};
export function fromCaseUnits(mesh) {
  const nodes = Float64Array.from(mesh.nodes, (x) => x * 1e3);
  const pointData = {};
  for (const [name, f] of Object.entries(mesh.pointData ?? {})) {
    const m = CASE_FIELDS[name.toLowerCase()];
    if (!m) { pointData[name] = f; continue; }
    if (pointData[m[0]]) continue;
    pointData[m[0]] = { components: f.components, values: Float64Array.from(f.values, m[1]) };
  }
  return { ...mesh, nodes, pointData };
}

/** A kind name ('Static' …) of the solver enum → study kind, or null for "from the solver". */
export const kindOf = (analysisType) => ANALYSIS_KINDS[analysisType] ?? null;

/**
 * Mesh exchange data of a solver's answer files [{ name, text }] for a format (deck: the deck data written, for
 * the formats whose answers carry only node numbers). Null when no answer file is there.
 */
export function readAnswer(format, files, deck) {
  // A transient case writes one file per step: the last one is the answer.
  const all = files.filter((f) => DECK_KINDS[format]?.answer.test(f.name) && f.text != null);
  const pick = format === 'sif' ? all.sort((x, y) => x.name.localeCompare(y.name, 'en', { numeric: true })).at(-1) : all[0];
  if (!pick) return null;
  if (format === 'inp') { const mesh = readFrd(pick.text); return { name: pick.name, mesh, ...(mesh.frequencies ? { frequencies: mesh.frequencies } : {}) }; }
  if (format === 'sif') return { name: pick.name, mesh: fromCaseUnits(readVtu(pick.text)) };
  const table = format === 'bdf' ? readF06(pick.text) : readCompactDisplacements(pick.text);
  if (!deck) throw Object.assign(new Error('deck.noDeck'), { code: 'deck.noDeck' });
  const nn = deck.nodes.length / 3, values = new Float64Array(3 * nn);
  let found = 0;
  for (const [id, v] of table) { const n = id - 1; if (n < 0 || n >= nn) continue; values[3 * n] = v[0]; values[3 * n + 1] = v[1]; values[3 * n + 2] = v[2]; found++; }
  if (!found) return null;
  const frequencies = format === 'bdf' ? readF06Frequencies(pick.text) : [];
  return { name: pick.name, ...(frequencies.length ? { frequencies } : {}), mesh: { nodes: Float64Array.from(deck.nodes), cells: [{ type: deck.npe === 10 ? 'tet10' : 'tet4', conn: Int32Array.from(deck.elements) }], groups: [], pointData: { Displacement: { components: 3, values } } } };
}
