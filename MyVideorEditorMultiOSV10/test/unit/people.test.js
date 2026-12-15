// Faces: reading the detector, straightening, grouping by person.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { group, likeness, middle, readFaces, straighten, unit } from '../../src/domain/people.js';

/** The outputs of the detector with one face told by two neighbouring places of stride 16. */
function outputs(hits) {
  const out = {};
  for (const stride of [8, 16, 32]) {
    const n = (640 / stride) ** 2;
    for (const [name, size] of [['cls', 1], ['obj', 1], ['bbox', 4], ['kps', 10]]) out[`${name}_${stride}`] = { data: new Float32Array(n * size) };
  }
  for (const { stride, column, row, score, box, points } of hits) {
    const i = row * (640 / stride) + column;
    out[`cls_${stride}`].data[i] = score;
    out[`obj_${stride}`].data[i] = score;
    out[`bbox_${stride}`].data.set(box, i * 4);
    out[`kps_${stride}`].data.set(points, i * 10);
  }
  return out;
}

test('faces: places are read and the same face is told once', () => {
  const size = Math.log(5);
  const points = [-1, -1, 1, -1, 0, 0, -1, 1, 1, 1];
  const faces = readFaces(outputs([{ stride: 16, column: 10, row: 20, score: 0.95, box: [0.5, 0, size, size], points }, { stride: 16, column: 11, row: 20, score: 0.9, box: [-0.5, 0, size, size], points }, { stride: 8, column: 2, row: 2, score: 0.5, box: [0, 0, 1, 1], points }]));
  assert.equal(faces.length, 1);
  assert.deepEqual([faces[0].x, faces[0].y, faces[0].w].map(Math.round), [128, 280, 80]);
  assert.deepEqual(faces[0].points[1], [(1 + 10) * 16, (-1 + 20) * 16]);
});

test('faces: a turned, larger face is brought to its place', () => {
  const places = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];
  const [cos, sin] = [Math.cos(0.4) * 3, Math.sin(0.4) * 3];
  const seen = places.map(([x, y]) => [cos * x - sin * y + 200, sin * x + cos * y - 50]);
  const [a, b, e, f] = straighten(seen);
  seen.forEach(([x, y], i) => { assert.ok(Math.hypot(a * x - b * y + e - places[i][0], b * x + a * y + f - places[i][1]) < 0.01); });
});

test('people: alike faces come together, what the user said stays', () => {
  const axis = (k, noise, n) => unit(Float32Array.from({ length: 16 }, (_, i) => (i === k ? 1 : 0) + noise * Math.sin(i * 7 + n)));
  const faces = [...Array(5)].map((_, n) => ({ vec: axis(0, 0.15, n), score: 0.9 })).concat([...Array(4)].map((_, n) => ({ vec: axis(1, 0.15, n), score: 0.8 })));
  let next = 0;
  const made = group(faces, () => `n${next += 1}`);
  assert.equal(made.length, 2);
  assert.equal(new Set(faces.slice(0, 5).map((f) => f.person)).size, 1);
  assert.equal(new Set(faces.slice(5).map((f) => f.person)).size, 1);
  // "Not this person": the face leaves and does not come back.
  const wrong = faces[0].person;
  Object.assign(faces[0], { person: null, not: [wrong] });
  group(faces, () => `n${next += 1}`);
  assert.notEqual(faces[0].person, wrong);
  // A new picture finds its person again.
  const later = { vec: axis(1, 0.2, 40), score: 0.7 };
  group([...faces, later], () => 'new');
  assert.equal(later.person, faces[6].person);
  assert.ok(likeness(middle([faces[5].vec, faces[6].vec]), faces[7].vec) > 0.8);
});
