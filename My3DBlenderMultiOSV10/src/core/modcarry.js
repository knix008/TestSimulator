// The modifiers that change what a mesh carries and leave its form alone: UV maps thrown on by projectors or moved, normals turned, and data taken over from another mesh.
import { boundingBox, edgeMap, edgeMark, faceNormal, v3 } from './mesh.js';
import { assemble } from './assemble.js';

const DEG = Math.PI / 180;
export const PROJECTORS = ['object', ...Array.from({ length: 9 }, (_, i) => `object${i + 2}`)];
/** The share of each vertex, by the group a modifier is held to; null where it is held to none. */
export const sharesOf = (mesh, mod) => { const w = mod.vertexGroup && mesh.vgroups?.find((g) => g.name === mod.vertexGroup)?.w; return w ? Float64Array.from(mesh.verts, (_, i) => (mod.invertGroup ? 1 - (w[i] ?? 0) : w[i] ?? 0)) : null; };
/** A UV map by its name (the one in use when there is none of that name) taken through fn(uv, face, corner). */
function changeMap(mesh, out, name, fn) {
  const at = name ? (mesh.uvLayers ?? []).findIndex((l) => l.name === name) : -1; const own = at < 0 || at === (mesh.uvActive ?? 0);
  const from = own ? mesh.uvs : mesh.uvLayers[at].uvs;
  if (!from) return;
  const next = mesh.faces.map((face, f) => face.map((_, k) => fn(from[f]?.[k] ?? [0, 0], f, k)));
  if (own) out.uvs = next; else out.uvLayers = mesh.uvLayers.map((l, i) => (i === at ? { ...l, uvs: next } : l));
}

function uvProject(mesh, out, mod, { matrixOf, tools, ctx }) {
  const lights = PROJECTORS.slice(0, mod.projectors).map((key) => {
    const m = matrixOf(mod[key]); const back = m && tools.invertAffine(m);
    if (!back) return null;
    const camera = ctx.cameraOf?.(mod[key]); const aim = v3.norm([m[8], m[9], m[10]]);
    return { back, camera, aim };
  }).filter(Boolean);
  if (!lights.length) return;
  const [ax, ay] = mod.aspectX > mod.aspectY ? [1, mod.aspectY / mod.aspectX] : [mod.aspectX / mod.aspectY, 1];
  const seen = lights.map(({ back, camera }) => mesh.verts.map((v) => {
    const p = tools.mulPoint(back, v); let k = 1;
    if (camera?.kind === 'ORTHO') k = 2 / camera.orthoScale; else if (camera) k = (2 * camera.lens) / (camera.fit === 'VERTICAL' ? camera.sensorHeight ?? 24 : camera.sensor) / -p[2];
    return camera ? [((p[0] * k) / (ax * mod.scaleX) - 2 * (camera.shiftX ?? 0)) / 2 + 0.5, ((p[1] * k) / (ay * mod.scaleY) - 2 * (camera.shiftY ?? 0)) / 2 + 0.5] : [p[0] / 2 + 0.5, p[1] / 2 + 0.5];
  }));
  const best = mesh.faces.map((face) => { if (lights.length === 1) return 0; const n = faceNormal(mesh, face); let [at, most] = [0, -Infinity]; lights.forEach(({ aim }, i) => { const d = v3.dot(n, aim); if (d > most) { most = d; at = i; } }); return at; });
  changeMap(mesh, out, mod.uvLayer, (_, f, k) => [...seen[best[f]][mesh.faces[f][k]]]);
}

function uvWarp(mesh, out, mod, { tools, ctx }) {
  const from = mod.objectFrom != null ? ctx.matrixInLocal?.(mod.objectFrom, mod.boneFrom) : null; const to = mod.objectTo != null ? ctx.matrixInLocal?.(mod.objectTo, mod.boneTo) : null;
  const back = to && tools.invertAffine(to); const move = from && back ? tools.mulMatrix(back, from) : null;
  const [s, c] = [Math.sin(mod.angle * DEG), Math.cos(mod.angle * DEG)]; const [u, v] = ['XYZ'.indexOf(mod.axisU), 'XYZ'.indexOf(mod.axisV)]; const share = sharesOf(mesh, mod);
  changeMap(mesh, out, mod.uvLayer, (uv, f, k) => {
    const [a, b] = [uv[0] - mod.centerU + mod.offsetU, uv[1] - mod.centerV + mod.offsetV]; let next = [(c * a - s * b) * mod.scaleU, (s * a + c * b) * mod.scaleV];
    if (move) { const p = [0, 0, 0]; p[u] = next[0]; p[v] = next[1]; const q = tools.mulPoint(move, p); next = [q[u], q[v]]; }
    next = [next[0] + mod.centerU, next[1] + mod.centerV];
    const w = share ? share[mesh.faces[f][k]] : 1; return [uv[0] + (next[0] - uv[0]) * w, uv[1] + (next[1] - uv[1]) * w];
  });
}

/** Normals of every corner as shaded, each face counting by the angle it has at the vertex; they part at sharp edges and flat faces. */
export function angleCorners(mesh) {
  if (mesh.cornerNormals?.length === mesh.faces.length) return mesh.cornerNormals;
  const flat = mesh.faces.map((face) => faceNormal(mesh, face)); const smooth = (f) => (mesh.faceSmooth ? Boolean(mesh.faceSmooth[f]) : Boolean(mesh.smooth));
  const start = []; let n = 0; for (const face of mesh.faces) { start.push(n); n += face.length; }
  const up = Int32Array.from({ length: n }, (_, i) => i); const root = (x) => { while (up[x] !== x) x = up[x] = up[up[x]]; return x; };
  for (const e of edgeMap(mesh).values()) {
    const [f, g] = e.faces; if (e.faces.length !== 2 || f === g || !smooth(f) || !smooth(g) || edgeMark(mesh, 'sharp', e.a, e.b)) continue;
    for (const v of [e.a, e.b]) up[root(start[f] + mesh.faces[f].indexOf(v))] = root(start[g] + mesh.faces[g].indexOf(v));
  }
  const sum = new Float64Array(n * 3);
  mesh.faces.forEach((face, f) => face.forEach((v, k) => {
    const [p, q] = [face[(k + face.length - 1) % face.length], face[(k + 1) % face.length]].map((w) => v3.norm(v3.sub(mesh.verts[w], mesh.verts[v]))); const angle = Math.acos(Math.max(-1, Math.min(1, v3.dot(p, q)))); const at = root(start[f] + k) * 3;
    for (let i = 0; i < 3; i++) sum[at + i] += flat[f][i] * angle;
  }));
  return mesh.faces.map((face, f) => face.map((_, k) => { if (!smooth(f)) return [...flat[f]]; const at = root(start[f] + k) * 3; const s = v3.norm([sum[at], sum[at + 1], sum[at + 2]]); return v3.len(s) ? s : [...flat[f]]; }));
}

/** A direction across another: the longest part of it makes up for the other two. */
const across = ([x, y, z]) => { const [a, b, c] = [x, y, z].map(Math.abs); return v3.norm(c >= a && c >= b ? [z, z, -x - y] : b >= a ? [y, -x - z, y] : [-y - z, x, x]); };
/** From one direction part of the way round to another, and no further than `limit` radians. */
function turned(from, to, part, limit) {
  const dot = Math.max(-1, Math.min(1, v3.dot(from, to))); const whole = Math.acos(dot); const angle = Math.min(whole * part, limit);
  if (whole < 1e-7) return to;
  const side = v3.sub(to, v3.mul(from, dot)); const s = v3.len(side) < 1e-6 ? across(from) : v3.norm(side);
  return v3.norm(v3.add(v3.mul(from, Math.cos(angle)), v3.mul(s, Math.sin(angle))));
}
const MIX = { COPY: (a, b) => b, ADD: v3.add, SUB: (a, b) => v3.sub(b, a), MUL: (a, b) => a.map((x, i) => x * b[i]) };

function normalEdit(mesh, out, mod, { matrixOf }) {
  const m = matrixOf(mod.object); const shift = [mod.offsetX, mod.offsetY, mod.offsetZ];
  if (mod.mode === 'DIRECTIONAL' && !m) return;
  const spot = m ? [m[12], m[13], m[14]] : [0, 0, 0]; const box = boundingBox(mesh.verts); const share = sharesOf(mesh, mod);
  // Radial: as on an ellipsoid with the object's sizes, or with the mesh's own where there is none. Directional: from where the mesh sees the object, twice as far off; or all the same way.
  const size = m ? [0, 4, 8].map((k) => Math.hypot(m[k], m[k + 1], m[k + 2])) : [0, 1, 2].map((k) => (box.max[k] - box.min[k]) / 2);
  const middle = m ? spot : shift; const aim = v3.norm(v3.sub(spot, shift)); const far = v3.mul(spot, 2);
  const aims = mesh.verts.map((v) => (mod.mode !== 'DIRECTIONAL' ? v3.norm(v3.sub(v, middle).map((x, i) => (size[i] > 1e-6 ? x / (size[i] * size[i]) : 0))) : mod.parallel ? aim : v3.norm(v3.sub(far, v))));
  const limit = mod.mixLimit * DEG;
  out.cornerNormals = angleCorners(mesh).map((face, f) => face.map((n, k) => {
    const v = mesh.faces[f][k]; const next = v3.norm(MIX[mod.mixMode](n, aims[v])); const w = mod.mixFactor * (share ? share[v] : 1);
    return v3.len(aims[v]) && v3.len(next) ? turned(n, next, w, limit) : [...n];
  }));
  if (mod.keepWinding) return null;
  // A face whose normals came to lie on its other side is turned over.
  const over = mesh.faces.map((face, f) => v3.dot(faceNormal(mesh, face), out.cornerNormals[f].reduce(v3.add, [0, 0, 0])) < 0);
  return over.some(Boolean) ? assemble(out, out.verts, out.verts.map((_, i) => i), mesh.faces.map((face, f) => { const c = face.map((_, k) => (over[f] ? (face.length - k) % face.length : k)); return { v: c.map((k) => face[k]), f, c }; }), out.loose) : null;
}

/** Type → (mesh, out, modifier, { matrixOf, tools, ctx }): changes `out`, a copy of the mesh, or gives another to take its place. */
export const CARRY = { UV_PROJECT: uvProject, UV_WARP: uvWarp, NORMAL_EDIT: normalEdit };
