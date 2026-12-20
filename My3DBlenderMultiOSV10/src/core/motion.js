// How things move between and during frames: where they are a frame ago and a frame on (what the Vector pass is made of), and where they are
// while the shutter is open (motion blur).
import { Euler, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { deserialize, serialize, setFrame, worldMatrix } from './doc.js';
import { buildRenderScene, motionOf } from './pathtracer.js';
import { domainCloud, simCache } from './simulation.js';

/** What an object says of its own motion blur, and what it is without saying so. `steps`: each halves the time between the moments that are looked at. */
export const OBJECT_MOTION = { use: true, deform: true, steps: 1 };
export const objectMotion = (obj) => ({ ...OBJECT_MOTION, ...obj?.motionBlur });

/** The document on its own, to be put at other frames; what was baked goes along. */
export function copyOf(doc) {
  const copy = deserialize(serialize(doc));
  // Which view layer and which eye of a render it is for are not part of the file.
  if (doc._rendering) copy._rendering = true;
  if (doc._eye) copy._eye = doc._eye;
  copy.objects.forEach((o, i) => {
    const cache = doc.objects[i]?.cache;
    if (!cache) return;
    o.cache = { ...cache };
    // Baked particles are kept by their system, and the copy has systems of its own.
    if (cache.particles instanceof Map) o.cache.particles = new Map((o.particles ?? []).flatMap((s, k) => { const baked = cache.particles.get(doc.objects[i].particles?.[k]); return baked ? [[s, baked]] : []; }));
  });
  return copy;
}

const lerp = (a, b, f) => a.map((x, k) => x + (b[k] - x) * f);
const RAD = Math.PI / 180;
/** Between two baked frames of a rigid body. */
function rigidBetween(a, b, f) {
  const out = { location: lerp(a.location, b.location, f) };
  if (!a.rotation) return out;
  const [p, q] = [a, b].map(({ rotation: r }) => new Quaternion().setFromEuler(new Euler(r[0] * RAD, r[1] * RAD, r[2] * RAD, 'ZYX')));
  const e = new Euler().setFromQuaternion(p.slerp(q, f), 'ZYX');
  return { ...out, rotation: [e.x / RAD, e.y / RAD, e.z / RAD] };
}
/** Between two baked places of a particle, along the curve their speeds give. */
function flightBetween(a, b, f, seconds) {
  const p = [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * f);
  if (a.velocity && b.velocity) for (let k = 0; k < 3; k++) p[k] = a[k] + (b[k] - a[k]) * f * f * (3 - 2 * f) + f * (1 - f) * ((1 - f) * a.velocity[k] - f * b.velocity[k]) * seconds;
  for (const key of Object.keys(a)) if (Number.isNaN(Number(key))) p[key] = a[key];
  if (a.velocity && b.velocity) p.velocity = lerp(a.velocity, b.velocity, f);
  return p;
}
const strandBetween = (a, b, f) => (b?.length === a.length ? Object.assign(a.map((x, n) => lerp(x, b[n], f)), { index: a.index, random: a.random }) : a);

/** Puts a copy at a moment, between frames too: what was baked frame by frame is worked out in between. `caches`: what the copy's objects came with. */
export function goTo(copy, caches, frame) {
  const low = Math.floor(frame + 1e-9);
  const f = frame - low;
  if (Math.abs(f) < 1e-9) frame = low;
  copy.objects.forEach((o, i) => {
    const held = caches[i];
    if (!held) return;
    o.cache = held;
    if (frame === low) return;
    o.cache = { ...held };
    const [a, b] = [held.transform?.[low], held.transform?.[low + 1]];
    if (a) o.cache.transform = { ...held.transform, [frame]: b ? rigidBetween(a, b, f) : a };
    for (const kind of ['cloth', 'points']) {
      const [p, q] = [held[kind]?.[low], held[kind]?.[low + 1]];
      if (p) o.cache[kind] = { ...held[kind], [frame]: q?.length === p.length ? p.map((v, k) => lerp(v, q[k], f)) : p };
    }
    if (held.particles instanceof Map) o.cache.particles = new Map([...held.particles].map(([system, baked]) => {
      const last = baked.frames.length - 1;
      const at = Math.max(0, Math.min(last, low - baked.start));
      const next = Math.max(0, Math.min(last, low + 1 - baked.start));
      if (at === next) return [system, baked];
      const between = baked.frames[at].map((x, k) => {
        if (system.kind === 'HAIR') return strandBetween(x, baked.frames[next][k], f);
        const other = baked.frames[next][baked.ids ? baked.ids[next].indexOf(baked.ids[at][k]) : k];
        return other ? flightBetween(x, other, f, 1 / (copy.fps || 24)) : x;
      });
      const here = Math.max(0, Math.min(last, Math.round(frame) - baked.start));
      const [frames, ids] = [baked.frames.slice(), baked.ids?.slice()];
      frames[here] = between;
      if (ids) ids[here] = baked.ids[at];
      return [system, { ...baked, frames, ids }];
    }));
  });
  return setFrame(copy, frame);
}

/**
 * Adds to a scene to be rendered where its triangles and its camera are one frame earlier and later. When a frame has other triangles (particles
 * were born, a mesh changed) that side counts as still. A picture with motion blur has no such pass.
 */
export function addMotion(doc, scene, options = {}) {
  if (motionOf(doc)) return scene;
  const side = (frame) => {
    const other = buildRenderScene(setFrame(copyOf(doc), frame), { ...options, width: scene.width, height: scene.height });
    return { positions: other.positions.length === scene.positions.length ? other.positions : scene.positions, camera: other.camera };
  };
  scene.motion = { before: side(doc.frame - 1), after: side(doc.frame + 1) };
  return scene;
}

// ─────────────── the open shutter

/** The frame at a moment (0…1) of the time the shutter is open. */
export const frameAt = (doc, { shutter, position }, t) => doc.frame + (t - (position === 'CENTER' ? 0.5 : position === 'END' ? 1 : 0)) * shutter;

/** A matrix as a place, a turn, and what is left of it (size and shear), so that things that turn stay whole on their way. */
function apart(m) {
  const e = m.elements;
  const at = [e[12], e[13], e[14]];
  const full = new Matrix3().setFromMatrix4(m);
  const size = full.determinant();
  if (Math.abs(size) < 1e-18) return { at, turn: new Quaternion(), rest: full };
  const r = full.clone().multiplyScalar(size < 0 ? -1 : 1);
  for (let i = 0; i < 40; i++) {
    const t = r.clone().invert().transpose();
    let off = 0;
    for (let k = 0; k < 9; k++) { const x = (r.elements[k] + t.elements[k]) / 2; off = Math.max(off, Math.abs(x - r.elements[k])); r.elements[k] = x; }
    if (off < 1e-13) break;
  }
  return { at, turn: new Quaternion().setFromRotationMatrix(new Matrix4().setFromMatrix3(r)), rest: r.clone().transpose().multiply(full) };
}
function between(a, b, f) {
  const rest = new Matrix3();
  for (let k = 0; k < 9; k++) rest.elements[k] = a.rest.elements[k] + (b.rest.elements[k] - a.rest.elements[k]) * f;
  return new Matrix4().makeRotationFromQuaternion(a.turn.clone().slerp(b.turn, f)).multiply(new Matrix4().setFromMatrix3(rest)).setPosition(...lerp(a.at, b.at, f));
}
/** A way through matrices evenly spread over 0…1: { at(t), turn: the widest turn between two of them · how many there are }. */
function pathThrough(matrices) {
  const path = matrices.map(apart);
  let turn = 0;
  for (let i = 1; i < path.length; i++) turn = Math.max(turn, path[i].turn.angleTo(path[i - 1].turn) * (path.length - 1));
  return { turn, at: (t) => { const x = t * (path.length - 1); const i = Math.min(path.length - 2, Math.floor(x)); return x === i ? matrices[i] : x === i + 1 ? matrices[i + 1] : between(path[i], path[i + 1], x - i); } };
}
const alike = (a, b) => a.elements.every((x, k) => Math.abs(x - b.elements[k]) < 1e-7 * Math.max(1, Math.abs(x)));
const rowsOf = ({ elements: e }) => [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]];

/** Moments by the share of the light that has come in, so that even random numbers fall where the shutter is open. Null when it is open all the time. `open(x)`: how far, 0…1. */
export function shutterTable(open) {
  const N = 1024;
  const sum = new Float64Array(N + 1);
  let flat = true;
  const first = open(0);
  for (let i = 0; i < N; i++) { const y = Math.max(0, open((i + 0.5) / N)); flat &&= Math.abs(y - first) < 1e-6; sum[i + 1] = sum[i] + y; }
  if (flat || !(sum[N] > 0)) return null;
  const out = new Float32Array(256);
  for (let k = 0, i = 0; k < 256; k++) {
    const want = (sum[N] * k) / 255;
    while (i < N - 1 && sum[i + 1] <= want && (k < 255 || sum[i + 1] < sum[N])) i++;
    out[k] = (i + Math.max(0, Math.min(1, (want - sum[i]) / Math.max(1e-12, sum[i + 1] - sum[i])))) / N;
  }
  return out;
}

/** How fast the surface of a baked liquid goes, at points of the world (units a second): the mean of the particles around. */
function liquidSpeeds(domain, frame, points) {
  const { points: at, speeds } = domainCloud(domain, 'LIQUID', frame);
  const h = Math.max(1e-6, (simCache.get(domain.id)?.h ?? 0.2) * 2);
  const cells = new Map();
  const cell = (x, y, z) => `${Math.floor(x / h)},${Math.floor(y / h)},${Math.floor(z / h)}`;
  at.forEach((p, i) => { const key = cell(p[0], p[1], p[2]); if (!cells.has(key)) cells.set(key, []); cells.get(key).push(i); });
  const out = new Float32Array(points.length);
  for (let v = 0; v < points.length; v += 3) {
    let all = 0;
    for (let n = 0; n < 27; n++) for (const i of cells.get(cell(points[v] + ((n % 3) - 1) * h, points[v + 1] + ((Math.floor(n / 3) % 3) - 1) * h, points[v + 2] + (Math.floor(n / 9) - 1) * h)) ?? []) {
      const w = Math.max(0, 1 - Math.hypot(points[v] - at[i][0], points[v + 1] - at[i][1], points[v + 2] - at[i][2]) / h) ** 2;
      all += w;
      for (let k = 0; k < 3; k++) out[v + k] += speeds[i * 3 + k] * w;
    }
    if (all) for (let k = 0; k < 3; k++) out[v + k] /= all;
  }
  return out;
}

/** How much room the tables may take (bytes). */
const ROOM = 1.2e9;

/**
 * The scene of a final render: as buildRenderScene makes it, and while the document blurs motion with `shutter` (see shutter.js), the rest being as it is
 * in the middle of the time the shutter is open. Without motion blur it is that scene and nothing more.
 */
export function movingScene(doc, options = {}) {
  const motion = motionOf(doc);
  if (!motion) return buildRenderScene(doc, options);
  const copy = copyOf(doc);
  const caches = copy.objects.map((o) => o.cache);
  const stepsOf = (obj) => Math.max(1, Math.min(7, Math.round(objectMotion(obj).steps)));
  const most = 2 ** Math.max(1, ...doc.objects.map(stepsOf));
  /** The moments that are looked at for something with so many steps. */
  const moments = (steps) => Array.from({ length: 2 ** steps + 1 }, (_, i) => i / 2 ** steps);
  const held = new Map();
  const look = (t) => {
    if (!held.has(t)) {
      const marks = { list: [], matrices: new Map() };
      const scene = buildRenderScene(goTo(copy, caches, frameAt(doc, motion, t)), { ...options, marks, bare: t !== 0.5, still: doc, motion });
      held.set(t, { scene, matrices: marks.matrices, wide: marks.wide, byKey: new Map(marks.list.map((m) => [m.key, m])) });
    }
    return held.get(t);
  };
  const middle = look(0.5);
  const { scene } = middle;
  const fps = doc.fps || 24;
  let turn = 0;

  // ── triangles, object by object
  const movers = [];
  for (const mark of middle.byKey.values()) {
    const [own, over] = [objectMotion(mark.obj), objectMotion(mark.owner ?? mark.obj)];
    if (!own.use || !over.use) continue;
    const times = moments(Math.max(stepsOf(mark.obj), stepsOf(mark.owner ?? mark.obj)));
    const there = times.map((t) => look(t).byKey.get(mark.key) ?? null);
    const matrices = there.map((m) => m?.matrix ?? mark.matrix);
    const rigid = matrices.some((m) => !alike(m, mark.matrix));
    const base = scene.positions.subarray(mark.from * 9, mark.to * 9);
    const still = scene.normals.subarray(mark.from * 9, mark.to * 9);
    let shapes = null;
    let bends = null;
    if (mark.obj.fluid?.speedVectors && simCache.get(mark.obj.id)?.kind === 'LIQUID') {
      // The surface of a liquid is another one at every frame; its speed tells where it goes.
      const speed = liquidSpeeds(mark.obj, doc.frame, base);
      if (speed.some((x) => x !== 0)) shapes = times.map((t) => base.map((x, k) => x + (speed[k] * (t - 0.5) * motion.shutter) / fps));
    } else if ((mark.flies || (own.deform && over.deform)) && there.every((m) => m && m.to - m.from === mark.to - mark.from)) {
      // What moves beside the object's own matrix: its shape, brought back to where the object is in the middle.
      let changed = false;
      const p = new Vector3();
      const made = there.map((m, i) => {
        const from = look(times[i]).scene;
        const [points, normals] = [from.positions.subarray(m.from * 9, m.to * 9), from.normals.subarray(m.from * 9, m.to * 9)];
        if (alike(matrices[i], mark.matrix)) { for (let k = 0; !changed && k < points.length; k++) changed = Math.abs(points[k] - base[k]) > 2e-5 * Math.max(1, Math.abs(base[k])); return [points, normals]; }
        const back = new Matrix4().copy(mark.matrix).multiply(new Matrix4().copy(matrices[i]).invert());
        const tilt = new Matrix3().getNormalMatrix(back);
        const [a, b] = [new Float32Array(points.length), new Float32Array(points.length)];
        for (let k = 0; k < points.length; k += 3) {
          p.set(points[k], points[k + 1], points[k + 2]).applyMatrix4(back).toArray(a, k);
          p.set(normals[k], normals[k + 1], normals[k + 2]).applyMatrix3(tilt).normalize().toArray(b, k);
          for (let q = k; !changed && q < k + 3; q++) changed = Math.abs(a[q] - base[q]) > 2e-5 * Math.max(1, Math.abs(base[q]));
        }
        return [a, b];
      });
      if (changed) { shapes = made.map((m) => m[0]); bends = made.map((m) => m[1]); }
    }
    if (!rigid && !shapes) continue;
    const path = rigid ? pathThrough(matrices) : null;
    turn = Math.max(turn, path?.turn ?? 0);
    movers.push({ mark, base, still, shapes, bends, path });
  }

  // ── the camera: its way and, for a perspective lens, how wide it sees (at both ends and the middle)
  let cameras = null;
  const camObj = doc.objects.find((o) => o.id === doc.activeCamera) ?? doc.objects.find((o) => o.type === 'CAMERA');
  if (camObj) {
    // A camera whose own way is not blurred still shows its lens close in.
    const times = moments(stepsOf(camObj));
    const matrices = times.map((t) => look(objectMotion(camObj).use ? t : 0.5).matrices.get(camObj.id));
    const base = scene.camera;
    const wide = [0, 0.5, 1].map((t) => look(t).wide);
    const zooms = base.kind === 'PERSP' && wide.some((x) => Math.abs(x - base.tanHalf) > 1e-9);
    if (matrices.every(Boolean) && (zooms || matrices.some((m) => !alike(m, matrices[0])))) {
      const path = pathThrough(matrices);
      const n = Math.min(256, Math.max(times.length - 1, 2 ** Math.ceil(Math.log2(Math.max(1, path.turn / 0.02)))));
      const unit = (a, b, c) => { const l = Math.hypot(a, b, c) || 1; return [a / l, b / l, c / l]; };
      cameras = Array.from({ length: n + 1 }, (_, i) => {
        const t = i / n;
        const e = path.at(t).elements;
        const half = t < 0.5 ? wide[0] + (wide[1] - wide[0]) * 2 * t : wide[1] + (wide[2] - wide[1]) * (2 * t - 1);
        return { ...base, position: [e[12], e[13], e[14]], right: unit(e[0], e[1], e[2]), up: unit(e[4], e[5], e[6]), forward: unit(-e[8], -e[9], -e[10]), ...(base.kind === 'PERSP' ? { tanHalf: half, shift: base.shift.map((x) => (x * half) / base.tanHalf) } : {}) };
      });
    }
  }

  // ── volumes that go along with their objects; their cells were filled where the object is at the frame itself
  const wholes = [];
  scene.volumes.forEach((v, index) => {
    const obj = doc.objects.find((o) => o.id === v.id);
    if (!obj || !objectMotion(obj).use) return;
    const matrices = moments(stepsOf(obj)).map((t) => look(t).matrices.get(v.id));
    const was = worldMatrix(doc, obj);
    if (!matrices.every(Boolean) || matrices.every((m) => alike(m, was))) return;
    const path = pathThrough(matrices);
    turn = Math.max(turn, path.turn);
    wholes.push({ index, path, was });
  });

  // ── the tables. Between two moments things go straight: what turns gets as many as that takes.
  const rows = movers.reduce((n, { mark }) => n + mark.to - mark.from, 0);
  let count = most;
  while (count * 0.06 < turn && count < 64 && rows * (2 * count + 1) * 72 < ROOM) count *= 2;
  const samples = count + 1;
  const shutter = {
    samples, row: new Int32Array(scene.triMat.length).fill(-1), positions: new Float32Array(rows * samples * 9), normals: new Float32Array(rows * samples * 9),
    cameras, places: new Int32Array(scene.places.length).fill(-1), matrices: null, volumes: [], table: motion.open ? shutterTable(motion.open) : null, rolling: motion.rolling ?? null,
  };
  const matrices = [];
  const [p, q] = [new Vector3(), new Vector3()];
  let row = 0;
  for (const { mark, base, still, shapes, bends, path } of movers) {
    const n = mark.to - mark.from;
    for (let t = 0; t < n; t++) shutter.row[mark.from + t] = row + t;
    const place = scene.triPlace[mark.from];
    const placed = path && place >= 0 && shutter.places[place] < 0;
    if (placed) shutter.places[place] = matrices.length / (samples * 24);
    const home = new Matrix4().copy(mark.matrix).invert();
    for (let s = 0; s < samples; s++) {
      const world = path?.at(s / count);
      if (placed) matrices.push(...rowsOf(world), ...rowsOf(new Matrix4().copy(world).invert()));
      const go = world && new Matrix4().copy(world).multiply(home);
      const tilt = go && new Matrix3().getNormalMatrix(go);
      const x = shapes ? (s / count) * (shapes.length - 1) : 0;
      const i = shapes ? Math.min(shapes.length - 2, Math.floor(x)) : 0;
      const f = x - i;
      const [a0, a1, b0, b1] = [shapes?.[i] ?? base, shapes?.[i + 1] ?? base, bends?.[i] ?? still, bends?.[i + 1] ?? still];
      for (let k = 0; k < n * 9; k += 3) {
        const o = ((row + Math.floor(k / 9)) * samples + s) * 9 + (k % 9);
        p.fromArray(a0, k);
        if (f) p.lerp(q.fromArray(a1, k), f);
        if (go) p.applyMatrix4(go);
        p.toArray(shutter.positions, o);
        p.fromArray(b0, k);
        if (f) p.lerp(q.fromArray(b1, k), f);
        if (tilt) p.applyMatrix3(tilt);
        p.normalize().toArray(shutter.normals, o);
      }
    }
    row += n;
  }
  shutter.matrices = Float32Array.from(matrices);
  for (const { index, path, was } of wholes) {
    const v = scene.volumes[index];
    const along = (inverse) => {
      const into = inverse ? new Matrix4().set(...inverse, 0, 0, 0, 1) : new Matrix4();
      return Float32Array.from(Array.from({ length: samples }, (_, s) => rowsOf(new Matrix4().copy(into).multiply(was).multiply(new Matrix4().copy(path.at(s / count)).invert()))).flat());
    };
    shutter.volumes.push({ index, inverse: along(v.inverse), blur: v.blur ? along(v.blur.inverse) : null });
  }
  if (rows || cameras || wholes.length || scene.moving) scene.shutter = shutter;
  return scene;
}
