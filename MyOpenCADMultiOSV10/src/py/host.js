// Python scripting, the program's side: every call a Python script makes on the document (App, Gui, Part,
// Sketcher, Mesh, Spreadsheet …) arrives here as { op, args } and is answered with plain JSON. The Python
// modules (src/py/python/*.py) run in a worker with Pyodide; the bridge carries their calls to this host on
// the main thread. No DOM and no Pyodide here: the unit tests drive it directly (test/unit/python-host.test.js).
//
// Values that are not plain JSON travel tagged:
//   { $q: [value, unit] }  a quantity (lengths in mm, angles in degrees)
//   { $v: [x, y, z] }      a vector
//   { $p: { base, axis, angle } }   a placement (angle in degrees)
//   { $o: [doc, name] }    a document object
//   { $s: id, t: type }    a shape held here (Part.Shape on the Python side)
//   { $m: { vertices, triangles } }  a mesh (flat number lists)
//
// env (what the host needs from the program; the app and the tests each give one):
//   kernel() → replicad (async)        documents() → [CadDocument]      activeDoc() → CadDocument | null
//   newDocument(name) → doc            openDocument(path) → doc         closeDocument(doc)
//   setActiveDocument(doc)             saveDocument(doc, path) → path   recompute(doc) → { built, errors }
//   selection() → [{ obj, sub, point }] of the active document          select(list)
//   view(action, args) (iso, top, fit, saveImage …)                     runCommand(id)   commandIds() → [ids]
//   print(text, kind)                  readFile(path, binary) → text | bytes          writeFile(path, data) → path
//   defineCommand(spec) · defineWorkbench(spec) (Gui.addCommand / Gui.addWorkbench)    refresh(doc) (redraw)
import { TYPES, typeOf, propDef, VIEW_PROPS, NUMBER_KINDS, cloneValue } from '../core/types.js';
import { normalizePlacement, placementFromFrame, placeShape, frameOf, vnorm, vlen, vsub, vadd, vscale } from '../core/placement.js';
import { parseQuantity } from '../core/units.js';
import { CadDocument } from '../core/document.js';
import { brepText, shapeFromBrepText, polygonFace, revolveFace, prism, makeCone, refine, isValidShape, compound } from '../core/geom.js';
import { subShapes } from '../cad/kernel.js';
import { addLine, addCircle, addArc, addConstraint, addRelation, solveSketch, analyse, cloneSketch, createSketchGeometry, byId, ORIGIN, removeEntities, DIMENSIONS } from '../cad/sketch.js';
import { setCell, setAlias, sheetValue } from '../wb/spreadsheet.js';
import { plotCall, chartSvgOf } from '../wb/plot-lib.js';
import { packMesh, unpackMesh, meshVolume, meshArea, shapeToMesh } from '../wb/mesh-kit.js';
import { resolveTypeName, scriptTypeName, typeTable } from './typemap.js';
import { exporterFor, importerFor } from '../io/formats.js';
import '../io/index.js'; // every reader and writer registers itself
import { svgToPng } from '../ui/plot-view.js';

/** A script error with a message the Python side raises as its own exception type. */
export class HostError extends Error {
  constructor(message, kind = 'RuntimeError') { super(message); this.kind = kind; }
}
const fail = (message, kind) => { throw new HostError(message, kind); };

const SHAPE_TYPES = { Solid: 'Solid', CompSolid: 'CompSolid', Shell: 'Shell', Face: 'Face', Wire: 'Wire', Edge: 'Edge', Vertex: 'Vertex', Compound: 'Compound' };
export const shapeType = (shape) => SHAPE_TYPES[shape?.constructor?.name] ?? 'Shape';

/** A boolean's result: a compound that holds one solid and nothing else is that solid. */
function single(shape) {
  if (shapeType(shape) !== 'Compound') return shape;
  try {
    const solids = shape.solids ?? [];
    if (solids.length === 1 && solids[0].faces.length === shape.faces.length) return solids[0];
  } catch { /* keep the compound */ }
  return shape;
}

const num = (v, kind = 'length') => {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && Array.isArray(v.$q)) return Number(v.$q[0]);
  if (typeof v === 'string') { const n = parseQuantity(v, kind); if (Number.isFinite(n)) return n; }
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`not a number: ${JSON.stringify(v)}`, 'ValueError');
  return n;
};
const vec = (v, fallback = [0, 0, 0]) => {
  if (v == null) return [...fallback];
  if (Array.isArray(v?.$v)) return v.$v.map(Number);
  if (Array.isArray(v)) return [0, 1, 2].map((i) => Number(v[i] ?? 0));
  fail(`not a vector: ${JSON.stringify(v)}`, 'TypeError');
  return null;
};
const toHex = (c) => {
  if (typeof c === 'string') return /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : fail(`not a colour: ${c}`, 'ValueError');
  if (Array.isArray(c)) {
    const big = c.slice(0, 3).some((x) => Number(x) > 1);
    return `#${c.slice(0, 3).map((x) => Math.round(Math.min(255, Math.max(0, Number(x) * (big ? 1 : 255)))).toString(16).padStart(2, '0')).join('')}`;
  }
  return fail(`not a colour: ${JSON.stringify(c)}`, 'ValueError');
};
const fromHex = (hex) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex ?? '')); return m ? [1, 2, 3].map((i) => Math.round((parseInt(m[i], 16) / 255) * 1e4) / 1e4) : [0.8, 0.8, 0.8]; };

/** A placement from a point and a direction (Part.makeBox(…, pnt, dir) style). */
function frameAt(pnt, dir) {
  const p = vec(pnt); const d = vec(dir, [0, 0, 1]);
  if (vlen(vsub(p, [0, 0, 0])) < 1e-15 && vlen(vsub(vnorm(d), [0, 0, 1])) < 1e-12) return null;
  return placementFromFrame({ origin: p, normal: vnorm(d) });
}

/** Sketch geometry list: what scripts number 0, 1, 2 … (curves and the points that stand alone). */
export function geometryList(sketch) {
  const used = new Set();
  for (const e of sketch.entities) for (const k of ['p1', 'p2', 'c', 'pc']) if (e[k]) used.add(e[k]);
  for (const e of sketch.entities) for (const id of e.pts ?? []) used.add(id);
  return sketch.entities.filter((e) => (e.type === 'point' ? !e.origin && e.id !== ORIGIN && !used.has(e.id) : true));
}

/** The point of geometry `g` at position `pos` (1 start, 2 end, 3 centre); the axes -1 (horizontal) and -2 (vertical) give the origin. */
function pointOf(sketch, list, g, pos) {
  if (g === -1 || g === -2) return ORIGIN;
  const e = list[g] ?? fail(`no geometry ${g}`, 'IndexError');
  if (e.type === 'point') return e.id;
  if (pos === 3) return e.c ?? fail(`geometry ${g} has no centre`, 'ValueError');
  if (pos === 1) return e.p1 ?? e.c ?? fail(`geometry ${g} has no start point`, 'ValueError');
  if (pos === 2) return e.p2 ?? fail(`geometry ${g} has no end point`, 'ValueError');
  return fail(`bad point position ${pos}`, 'ValueError');
}

const DEG = 180 / Math.PI;

/** Adds one script geometry ({ type: line|circle|arc|point … }) to sketch geometry `g` (the recorder replays it too). */
export function addSketchGeometry(g, geo) {
  const construction = Boolean(geo.construction);
  if (geo.type === 'line') return addLine(g, geo.p1[0], geo.p1[1], geo.p2[0], geo.p2[1], { construction });
  if (geo.type === 'circle') return addCircle(g, geo.center[0], geo.center[1], num(geo.radius), { construction });
  if (geo.type === 'arc') return addArc(g, geo.center[0], geo.center[1], num(geo.radius), Number(geo.a0), Number(geo.a1), { construction });
  if (geo.type === 'point') { const p = { id: `p${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`, type: 'point', x: geo.p[0], y: geo.p[1] }; g.entities.push(p); return p; }
  return fail(`the sketch takes LineSegment, Circle, ArcOfCircle and Point, not ${geo.type}`, 'TypeError');
}

/** A script constraint (type and the numbers after it) as the sketch's own relation or dimension. */
export function sketchConstraint(g, type, a) {
  const list = geometryList(g);
  const ent = (i) => (i === -1 || i === -2 ? null : list[i] ?? fail(`no geometry ${i}`, 'IndexError'));
  const value = (x, kind = 'length') => num(x, kind);
  const ints = a.filter((x) => typeof x === 'number' && Number.isInteger(x));
  switch (type) {
    case 'Coincident': return addConstraint(g, { type: 'coincident', a: pointOf(g, list, a[0], a[1]), b: pointOf(g, list, a[2], a[3]) });
    case 'Horizontal': case 'Vertical': {
      const t = type.toLowerCase();
      if (a.length >= 4) return addConstraint(g, { type: t, a: pointOf(g, list, a[0], a[1]), b: pointOf(g, list, a[2], a[3]) });
      const e = ent(a[0]);
      if (e?.type !== 'line') fail(`${type} needs a line`, 'TypeError');
      return addConstraint(g, { type: t, a: e.id });
    }
    case 'Parallel': case 'Perpendicular': case 'Equal': case 'Tangent': case 'Concentric': case 'Coradial': case 'Collinear': {
      if (type === 'Tangent' && a.length >= 4) return addConstraint(g, { type: 'coincident', a: pointOf(g, list, a[0], a[1]), b: pointOf(g, list, a[2], a[3]) }) && addRelation(g, 'tangent', [ent(a[0]).id, ent(a[2]).id]);
      return addRelation(g, type.toLowerCase(), [ent(a[0]).id, ent(a[1]).id]);
    }
    case 'PointOnObject': {
      const p = pointOf(g, list, a[0], a[1]);
      if (a[2] === -1) return addConstraint(g, { type: 'horizontal', a: ORIGIN, b: p });
      if (a[2] === -2) return addConstraint(g, { type: 'vertical', a: ORIGIN, b: p });
      return addRelation(g, 'coincident', [p, ent(a[2]).id]);
    }
    case 'Symmetric': return addConstraint(g, { type: 'symmetric', a: pointOf(g, list, a[0], a[1]), b: pointOf(g, list, a[2], a[3]), c: ent(a[4]).id });
    case 'Fixed': case 'Block': case 'Lock': {
      const pts = a.length >= 2 ? [pointOf(g, list, a[0], a[1])] : (() => { const e = ent(a[0]); return e.type === 'point' ? [e.id] : [e.p1, e.p2, e.c].filter(Boolean); })();
      let last = null;
      for (const id of pts) { const p = byId(g, id); last = addConstraint(g, { type: 'fix', a: id, x: p.x, y: p.y }); }
      return last;
    }
    case 'Radius': return addConstraint(g, { type: 'radius', a: ent(a[0]).id, value: value(a[1]) });
    case 'Diameter': return addConstraint(g, { type: 'diameter', a: ent(a[0]).id, value: value(a[1]) });
    case 'Distance': {
      if (ints.length >= 4 && a.length >= 5) return addConstraint(g, { type: 'distance', a: pointOf(g, list, a[0], a[1]), b: pointOf(g, list, a[2], a[3]), value: value(a[4]) });
      if (a.length === 4) return addConstraint(g, { type: 'distance', a: pointOf(g, list, a[0], a[1]), b: ent(a[2]).id, value: value(a[3]) });
      if (a.length === 3) return addConstraint(g, { type: 'distance', a: ent(a[0]).id, b: ent(a[1]).id, value: value(a[2]) });
      return addConstraint(g, { type: 'distance', a: ent(a[0]).id, value: value(a[1]) });
    }
    case 'DistanceX': case 'DistanceY': {
      const t = type === 'DistanceX' ? 'hdistance' : 'vdistance';
      let c;
      if (a.length >= 5) c = { type: t, a: pointOf(g, list, a[0], a[1]), b: pointOf(g, list, a[2], a[3]), value: value(a[4]) };
      else if (a.length === 3) c = { type: t, a: ORIGIN, b: pointOf(g, list, a[0], a[1]), value: value(a[2]) };
      else { const e = ent(a[0]); if (e?.type !== 'line') fail(`${type} with one geometry needs a line`, 'TypeError'); c = { type: t, a: e.id, value: value(a[1]) }; }
      // A negative value means the other way round (the sketch keeps values positive).
      c.sign = c.value < 0 ? -1 : 1; c.value = Math.abs(c.value);
      return addConstraint(g, c);
    }
    case 'Angle': {
      // Scripts give angles in radians.
      const rad = (x) => (x && typeof x === 'object' && Array.isArray(x.$q) ? (x.$q[1] === 'deg' ? Number(x.$q[0]) : Number(x.$q[0]) * DEG) : num(x) * DEG);
      if (a.length >= 3) { const c = { type: 'angle', a: ent(a[0]).id, b: ent(a[1]).id, value: Math.abs(rad(a[2])), sign: rad(a[2]) < 0 ? -1 : 1 }; return addConstraint(g, c); }
      return fail('Angle needs two lines and a value', 'TypeError');
    }
    default: return fail(`unknown constraint type '${type}'`, 'ValueError');
  }
}

export function createPyHost(env) {
  const shapes = new Map();
  let nextShape = 1;
  const docIds = new WeakMap();
  const docsById = new Map();
  let nextDoc = 1;
  let R = null;

  const kernel = async () => { R ??= await env.kernel(); return R; };
  const idOf = (doc) => {
    if (!doc) return null;
    if (!docIds.has(doc)) { const id = `D${nextDoc++}`; docIds.set(doc, id); docsById.set(id, doc); }
    return docIds.get(doc);
  };
  const docs = () => env.documents().filter(Boolean);
  const docOf = (id) => {
    if (id == null) return env.activeDoc() ?? fail('no active document', 'RuntimeError');
    const d = docsById.get(id);
    if (!d || !docs().includes(d)) fail(`the document ${id} is closed`, 'RuntimeError');
    return d;
  };
  const objOf = (doc, name) => doc.get(name) ?? doc.getByLabel(name) ?? fail(`no object '${name}' in ${doc.label}`, 'NameError');
  const objRef = (doc, name) => ({ $o: [idOf(doc), name] });

  // ── shapes held for Python (Part.Shape handles)
  const keep = (shape) => { if (!shape) return null; const id = nextShape++; shapes.set(id, shape); return { $s: id, t: shapeType(shape) }; };
  const shapeOf = (ref) => {
    const id = typeof ref === 'number' ? ref : ref?.$s;
    const s = shapes.get(id);
    if (!s) fail(`the shape ${id} no longer exists`, 'ReferenceError');
    return s;
  };
  /** A copy of a held shape (the kernel's operations consume their inputs). */
  const copyOf = (ref) => shapeOf(ref).clone();
  const objectShape = async (doc, name, { recompute = true } = {}) => {
    const obj = objOf(doc, name);
    if (recompute && (doc.state.get(obj.name) !== 'ok' || !doc.results.get(obj.name))) await recomputeDoc(doc);
    const r = doc.results.get(obj.name);
    if (r?.error) fail(`${obj.label}: ${r.error}`, 'RuntimeError');
    return r?.shape ?? null;
  };

  async function recomputeDoc(doc) {
    await kernel();
    const out = env.recompute ? await env.recompute(doc) : await doc.recompute({ kernel: () => R });
    return out ?? { built: 0, errors: [] };
  }

  // ── property values in and out
  function encode(doc, def, value) {
    if (value == null) return null;
    const k = def?.kind;
    if (k === 'length') return { $q: [value, 'mm'] };
    if (k === 'angle') return { $q: [value, 'deg'] };
    if (k === 'vector') return { $v: value };
    if (k === 'placement') return { $p: normalizePlacement(value) };
    if (k === 'vectorList') return value.map((v) => ({ $v: v }));
    if (k === 'link') return objRef(doc, value);
    if (k === 'linkList') return value.map((n) => objRef(doc, n));
    if (k === 'linkSub') return [objRef(doc, value.obj), [...(value.subs ?? [])]];
    if (k === 'linkSubList') return value.map((v) => [objRef(doc, v.obj), [...(v.subs ?? [])]]);
    if (k === 'color') return fromHex(value);
    return cloneValue(value);
  }

  function linkName(doc, v) {
    if (v == null) return null;
    if (typeof v === 'string') return objOf(doc, v).name;
    if (Array.isArray(v?.$o)) return v.$o[1];
    return fail(`not a document object: ${JSON.stringify(v)}`, 'TypeError');
  }

  function decode(doc, def, value) {
    const k = def?.kind;
    if (!k) return value;
    if (NUMBER_KINDS.has(k)) return k === 'int' ? Math.round(num(value, 'length')) : num(value, k === 'angle' ? 'angle' : 'length');
    if (k === 'bool') return Boolean(value);
    if (k === 'vector') return vec(value);
    if (k === 'placement') {
      if (value?.$p) return normalizePlacement(value.$p);
      if (value?.$v || Array.isArray(value)) return normalizePlacement({ base: vec(value), axis: [0, 0, 1], angle: 0 });
      return normalizePlacement(value);
    }
    if (k === 'vectorList') return (value ?? []).map((p) => vec(p));
    if (k === 'link') return linkName(doc, value);
    if (k === 'linkList') return (value ?? []).map((v) => linkName(doc, v));
    if (k === 'linkSub') {
      if (value == null) return null;
      if (Array.isArray(value) && value.length === 2 && !Array.isArray(value[0]?.$o) && typeof value[0] !== 'string') fail('a sub-link is (object, [names])', 'TypeError');
      if (Array.isArray(value)) return { obj: linkName(doc, value[0]), subs: [value[1] ?? []].flat().map(String) };
      return { obj: linkName(doc, value), subs: [] };
    }
    if (k === 'linkSubList') return (value ?? []).map((v) => (Array.isArray(v) ? { obj: linkName(doc, v[0]), subs: [v[1] ?? []].flat().map(String) } : { obj: linkName(doc, v), subs: [] }));
    if (k === 'color') return toHex(value);
    if (k === 'enum') {
      const opts = typeof def.options === 'function' ? def.options() : def.options ?? [];
      if (!opts.includes(value)) fail(`'${value}' is not one of ${opts.join(', ')}`, 'ValueError');
      return value;
    }
    if (k === 'floatList') return (value ?? []).map((x) => num(x, 'length'));
    return value;
  }

  const viewDef = (key) => VIEW_PROPS.find((p) => p.key === key) ?? null;
  /** The objects an object consumes (hidden when it is linked to them): its type's own list, else its tree children (not a group's members). */
  const inputsOf = (o, d) => {
    const def = typeOf(o.type);
    if (def.hides) return def.hides(o, d) ?? [];
    if (def.group || def.kind === 'group' || !def.children) return [];
    return def.children(o, d) ?? [];
  };

  function objectInfo(doc, obj) {
    const def = typeOf(obj.type);
    return {
      name: obj.name, label: obj.label, type: obj.type, typeId: scriptTypeName(obj.type),
      props: def.props.map((p) => ({ key: p.key, kind: p.kind, readOnly: Boolean(p.readOnly), hidden: Boolean(p.hidden) })),
      view: VIEW_PROPS.map((p) => p.key),
      group: Boolean(def.group), kind: def.kind ?? 'shape',
    };
  }

  // ── sketches
  function editSketch(doc, name, fn) {
    const obj = objOf(doc, name);
    if (obj.type !== 'sketch') fail(`${obj.label} is not a sketch`, 'TypeError');
    const g = cloneSketch(obj.props.Geometry ?? createSketchGeometry());
    const out = fn(g);
    doc.setProp(obj.name, 'Geometry', g);
    return out;
  }

  // ── Part: making shapes
  async function makeShape(kind, a) {
    const r = await kernel();
    const at = (s) => { const p = frameAt(a.pnt, a.dir); return p ? placeShape(s, p) : s; };
    switch (kind) {
      case 'box': return at(r.makeBox([0, 0, 0], [num(a.l), num(a.w), num(a.h)]));
      case 'cylinder': {
        const rad = num(a.r); const h = num(a.h); const ang = a.angle == null ? 360 : num(a.angle, 'angle');
        return at(ang >= 360 ? r.makeCylinder(rad, h, [0, 0, 0], [0, 0, 1]) : revolveFace(r, polygonFace(r, [[0, 0, 0], [rad, 0, 0], [rad, 0, h], [0, 0, h]]), [0, 0, 0], [0, 0, 1], ang));
      }
      case 'sphere': return at(r.makeSphere(num(a.r)));
      case 'cone': return at(makeCone(r, num(a.r1), num(a.r2), num(a.h), a.angle == null ? 360 : num(a.angle, 'angle')));
      case 'torus': {
        const R1 = num(a.r1); const R2 = num(a.r2);
        if (!(R2 < R1)) fail('makeTorus: radius2 must be smaller than radius1', 'ValueError');
        const face = r.makeFace(r.assembleWire([r.makeCircle(R2, [R1, 0, 0], [0, 1, 0])]));
        return at(revolveFace(r, face, [0, 0, 0], [0, 0, 1], a.angle == null ? 360 : num(a.angle, 'angle')));
      }
      case 'plane': { const l = num(a.l); const w = num(a.w); return at(polygonFace(r, [[0, 0, 0], [l, 0, 0], [l, w, 0], [0, w, 0]])); }
      case 'line': return r.makeLine(vec(a.p1), vec(a.p2));
      case 'polygon': {
        const pts = (a.points ?? []).map((p) => vec(p));
        if (pts.length < 2) fail('makePolygon needs two points or more', 'ValueError');
        if (a.closed && vlen(vsub(pts[0], pts.at(-1))) > 1e-9) pts.push(pts[0]);
        const edges = [];
        for (let i = 0; i + 1 < pts.length; i++) if (vlen(vsub(pts[i], pts[i + 1])) > 1e-12) edges.push(r.makeLine(pts[i], pts[i + 1]));
        return r.assembleWire(edges);
      }
      case 'circle': {
        const rad = num(a.r); const c = vec(a.center); const d = vnorm(vec(a.dir, [0, 0, 1]));
        const a1 = a.a1 == null ? 0 : num(a.a1, 'angle'); const a2 = a.a2 == null ? 360 : num(a.a2, 'angle');
        if (Math.abs(a2 - a1) >= 360 - 1e-9) return r.makeCircle(rad, c, d);
        const p = placementFromFrame({ origin: c, normal: d });
        const f = frameOf(p);
        const at2 = (deg) => { const t = deg / DEG; return vadd(c, vadd(vscale(f.xDir, rad * Math.cos(t)), vscale(f.yDir, rad * Math.sin(t)))); };
        return r.makeThreePointArc(at2(a1), at2((a1 + a2) / 2), at2(a2));
      }
      case 'arc3': return r.makeThreePointArc(vec(a.p1), vec(a.p2), vec(a.p3));
      case 'helix': return r.makeHelix(num(a.pitch), num(a.height), num(a.radius), vec(a.pnt), vec(a.dir, [0, 0, 1]), Boolean(a.lefthand));
      case 'wire': return r.assembleWire((a.edges ?? []).map(copyOf).flatMap((s) => (shapeType(s) === 'Wire' ? s.edges : [s])));
      case 'face': {
        const w = copyOf(a.wire);
        const t = shapeType(w);
        if (t === 'Face') return w;
        return r.makeFace(t === 'Edge' ? r.assembleWire([w]) : w);
      }
      case 'compound': return r.makeCompound((a.shapes ?? []).map(copyOf));
      case 'vertex': return r.makeVertex(vec(a.p));
      case 'brep': return shapeFromBrepText(r, a.text);
      default: return fail(`unknown shape kind ${kind}`, 'ValueError');
    }
  }

  const edgesOf = (shape, refs) => {
    if (!refs?.length) return null;
    const own = shape.edges;
    return refs.map((ref) => {
      if (typeof ref === 'number' || /^Edge\d+$/.test(String(ref))) { const i = typeof ref === 'number' ? ref : Number(String(ref).slice(4)) - 1; return own[i] ?? fail(`no edge ${i + 1}`, 'IndexError'); }
      const e = shapeOf(ref);
      return own.find((x) => x.isSame(e)) ?? fail('the edge is not on this shape', 'ValueError');
    });
  };

  async function shapeProp(ref, prop) {
    const r = await kernel();
    const s = shapeOf(ref);
    const box = () => { const [lo, hi] = s.boundingBox.bounds; return { XMin: lo[0], YMin: lo[1], ZMin: lo[2], XMax: hi[0], YMax: hi[1], ZMax: hi[2], XLength: hi[0] - lo[0], YLength: hi[1] - lo[1], ZLength: hi[2] - lo[2], Center: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], DiagonalLength: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) }; };
    const tryNum = (fn) => { try { return Math.abs(fn()); } catch { return 0; } };
    switch (prop) {
      case 'Volume': return tryNum(() => r.measureVolume(s));
      case 'Area': return tryNum(() => r.measureArea(s));
      case 'Length': return tryNum(() => r.measureLength(s));
      case 'BoundBox': try { return box(); } catch { return null; }
      case 'CenterOfMass': { try { const v = r.measureShapeVolumeProperties(s); const c = v.centerOfMass; v.delete?.(); return { $v: c }; } catch { return { $v: box().Center }; } }
      case 'ShapeType': return shapeType(s);
      case 'Faces': return s.faces.map(keep);
      case 'Edges': return s.edges.map(keep);
      case 'Wires': return s.wires.map(keep);
      case 'Solids': return (s.solids ?? []).map(keep);
      case 'Shells': return subShapes(s.wrapped, 'shell').map((w) => keep(r.cast(w)));
      case 'Vertexes': return s.vertices.map(keep);
      case 'Point': {
        const oc = r.getOC();
        const v = shapeType(s) === 'Vertex' ? s : s.vertices[0];
        if (!v) return null;
        const p = oc.BRep_Tool.Pnt(v.wrapped); const out = [p.X(), p.Y(), p.Z()]; p.delete?.();
        return { $v: out };
      }
      case 'isValid': try { return isValidShape(r, s); } catch { return false; }
      case 'isNull': return !s.wrapped || s.wrapped.IsNull();
      default: return fail(`Shape has no attribute '${prop}'`, 'AttributeError');
    }
  }

  async function exportShapes(refs, format, path) {
    const r = await kernel();
    const ext = String(format).toLowerCase();
    const exporter = exporterFor(ext) ?? fail(`no exporter for .${ext}`, 'ValueError');
    const tmp = new CadDocument({ name: 'Export' });
    tmp.kernel = () => r; tmp.language = 'en';
    const names = refs.map((ref) => tmp.addObject('part.feature', { props: { Brep: brepText(r, shapeOf(ref)) } }).name);
    await tmp.recompute({ kernel: () => r });
    const data = await exporter.export(names, { doc: tmp, R: r, name: 'Export', language: 'en', options: {} });
    return env.writeFile(path, data);
  }

  async function readShape(path) {
    const r = await kernel();
    const format = importerFor(path) ?? fail(`no reader for ${path}`, 'ValueError');
    const data = await env.readFile(path, Boolean(format.binary));
    const tmp = new CadDocument({ name: 'Import' });
    tmp.kernel = () => r; tmp.language = 'en';
    const names = await format.import(data, { doc: tmp, R: r, name: path.split(/[\\/]/).pop() });
    await tmp.recompute({ kernel: () => r });
    const list = (names ?? tmp.order).map((n) => tmp.results.get(n)?.shape).filter(Boolean);
    if (!list.length) fail(`no shape in ${path}`, 'ValueError');
    return compound(r, list.map((s) => s.clone()));
  }

  async function shapeCall(ref, method, a) {
    const r = await kernel();
    const others = (x) => [x ?? []].flat().map(copyOf);
    const self = () => copyOf(ref);
    const id = typeof ref === 'number' ? ref : ref?.$s;
    const replace = (s) => { shapes.set(id, s); return { $s: id, t: shapeType(s) }; };
    switch (method) {
      case 'fuse': { let s = self(); for (const o of others(a.other)) s = s.fuse(o); return keep(single(s)); }
      case 'cut': { let s = self(); for (const o of others(a.other)) s = s.cut(o); return keep(single(s)); }
      case 'common': { let s = self(); for (const o of others(a.other)) s = s.intersect(o); return keep(single(s)); }
      case 'fillet': {
        const s = self(); const rad = num(a.radius); const picked = edgesOf(s, a.edges);
        return keep(picked ? s.fillet((e) => (picked.some((p) => p.isSame(e)) ? rad : null)) : s.fillet(rad));
      }
      case 'chamfer': {
        const s = self(); const size = num(a.size); const picked = edgesOf(s, a.edges);
        return keep(picked ? s.chamfer((e) => (picked.some((p) => p.isSame(e)) ? size : null)) : s.chamfer(size));
      }
      case 'extrude': return keep(prism(r, self(), vec(a.vector)));
      case 'revolve': return keep(revolveFace(r, self(), vec(a.base), vec(a.dir, [0, 0, 1]), a.angle == null ? 360 : num(a.angle, 'angle')));
      case 'translate': return replace(self().translate(vec(a.vector)));
      case 'rotate': return replace(self().rotate(num(a.angle, 'angle'), vec(a.base), vnorm(vec(a.dir, [0, 0, 1]))));
      case 'scale': return replace(self().scale(Number(a.factor), vec(a.center)));
      case 'mirror': return keep(self().mirror(vnorm(vec(a.normal, [1, 0, 0])), vec(a.base)));
      case 'transformed': {
        const p = a.placement?.$p ? normalizePlacement(a.placement.$p) : null;
        return keep(p ? placeShape(self(), p) : self());
      }
      case 'copy': return keep(self());
      case 'removeSplitter': return keep(refine(r, self()));
      case 'tessellate': {
        const m = shapeToMesh(shapeOf(ref), { tolerance: Number(a.tolerance) || 0.1, angularTolerance: 0.5 });
        return { vertices: [...m.vertices], triangles: [...m.triangles] };
      }
      case 'exportBrep': return env.writeFile(a.path, brepText(r, shapeOf(ref)));
      case 'exportStep': return exportShapes([ref], 'step', a.path);
      case 'exportStl': return exportShapes([ref], 'stl', a.path);
      case 'exportIges': return exportShapes([ref], 'iges', a.path);
      case 'brep': return brepText(r, shapeOf(ref));
      case 'distToShape': return new r.DistanceTool().distanceBetween(shapeOf(ref), shapeOf(a.other));
      case 'isInside': {
        // Distance 0 from a point to a solid: inside or on it; on a face when its faces are that close too.
        const tol = Number(a.tolerance) || 1e-6;
        const tool = new r.DistanceTool();
        const point = r.makeVertex(vec(a.point));
        const s = shapeOf(ref);
        if (tool.distanceBetween(point, s) > tol) return false;
        const onFace = tool.distanceBetween(point, r.makeCompound(s.faces)) <= tol;
        return !onFace || Boolean(a.checkFace);
      }
      default: return fail(`Shape has no method '${method}'`, 'AttributeError');
    }
  }

  // ── Gui command names: this program's ids, or Module_Command names
  const STD_COMMANDS = {
    Std_New: 'std.new', Std_Open: 'std.open', Std_Save: 'std.save', Std_SaveAs: 'std.saveAs', Std_Import: 'std.import', Std_Export: 'std.export',
    Std_Undo: 'std.undo', Std_Redo: 'std.redo', Std_Refresh: 'std.recompute', Std_Recompute: 'std.recompute', Std_Delete: 'std.delete', Std_Copy: 'std.copy',
    Std_Paste: 'std.paste', Std_Cut: 'std.cut', Std_DuplicateSelection: 'std.duplicate', Std_SelectAll: 'std.selectAll', Std_Placement: 'std.placement',
    Std_ViewFitAll: 'view.fit', Std_ViewFitSelection: 'view.fitSelection', Std_ViewIsometric: 'view.iso', Std_ViewDimetric: 'view.dimetric', Std_ViewTrimetric: 'view.trimetric',
    Std_ViewFront: 'view.front', Std_ViewTop: 'view.top', Std_ViewRight: 'view.right', Std_ViewRear: 'view.rear', Std_ViewBottom: 'view.bottom', Std_ViewLeft: 'view.left',
    Std_ToggleVisibility: 'view.toggleVisibility', Std_ShowSelection: 'view.showAll', Std_HideSelection: 'view.hideSelection', Std_ToggleClipPlane: 'view.section',
    Std_DlgMacroRecord: 'macro.record', Std_MacroStopRecord: 'macro.stop', Std_DlgMacroExecute: 'macro.run', Std_MeasureDistance: 'tools.measure', Std_DlgPreferences: 'std.settings',
    Std_CloseActiveWindow: 'std.close', Std_CloseAllWindows: 'std.closeAll', Std_Print: 'std.print', Std_PrintPdf: 'std.exportPdf', Std_ViewScreenShot: 'std.screenshot',
    Std_OrthographicCamera: 'view.perspective', Std_PerspectiveCamera: 'view.perspective', Std_DrawStyle: 'view.style.shadedEdges', Std_Workbench: 'std.workbench',
  };
  const PREFIX_OF = { Part: 'part', PartDesign: 'pd', Sketcher: 'sk', Spreadsheet: 'sheet', Mesh: 'mesh', Points: 'points', Draft: 'draft', Arch: 'arch', BIM: 'arch', Assembly: 'asm', CAM: 'cam', Fem: 'fem', Inspection: 'ins', Material: 'mat', Robot: 'rob', Surface: 'srf', TechDraw: 'td', Scad: 'scad' };
  function commandId(name) {
    const ids = new Set(env.commandIds());
    const text = String(name);
    if (ids.has(text)) return text;
    if (STD_COMMANDS[text]) return STD_COMMANDS[text];
    const m = /^([A-Za-z]+)_(.+)$/.exec(text);
    if (m) {
      const base = m[2].charAt(0).toLowerCase() + m[2].slice(1);
      const prefixes = [PREFIX_OF[m[1]], m[1].toLowerCase()].filter(Boolean);
      for (const p of prefixes) if (ids.has(`${p}.${base}`)) return `${p}.${base}`;
      const lower = base.toLowerCase();
      const found = [...ids].find((id) => prefixes.some((p) => id.startsWith(`${p}`)) && id.toLowerCase().endsWith(`.${lower}`));
      if (found) return found;
    }
    return fail(`unknown command '${text}'`, 'NameError');
  }

  // ── the call table
  const ops = {
    'app.info': () => ({ language: env.language?.() ?? 'en', types: typeTable([...TYPES.keys()]) }),
    'app.print': ({ text, kind }) => { env.print?.(String(text), kind ?? 'log'); return null; },

    'document.list': () => docs().map((d) => ({ id: idOf(d), name: d.name, label: d.label })),
    'document.active': () => idOf(env.activeDoc()),
    'document.new': async ({ name }) => idOf(await env.newDocument(name || 'Unnamed')),
    'document.open': async ({ path }) => idOf(await env.openDocument(path)),
    'document.find': ({ name }) => { const d = docs().find((x) => x.name === name || x.label === name); return d ? idOf(d) : null; },
    'document.close': async ({ id }) => { await env.closeDocument(docOf(id)); docsById.delete(id); return null; },
    'document.setActive': ({ id }) => { env.setActiveDocument(docOf(id)); return null; },
    'document.info': ({ id }) => { const d = docOf(id); return { id: idOf(d), name: d.name, label: d.label, fileName: d.fileName ?? '', unitSystem: d.meta?.unitSystem ?? 'mm', canUndo: d.canUndo, canRedo: d.canRedo, undoNames: d.undoStack.map((u) => u.label), redoNames: d.redoStack.map((u) => u.label) }; },
    'document.setLabel': ({ id, label }) => { docOf(id).label = String(label); env.refresh?.(docOf(id)); return null; },
    'document.objects': ({ id }) => docOf(id).order.slice(),
    'document.byLabel': ({ id, label }) => docOf(id).list().filter((o) => o.label === label).map((o) => o.name),
    'document.byType': ({ id, type }) => { const ids = new Set(TYPES.keys()); const t = resolveTypeName(type, ids) ?? type; return docOf(id).list().filter((o) => o.type === t).map((o) => o.name); },
    'document.get': ({ id, name }) => { const d = docOf(id); const o = d.get(name); return o ? o.name : null; },
    'document.add': ({ id, type, name, props }) => {
      const d = docOf(id);
      const t = resolveTypeName(type, new Set(TYPES.keys())) ?? fail(`unknown type '${type}' (see App.supportedTypes())`, 'ValueError');
      const values = {};
      for (const [k, v] of Object.entries(props ?? {})) values[k] = decode(d, propDef(t, k), v);
      const label = name ? d.uniqueLabel(String(name)) : null;
      const obj = d.addObject(t, { name: name ? String(name).replace(/[^A-Za-z0-9_]/g, '_') || null : null, label, props: values });
      for (const n of inputsOf(obj, d)) if (n !== obj.name && d.get(n)) d.setView(n, 'Visibility', false);
      return obj.name;
    },
    'document.remove': ({ id, name }) => { const d = docOf(id); d.removeObjects([objOf(d, name).name]); return null; },
    'document.copy': ({ id, name, label }) => { const d = docOf(id); const o = objOf(d, name); const c = d.addObject(o.type, { label: label ?? d.uniqueLabel(o.label), props: cloneValue(o.props), view: cloneValue(o.view), expr: { ...o.expr } }); return c.name; },
    'document.recompute': async ({ id }) => { const d = docOf(id); const out = await recomputeDoc(d); env.refresh?.(d); return out.built ?? 0; },
    'document.tx': ({ id, action, label }) => {
      const d = docOf(id);
      if (action === 'open') { if (d.transaction) d.commitTransaction(); d.openTransaction(String(label ?? 'script')); }
      else if (action === 'commit') { if (d.transaction) d.commitTransaction(); }
      else if (action === 'abort') { if (d.transaction) d.abortTransaction(); }
      else if (action === 'undo') { if (d.transaction) d.commitTransaction(); if (d.canUndo) d.undo(); }
      else if (action === 'redo') { if (d.canRedo) d.redo(); }
      else fail(`unknown transaction action ${action}`, 'ValueError');
      env.refresh?.(d);
      return null;
    },
    'document.save': async ({ id, path }) => env.saveDocument(docOf(id), path ?? null),
    'document.supportedTypes': () => typeTable([...TYPES.keys()]).map((t) => t.name),

    'obj.info': ({ id, name }) => { const d = docOf(id); return objectInfo(d, objOf(d, name)); },
    'obj.get': ({ id, name, key }) => {
      const d = docOf(id); const o = objOf(d, name);
      if (key === 'Label') return o.label;
      if (key === 'Name') return o.name;
      const def = propDef(o.type, key);
      if (def && Object.hasOwn(o.props, key)) return encode(d, def, o.props[key]);
      if (o.type === 'spreadsheet.sheet') {
        try { return sheetValue(d, o.name, key) ?? fail(`Sheet has no cell or alias '${key}'`, 'AttributeError'); } catch (error) { if (error instanceof HostError) throw error; fail(String(error?.message ?? error), 'AttributeError'); }
      }
      return fail(`'${o.label}' (${scriptTypeName(o.type)}) has no property '${key}'`, 'AttributeError');
    },
    'obj.set': ({ id, name, key, value }) => {
      const d = docOf(id); const o = objOf(d, name);
      if (key === 'Label') { d.setLabel(o.name, String(value)); return null; }
      const def = propDef(o.type, key);
      if (!def || VIEW_PROPS.includes(def)) fail(`'${o.label}' (${scriptTypeName(o.type)}) has no property '${key}'`, 'AttributeError');
      if (def.readOnly) fail(`the property '${key}' is read-only`, 'AttributeError');
      d.setProp(o.name, key, decode(d, def, value));
      // A boolean's or feature's inputs are hidden once linked (as when the command makes it).
      if (['link', 'linkList', 'linkSub', 'linkSubList'].includes(def.kind)) for (const n of inputsOf(o, d)) if (n !== o.name && d.get(n)?.view.Visibility) d.setView(n, 'Visibility', false);
      return null;
    },
    'obj.setExpression': ({ id, name, key, expr }) => {
      const d = docOf(id); const o = objOf(d, name);
      if (!propDef(o.type, key)) fail(`'${o.label}' has no property '${key}'`, 'AttributeError');
      d.setExpression(o.name, key, expr == null ? null : String(expr));
      return null;
    },
    'obj.expressions': ({ id, name }) => { const d = docOf(id); return Object.entries(objOf(d, name).expr ?? {}); },
    'obj.viewGet': ({ id, name, key }) => {
      const d = docOf(id); const o = objOf(d, name); const def = viewDef(key) ?? fail(`ViewObject has no property '${key}'`, 'AttributeError');
      return encode(d, def, o.view[key] ?? def.default);
    },
    'obj.viewSet': ({ id, name, key, value }) => {
      const d = docOf(id); const o = objOf(d, name); const def = viewDef(key) ?? fail(`ViewObject has no property '${key}'`, 'AttributeError');
      d.setView(o.name, key, key === 'Transparency' ? Math.round(num(value)) : decode(d, def, value));
      env.refresh?.(d);
      return null;
    },
    'obj.shape': async ({ id, name }) => { const d = docOf(id); const s = await objectShape(d, name); return s ? keep(single(s.clone())) : null; },
    'obj.state': ({ id, name }) => { const d = docOf(id); const o = objOf(d, name); const r = d.results.get(o.name); return { state: d.state.get(o.name) ?? 'touched', error: r?.error ?? null }; },
    'obj.touch': ({ id, name }) => { const d = docOf(id); d.touch(objOf(d, name).name); return null; },
    'obj.inList': ({ id, name }) => { const d = docOf(id); return d.inList(objOf(d, name).name); },
    'obj.outList': ({ id, name }) => { const d = docOf(id); return [...d.dependencies(objOf(d, name))]; },
    'obj.mesh': ({ id, name }) => {
      const d = docOf(id); const o = objOf(d, name); const r = d.results.get(o.name);
      const m = r?.mesh ?? (o.props.Mesh ? unpackMesh(o.props.Mesh) : null);
      return m ? { vertices: [...m.vertices], triangles: [...m.triangles] } : null;
    },

    'shape.make': async ({ kind, args }) => keep(await makeShape(kind, args ?? {})),
    'shape.call': ({ ref, method, args }) => shapeCall(ref, method, args ?? {}),
    'shape.prop': ({ ref, prop }) => shapeProp(ref, prop),
    'shape.free': ({ ids }) => { for (const i of ids ?? []) shapes.delete(i); return null; },
    'shape.show': async ({ ref, id, name }) => {
      const r = await kernel(); const d = docOf(id);
      const obj = d.addObject('part.feature', { name: name ? String(name).replace(/[^A-Za-z0-9_]/g, '_') : null, label: name ? d.uniqueLabel(String(name)) : null, props: { Brep: brepText(r, shapeOf(ref)), Source: 'Python' } });
      return obj.name;
    },
    'shape.export': ({ refs, format, path }) => exportShapes(refs, format, path),
    'shape.read': async ({ path }) => keep(await readShape(path)),

    'sketch.addGeometry': ({ id, name, geos }) => editSketch(docOf(id), name, (g) => {
      const before = geometryList(g).length;
      for (const geo of geos) addSketchGeometry(g, geo);
      solveSketch(g);
      const after = geometryList(g).length;
      return Array.from({ length: after - before }, (_, i) => before + i);
    }),
    'sketch.addConstraint': ({ id, name, list }) => editSketch(docOf(id), name, (g) => {
      const out = [];
      for (const { type, args } of list) {
        const c = sketchConstraint(g, type, args ?? []);
        out.push(g.constraints.indexOf(c));
        if (c && DIMENSIONS.includes(c.type) && args?.length && typeof args.at(-1) === 'string') c.name = args.at(-1);
      }
      const r = solveSketch(g);
      if (!r.ok && r.over) env.print?.('Sketch: the constraints conflict (over-constrained)', 'warning');
      return out;
    }),
    'sketch.solve': ({ id, name }) => editSketch(docOf(id), name, (g) => { const r = solveSketch(g); return r.over ? -3 : r.ok ? 0 : -1; }),
    'sketch.info': ({ id, name }) => {
      const d = docOf(id); const o = objOf(d, name); const g = o.props.Geometry ?? createSketchGeometry();
      const st = analyse(g);
      return { geometry: geometryList(g).map((e) => ({ type: e.type, construction: Boolean(e.construction) })), constraints: g.constraints.map((c) => ({ type: c.type, value: c.value ?? null, name: c.name ?? '' })), dof: st.dof, over: st.over };
    },
    'sketch.delGeometry': ({ id, name, index }) => editSketch(docOf(id), name, (g) => { const e = geometryList(g)[index] ?? fail(`no geometry ${index}`, 'IndexError'); removeEntities(g, [e.id]); return null; }),
    'sketch.delConstraint': ({ id, name, index }) => editSketch(docOf(id), name, (g) => { if (!g.constraints[index]) fail(`no constraint ${index}`, 'IndexError'); g.constraints.splice(index, 1); return null; }),
    'sketch.setDatum': ({ id, name, index, value }) => editSketch(docOf(id), name, (g) => {
      const c = (typeof index === 'string' ? g.constraints.find((k) => k.name === index) : g.constraints[index]) ?? fail(`no constraint ${index}`, 'IndexError');
      if (!DIMENSIONS.includes(c.type)) fail('only dimensions have a value', 'ValueError');
      c.value = c.type === 'angle' ? Math.abs(num(value) * DEG) : Math.abs(num(value));
      solveSketch(g);
      return null;
    }),
    'sketch.toggleConstruction': ({ id, name, index }) => editSketch(docOf(id), name, (g) => { const e = geometryList(g)[index] ?? fail(`no geometry ${index}`, 'IndexError'); if (e.construction) delete e.construction; else e.construction = true; return null; }),

    'sheet.set': ({ id, name, cell, content }) => { const d = docOf(id); setCell(d, objOf(d, name).name, String(cell).toUpperCase(), content == null ? '' : String(content)); return null; },
    'sheet.get': async ({ id, name, cell }) => {
      const d = docOf(id); const o = objOf(d, name);
      if (d.state.get(o.name) !== 'ok') await recomputeDoc(d);
      const v = sheetValue(d, o.name, /^[A-Za-z]{1,3}\d+$/.test(cell) ? String(cell).toUpperCase() : cell);
      return v === undefined ? null : v;
    },
    'sheet.content': ({ id, name, cell }) => { const d = docOf(id); const c = objOf(d, name).props.Cells?.[String(cell).toUpperCase()]; return typeof c === 'string' ? c : c?.content ?? c?.value ?? ''; },
    'sheet.setAlias': ({ id, name, cell, alias }) => { const d = docOf(id); setAlias(d, objOf(d, name).name, String(cell).toUpperCase(), alias ?? ''); return null; },

    'mesh.fromShape': ({ ref, deflection }) => {
      const m = shapeToMesh(shapeOf(ref), { tolerance: Number(deflection) || 0.1, angularTolerance: 0.5 });
      return { vertices: [...m.vertices], triangles: [...m.triangles] };
    },
    'mesh.show': ({ id, mesh, name }) => {
      const d = docOf(id);
      const packed = packMesh({ vertices: Float32Array.from(mesh.vertices), triangles: Uint32Array.from(mesh.triangles) });
      return d.addObject('mesh.feature', { name: name ? String(name).replace(/[^A-Za-z0-9_]/g, '_') : null, label: name ? d.uniqueLabel(String(name)) : null, props: { Mesh: packed, Source: 'Python' } }).name;
    },
    'mesh.measure': ({ mesh }) => { const m = { vertices: Float32Array.from(mesh.vertices), triangles: Uint32Array.from(mesh.triangles) }; return { volume: Math.abs(meshVolume(m)), area: meshArea(m) }; },
    'mesh.read': async ({ path }) => {
      const format = importerFor(path) ?? fail(`no reader for ${path}`, 'ValueError');
      const data = await env.readFile(path, Boolean(format.binary));
      const r = await kernel();
      const tmp = new CadDocument({ name: 'Import' }); tmp.kernel = () => r; tmp.language = 'en';
      await format.import(data, { doc: tmp, R: r, name: path.split(/[\\/]/).pop() });
      await tmp.recompute({ kernel: () => r });
      for (const n of tmp.order) {
        const res = tmp.results.get(n);
        if (res?.mesh) return { vertices: [...res.mesh.vertices], triangles: [...res.mesh.triangles] };
        if (res?.shape) { const m = shapeToMesh(res.shape, { tolerance: 0.1, angularTolerance: 0.5 }); return { vertices: [...m.vertices], triangles: [...m.triangles] }; }
      }
      return fail(`no mesh in ${path}`, 'ValueError');
    },
    'file.write': ({ path, text }) => env.writeFile(path, text),
    'file.read': ({ path }) => env.readFile(path, false),

    'gui.selection': () => {
      const d = env.activeDoc();
      if (!d) return [];
      return env.selection().map((s) => ({ doc: idOf(d), obj: s.obj, sub: s.sub ?? '', point: s.point ? { $v: s.point } : null }));
    },
    'gui.subShape': async ({ id, name, sub }) => {
      const d = docOf(id); const s = await objectShape(d, name);
      const m = /^(Face|Edge|Vertex)(\d+)$/.exec(String(sub));
      if (!s || !m) return null;
      const list = m[1] === 'Face' ? s.faces : m[1] === 'Edge' ? s.edges : s.vertices;
      const x = list[Number(m[2]) - 1];
      return x ? keep(x) : null;
    },
    'gui.addSelection': ({ id, name, sub }) => {
      const d = docOf(id);
      if (d !== env.activeDoc()) env.setActiveDocument(d);
      const o = objOf(d, name);
      const list = env.selection().filter((s) => !(s.obj === o.name && (s.sub ?? '') === (sub ?? '')));
      env.select([...list, { obj: o.name, sub: sub ?? '' }]);
      return null;
    },
    'gui.removeSelection': ({ name, sub }) => { env.select(env.selection().filter((s) => !(s.obj === name && (sub == null || (s.sub ?? '') === sub)))); return null; },
    'gui.clearSelection': () => { env.select([]); return null; },
    'gui.view': ({ action, args }) => env.view(action, args ?? {}),
    'gui.runCommand': async ({ name }) => { await env.runCommand(commandId(name)); return null; },
    'gui.commandId': ({ name }) => commandId(name),
    'gui.listCommands': () => env.commandIds(),
    'gui.addCommand': ({ spec }) => env.defineCommand(spec),
    'gui.addWorkbench': ({ spec }) => env.defineWorkbench(spec),
    'gui.activateWorkbench': ({ name }) => env.activateWorkbench?.(name) ?? null,
    // ── the macro debugger: a stop at a line; the answer says what to do next (src/py/python/_runner.py)
    'debug.pause': (args) => env.debugPause?.(args) ?? { action: 'continue' },
    // ── Plot (the Python Plot module): charts in a document
    'plot.call': ({ id, method, args }) => { const d = docOf(id); const out = plotCall(d, String(method), args ?? {}); env.refresh?.(d); return out; },
    'plot.svg': async ({ id, chart }) => { const d = docOf(id); await recomputeDoc(d); const c = chart ?? plotCall(d, 'list').at(-1); return chartSvgOf(d, c) ?? fail(`no chart ${c}`, 'ValueError'); },
    'plot.save': async ({ id, chart, path }) => {
      const d = docOf(id); await recomputeDoc(d); const c = chart ?? plotCall(d, 'list').at(-1);
      const svg = chartSvgOf(d, c) ?? fail(`no chart ${c}`, 'ValueError');
      if (!/\.png$/i.test(String(path))) return env.writeFile(path, svg);
      if (typeof document === 'undefined') fail('PNG needs the program window; save as .svg', 'RuntimeError');
      return env.writeFile(path, await svgToPng(svg));
    },
    'plot.show': async ({ id, chart }) => { const d = docOf(id); const c = chart ?? plotCall(d, 'list').at(-1); if (!c) fail('no chart', 'ValueError'); await recomputeDoc(d); env.select?.([{ obj: c, sub: '' }]); await env.runCommand?.('plot.show'); return c; },
  };

  return {
    ops,
    shapes,
    /** Answers one call: { ok: true, value } or { ok: false, error, kind }. */
    async call(op, args) {
      const fn = ops[op];
      try {
        if (!fn) fail(`unknown call ${op}`, 'NotImplementedError');
        const value = await fn(args ?? {});
        return { ok: true, value: value === undefined ? null : value };
      } catch (error) {
        return { ok: false, error: String(error?.message ?? error), kind: error instanceof HostError ? error.kind : 'RuntimeError' };
      }
    },
    /**
     * Answers at once when the call needs no waiting (the answer object), else gives a promise of it. Python
     * running on the main thread (src/py/inline.js) uses this: most calls finish here without a wait.
     */
    callNow(op, args) {
      const wrong = (error) => ({ ok: false, error: String(error?.message ?? error), kind: error instanceof HostError ? error.kind : 'RuntimeError' });
      const fn = ops[op];
      try {
        if (!fn) fail(`unknown call ${op}`, 'NotImplementedError');
        const value = fn(args ?? {});
        if (value && typeof value.then === 'function') return value.then((v) => ({ ok: true, value: v === undefined ? null : v }), wrong);
        return { ok: true, value: value === undefined ? null : value };
      } catch (error) {
        return wrong(error);
      }
    },
    /** Lets go of every shape handle (a new Python session). */
    reset() { shapes.clear(); },
    idOf,
  };
}

/** Python modules that the scripts import (names in the console's tab completion and the guide). */
export const PYTHON_MODULES = ['App', 'Gui', 'Part', 'Sketcher', 'Mesh', 'Draft', 'Spreadsheet', 'Plot', 'Units'];
