// The animations of a glTF file: which actions, tracks or stretches of the scene become one each, and how what they move is written, sampled frame by frame or curve by curve.
import { Matrix4, Quaternion } from 'three';
import { BAG, actionById, idTypeOf, slotBag } from './animlink.js';
import { restBoneMatrix } from './armature.js';
import { setFrame } from './doc.js';
import { STILL, TO_FILE, partsOf } from './gltfskin.js';
import { allStrips, nlaTracks, stripsOn } from './nla.js';

const PLACE = /^(location|rotation|quaternion|scale|deltaLocation|deltaRotation|deltaScale)\b/;
const PATHS = ['translation', 'rotation', 'scale'];
const pick = (bag) => Object.fromEntries(BAG.filter((f) => bag?.[f] !== undefined).map((f) => [f, bag[f]]));
const moving = (bag) => Object.values(bag?.fcurves ?? {}).some((k) => k.length) || Object.keys(bag?.samples ?? {}).length > 0;
/** From the first key to the last of some lists of curves. */
function spanOf(bags) {
  let [from, to] = [Infinity, -Infinity];
  for (const bag of bags) {
    for (const keys of Object.values(bag?.fcurves ?? {})) for (const k of keys) { if (k.f < from) from = k.f; if (k.f > to) to = k.f; }
    for (const s of Object.values(bag?.samples ?? {})) { from = Math.min(from, s.start); to = Math.max(to, s.start + s.values.length - 1); }
  }
  return from <= to ? [from, to] : null;
}

/**
 * What to play: [{ name, parts: [{ obj, sets: [{ target, anim }], range: [from, to], all }] }]. While a part plays, each target has `anim` in place of its own;
 * `all`: whatever the object does is written, not only what its curves move.
 */
export function planClips(world, set) {
  const { stage, objects, shows } = world;
  const clips = new Map();
  const scene = [stage.frameStart ?? 1, stage.frameEnd ?? 250];
  const clip = (key, name) => { if (!clips.has(key)) clips.set(key, { name, parts: [] }); return clips.get(key); };
  const put = (into, obj, target, anim, range, more = {}) => {
    const known = into.parts.find((p) => p.obj === obj && !p.sets.some((s) => s.target === target));
    if (known) { known.sets.push({ target, anim }); known.range = [Math.min(known.range[0], range[0]), Math.max(known.range[1], range[1])]; } else into.parts.push({ obj, sets: [{ target, anim }], range, ...more });
  };
  const targetsOf = (o) => [o, ...(o.data?.anim || (o.data && (o.type === 'ARMATURE' || shows.some((s) => s.obj === o))) ? [o.data] : [])];
  const rangeOf = (action, bag) => (action?.useFrameRange ? [action.frameStart ?? 1, action.frameEnd ?? 250] : spanOf(action?.slots ?? [bag]));
  const mode = set.export_animation_mode;

  if (mode === 'SCENE') {
    for (const obj of objects) clip(set.export_anim_scene_split_object ? obj.id : 'scene', set.export_anim_scene_split_object ? obj.name : stage.scenes?.find((s) => s.id === stage.activeScene)?.name ?? 'Scene').parts.push({ obj, sets: [], range: scene, all: true });
  } else if (mode === 'NLA_TRACKS') {
    for (const obj of objects) for (const target of targetsOf(obj)) {
      if (!target.anim?.nla?.length) continue;
      for (const track of nlaTracks(target.anim)) {
        const strips = stripsOn(target.anim, track).filter((s) => !s.mute);
        if (strips.length) put(clip(track.name, track.name), obj, target, { fcurves: {}, nla: strips, nlaTracks: [{ ...track, mute: false, solo: false }] }, [Math.min(...strips.map((s) => s.start)), Math.max(...strips.map((s) => s.end))], { all: true });
      }
    }
  } else if (mode === 'BROADCAST') {
    for (const action of stage.actions ?? []) for (const obj of objects) for (const target of targetsOf(obj)) {
      const bag = action.slots ? action.slots.find((s) => s.idType === idTypeOf(stage, target)) : action;
      if (!bag || !moving(bag) || (!action.slots && Object.keys(bag.fcurves ?? {}).some((p) => p.startsWith('bones.')) !== (target === obj.data && obj.type === 'ARMATURE'))) continue;
      const range = rangeOf(action, bag);
      if (range) put(clip(action.id, action.name), obj, target, { ...pick(bag), nla: [] }, range);
    }
  } else {
    const merged = mode === 'ACTIVE_ACTIONS';
    const join = set.export_merge_animation;
    const used = new Set();
    const give = (obj, target, action, bag, name, track = null) => {
      if (!moving(bag)) return;
      const range = rangeOf(action, bag);
      if (!range) return;
      if (action) used.add(action.id);
      const base = action ? action.id : `${obj.id}/${name}`;
      const key = merged ? 'merged' : join === 'NONE' ? `${base}/${obj.id}` : join === 'NLA_TRACK' && track ? `track/${track}` : base;
      const into = clip(key, merged ? set.export_nla_strips_merged_animation_name || 'Animation' : join === 'NLA_TRACK' && track ? track : name);
      if (!into.parts.some((p) => p.obj === obj && p.sets.some((s) => s.target === target && s.bag === bag))) { put(into, obj, target, { ...pick(bag), nla: [] }, range); into.parts.at(-1).sets.at(-1).bag = bag; }
    };
    for (const obj of objects) for (const target of targetsOf(obj)) {
      const { anim } = target;
      if (!anim) continue;
      const action = actionById(stage, anim.action);
      give(obj, target, action, action ? slotBag(action, anim.slot) ?? anim : anim, action?.name ?? `${obj.name}Action`);
      if (merged) continue;
      const names = new Map(anim.nla?.length ? nlaTracks(anim).map((t) => [t.id, t.name]) : []);
      for (const strip of allStrips(anim)) {
        if (strip.type && strip.type !== 'CLIP') continue;
        const from = strip.linked ? actionById(stage, strip.source) : null;
        give(obj, target, from, from ? slotBag(from, strip.slot) ?? { fcurves: strip.action, ...strip.bag } : { fcurves: strip.action, ...strip.bag }, from?.name ?? strip.name, names.get(strip.track) ?? null);
      }
    }
    // With one armature alone, the actions nobody plays are taken for its own.
    const rigs = stage.objects.filter((o) => o.type === 'ARMATURE');
    if (!merged && set.export_anim_single_armature && rigs.length === 1 && objects.includes(rigs[0])) {
      const [rig] = rigs;
      const own = new Set(rig.data.bones.map((b) => b.name));
      for (const action of stage.actions ?? []) {
        if (used.has(action.id)) continue;
        const bag = action.slots ? action.slots.find((s) => s.idType === 'ARMATURE') : Object.keys(action.fcurves ?? {}).some((p) => p.startsWith('bones.')) ? action : null;
        if (bag && (!bag.bones || bag.bones.every((n, i) => rig.data.bones[i]?.name === n || own.has(n)))) give(rig, rig.data, action, bag, action.name);
      }
    }
    // What moves without curves of its own: held by constraints or drivers when that is asked for, and bones that reach for something.
    if (!merged) for (const obj of objects) {
      const reaching = obj.type === 'ARMATURE' && obj.data.bones.some((b) => b.ik?.target || b.iks?.length);
      const still = ![...clips.values()].some((c) => c.parts.some((p) => p.obj === obj));
      if (still && (set.export_bake_animation || (reaching && clips.size))) clip(`bake/${obj.id}`, obj.name).parts.push({ obj, sets: [], range: scene, all: true });
    }
  }
  const limit = stage.previewRange?.use ? [stage.previewRange.start, stage.previewRange.end] : scene;
  const out = [...clips.values()];
  if (set.export_frame_range) for (const c of out) for (const p of c.parts) p.range = [Math.max(p.range[0], limit[0]), Math.min(p.range[1], limit[1])];
  return out.map((c) => ({ ...c, parts: c.parts.filter((p) => p.range[0] <= p.range[1]) })).filter((c) => c.parts.length);
}

/** What a target's values were, to be put back. */
const POSES = ['location', 'rotation', 'quaternion', 'scale', 'deltaLocation', 'deltaRotation', 'deltaScale'];
function keep(target) {
  const was = { anim: target.anim, place: Object.fromEntries(POSES.map((k) => [k, target[k] && [...target[k]]])), poses: target.bones?.map((b) => structuredClone(b.pose)), keys: target.shapeKeys?.map((k) => k.value) };
  return () => {
    target.anim = was.anim;
    for (const k of POSES) if (was.place[k]) target[k] = was.place[k];
    was.poses?.forEach((p, i) => { target.bones[i].pose = p; });
    was.keys?.forEach((v, i) => { target.shapeKeys[i].value = v; });
  };
}
const atRest = (pose) => ({ ...pose, location: [0, 0, 0], rotation: [0, 0, 0], quaternion: [1, 0, 0, 0], scale: [1, 1, 1] });

/** Writes the clips as animations. */
export function addTracks(out, clips, world, set) {
  const { stage, rigs, nodeOf, shows, localOf, jointsNow, nodes } = world;
  const { json } = out;
  const fps = stage.fps || 24;
  const inputs = new Map();
  const timeOf = (times) => { const key = times.join(); if (!inputs.has(key)) inputs.set(key, out.accessor(Float32Array.from(times), 'SCALAR', { bounds: true })); return inputs.get(key); };
  // A pose a single action does not key is part of how the thing stands; between several, what one left would go into the next.
  const several = (target) => clips.filter((c) => c.parts.some((p) => p.sets.some((s) => s.target === target))).length > 1;
  for (const clip of clips) {
    const animation = { name: clip.name, channels: [], samplers: [] };
    const taken = new Set();
    const first = Math.min(...clip.parts.map((p) => p.range[0]));
    const shift = set.export_anim_slide_to_zero || (set.export_negative_frame === 'SLIDE' && first < 0) ? first : 0;
    const channel = (node, path, times, values, interpolation, type) => {
      const key = `${node}/${path}`;
      if (taken.has(key) || !times.length) return;
      taken.add(key);
      animation.samplers.push({ input: timeOf(times), output: out.accessor(Float32Array.from(values), type), ...(interpolation === 'LINEAR' ? {} : { interpolation }) });
      const target = set.export_convert_animation_pointer ? { path: 'pointer', extensions: { KHR_animation_pointer: { pointer: `/nodes/${node}/${path}` } } } : { node, path };
      if (set.export_convert_animation_pointer) out.use('KHR_animation_pointer');
      animation.channels.push({ sampler: animation.samplers.length - 1, target });
    };
    for (const part of clip.parts) {
      const { obj } = part;
      const curves = part.sets.map((s) => ({ target: s.target, paths: part.all && s.anim.nla?.length ? null : s.anim }));
      const place = part.all || curves.some((c) => c.target === obj && Object.keys(c.paths?.fcurves ?? {}).concat(Object.keys(c.paths?.samples ?? {})).some((p) => PLACE.test(p)));
      // Without the one above it in the file's tree, whatever hangs on a thing is moved here too.
      const under = []; if (place && set.export_hierarchy_flatten_objs) { const go = (o) => { for (const k of stage.objects) if (k.parent === o.id && world.objects.includes(k) && !under.includes(k)) { under.push(k); go(k); } }; go(obj); }
      const rig = rigs.get(obj.id);
      const poses = rig && (part.all || curves.some((c) => c.target === obj.data) || (rig.gone && place));
      const shown = set.export_morph && set.export_morph_animation ? shows.filter((s) => (part.all ? s.obj === obj : curves.some((c) => c.target === s.obj.data))) : [];
      if (!place && !poses && !shown.length) continue;

      // ── curve by curve, where a file can say the same
      const done = new Set();
      if (!set.export_force_sampling && !part.all) for (const { target, paths: anim } of curves) for (const c of plainCurves(target, anim, { obj, world, shown })) {
        const times = c.times.map((f) => (f - shift) / fps);
        if (times[0] < 0) continue;
        done.add(`${c.node}/${c.path}`);
        channel(c.node, c.path, times, c.values, c.interpolation, c.type);
      }

      // ── frame by frame
      const restore = part.sets.map((s) => keep(s.target));
      for (const { target, anim } of part.sets) {
        target.anim = anim;
        if (set.export_reset_pose_bones && several(target)) target.bones?.forEach((b) => { b.pose = atRest(b.pose); });
        if (set.export_morph_reset_sk_data && several(target)) target.shapeKeys?.forEach((k) => { k.value = 0; });
      }
      const step = Math.max(1, Math.round(set.export_frame_step));
      const [from, to] = [Math.floor(part.range[0] + 1e-6), Math.ceil(part.range[1] - 1e-6)];
      const frames = [];
      for (let f = from; f < to; f += step) frames.push(f);
      frames.push(to);
      const kept = frames.filter((f) => f - shift >= 0);
      const rows = new Map();
      const row = (node, path) => { const key = `${node}/${path}`; if (!rows.has(key)) rows.set(key, { node, path, values: [] }); return rows.get(key).values; };
      const note = (node, matrix) => { if (node == null) return; const p = partsOf(matrix); for (const path of PATHS) if (!done.has(`${node}/${path}`)) row(node, path).push(p[path]); };
      for (const f of kept) {
        setFrame(stage, f);
        if (place && !rig?.gone) note(nodeOf.get(obj.id), localOf(obj));
        for (const k of under) note(nodeOf.get(k.id), localOf(k));
        if (poses) for (const { node, local } of jointsNow(obj)) note(node, local);
        for (const s of shown) if (!done.has(`${s.node}/weights`)) row(s.node, 'weights').push(s.keys.map((i) => s.obj.data.shapeKeys[i].value ?? 0));
      }
      restore.forEach((back) => back());
      const stepping = new Map();
      for (const { target, paths } of curves) {
        const held = stepping.get(target) ?? stepping.set(target, new Map()).get(target);
        for (const [p, keys] of Object.entries(paths?.fcurves ?? {})) { const name = p.startsWith('shapeKeys.') ? 'shapeKeys' : p.slice(0, p.lastIndexOf('.')); held.set(name, (held.get(name) ?? true) && keys.every((k) => k.interp === 'CONSTANT')); }
      }
      const joints = new Map((rig?.list ?? []).map((j) => [j.node, j]));
      for (const { node, path, values } of rows.values()) {
        if (path === 'rotation') for (let i = 1; i < values.length; i++) if (values[i].reduce((s, x, k) => s + x * values[i - 1][k], 0) < 0) values[i] = values[i].map((x) => -x);
        const joint = joints.get(node);
        const rest = path === 'weights' ? nodes[node].weights ?? json.meshes[nodes[node].mesh]?.weights ?? [] : nodes[node][path] ?? STILL[path];
        const way = wayOf(stepping, obj, joint, path, shown.find((s) => s.node === node), set.export_sampling_interpolation_fallback);
        const list = set.export_optimize_animation_size ? thin(values, rest, way, joint || path === 'weights' ? set.export_optimize_animation_keep_anim_armature : set.export_optimize_animation_keep_anim_object) : values.map((_, i) => i);
        channel(node, path, list.map((i) => (kept[i] - shift) / fps), list.flatMap((i) => values[i]), way, { translation: 'VEC3', rotation: 'VEC4', scale: 'VEC3', weights: 'SCALAR' }[path]);
      }
    }
    if (animation.channels.length) json.animations.push(animation);
  }
}

/** Which frames have to be kept: none of a value that never leaves where it rests (unless it is to stay), the ends of one that is still, and no key between two like it. */
function thin(values, rest, way, stay) {
  const same = (a, b, e = 1e-6) => a.every((x, k) => Math.abs(x - (b[k] ?? 0)) <= e);
  const last = values.length - 1;
  if (values.every((v) => same(v, values[0]))) {
    const turned = rest.length === 4 && values[0].length === 4 && same(values[0].map((x) => -x), rest, 1e-5);
    if (!stay && (turned || same(values[0], rest, 1e-5))) return [];
    return last > 0 ? [0, last] : [0];
  }
  return values.map((_, i) => i).filter((i) => i === 0 || i === last || !same(values[i], values[i - 1]) || (way !== 'STEP' && !same(values[i], values[i + 1])));
}

/** How a sampled value goes from one key to the next: in steps when its curves do. */
function wayOf(stepping, obj, joint, path, shown, fallback) {
  const names = shown ? ['shapeKeys'] : { translation: ['location', 'deltaLocation'], rotation: ['rotation', 'quaternion', 'deltaRotation'], scale: ['scale', 'deltaScale'] }[path].map((n) => (joint ? `bones.${joint.at}.pose.${n}` : n));
  const held = stepping.get(shown ? shown.obj.data : joint ? obj.data : obj);
  const found = names.map((n) => held?.get(n)).filter((x) => x !== undefined);
  return found.length ? (found.every(Boolean) ? 'STEP' : 'LINEAR') : fallback;
}

// ─────────────── curves as they are

/** Curves of a target that a file can hold as they are: [{ node, path, times, values, interpolation, type }]. All parts of a value have to be keyed at the same frames in the same way. */
function plainCurves(target, anim, { obj, world, shown }) {
  const out = [];
  const simple = (paths) => paths.every((p) => anim.fcurves?.[p]?.length && !anim.modifiers?.[p]?.length && !anim.meta?.[p]?.mute && !anim.extrapolation?.[p]?.length);
  const gather = (paths, turn, slope = turn) => {
    if (!simple(paths)) return null;
    const lists = paths.map((p) => anim.fcurves[p]);
    const [lead] = lists;
    if (!lists.every((l) => l.length === lead.length && l.every((k, i) => k.f === lead[i].f))) return null;
    const ways = new Set(lists.flatMap((l) => l.slice(0, Math.max(1, l.length - 1)).map((k) => k.interp ?? 'BEZIER')));
    if (ways.size > 1) return null;
    const [way] = ways;
    if (!['CONSTANT', 'LINEAR', 'BEZIER'].includes(way) || (way === 'BEZIER' && lead.length < 2)) return null;
    const times = lead.map((k) => k.f);
    if (way !== 'BEZIER') return { times, values: lead.flatMap((_, i) => turn(lists.map((l) => l[i].v))), interpolation: way === 'CONSTANT' ? 'STEP' : 'LINEAR' };
    // A handle a third of the way says how steep the curve is; another length cannot be said, so those are sampled.
    const fps = world.stage.fps || 24;
    const steep = (k, h, gap) => { if (!h) return null; const [x, y] = [h[0] - k.f, h[1] - k.v]; return Math.abs(Math.abs(x) - gap / 3) < 1e-3 * Math.max(1, gap) ? (y / x) * fps : null; };
    const values = [];
    for (let i = 0; i < lead.length; i++) {
      const [gone, next] = [i ? times[i] - times[i - 1] : 0, i + 1 < times.length ? times[i + 1] - times[i] : 0];
      const a = lists.map((l) => (gone ? steep(l[i], l[i].hl, gone) : 0));
      const b = lists.map((l) => (next ? steep(l[i], l[i].hr, next) : 0));
      if ([...a, ...b].includes(null)) return null;
      values.push(...slope(a), ...turn(lists.map((l) => l[i].v)), ...slope(b));
    }
    return { times, values, interpolation: 'CUBICSPLINE' };
  };
  const push = (node, path, type, got) => { if (got && node != null) out.push({ node, path, type, ...got }); };
  const three = (base) => [0, 1, 2].map((k) => `${base}.${k}`);
  const up = Boolean(world.zUp);
  for (const s of shown) {
    if (s.obj.data !== target) continue;
    const paths = s.keys.map((i) => `shapeKeys.${i}.value`);
    push(s.node, 'weights', 'SCALAR', gather(paths, (v) => v));
  }
  if (target === obj && !obj.constraints?.length && !obj.drivers?.length && !obj.parentType?.startsWith('BONE') && !obj.deltaLocation && !obj.deltaRotation && !obj.deltaScale && obj.type !== 'CAMERA' && obj.type !== 'LIGHT' && !world.shifted && !(obj.parent && obj.parentInverse && new Matrix4().fromArray(obj.parentInverse).elements.some((x, i) => Math.abs(x - (i % 5 ? 0 : 1)) > 1e-9))) {
    const above = obj.parent ? world.objects.find((o) => o.id === obj.parent) : null;
    const node = world.nodeOf.get(obj.id);
    if ((!obj.parent || (above && above.type !== 'CAMERA' && above.type !== 'LIGHT')) && !world.flat) {
      push(node, 'translation', 'VEC3', gather(three('location'), (v) => (up ? v : [v[0], v[2], -v[1]])));
      push(node, 'scale', 'VEC3', gather(three('scale'), (v) => (up ? v : [v[0], v[2], v[1]])));
      if (obj.rotationMode === 'QUATERNION') push(node, 'rotation', 'VEC4', gather([0, 1, 2, 3].map((k) => `quaternion.${k}`), ([w, x, y, z]) => (up ? [x, y, z, w] : [x, z, -y, w])));
    }
  }
  const rig = world.rigs.get(obj.id);
  if (rig && target === obj.data && !obj.data.bones.some((b) => b.constraints?.length || b.ik?.target || b.iks?.length)) for (const j of rig.list) {
    const { bone } = j;
    if (j.parent !== (bone.parent ?? null) || bone.inheritScale || bone.inheritRotation === false || bone.useLocalLocation === false || bone.relativeParent) continue;
    const rest = restBoneMatrix(bone);
    const local = j.parent == null ? rest : restBoneMatrix(obj.data.bones[j.parent]).invert().multiply(rest);
    if (j.parent == null && !up) local.premultiply(TO_FILE);
    const { translation: [tx, ty, tz], rotation } = partsOf(local);
    const q = new Quaternion(...rotation);
    const turned = (v) => { const e = new Matrix4().makeRotationFromQuaternion(q).elements; return [0, 1, 2].map((k) => e[k] * v[0] + e[4 + k] * v[1] + e[8 + k] * v[2]); };
    const base = `bones.${j.at}.pose`;
    push(j.node, 'translation', 'VEC3', gather(three(`${base}.location`), (v) => { const t = turned(v); return [t[0] + tx, t[1] + ty, t[2] + tz]; }, turned));
    push(j.node, 'scale', 'VEC3', gather(three(`${base}.scale`), (v) => v));
    if (bone.rotationMode === 'QUATERNION') push(j.node, 'rotation', 'VEC4', gather([0, 1, 2, 3].map((k) => `${base}.quaternion.${k}`), ([w, x, y, z]) => { const r = q.clone().multiply(new Quaternion(x, y, z, w)); return [r.x, r.y, r.z, r.w]; }));
  }
  return out;
}
