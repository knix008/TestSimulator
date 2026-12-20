// Baking what objects and bones do over a range of frames into keys: nla.bake.
import { autoHandles, startCurve } from './anim.js';
import { setIKs } from './ikchain.js';
import { BAG } from './animlink.js';
import { typeOfValue, ui } from './customprops.js';
import { bonePoseMatrices } from './armature.js';
import { evaluatedArmature, rotationFromQuat, selectedObjects, setFrame, worldMatrix } from './doc.js';
import { inPose, partsOf, pickedBones, takenApart, turnKey, visualBone, visualObject } from './keying.js';
import { bool, flags, holds, int } from './opprops.js';

const CHANNELS = ['LOCATION', 'ROTATION', 'SCALE', 'BBONE', 'PROPS'];
const PART = { location: 'LOCATION', rotation: 'ROTATION', quaternion: 'ROTATION', axisAngle: 'ROTATION', scale: 'SCALE' };

/** The turn that is the same as `now`, as near as can be to the one a frame before. */
export function nearTurn(now, before, middle = 1) {
  if (!before) return now;
  const near = (list) => list.map((a, i) => a - Math.round((a - before[i]) / 360) * 360);
  const far = (list) => list.reduce((s, a, i) => s + Math.abs(a - before[i]), 0);
  const [a, b] = [near(now), near(now.map((x, i) => (i === middle ? 180 - x : x + 180)))];
  return far(b) < far(a) - 1e-6 ? b : a;
}
const nearQuat = (q, before) => (before && q.reduce((s, x, i) => s + x * before[i], 0) < 0 ? q.map((x) => -x) : q);

/** Leaves out keys in the middle of a stretch that stays the same. */
export function cleanBaked(keys, within = 1e-4) {
  if (keys.length < 3) return keys;
  const kept = [keys[0]];
  for (let i = 1; i < keys.length - 1; i++) if (Math.abs(keys[i].v - kept.at(-1).v) > within || Math.abs(keys[i + 1].v - keys[i].v) > within) kept.push(keys[i]);
  kept.push(keys.at(-1));
  return kept;
}

/**
 * Plays the frames and writes down every channel: the pieces are { target, path of the holder, read(): { location, rotation, quaternion, scale }, extra paths }.
 * Returns how many curves were made.
 */
export function bakeAnimation(doc, objects, o) {
  const frames = [];
  for (let f = o.start; f <= o.end; f += Math.max(1, o.step)) frames.push(f);
  if (!frames.length) return 0;
  const was = doc.frame;
  const pieces = [];
  const wants = (c) => holds(o.channels, c);
  for (const obj of objects) {
    if (holds(o.types, 'OBJECT')) {
      const quat = obj.rotationMode === 'QUATERNION' && obj.quaternion;
      pieces.push({ target: obj, obj, prefix: '', rotation: quat ? 'quaternion' : 'rotation', extra: wants('PROPS') ? Object.keys(obj.customProps ?? {}).flatMap((k) => partsOf(obj, `customProps.${k}`)) : [], group: 'Action Bake',
        read: () => (o.clearParents ? takenApart(worldless(doc, obj, o.visual), (q) => rotationFromQuat(q, quat ? 'XYZ' : obj.rotationMode)) : o.visual ? visualObject(doc, obj) : basis(obj)) });
    }
    if (holds(o.types, 'POSE') && obj.type === 'ARMATURE') {
      const list = o.onlySelected ? pickedBones(obj) : obj.data.bones.map((_, i) => i);
      const shot = { frame: null };
      const solved = () => { if (shot.frame !== doc.frame) { shot.frame = doc.frame; shot.arm = evaluatedArmature(doc, obj); shot.poses = bonePoseMatrices(shot.arm); } return shot; };
      for (const i of list) {
        const { pose, rotationMode } = obj.data.bones[i];
        const turn = turnKey(rotationMode);
        const prefix = `bones.${i}.pose.`;
        const bendy = wants('BBONE') ? Object.keys(pose).filter((k) => k.startsWith('bbone')).flatMap((k) => partsOf(obj.data, `${prefix}${k}`)) : [];
        const props = wants('PROPS') ? Object.keys(obj.data.bones[i].customProps ?? {}).flatMap((k) => partsOf(obj.data, `bones.${i}.customProps.${k}`)) : [];
        pieces.push({ target: obj.data, obj, bone: i, prefix, rotation: pose[turn] || o.visual ? turn : 'rotation', mode: rotationMode, extra: [...bendy, ...props], read: () => (o.visual ? (({ arm, poses }) => visualBone(arm, i, poses))(solved()) : { location: [...pose.location], rotation: [...pose.rotation], ...(pose[turn] ? { [turn]: [...pose[turn]] } : {}), scale: [...pose.scale] }) });
      }
    }
  }
  if (!pieces.length) return 0;
  const tracks = pieces.map(() => new Map());
  const before = pieces.map(() => ({}));
  const put = (track, path, f, v, interp = 'LINEAR') => { if (!track.has(path)) track.set(path, []); track.get(path).push({ f, v: typeof v === 'boolean' ? Number(v) : v, interp }); };
  for (const f of frames) {
    setFrame(doc, f);
    pieces.forEach((p, n) => {
      const now = p.read();
      now.rotation = nearTurn(now.rotation, before[n].rotation, p.rotation === 'rotation' ? 'XYZ'.indexOf(((p.bone == null ? p.obj.rotationMode : p.mode) ?? 'XYZ')[1]) : 1);
      if (now.quaternion) now.quaternion = nearQuat(now.quaternion, before[n].quaternion);
      before[n] = now;
      for (const name of ['location', p.rotation, 'scale']) if (wants(PART[name])) now[name].forEach((v, k) => put(tracks[n], `${p.prefix}${name}.${k}`, f, v));
      for (const path of p.extra) put(tracks[n], path, f, path.split('.').reduce((v, k) => v?.[k], p.target), between(p.target, path));
    });
  }
  let made = 0;
  for (const target of new Set(pieces.map((p) => p.target))) {
    const anim = (target.anim ??= { fcurves: {}, nla: [] });
    if (!o.useCurrent && !anim.tweak) { for (const f of BAG) delete anim[f]; anim.fcurves = {}; delete anim.action; delete anim.slot; }
    pieces.forEach((p, n) => {
      if (p.target !== target) return;
      for (const [path, baked] of tracks[n]) {
        const have = anim.fcurves[path] ?? [];
        const at = new Set(baked.map((k) => k.f));
        // Only curves made here are cleaned; one that was there keeps every frame written into it.
        const keys = o.clean && !have.length ? cleanBaked(baked) : baked;
        // With the action there was, what it has between the baked frames stays.
        dropCurveExtras(anim, path);
        if (!anim.fcurves[path]) startCurve(anim, path);
        anim.fcurves[path] = autoHandles([...have.filter((k) => !at.has(k.f)), ...keys].sort((a, b) => a.f - b.f));
        if (p.group && !have.length) ((anim.meta ??= {})[path] ??= {}).group = p.group;
        made++;
      }
    });
  }
  for (const p of pieces) {
    if (o.clearConstraints) { if (p.bone == null) p.obj.constraints = []; else { delete p.obj.data.bones[p.bone].constraints; setIKs(p.obj.data.bones[p.bone], []); } }
    if (o.clearParents && p.bone == null) { p.obj.parent = null; for (const k of ['parentInverse', 'parentType', 'parentBone', 'parentVerts']) delete p.obj[k]; }
  }
  setFrame(doc, was);
  return made;
}
/** Own values of a kind that has nothing between its steps are not eased from frame to frame. */
function between(target, path) {
  const m = /^(.*?)customProps\.([^.]+)/.exec(path);
  if (!m) return 'LINEAR';
  const holder = m[1] ? m[1].slice(0, -1).split('.').reduce((v, k) => v?.[k], target) : target;
  const type = typeOfValue(holder.customProps[m[2]], ui(holder, m[2]).type);
  return type.startsWith('FLOAT') ? 'BEZIER' : type.startsWith('BOOL') ? 'CONSTANT' : 'LINEAR';
}
const dropCurveExtras = (anim, path) => { for (const f of ['modifiers', 'extrapolation', 'samples']) if (anim[f]) delete anim[f][path]; };
const basis = (obj) => ({ location: [...obj.location], rotation: [...obj.rotation], scale: [...obj.scale], ...(obj.quaternion ? { quaternion: [...obj.quaternion] } : {}) });
/** Where an object is in the world, with its constraints or without. */
function worldless(doc, obj, visual) {
  if (visual || !obj.constraints?.length) return worldMatrix(doc, obj);
  return worldMatrix(doc, { ...obj, constraints: [] });
}

export function registerBakeOps(register) {
  register({ id: 'nla.bake', en: 'Bake Action', ko: '액션으로 굽기', icon: 'keyframe', poll: (ctx) => ctx.doc.mode === 'POSE' || (ctx.doc.mode === 'OBJECT' && ctx.doc.selected.length > 0),
    props: [
      { ...int('frame_start', 'Start Frame', '시작 프레임', 1, 0, 300000), def: 1 }, int('frame_end', 'End Frame', '끝 프레임', 250, 1, 300000), int('step', 'Frame Step', '프레임 간격', 1, 1, 120),
      bool('only_selected', 'Only Selected Bones', '선택한 본만', true), bool('visual_keying', 'Visual Keying', '보이는 대로 굽기'), bool('clear_constraints', 'Clear Constraints', '컨스트레인트 지우기'), bool('clear_parents', 'Clear Parents', '부모 지우기'),
      bool('use_current_action', 'Overwrite Current Action', '지금 액션에 덮어쓰기'), bool('clean_curves', 'Clean Curves', '커브 정리'),
      flags('bake_types', 'Bake Data', '굽을 데이터', ['POSE'], ['POSE', 'OBJECT']), flags('channel_types', 'Channels', '채널', [...CHANNELS], CHANNELS),
    ],
    exec: ({ doc }, p) => {
      const objects = inPose(doc) ? selectedObjects(doc).filter((o) => o.type === 'ARMATURE').concat(doc.objects.find((o) => o.id === doc.activeId)).filter((o, i, all) => o && all.indexOf(o) === i) : selectedObjects(doc);
      return bakeAnimation(doc, objects, { start: p.frame_start, end: p.frame_end, step: p.step, onlySelected: p.only_selected, visual: p.visual_keying, clearConstraints: p.clear_constraints, clearParents: p.clear_parents, useCurrent: p.use_current_action, clean: p.clean_curves, types: p.bake_types, channels: p.channel_types }) ? undefined : 'CANCELLED';
    } });
}
