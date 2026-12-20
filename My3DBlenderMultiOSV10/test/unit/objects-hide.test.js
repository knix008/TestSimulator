// Hiding objects and collections, and turning a constraint off in place, step by step beside the reference.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { addObject, createConstraint, createDocument, isVisible, worldMatrix } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { activeLayer, layerFlag, setLayerFlag } from '../../src/core/viewlayers.js';

const R = JSON.parse(readFileSync(new URL('./objects.hide.json', import.meta.url), 'utf8'));
const INSIDE = { A: null, B: null, C: null, B1: 'B', B2: 'B', C1: 'C', B11: 'B1' };
function tree() {
  const doc = createDocument();
  doc.objects = [];
  doc.collections = doc.collections.slice(0, 1);
  const root = doc.collections[0].id;
  for (const [n, p] of Object.entries(INSIDE)) doc.collections.push({ id: `c${n}`, name: n, parent: p ? `c${p}` : root });
  const objects = ['Scene', ...Object.keys(INSIDE)].map((n) => addObject(doc, { type: 'EMPTY', name: `o${n}`, collection: n === 'Scene' ? root : `c${n}` }));
  const hide = (n, v) => setLayerFlag(doc, `c${n}`, 'hide', v, { deep: false });
  const put = (s) => { for (const [n, v] of Object.entries(s.cols)) hide(n, v); for (const o of objects) o.hide = s.objs[o.name][0]; doc.selected = objects.filter((o) => s.objs[o.name][2]).map((o) => o.id); };
  const state = () => ({ cols: Object.fromEntries(Object.keys(R.start.cols).map((n) => [n, Boolean(layerFlag(activeLayer(doc), `c${n}`, 'hide'))])), objs: Object.fromEntries(objects.map((o) => [o.name, [Boolean(o.hide), isVisible(doc, o), doc.selected.includes(o.id)]])) });
  return { doc, hide, put, state };
}

describe('Hiding beside the reference', () => {
  test('Show one collection, and switch one with Shift: 112 cases over a tree of seven', () => {
    const { doc, hide, state } = tree();
    for (const [hidden, collection_index, extend, want] of R.direct) {
      for (const n of Object.keys(INSIDE)) hide(n, hidden.includes(n));
      run({ doc }, 'object.hide_collection', { collection_index, extend });
      assert.deepEqual(Object.entries(state().cols).filter(([, v]) => v).map(([n]) => n).sort(), [...want].sort(), `${hidden} then ${collection_index} ${extend}`);
    }
  });
  test('A long run of hiding and showing keeps every object and collection as there', () => {
    const { doc, put, state } = tree();
    let before = R.start;
    let compared = 0;
    for (const [op, props, , after] of R.log) {
      if (op.startsWith('hide_')) { put(before); run({ doc }, `object.${op}`, props); assert.deepEqual(state(), { cols: after.cols, objs: after.objs }, `${op} ${JSON.stringify(props)}`); compared++; }
      before = after;
    }
    assert.ok(compared > 40);
  });
  test('A constraint turned off leaves the object where it would have to stand, others still at work', () => {
    const flat = (m) => [0, 1, 2, 3].flatMap((i) => [0, 1, 2, 3].map((j) => m.elements[j * 4 + i]));
    const near = (a, b, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 2e-6, `${what}: ${a} is not ${b}`));
    for (const c of R.con) {
      const doc = createDocument();
      const empty = (name, location, turn) => addObject(doc, { type: 'EMPTY', name, location, rotation: turn.map((x) => (x * 180) / Math.PI) });
      const [target, parent, obj] = [empty('T', [1, 2, 3], [0.1, 0.2, 0.3]), empty('P', [1, 1, 0], [0, 0.4, 0]), empty('O', [4, 0, 1], [0.3, 0, 0.2])];
      if (c.seq.length > 1) obj.parent = parent.id;
      for (const [type, influence] of c.seq) {
        const made = Object.assign(createConstraint(type), { influence });
        if (type === 'LIMIT_LOCATION') Object.assign(made, { minX: -1e9, minY: -1e9, minZ: -1e9, maxX: 2, maxY: 1e9, maxZ: 1e9 }); else made.target = target.id;
        if (type === 'DAMPED_TRACK') made.axis = 'Y';
        obj.constraints.push(made);
      }
      const name = c.seq.map(([t]) => t).join();
      near(flat(worldMatrix(doc, obj)), c.before, `${name} before`);
      doc.selected = [obj.id]; doc.activeId = obj.id;
      run({ doc }, 'constraint.disable_keep_transform', { index: 0 });
      near(flat(worldMatrix(doc, obj)), c.after, `${name} after`);
      near(obj.location, [3, 7, 11].map((i) => c.basis[i]), `${name} location`);
      assert.deepEqual([obj.constraints[0].influence, obj.constraints[0].enabled], [0, true]);
    }
  });
});
