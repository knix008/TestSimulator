// Undo keeps only what a step changed: whatever is done, going back and forth gives the document exactly as it was, and the saved file never changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultScene, deserialize, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { LiveMesh } from '../../src/core/sculptmesh.js';
import { followMesh } from '../../src/core/livefollow.js';
import { IndexSet } from '../../src/core/indexset.js';
import { seeded } from '../../src/core/brushengine.js';
import { lateOf, storeLate } from '../../src/core/latepictures.js';

const N = 48; // 2401 vertices, 2304 faces: long enough to be kept as lists
function sheet(n = N) {
  const mesh = { verts: [], faces: [], uvs: [], faceMat: [] };
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) mesh.verts.push([x / n, y / n, 0]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = y * (n + 1) + x; mesh.faces.push([a, a + 1, a + n + 2, a + n + 1]); mesh.uvs.push([[0, 0], [1, 0], [1, 1], [0, 1]]); mesh.faceMat.push(0); }
  return mesh;
}
function scene() {
  const doc = createDefaultScene();
  const obj = doc.objects.find((o) => o.type === 'MESH');
  Object.assign(obj.data, sheet(), { vgroups: [{ name: 'Group', w: {} }] });
  return { doc, data: obj.data, obj };
}
const same = (a, b, what) => assert.ok(a === b, `${what}: the text differs (${a.length} and ${b.length} long)`);

test('every kind of list comes back exactly, over many steps back and forth and by jumps', () => {
  const random = seeded(5);
  const { doc, data } = scene();
  const history = new History();
  history.reset(doc);
  const texts = [serialize(doc)];
  const edits = {
    verts: () => { data.verts = data.verts.slice(); for (let i = 0; i < 40; i++) data.verts[Math.floor(random() * 2401)] = [random(), -random() * 1e-9, random() * 1e9]; },
    mask: () => { data.mask = Array.from({ length: 2401 }, () => random()); },
    sets: () => { data.faceSets = (data.faceSets ?? new Array(2304).fill(1)).slice(); data.faceSets[Math.floor(random() * 2304)] = 7; },
    colors: () => { data.colors = Array.from({ length: 2401 }, () => [random(), 0, 1]); },
    weights: () => { data.vgroups = [{ name: 'Group', w: Object.fromEntries(Array.from({ length: 1800 }, (_, i) => [i + 3, random()])) }]; },
    weight: () => { data.vgroups = [{ ...data.vgroups[0], w: { ...data.vgroups[0].w, 5: random() } }]; },
    holes: () => { data.uvs = data.uvs.map((u, i) => (i % 5 ? u : null)); },
    uv: () => { data.uvs = data.uvs.slice(); data.uvs[9] = [[random(), 0], [1, 0], [1, 1], [0, 1]]; },
    ngon: () => { data.faces = data.faces.slice(); data.faces.splice(10, 2, [10, 11, 12, 61, 60, 59]); data.uvs = null; data.faceMat = data.faces.map(() => 0); data.faceSets = null; },
    hide: () => { data.hideV = Array.from({ length: 1500 }, (_, i) => i); },
    shorter: () => { data.hideV = data.hideV.slice(0, 1100); },
    bools: () => { data.faceSmooth = data.faces.map(() => random() > 0.5); },
    name: () => { doc.objects[0].name += 'x'; },
  };
  for (const [name, edit] of Object.entries(edits)) { edit(); assert.equal(history.push(doc, name), true, name); texts.push(serialize(doc)); }
  const last = texts.length - 1;
  for (let i = last - 1; i >= 0; i--) same(history.undo(), texts[i], `back to ${i}`);
  for (let i = 1; i <= last; i++) same(history.redo(), texts[i], `forward to ${i}`);
  for (const i of [3, 10, 0, 7, last, 1]) { assert.equal(history.go(i), true); same(history.textNow(), texts[i], `jump to ${i}`); same(serialize(history.document()), texts[i], `the document of ${i}`); }
  assert.equal(history.undo() && history.redo() && history.redo() !== null, true);
});

test('a stroke names the vertices it moved, and a step that changed nothing is none', () => {
  const { doc, data } = scene();
  const history = new History();
  history.reset(doc);
  const before = serialize(doc);
  data.verts[70] = [5, 6, 7];
  data.verts[2000] = [1, 2, 3];
  assert.equal(history.push(doc, 'Stroke', { data, verts: [70, 2000] }), true);
  const after = serialize(doc);
  assert.equal(history.push(doc, 'Nothing', { data, verts: [70] }), false);
  assert.equal(history.entries().items.length, 2);
  same(history.undo(), before, 'undo');
  same(history.redo(), after, 'redo');
});

test('the document of a step takes over every list that is the same, item by item', () => {
  const { doc, data } = scene();
  const history = new History();
  history.reset(doc);
  data.verts[5] = [9, 9, 9];
  history.push(doc, 'Stroke', { data, verts: [5] });
  history.back();
  const was = history.document({ trust: true });
  const own = was.objects.find((o) => o.type === 'MESH').data;
  assert.equal(own.faces, data.faces);
  assert.equal(own.uvs, data.uvs);
  assert.equal(own.verts[6], data.verts[6]);
  assert.deepEqual(own.verts[5], [5 / N, 0, 0]);
});

test('lists changed in place since the step are noticed unless they are trusted', () => {
  const { doc, data, obj } = scene();
  const history = new History();
  history.reset(doc);
  const before = serialize(doc);
  obj.loc = [1, 2, 3];
  history.push(doc, 'Move');
  data.verts[100] = [8, 8, 8]; // behind its back
  history.back();
  same(serialize(history.document()), before, 'undo');
});

test('two edits joined are one step that can be taken apart again', () => {
  const { doc, data, obj } = scene();
  const history = new History();
  history.reset(doc);
  const texts = [serialize(doc)];
  data.verts[1] = [4, 4, 4];
  history.push(doc, 'Extrude');
  texts.push(serialize(doc));
  obj.loc = [0, 0, 5];
  data.verts[2] = [3, 3, 3];
  history.join(doc);
  texts.push(serialize(doc));
  assert.deepEqual(history.entries().items, ['Original', 'Extrude']);
  same(history.textNow(), texts[2], 'joined');
  same(history.split(), texts[1], 'between');
  same(history.undo(), texts[0], 'undone');
});

test('steps past the number kept or the room for them are let go of, the oldest first', () => {
  const { doc, data } = scene();
  const few = new History(3);
  few.reset(doc);
  for (let i = 0; i < 9; i++) { data.verts[i] = [i, 1, 1]; few.push(doc, `Step ${i}`); }
  assert.equal(few.undoStack.length, 3);
  const random = seeded(2);
  const small = new History(64, 1.2e6);
  small.reset(doc);
  for (let i = 0; i < 40; i++) { data.verts = data.verts.map(() => [random(), random(), random()]); small.push(doc, `Step ${i}`); }
  assert.ok(small.store.bytes <= 1.2e6, `${small.store.bytes} bytes`);
  assert.ok(small.undoStack.length < 40 && small.undoStack.length >= 1);
  const now = serialize(doc);
  small.undo();
  same(small.redo(), now, 'still right');
});

test('a step costs what it changed', () => {
  const { doc, data } = scene();
  const history = new History();
  history.reset(doc);
  const whole = history.store.bytes;
  for (let i = 0; i < 20; i++) { data.verts[i * 100] = [i, 2, 2]; history.push(doc, `Stroke ${i}`, { data, verts: [i * 100] }); }
  assert.ok(history.store.bytes - whole < whole * 0.25, `${whole} bytes at first, ${history.store.bytes} after 20 strokes`);
});

test('painted pictures are packed when their file is read, and undo brings the pixels back', () => {
  const doc = createDefaultScene();
  const [width, height] = [200, 130];
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  const image = { id: 'img', name: 'Image', width, height, dataUrl: '' };
  doc.images.push(image);
  let packed = 0;
  const encode = ({ rgba: px }) => { packed++; return `data:image/png;base64,${px.reduce((s, x) => (s * 31 + x) % 1e9, 7)}`; };
  const entry = { width, height, rgba };
  storeLate(image, entry, encode, null);
  const history = new History();
  history.encode = encode;
  history.reset(doc);
  const paint = (x, y, v) => { entry.rgba[(y * width + x) * 4] = v; storeLate(image, entry, encode, [{ x0: x, y0: y, x1: x, y1: y }]); };
  const states = [entry.rgba.slice()];
  for (const [x, y, v] of [[3, 3, 10], [150, 100, 20], [3, 3, 30]]) { paint(x, y, v); history.push(doc, 'Paint', {}); states.push(entry.rgba.slice()); }
  assert.equal(packed, 0);
  const file = serialize(doc);
  assert.match(file, /data:image\/png;base64,\d+/);
  assert.equal(packed, 1);
  const images = { img: entry };
  for (const i of [2, 1, 0]) { history.back(); const then = history.document({ trust: true, pictures: images }); assert.deepEqual(entry.rgba, states[i], `back to ${i}`); assert.equal(then.images.at(-1).dataUrl, encode({ rgba: states[i] })); }
  for (const i of [1, 2, 3]) { history.forth(); history.document({ trust: true, pictures: images }); assert.deepEqual(entry.rgba, states[i], `forward to ${i}`); }
  same(history.textNow(), file, 'the file of the last step');
  assert.ok(lateOf(history.document({ trust: true, pictures: images }).images.at(-1)));
});

test('a held mesh follows undo: the same as one made anew', () => {
  const { doc, data } = scene();
  Object.assign(data, { mask: data.verts.map(() => 0), faceSets: data.faces.map(() => 1), smooth: true });
  const live = new LiveMesh(data);
  const next = deserialize(serialize(doc)).objects.find((o) => o.type === 'MESH').data;
  for (const key of ['faces', 'uvs', 'faceMat']) next[key] = data[key]; // what undo takes over
  const random = seeded(3);
  for (let i = 0; i < 300; i++) { next.verts[i * 3] = [random(), random(), random()]; next.mask[i * 5] = random(); next.faceSets[i * 2] = 4; }
  next.hideV = [7, 8];
  next.hideF = [3];
  assert.equal(followMesh(live, next), true);
  const anew = new LiveMesh(next);
  assert.deepEqual(live.pos, anew.pos);
  assert.deepEqual(live.mask, anew.mask);
  assert.deepEqual(live.sets, anew.sets);
  assert.deepEqual(live.hideV, anew.hideV);
  assert.deepEqual(live.hideT, anew.hideT);
  const kept = live.normals.slice(); // its quads stay cut as they were while it is held, so its normals are those of its own triangles
  live.allNormals();
  assert.ok(kept.every((x, i) => Math.abs(x - live.normals[i]) < 1e-12));
  live.box.subarray(0, 6).forEach((x, i) => assert.equal(x, anew.box[i]));
  assert.equal(followMesh(live, { ...next, faces: next.faces.slice(1) }), false);
});

test('a set of numbers fills, empties and grows as a set does', () => {
  const random = seeded(9);
  const own = new IndexSet(20);
  const other = new Set();
  for (let i = 0; i < 5000; i++) {
    const x = Math.floor(random() * 300);
    if (random() < 0.3) assert.equal(own.delete(x), other.delete(x)); else { assert.equal(own.add(x), !other.has(x)); other.add(x); }
    if (i % 1700 === 1699) { own.clear(); other.clear(); }
  }
  assert.equal(own.size, other.size);
  assert.deepEqual([...own.sorted()], [...other].sort((a, b) => a - b));
  for (let x = 0; x < 300; x++) assert.equal(own.has(x), other.has(x));
  assert.deepEqual([...own.fill(5)], [0, 1, 2, 3, 4]);
});
