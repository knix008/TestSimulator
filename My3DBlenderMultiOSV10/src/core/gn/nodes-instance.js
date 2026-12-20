// Things placed many times: put on points, and moved once they are there.
import { ctxOf, evaluate, makeOp, selected } from './field.js';
import { adapt, attrOf, emptySet, instancesPart, isEmptySet, joinParts, pointAt, positions, setOf, withAttr } from './geometry.js';
import { boundsOfSet } from './nodes-geometry.js';
import { byLayer } from './each.js';
import { realizeSet, setOfRef } from './realize.js';
import { gather, IDENTITY, matMove, matMul, matOf, matParts, matPoint, quatInv, quatMul, readAt, WIDTH } from './types.js';

const G = 'GeometryNode';
const OWN = new Set(['position', 'radius', 'custom_normal', 'sharp_edge', 'sharp_face', 'material_index', 'curve_type', 'cyclic', 'resolution', 'normal_mode', 'nurbs_order', 'knots_mode', 'tilt', 'nurbs_weight', 'handle_left', 'handle_right', 'handle_type_left', 'handle_type_right']);

function onPoints(n) {
  const [pick, at, turn, size] = [n.f('Selection'), n.f('Instance Index'), n.f('Rotation'), n.f('Scale')]; const picking = n.f('Pick Instance'); const shown = n.geo('Instance');
  const own = shown.instances; const none = isEmptySet(shown);
  const one = (part) => {
    const ctx = ctxOf(part, 'POINT'); const list = selected(pick, ctx); if (!list.length) return null;
    const [P, index, q, s] = [evaluate(picking, ctx), evaluate(at, ctx), evaluate(turn, ctx), evaluate(size, ctx)]; const p = positions(part); const transforms = new Float64Array(list.length * 16); const handles = new Int32Array(list.length);
    const some = list.some((i) => P[i]) && own?.n; const every = !list.some((i) => !P[i]);
    const refs = [...(some ? own.refs : []), ...(every && some ? [] : [{ set: shown }])]; const all = refs.length - 1;
    for (let k = 0; k < list.length; k++) {
      const i = list[k]; let m = matOf(pointAt(p, i), readAt(q, 4, i), pointAt(s, i)); handles[k] = none ? -1 : all;
      if (P[i]) { if (own?.n) { const j = ((index[i] % own.n) + own.n) % own.n; handles[k] = own.handles[j]; m = matMul(m, positions(own).subarray(j * 16, j * 16 + 16)); } else handles[k] = -1; }
      transforms.set(m, k * 16);
    }
    const attrs = new Map(); for (const [name, a] of part.attrs) { if (OWN.has(name)) continue; const data = adapt(part, a.data, a.type, a.domain, 'POINT', a.as); if (data) attrs.set(name, { ...a, vg: undefined, domain: 'INSTANCE', data: gather(data, WIDTH[a.type], list) }); }
    return instancesPart(refs, handles, transforms, attrs);
  };
  const fill = (set) => {
    const made = ['mesh', 'curves', 'points'].filter((k) => set[k]).map((k) => one(set[k])); if (set.gp) made.push(byLayer(set.gp, 'instances', one, { moved: true }));
    const { instances } = set; if (instances) made.unshift({ ...withAttr(instances, '.none', null), refs: instances.refs.map((r) => { const inner = setOfRef(r); return inner ? { set: fill(inner) } : r; }) });
    const parts = made.filter(Boolean); return parts.length ? { name: set.name, instances: joinParts(parts) } : { name: set.name };
  };
  return { Instances: fill(n.geo('Points')) };
}

/** A node that gives the instances picked another transform. fn(matrix, element, ctx's columns) */
const mover = (names, fn) => (n) => {
  const set = n.geo('Instances'); const part = set.instances; if (!part) return { Instances: set };
  const ctx = ctxOf(part, 'INSTANCE'); const list = selected(n.f('Selection'), ctx); const fields = names.map((k) => n.f(k)); const cols = fields.map((f) => [evaluate(f, ctx), WIDTH[f.type]]);
  const out = positions(part).slice(); for (const i of list) out.set(fn(Array.from(out.subarray(i * 16, i * 16 + 16)), ...cols.map(([data, w]) => readAt(data, w, i))), i * 16);
  return { Instances: { ...set, instances: withAttr(part, 'instance_transform', attrOf('INSTANCE', 'MATRIX', out)) } };
};
const about = (c, m) => matMul(matMove(c), matMul(m, matMove([-c[0], -c[1], -c[2]])));
const turnOf = (q) => matOf([0, 0, 0], q, [1, 1, 1]); const sizeOf = (s) => matOf([0, 0, 0], [1, 0, 0, 0], s);

/** Lowest and highest corner of what an instance shows, where it is itself. */
export const setBounds = (set, radius = true) => boundsOfSet(set.instances ? realizeSet(set) : set, radius);
function bounds(n) {
  const radius = n.s('Use Radius');
  const [Min, Max] = makeOp([], ['VECTOR', 'VECTOR'], (ctx) => {
    const part = ctx.part; if (part?.kind !== 'instances') return [null, null]; const of = part.refs.map((r) => { const s = setOfRef(r); return s && setBounds(s, radius); });
    const out = [new Float64Array(part.n * 3), new Float64Array(part.n * 3)]; for (let i = 0; i < part.n; i++) { const b = of[part.handles[i]]; if (b) { out[0].set(b.min, i * 3); out[1].set(b.max, i * 3); } } return out;
  });
  return { Min, Max };
}

export const instanceNodes = {
  [`${G}InstanceOnPoints`]: onPoints, [`${G}InputInstanceBounds`]: bounds,
  [`${G}GeometryToInstance`]: (n) => { const list = n.socket('Geometry')?.multi ? n.list('Geometry') : [n.geo('Geometry')]; const t = new Float64Array(list.length * 16); list.forEach((_, i) => t.set(IDENTITY, i * 16)); return { Instances: list.length ? setOf(instancesPart(list.map((set) => ({ set })), Int32Array.from(list.keys()), t)) : emptySet() }; },
  [`${G}TranslateInstances`]: mover(['Translation', 'Local Space'], (m, t, local) => (local ? matMul(m, matMove(t)) : matMul(matMove(t), m))),
  [`${G}ScaleInstances`]: mover(['Scale', 'Center', 'Local Space'], (m, s, c, local) => (local ? matMul(m, about(c, sizeOf(s))) : matMul(about(c, sizeOf(s)), m))),
  [`${G}RotateInstances`]: mover(['Rotation', 'Pivot Point', 'Local Space'], (m, q, c, local) => { if (!local) return matMul(about(c, turnOf(q)), m); const own = matParts(m).q; return matMul(about(matPoint(m, c), turnOf(quatMul(quatMul(own, q), quatInv(own)))), m); }),
  [`${G}SetInstanceTransform`]: mover(['Transform'], (m, t) => t),
};
