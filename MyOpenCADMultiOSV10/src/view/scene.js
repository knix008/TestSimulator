// What the 3D view shows of a document: each visible object's shape tessellated into a body (faces you can
// pick as Face<n>, edges as Edge<n> — numbered like the kernel lists them, the same numbers links use),
// its lines (sketches, wires, construction) and points, and meshes and point clouds as they are.
// Tessellations are kept per result object, so a recompute that reuses a result does not mesh it again.

import { faceColorArray } from './face-colors.js';
import { vertexPoints } from '../cad/kernel.js';

const tessCache = new WeakMap();

const QUALITY = {
  coarse: { linear: 0.003, angular: 0.5 },
  normal: { linear: 0.0012, angular: 0.3 },
  fine: { linear: 0.0004, angular: 0.15 },
};

/** Triangles, edge polylines and the face / edge index maps of a replicad shape (or null when it has none). */
export function tessellate(shape, quality = 'normal') {
  if (!shape) return null;
  const q = QUALITY[quality] ?? QUALITY.normal;
  let size = 100;
  try { const [lo, hi] = shape.boundingBox.bounds; size = Math.max(1, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])); } catch { /* default */ }
  const tolerance = Math.max(0.002, size * q.linear);
  let mesh = { vertices: [], normals: [], triangles: [], faceGroups: [] };
  let faces = [];
  try {
    faces = shape.faces ?? [];
    if (faces.length) mesh = shape.mesh({ tolerance, angularTolerance: q.angular });
  } catch { faces = []; }
  let edges = { lines: [], edgeGroups: [] };
  let edgeList = [];
  try { edgeList = shape.edges ?? []; edges = shape.meshEdges({ tolerance, angularTolerance: q.angular }); } catch { edgeList = []; }
  let vertices = [];
  try { vertices = vertexPoints(shape); } catch { vertices = []; }
  return {
    mesh, edges, size, vertices,
    faceIndex: new Map(faces.map((f, i) => [f.hashCode, i])),
    edgeIndex: new Map(edgeList.map((e, i) => [e.hashCode, i])),
    faceCount: faces.length, edgeCount: edgeList.length,
  };
}

const CREASE = Math.cos((30 * Math.PI) / 180);

/**
 * A plain triangle mesh (a mesh object, an imported STL, a CSG script) made ready to draw: corners are split
 * where faces meet at more than 30° (sharp edges stay sharp, curved surfaces stay smooth) and those edges are
 * drawn as lines, like the edges of a solid.
 */
function meshTess(m) {
  const V = m.vertices; const T = m.triangles;
  const triCount = Math.floor(T.length / 3);
  const fn = new Float32Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const a = T[3 * t] * 3; const b = T[3 * t + 1] * 3; const c = T[3 * t + 2] * 3;
    const ux = V[b] - V[a]; const uy = V[b + 1] - V[a + 1]; const uz = V[b + 2] - V[a + 2];
    const vx = V[c] - V[a]; const vy = V[c + 1] - V[a + 1]; const vz = V[c + 2] - V[a + 2];
    let nx = uy * vz - uz * vy; let ny = uz * vx - ux * vz; let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    fn[3 * t] = nx; fn[3 * t + 1] = ny; fn[3 * t + 2] = nz;
  }
  // Triangles around each vertex (vertices welded by position, so meshes stored per triangle smooth too).
  const key = (i) => `${Math.round(V[3 * i] * 1e4)},${Math.round(V[3 * i + 1] * 1e4)},${Math.round(V[3 * i + 2] * 1e4)}`;
  const weld = new Map(); const id = new Int32Array(V.length / 3);
  for (let i = 0; i < id.length; i++) { const k = key(i); let w = weld.get(k); if (w === undefined) { w = weld.size; weld.set(k, w); } id[i] = w; }
  const around = Array.from({ length: weld.size }, () => []);
  for (let t = 0; t < triCount; t++) for (let k = 0; k < 3; k++) around[id[T[3 * t + k]]].push(t);
  const vertices = new Float32Array(triCount * 9); const normals = new Float32Array(triCount * 9);
  const srcColors = m.colors?.length === V.length ? m.colors : null;
  const colors = srcColors ? new Float32Array(triCount * 9) : null;
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const v = T[3 * t + k]; const o = 9 * t + 3 * k;
      vertices[o] = V[3 * v]; vertices[o + 1] = V[3 * v + 1]; vertices[o + 2] = V[3 * v + 2];
      if (colors) { colors[o] = srcColors[3 * v]; colors[o + 1] = srcColors[3 * v + 1]; colors[o + 2] = srcColors[3 * v + 2]; }
      let nx = 0; let ny = 0; let nz = 0;
      for (const u of around[id[v]]) {
        if (fn[3 * u] * fn[3 * t] + fn[3 * u + 1] * fn[3 * t + 1] + fn[3 * u + 2] * fn[3 * t + 2] < CREASE) continue;
        nx += fn[3 * u]; ny += fn[3 * u + 1]; nz += fn[3 * u + 2];
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      normals[o] = nx / l; normals[o + 1] = ny / l; normals[o + 2] = nz / l;
    }
  }
  // Sharp and open edges as lines.
  const edgeFaces = new Map();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const p = id[T[3 * t + k]]; const q = id[T[3 * t + ((k + 1) % 3)]];
      const ek = p < q ? `${p}_${q}` : `${q}_${p}`;
      const e = edgeFaces.get(ek); if (e) e.push(t); else edgeFaces.set(ek, [t, T[3 * t + k], T[3 * t + ((k + 1) % 3)]]);
    }
  }
  const lines = [];
  if (triCount <= 400000) {
    for (const e of edgeFaces.values()) {
      const [t0, a, b, t1] = e;
      const sharp = t1 === undefined || e.length > 4 || fn[3 * t0] * fn[3 * t1] + fn[3 * t0 + 1] * fn[3 * t1 + 1] + fn[3 * t0 + 2] * fn[3 * t1 + 2] < CREASE;
      if (sharp) lines.push(V[3 * a], V[3 * a + 1], V[3 * a + 2], V[3 * b], V[3 * b + 1], V[3 * b + 2]);
    }
  }
  const triangles = new Uint32Array(triCount * 3); for (let i = 0; i < triangles.length; i++) triangles[i] = i;
  return {
    mesh: { vertices, normals, triangles, faceGroups: [{ start: 0, count: triangles.length, faceId: 0 }] }, colors,
    edges: { lines, edgeGroups: Array.from({ length: lines.length / 6 }, (_, i) => ({ start: 2 * i, count: 2, edgeId: -1 })) },
    faceIndex: new Map([[0, 0]]), edgeIndex: new Map(), faceCount: 1, edgeCount: 0,
  };
}

const segmentsOf = (points) => {
  const out = [];
  for (let i = 0; i + 1 < points.length; i++) out.push(...points[i], ...points[i + 1]);
  return out;
};

const isVisible = (doc, obj) => obj.view?.Visibility !== false;

/**
 * Shows a document in a viewport. `hidden` names objects not to draw now (the sketch being edited draws
 * itself); `highlight` the colours of selected objects are the viewport's own.
 */
export class Scene {
  constructor(viewport) {
    this.viewport = viewport;
    this.quality = 'normal';
    this.keys = '';
  }

  /** The body of a result (cached by the result object). */
  bodyOf(result) {
    let tess = tessCache.get(result);
    if (tess && tess.quality === this.quality) return tess;
    if (result.mesh?.vertices?.length) tess = meshTess(result.mesh);
    else if (result.shape) tess = tessellate(result.shape, this.quality);
    else return null;
    tess.quality = this.quality;
    tessCache.set(result, tess);
    return tess;
  }

  sync(doc, { hidden = new Set(), fit = false } = {}) {
    const vp = this.viewport;
    if (!vp) return;
    const bodies = [];
    const lines = [];
    const points = [];
    const texts = [];
    if (doc) {
      for (const obj of doc.list()) {
        if (!isVisible(doc, obj) || hidden.has(obj.name)) continue;
        const r = doc.results.get(obj.name);
        if (!r || r.error) continue;
        // A script's own colour (color() in a CSG script) unless the user set one.
        const color = (obj.view?.ShapeColor ?? '#ccccd4') === '#ccccd4' && r.color ? r.color : obj.view?.ShapeColor ?? '#ccccd4';
        const lineColor = obj.view?.LineColor ?? '#1a1a1a';
        const opacity = Math.max(0.05, 1 - (Number(obj.view?.Transparency) || 0) / 100);
        // Sketches and other line objects draw their lines; their shape (edges only) is not a body.
        const linesOnly = Boolean(r.lines) && !r.shape?.faces?.length && !r.mesh;
        if (!linesOnly) {
          const tess = this.bodyOf(r);
          if (tess && (tess.mesh.triangles.length || tess.edges.lines.length)) {
            bodies.push({ key: obj.name, mesh: tess.mesh, edges: tess.edges, faceIndex: tess.faceIndex, edgeIndex: tess.edgeIndex, vertexPoints: tess.vertices ?? [], color, opacity, pickable: obj.view?.Selectable !== false, ...(tess.colors ? { colors: tess.colors } : {}), ...(obj.view?.FaceColors ? { colors: faceColorArray(tess, obj.view.FaceColors, color) ?? tess.colors } : {}),
              // A picture on a plane (Image workbench): drawn with its texture, in its own colours.
              ...(r.texture?.url ? { texture: r.texture, color: '#ffffff', opacity: Math.min(opacity, r.texture.opacity ?? 1) } : {}),
              // An image mapped on the surfaces (View › Texture mapping).
              ...(obj.view?.Texture?.url && !r.texture?.url ? { surfaceTexture: obj.view.Texture } : {}) });
          }
        }
        for (const l of r.lines ?? []) {
          if (!l.points?.length && !l.segments?.length) continue;
          // A line is a polyline (points) or loose segments (a flat x, y, z list in pairs: normals, hedgehogs).
          lines.push({ segments: l.segments?.length ? Array.from(l.segments) : segmentsOf(l.points), color: l.construction ? '#6b8fd6' : l.color ?? (obj.type === 'sketch' ? '#f5f5f5' : lineColor), width: l.width ?? 2, dashed: Boolean(l.construction), depthTest: true });
        }
        for (const l of r.labels ?? []) texts.push({ ...l, color: l.color ?? lineColor });
        if (r.points?.length) points.push(...r.points);
        if (r.cloud?.length) points.push(...r.cloud);
      }
    }
    vp.setBodies(bodies);
    const groups = [...lines];
    if (points.length) groups.push({ points: points.flat(), color: '#e8d44d', size: 6 });
    vp.setLines('markers', groups);
    vp.setTexts?.(texts);
    if (fit) vp.zoomToFit(null, false);
  }
}

/** A viewport pick → a selection item { obj, sub, point } (sub: Face<n> / Edge<n> / Vertex<n> / ''). */
export function pickToSelection(hit) {
  if (!hit || !hit.bodyKey) return null;
  const sub = hit.index < 0 ? '' : hit.kind === 'face' ? `Face${hit.index + 1}` : hit.kind === 'edge' ? `Edge${hit.index + 1}` : hit.kind === 'vertex' ? `Vertex${hit.index + 1}` : '';
  return { obj: hit.bodyKey, sub, point: hit.point ?? null };
}

/** A selection item → what the viewport highlights. */
export function selectionToHit(item) {
  const m = /^(Face|Edge|Vertex)(\d+)$/.exec(item.sub ?? '');
  if (!m) return { kind: 'body', bodyKey: item.obj, index: -1 };
  return { kind: m[1].toLowerCase(), bodyKey: item.obj, index: Number(m[2]) - 1 };
}
