// Nodes that make meshes and change their shape.
import { attrOf, emptySet, faceNormals, meshNormals, setOf, withAttr } from './geometry.js';
import { constant, ctxOf, evaluate, perElement, selected } from './field.js';
import { onDomain } from './field.js';
import { deepPart, hidden } from './each.js';
import { circle, cone, cuboid, grid, icoSphere, line, uvSphere } from './shapes.js';
import { extrudeEdges, extrudeRegions, extrudeSingly, extrudeVerts, flipFaces, splitEdges } from './extrude.js';
import { subdivide } from './subdiv.js';

const G = 'GeometryNode';
const NONE = { Mesh: emptySet(), 'UV Map': constant('VECTOR', [0, 0, 0]), Top: constant('BOOLEAN', 0), Bottom: constant('BOOLEAN', 0), Side: constant('BOOLEAN', 0) };

// ─────────────── primitives
/** A made mesh with its UV map and the parts of it that can be picked. */
function made(n, { mesh, uv }, marks = {}) {
  let part = mesh; const out = {};
  if (n.socketOut('UV Map')) { const h = hidden(n, 'UV Map', 'VECTOR'); out['UV Map'] = h.field; if (uv && n.wants('UV Map')) part = withAttr(part, h.id, attrOf('CORNER', 'VECTOR', uv, 'FLOAT2')); }
  for (const [name, mark] of Object.entries(marks)) { const h = hidden(n, name, 'BOOLEAN'); out[name] = h.field; if (mark && n.wants(name)) part = withAttr(part, h.id, attrOf(mark.domain, 'BOOLEAN', mark.data)); }
  return { Mesh: setOf(part), ...out };
}
const atLeast = (n, name, least) => { const v = n.s(name); if (v < least) { n.warn(`${name} has to be at least ${least}`, 'INFO'); return null; } return v; };
function cube(n) {
  const size = n.s('Size'); const c = ['X', 'Y', 'Z'].map((k) => atLeast(n, `Vertices ${k}`, 1)); if (c.includes(null)) return NONE;
  return made(n, cuboid(size, ...c));
}
function makeGrid(n) {
  const [x, y] = [atLeast(n, 'Vertices X', 1), atLeast(n, 'Vertices Y', 1)]; if (!x || !y) return NONE;
  return made(n, grid(x, y, n.s('Size X'), n.s('Size Y')));
}
function makeLine(n) {
  const [start, end] = [n.s('Start Location'), n.s('Offset')]; let [count, step] = [0, end];
  if (n.p.mode === 'END_POINTS') {
    const d = end.map((x, k) => x - start[k]);
    if (n.p.count_mode === 'RESOLUTION') { const r = Math.max(1e-4, n.s('Resolution')); const l = Math.hypot(...d); count = Math.trunc(l / r) + 1; step = l ? d.map((x) => (x / l) * r) : [0, 0, 0]; }
    else { count = n.s('Count'); step = count > 1 ? d.map((x) => x / (count - 1)) : [0, 0, 0]; }
  } else count = n.s('Count');
  return count < 1 ? NONE : made(n, line(count, start, step));
}
function makeCircle(n) { const v = atLeast(n, 'Vertices', 3); return v ? made(n, circle(v, n.s('Radius'), n.p.fill_type)) : NONE; }
function makeSphere(n) { const [a, b] = [atLeast(n, 'Segments', 3), atLeast(n, 'Rings', 2)]; return a && b ? made(n, uvSphere(n.s('Radius'), a, b)) : NONE; }
const makeIco = (n) => { const level = Math.min(n.s('Subdivisions'), 10); return level < 1 ? NONE : made(n, icoSphere(n.s('Radius'), level)); };
function makeCone(n, both) {
  const [v, side] = [atLeast(n, 'Vertices', 3), atLeast(n, 'Side Segments', 1)]; const fill = n.p.fill_type; const ring = fill === 'NONE' ? 1 : atLeast(n, 'Fill Segments', 1); if (!v || !side || !ring) return NONE;
  const r = both ? n.s('Radius') : 0; const c = cone({ radiusTop: both ? r : n.s('Radius Top'), radiusBottom: both ? r : n.s('Radius Bottom'), depth: n.s('Depth'), segments: v, side, fillSegments: ring, fill });
  if (both) { const p = c.mesh.attrs.get('position').data; for (let i = 2; i < p.length; i += 3) p[i] -= n.s('Depth') / 2; }
  return made(n, c, { Top: c.top, Bottom: c.bottom, Side: c.wall });
}

// ─────────────── shape
const faceOffset = { VERTICES: 'POINT', EDGES: 'EDGE', FACES: 'FACE' };
function extrude(n) {
  const { mode } = n.p; const domain = faceOffset[mode]; const pick = n.f('Selection'); const [top, side] = [hidden(n, 'Top', 'BOOLEAN'), hidden(n, 'Side', 'BOOLEAN')];
  const offset = perElement([n.f('Offset'), n.f('Offset Scale')], ['VECTOR'], (o, s) => [o[0] * s, o[1] * s, o[2] * s])[0]; const alone = mode === 'FACES' && n.s('Individual');
  const work = { VERTICES: extrudeVerts, EDGES: extrudeEdges, FACES: alone ? extrudeSingly : extrudeRegions }[mode];
  return {
    Mesh: deepPart(n.geo('Mesh'), 'mesh', (m) => {
      const ctx = ctxOf(m, domain); const list = selected(pick, ctx); if (!list.length) return m;
      const r = work(m, list, evaluate(offset, ctx)); let out = r.mesh;
      if (n.wants('Top')) out = withAttr(out, top.id, attrOf(r.top[0], 'BOOLEAN', r.top[1])); if (n.wants('Side')) out = withAttr(out, side.id, attrOf(r.side[0], 'BOOLEAN', r.side[1])); return out;
    }),
    Top: top.field, Side: side.field,
  };
}
/** A node that does one thing to every mesh of a geometry, where a selection is on. */
const onMesh = (domain, fn, input = 'Mesh', output = input) => (n) => { const pick = n.f('Selection'); return { [output]: deepPart(n.geo(input), 'mesh', (m) => { const list = selected(pick, ctxOf(m, domain)); return list.length ? fn(m, list, n) : m; }) }; };
const MOST = 11;
function smoothed(n) {
  const level = Math.max(0, Math.min(MOST, n.s('Level'))); if (!level) return { Mesh: n.geo('Mesh') }; const [e, v] = [n.f('Edge Crease'), n.f('Vertex Crease')];
  const within = (x) => Math.max(0, Math.min(1, x));
  return { Mesh: deepPart(n.geo('Mesh'), 'mesh', (m) => (m.topo.nf || m.topo.ne ? subdivide(m, level, { edgeCrease: evaluate(e, ctxOf(m, 'EDGE')).map(within), vertCrease: evaluate(v, ctxOf(m, 'POINT')).map(within), corners: n.p.boundary_smooth === 'PRESERVE_CORNERS', limit: Boolean(n.s('Limit Surface')), uv: n.p.uv_smooth }) : m)) };
}

export const meshNodes = {
  [`${G}MeshCube`]: cube, [`${G}MeshGrid`]: makeGrid, [`${G}MeshLine`]: makeLine, [`${G}MeshCircle`]: makeCircle, [`${G}MeshUVSphere`]: makeSphere, [`${G}MeshIcoSphere`]: makeIco,
  [`${G}MeshCone`]: (n) => makeCone(n, false), [`${G}MeshCylinder`]: (n) => makeCone(n, true),
  [`${G}ExtrudeMesh`]: extrude, [`${G}FlipFaces`]: onMesh('FACE', flipFaces), [`${G}SplitEdges`]: onMesh('EDGE', splitEdges),
  [`${G}SubdivideMesh`]: (n) => { const level = Math.max(0, Math.min(MOST, n.s('Level'))); return { Mesh: level ? deepPart(n.geo('Mesh'), 'mesh', (m) => subdivide(m, level)) : n.geo('Mesh') }; },
  [`${G}SubdivisionSurface`]: smoothed,
};
export { faceNormals, meshNormals, onDomain };
