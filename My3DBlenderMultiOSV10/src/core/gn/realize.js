// Instances turned into the things they stand for.
import { hash2 } from '../noisetex.js';
import { attrOf, domainSize, instancesPart, isEmptySet, joinSets, movePart, moveSet, PARTS, withAttr } from './geometry.js';
import { column, gather, matMul, WIDTH } from './types.js';

const mats = (part, i) => part.attrs.get('instance_transform').data.subarray(i * 16, i * 16 + 16);
const KEEP = new Set(['instance_transform']);

/** What an instance shows: a set (with its own instances still in it), or nothing. `run` finds objects and collections. */
export function setOfRef(ref) { return ref?.set ?? ref?.get?.() ?? null; }

/**
 * A geometry with its instances made real. `options`: { selection: one flag per instance, depths: levels for each instance (−1 all, 0 none) }.
 * Values on the instances come along to the points of what they make; ids are told apart by the instance they came from.
 */
export function realizeSet(set, { selection = null, depths = null } = {}) {
  if (!set?.instances) return set;
  const { instances, ...rest } = set;
  const pieces = isEmptySet(rest) && !rest.gizmos ? [] : [rest];
  const left = [];
  const walk = (part, matrix, carried, id, levels) => {
    for (let i = 0; i < part.n; i++) {
      const top = part === instances;
      const level = top ? (depths ? depths[i] : -1) : levels;
      if (top && ((selection && !selection[i]) || level === 0)) { left.push(i); continue; }
      const ref = part.refs[part.handles[i]]; const inner = setOfRef(ref);
      if (!inner) continue;
      const m = matrix ? matMul(matrix, mats(part, i)) : Array.from(mats(part, i));
      const own = part.attrs.get('id')?.data[i] ?? i;
      const tag = id === null ? own : mixIds(id, own);
      const values = new Map(carried);
      for (const [name, a] of part.attrs) if (!KEEP.has(name) && name !== 'id') values.set(name, [a, i]);
      const { instances: deeper, ...plain } = inner;
      if (plain.gizmos) pieces.push(moveSet({ name: '', gizmos: plain.gizmos }, m));
      if (!isEmptySet(plain)) pieces.push(placed(plain, m, values, part.attrs.has('id') || id !== null ? tag : null));
      if (deeper) { if (level === 1) pieces.push({ name: '', instances: movePart(deeper, m) }); else walk(deeper, m, values, part.attrs.has('id') || id !== null ? tag : null, level - 1); }
    }
  };
  walk(instances, null, new Map(), null, -1);
  if (left.length) {
    const map = Int32Array.from(left); const attrs = new Map();
    for (const [name, a] of instances.attrs) attrs.set(name, { ...a, data: gather(a.data, WIDTH[a.type], map) });
    pieces.push({ name: '', instances: instancesPart(instances.refs, gather(instances.handles, 1, map), attrs.get('instance_transform').data, attrs) });
  }
  const out = joinSets(pieces);
  out.name = set.name;
  return out;
}

function placed(set, m, values, id) {
  const out = { name: set.name };
  for (const kind of PARTS) {
    if (!set[kind]) continue;
    let part = movePart(set[kind], m);
    if (kind === 'mesh' || kind === 'curves' || kind === 'points') {
      for (const [name, [a, i]] of values) {
        if (part.attrs.has(name)) continue;
        const domain = kind === 'curves' ? 'CURVE' : 'POINT';
        const n = domainSize(part, domain); const w = WIDTH[a.type]; const data = column(a.type, n);
        for (let k = 0; k < n; k++) for (let q = 0; q < w; q++) data[k * w + q] = a.data[i * w + q];
        part = withAttr(part, name, { ...a, domain, data });
      }
      if (id !== null || part.attrs.has('id')) {
        const n = domainSize(part, 'POINT'); const own = part.attrs.get('id')?.data; const data = new Int32Array(n);
        for (let k = 0; k < n; k++) data[k] = id === null ? own[k] : mixIds(id, own ? own[k] : k);
        part = withAttr(part, 'id', attrOf('POINT', 'INT', data));
      }
    }
    out[kind] = part;
  }
  return out;
}
/** One id from two. */
export const mixIds = (a, b) => hash2(a, b) | 0;
