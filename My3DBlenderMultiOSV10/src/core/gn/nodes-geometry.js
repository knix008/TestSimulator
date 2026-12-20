// Nodes for any geometry: named and captured values, moving, joining, deleting, sorting, materials.
import { adapt, attrOf, boundsOf, curvesPart, domainSize, isEmptySet, joinSets, meshFromLists, movePart, movePoints, moveSet, PARTS, pickIndex, pointAt, pointsPart, positions, range, setOf, startsOf, withAttr, withAttrs, emptySet, linesOfLayer } from './geometry.js';
import { constant, ctxOf, evaluate, makeOp, selected } from './field.js';
import { ATTRIBUTE, onOwn, turned } from './inputs.js';
import { curvesPart as makeCurves } from './geometry.js';
import { column, filled, fromByte, gather, matInv, matMul, matOf, matPoint, STORED_AS, toByte, WIDTH, zeroOf } from './types.js';
import { byLayer, deep, eachLayer, eachPart, hidden } from './each.js';
import { keepPart, pickCurves, pickInstances, pickLayers, pickMesh, pickPoints } from './pick.js';
import { BEZIER, curveType, drawnLayout, drawnPoints, newCurves, numberAt, POLY, settleHandles, tidy, toDrawn } from './curves.js';
import { typeOf } from './sockets.js';
import { mixIds, realizeSet, setOfRef } from './realize.js';
import { mergePoints, mergeVerts } from './merge.js';
import { boxMesh } from './shapes.js';
import { inSteps, wholeHull } from './hull.js';

const G = 'GeometryNode';
const own = { mesh: { position: ['POINT', 'VECTOR'], material_index: ['FACE', 'INT'], sharp_face: ['FACE', 'BOOLEAN'], sharp_edge: ['EDGE', 'BOOLEAN'] }, curves: { position: ['POINT', 'VECTOR'], handle_left: ['POINT', 'VECTOR'], handle_right: ['POINT', 'VECTOR'], handle_type_left: ['POINT', 'INT', 'INT8'], handle_type_right: ['POINT', 'INT', 'INT8'], radius: ['POINT', 'VALUE'], tilt: ['POINT', 'VALUE'], nurbs_weight: ['POINT', 'VALUE'], id: ['POINT', 'INT'], resolution: ['CURVE', 'INT'], cyclic: ['CURVE', 'BOOLEAN'], curve_type: ['CURVE', 'INT', 'INT8'], normal_mode: ['CURVE', 'INT', 'INT8'], nurbs_order: ['CURVE', 'INT', 'INT8'], knots_mode: ['CURVE', 'INT', 'INT8'], surface_uv_coordinate: ['CURVE', 'VECTOR', 'FLOAT2'], material_index: ['CURVE', 'INT'] }, points: { position: ['POINT', 'VECTOR'], radius: ['POINT', 'VALUE'], id: ['POINT', 'INT'] }, instances: { instance_transform: ['INSTANCE', 'MATRIX'], id: ['INSTANCE', 'INT'] }, gp: {}, volume: {} };
/** A column as a narrower way of storing it leaves it. */
export function narrowed(data, as) {
  if (as === 'FLOAT2') { const out = data.slice(); for (let i = 2; i < out.length; i += 3) out[i] = 0; return out; }
  if (as === 'BYTE_COLOR') return data.map((x, i) => (i % 4 === 3 ? Math.round(Math.max(0, Math.min(1, x)) * 255) / 255 : fromByte(toByte(x))));
  if (as === 'INT8') return data.map((x) => Math.max(-128, Math.min(127, x)));
  return data;
}
/** A part with values of a field in a named column, where the selection is on. */
export function store(part, name, domain, type, field, selection, as = undefined) {
  const ctx = ctxOf(part, domain); const list = selection ? selected(selection, ctx) : null;
  if (list && !list.length && ctx.n) { if (part.attrs.has(name)) return part; return withAttr(part, name, attrOf(domain, type, column(type, ctx.n), as)); }
  const data = narrowed(evaluate(field, ctx), as); const old = part.attrs.get(name);
  let out = data;
  if (list && list.length < ctx.n) {
    let base = old ? adapt(part, old.data, old.type, old.domain, domain) : null; if (base) base = turned(old.type, type, base);
    const w = WIDTH[type]; out = base ? base.slice() : filledNothing(type, ctx.n);
    for (const i of list) for (let k = 0; k < w; k++) out[i * w + k] = data[i * w + k];
  }
  const made = attrOf(domain, type, out, as);
  if (domain === 'POINT' && type === 'VALUE' && old?.vg) made.vg = true;
  return withAttr(part, name, made);
}
const filledNothing = (type, n) => { const out = column(type, n); const z = zeroOf(type); if (Array.isArray(z)) for (let i = 0; i < n; i++) out.set(z, i * z.length); return out; };

function storeNamed(n) {
  const name = n.s('Name'); const { domain } = n.p; const set = n.geo('Geometry');
  if (!name) return { Geometry: set };
  if (name.startsWith('.a')) { n.warn('Names that begin with ".a" are kept for values of the tree itself'); return { Geometry: set }; }
  const type = typeOf(n.p.data_type); const as = ['FLOAT2', 'BYTE_COLOR', 'INT8'].includes(n.p.data_type) ? n.p.data_type : undefined;
  const [value, pick] = [n.f('Value', type), n.f('Selection')];
  let failed = false;
  const put = (part) => {
    const fixed = own[part.kind]?.[name];
    if (!fixed) return store(part, name, domain, type, value, pick, as);
    if (fixed[0] !== domain) { failed = true; return part; }
    const made = store(part, name, domain, fixed[1], n.f('Value', type).type === fixed[1] ? value : constantOr(value, fixed[1]), pick, fixed[2]);
    return part.kind === 'curves' && curveType(part).includes(BEZIER) && /position|handle/.test(name) ? settleHandles(made) : made;
  };
  const out = domain === 'INSTANCE' || domain === 'LAYER' ? eachPart(set, domain, put) : deep(set, (s) => eachPart(s, domain, put));
  if (failed) n.warn(`Failed to write to attribute "${name}" with domain "${domain}" and type "${n.p.data_type}"`);
  return { Geometry: out };
}
import { toType } from './field.js';
const constantOr = (field, type) => toType(field, type);

function capture(n) {
  const { domain } = n.p; const items = n.p.capture_items ?? []; const set = n.geo('Geometry'); const out = {}; const made = [];
  for (const x of items) { const type = typeOf(x.type); const h = hidden(n, x.name, type); out[x.name] = h.field; made.push([h.id, type, n.f(x.name, type)]); }
  const put = (part) => withAttrs(part, made.map(([id, type, field]) => [id, attrOf(domain, type, evaluate(field, ctxOf(part, domain)))]));
  out.Geometry = domain === 'INSTANCE' || domain === 'LAYER' ? eachPart(set, domain, put) : deep(set, (s) => eachPart(s, domain, put));
  return out;
}

const KEEP_ALWAYS = new Set(['position', 'instance_transform']);
function removeNamed(n) {
  const name = n.s('Name'); const set = n.geo('Geometry'); if (!name) return { Geometry: set };
  const test = n.p.pattern_mode === 'WILDCARD' && name.includes('*') ? ((i) => { const [a, b] = [name.slice(0, i), name.slice(i + 1)]; return (x) => x.startsWith(a) && x.endsWith(b) && x.length >= a.length + b.length; })(name.indexOf('*')) : (x) => x === name;
  let [gone, kept] = [false, false];
  const strip = (part) => { let out = part; for (const k of part.attrs.keys()) if (!k.startsWith('.a/') && test(k)) { if (KEEP_ALWAYS.has(k)) kept = true; else { out = withAttr(out, k, null); gone = true; } } return out; };
  const go = (s) => { const out = { ...s }; for (const kind of PARTS) if (s[kind] && kind !== 'volume') out[kind] = kind === 'gp' ? strip(eachLayer(s.gp, strip)) : strip(s[kind]); return out; };
  const out = deep({ ...set, instances: set.instances && strip(set.instances) }, go); if (!out.instances) delete out.instances;
  if (kept) n.warn(`Cannot remove built-in attributes: "${name}"`, 'WARNING'); else if (!gone) n.warn(`Attribute does not exist: "${name}"`, 'WARNING');
  return { Geometry: out };
}

// ─────────────── moving
/** Points moved to new places; the handles of Bézier curves go with them. */
export function placePoints(part, list, at) {
  const old = positions(part); const next = old.slice(); for (const i of list) for (let k = 0; k < 3; k++) next[i * 3 + k] = at[i * 3 + k];
  let out = withAttr(part, 'position', attrOf('POINT', 'VECTOR', next));
  if (part.extra && part.kind === 'mesh') out.extra = part.extra;
  if (part.kind === 'curves' && curveType(part).includes(BEZIER)) {
    for (const name of ['handle_left', 'handle_right']) { const a = part.attrs.get(name); if (!a) continue; const d = a.data.slice(); for (const i of list) for (let k = 0; k < 3; k++) d[i * 3 + k] += next[i * 3 + k] - old[i * 3 + k]; out = withAttr(out, name, { ...a, data: d }); }
    out = settleHandles(out);
  }
  return out;
}
function setPosition(n) {
  const [pick, at, by] = [n.f('Selection'), n.f('Position'), n.f('Offset')]; const set = n.geo('Geometry');
  const out = eachPart(set, 'POINT', (part, ctx) => { const list = selected(pick, ctx); if (!list.length) return part; const [p, o] = [evaluate(at, ctx), evaluate(by, ctx)]; const sum = new Float64Array(p.length); for (let i = 0; i < p.length; i++) sum[i] = p[i] + o[i]; return placePoints(part, list, sum); });
  if (set.instances) { const part = set.instances; const ctx = ctxOf(part, 'INSTANCE'); const list = selected(pick, ctx); const [p, o] = [evaluate(at, ctx), evaluate(by, ctx)]; const t = positions(part).slice(); for (const i of list) for (let k = 0; k < 3; k++) t[i * 16 + 12 + k] = p[i * 3 + k] + o[i * 3 + k]; out.instances = withAttr(part, 'instance_transform', attrOf('INSTANCE', 'MATRIX', t)); }
  return { Geometry: out };
}
function transform(n) {
  const m = n.p.mode === 'MATRIX' ? n.s('Transform') : matOf(n.s('Translation'), n.s('Rotation'), n.s('Scale'));
  return { Geometry: moveSet(n.geo('Geometry'), m) };
}

// ─────────────── size
const reach = (bounds, p, r) => { for (let i = 0; i < p.length / 3; i++) for (let k = 0; k < 3; k++) { const x = p[i * 3 + k]; const w = r ? r[i] : 0; if (x - w < bounds.min[k]) bounds.min[k] = x - w; if (x + w > bounds.max[k]) bounds.max[k] = x + w; } };
/** The box round a geometry, its instances left out; null when there is nothing. */
export function boundsOfSet(set, withRadius = true) {
  const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  if (set.mesh) reach(b, positions(set.mesh));
  const line = (c) => { const r = withRadius ? (c.attrs.has('radius') ? toDrawn(c, numberAt(c, 'radius', 0.01), 1) : new Float64Array(drawnPoints(c).length / 3).fill(0.01)) : null; reach(b, drawnPoints(c), r); };
  if (set.curves) line(set.curves);
  if (set.points) reach(b, positions(set.points), withRadius ? (set.points.attrs.has('radius') ? numberAt(set.points, 'radius', 0.01) : new Float64Array(set.points.n).fill(0.01)) : null);
  if (set.gp) for (const l of set.gp.layers) line(l.curves);
  if (set.volume) for (const { grid } of set.volume.grids) { const g = grid.bounds?.(); if (g) reach(b, Float64Array.from([...g.min, ...g.max])); }
  return b.min[0] > b.max[0] ? null : b;
}
function boundBox(n) {
  const set = n.geo('Geometry'); const radius = Boolean(n.s('Use Radius')); const b = boundsOfSet(set, radius);
  const box = (s) => { const q = boundsOfSet(s, radius); return q ? { name: s.name, mesh: boxMesh(q.min, q.max) } : { name: s.name }; };
  return { 'Bounding Box': deep(set, box), Min: constant('VECTOR', b ? b.min : [0, 0, 0]), Max: constant('VECTOR', b ? b.max : [0, 0, 0]) };
}
/** Every point of a geometry, its instances' too, for what wraps round them. */
export function allPoints(set, out = [], m = null) {
  const take = (p) => { const q = m ? movePoints(p, m) : p; for (let i = 0; i < q.length; i += 3) out.push([q[i], q[i + 1], q[i + 2]]); };
  if (set.mesh) take(positions(set.mesh)); if (set.points) take(positions(set.points)); if (set.curves) take(drawnPoints(set.curves)); if (set.gp) for (const l of set.gp.layers) take(drawnPoints(linesOfLayer(l)));
  const inst = set.instances; if (inst) for (let i = 0; i < inst.n; i++) { const s = setOfRef(inst.refs[inst.handles[i]]); const own2 = positions(inst).subarray(i * 16, i * 16 + 16); if (s) allPoints(s, out, m ? matMul(m, own2) : own2); }
  return out;
}
function hullOf(whole) {
  const { instances, gp, ...set } = whole; if (gp) { const out = isEmptySet(set) ? { name: set.name } : hullOf(set); out.instances = byLayer(gp, 'mesh', (curves) => hullOf({ name: '', curves }).mesh, { attrs: false }); return out; }
  const points = allPoints(set);
  const seen = new Set(); const list = points.filter((p) => { const k = p.join(); if (seen.has(k)) return false; seen.add(k); return true; });
  if (!list.length) return { name: set.name };
  let part;
  if (list.length === 1) part = meshFromLists(list[0], []); else if (list.length === 2) part = meshFromLists(list.flat(), [], [0, 1]);
  else { const h = wholeHull(list); part = h ? meshFromLists(h.verts.flatMap((i) => list[i]), h.faces) : flatHull(list); }
  if (set.mesh) {
    part.materials = set.mesh.materials; const size = { POINT: part.topo.nv, EDGE: part.topo.ne, FACE: part.topo.nf, CORNER: part.topo.nc };
    for (const [name, a] of set.mesh.attrs) if (!part.attrs.has(name) && name !== 'custom_normal') part.attrs.set(name, { ...a, data: filled(a.type, a.type === 'COLOR' ? [1, 1, 1, 1] : zeroOf(a.type), size[a.domain]) });
  } else part.materials = [null];
  if (part.topo.nf) part.attrs.set('sharp_face', attrOf('FACE', 'BOOLEAN', new Uint8Array(part.topo.nf).fill(1)));
  return setOf(part, set.name);
}
const hull = (n) => ({ 'Convex Hull': deep(n.geo('Geometry'), hullOf) });
/** Points all in one plane, or on one line. */
function flatHull(points) {
  const q = inSteps(points); const list = points.map((p, i) => Object.assign([q[i * 3], q[i * 3 + 1], q[i * 3 + 2]], { is: p }));
  const o = list[0]; const far = list.reduce((a, p) => (Math.hypot(p[0] - o[0], p[1] - o[1], p[2] - o[2]) > Math.hypot(a[0] - o[0], a[1] - o[1], a[2] - o[2]) ? p : a), o);
  const x = norm3(minus(far, o)); let best = null; let d = 0; for (const p of list) { const v = minus(p, o); const q = minus(v, x.map((c) => c * (v[0] * x[0] + v[1] * x[1] + v[2] * x[2]))); const l = Math.hypot(...q); if (l > d) { d = l; best = q; } }
  if (d < 1e-7) { const s = list.map((p) => [(p[0] - o[0]) * x[0] + (p[1] - o[1]) * x[1] + (p[2] - o[2]) * x[2], p]).sort((a, b) => a[0] - b[0]); return meshFromLists([...s[0][1].is, ...s[s.length - 1][1].is], [], [0, 1]); }
  const y = norm3(best); const at = list.map((p) => { const v = minus(p, o); return [v[0] * x[0] + v[1] * x[1] + v[2] * x[2], v[0] * y[0] + v[1] * y[1] + v[2] * y[2], p]; }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const side = (pts) => { const r = []; for (const p of pts) { while (r.length > 1 && (r[r.length - 1][0] - r[r.length - 2][0]) * (p[1] - r[r.length - 2][1]) - (r[r.length - 1][1] - r[r.length - 2][1]) * (p[0] - r[r.length - 2][0]) <= 1e-6) r.pop(); r.push(p); } r.pop(); return r; };
  const ring = [...side(at), ...side([...at].reverse())]; const turn = ring.map((_, i) => i); return meshFromLists(ring.flatMap((p) => p[2].is), [turn, [0, ...turn.slice(1).reverse()]]);
}
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; const norm3 = (v) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };

// ─────────────── taking away
const DOWN = { SPLINE: 'CURVE' };
function keepSet(set, pick, domain, mode, flip) {
  const go = (s) => {
    const out = { ...s };
    for (const kind of ['mesh', 'curves', 'points', 'instances', 'gp']) {
      const part = s[kind]; if (!part) continue;
      if (kind === 'gp' && domain !== 'LAYER') { if (domain === 'POINT' || domain === 'CURVE') out.gp = eachLayer(part, (c) => keepPart(c, flags(c), domain, mode) ?? curvesPart(new Int32Array(1), new Float64Array(0), { materials: c.materials })); continue; }
      if (domainSize(part, domain) === undefined) continue;
      const f = flags(part); if (f.every((x) => x)) continue;
      const made = keepPart(part, f, domain, mode); if (made === null) continue; if (made) out[kind] = made; else delete out[kind];
    }
    return out;
  };
  const flags = (part) => { const f = evaluate(pick, ctxOf(part, domain)); return flip ? f.map((x) => (x ? 0 : 1)) : f; };
  return domain === 'INSTANCE' || domain === 'LAYER' ? go(set) : deep(set, go);
}

/** What the instances show, listed in the order they first show it; what none shows is left out. */
const inOrder = (part) => { const at = new Map(); const handles = part.handles.map((h) => { if (!at.has(h)) at.set(h, at.size); return at.get(h); }); return { ...part, handles, refs: [...at.keys()].map((h) => part.refs[h]) }; };
function duplicate(n) {
  const domain = DOWN[n.p.domain] ?? n.p.domain; const [pick, amount] = [n.f('Selection'), n.f('Amount')]; const h = hidden(n, 'Duplicate Index', 'INT');
  const plan = (part) => { const ctx = ctxOf(part, domain); const [s, a] = [evaluate(pick, ctx), evaluate(amount, ctx)]; const list = []; const nth = []; for (let i = 0; i < ctx.n; i++) if (s[i]) for (let k = 0; k < a[i]; k++) { list.push(i); nth.push(k); } return { list: Int32Array.from(list), nth: Int32Array.from(nth) }; };
  const tag = (part, nth, on) => withAttr(part, h.id, attrOf(on, 'INT', nth));
  /** Copies of a thing with an id get ids of their own; the first keeps it. */
  const ids = (part, nth, span) => { const a = part.attrs.get('id'); if (!a) return part; const data = a.data.slice(); for (let i = 0; i < nth.length; i++) if (nth[i]) { const [x, y] = span ? span(i) : [i, i + 1]; for (let k = x; k < y; k++) data[k] = mixIds(data[k], nth[i]); } return withAttr(part, 'id', { ...a, data }); };
  const go = (s) => {
    const out = { name: s.name };
    const one = (part) => {
      const { list, nth } = plan(part); if (!list.length) return null;
      if (domain === 'POINT') {
        if (part.kind === 'mesh') { const none = new Int32Array(0); return tag(ids(apart(part, list, none, none, new Int32Array(1), none, none, none), nth), nth, 'POINT'); }
        if (part.kind === 'points') return tag(ids(pickPoints(part, list), nth), nth, 'POINT');
        const of = new Int32Array(domainSize(part, 'POINT')); for (let c = 0; c < part.start.length - 1; c++) of.fill(c, part.start[c], part.start[c + 1]);
        const attrs = new Map(); for (const [k, a] of part.attrs) attrs.set(k, { ...a, data: gather(a.data, WIDTH[a.type], a.domain === 'POINT' ? list : list.map((i) => of[i])) });
        return tag(ids(curvesPart(range(list.length + 1), attrs.get('position').data, { attrs, materials: part.materials }), nth), nth, 'POINT');
      }
      if (domain === 'CURVE') { const made = pickCurves(part, list); return tag(ids(made, nth, (i) => [made.start[i], made.start[i + 1]]), nth, 'CURVE'); }
      if (domain === 'EDGE') { const t = part.topo; const verts = new Int32Array(list.length * 2); for (let i = 0; i < list.length; i++) { verts[i * 2] = t.edges[list[i] * 2]; verts[i * 2 + 1] = t.edges[list[i] * 2 + 1]; } return tag(ids(apart(part, verts, range(verts.length), list, startsOf([]), new Int32Array(0), new Int32Array(0), new Int32Array(0)), nth, (i) => [i * 2, i * 2 + 2]), nth, 'EDGE'); }
      const t = part.topo; const start = startsOf(Array.from(list, (f) => t.faceStart[f + 1] - t.faceStart[f])); const nc = start[list.length]; const corners = new Int32Array(nc); const ends = new Int32Array(nc * 2);
      for (let i = 0; i < list.length; i++) { const size = start[i + 1] - start[i]; for (let k = 0; k < size; k++) { corners[start[i] + k] = t.faceStart[list[i]] + k; ends[(start[i] + k) * 2] = start[i] + k; ends[(start[i] + k) * 2 + 1] = start[i] + ((k + 1) % size); } }
      return tag(ids(apart(part, corners.map((c) => t.cornerVert[c]), ends, corners.map((c) => t.cornerEdge[c]), start, range(nc), corners, list), nth, (i) => [start[i], start[i + 1]]), nth, 'FACE');
    };
    for (const kind of ['mesh', 'curves', 'points', 'instances', 'gp']) {
      const part = s[kind]; if (!part) continue;
      if (kind === 'gp' && domain !== 'LAYER') { if (domain === 'POINT' || domain === 'CURVE') out.gp = eachLayer(part, (c) => one(c) ?? curvesPart(new Int32Array(1), new Float64Array(0))); continue; }
      if (domainSize(part, domain) === undefined) continue;
      if (kind === 'instances' || kind === 'gp') { const { list, nth } = plan(part); if (list.length) out[kind] = tag(kind === 'gp' ? pickLayers(part, list) : ids(inOrder(pickInstances(part, list)), nth), nth, domain); continue; }
      const made = one(part); if (made) out[kind] = made;
    }
    return out;
  };
  return { Geometry: domain === 'INSTANCE' || domain === 'LAYER' ? go(n.geo('Geometry')) : deep(n.geo('Geometry'), go), 'Duplicate Index': h.field };
}
import { Topo, carry } from './geometry.js';
const apart = (mesh, verts, ends, edges, faceStart, cornerVert, corners, faces) => ({ kind: 'mesh', topo: new Topo(verts.length, ends, faceStart, cornerVert, range(corners.length)), attrs: carry(mesh.attrs, { POINT: verts, ...(edges.length ? { EDGE: edges } : {}), ...(faces.length ? { FACE: faces, CORNER: corners } : {}) }), materials: [], extra: null });

// ─────────────── order and groups
function sortElements(n) {
  const { domain } = n.p; const [pick, group, weight] = [n.f('Selection'), n.f('Group ID'), n.f('Sort Weight')];
  const order = (part) => {
    const ctx = ctxOf(part, domain); const list = selected(pick, ctx); if (!list.length) return null;
    const [g, w] = [evaluate(group, ctx), evaluate(weight, ctx)];
    const sorted = Array.from(list).sort((a, b) => g[a] - g[b] || w[a] - w[b] || a - b);
    const out = range(ctx.n); list.forEach((to, i) => { out[to] = sorted[i]; }); return out;
  };
  const one = (part) => {
    const o = order(part); if (!o) return part;
    if (part.kind === 'points') return pickPoints(part, o);
    if (part.kind === 'instances') return pickInstances(part, o);
    if (part.kind === 'curves') return domain === 'CURVE' ? pickCurves(part, o) : part;
    const t = part.topo; return domain === 'POINT' ? pickMesh(part, o, range(t.ne), range(t.nf)) : domain === 'EDGE' ? pickMesh(part, range(t.nv), o, range(t.nf)) : domain === 'FACE' ? pickMesh(part, range(t.nv), range(t.ne), o) : part;
  };
  const go = (s) => { const out = { ...s }; for (const kind of ['mesh', 'curves', 'points', 'instances']) if (s[kind] && domainSize(s[kind], domain) !== undefined && !(kind === 'curves' && domain === 'POINT')) out[kind] = one(s[kind]); return out; };
  return { Geometry: domain === 'INSTANCE' ? go(n.geo('Geometry')) : deep(n.geo('Geometry'), go) };
}
function splitToInstances(n) {
  const { domain } = n.p; const [pick, group] = [n.f('Selection'), n.f('Group ID')]; const set = n.geo('Geometry'); const h = hidden(n, 'Group ID', 'INT');
  const refs = new Map(); const order = [];
  if (set.gp) n.warn('Input geometry has unsupported type: Grease Pencil');
  for (const kind of ['mesh', 'curves', 'points', 'instances']) {
    const part = set[kind]; if (!part || domainSize(part, domain) === undefined) continue;
    const ctx = ctxOf(part, domain); const [s, g] = [evaluate(pick, ctx), evaluate(group, ctx)];
    const ids = new Map(); for (let i = 0; i < ctx.n; i++) if (s[i]) { if (!ids.has(g[i])) ids.set(g[i], []); ids.get(g[i]).push(i); }
    for (const [id, list] of ids) { const keep = new Uint8Array(ctx.n); for (const i of list) keep[i] = 1; let made = keepPart(part, keep, domain, 'ALL'); if (!made) continue; if (kind === 'curves') made = tidy(made); if (!refs.has(id)) { refs.set(id, { name: set.name }); order.push(id); } refs.get(id)[kind] = made; }
  }
  if (!order.length) return { Instances: emptySet(), 'Group ID': h.field };
  const t = new Float64Array(order.length * 16); for (let i = 0; i < order.length; i++) t.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], i * 16);
  return { Instances: setOf(instancesPart(order.map((id) => ({ set: refs.get(id) })), range(order.length), t, new Map([[h.id, attrOf('INSTANCE', 'INT', Int32Array.from(order))]])), set.name), 'Group ID': h.field };
}
import { instancesPart } from './geometry.js';

// ─────────────── points
const radiusAttr = (data) => attrOf('POINT', 'VALUE', data);
function points(n) {
  const count = Math.max(0, n.s('Count')); if (!count) return { Points: emptySet() };
  const blank = pointsPart(count); const ctx = ctxOf(blank, 'POINT');
  const pos = evaluate(n.f('Position'), ctx); const r = evaluate(n.f('Radius'), ctx);
  return { Points: setOf(pointsPart(count, new Map([['position', attrOf('POINT', 'VECTOR', pos)], ['radius', radiusAttr(r)]]))) };
}
/** Points made from some elements, with the values those have. */
function pointsFrom(part, domain, list, pos, radius) {
  const attrs = new Map();
  for (const [name, a] of part.attrs) {
    if (['position', 'instance_transform', 'sharp_face', 'sharp_edge', 'material_index', 'custom_normal', 'radius'].includes(name)) continue;
    const data = adapt(part, a.data, a.type, a.domain, domain, a.as); if (data) attrs.set(name, { ...a, vg: undefined, domain: 'POINT', data: gather(data, WIDTH[a.type], list) });
  }
  attrs.set('position', attrOf('POINT', 'VECTOR', gather(pos, 3, list))); if (radius) attrs.set('radius', radiusAttr(gather(radius, 1, list)));
  return pointsPart(list.length, attrs, []);
}
const MODE_DOMAIN = { VERTICES: 'POINT', EDGES: 'EDGE', FACES: 'FACE', CORNERS: 'CORNER' };
function meshToPoints(n) {
  const domain = MODE_DOMAIN[n.p.mode]; const [pick, at, r] = [n.f('Selection'), n.f('Position'), n.f('Radius')];
  return { Points: deep(n.geo('Mesh'), (s) => { if (!s.mesh) return { name: s.name }; const ctx = ctxOf(s.mesh, domain); const list = selected(pick, ctx); if (!list.length) return { name: s.name }; return { name: s.name, points: pointsFrom(s.mesh, domain, list, evaluate(at, ctx), evaluate(r, ctx).map((x) => Math.max(0, x))) }; }) };
}
function instancesToPoints(n) {
  const set = n.geo('Instances'); const part = set.instances; if (!part) return { Points: emptySet() };
  const ctx = ctxOf(part, 'INSTANCE'); const list = selected(n.f('Selection'), ctx); if (!list.length) return { Points: emptySet() };
  const r = evaluate(n.f('Radius'), ctx); return { Points: setOf(pointsFrom(part, 'INSTANCE', list, evaluate(n.f('Position'), ctx), r), set.name) };
}
function pointsToVertices(n) {
  const pick = n.f('Selection');
  return { Mesh: deep(n.geo('Points'), (s) => { if (!s.points) return { name: s.name }; const list = selected(pick, ctxOf(s.points, 'POINT')); if (!list.length) return { name: s.name }; const p = list.length === s.points.n ? s.points : pickPoints(s.points, list); const attrs = new Map(p.attrs); attrs.delete('radius'); return { name: s.name, mesh: { kind: 'mesh', topo: new Topo(p.n, new Int32Array(0), new Int32Array(1), new Int32Array(0), new Int32Array(0)), attrs, materials: p.materials, extra: null } }; }) };
}

// ─────────────── materials and shading
const matDomain = { mesh: 'FACE', curves: 'CURVE', points: 'POINT' };
/** Where a part keeps material numbers. */
const slots = (part) => { const d = matDomain[part.kind]; return part.attrs.get('material_index')?.data ?? new Int32Array(domainSize(part, d)); };
function setMaterial(n) {
  const pick = n.f('Selection'); const material = n.s('Material') || null;
  const on = (part) => {
    const domain = matDomain[part.kind]; const ctx = ctxOf(part, domain);
    const f = evaluate(pick, ctx); const all = f.every((x) => x); if (all && part.kind !== 'mesh') { const out = withAttr(part, 'material_index', null); out.materials = [material]; return out; }
    if (!f.some((x) => x)) return part;
    const list = part.materials.length ? [...part.materials] : [null]; let at = part.materials.indexOf(material); if (at < 0) { at = list.length; list.push(material); }
    const out = withAttr(part, 'material_index', attrOf(domain, 'INT', Int32Array.from(slots(part), (x, i) => (f[i] ? at : x)))); out.materials = list; return out;
  };
  return { Geometry: deep(n.geo('Geometry'), (s) => { const out = { ...s }; for (const k of ['mesh', 'curves', 'points']) if (s[k]) out[k] = on(s[k]); if (s.volume) out.volume = { ...s.volume, materials: [material] }; if (s.gp) out.gp = gpMaterial(s.gp, pick, material); return out; }) };
}
function gpMaterial(gp, pick, material) {
  const list = gp.materials.length ? [...gp.materials] : [null]; let at = gp.materials.indexOf(material); if (at < 0) { if (gp.materials.length) { at = list.length; list.push(material); } else { at = 1; list.push(material); } }
  const out = eachLayer(gp, (c) => { const f = evaluate(pick, ctxOf(c, 'CURVE')); return f.some((x) => x) ? withAttr(c, 'material_index', attrOf('CURVE', 'INT', Int32Array.from(slots(c), (x, i) => (f[i] ? at : x)))) : c; });
  out.materials = list; return out;
}
/** A node that writes one column on the parts that have it. */
const writer = (geometry, value, name, type, kinds, opts = {}) => (n) => {
  const [pick, field] = [n.f('Selection'), n.f(value)]; const { domainOf, fix, top } = opts;
  const on = (part) => { const domain = domainOf(part, n); const sel = selected(pick, ctxOf(part, domain)); if (!sel.length) return part; let made = store(part, name, domain, type, fix ? fix(field) : field, pick); made = opts.after ? opts.after(made) : made; return made; };
  const go = (s) => { const out = { ...s }; for (const k of kinds) if (s[k]) out[k] = k === 'gp' ? eachLayer(s.gp, on) : on(s[k]); return out; };
  return { [geometry]: top ? go(n.geo(geometry)) : deep(n.geo(geometry), go) };
};
import { perElement } from './field.js';
const atLeastZero = (f) => perElement([f], [f.type], (x) => Math.max(0, x))[0];

function shadeSmooth(n) {
  const [pick, field] = [n.f('Selection'), n.f('Shade Smooth')]; const { domain } = n.p; const name = domain === 'FACE' ? 'sharp_face' : 'sharp_edge';
  const sharp = perElement([field], ['BOOLEAN'], (x) => (x ? 0 : 1))[0];
  return { Geometry: deep(n.geo('Geometry'), (s) => { if (!s.mesh) return s; const ctx = ctxOf(s.mesh, domain); if (!selected(pick, ctx).length) return s; const made = store(s.mesh, name, domain, 'BOOLEAN', sharp, pick); return { ...s, mesh: made.attrs.get(name).data.some((x) => x) ? made : withAttr(made, name, null) }; }) };
}
const materialSelection = (n) => { const m = n.s('Material') || null; return { Selection: makeOp([], ['BOOLEAN'], (ctx) => { const part = ctx.part; const d = part && matDomain[part.kind]; if (!d) return [null]; const at = new Set(); part.materials.forEach((x, i) => { if (x === m) at.add(i); }); if (!at.size) return [null]; const top = part.materials.length - 1; const own2 = Uint8Array.from(slots(part), (i) => (at.has(Math.max(0, Math.min(top, i))) ? 1 : 0)); return [ctx.domain === d ? own2 : ctx.adapt('BOOLEAN', own2, d)]; })[0] }; };

function mergeByDistance(n) {
  const [pick, far, mode] = [n.f('Selection'), n.s('Distance'), n.p.mode];
  return { Geometry: deep(n.geo('Geometry'), (s) => { const out = { ...s }; if (s.points) out.points = mergePoints(s.points, selected(pick, ctxOf(s.points, 'POINT')), far); if (s.mesh) out.mesh = mergeVerts(s.mesh, selected(pick, ctxOf(s.mesh, 'POINT')), far, mode === 'CONNECTED'); return out; }) };
}

export const geometryNodes = {
  [`${G}StoreNamedAttribute`]: storeNamed, [`${G}CaptureAttribute`]: capture, [`${G}RemoveAttribute`]: removeNamed,
  [`${G}SetPosition`]: setPosition, [`${G}Transform`]: transform, [`${G}BoundBox`]: boundBox, [`${G}ConvexHull`]: hull,
  [`${G}JoinGeometry`]: (n) => ({ Geometry: joinSets([...n.list('A'), ...n.list('B'), ...n.list('Geometry')].filter((s) => s && 'name' in s)) }),
  [`${G}DeleteGeometry`]: (n) => ({ Geometry: keepSet(n.geo('Geometry'), n.f('Selection'), n.p.domain, n.p.mode, true) }),
  [`${G}SeparateGeometry`]: (n) => ({ Selection: keepSet(n.geo('Geometry'), n.f('Selection'), n.p.domain, 'ALL', false), Inverted: keepSet(n.geo('Geometry'), n.f('Selection'), n.p.domain, 'ALL', true) }),
  [`${G}DuplicateElements`]: duplicate, [`${G}SortElements`]: sortElements, [`${G}SplitToInstances`]: splitToInstances, [`${G}MergeByDistance`]: mergeByDistance,
  [`${G}Points`]: points, [`${G}MeshToPoints`]: meshToPoints, [`${G}InstancesToPoints`]: instancesToPoints, [`${G}PointsToVertices`]: pointsToVertices,
  [`${G}SetMaterial`]: setMaterial, [`${G}MaterialSelection`]: materialSelection,
  [`${G}SetMaterialIndex`]: writer('Geometry', 'Material Index', 'material_index', 'INT', ['mesh', 'curves', 'points', 'gp'], { domainOf: (p) => matDomain[p.kind] }),
  [`${G}ReplaceMaterial`]: (n) => { const [a, b] = [n.s('Old') || null, n.s('New') || null]; return { Geometry: deep(n.geo('Geometry'), (s) => { const out = { ...s }; for (const k of PARTS) if (s[k]?.materials?.includes(a)) out[k] = { ...withAttr(s[k], '.none', null), materials: s[k].materials.map((m) => (m === a ? b : m)) }; return out; }) }; },
  [`${G}SetPointRadius`]: writer('Points', 'Radius', 'radius', 'VALUE', ['points'], { domainOf: () => 'POINT', fix: atLeastZero }),
  [`${G}SetID`]: writer('Geometry', 'ID', 'id', 'INT', ['mesh', 'curves', 'points', 'instances'], { domainOf: (p) => (p.kind === 'instances' ? 'INSTANCE' : 'POINT'), top: true }),
  [`${G}SetShadeSmooth`]: shadeSmooth,
  [`${G}SetGeometryName`]: (n) => ({ Geometry: { ...n.geo('Geometry'), name: n.s('Name') } }),
  [`${G}SeparateComponents`]: (n) => { const s = n.geo('Geometry'); const one = (k) => (s[k] ? setOf(s[k], s.name) : { name: s.name }); return { Mesh: one('mesh'), Curve: one('curves'), 'Grease Pencil': one('gp'), 'Point Cloud': one('points'), Volume: one('volume'), Instances: one('instances') }; },
  [`${G}RealizeInstances`]: (n) => { const set = n.geo('Geometry'); if (!set.instances) return { Geometry: set }; const ctx = ctxOf(set.instances, 'INSTANCE'); const all = evaluate(n.f('Realize All'), ctx); const depth = evaluate(n.f('Depth'), ctx); return { Geometry: realizeSet(set, { selection: evaluate(n.f('Selection'), ctx), depths: depth.map((d, i) => (all[i] ? -1 : d)) }) }; },
};
export { ATTRIBUTE, boundsOf, drawnLayout, isEmptySet, makeCurves, matInv, matPoint, movePart, newCurves, onOwn, pickIndex, pointAt, POLY, STORED_AS };
