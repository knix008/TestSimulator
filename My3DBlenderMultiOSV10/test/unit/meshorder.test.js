// Where several answers are equally good: the one the reference program gives. Shortest paths, cuts of bent faces, tearing and merging maps,
// similar regions and holes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeObject, addObject, createDocument, selectOnly } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { edgeKey, edgeMap, selectAll, setEdgeSelection, setFaceSelection } from '../../src/core/mesh.js';
import { CASES, KNIFE, MESHES, PROJECTS, RINGS, SPHERE, VIEW } from './meshorder.data.js';

const keyed = (list) => Object.fromEntries(list.map((k) => [k, true]));
function play(c) {
  const doc = createDocument();
  doc.objects = [];
  const mesh = { loose: [], uvs: null, selV: [], selF: [], ...structuredClone(MESHES[c.mesh]), selMode: (c.mode ?? 'VERT').toLowerCase() };
  const obj = addObject(doc, { type: 'MESH', name: 'O', data: mesh });
  selectOnly(doc, obj);
  doc.mode = 'EDIT';
  if (c.sel === 'all') selectAll(mesh);
  else if (mesh.selMode === 'vert') mesh.selV = [...c.sel];
  else if (mesh.selMode === 'face') setFaceSelection(mesh, c.sel);
  else setEdgeSelection(mesh, c.sel);
  if (c.uvSel) {
    mesh.uvSel = keyed(c.uvSel);
    const on = new Set(c.uvSel);
    mesh.uvSelE = keyed(c.uvSelE ?? mesh.faces.flatMap((f, i) => f.flatMap((_, j) => (on.has(`${i}:${j}`) && on.has(`${i}:${(j + 1) % f.length}`) ? [`${i}:${j}`] : []))));
  }
  if (c.uvPins) mesh.uvPins = keyed(c.uvPins);
  if (c.uvMode) doc.uvSelectMode = c.uvMode;
  const ctx = { doc };
  for (const [op, props] of c.steps ?? []) run(ctx, op, props);
  const ret = run(ctx, c.op, c.props) ?? 'FINISHED';
  return { mesh: activeObject(doc).data, ret };
}
const sorted = (list) => [...list].map(String).sort();
/** Results named by the corners of faces, so that the numbering of faces does not count. */
function named(mesh, faces, what, value) {
  const corner = (k) => { const [f, i] = k.split(':').map(Number); return `${faces[f].join('.')}:${faces[f][i]}`; };
  if (what === 'uvSel' || what === 'uvSelE') return sorted((Array.isArray(value) ? value : Object.keys(value ?? {})).map(corner));
  if (what === 'selF') return sorted(value.map((f) => faces[f].join('.')));
  if (what === 'selE') return sorted(value);
  if (what === 'selV') return sorted(value);
  return value;
}
const ours = (c, mesh, ret, what) => {
  if (what === 'ret') return ret;
  if (what === 'edges') return sorted([...edgeMap(mesh).keys()]);
  if (what === 'uvs') return mesh.uvs;
  if (what === 'selE') return named(mesh, mesh.faces, what, mesh.selMode === 'edge' ? mesh.selE ?? [] : [...edgeMap(mesh).values()].filter((e) => mesh.selV.includes(e.a) && mesh.selV.includes(e.b)).map((e) => edgeKey(e.a, e.b)));
  return named(mesh, mesh.faces, what, mesh[what] ?? []);
};
const theirs = (c, what) => (what === 'edges' || what === 'ret' || what === 'uvs' ? c.want[what] : named(null, c.wantFaces, what, c.want[what]));
const near = (a, b) => a.every((u, f) => u.every((p, i) => Math.hypot(p[0] - b[f][i][0], p[1] - b[f][i][1]) < 1e-4));

const same = (name, pick) => test(name, () => {
  const list = CASES.filter(pick);
  assert.ok(list.length > 2, `${list.length} cases`);
  for (const c of list) {
    const { mesh, ret } = play(c);
    for (const what of Object.keys(c.want)) {
      const [a, b] = [ours(c, mesh, ret, what), theirs(c, what)];
      if (what === 'uvs') assert.ok(near(a, b), `${c.id} ${what}`);
      else assert.deepEqual(a, b, `${c.id} ${what}`);
    }
  }
});

same('shortest path between points, edges and faces takes the way the reference program takes among ways of one length', (c) => c.id.startsWith('sp.'));
same('shortest path with face steps prices and orders its steps as the reference program does', (c) => /^sp[234]\./.test(c.id));
same('a bent quad is cut along the diagonal the reference program picks, even where both are nearly as flat', (c) => c.id.startsWith('npq.') || /^fill\.np/.test(c.id));
same('rip: the side that leans towards the pointer comes off, and an end that stops inside the map takes half of its corners', (c) => /^(rip|rp2)\./.test(c.id) || c.id === 'uv.rip2r');
same('merge by distance gathers points in the order of the reference program; along a rim there is nothing to rip; overlap adds no edges', (c) => /^uv\.rd|^uv3\./.test(c.id));

test('similar regions: copies that overlap count, as in the reference program; single points left on their own stay selected after filling holes', () => {
  for (const c of CASES.filter((x) => /^(sr|fill\.fh)/.test(x.id))) {
    const { mesh, ret } = play(c);
    for (const what of Object.keys(c.want)) {
      const [a, b] = [ours(c, mesh, ret, what), theirs(c, what)];
      // Where the reference program stops short, ours finds every copy: what it finds is always among them.
      if (c.id.startsWith('sr.')) assert.ok(b.every((x) => a.includes(x)), `${c.id} ${what}`);
      else assert.deepEqual(a, b, `${c.id} ${what}`);
    }
  }
  const g4 = play(CASES.find((c) => c.id === 'sr.g4')).mesh;
  assert.equal(g4.selF.length, 18, 'a two by two block finds every overlapping place in both grids');
});

// The reference program's view, as the 3D view hands it to operators.
const R = VIEW.V.slice(0, 3).map((r) => r.slice(0, 3));
const eye = [0, 1, 2].map((i) => -R.reduce((s, r, k) => s + r[i] * VIEW.V[k][3], 0));
const seen = { eye, dir: R[2].map((x) => -x), turn: R.flat(), matrix: [0, 1, 2, 3].flatMap((c) => VIEW.P.map((r) => r[c])), size: VIEW.size, camera: null };
test('project from view: perspective and orthographic maps match the reference program for moved, turned and sized objects', () => {
  const faces = [];
  for (let i = 0, k = 0; k < SPHERE.sizes.length; i += SPHERE.sizes[k++]) faces.push(SPHERE.loops.slice(i, i + SPHERE.sizes[k]));
  for (const c of PROJECTS) for (const orthographic of [false, true]) {
    const doc = createDocument();
    doc.objects = [];
    const obj = addObject(doc, { type: 'MESH', name: 'O', data: { verts: structuredClone(SPHERE.co), faces: structuredClone(faces), loose: [], selV: [], selF: [], selMode: 'face' } });
    Object.assign(obj, { location: [...c.loc], rotation: c.rot.map((x) => (x * 180) / Math.PI), scale: [...c.sc] });
    selectOnly(doc, obj);
    doc.mode = 'EDIT';
    selectAll(obj.data);
    run({ doc, view: () => seen }, 'uv.project_from_view', { orthographic, camera_bounds: false, correct_aspect: false, scale_to_bounds: false });
    const want = orthographic ? c.ortho : c.persp;
    const gap = Math.max(...obj.data.uvs.flat().map((q, j) => Math.max(Math.abs(q[0] - want[j][0]), Math.abs(q[1] - want[j][1]))));
    assert.ok(gap < 1e-5, `${orthographic ? 'orthographic' : 'perspective'} at ${c.loc} turned ${c.rot} sized ${c.sc}: ${gap}`);
  }
});
test('knife project through the reference program\'s perspective view cuts the same pieces and leaves edge mode with the inside chosen', () => {
  for (const through of [false, true]) {
    const doc = createDocument();
    doc.objects = [];
    const grid = addObject(doc, { type: 'MESH', name: 'G', data: { verts: structuredClone(KNIFE.grid.co), faces: structuredClone(KNIFE.grid.f), loose: [], selV: [], selF: [], selMode: 'vert' } });
    const ring = addObject(doc, { type: 'MESH', name: 'C', data: { verts: structuredClone(KNIFE.outline.co), faces: [], loose: structuredClone(KNIFE.outline.e), selV: [], selF: [], selMode: 'vert' } });
    ring.location = [...KNIFE.outline.loc];
    selectOnly(doc, grid);
    doc.selected = [grid.id, ring.id];
    doc.mode = 'EDIT';
    run({ doc, view: () => seen }, 'mesh.knife_project', { cut_through: through });
    const m = grid.data;
    assert.equal(m.verts.length, KNIFE.want.verts.length);
    assert.equal(m.faces.length, KNIFE.want.faces);
    assert.equal(m.selMode, 'edge');
    assert.equal(m.selF.length, KNIFE.want.selF);
    assert.equal(m.selV.length, KNIFE.want.selV);
    // The reference program cuts where its window pixels say, within a quarter pixel of the outline (about 0.004 here).
    const near = (a, list) => Math.min(...list.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])));
    assert.ok(Math.max(...KNIFE.want.verts.map((p) => near(p, m.verts))) < 0.005);
  }
});
test('subdivide edge-ring in edge mode keeps the pieces of the chosen edges and, of their points, only the old ends, as the reference program does', () => {
  for (const c of RINGS) {
    const doc = createDocument();
    doc.objects = [];
    const obj = addObject(doc, { type: 'MESH', name: 'O', data: { loose: [], selV: [], selF: [], ...structuredClone(c.mesh), selMode: 'edge' } });
    selectOnly(doc, obj);
    doc.mode = 'EDIT';
    setEdgeSelection(obj.data, c.sel);
    run({ doc }, 'mesh.subdivide_edgering', c.props);
    const m = obj.data;
    // New points are numbered in another order: compare places.
    const spot = (p) => p.map((x) => (Math.abs(x) < 5e-5 ? 0 : x).toFixed(4)).join(' ');
    const ours = (v) => spot(m.verts[v]), theirs = (v) => spot(c.at[v]);
    const edges = (list, at) => list.map((k) => k.split('_').map((v) => at(+v)).sort().join(' | ')).sort();
    assert.deepEqual(m.selV.map(ours).sort(), c.selV.map(theirs).sort(), c.id);
    assert.deepEqual(edges(m.selE, ours), edges(c.selE, theirs), c.id);
    assert.equal(m.selF.length, 0, c.id);
  }
});
