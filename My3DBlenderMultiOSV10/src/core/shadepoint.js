// What a node tree can ask about the point being shaded, and what the render scene must carry along for it.
import { intersect } from './bvh.js';
import { attributeReader, islandOf, pointiness } from './attributes.js';
import { scriptNames, scriptPasses } from './oslnode.js';
import { cryptoHash, murmur3 } from './passes.js';
import { RAY } from './rays.js';
import { v3 } from './mesh.js';

const unitHash = (text) => murmur3(text) / 4294967296;

/** A tree's nodes, those inside its groups too. */
export function* everyNode(graph) {
  for (const node of graph?.nodes ?? []) { yield node; if (node.type === 'GROUP') yield* everyNode(node.group?.graph); }
}

/** The names and extra values the trees ask for, so that only those are collected. */
export function treeNeeds(graphs) {
  const names = new Set();
  const add = (name) => { if (name) names.add(name); };
  for (const graph of graphs) for (const node of everyNode(graph)) {
    const v = node.values ?? {};
    const used = (out) => graph.links.some((l) => l.from === node.id && l.out === out) || !graph.nodes.includes(node);
    if (node.type === 'ATTRIBUTE' && (v.attribute_type ?? 'GEOMETRY') === 'GEOMETRY') add(v.attribute_name);
    if (node.type === 'VERTEX_COLOR') add(v.layer_name || '#color');
    if (node.type === 'SCRIPT_OSL') scriptNames(node).forEach(add);
    if (['UV_MAP', 'NORMAL_MAP', 'TANGENT'].includes(node.type)) add(v.uv_map);
    if (node.type === 'GEOMETRY_INFO') { if (used('Pointiness')) names.add('#pointiness'); if (used('Random Per Island')) names.add('#island'); if (used('Tangent')) names.add('#generated'); }
    if (node.type === 'TEX_COORD' && used('Generated')) names.add('#generated');
    if (['TANGENT', 'BSDF_PRINCIPLED', 'BSDF_GLOSSY', 'BSDF_METALLIC'].includes(node.type) && (node.type === 'TANGENT' || v.Anisotropic || v.Anisotropy || graph.links.some((l) => l.to === node.id && /^Anisotrop/.test(l.in)))) names.add('#generated');
  }
  return names;
}

/** Whether light can go straight through something with this tree: only then do shadows have to ask it. */
export function mayPass(graph) {
  const linked = (g, node, name) => g.links.some((l) => !l.muted && l.to === node.id && l.in === name);
  const look = (g) => (g?.nodes ?? []).some((n) => ['TRANSPARENT', 'HOLDOUT', 'BSDF_RAY_PORTAL'].includes(n.type)
    || (n.type === 'BSDF_PRINCIPLED' && (linked(g, n, 'Alpha') || (n.values?.Alpha ?? 1) < 1))
    || (n.type === 'BSDF_SPECULAR' && (linked(g, n, 'Transparency') || (n.values?.Transparency ?? 0) > 0))
    || (n.type === 'SCRIPT_OSL' && scriptPasses(n))
    || (n.type === 'GROUP' && look(n.group?.graph)));
  return look(graph);
}

/** The first three rows of a three.js matrix, row after row. */
export const rows = (m) => { const e = m.elements; return [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]]; };

/** Collects named values corner by corner while the triangles are put together. */
export function layerCollector(names) {
  const parts = new Map([...names].map((n) => [n, []]));
  return {
    wanted: names.size > 0,
    /** Values of one mesh; `start`: its first corner in the scene. */
    add(mesh, tri, start, base = null) {
      for (const [name, list] of parts) {
        let read = null;
        if (name === '#pointiness') { const p = pointiness(mesh); read = (f, c, v) => p[v]; } else if (name === '#island') { const i = islandOf(mesh); read = (f, c, v) => unitHash(`island ${i[v]}`); } else if (name === '#generated') {
          const verts = base?.verts?.length === mesh.verts.length ? base.verts : mesh.verts;
          const [min, max] = [[0, 1, 2].map((k) => verts.reduce((a, p) => Math.min(a, p[k]), Infinity)), [0, 1, 2].map((k) => verts.reduce((a, p) => Math.max(a, p[k]), -Infinity))];
          const own = mesh.texspace; // a curve's or text's texture space, set by hand
          read = own ? (f, c, v) => verts[v].map((x, k) => (x - own.location[k]) / (own.size[k] || 1) / 2 + 0.5) : (f, c, v) => verts[v].map((x, k) => (max[k] > min[k] ? (x - min[k]) / (max[k] - min[k]) : 0.5));
        } else read = attributeReader(mesh, name);
        if (!read) continue;
        const values = [];
        for (let t = 0; t < tri.triFace.length; t++) for (let k = 0; k < 3; k++) { const v = tri.corners[t * 3 + k]; const f = tri.triFace[t]; values.push(read(f, mesh.faces[f].indexOf(v), v)); }
        list.push({ start, values });
      }
    },
    /** name → { size, data (per corner), has (per corner) }, plain data for a worker. */
    finish(corners) {
      const out = {};
      for (const [name, list] of parts) {
        if (!list.length) continue;
        const size = Math.max(1, ...list.map((p) => (Array.isArray(p.values[0]) ? Math.min(4, p.values[0].length) : 1)));
        const data = new Float32Array(corners * size);
        const has = new Uint8Array(corners);
        for (const { start, values } of list) values.forEach((x, i) => { if (x == null) return; has[start + i] = 1; if (Array.isArray(x)) for (let k = 0; k < size; k++) data[(start + i) * size + k] = x[k] ?? (k === 3 ? 1 : 0); else data.fill(Number(x), (start + i) * size, (start + i + 1) * size); });
        out[name] = { size, data, has };
      }
      return out;
    },
  };
}

/** What Object Info and the coordinates need about an object. `turn` tells copies of one object apart. */
export function objectRecord(obj, matrix, bounds, turn = '') {
  return {
    location: [matrix.elements[12], matrix.elements[13], matrix.elements[14]], color: (obj.color ?? [1, 1, 1]).slice(0, 3), alpha: obj.color?.[3] ?? 1, index: obj.passIndex ?? 0, random: unitHash(obj.name + turn),
    matrix: rows(matrix), inverse: rows(matrix.clone().invert()), min: bounds?.min ?? null, max: bounds?.max ?? null, props: { ...(obj.customProps ?? {}) },
  };
}

const CAMERA = new WeakMap();
/** World → camera and back, as rows. The camera looks down −Z. */
export function cameraRows(cam) {
  let r = CAMERA.get(cam);
  if (!r) {
    const [x, y, z, p] = [cam.right, cam.up, v3.mul(cam.forward, -1), cam.position];
    r = { to: [...x, -v3.dot(x, p), ...y, -v3.dot(y, p), ...z, -v3.dot(z, p)], from: [x[0], y[0], z[0], p[0], x[1], y[1], z[1], p[1], x[2], y[2], z[2], p[2]] };
    CAMERA.set(cam, r);
  }
  return r;
}

const OBJECTS = new WeakMap();
const byId = (scene) => { let m = OBJECTS.get(scene); if (!m) { m = Object.fromEntries((scene.places ?? []).map((p) => [p.id, p])); OBJECTS.set(scene, m); } return m; };

/** Points in boxes of one radius, to find the near ones quickly. */
const CLOUDS = new WeakMap();
function cloudAt(cloud, p) {
  let grid = CLOUDS.get(cloud);
  const r = cloud.radius;
  const cell = (q) => q.map((x) => Math.floor(x / r));
  if (!grid) { grid = new Map(); for (let i = 0; i < cloud.points.length / 3; i++) { const k = cell([cloud.points[i * 3], cloud.points[i * 3 + 1], cloud.points[i * 3 + 2]]).join(); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); } CLOUDS.set(cloud, grid); }
  const [a, b, c] = cell(p);
  const color = [0, 0, 0];
  let sum = 0;
  for (let x = a - 1; x <= a + 1; x++) for (let y = b - 1; y <= b + 1; y++) for (let z = c - 1; z <= c + 1; z++) for (const i of grid.get(`${x},${y},${z}`) ?? []) {
    const d = Math.hypot(cloud.points[i * 3] - p[0], cloud.points[i * 3 + 1] - p[1], cloud.points[i * 3 + 2] - p[2]) / r;
    if (d >= 1) continue;
    const w = (1 - d) * (1 - d) * (1 + 2 * d);
    sum += w;
    for (let k = 0; k < 3; k++) color[k] += w * cloud.colors[i * 3 + k];
  }
  return { Color: sum ? color.map((x) => x / sum) : color, Density: sum };
}

const cosineAround = (n, r1, r2) => {
  const t = v3.norm(v3.cross(Math.abs(n[2]) < 0.99 ? [0, 0, 1] : [1, 0, 0], n));
  const b = v3.cross(n, t);
  const [r, a] = [Math.sqrt(r2), 2 * Math.PI * r1];
  return v3.norm(v3.add(v3.add(v3.mul(t, r * Math.cos(a)), v3.mul(b, r * Math.sin(a))), v3.mul(n, Math.sqrt(1 - r2))));
};

/**
 * The context of a hit for a node tree. `hit`: { tri, u, v }, `p`: where, `n`: the shading normal on the ray's side, `rd`: the ray's way.
 * Anything that takes work is a function, and runs only when a node asks.
 */
export function pointContext(scene, bvh, hit, { p, n, uv, rd, length, depth, ray, entering, random, light, screen }) {
  const t = hit.tri;
  const o = t * 9;
  const { positions: pos, uvs } = scene;
  const [u, v, w] = [hit.u, hit.v, 1 - hit.u - hit.v];
  const corner = (c) => [pos[o + c * 3], pos[o + c * 3 + 1], pos[o + c * 3 + 2]];
  const layer = (name) => {
    const l = scene.layers?.[name];
    if (!l || !l.has[t * 3]) return null;
    const { size, data } = l;
    const at = (k) => data[t * 3 * size + k] * w + data[(t * 3 + 1) * size + k] * u + data[(t * 3 + 2) * size + k] * v;
    return size === 1 ? at(0) : Array.from({ length: size }, (_, k) => at(k));
  };
  const cornerUV = (name, c) => { const l = name ? scene.layers?.[name] : null; return l && l.size > 1 && (name !== 'UVMap' || l.has[t * 3 + c]) ? [l.data[(t * 3 + c) * l.size], l.data[(t * 3 + c) * l.size + 1]] : [uvs[t * 6 + c * 2], uvs[t * 6 + c * 2 + 1]]; };
  const slopes = (name) => {
    const [a, b, c] = [corner(0), corner(1), corner(2)];
    const [e1, e2] = [v3.sub(b, a), v3.sub(c, a)];
    const [x, y, z] = [cornerUV(name, 0), cornerUV(name, 1), cornerUV(name, 2)];
    return { e1, e2, d1: [y[0] - x[0], y[1] - x[1]], d2: [z[0] - x[0], z[1] - x[1]] };
  };
  const side = (name) => {
    const { e1, e2, d1, d2 } = slopes(name);
    const area = d1[0] * d2[1] - d2[0] * d1[1];
    if (Math.abs(area) < 1e-14) return null;
    const T = v3.sub(v3.mul(e1, d2[1] / area), v3.mul(e2, d1[1] / area));
    const B = v3.sub(v3.mul(e2, d1[0] / area), v3.mul(e1, d2[0] / area));
    const flat = v3.sub(T, v3.mul(n, v3.dot(T, n)));
    return v3.len(flat) > 1e-9 ? { t: v3.norm(flat), sign: v3.dot(v3.cross(n, flat), B) < 0 ? -1 : 1 } : null;
  };
  const cam = cameraRows(scene.camera);
  const info = scene.triInfo ? scene.infos[scene.triInfo[t]] : null;
  const ctx = {
    position: p, normal: n, uv, images: scene.images, view: [-rd[0], -rd[1], -rd[2]], depth, rayLength: length, ray, backfacing: !entering, random, screen,
    object: scene.places?.[scene.triPlace?.[t] ?? -1], materialIndex: scene.materials[scene.triMat[t]]?.passIndex ?? 0, sceneProps: scene.props,
    camera: cam.to, cameraBack: cam.from, window: screen, pixel: (scene.camera.kind === 'ORTHO' ? scene.camera.orthoScale : 2 * scene.camera.tanHalf) / scene.width,
    lens: { width: scene.width, height: scene.height, tanHalf: scene.camera.tanHalf, shift: scene.camera.shift, ortho: scene.camera.kind === 'ORTHO' ? scene.camera.orthoScale : 0 },
    trace: (from, d, far, near) => {
      const q = v3.add(from, v3.mul(d, Math.max(1e-5, near || 0)));
      const h = intersect(scene, bvh, q[0], q[1], q[2], d[0], d[1], d[2], far, false, {});
      if (!h) return null;
      const g = 1 - h.u - h.v;
      const mix = (data, size) => Array.from({ length: size }, (_, k) => data[h.tri * 3 * size + k] * g + data[(h.tri * 3 + 1) * size + k] * h.u + data[(h.tri * 3 + 2) * size + k] * h.v);
      const [a, b, c] = [0, 1, 2].map((i) => [pos[h.tri * 9 + i * 3], pos[h.tri * 9 + i * 3 + 1], pos[h.tri * 9 + i * 3 + 2]]);
      const st = mix(uvs, 2);
      return { hit: 1, hitdist: h.t + Math.max(1e-5, near || 0), P: v3.add(q, v3.mul(d, h.t)), N: v3.norm(mix(scene.normals, 3)), Ng: v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a))), I: v3.mul(d, -1), u: st[0], v: st[1] };
    },
    parametric: [w, u, 0], hair: info?.hair, particle: info?.particle, tangent: info?.hair?.tangent,
    attribute: layer, vertexValue: (name) => layer(`#${name}`),
    uvMap: (name) => { if (name !== 'UVMap' && !scene.layers?.[name]) return null; const [x, y, z] = [cornerUV(name, 0), cornerUV(name, 1), cornerUV(name, 2)]; return [x[0] * w + y[0] * u + z[0] * v, x[1] * w + y[1] * u + z[1] * v]; },
    uvTangent: (name) => side(name)?.t ?? null, uvSign: (name) => side(name)?.sign ?? 1,
    uvAlong: (d) => {
      const { e1, e2, d1, d2 } = slopes();
      const [a, b, c, x, y] = [v3.dot(e1, e1), v3.dot(e1, e2), v3.dot(e2, e2), v3.dot(d, e1), v3.dot(d, e2)];
      const det = a * c - b * b;
      if (Math.abs(det) < 1e-20) return [0, 0];
      const [i, j] = [(x * c - y * b) / det, (y * a - x * b) / det];
      return [i * d1[0] + j * d2[0], i * d1[1] + j * d2[1]];
    },
    edgeDistance: () => { let best = Infinity; for (let c = 0; c < 3; c++) { const a = corner(c); const e = v3.norm(v3.sub(corner((c + 1) % 3), a)); const q = v3.sub(p, a); best = Math.min(best, v3.len(v3.sub(q, v3.mul(e, v3.dot(q, e))))); } return best; },
    pointCloud: (node, q) => { const cloud = scene.clouds?.[node.id]; return cloud ? cloudAt(cloud, q) : null; },
  };
  Object.defineProperty(ctx, 'objects', { enumerable: true, get: () => byId(scene) });
  // The flat side of the triangle, turned the way the shading normal looks.
  Object.defineProperty(ctx, 'trueNormal', { enumerable: true, get: () => { const [a, b, c] = [corner(0), corner(1), corner(2)]; const f = v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a))); return v3.dot(f, rd) > 0 ? v3.mul(f, -1) : f; } });
  if (scene.layers?.['#generated']?.has[t * 3]) ctx.generated = layer('#generated');
  if (random) {
    ctx.occluded = (dir, dist, local) => {
      const d = cosineAround(dir, random(), random());
      const q = v3.add(p, v3.mul(dir, 1e-4));
      if (!local) return Boolean(intersect(scene, bvh, q[0], q[1], q[2], d[0], d[1], d[2], dist, true, {}, RAY.SHADOW));
      let from = q;
      let left = dist;
      for (let i = 0; i < 32; i++) { const h = intersect(scene, bvh, from[0], from[1], from[2], d[0], d[1], d[2], left, false, {}); if (!h) return false; if (scene.triObj[h.tri] === scene.triObj[t]) return true; from = v3.add(from, v3.mul(d, h.t + 1e-5)); left -= h.t; }
      return false;
    };
    ctx.around = (radius) => {
      // Looks down on the neighbourhood from a point on a disc around it, along the normal or one of two sides.
      const a = v3.norm(v3.cross(Math.abs(n[2]) < 0.99 ? [0, 0, 1] : [1, 0, 0], n));
      const axes = [n, a, v3.cross(n, a)];
      const pick = random();
      const k = pick < 0.5 ? 0 : pick < 0.75 ? 1 : 2;
      const [N, T, B] = [axes[k], axes[(k + 1) % 3], axes[(k + 2) % 3]];
      const r = radius * Math.sqrt(random());
      const turn = 2 * Math.PI * random();
      const h = Math.sqrt(radius * radius - r * r);
      let q = v3.add(p, v3.add(v3.mul(N, h), v3.add(v3.mul(T, r * Math.cos(turn)), v3.mul(B, r * Math.sin(turn)))));
      const d = v3.mul(N, -1);
      let left = 2 * h;
      let sum = null;
      for (let i = 0; i < 8; i++) {
        const f = intersect(scene, bvh, q[0], q[1], q[2], d[0], d[1], d[2], left, false, {});
        if (!f) break;
        const m = f.tri * 9;
        const s = scene.normals;
        const g = 1 - f.u - f.v;
        let normal = v3.norm([0, 1, 2].map((c) => s[m + c] * g + s[m + 3 + c] * f.u + s[m + 6 + c] * f.v));
        if (!entering) normal = v3.mul(normal, -1);
        q = v3.add(q, v3.mul(d, f.t));
        const far = v3.dist(q, p);
        if (far < radius && (scene.triObj[f.tri] === scene.triObj[t])) {
          // Every way of looking could have found this point: it counts by all of them together.
          const chance = 0.5 * Math.abs(v3.dot(normal, axes[0])) + 0.25 * Math.abs(v3.dot(normal, axes[1])) + 0.25 * Math.abs(v3.dot(normal, axes[2]));
          const weight = (1 - far / radius) ** 2 / Math.max(0.05, chance);
          sum = v3.add(sum ?? [0, 0, 0], v3.mul(normal, weight));
        }
        q = v3.add(q, v3.mul(d, 1e-5));
        left -= f.t + 1e-5;
      }
      return sum;
    };
    if (light) ctx.light = light;
  }
  return ctx;
}

export { cryptoHash };
