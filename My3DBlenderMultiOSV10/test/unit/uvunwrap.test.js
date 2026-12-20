// Laying surfaces flat: unwrapping, projections, live unwrap, and the points of the map.
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeObject, addObject, createDocument, selectOnly } from '../../src/core/doc.js';
import { getOp, run } from '../../src/core/ops.js';
import { cubeMesh, gridMesh, selectAll, setFaceSelection } from '../../src/core/mesh.js';
import { areaUVOf, uvIslandsOf } from '../../src/core/uvsel.js';
import { CASES, MESHES, VIEW } from './uvunwrap.data.js';

const keyed = (list) => Object.fromEntries(list.map((k) => [k, true]));
function sceneOf(mesh, more = {}) {
  const doc = createDocument();
  doc.objects = [];
  const obj = addObject(doc, { type: 'MESH', name: 'O', data: { loose: [], selV: [], selF: [], selMode: 'face', ...structuredClone(mesh) } });
  Object.assign(obj, more);
  selectOnly(doc, obj);
  doc.mode = 'EDIT';
  selectAll(obj.data);
  return { doc, obj, mesh: obj.data, ctx: { doc } };
}
function play(c) {
  const s = sceneOf(MESHES[c.mesh], { ...(c.modifiers && { modifiers: structuredClone(c.modifiers) }), ...(c.rotation && { rotation: c.rotation, location: c.location, scale: c.scale }) });
  if (c.faces) setFaceSelection(s.mesh, c.faces);
  if (c.pins) s.mesh.uvPins = keyed(c.pins);
  if (c.uvSel) s.mesh.uvSel = keyed(c.uvSel);
  if (c.image) s.ctx.uvImage = () => ({ size: c.image });
  s.ctx.view = () => ({ turn: VIEW, dir: [0, 0, -1], eye: null });
  run(s.ctx, c.op, c.props);
  return s;
}
/** How far two maps lie apart: as they are, or after moving, turning and sizing the one to fit the other, as a share of its size. */
function apart(mine, theirs, shape) {
  const [P, Q] = [mine.flat(), theirs.flat()];
  if (!shape) return Math.max(...P.map((p, i) => Math.hypot(p[0] - Q[i][0], p[1] - Q[i][1])));
  const mean = (L) => [0, 1].map((k) => L.reduce((s, p) => s + p[k], 0) / L.length);
  const [c, e] = [mean(P), mean(Q)];
  let [a, b, s, S] = [0, 0, 0, 0];
  P.forEach((p, i) => { const [x, y, u, v] = [p[0] - c[0], p[1] - c[1], Q[i][0] - e[0], Q[i][1] - e[1]]; a += x * u + y * v; b += x * v - y * u; s += x * x + y * y; S += u * u + v * v; });
  a /= s; b /= s;
  return Math.max(...P.map((p, i) => { const [x, y] = [p[0] - c[0], p[1] - c[1]]; return Math.hypot(a * x - b * y - (Q[i][0] - e[0]), b * x + a * y - (Q[i][1] - e[1])); })) / Math.sqrt(S / P.length);
}
const same = (name, pick, most) => test(name, () => {
  const list = CASES.filter(pick);
  assert.ok(list.length > 2, `${list.length} cases`);
  for (const c of list) { const { mesh } = play(c); const d = apart(mesh.uvs, c.uvs, c.shape); assert.ok(d < most, `${c.id}: ${d}`); }
});

same('unwrapping gives the same shapes as the reference program, whatever the method, with holes, polygons, weights and a subdivision surface', (c) => c.op === 'uv.unwrap' && c.shape, 5e-5);
same('pins and the shape of the picture: the map lies where the reference program puts it', (c) => c.op === 'uv.unwrap' && !c.shape, 2e-5);
same('cube, cylinder and sphere projections lie where the reference program puts them', (c) => /_project$/.test(c.op), 5e-5);
same('stitch: islands turn and move, or meet half way, as in the reference program', (c) => c.op === 'uv.stitch', 2e-5);
same('weld, align, straighten and reset give the numbers of the reference program', (c) => /^uv\.(weld|align|reset)$/.test(c.op), 2e-4);
same('minimize stretch tries the same steps as the reference program', (c) => c.op === 'uv.minimize_stretch', 3e-4);

test('stitch clears the seam it closes unless told not to; pin sets, clears and inverts', () => {
  for (const c of CASES.filter((x) => x.seams !== undefined)) assert.equal(Object.keys(play(c).mesh.marks?.seam ?? {}).length, c.seams, c.id);
  for (const c of CASES.filter((x) => x.pinned)) assert.deepEqual(Object.keys(play(c).mesh.uvPins).sort(), [...c.pinned].sort(), c.id);
});

test('closed parts are cut open where they turn, or left as they are', () => {
  const s = sceneOf({ ...cubeMesh(2), uvs: null });
  run(s.ctx, 'uv.unwrap');
  assert.equal(s.ctx.lastUnwrap.autoCut, 1);
  assert.equal(uvIslandsOf(s.mesh, [0, 1, 2, 3, 4, 5]).length, 6);
  for (const uv of s.mesh.uvs) assert.ok(Math.abs(areaUVOf(uv)) > 0.05);
  const old = cubeMesh(2);
  old.uvs = old.faces.map(() => [[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1]]);
  const k = sceneOf(old);
  run(k.ctx, 'uv.unwrap', { closed: 'LEAVE_CLOSED' });
  assert.equal(k.ctx.lastUnwrap.failed, 1);
  assert.match(k.ctx.problem.en, /mark a seam/);
});

test('with two pins and no flip, minimum stretch folds nothing and keeps the pins', () => {
  const c = CASES.find((x) => x.id === 'upA2');
  const s = sceneOf(MESHES[c.mesh]);
  s.mesh.uvPins = keyed(c.pins);
  const was = structuredClone(s.mesh.uvs);
  run(s.ctx, 'uv.unwrap', { method: 'MINIMUM_STRETCH', no_flip: true, iterations: 20 });
  assert.ok(s.mesh.uvs.every((uv) => areaUVOf(uv) > 0));
  for (const k of c.pins) { const [f, i] = k.split(':').map(Number); assert.ok(Math.hypot(s.mesh.uvs[f][i][0] - was[f][i][0], s.mesh.uvs[f][i][1] - was[f][i][1]) < 1e-9); }
});

test('live unwrap: moving a pin lays its part flat again, without it only the pin moves; a new seam unwraps anew', () => {
  for (const live of [false, true]) {
    const c = CASES.find((x) => x.id === 'upA2');
    const s = sceneOf(MESHES[c.mesh]);
    s.mesh.uvPins = keyed(c.pins);
    run(s.ctx, 'uv.unwrap');
    run(s.ctx, 'uv.editor_settings', { live });
    s.mesh.uvSel = keyed([c.pins[1]]);
    const [f, i] = c.pins[1].split(':').map(Number);
    const was = structuredClone(s.mesh.uvs);
    run(s.ctx, 'uv.transform', { move: [0.2, 0.1] });
    assert.ok(Math.abs(s.mesh.uvs[f][i][0] - was[f][i][0] - 0.2) < 1e-9);
    const others = s.mesh.uvs.flat().filter((p, n) => Math.hypot(p[0] - was.flat()[n][0], p[1] - was.flat()[n][1]) > 1e-6).length;
    assert.equal(others, live ? 4 * 36 - 1 : 1);
  }
  const s = sceneOf(gridMesh(4, 4, 2));
  run(s.ctx, 'uv.unwrap');
  run(s.ctx, 'uv.editor_settings', { live_seams: true });
  s.mesh.selMode = 'edge';
  s.mesh.selV = [2, 7, 12, 17, 22];
  s.mesh.selE = ['2_7', '7_12', '12_17', '17_22'];
  run(s.ctx, 'mesh.mark_seam');
  assert.equal(uvIslandsOf(s.mesh, s.mesh.faces.map((_, f) => f)).length, 2);
});

test('smart project puts sides of a cube on their own and fills the square; older scripts and files still run', () => {
  const s = sceneOf(cubeMesh(2));
  run(s.ctx, 'uv.smart_project', { margin: 0.01 });
  assert.equal(uvIslandsOf(s.mesh, [0, 1, 2, 3, 4, 5]).length, 6);
  assert.ok(s.mesh.uvs.reduce((sum, uv) => sum + Math.abs(areaUVOf(uv)), 0) > 0.6);
  run(s.ctx, 'uv.cube_project', { scale: 0.5 });
  assert.deepEqual(s.mesh.uvs[0].flat().map((x) => Math.round(x * 1e6) / 1e6).every((x) => x === 0 || x === 1), true);
  run(s.ctx, 'uv.align', { corners: [[0, 0, 0], [0, 1, 0]], axis: 'V' });
  assert.equal(s.mesh.uvs[0][0][1], s.mesh.uvs[0][1][1]);
  assert.ok(getOp('uv.unwrap').props.some((p) => p.name === 'fill_holes'));
});
