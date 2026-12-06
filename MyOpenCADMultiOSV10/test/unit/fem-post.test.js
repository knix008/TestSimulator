// FEM mesh exchange, element quality and result post-processing: INP / UNV / VTK / VTU round trips, the quality of
// regular, flat and inverted tets, cut planes, clips, iso-surfaces, line samples, probes, the field calculator and
// the line chart — on a structured tet mesh of a box built here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeInp, readInp, writeUnv, readUnv, writeVtk, readVtk, writeVtu, readVtu, meshFormats } from '../../src/cad/fem/meshio.js';
import { meshQuality, triangleQuality } from '../../src/cad/fem/quality.js';
import { cutPlane, clipPlane, clipScalar, isoSurface, contours, sampleLine, probePoint, warp, glyphs, fieldCalc, extremes, lineChartSvg, isoCurve, lineCrossings, clipLineElements, probeMesh, sampleLineOnMesh } from '../../src/cad/fem/post.js';
import { volumeOf, VOLUME_LIMIT } from '../../src/wb/fem-run.js';

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);

/** A box [0,L]³ split into n³ cubes of 6 Kuhn tets each (positive), with its outward boundary triangles. */
function boxMesh(n = 3, L = 1) {
  const id = (i, j, k) => (i * (n + 1) + j) * (n + 1) + k;
  const nodes = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) for (let k = 0; k <= n; k++) nodes.push((i * L) / n, (j * L) / n, (k * L) / n);
  const X = Float64Array.from(nodes), tets = [];
  const vol = (a, b, c, d) => { const P = (q) => [X[3 * q], X[3 * q + 1], X[3 * q + 2]]; const [p0, p1, p2, p3] = [P(a), P(b), P(c), P(d)]; const u = p1.map((x, t) => x - p0[t]), v = p2.map((x, t) => x - p0[t]), w = p3.map((x, t) => x - p0[t]); return u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]); };
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) {
    for (const p of perms) {
      const c = [0, 0, 0], path = [id(i, j, k)];
      for (const axis of p) { c[axis]++; path.push(id(i + c[0], j + c[1], k + c[2])); }
      let [a, b, cc, d] = path;
      if (vol(a, b, cc, d) < 0) [b, cc] = [cc, b];
      tets.push(a, b, cc, d);
    }
  }
  const T = Int32Array.from(tets);
  // Boundary: faces used once (wound outwards for a positive tet).
  const FACES = [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]];
  const count = new Map();
  for (let e = 0; e < T.length / 4; e++) for (const f of FACES) { const tri = f.map((q) => T[4 * e + q]); const key = [...tri].sort((x, y) => x - y).join(','); const c = count.get(key); count.set(key, c ? { n: c.n + 1, tri } : { n: 1, tri }); }
  const tris = []; for (const { n: c, tri } of count.values()) if (c === 1) tris.push(...tri);
  return { nodes: X, tets: T, surface: { nodes: X, tris: Uint32Array.from(tris) } };
}

/** T10 elements of a T4 mesh (mid-edge nodes added, shared). */
function tet10Of(nodes, tets) {
  const X = [...nodes], map = new Map(), out = [];
  const mid = (a, b) => { const key = a < b ? `${a}_${b}` : `${b}_${a}`; if (!map.has(key)) { map.set(key, X.length / 3); X.push((nodes[3 * a] + nodes[3 * b]) / 2, (nodes[3 * a + 1] + nodes[3 * b + 1]) / 2, (nodes[3 * a + 2] + nodes[3 * b + 2]) / 2); } return map.get(key); };
  for (let e = 0; e < tets.length / 4; e++) {
    const c = [0, 1, 2, 3].map((k) => tets[4 * e + k]);
    out.push(...c, mid(c[0], c[1]), mid(c[1], c[2]), mid(c[2], c[0]), mid(c[0], c[3]), mid(c[1], c[3]), mid(c[2], c[3]));
  }
  return { nodes: Float64Array.from(X), conn: Int32Array.from(out) };
}

function sampleMesh() {
  const box = boxMesh(2);
  const nn = box.nodes.length / 3;
  const T = new Float64Array(nn), U = new Float64Array(3 * nn), S = new Float64Array(6 * nn);
  for (let i = 0; i < nn; i++) { const [x, y, z] = [box.nodes[3 * i], box.nodes[3 * i + 1], box.nodes[3 * i + 2]]; T[i] = 20 + 3.5 * x - y / 3; U.set([x * 0.1, -y * 1e-5, z / 7], 3 * i); S.set([x, y, z, x * y, y * z, z * x + 1 / 3], 6 * i); }
  return {
    nodes: box.nodes,
    cells: [{ type: 'tet4', conn: box.tets }, { type: 'tri3', conn: Int32Array.from(box.surface.tris) }],
    groups: [{ name: 'Fixed', kind: 'node', ids: Int32Array.from([0, 1, 2]) }, { name: 'Shell', kind: 'element', ids: Int32Array.from([box.tets.length / 4, box.tets.length / 4 + 1]) }],
    pointData: { Temperature: { components: 1, values: T }, Displacement: { components: 3, values: U }, Stress: { components: 6, values: S } },
  };
}

function sameMesh(a, b, { data = true, groups = true, what = '' } = {}) {
  assert.deepEqual(Array.from(b.nodes), Array.from(a.nodes), `${what} nodes`);
  assert.deepEqual(b.cells.map((c) => [c.type, Array.from(c.conn)]), a.cells.map((c) => [c.type, Array.from(c.conn)]), `${what} cells`);
  if (groups) assert.deepEqual(b.groups.map((g) => [g.name, g.kind, Array.from(g.ids)]), a.groups.map((g) => [g.name, g.kind, Array.from(g.ids)]), `${what} groups`);
  if (data) for (const [k, f] of Object.entries(a.pointData)) {
    assert.ok(b.pointData[k], `${what} point data ${k}`);
    assert.equal(b.pointData[k].components, f.components, `${what} ${k} components`);
    const tol = data === 'e13' ? 1e-5 : 0;
    f.values.forEach((v, i) => near(b.pointData[k].values[i], v, tol * Math.max(1, Math.abs(v)), `${what} ${k}[${i}]`));
  }
}

test('VTK legacy export parses back: counts, cells and point data', () => {
  const m = sampleMesh();
  const text = writeVtk(m, { title: 'box result' });
  assert.match(text, /^# vtk DataFile Version 3\.0\n/);
  const r = readVtk(text);
  sameMesh(m, r, { groups: false, what: 'VTK' });
  console.log(`  VTK: ${r.nodes.length / 3} nodes, ${r.cells.reduce((s, c) => s + c.conn.length / (c.type === 'tet4' ? 4 : 3), 0)} cells, ${text.length} chars`);
});

test('VTU round trip, quadratic cells included', () => {
  const m = sampleMesh();
  const box = boxMesh(1);
  const q = tet10Of(box.nodes, box.tets);
  const quad = { nodes: q.nodes, cells: [{ type: 'tet10', conn: q.conn }], groups: [], pointData: { Height: { components: 1, values: Float64Array.from({ length: q.nodes.length / 3 }, (_, i) => q.nodes[3 * i + 2]) } } };
  sameMesh(m, readVtu(writeVtu(m)), { groups: false, what: 'VTU' });
  sameMesh(quad, readVtu(writeVtu(quad)), { groups: false, what: 'VTU tet10' });
  sameMesh(quad, readVtk(writeVtk(quad)), { groups: false, what: 'VTK tet10' });
});

test('INP input deck round trip with node and element sets, tet10, tri6 and line3', () => {
  const box = boxMesh(1);
  const q = tet10Of(box.nodes, box.tets);
  const mesh = {
    nodes: q.nodes,
    cells: [{ type: 'tet10', conn: q.conn }, { type: 'tri6', conn: Int32Array.from([0, 1, 2, 8, 9, 10]) }, { type: 'line3', conn: Int32Array.from([0, 1, 8]) }, { type: 'tet4', conn: box.tets.slice(0, 8) }],
    groups: [{ name: 'Bottom', kind: 'node', ids: Int32Array.from(Array.from({ length: 20 }, (_, i) => i)) }, { name: 'Solid', kind: 'element', ids: Int32Array.from([0, 1, 2, 3, 4, 5]) }, { name: 'Beam', kind: 'element', ids: Int32Array.from([7]) }],
    pointData: {},
  };
  const text = writeInp(mesh, { title: 'box' });
  assert.match(text, /\*ELEMENT, TYPE=C3D10/);
  assert.match(text, /\*NSET, NSET=Bottom/);
  sameMesh(mesh, readInp(text), { data: false, what: 'INP' });
  // Comments, blank lines and continuation lines.
  const hand = '** a hand-written deck\n*NODE\n1, 0, 0, 0\n\n2, 1, 0, 0\n3, 0, 1, 0\n4, 0, 0, 1\n*ELEMENT, TYPE=C3D4, ELSET=Part\n7, 1, 2,\n 3, 4\n*NSET, NSET=Base, GENERATE\n1, 3, 1\n';
  const r = readInp(hand);
  assert.deepEqual(Array.from(r.cells[0].conn), [0, 1, 2, 3]);
  assert.deepEqual(r.groups.map((g) => [g.name, Array.from(g.ids)]), [['Part', [0]], ['Base', [0, 1, 2]]]);
});

test('UNV round trip: nodes, tet10 and tri6 elements, groups and nodal data', () => {
  const box = boxMesh(1);
  const q = tet10Of(box.nodes, box.tets);
  const nn = q.nodes.length / 3;
  const mesh = {
    nodes: q.nodes,
    cells: [{ type: 'tet10', conn: q.conn }, { type: 'tri6', conn: Int32Array.from([0, 1, 2, 8, 9, 10]) }, { type: 'line2', conn: Int32Array.from([0, 7]) }],
    groups: [{ name: 'Inlet face', kind: 'node', ids: Int32Array.from([0, 1, 2, 3]) }, { name: 'Shell', kind: 'element', ids: Int32Array.from([6]) }],
    pointData: { Temperature: { components: 1, values: Float64Array.from({ length: nn }, (_, i) => 20 + i / 3) }, Displacement: { components: 3, values: Float64Array.from({ length: 3 * nn }, (_, i) => Math.sin(i) * 1e-3) } },
  };
  const text = writeUnv(mesh);
  assert.match(text, /^ {4}-1\n {2}2411\n/);
  sameMesh(mesh, readUnv(text), { what: 'UNV' });
  assert.equal(meshFormats.map((f) => f.id).join(), 'inp,unv,vtk,vtu');
});

test('quality: a regular tet scores 1, a flat one far worse, an inverted one is counted', () => {
  const a = 10, h = (a * Math.sqrt(6)) / 3;
  const reg = [0, 0, 0, a, 0, 0, a / 2, (a * Math.sqrt(3)) / 2, 0, a / 2, (a * Math.sqrt(3)) / 6, h];
  const flat = [...reg.slice(0, 11), h / 30];
  const inverted = [...reg.slice(0, 11), -h];
  const q = meshQuality({ nodes: Float64Array.from([...reg, ...flat, ...inverted]), elements: Int32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), npe: 4 });
  near(q.perElement.aspect[0], 1, 1e-9, 'regular aspect');
  near(q.perElement.jacobian[0], 1, 1e-9, 'regular scaled Jacobian');
  assert.ok(q.minDihedral > 0 && q.minDihedral < 10, `min dihedral (the flat tet) ${q.minDihedral}`);
  near(meshQuality({ nodes: Float64Array.from(reg), elements: Int32Array.from([0, 1, 2, 3]) }).minDihedral, (Math.acos(1 / 3) * 180) / Math.PI, 1e-9, 'regular dihedral');
  assert.ok(q.perElement.aspect[1] > 10, `flat aspect ${q.perElement.aspect[1]}`);
  assert.ok(q.perElement.jacobian[1] < 0.1 && q.perElement.jacobian[1] > 0, `flat jacobian ${q.perElement.jacobian[1]}`);
  assert.ok(q.perElement.jacobian[2] < 0, 'inverted');
  assert.equal(q.inverted, 1); assert.equal(q.poor, 2); assert.equal(q.worst[0], 2);
  assert.equal(q.aspect.histogram.reduce((s, b) => s + b.count, 0), 3);
  // A straight T10 is as good as its corners; moving a mid-edge node lowers it.
  const t10 = tet10Of(Float64Array.from(reg), Int32Array.from([0, 1, 2, 3]));
  near(meshQuality({ nodes: t10.nodes, elements: t10.conn, npe: 10 }).jacobian.min, 1, 1e-9, 'straight T10');
  const bent = Float64Array.from(t10.nodes); bent[3 * 4 + 2] += 2;
  const qb = meshQuality({ nodes: bent, elements: t10.conn, npe: 10 }).jacobian.min;
  assert.ok(qb < 0.9 && qb > 0, `curved T10 ${qb}`);
  const tq = triangleQuality([0, 0, 1, 0, 0.5, Math.sqrt(3) / 2], [0, 1, 2]);
  near(tq.aspect.min, 1, 1e-9, 'equilateral triangle'); near(tq.minAngle, 60, 1e-9, 'its angle');
  console.log(`  aspect regular 1, flat ${q.perElement.aspect[1].toFixed(1)}; jacobian flat ${q.perElement.jacobian[1].toFixed(3)}, inverted ${q.perElement.jacobian[2].toFixed(3)}, curved T10 ${qb.toFixed(3)}`);
});

test('cut planes and iso-surfaces have the exact areas, values carried', () => {
  const box = boxMesh(3);
  const nn = box.nodes.length / 3;
  const fx = Float64Array.from({ length: nn }, (_, i) => box.nodes[3 * i]);
  const c = cutPlane(box, [0.5, 0.5, 0.5], [0, 0, 1], fx);
  near(c.area, 1, 1e-9, 'z = 0.5 section');
  for (let i = 0; i < c.vertices.length / 3; i++) near(c.values[i], c.vertices[3 * i], 1e-12, 'carried x');
  for (let t = 0; t < c.triangles.length; t += 3) {
    const [a, b, d] = [c.triangles[t], c.triangles[t + 1], c.triangles[t + 2]].map((k) => [c.vertices[3 * k], c.vertices[3 * k + 1], c.vertices[3 * k + 2]]);
    const nz = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    assert.ok(nz >= -1e-12, 'faces +normal');
  }
  near(cutPlane(box, [0.5, 0.5, 0.5], [1, 1, 0]).area, Math.SQRT2, 1e-9, 'diagonal section');
  const iso = isoSurface(box, fx, 0.3);
  near(iso.area, 1, 1e-9, 'iso x = 0.3');
  for (const v of iso.values) near(v, 0.3, 1e-12, 'iso value');
  const cs = contours(box, fx, [0.2, 0.6, 2]);
  assert.deepEqual(cs.map((x) => Number(x.area.toFixed(9))), [1, 1, 0]);
  // A node plane (z = 1/3 holds lattice nodes): counted once.
  near(cutPlane(box, [0, 0, 1 / 3], [0, 0, 1]).area, 1, 1e-9, 'section through nodes');
});

test('clips keep a closed surface with the right area', () => {
  const box = boxMesh(3);
  const nn = box.nodes.length / 3;
  const fx = Float64Array.from({ length: nn }, (_, i) => box.nodes[3 * i]);
  const half = clipPlane(box, box.surface, [0.5, 0, 0], [1, 0, 0], fx);
  near(half.area, 4, 1e-9, 'x ≤ 0.5: 1 + 4·0.5 + cap 1');
  for (let i = 0; i < half.vertices.length / 3; i++) assert.ok(half.vertices[3 * i] <= 0.5 + 1e-12, 'kept side');
  // Closed and outward: the divergence theorem gives the volume 0.5.
  const volumeOf = (m) => { let v = 0; for (let t = 0; t < m.triangles.length; t += 3) { const [a, b, c] = [0, 1, 2].map((k) => [m.vertices[3 * m.triangles[t + k]], m.vertices[3 * m.triangles[t + k] + 1], m.vertices[3 * m.triangles[t + k] + 2]]); v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; } return v; };
  near(volumeOf(half), 0.5, 1e-9, 'enclosed volume of the plane clip');
  const above = clipScalar(box, box.surface, fx, 0.5, { above: true });
  near(above.area, 4, 1e-9, 'x ≥ 0.5');
  near(volumeOf(above), 0.5, 1e-9, 'enclosed volume of the scalar clip');
  const below = clipScalar(box, box.surface, fx, 0.25, { above: false });
  near(below.area, 3, 1e-9, 'x ≤ 0.25: 1 + 4·0.25 + 1');
  near(volumeOf(below), 0.25, 1e-9, 'enclosed volume below');
  for (const v of below.values) assert.ok(v <= 0.25 + 1e-12);
});

test('line samples and probes interpolate a linear field exactly; outside is null', () => {
  const box = boxMesh(3, 2);
  const nn = box.nodes.length / 3;
  const f = (x, y, z) => 3 * x - 2 * y + 0.5 * z + 1;
  const vals = Float64Array.from({ length: nn }, (_, i) => f(box.nodes[3 * i], box.nodes[3 * i + 1], box.nodes[3 * i + 2]));
  const vec = Float64Array.from({ length: 3 * nn }, (_, i) => box.nodes[i] * 2);
  const line = sampleLine(box, [0.1, 0.2, 0.3], [1.9, 1.7, 1.2], 25, { T: { values: vals, d: 1 }, U: { values: vec, d: 3 } });
  assert.equal(line.s.length, 25);
  near(line.s[24], Math.hypot(1.8, 1.5, 0.9), 1e-12, 'length');
  for (let i = 0; i < 25; i++) {
    const p = [line.points[3 * i], line.points[3 * i + 1], line.points[3 * i + 2]];
    near(line.values.T[i], f(...p), 1e-9, `T at ${i}`);
    near(line.values.U[i][1], 2 * p[1], 1e-9, 'U y');
  }
  const pr = probePoint(box, [1.234, 0.5, 1.999], { T: { values: vals } });
  near(pr.values.T, f(1.234, 0.5, 1.999), 1e-9, 'probe');
  assert.equal(probePoint(box, [2.5, 0, 0], { T: { values: vals } }), null);
  const out = sampleLine(box, [-1, 1, 1], [1, 1, 1], 5, { T: { values: vals } });
  assert.deepEqual(out.values.T.slice(0, 2), [null, null]);
  assert.ok(Object.keys(box).every((k) => !k.startsWith('_')), 'the locator cache is not enumerable');
  const e = extremes(vals, box.nodes);
  near(e.max, f(2, 0, 2), 1e-12, 'max'); assert.deepEqual(e.maxAt, [2, 0, 2]);
  const w = warp(box.nodes, vec, 0.5);
  near(w[3 * 5], box.nodes[3 * 5] * 2, 1e-12, 'warp');
  const g = glyphs(box.nodes, vec, { max: 10 });
  assert.ok(g.length > 0 && g.length % 6 === 0 && g.length / 18 <= 10, `${g.length / 18} arrows`);
});

test('field calculator: expressions, functions and errors', () => {
  const ux = Float64Array.from([3, 0, -1]), uy = Float64Array.from([4, 2, 0]);
  assert.deepEqual(Array.from(fieldCalc('sqrt(ux^2 + uy^2)', { ux, uy })), [5, 2, 1]);
  assert.deepEqual(Array.from(fieldCalc('-ux**2 + 2*(uy - 1)/2', { ux, uy })), [-6, 1, -2]);
  assert.deepEqual(Array.from(fieldCalc('max(ux, uy, 1) + min(abs(ux), 0.5) + hypot(3, 4) - pi*0', { ux, uy })), [9.5, 7, 6.5]);
  near(fieldCalc('cos(pi) + log10(100) + exp(0) + pow(2, 3) + atan2(1, 1)*4/pi', { ux })[0], 11, 1e-12, 'functions');
  near(fieldCalc('1.5e2 + .5', {})[0], 150.5, 0, 'numbers');
  for (const bad of ['ux +', 'foo(ux)', 'ux uy', 'sqrt(ux, uy)', '(ux', 'vm * 2', '3 # 4', '']) assert.throws(() => fieldCalc(bad, { ux, uy }), Error, bad);
});

test('line chart SVG is well-formed', () => {
  const x = Array.from({ length: 21 }, (_, i) => i * 5);
  const svg = lineChartSvg({ title: 'Stress <along> line', xLabel: 'Distance (mm)', yLabel: 'von Mises (MPa)', series: [{ name: 'von Mises', x, y: x.map((v) => (v === 50 ? null : v * v / 10)) }, { name: 'Temperature', x, y: x.map((v) => 20 + v) }] });
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && svg.endsWith('</svg>'));
  assert.ok(svg.includes('Stress &lt;along&gt; line'));
  // Tags balance.
  const open = (svg.match(/<(?!\/)[a-z]+[^>]*[^/]>/g) ?? []).length, close = (svg.match(/<\/[a-z]+>/g) ?? []).length;
  assert.equal(open, close, 'open and close tags');
  const d = /<path d="([^"]+)"/.exec(svg)[1];
  assert.equal((d.match(/M/g) ?? []).length, 2, 'a gap splits the line');
  assert.equal((svg.match(/<path /g) ?? []).length, 2);
});

/** A plate [0,L]×[0,H] in z = 0 (n × m squares, two triangles each) with a beam along y = H/2 above it (z = 5). */
function plateAndBeam(L = 100, H = 20, n = 20, m = 4) {
  const nodes = [], tris = [], lines = [];
  for (let j = 0; j <= m; j++) for (let i = 0; i <= n; i++) nodes.push((L * i) / n, (H * j) / m, 0);
  const id = (i, j) => j * (n + 1) + i;
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) tris.push(id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j), id(i + 1, j + 1), id(i, j + 1));
  const b0 = nodes.length / 3;
  for (let i = 0; i <= n; i++) { nodes.push((L * i) / n, H / 2, 5); if (i) lines.push(b0 + i - 1, b0 + i); }
  return { nodes: Float64Array.from(nodes), tris: Uint32Array.from(tris), lines: Uint32Array.from(lines) };
}

test('surface and line meshes (shells, 2D faces, beams): cut curves, iso-lines, clips, probes and line samples', () => {
  const M = plateAndBeam();
  const nn = M.nodes.length / 3;
  const f = (x, y, z) => 2 * x + y - z;   // linear: exact on linear triangles and lines
  const vals = Float64Array.from({ length: nn }, (_, i) => f(M.nodes[3 * i], M.nodes[3 * i + 1], M.nodes[3 * i + 2]));
  // The plane x = 37 cuts the plate along a 20 mm line and the beam at one point.
  const s = Float64Array.from({ length: nn }, (_, i) => M.nodes[3 * i] - 37);
  const cut = isoCurve(M.nodes, M.tris, s, vals);
  near(cut.length, 20, 1e-9, 'cut length across the plate');
  for (let i = 0; i < cut.segments.length / 3; i++) { near(cut.segments[3 * i], 37, 1e-9, 'on the plane'); near(cut.values[i], f(cut.segments[3 * i], cut.segments[3 * i + 1], 0), 1e-9, 'carried value'); }
  const x = lineCrossings(M.nodes, M.lines, s, vals);
  assert.equal(x.points.length, 3);
  near(x.values[0], f(37, 10, 5), 1e-9, 'value where the beam crosses');
  // Iso-line f = 100 on the plate: 2x + y = 100, from (50, 0) to (40, 20).
  const iso = isoCurve(M.nodes, M.tris, Float64Array.from(vals, (v) => v - 100));
  near(iso.length, Math.hypot(10, 20), 1e-9, 'iso-line length');
  // Clipping the beam at x ≥ 60 keeps 40 mm of it.
  const kept = clipLineElements(M.nodes, M.lines, s.map((v) => v - 23), vals);
  let len = 0; for (let i = 0; i < kept.segments.length; i += 6) len += Math.hypot(kept.segments[i + 3] - kept.segments[i], kept.segments[i + 4] - kept.segments[i + 1], kept.segments[i + 5] - kept.segments[i + 2]);
  near(len, 40, 1e-9, 'kept beam length');
  // Probes: on the plate, on the beam, a little off the plate (within the tolerance), far away (null).
  near(probeMesh(M, [12.3, 7.7, 0], { T: { values: vals } }).values.T, f(12.3, 7.7, 0), 1e-9, 'probe on the plate');
  near(probeMesh(M, [55.5, 10, 5], { T: { values: vals } }).values.T, f(55.5, 10, 5), 1e-9, 'probe on the beam');
  near(probeMesh(M, [30, 3, 0.4], { T: { values: vals } }).values.T, f(30, 3, 0), 1e-9, 'probe just above the plate');
  assert.equal(probeMesh(M, [30, 3, 60], { T: { values: vals } }), null);
  const line = sampleLineOnMesh(M, [-10, 4, 0], [110, 4, 0], 25, { T: { values: vals } });
  assert.equal(line.values.T[0], null, 'before the plate');
  near(line.values.T[12], f(50, 4, 0), 1e-9, 'mid-way');
  assert.ok(Object.keys(M).every((k) => !k.startsWith('_')), 'the search grid is not enumerable');
});

test(`solid results above 30,000 corner nodes keep their volume: cuts, probes and lines stay fast`, () => {
  const n = 33, box = boxMesh(n, 66);
  const nn = box.nodes.length / 3;
  assert.ok(nn > 30000 && nn <= VOLUME_LIMIT, `${nn} nodes`);
  const model = { npe: 4, nn, ne: box.tets.length / 4, elements: box.tets, nodes: box.nodes, faces: { npf: 3, nf: box.surface.tris.length / 3, nodes: box.surface.tris } };
  const t0 = Date.now();
  const vol = volumeOf(model);
  assert.ok(vol, 'the volume is kept');
  assert.equal(vol.data.tets.length, box.tets.length);
  const X = Float64Array.from(vol.data.nodes), V = { nodes: X, tets: vol.data.tets };
  const vals = Float64Array.from({ length: nn }, (_, i) => X[3 * i] + 2 * X[3 * i + 2]);
  const t1 = Date.now();
  const cut = cutPlane(V, [33.3, 0, 0], [1, 0, 0], vals);
  near(cut.area, 66 * 66, 1e-6, 'section area');
  const t2 = Date.now();
  let probes = 0;
  for (let i = 0; i < 2000; i++) { const p = [0.5 + (i * 0.033) % 65, 0.5 + (i * 0.71) % 65, 0.5 + (i * 0.29) % 65]; const r = probePoint(V, p, { T: { values: vals } }); near(r.values.T, p[0] + 2 * p[2], 1e-6, 'probe'); probes++; }
  const t3 = Date.now();
  const line = sampleLine(V, [0, 33, 33], [66, 33, 33], 200, { T: { values: vals } });
  near(line.values.T[199], 66 + 66, 1e-6, 'line end');
  const t4 = Date.now();
  console.log(`  ${nn} nodes, ${box.tets.length / 4} tets: volume ${t1 - t0} ms, cut ${t2 - t1} ms, ${probes} probes ${t3 - t2} ms (grid built once), line ${t4 - t3} ms`);
  assert.ok(t4 - t0 < 8000, `${t4 - t0} ms`);
});
