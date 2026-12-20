// Two modifiers that follow particles: a mesh that flies apart with them, and copies of a mesh at each of them or along the hairs.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { assemble } from './assemble.js';
import { edgeKey, faceCenter, v3 } from './mesh.js';

const hash = (i) => { let x = Math.imul(i + 1, 0x9e3779b1); x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; return (x >>> 0) / 4294967296; };
const nearestPart = (parts, p) => { let [best, at] = [Infinity, 0]; parts.forEach((x, i) => { const d = (x.start[0] - p[0]) ** 2 + (x.start[1] - p[1]) ** 2 + (x.start[2] - p[2]) ** 2; if (d < best) { best = d; at = i; } }); return at; };
/** One map of a mesh under a name: made when there is none of that name, as the one in use when it is the first. */
function putMap(mesh, name, uvs) {
  const at = (mesh.uvLayers ?? (mesh.uvs ? [{ name: 'UVMap' }] : [])).findIndex((l) => l.name === name);
  if (at < 0) return;
  if (!mesh.uvLayers || at === (mesh.uvActive ?? 0)) mesh.uvs = uvs; else mesh.uvLayers = mesh.uvLayers.map((l, i) => (i === at ? { ...l, uvs } : l));
}

/** Every face cut where its corners belong to different particles: half way along its edges, round a point in the middle when more than two meet. */
function cutApart(mesh, owner) {
  const verts = mesh.verts.map((v) => [...v]); const from = mesh.verts.map((_, i) => i); const faces = []; const halves = new Map();
  const half = (a, b) => { const k = edgeKey(a, b); if (!halves.has(k)) { halves.set(k, verts.length); verts.push(v3.lerp(mesh.verts[a], mesh.verts[b], 0.5)); from.push([a, b, 0.5]); } return halves.get(k); };
  mesh.faces.forEach((face, f) => {
    const n = face.length; const starts = face.map((_, k) => k).filter((k) => owner[face[k]] !== owner[face[(k + n - 1) % n]]);
    if (!starts.length) { faces.push({ v: [...face], f, c: face.map((_, k) => k), part: owner[face[0]] }); return; }
    let middle = null; const share = 1 / n;
    if (starts.length > 2) { middle = verts.length; verts.push(faceCenter(mesh, face)); from.push({ mix: face.map((v) => [v, share]) }); }
    starts.forEach((s, i) => {
      const e = starts[(i + 1) % starts.length]; const count = ((e - s + n - 1) % n) + 1; const ring = []; const c = []; const before = (s + n - 1) % n; const last = (s + count - 1) % n;
      ring.push(half(face[before], face[s])); c.push([before, s, 0.5]);
      for (let k = 0; k < count; k++) { ring.push(face[(s + k) % n]); c.push((s + k) % n); }
      ring.push(half(face[last], face[e])); c.push([last, e, 0.5]);
      if (middle !== null) { ring.push(middle); c.push({ mix: face.map((_, k) => [f, k, share]) }); }
      faces.push({ v: ring, f, c, part: owner[face[s]] });
    });
  });
  return { verts, from, faces };
}

/** `parts`: { start, move, state, age, size } for every particle. Faces go with the particle born nearest to them. */
export function explode(mesh, mod, parts) {
  const w = mod.vertexGroup && mesh.vgroups?.find((g) => g.name === mod.vertexGroup)?.w;
  // What the group holds back: by the weight itself as protection nears its full strength, by chance below that.
  const still = w ? mesh.verts.map((_, i) => { const own = mod.invertGroup ? 1 - (w[i] ?? 0) : w[i] ?? 0; return hash(i * 5 + 1) * (1 - mod.protect) + 0.5 * mod.protect < own; }) : null;
  const held = (face) => still && face.some((v) => still[v]);
  let made;
  if (mod.edgeCut) made = cutApart(mesh, mesh.verts.map((v, i) => (still?.[i] ? -1 : nearestPart(parts, v))));
  else made = { verts: mesh.verts, from: mesh.verts.map((_, i) => i), faces: mesh.faces.map((face, f) => ({ v: [...face], f, c: face.map((_, k) => k), part: held(face) ? -1 : nearestPart(parts, faceCenter(mesh, face)) })) };
  const shown = { UNBORN: mod.showUnborn, ALIVE: mod.showAlive, DEAD: mod.showDead };
  const faces = made.faces.filter((x) => x.part < 0 || shown[parts[x.part].state]);
  // A vertex is there once for each particle that takes it along.
  const number = new Map(); const verts = []; const from = [];
  const rings = faces.map((x) => ({ ...x, v: x.v.map((v) => {
    const key = `${v}|${x.part}`; if (number.has(key)) return number.get(key);
    const p = parts[x.part]; const at = made.verts[v]; const i = verts.length; number.set(key, i); from.push(made.from[v]);
    verts.push(p ? v3.add(v3.add(p.start, v3.mul(v3.sub(at, p.start), mod.useSize ? p.size : 1)), p.move) : [...at]);
    return i;
  }) }));
  const out = assemble(mesh, verts, from, rings);
  if (mod.particleUv) putMap(out, mod.particleUv, rings.map((x) => x.v.map(() => [x.part < 0 ? 0 : parts[x.part].age, 0.5])));
  return out;
}

const AXES = ['X', 'Y', 'Z'];
const ALONG = new Vector3(0, 0, 1);
/** A path with the turn of everything on it: at the root Z along the surface's normal and X down, turned with the path as it bends. Every stretch between two points of it counts the same. */
function carriedAlong({ path, up = [0, 0, 1], ahead = [0, 1, 0], root }) {
  const n = path.length; const way = path.map((_, i) => new Vector3(...v3.norm(v3.sub(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)]))));
  const x = new Vector3(...(root ?? v3.norm(v3.sub(path[1], path[0])))); const z = new Vector3(...up).cross(x); if (z.lengthSq() < 1e-10) z.set(...ahead).cross(x); z.normalize();
  const first = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(z.clone().cross(x), z, x)); const lead = way[Math.min(1, n - 1)]; const turns = way.map((d) => new Quaternion().setFromUnitVectors(lead, d).multiply(first));
  return { first, along: (t) => { const s = Math.max(0, Math.min(1, t)) * (n - 1); const i = Math.min(n - 2, Math.floor(s)); return { point: v3.lerp(path[i], path[i + 1], s - i), turn: turns[i].clone().slerp(turns[i + 1], s - i) }; } };
}
/** `parts`: { at, turn, size, state, index, child, path? (with up, ahead and root: the emitter's Z and Y and the normal it grows from) } for every particle, in the space the copies are put in. */
export function instances(mesh, mod, parts) {
  const shown = { UNBORN: mod.showUnborn, ALIVE: mod.showAlive, DEAD: mod.showDead };
  const chance = (p, k) => hash(p.index * 131 + (p.child ?? 0) * 7919 + k);
  let list = parts.filter((p) => shown[p.state ?? 'ALIVE'] !== false && (p.child === undefined ? mod.useNormal : mod.useChildren));
  if (mod.amount < 1) list = list.filter((p) => { const x = chance(p, 3) - mod.amountOffset; return x - Math.floor(x) < mod.amount; });
  const track = AXES.indexOf(mod.trackAxis.at(-1)); const back = mod.trackAxis.startsWith('NEG'); const shift = (track - AXES.indexOf(mod.axis) + 3) % 3;
  const span = [Infinity, -Infinity]; for (const v of mesh.verts) { span[0] = Math.min(span[0], v[track]); span[1] = Math.max(span[1], v[track]); }
  const long = span[1] - span[0] || 1; const q = new Vector3(); const spin = new Quaternion(); const turned = (v, turn, size, at) => { q.set(v[shift], v[(1 + shift) % 3], v[(2 + shift) % 3]).multiplyScalar(size).applyQuaternion(turn); return [q.x + at[0], q.y + at[1], q.z + at[2]]; };
  const copies = list.map((p) => {
    const size = mod.scale * (1 - mod.randomScale * hash(p.index * 13 + 5)) * (mod.useSize ? p.size : 1);
    const on = mod.usePath && p.path?.length > 1 ? carriedAlong(p) : null;
    if (!on) return (v) => turned(v, p.turn, size, p.at);
    const end = mod.position * (1 - mod.randomPosition * chance(p, 5)); const roll = (mod.rotation + mod.randomRotation * chance(p, 7)) * Math.PI * 2; spin.setFromAxisAngle(ALONG, roll); const own = spin.clone();
    if (mod.preserveShape) { const { point } = on.along(end); const turn = on.first.clone().multiply(own); return (v) => turned(v, turn, size, point); }
    return (v) => { const t = (v[track] - span[0]) / long; const { point, turn } = on.along((back ? 1 - t : t) * end); const flat = [...v]; flat[track] = 0; return turned(flat, turn.multiply(own), size, point); };
  });
  if (mod.showOriginal || (!mod.useNormal && !mod.useChildren)) copies.unshift((v) => [...v]);
  const n = mesh.verts.length; const verts = []; const from = []; const faces = []; const loose = [];
  copies.forEach((put, i) => {
    mesh.verts.forEach((v, k) => { verts.push(put(v)); from.push(k); });
    mesh.faces.forEach((face, f) => faces.push({ v: face.map((v) => v + i * n), f, c: face.map((_, k) => k) }));
    for (const [a, b] of mesh.loose ?? []) loose.push([a + i * n, b + i * n]);
  });
  const out = assemble(mesh, verts, from, faces, loose);
  // The number of the particle, and a chance of its own, as colours.
  const first = copies.length - list.length; const value = (name, of) => { if (name) (out.attributes ??= {})[name] = { domain: 'POINT', type: 'FLOAT_COLOR', values: verts.map((_, i) => { const p = list[Math.floor(i / n) - first]; const x = p ? of(p) : 0; return [x, x, x, 1]; }) }; };
  value(mod.indexLayer, (p) => p.index); value(mod.valueLayer, (p) => chance(p, 9));
  return out;
}

/** Particles as objects' own spaces see them: `space` the matrix taken away from places in the world, null for none. */
export function inSpace(parts, space) {
  if (!space) return parts;
  const back = new Matrix4().copy(space).invert(); const turn = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(back)); const p = new Vector3(); const put = (a) => p.set(a[0], a[1], a[2]).applyMatrix4(back).toArray();
  const aim = (a) => a && new Vector3(...a).applyQuaternion(turn).toArray();
  return parts.map((x) => ({ ...x, at: put(x.at), turn: turn.clone().multiply(x.turn), ...(x.path ? { path: x.path.map(put), up: aim(x.up), ahead: aim(x.ahead), root: aim(x.root) } : {}) }));
}
