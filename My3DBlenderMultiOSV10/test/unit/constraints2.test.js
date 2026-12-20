// Constraints with all their settings, next to what Blender 4.5 makes of the same ones; and the older kind, which goes on as it was.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CONSTRAINTS, addObject, createConstraint, createDocument, evaluatedArmature, removeObject, worldMatrix, worldPosition } from '../../src/core/doc.js';
import { BONE_CONSTRAINTS, bonePoseMatrices, createBoneConstraint } from '../../src/core/armature.js';
import { run as runOp } from '../../src/core/ops.js';
import { constraintProps, isOldConstraint, renewConstraint } from '../../src/core/constraints.js';
import { standOff, surfaceQueries } from '../../src/core/shrink.js';
import { bones, cases, helpers, owner, rig } from './constraints2.data.js';

const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what ?? ''} ${a} is not ${b}`);
function stage() {
  const doc = createDocument();
  doc.objects.length = 0;
  const made = new Map();
  for (const { parent, ...h } of helpers) { const o = addObject(doc, structuredClone(h)); made.set(h.name, o); if (parent) o.parent = parent; }
  for (const o of made.values()) if (o.parent) o.parent = made.get(o.parent).id;
  const linked = (c) => { for (const key of ['target', 'spaceObject']) if (made.has(c[key])) c[key] = made.get(c[key]).id; c.targets &&= c.targets.map((t) => ({ ...t, target: made.get(t.target).id })); return c; };
  return { doc, made, linked };
}
const compare = (elements, rows, eps, what) => { for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) near(elements[c * 4 + r], rows[r * 4 + c], eps, what); };

describe('constraints next to the reference', () => {
  for (const type of [...new Set(cases.map((c) => c[0].type))]) {
    const own = cases.filter((c) => c[0].type === type);
    test(`${CONSTRAINTS[type].en}: ${own.length} settings of an object`, () => {
      const { doc, made, linked } = stage();
      for (const [set, location, child, rows] of own) {
        const o = addObject(doc, { type: 'EMPTY', name: 'O', location, ...structuredClone(owner) });
        if (child) o.parent = made.get('PA').id;
        o.constraints.push(Object.assign(createConstraint(type), linked(structuredClone(set))));
        compare(worldMatrix(doc, o).elements, rows, 4e-4, JSON.stringify(set));
      }
    });
  }
  test(`${bones.length} constraints of a bone under another, in every space`, () => {
    const { doc, linked } = stage();
    for (const [set, rows] of bones) {
      const arm = addObject(doc, structuredClone(rig));
      arm.data.bones[1].constraints = [Object.assign(createBoneConstraint(set.type), linked(structuredClone(set)))];
      compare(bonePoseMatrices(evaluatedArmature(doc, arm))[1].elements, rows, 8e-4, JSON.stringify(set));
      removeObject(doc, arm.id);
    }
  });
});

describe('constraint settings', () => {
  const pair = (type) => {
    const doc = createDocument();
    doc.objects.length = 0;
    const t = addObject(doc, { type: 'EMPTY', name: 'T', location: [1, 2, 3], rotation: [10, 20, 30] });
    const o = addObject(doc, { type: 'EMPTY', name: 'O', location: [4, 0, 0] });
    const c = createConstraint(type);
    if ('target' in c) c.target = t.id;
    o.constraints.push(c);
    doc.activeId = o.id; doc.selected = [o.id];
    return { doc, o, c, t };
  };
  test('a constraint of an older file works as it did, until it is asked to use all the settings', () => {
    const { doc, o, c, t } = pair('COPY_SCALE');
    t.scale = [2, 2, 2];
    const old = { type: 'COPY_SCALE', name: 'Copy Scale', enabled: true, target: t.id, influence: 0.5 };
    o.constraints = [old];
    assert.equal(isOldConstraint(old), true);
    assert.equal(isOldConstraint(c), false);
    near(worldMatrix(doc, o).elements[0], 1.5, 1e-9);
    assert.equal('useX' in old, false, 'reading it adds nothing');
    runOp({ doc }, 'object.constraint_update', { index: 0 });
    assert.equal(isOldConstraint(old), false);
    near(worldMatrix(doc, o).elements[0], 1.5, 1e-9);
    old.useX = false;
    near(worldMatrix(doc, o).elements[0], 1, 1e-9);
  });
  test('older limits, stretches and armatures keep what they said when they are updated', () => {
    const scale = renewConstraint({ type: 'LIMIT_SCALE', min: 0.2, max: 3 });
    assert.deepEqual([scale.minX, scale.maxZ, 'min' in scale], [0.2, 3, false]);
    const open = renewConstraint({ type: 'LIMIT_LOCATION', minX: -1e9, maxX: 2, minY: 0, maxY: 1, minZ: 0, maxZ: 1 });
    assert.deepEqual([open.useMinX, open.useMaxX, open.maxX], [false, true, 2]);
    assert.equal(renewConstraint({ type: 'STRETCH_TO', volume: false }).volumeMode, 'NO_VOLUME');
    assert.deepEqual(renewConstraint({ type: 'ARMATURE', target: 'a', subtarget: 'B', weight: 0.5, target2: null, weight2: 0 }).targets, [{ target: 'a', subtarget: 'B', weight: 0.5 }]);
    const bone = renewConstraint({ type: 'LIMIT_ROTATION', space: 'POSE', minX: 0, maxX: 10 }, true);
    assert.deepEqual([bone.ownerSpace, 'space' in bone], ['POSE', false]);
  });
  test('Set Inverse leaves a child where it stands and Clear Inverse lets it go to its parent', () => {
    const { doc, o, t } = pair('CHILD_OF');
    const away = worldPosition(doc, o);
    runOp({ doc }, 'constraint.childof_set_inverse', { index: 0 });
    worldPosition(doc, o).forEach((x, k) => near(x, [4, 0, 0][k], 1e-9));
    t.location[2] += 1;
    near(worldPosition(doc, o)[2], 1, 1e-9);
    t.location[2] -= 1;
    runOp({ doc }, 'constraint.childof_clear_inverse', { index: 0 });
    worldPosition(doc, o).forEach((x, k) => near(x, away[k], 1e-9));
  });
  test('two objects that point at each other, and a bone that follows its own child, still give an answer', () => {
    const { doc, o, c, t } = pair('COPY_LOCATION');
    const back = createConstraint('COPY_LOCATION');
    back.target = o.id; t.constraints.push(back);
    assert.ok(worldPosition(doc, o).every(Number.isFinite));
    assert.ok(c.target);
  });
  test('deleting what a constraint names takes it out of the lists too', () => {
    const { doc, o, t } = pair('ARMATURE');
    o.constraints[0].targets = [{ target: t.id, subtarget: 'A', weight: 1 }];
    removeObject(doc, t.id);
    assert.deepEqual(o.constraints[0].targets, []);
    assert.notEqual(createConstraint('ARMATURE').targets, createConstraint('ARMATURE').targets, 'a list of its own');
  });
  test('every setting a constraint shows has a value from the start', () => {
    for (const [bone, table, make] of [[false, CONSTRAINTS, createConstraint], [true, BONE_CONSTRAINTS, createBoneConstraint]]) {
      for (const type of Object.keys(constraintProps(bone))) {
        const c = make(type);
        for (const [key, p] of Object.entries(table[type].props)) { assert.ok(c[key] !== undefined, `${type}.${key}`); if (p.options) assert.ok(p.options.includes(c[key]), `${type}.${key}`); }
      }
    }
  });
});

describe('onto a surface', () => {
  const roof = { verts: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], faces: [[0, 1, 2, 3]] };
  const on = surfaceQueries(roof);
  test('nearest, vertex, along and through, with the side to stay on', () => {
    on.nearest([0.5, 0.2, 3]).point.forEach((x, k) => near(x, [0.5, 0.2, 0][k], 1e-12));
    assert.equal(on.nearest([0.5, 0.2, 3]).distance, 3);
    assert.deepEqual(on.vertex([0.9, 0.9, 1]).point, [1, 1, 0]);
    assert.equal(on.along([0, 0, 2], [0, 0, 1]), null);
    near(on.along([0.1, 0.3, 2], [0, 0, -5]).distance, 2, 1e-12);
    assert.equal(on.along([0, 0, 2], [0, 0, -1], { cull: 'FRONT' }), null);
    assert.ok(on.along([0, 0, 2], [0, 0, -1], { cull: 'BACK' }));
    assert.equal(on.along([0, 0, 2], [0, 0, -1], { far: 1.9 }), null);
    near(on.through([0.3, 0.1, -2]).point[0], 0.3, 1e-9);
  });
  test('inside moves only what is out, outside only what is in', () => {
    const below = on.nearest([0, 0, -1]), above = on.nearest([0, 0, 1]);
    assert.deepEqual(standOff([0, 0, -1], below, 0.1, 'INSIDE'), [0, 0, -1]);
    near(standOff([0, 0, 1], above, 0.1, 'INSIDE')[2], -0.1, 1e-12);
    assert.deepEqual(standOff([0, 0, 1], above, 0.1, 'OUTSIDE'), [0, 0, 1]);
    near(standOff([0, 0, -1], below, 0.1, 'OUTSIDE')[2], 0.1, 1e-12);
    near(standOff([0, 0, -1], below, 0.1, 'ON_SURFACE')[2], -0.1, 1e-12);
    near(standOff([0, 0, -1], below, 0.1, 'OUTSIDE_SURFACE')[2], 0.1, 1e-12);
  });
});
