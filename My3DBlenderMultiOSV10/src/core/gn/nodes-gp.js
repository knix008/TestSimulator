// Nodes for drawn lines in layers.
import { attrOf, curvesPart, gpPart, instancesPart, joinParts, linesOfLayer, positions, withAttr } from './geometry.js';
import { curveCount } from './curves.js';
import { ctxOf, evaluate, selected, source } from './field.js';
import { deep, deepPart, eachLayer } from './each.js';
import { keepPart } from './pick.js';
import { realizeSet, setOfRef } from './realize.js';
import { gather, IDENTITY, WIDTH } from './types.js';

const G = 'GeometryNode';
const noCurves = () => curvesPart(new Int32Array(1), new Float64Array(0));
const copy = (part) => withAttr(part, '.none', null);

/** A column with some of its elements given new values. */
function written(part, name, domain, type, list, data, fallback) {
  const w = WIDTH[type]; const had = part.attrs.get(name); const n = data.length / w;
  if (list.length === n) return withAttr(part, name, attrOf(domain, type, data.slice()));
  const out = new Float64Array(n * w); if (had?.domain === domain && had.type === type) out.set(had.data); else for (let i = 0; i < out.length; i++) out[i] = Array.isArray(fallback) ? fallback[i % w] : fallback;
  for (const i of list) for (let k = 0; k < w; k++) out[i * w + k] = data[i * w + k];
  return withAttr(part, name, attrOf(domain, type, out));
}

function toLines(n) {
  const pick = n.f('Selection'); const asLayers = n.s('Instances as Layers');
  if (!asLayers) return { 'Grease Pencil': deep(n.geo('Curves'), (set) => {
    const { curves, ...rest } = set; if (!curves) return set;
    const kept = keepPart(curves, evaluate(pick, ctxOf(curves, 'CURVE')), 'CURVE'); const lines = kept === undefined ? copy(curves) : kept;
    return lines ? { ...rest, gp: gpPart([{ name: '', opacity: 1, curves: lines }], new Map(), curves.materials) } : rest;
  }) };
  const set = n.geo('Curves'); const { instances, curves, ...rest } = set; if (!instances) return { 'Grease Pencil': { ...rest, name: set.name } };
  const list = selected(pick, ctxOf(instances, 'INSTANCE')); const at = positions(instances); const materials = []; const slots = new Map();
  const layers = []; const taken = [];
  for (const i of list) {
    const inner = setOfRef(instances.refs[instances.handles[i]]); const own = inner && realizeSet(inner).curves;
    if (!own || !curveCount(own)) continue;
    const index = own.attrs.get('material_index')?.data; const own2 = own.materials.length ? own.materials : [null];
    const slot = own2.map((m) => { if (!slots.has(m)) { if (m !== null) { slots.set(m, materials.length); materials.push(m); } else slots.set(m, 0); } return slots.get(m); });
    const lines = withAttr(own, 'material_index', attrOf('CURVE', 'INT', Int32Array.from({ length: curveCount(own) }, (_, c) => slot[Math.max(0, Math.min(slot.length - 1, index ? index[c] : 0))])));
    layers.push({ name: inner.name ?? '', opacity: 1, matrix: Array.from(at.subarray(i * 16, i * 16 + 16)), curves: lines }); taken.push(i);
  }
  if (!layers.length) return { 'Grease Pencil': { ...rest, name: set.name } };
  const attrs = new Map(); for (const [name, a] of instances.attrs) if (name !== 'instance_transform') attrs.set(name, { ...a, domain: 'LAYER', data: gather(a.data, WIDTH[a.type], Int32Array.from(taken)) });
  return { 'Grease Pencil': { ...rest, name: set.name, gp: gpPart(layers, attrs, materials) } };
}

function toCurves(n) {
  const pick = n.f('Selection'); const asInstances = n.s('Layers as Instances');
  return { Curves: deep(n.geo('Grease Pencil'), (set) => {
    const { gp, ...rest } = set; if (!gp) return set;
    const on = evaluate(pick, ctxOf(gp, 'LAYER')); const layers = gp.layers.map((l, i) => ({ l, i })).filter(({ i }) => on[i]);
    // As in the reference, the first one taken gets the named values of layer 0, the next one those of layer 1, whichever layers were chosen.
    const opacity = (n2, x) => attrOf(n2, 'VALUE', x);
    if (asInstances) {
      const all = layers.map(({ l }) => l); if (!all.length) return rest; const taken = Int32Array.from(layers, (_, k) => k);
      const refs = all.map((l) => (curveCount(l.curves) ? { set: { name: l.name, curves: { ...copy(l.curves), materials: gp.materials } } } : null));
      const attrs = new Map([...gp.attrs].map(([name, a]) => [name, { ...a, domain: 'INSTANCE', data: gather(a.data, WIDTH[a.type], taken) }])); attrs.set('opacity', opacity('INSTANCE', Float64Array.from(all, (l) => l.opacity ?? 1)));
      const made = instancesPart(refs, Int32Array.from(all, (_, i) => i), Float64Array.from(all.flatMap((l) => Array.from(l.matrix ?? IDENTITY))), attrs);
      return { ...rest, instances: set.instances ? joinParts([set.instances, made]) : made };
    }
    const parts = layers.map(({ l }, i) => ({ l, i })).filter(({ l }) => curveCount(l.curves)).map(({ l, i }) => {
      const n2 = positions(l.curves).length / 3; const own = l.curves.attrs.get('opacity')?.data; let out = { ...copy(linesOfLayer(l)), materials: gp.materials };
      for (const [name, a] of gp.attrs) if (!out.attrs.has(name)) out = withAttr(out, name, { ...a, domain: 'POINT', data: gather(a.data, WIDTH[a.type], new Int32Array(n2).fill(i)) });
      return withAttr(out, 'opacity', opacity('POINT', Float64Array.from({ length: n2 }, (_, k) => (l.opacity ?? 1) * (own ? own[k] : 1))));
    });
    return parts.length ? { ...rest, curves: parts.length > 1 ? joinParts(parts) : parts[0] } : rest;
  }) };
}

function mergeLayers(n) {
  const pick = n.f('Selection'); const group = n.p.mode === 'MERGE_BY_ID' ? n.f('Group ID') : null;
  return { 'Grease Pencil': deepPart(n.geo('Grease Pencil'), 'gp', (gp) => {
    const ctx = ctxOf(gp, 'LAYER'); const on = evaluate(pick, ctx); const id = group && evaluate(group, ctx); const rows = []; const seen = new Map();
    gp.layers.forEach((l, i) => { if (!on[i]) { rows.push([i]); return; } const k = id ? id[i] : l.name; if (seen.has(k)) seen.get(k).push(i); else { const row = [i]; seen.set(k, row); rows.push(row); } });
    if (rows.length === gp.layers.length) return gp;
    const layers = rows.map((row) => { const l = gp.layers[row[0]]; const full = row.map((i) => gp.layers[i].curves).filter(curveCount); return { ...l, curves: full.length > 1 ? joinParts(full) : full[0] ?? noCurves() }; });
    const attrs = new Map(); for (const [name, a] of gp.attrs) attrs.set(name, merged(a, rows));
    return gpPart(layers, attrs, gp.materials, gp.depth);
  }) };
}
/** One value for each group: the middle of theirs, or the first where there is no middle. */
function merged(a, rows) {
  const w = WIDTH[a.type]; if (!(a.data instanceof Float64Array)) return { ...a, data: gather(a.data, w, Int32Array.from(rows, (r) => r[0])) };
  const data = new Float64Array(rows.length * w); rows.forEach((row, r) => { for (const i of row) for (let k = 0; k < w; k++) data[r * w + k] += a.data[i * w + k] / row.length; });
  return { ...a, data };
}

/** fn(curves) for the lines of every layer, inside instances too. */
const onLines = (n, fn) => ({ 'Grease Pencil': deepPart(n.geo('Grease Pencil'), 'gp', (gp) => eachLayer(gp, fn)) });
function setColour(n) {
  const fill = n.p.mode === 'FILL'; const domain = fill ? 'CURVE' : 'POINT'; const [pick, color, opacity] = [n.f('Selection'), n.f('Color'), n.f('Opacity')];
  return onLines(n, (c) => {
    const ctx = ctxOf(c, domain); const list = selected(pick, ctx);
    return written(written(c, fill ? 'fill_color' : 'vertex_color', domain, 'COLOR', list, evaluate(color, ctx), 0), fill ? 'fill_opacity' : 'opacity', domain, 'VALUE', list, evaluate(opacity, ctx), 1);
  });
}
function setSoftness(n) {
  const [pick, soft] = [n.f('Selection'), n.f('Softness')];
  return onLines(n, (c) => { const ctx = ctxOf(c, 'CURVE'); const list = selected(pick, ctx); return written(c, 'softness', 'CURVE', 'VALUE', list, evaluate(soft, ctx), 0); });
}
const setDepth = (n) => ({ 'Grease Pencil': deepPart(n.geo('Grease Pencil'), 'gp', (gp) => gpPart(gp.layers, gp.attrs, gp.materials, n.p.depth_order)) });
/** Whether an element is on a layer of that name. */
const named = (n) => { const name = n.s('Name'); return { Selection: source('BOOLEAN', (ctx) => {
  const { part } = ctx; const out = new Uint8Array(ctx.n);
  if (part?.kind === 'gp') part.layers.forEach((l, i) => { out[i] = l.name === name ? 1 : 0; }); else if (part?.layer) out.fill(part.layer.gp.layers[part.layer.index].name === name ? 1 : 0);
  return out;
}) }; };

export const gpNodes = {
  [`${G}CurvesToGreasePencil`]: toLines, [`${G}GreasePencilToCurves`]: toCurves, [`${G}MergeLayers`]: mergeLayers,
  [`${G}SetGreasePencilColor`]: setColour, [`${G}SetGreasePencilSoftness`]: setSoftness, [`${G}SetGreasePencilDepth`]: setDepth,
  [`${G}InputNamedLayerSelection`]: named,
};
