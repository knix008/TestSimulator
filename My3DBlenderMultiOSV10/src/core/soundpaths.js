// Where the speakers and the listening camera are from frame to frame, worked out on a copy of the scene so that the scene itself stays at its frame.
import { Quaternion, Vector3 } from 'three';
import { setFrame, worldMatrix } from './doc.js';
import { markerCamera } from './markers.js';
import { copyOf } from './motion.js';

const DATA = ['volume', 'pitch', 'volumeMin', 'volumeMax', 'attenuation', 'distanceMax', 'distanceReference', 'coneAngleInner', 'coneAngleOuter', 'coneVolumeOuter'];
const animated = (x) => Boolean(x?.anim && (x.anim.nla?.some((s) => s.type !== 'SOUND') || Object.keys(x.anim.fcurves ?? {}).length || x.anim.action) || x?.drivers?.length);

/** The thing and everything it hangs on; with `followed` also what its constraints look at. */
function chain(doc, object, followed = false) {
  const out = [];
  if (followed) for (const c of object.constraints ?? []) { const target = doc.objects.find((o) => o.id === c.target); if (target && target !== object) out.push(target); }
  for (let o = object; o && !out.includes(o); o = o.parent && doc.objects.find((x) => x.id === o.parent)) out.push(o);
  return out;
}
const cameras = (doc) => { const ids = new Set([doc.activeCamera, ...(doc.markers ?? []).map((m) => m.camera)]); return doc.objects.filter((o) => ids.has(o.id)); };
/** Whether any of it can be somewhere else at another frame. */
function moving(doc, objects) {
  if ((doc.markers ?? []).some((m) => m.camera)) return true;
  // A constraint or a posed parent follows something, wherever that is; simulated and baked things go their own way.
  return [...objects, ...cameras(doc)].some((object) => animated(object.data) || chain(doc, object).some((o) => animated(o) || o.constraints?.length || o.cache?.transform || (o !== object && (o.type === 'ARMATURE' || animated(o.data) || o.modifiers?.length))));
}

const place = (doc, object) => { const m = worldMatrix(doc, object); const q = new Quaternion(); const at = new Vector3(); m.decompose(at, q, new Vector3()); return { at, q }; };
function look(doc, ids) {
  const camera = doc.objects.find((o) => o.id === doc.activeCamera);
  const speakers = new Map();
  for (const o of doc.objects) if (ids.has(o.id)) speakers.set(o.id, { ...place(doc, o), data: Object.fromEntries(DATA.filter((k) => o.data[k] != null).map((k) => [k, o.data[k]])) });
  return { camera: camera ? place(doc, camera) : null, speakers };
}

/** The curve through four values a frame apart, between the middle two. */
const through = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
function between(list, t) {
  const [a, b, c, d] = list;
  const at = new Vector3(...['x', 'y', 'z'].map((k) => through(a.at[k], b.at[k], c.at[k], d.at[k], t)));
  return { at, q: b.q.clone().slerp(c.q, t) };
}

/**
 * Where things are heard from: { fixed, at(frame, id) } with at() giving { camera: { at, q } | null, speaker: { at, q, data } }, between frames too.
 * `start` is the first frame that counts: before it everything stands where it is then.
 */
export function soundPaths(doc, objects, start) {
  const ids = new Set(objects.map((o) => o.id));
  const fixed = !moving(doc, objects);
  if (fixed) { const now = look(doc, ids); return { fixed, at: (frame, id) => ({ camera: now.camera, speaker: now.speakers.get(id) }) }; }
  let copy = null;
  const frames = new Map();
  const frameAt = (f) => {
    const n = Math.max(start, f);
    if (!frames.has(n)) { copy ??= copyOf({ ...doc, images: [], clips: [], texts: [], materials: [], sequence: null }); setFrame(copy, n); frames.set(n, look(copy, ids)); }
    return frames.get(n);
  };
  return {
    fixed,
    at(frame, id) {
      const low = Math.floor(frame + 1e-9);
      const t = Math.max(0, frame - low);
      const b = frameAt(low);
      const c = t ? frameAt(low + 1) : b;
      const [sb, sc] = [b.speakers.get(id), c.speakers.get(id)];
      if (!t) return { camera: b.camera, speaker: sb };
      const [a, d] = [frameAt(low - 1), frameAt(low + 2)];
      const data = Object.fromEntries(Object.keys(sb.data).map((k) => [k, sb.data[k] + (sc.data[k] - sb.data[k]) * t]));
      // A cut to another camera is a cut, not a flight from one to the other.
      const cut = (doc.markers ?? []).length && markerCamera(doc, low) !== markerCamera(doc, low + 1);
      return { camera: b.camera && c.camera && !cut ? between([a.camera ?? b.camera, b.camera, c.camera, d.camera ?? c.camera], t) : b.camera, speaker: { ...between([a, b, c, d].map((x) => x.speakers.get(id)), t), data } };
    },
  };
}

const fold = (h, x) => (Math.imul(h, 31) + Math.round((Number(x) || 0) * 1000)) | 0;
/** A number that changes with what moves these things, and not with the frame. */
export function pathsKey(doc, objects) {
  let h = 7;
  const still = !moving(doc, objects);
  for (const object of [...objects, ...cameras(doc)]) for (const o of chain(doc, object, true)) for (const part of [o, o.data]) {
    for (const keys of Object.values(part?.anim?.fcurves ?? {})) for (const k of keys) { h = fold(fold(h, k.f), k.v); h = fold(fold(h, k.hl?.[1]), k.hr?.[1]); h = fold(h, (k.interp ?? '').length); }
    if (still && part === o) for (const list of [o.location, o.rotation, o.quaternion]) for (const v of list ?? []) h = fold(h, v);
  }
  for (const m of doc.markers ?? []) if (m.camera) h = fold(fold(h, m.frame), doc.objects.findIndex((o) => o.id === m.camera));
  return h;
}
