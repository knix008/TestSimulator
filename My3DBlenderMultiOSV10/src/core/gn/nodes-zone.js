// Zones: rounds of a repeat, frames of a simulation, elements of a geometry, closures; and the node that bakes.
import { bakedValues, isBaking, offer } from './bakes.js';
import { hidden } from './each.js';
import { NodeRun, tools } from './eval.js';
import { asField, constant, ctxOf, evaluate, Field, selected, single } from './field.js';
import { attrOf, domainSize, emptySet, isEmptySet, joinSets, setOf, withAttr } from './geometry.js';
import { elementOf } from './pick.js';
import { typeOf } from './sockets.js';
import { captured, printOf, revived, settled } from './states.js';
import { coerce, column, isFieldType, readAt, WIDTH, zeroOf } from './types.js';

const G = 'GeometryNode';
const GEO = [{ name: 'Geometry', type: 'GEOMETRY' }];
const KEPT_FRAMES = 400;

/** The other end of a zone: the start that names this end, or the nearest one upstream where none does (trees from before ends were named). */
function startOf(n, startType) {
  const { index } = n.scope; const endType = n.node.type;
  if (index.starts?.has(n.node.id)) return index.starts.get(n.node.id);
  let found = null; for (const x of index.nodes.values()) if (x.type === startType && x.values?.paired_output === n.node.id) { found = x; break; }
  if (!found) {
    const into = new Map(); for (const l of n.scope.graph.links) if (l.muted) continue; else if (into.has(l.to)) into.get(l.to).push(l.from); else into.set(l.to, [l.from]);
    const seen = new Set();
    const walk = (id, depth) => {
      for (const from of into.get(id) ?? []) {
        if (seen.has(`${from}:${depth}`)) continue; seen.add(`${from}:${depth}`);
        const up = index.nodes.get(from); if (!up) continue;
        if (up.type === startType && depth === 0 && !up.values?.paired_output) return up;
        const hit = walk(from, depth + (up.type === endType ? 1 : up.type === startType ? -1 : 0)); if (hit) return hit;
      }
      return null;
    };
    found = walk(n.node.id, 0);
  }
  (index.starts ??= new Map()).set(n.node.id, found); return found;
}
const runOf = (scope, node) => new NodeRun(scope, node, tools.NODE_TYPES[node.type]);
/** What a node has in the input of an item. */
const read = (n, item, name = item.name) => { const type = typeOf(item.type); if (type === 'GEOMETRY') return n.geo(name); return isFieldType(type) ? n.f(name, type) : n.raw(name); };
const readAll = (n, items) => Object.fromEntries(items.map((x) => [x.name, read(n, x)]));
/** Items by name, for an output: the type asked for, whatever is there. */
const shaped = (items, values) => Object.fromEntries(items.map((x) => { const type = typeOf(x.type); const v = values?.[x.name]; return [x.name, type === 'GEOMETRY' ? v ?? emptySet() : isFieldType(type) ? asField(v ?? zeroOf(type), type) : v ?? zeroOf(type)]; }));

// ─────────────── looking into a round
const ROUNDS = new Map([['REPEAT_OUTPUT', 'REPEAT_INPUT'], ['SIM_OUTPUT', 'SIM_INPUT'], ['FOREACH_GEOMETRY_ELEMENT_OUTPUT', 'FOREACH_GEOMETRY_ELEMENT_INPUT']]);
/** Keeps the round of a zone that its "Inspection Index" names, or what makes it, for a viewer inside. */
const lookedAt = (n, start) => { const kept = n.scope.looked ??= new Map(); kept.delete(start.id); const index = n.node.type === 'SIM_OUTPUT' ? 0 : Math.round(n.p.inspection_index ?? 0); return (i, scope) => { if (i === index) kept.set(start.id, scope); }; };
/** The scope a node inside zones is looked at in: that of the rounds being inspected, from the outermost zone in. Null where such a round never ran. */
export function inspectedScope(scope, id) {
  const zones = []; const { nodes } = scope.index;
  for (const end of nodes.values()) {
    const startType = ROUNDS.get(end.type); if (!startType || end.muted) continue; const start = startOf(runOf(scope, end), startType);
    if (start && scope.fed(start.id).has(id) && end.id !== id && !scope.fed(end.id).has(id)) zones.push({ start, end });
  }
  zones.sort((a, b) => (scope.fed(a.start.id).has(b.start.id) ? -1 : scope.fed(b.start.id).has(a.start.id) ? 1 : 0));
  let at = scope; for (const z of zones) { at.outputs(z.end.id); const next = at.looked?.get(z.start.id); if (!next) return null; at = typeof next === 'function' ? next() : next; }
  return at;
}

// ─────────────── repeat
const repeatInput = (n) => ({ Iteration: 0, ...readAll(n, n.p.repeat_items ?? GEO) });
function repeatOutput(n) {
  const items = n.p.repeat_items ?? GEO; const start = startOf(n, 'REPEAT_INPUT'); if (!start) return readAll(n, items);
  const first = runOf(n.scope, start); const count = Math.max(0, first.s('Iterations')); let state = readAll(first, items);
  const look = lookedAt(n, start);
  for (let i = 0; i < count; i++) { const round = n.scope.zone(start.id, { ...state, Iteration: constant('INT', i) }, `${n.node.id}:${i}`); look(i, round); state = readAll(runOf(round, n.node), items); }
  return state;
}

// ─────────────── simulation
const simInput = (n) => ({ 'Delta Time': 0, ...readAll(n, n.p.state_items ?? GEO) });
const firstFrame = (run) => run.ctx.firstFrame ?? run.doc?.frameStart ?? 1;
/** What a tree is made of, as text: a simulation starts again when it changes. */
const printed = (run) => run.graphPrint ?? (run.graphPrint = JSON.stringify(run.scope?.graph ?? null, (k, v) => (k === 'x' || k === 'y' || k === 'active' ? undefined : v)));
/** What comes from outside, as a number or two. */
const given = (run) => run.givenPrint ?? (run.givenPrint = `${printOf(run.input ?? {})}:${JSON.stringify(run.ctx.inputs ?? null)}`);
function simOutput(n) {
  const items = n.p.state_items ?? GEO; const { run } = n; const frame = Math.round(run.frame); const path = n.key;
  const bake = run.bakes?.[path];
  if (bake?.frames && !isBaking(run)) { const kept = bakedValues(bake, path, frame, (t) => n.warn(t), run.doc); return kept ? shaped(items, revived(kept, run)) : shaped(items, {}); }
  const start = startOf(n, 'SIM_INPUT'); if (!start) return readAll(n, items);
  if (n.s('Skip')) return readAll(runOf(n.scope, start), items);
  const from = firstFrame(run); const print = printed(run); let cache = run.states.get(path);
  if (!cache || cache.print !== print || cache.first !== from) { cache = { print, first: from, frames: new Map() }; run.states.set(path, cache); }
  const { frames } = cache; const now = given(run);
  if (frames.has(frame) && frames.get(frame).given !== now) frames.clear();
  if (frame < from) return readAll(runOf(n.scope, start), items);
  if (!frames.has(frame)) {
    let at = from - 1; for (const f of frames.keys()) if (f < frame && f > at) at = f;
    for (let f = at + 1; f <= frame; f++) {
      const scope = f === frame ? n.scope : n.scope.at(run.atFrame(f)); const before = frames.get(f - 1);
      const state = before ? revived(before.values, scope.run) : readAll(runOf(scope, start), items);
      const round = scope.zone(start.id, { ...state, 'Delta Time': constant('VALUE', before ? 1 / (run.doc?.fps || 24) : 0) }, `${n.node.id}:${f}`);
      const body = runOf(round, n.node); frames.set(f, { given: now, values: settled(path, items, (x) => read(body, x)) });
      if (frames.size > KEPT_FRAMES) frames.delete(Math.min(...frames.keys()));
    }
  }
  const { values } = frames.get(frame); offer(run, path, values); const past = frames.get(frame - 1);
  lookedAt(n, start)(0, () => n.scope.zone(start.id, { ...(past ? revived(past.values, run) : readAll(runOf(n.scope, start), items)), 'Delta Time': constant('VALUE', past ? 1 / (run.doc?.fps || 24) : 0) }, `${n.node.id}:${frame}`));
  return shaped(items, revived(values, run));
}

// ─────────────── bake
function bakeNode(n) {
  const items = n.p.bake_items ?? GEO; const { run } = n; const path = n.key; const bake = run.bakes?.[path];
  if (bake?.frames && !isBaking(run)) { const kept = bakedValues(bake, path, Math.round(run.frame), (t) => n.warn(t), run.doc); return kept ? shaped(items, revived(kept, run)) : shaped(items, {}); }
  if (!isBaking(run)) return readAll(n, items);
  const values = settled(path, items, (x) => read(n, x)); offer(run, path, values); return shaped(items, revived(values, run));
}

// ─────────────── for each element
const PART_OF = { POINT: ['mesh', 'curves', 'points'], EDGE: ['mesh'], FACE: ['mesh'], CORNER: ['mesh'], CURVE: ['curves'], INSTANCE: ['instances'], LAYER: ['gp'] };
const eachInput = (n) => ({ Index: 0, Element: emptySet(), ...readAll(n, n.p.input_items ?? []) });
function eachOutput(n) {
  const domain = n.p.domain ?? 'POINT'; const start = startOf(n, 'FOREACH_GEOMETRY_ELEMENT_INPUT'); const mains = n.p.main_items ?? []; const made = n.p.generation_items ?? GEO;
  const outs = n.sockets.outputs.map((s) => s.name); const ins = n.sockets.inputs.map((s) => s.name);
  // Names in order: the geometry, the values kept on it, what is generated. Two of one name have numbers after them, not the same ones on both sides.
  const [geometry, ...rest] = outs; const inputOf = (k) => ins[k]; const outputOf = (k) => rest[k];
  if (!start) return Object.fromEntries(outs.map((name) => [name, undefined]));
  const first = runOf(n.scope, start); const set = first.geo('Geometry'); const pick = first.f('Selection'); const given2 = n.scope.node(start.id).values?.input_items ?? []; const columns = given2.map((x) => [x, read(first, x)]);
  const shown = { ...set }; const fields = mains.map((x, k) => hidden(n, `main/${k}`, typeOf(x.type))); const rounds = []; const look = lookedAt(n, start);
  for (const kind of PART_OF[domain]) {
    const part = set[kind]; const size = part && domainSize(part, domain); if (!size) continue;
    const ctx = ctxOf(part, domain); const list = selected(pick, ctx); const data = columns.map(([x, v]) => (v instanceof Field ? [v.type, evaluate(v, ctx)] : null));
    const kept = mains.map((x) => column(typeOf(x.type), size)); mains.forEach((x, k) => { if (typeOf(x.type) === 'ROTATION') for (let i = 0; i < size; i++) kept[k][i * 4] = 1; });
    for (const i of list) {
      const values = { Index: constant('INT', i) }; columns.forEach(([x, v], k) => { values[x.name] = data[k] ? constant(data[k][0], readAt(data[k][1], WIDTH[data[k][0]], i)) : v; });
      Object.defineProperty(values, 'Element', { enumerable: true, get: () => (domain === 'CORNER' ? emptySet() : setOf(elementOf(part, domain, i), set.name)) });
      const round = n.scope.zone(start.id, values, `${n.node.id}:${kind}${i}`); look(rounds.length, round); const body = runOf(round, n.node);
      mains.forEach((x, k) => { const type = typeOf(x.type); const v = coerce(type, single(body.f(inputOf(k), type))); const w = WIDTH[type]; if (w === 1) kept[k][i] = v; else kept[k].set(v, i * w); });
      const own = {}; let last = null;
      made.forEach((x, k) => { const name = inputOf(mains.length + k); const type = typeOf(x.type);
        if (type === 'GEOMETRY') { own[k] = body.geo(name); last = k; } else if (last !== null && isFieldType(type)) own[last] = captured(own[last], `.a/${n.key}/gen/${k}`, type, x.domain ?? 'POINT', body.f(name, type)); });
      rounds.push(own);
    }
    mains.forEach((x, k) => { shown[kind] = withAttr(shown[kind], fields[k].id, attrOf(domain, typeOf(x.type), kept[k])); });
  }
  const out = { [geometry]: shown }; mains.forEach((x, k) => { out[outputOf(k)] = fields[k].field; });
  made.forEach((x, k) => {
    const type = typeOf(x.type); const name = outputOf(mains.length + k);
    if (type === 'GEOMETRY') { const all = rounds.map((r) => r[k]).filter((s) => s && !isEmptySet(s)); out[name] = all.length ? { ...joinSets(all), name: '' } : emptySet(); } else if (isFieldType(type)) out[name] = hidden(n, `gen/${k}`, type).field;
  });
  return out;
}

// ─────────────── closures
const closureOutput = (n) => ({ Closure: { closure: true, node: n, start: startOf(n, 'CLOSURE_INPUT') } });
function evaluateClosure(n) {
  const held = n.raw('Closure'); const items = n.p.output_items ?? [];
  if (!held?.closure) return shaped(items, {});
  const depth = (n.scope.path.match(/closure:/g) ?? []).length; if (depth > 64) { n.warn('A closure runs itself without end'); return shaped(items, {}); }
  const own = runOf(n.scope, n.node); const there = held.start?.values?.input_items ?? []; const known = new Map((n.p.input_items ?? []).map((x) => [x.name, x])); const values = {};
  for (const x of there) { const type = typeOf(x.type); const from = known.get(x.name); const v = from && read(own, from); values[x.name] = isFieldType(type) ? asField(v instanceof Field ? v : zeroOf(type), type) : v ?? (type === 'GEOMETRY' ? emptySet() : zeroOf(type)); }
  const scope = held.node.scope; const round = held.start ? scope.zone(held.start.id, values, `closure:${n.key}`) : scope; const end = runOf(round, held.node.node);
  return shaped(items, Object.fromEntries((held.node.p.output_items ?? []).map((x) => [x.name, read(end, x)])));
}

export const zoneNodes = {
  [`${G}RepeatInput`]: repeatInput, [`${G}RepeatOutput`]: repeatOutput, [`${G}SimulationInput`]: simInput, [`${G}SimulationOutput`]: simOutput, [`${G}Bake`]: bakeNode,
  [`${G}ForeachGeometryElementInput`]: eachInput, [`${G}ForeachGeometryElementOutput`]: eachOutput,
  [`${G}ClosureInput`]: (n) => shaped(n.p.input_items ?? [], {}), [`${G}ClosureOutput`]: closureOutput, [`${G}EvaluateClosure`]: evaluateClosure,
};
