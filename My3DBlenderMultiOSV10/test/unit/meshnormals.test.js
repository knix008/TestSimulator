// Operators whose result lies in the corners of the faces, against stored results of the reference program.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { activeObject, addObject, createDocument, selectOnly } from '../../src/core/doc.js';
import { createMesh, selectAll, setEdgeSelection, setFaceSelection } from '../../src/core/mesh.js';
import { getOp, run } from '../../src/core/ops.js';
import { CASES, MESHES } from './meshnormals.data.js';

function outcome({ op, mode, sel, props, vec, uvSel, mesh: which }) {
  const { verts, faces, ...more } = structuredClone(MESHES[which]);
  const mesh = { ...createMesh(verts, faces), ...more, selMode: mode.toLowerCase() };
  const doc = createDocument();
  doc.objects = [];
  selectOnly(doc, addObject(doc, { type: 'MESH', name: 'Mesh', data: mesh }));
  doc.mode = 'EDIT';
  if (vec) doc.normalVector = vec;
  if (sel === 'all') selectAll(mesh);
  else if (mode === 'VERT') mesh.selV = [...sel];
  else (mode === 'FACE' ? setFaceSelection : setEdgeSelection)(mesh, sel);
  if (uvSel) mesh.uvSel = Object.fromEntries(uvSel.map((key) => [key, true]));
  const given = { ...props };
  for (const p of getOp(op).props ?? []) if (p.radians && p.name in given) given[p.name] *= 180 / Math.PI;
  run({ doc, images: {} }, op, given);
  return activeObject(doc).data;
}
const close = (mine, theirs, tolerance, what) => theirs.forEach((row, f) => row.forEach((p, k) => p.forEach((x, i) => assert.ok(Math.abs(mine[f][k][i] - x) <= tolerance, `${what}, face ${f}, corner ${k}: ${mine[f][k]} is not ${p}`))));
const sorted = (list) => list.map((p) => p.map((x) => (Math.abs(x) < 5e-4 ? 0 : x).toFixed(3)).join()).sort();

describe('corner normals, mirrored UVs and smoothing give what the reference gives', () => {
  for (const op of new Set(CASES.map((c) => c.op))) {
    test(op, () => {
      for (const c of CASES.filter((x) => x.op === op)) {
        const mesh = outcome(c);
        const { normals, sharp, uvs, verts, faceCount, unordered } = c.want;
        if (normals) close(mesh.cornerNormals, normals, 2e-3, `${c.id} normals`);
        if (sharp) assert.deepEqual(Object.keys(mesh.marks?.sharp ?? {}).filter((key) => mesh.marks.sharp[key]).sort(), [...sharp].sort(), `${c.id} sharp edges`);
        if (uvs) close(mesh.uvs, uvs, 1e-5, `${c.id} UVs`);
        if (faceCount) assert.equal(mesh.faces.length, faceCount, c.id);
        if (verts && unordered) assert.deepEqual(sorted(mesh.verts), sorted(verts), c.id);
        else if (verts) close([mesh.verts], [verts], 1e-5, `${c.id} positions`);
      }
    });
  }
});
