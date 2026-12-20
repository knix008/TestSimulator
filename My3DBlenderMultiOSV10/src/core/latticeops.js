// Editing a lattice and the elements of metaballs, with their operators.
//   lattice data: sel: 1 for each selected point (absent: none) · vgroups: [{ name, w: { point: weight } }] · vertexGroup: the group that says how far it bends
//   metaball elements: sel, hide
import { Matrix3, Matrix4, Vector3 } from 'three';
import { dice } from './curveops.js';
import { activeObject, worldMatrix } from './doc.js';
export { latticePoints } from './latticedata.js';

const TEXT = { ungrouped: ['The lattice has no vertex groups', '래티스에 꼭짓점 그룹이 없습니다'] };
const placeOf = (res, i) => [i % res[0], Math.floor(i / res[0]) % res[1], Math.floor(i / (res[0] * res[1]))];
const numberOf = (res, [i, j, k]) => i + res[0] * (j + res[1] * k);
const beside = (res, i) => { const p = placeOf(res, i); const out = []; for (let a = 0; a < 3; a++) for (const d of [-1, 1]) if (p[a] + d >= 0 && p[a] + d < res[a]) { const q = [...p]; q[a] += d; out.push(numberOf(res, q)); } return out; };
export const latticeSelection = (d) => d.points.map((_, i) => (d.sel?.[i] ? 1 : 0));
export const setLatticeSelection = (d, sel) => { if (sel.some(Boolean)) d.sel = sel.map((x) => (x ? 1 : 0)); else delete d.sel; };
export const selectMoreLattice = (d) => { const was = latticeSelection(d); setLatticeSelection(d, was.map((x, i) => x || beside(d.res, i).some((j) => was[j]))); };
export const selectLessLattice = (d) => { const was = latticeSelection(d); setLatticeSelection(d, was.map((x, i) => x && beside(d.res, i).every((j) => was[j]))); };
export function mirrorLatticeSelection(d, axes, extend) {
  const was = latticeSelection(d); const out = was.map((x) => (extend ? x : 0));
  for (const name of axes) { const a = 'XYZ'.indexOf(name); was.forEach((x, i) => { if (!x) return; const p = placeOf(d.res, i); p[a] = d.res[a] - 1 - p[a]; out[numberOf(d.res, p)] = 1; }); }
  setLatticeSelection(d, out);
}
/** Turns the bend round along one side: what one end does, the other end does, without the cage itself turning over. */
export function flipLattice(d, axis) {
  const a = 'UVW'.indexOf(axis); const { res, points } = d; const around = res[a] % 2 ? (2 * points.reduce((s, p) => s + p[a], 0)) / points.length : 0;
  d.points = points.map((_, i) => { const p = placeOf(res, i); p[a] = res[a] - 1 - p[a]; const q = [...points[numberOf(res, p)]]; q[a] = around - q[a]; return q; });
}
export const makeRegular = (d) => { d.points = d.rest.map((p) => [...p]); delete d.sel; };
/** A lattice of another size over the same box; its bend is carried to the new points. */
export function resizeLattice(d, res) {
  const size = res.map((n) => Math.max(1, Math.min(64, Math.round(n)))); const [old, rest, points] = [d.res, d.rest, d.points]; const low = [0, 1, 2].map((k) => Math.min(...rest.map((p) => p[k]))); const high = [0, 1, 2].map((k) => Math.max(...rest.map((p) => p[k]))); const [r2, p2] = [[], []];
  for (let k = 0; k < size[2]; k++) for (let j = 0; j < size[1]; j++) for (let i = 0; i < size[0]; i++) {
    const t = [i, j, k].map((x, a) => (size[a] > 1 ? x / (size[a] - 1) : 0.5)); const at = t.map((x, a) => (high[a] > low[a] ? low[a] + (high[a] - low[a]) * x : size[a] > 1 ? low[a] + x - 0.5 : low[a])); const f = t.map((x, a) => x * (old[a] - 1)); const by = [0, 0, 0];
    for (let c = 0; c < 8; c++) { let w = 1; const p = f.map((x, a) => { const i0 = Math.min(Math.max(0, old[a] - 2), Math.floor(x)); const r = x - i0; const up = (c >> a) & 1; w *= up ? r : 1 - r; return Math.min(old[a] - 1, i0 + up); }); if (w) { const n = numberOf(old, p); for (let a = 0; a < 3; a++) by[a] += w * (points[n][a] - rest[n][a]); } }
    r2.push(at); p2.push(at.map((x, a) => x + by[a]));
  }
  Object.assign(d, { res: size, rest: r2, points: p2 }); delete d.sel; delete d.vgroups;
}
export function moveLattice(d, matrix) { const v = new Vector3(); d.points = d.points.map((p, i) => (d.sel?.[i] ? v.set(...p).applyMatrix4(matrix).toArray() : p)); }

// ─────────────── metaballs
// A hidden element keeps its selection and goes along with the rest.
const held = (e) => Boolean(e.sel); const set = (e, on) => { if (on) e.sel = 1; else delete e.sel; };
const turned = (q, v) => { if (!q) return v; const [x, y, z, w] = q; const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])]; return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]]; };
const alike = (a, b) => Math.min(...[[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((v) => { const [p, q] = [turned(a, v), turned(b, v)]; return p[0] * q[0] + p[1] * q[1] + p[2] * q[2]; }));
export function selectSimilarElements(d, type, threshold) {
  const wanted = d.elements.filter(held); if (!wanted.length) return false; const eps = 1e-6; const f = Math.fround; const close = (a, b) => f(Math.abs(f(a) - f(b))) <= f(threshold); // in single precision, where a tie falls on the same side
  const like = { TYPE: (a, b) => (a.kind ?? 'BALL') === (b.kind ?? 'BALL'), RADIUS: (a, b) => close(a.radius, b.radius), STIFFNESS: (a, b) => close(a.stiffness ?? 2, b.stiffness ?? 2), ROTATION: (a, b) => alike(a.rotation, b.rotation) + threshold >= 1 - eps }[type];
  for (const e of d.elements) if (wanted.some((w) => like(e, w))) set(e, true); return true;
}
export function moveElements(d, matrix) {
  const v = new Vector3(); const m3 = new Matrix3().setFromMatrix4(matrix); const size = Math.cbrt(Math.abs(m3.determinant())); const pure = new Matrix4().extractRotation(matrix);
  for (const e of d.elements) { if (!held(e)) continue; e.co = v.set(...e.co).applyMatrix4(matrix).toArray(); if (Math.abs(size - 1) > 1e-9) { e.radius *= size; if (e.size && e.kind !== 'ELLIPSOID') e.size = e.size.map((x) => x * size); } const r = rotationOf(pure); if (Math.abs(r[3]) < 1 - 1e-12) { const [a, b] = [r, e.rotation ?? [0, 0, 0, 1]]; e.rotation = [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]]; } }
}
function rotationOf(m) { const e = m.elements; const [a, b, c] = [e[0], e[5], e[10]]; const w = Math.sqrt(Math.max(0, 1 + a + b + c)) / 2; const sign = (x, y) => (y < 0 ? -x : x); return [sign(Math.sqrt(Math.max(0, 1 + a - b - c)) / 2, e[6] - e[9]), sign(Math.sqrt(Math.max(0, 1 - a + b - c)) / 2, e[8] - e[2]), sign(Math.sqrt(Math.max(0, 1 - a - b + c)) / 2, e[1] - e[4]), w]; }

export function registerLatticeOps(register, { num, int, bool, choice, flags }) {
  const op = (type, { select, fn, poll, ...spec }) => register({ category: select ? 'select' : 'edit', ...(select ? { undo: false } : {}), ...spec, poll: (ctx) => ctx.doc.mode === 'EDIT' && activeObject(ctx.doc)?.type === type && (!poll || poll(activeObject(ctx.doc).data)), exec: (ctx, p) => { ctx.problem = null; return fn(activeObject(ctx.doc).data, p, ctx, activeObject(ctx.doc)) === false ? 'CANCELLED' : undefined; } });
  const lattice = (spec) => op('LATTICE', spec); const meta = (spec) => op('META', spec);
  const action = choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT']); const decide = (act, any) => (act === 'TOGGLE' ? (any ? 'DESELECT' : 'SELECT') : act); const now = (act, x) => (act === 'SELECT' ? 1 : act === 'DESELECT' ? 0 : x ? 0 : 1);
  const random = [num('ratio', 'Ratio', '비율', 0.5, 0, 1, 0.05), int('seed', 'Random Seed', '난수 시드', 0, 0, 1000000), choice('action', 'Action', '동작', 'SELECT', ['SELECT', 'DESELECT'])]; const anySel = (d) => d.sel?.some(Boolean);
  lattice({ id: 'lattice.select_all', en: 'Select All', ko: '모두 선택', icon: 'select-all', key: 'A', select: true, props: [action], fn: (d, p) => { const act = decide(p.action, anySel(d)); setLatticeSelection(d, latticeSelection(d).map((x) => now(act, x))); } });
  lattice({ id: 'lattice.select_more', en: 'Select More', ko: '더 선택', icon: 'select-more', key: 'Ctrl+Num+', select: true, fn: selectMoreLattice });
  lattice({ id: 'lattice.select_less', en: 'Select Less', ko: '덜 선택', icon: 'select-less', key: 'Ctrl+Num-', select: true, fn: selectLessLattice });
  lattice({ id: 'lattice.select_mirror', en: 'Select Mirror', ko: '대칭 선택', icon: 'mirror', key: 'Ctrl+Shift+M', select: true, poll: anySel, props: [flags('axis', 'Axis', '축', ['X'], ['X', 'Y', 'Z']), bool('extend', 'Extend', '추가')], fn: (d, p) => { mirrorLatticeSelection(d, [].concat(p.axis), p.extend); } });
  lattice({ id: 'lattice.select_random', en: 'Select Random', ko: '무작위 선택', icon: 'select-random', select: true, props: random, fn: (d, p) => { const next = dice(p.seed); setLatticeSelection(d, latticeSelection(d).map((x) => (next() < p.ratio ? Number(p.action === 'SELECT') : x))); } });
  lattice({ id: 'lattice.select_ungrouped', en: 'Select Ungrouped', ko: '그룹 없는 점 선택', icon: 'group', select: true, props: [bool('extend', 'Extend', '추가')], fn: (d, p, ctx) => { if (!d.vgroups?.length) { const [en, ko] = TEXT.ungrouped; ctx.problem = { code: 'ungrouped', en, ko }; throw new Error(en); } setLatticeSelection(d, latticeSelection(d).map((x, i) => (p.extend && x) || !d.vgroups.some((g) => g.w[i] !== undefined))); } });
  lattice({ id: 'lattice.flip', en: 'Flip', ko: '뒤집기', icon: 'flip', key: 'Ctrl+F', props: [choice('axis', 'Flip Axis', '축', 'U', ['U', 'V', 'W'])], fn: (d, p) => { flipLattice(d, p.axis); } });
  register({ id: 'lattice.make_regular', en: 'Make Regular', ko: '고르게 펴기', icon: 'grid', category: 'edit', poll: (ctx) => activeObject(ctx.doc)?.type === 'LATTICE' && ['EDIT', 'OBJECT'].includes(ctx.doc.mode), exec: (ctx) => { makeRegular(activeObject(ctx.doc).data); } });

  const some = (d) => d.elements.some(held); const each = (d, act) => { for (const e of d.elements) set(e, now(act, e.sel)); };
  meta({ id: 'mball.select_all', en: 'Select All', ko: '모두 선택', icon: 'select-all', key: 'A', select: true, props: [action], fn: (d, p) => { each(d, decide(p.action, some(d))); } });
  meta({ id: 'mball.select_random_metaelems', en: 'Select Random', ko: '무작위 선택', icon: 'select-random', select: true, props: random, fn: (d, p) => { const next = dice(p.seed); for (const e of d.elements) if (next() < p.ratio) set(e, p.action === 'SELECT'); } });
  meta({ id: 'mball.select_similar', en: 'Select Similar', ko: '비슷한 것 선택', icon: 'select-similar', key: 'Shift+G', select: true, poll: some, props: [choice('type', 'Type', '기준', 'TYPE', ['TYPE', 'RADIUS', 'STIFFNESS', 'ROTATION']), { ...num('threshold', 'Threshold', '허용 차이', 0.1, 0, 100, 0.01), when: (v) => v.type !== 'TYPE' }], fn: (d, p) => selectSimilarElements(d, p.type, p.threshold) });
  meta({ id: 'mball.hide_metaelems', en: 'Hide Selected', ko: '선택 숨기기', icon: 'hide', key: 'H', props: [bool('unselected', 'Unselected', '선택하지 않은 것')], fn: (d, p) => { let hit = false; for (const e of d.elements) if (held(e) !== p.unselected) { e.hide = 1; hit = true; } return hit; } });
  meta({ id: 'mball.reveal_metaelems', en: 'Reveal Hidden', ko: '숨김 해제', icon: 'show', key: 'Alt+H', props: [bool('select', 'Select', '선택', true)], fn: (d, p) => { let hit = false; for (const e of d.elements) if (e.hide) { delete e.hide; set(e, p.select); hit = true; } return hit; } });
  meta({ id: 'mball.delete_metaelems', en: 'Delete', ko: '삭제', icon: 'delete', key: 'X', poll: some, props: [{ ...bool('confirm', 'Confirm', '확인', true), hidden: true }], fn: (d) => { d.elements = d.elements.filter((e) => !held(e)); d.activeElement = Math.min(d.activeElement ?? 0, Math.max(0, d.elements.length - 1)); } });
  const dupe = (d) => { const list = d.elements.filter(held); const made = list.map((e) => structuredClone(e)).reverse(); for (const e of list) delete e.sel; d.activeElement = d.elements.length + made.length - 1; d.elements.push(...made); };
  meta({ id: 'mball.duplicate_metaelems', en: 'Duplicate', ko: '복제', icon: 'duplicate', poll: some, fn: dupe });
  meta({ id: 'mball.duplicate_move', en: 'Duplicate and Move', ko: '복제하여 이동', icon: 'duplicate', key: 'Shift+D', poll: some, props: [{ name: 'offset', en: 'Move', ko: '이동', type: 'vec3', def: [0, 0, 0], step: 0.1 }], fn: (d, p, ctx, o) => { dupe(d); if (p.offset.some(Boolean)) { const by = new Vector3(...p.offset).applyMatrix3(new Matrix3().setFromMatrix4(worldMatrix(ctx.doc, o).clone().invert())); moveElements(d, new Matrix4().makeTranslation(by.x, by.y, by.z)); } } });
}
