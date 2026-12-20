// BVH motion files: a tree of joints with offsets, and for each frame the numbers of their channels. Read as an armature or as empties, written from an armature.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { autoHandles, newFModifier, startCurve } from './anim.js';
import { bonePoseMatrices, createBone, restBoneMatrix, rollFromAxes } from './armature.js';
import { restTurn, rotationKey, turnAs } from './bonepose.js';
import { addObject, evaluatedArmature, rotationFromQuat, setFrame } from './doc.js';
import { nearTurn } from './nlabake.js';
import { bool, choice, int, num } from './opprops.js';

const DEG = Math.PI / 180;
export const BVH_AXES = ['X', 'Y', 'Z', '-X', '-Y', '-Z'];
const EULERS = ['XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX'];
const axisVector = (a) => { const v = [0, 0, 0]; v['XYZ'.indexOf(a.at(-1))] = a.startsWith('-') ? -1 : 1; return new Vector3(...v); };

/** The joints in order, each { name, parent, offset, channels: [[index, kind, axis]], end }, and the frames. */
export function readBVH(text) {
  const words = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
  if (words[0]?.toUpperCase() !== 'HIERARCHY') throw new Error('This is not a BVH file');
  const joints = [];
  const open = [];
  let count = 0;
  let i = 1;
  for (; i < words.length && words[i].toUpperCase() !== 'MOTION'; i++) {
    const line = words[i];
    const [head, ...rest] = line.split(/\s+/);
    const kind = head.toUpperCase();
    if (kind === 'ROOT' || kind === 'JOINT') {
      const parent = open.findLast((x) => typeof x === 'number') ?? null;
      open.push(joints.length);
      joints.push({ name: rest.join(' ').replace(/\{$/, '').trim() || 'Joint', parent, offset: [0, 0, 0], channels: [], end: null });
    } else if (kind === 'END') open.push('end');
    else if (kind === 'OFFSET') {
      const at = rest.slice(0, 3).map(Number);
      const top = open.at(-1);
      if (top === 'end') { const j = joints[open.at(-2)]; if (j) j.end = at; } else if (top != null) joints[top].offset = at;
    } else if (kind === 'CHANNELS') {
      const joint = joints[open.at(-1)];
      for (const c of rest.slice(1, 1 + Number(rest[0]))) { const m = /^([XYZ])(position|rotation)$/i.exec(c); if (m && joint) joint.channels.push([count, m[2].toLowerCase(), 'XYZ'.indexOf(m[1].toUpperCase())]); count++; }
    } else if (line.includes('}')) open.pop();
  }
  if (!joints.length) throw new Error('The BVH file has no joints');
  let frameTime = 1 / 24;
  let wanted = Infinity;
  for (i++; i < words.length; i++) {
    const frames = /^Frames:\s*(\d+)/i.exec(words[i]);
    const time = /^Frame\s*Time:\s*([-+.\deE]+)/i.exec(words[i]);
    if (frames) wanted = Number(frames[1]);
    else if (time) frameTime = Number(time[1]) || frameTime;
    else break;
  }
  const numbers = [];
  for (; i < words.length; i++) for (const w of words[i].split(/\s+/)) numbers.push(Number(w) || 0);
  const total = Math.min(wanted, count ? Math.floor(numbers.length / count) : 0);
  const frames = Array.from({ length: total }, (_, f) => numbers.slice(f * count, (f + 1) * count));
  return { joints, frames, frameTime };
}

/** Where each joint rests: head and tail from the root down, as the offsets say, with a tail for the joints that state none. */
function restJoints(joints, scale) {
  const out = [];
  for (const j of joints) {
    const up = j.parent == null ? [0, 0, 0] : out[j.parent].head;
    out.push({ ...j, offset: j.offset.map((x) => x * scale), head: j.offset.map((x, k) => x * scale + up[k]), children: [], order: j.channels.filter((c) => c[1] === 'rotation').map((c) => 'XYZ'[c[2]]).join('') });
    if (j.parent != null) out[j.parent].children.push(out.length - 1);
  }
  out.forEach((j) => {
    if (j.children.length) {
      const heads = j.children.map((c) => out[c].head);
      j.tail = [0, 1, 2].map((k) => heads.reduce((s, h) => s + h[k], 0) / heads.length);
      if (j.children.length === 1 && !out[j.children[0]].channels.some((c) => c[1] === 'position')) out[j.children[0]].connected = true;
    } else j.tail = (j.end ?? [0, 0, 0]).map((x, k) => x * scale + j.head[k]);
    if (Math.hypot(...j.tail.map((x, k) => x - j.head[k])) < 1e-9) j.tail = [j.head[0], j.head[1] + scale / 10, j.head[2]];
  });
  // Next to nothing long: as long as the bone before it, and in its direction.
  for (const j of out) {
    if (Math.hypot(...j.tail.map((x, k) => x - j.head[k])) >= 0.0011) continue;
    const p = j.parent == null ? null : out[j.parent];
    const way = p ? p.tail.map((x, k) => x - p.head[k]) : [0, 0, 0];
    j.tail = Math.hypot(...way) > 1e-9 ? j.tail.map((x, k) => x + way[k]) : [j.head[0], j.head[1] + 0.1, j.head[2]];
  }
  return out;
}

/** What a joint's channels say at a frame: how far from where it rests, and its turn as a matrix and as angles. */
function jointAt(joint, row, scale) {
  const place = [0, 0, 0];
  const turn = new Quaternion();
  const one = new Quaternion();
  const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
  let placed = false;
  for (const [at, kind, axis] of joint.channels) {
    if (kind === 'position') { place[axis] = row[at] * scale; placed = true; } else turn.multiply(one.setFromAxisAngle(axes[axis], row[at] * DEG));
  }
  return { move: placed ? place.map((x, k) => x - joint.offset[k]) : [0, 0, 0], turn, placed };
}

/** The turn that takes the file's axes to the scene's. */
export function axisMatrix(forward, up) {
  if (forward.at(-1) === up.at(-1)) throw new Error('Forward and up must be different axes');
  const [f, u] = [axisVector(forward), axisVector(up)];
  // Forward becomes +Y, up +Z.
  const r = new Vector3().crossVectors(f, u);
  return new Matrix4().makeBasis(r, f, u).transpose();
}

/** Puts the motion in the scene. Returns the objects made: the armature, or an empty for each joint. */
export function importBVH(doc, text, name = 'Motion', o = {}) {
  const { target = 'ARMATURE', scale = 1, frameStart = 1, fpsScale = false, sceneFps = false, sceneDuration = false, cyclic = false, forward = '-Z', up = 'Y', rotateMode = 'NATIVE' } = o;
  const file = readBVH(text);
  if (sceneFps && file.frameTime > 0) { const fps = 1 / file.frameTime; doc.fps = Math.max(1, Math.abs(fps - Math.round(fps)) < 0.01 ? Math.round(fps) : Math.round(fps * 1000) / 1000); }
  const step = fpsScale ? file.frameTime * (doc.fps || 24) : 1;
  const times = file.frames.map((_, i) => frameStart + i * step);
  if (sceneDuration && times.length) doc.frameEnd = Math.max(doc.frameEnd, Math.ceil(times.at(-1)));
  const joints = restJoints(file.joints, scale);
  const turned = axisMatrix(forward, up);
  const made = target === 'OBJECT' ? asEmpties(doc, joints, file, times, scale, turned) : [asArmature(doc, joints, file, times, scale, turned, name, rotateMode)];
  for (const obj of made) { const { anim } = obj.type === 'ARMATURE' ? obj.data : obj; for (const path of Object.keys(anim?.fcurves ?? {})) startCurve(anim, path); }
  if (cyclic) for (const obj of made) { const anim = (obj.type === 'ARMATURE' ? obj.data : obj).anim; for (const path of Object.keys(anim?.fcurves ?? {})) ((anim.modifiers ??= {})[path] ??= []).push(newFModifier('CYCLES')); }
  setFrame(doc, doc.frame);
  return made;
}
const put = (curves, path, f, v) => { (curves[path] ??= []).push({ f, v, interp: 'LINEAR', handleType: 'AUTO' }); };
const clean = (x) => (Math.abs(x) < 1e-9 ? 0 : x);

function asArmature(doc, joints, file, times, scale, turned, name, rotateMode) {
  const spin = new Matrix4().extractRotation(turned);
  const taken = new Set();
  const bones = joints.map((j) => {
    let free = j.name;
    for (let n = 1; taken.has(free); n++) free = `${j.name}.${String(n).padStart(3, '0')}`;
    taken.add(free);
    const move = (p) => new Vector3(...p).applyMatrix4(turned).toArray().map(clean);
    const bone = createBone(free, move(j.head), move(j.tail), j.parent);
    // The roll is nought in the file's own space, and turns along with everything.
    const x = new Vector3().setFromMatrixColumn(restBoneMatrix({ head: j.head, tail: j.tail, roll: 0, useRoll: true }), 0).applyMatrix4(spin);
    Object.assign(bone, { useRoll: true, roll: rollFromAxes(bone.head, bone.tail, x.toArray()) });
    if (j.connected) bone.connected = true;
    // A joint's own order, unless all of them are to turn one way.
    bone.rotationMode = rotateMode !== 'NATIVE' ? rotateMode : EULERS.includes(j.order) ? j.order : 'XYZ';
    bone.pose[rotationKey(bone)] ??= restTurn(rotationKey(bone));
    return bone;
  });
  const obj = addObject(doc, { type: 'ARMATURE', name, data: { bones } });
  const curves = {};
  joints.forEach((j, i) => {
    if (!j.channels.length) return;
    // The pose is said in the bone's own axes: rest⁻¹ · turn · rest.
    const rest = new Quaternion().setFromRotationMatrix(restBoneMatrix(bones[i]));
    const back = rest.clone().invert();
    const about = new Quaternion().setFromRotationMatrix(spin);
    const aboutBack = about.clone().invert();
    let before = null;
    file.frames.forEach((row, n) => {
      const { move, turn, placed } = jointAt(j, row, scale);
      if (placed) new Vector3(...move).applyQuaternion(about).applyQuaternion(back).toArray().forEach((v, k) => put(curves, `bones.${i}.pose.location.${k}`, times[n], clean(v)));
      if (!j.order) return;
      const q = back.clone().multiply(about).multiply(turn).multiply(aboutBack).multiply(rest);
      before = turnAs(q, bones[i].rotationMode, before);
      before.forEach((v, k) => put(curves, `bones.${i}.pose.${rotationKey(bones[i])}.${k}`, times[n], clean(v)));
    });
  });
  for (const keys of Object.values(curves)) autoHandles(keys);
  const meta = Object.fromEntries(Object.keys(curves).map((p) => [p, { group: bones[Number(p.split('.')[1])].name }]));
  obj.data.anim = { fcurves: curves, nla: [], meta };
  return obj;
}

function asEmpties(doc, joints, file, times, scale, turned) {
  const made = joints.map((j) => addObject(doc, { type: 'EMPTY', name: j.name, data: {} }));
  joints.forEach((j, i) => {
    const obj = made[i];
    obj.rotationMode = EULERS.includes([...j.order].reverse().join('')) ? [...j.order].reverse().join('') : 'XYZ';
    obj.location = [...j.offset];
    if (j.parent != null) obj.parent = made[j.parent].id;
    else { const q = new Quaternion().setFromRotationMatrix(turned); obj.location = new Vector3(...obj.location).applyMatrix4(turned).toArray().map(clean); obj.rotation = rotationFromQuat(q, obj.rotationMode).map(clean); }
    if (!j.channels.length) return;
    const curves = {};
    const about = j.parent == null ? new Quaternion().setFromRotationMatrix(turned) : new Quaternion();
    let before = null;
    file.frames.forEach((row, n) => {
      const { move, turn, placed } = jointAt(j, row, scale);
      if (placed) new Vector3(...move).applyQuaternion(about).toArray().forEach((v, k) => put(curves, `location.${k}`, times[n], clean(obj.location[k] + v)));
      if (!j.order) return;
      before = nearTurn(rotationFromQuat(about.clone().multiply(turn), obj.rotationMode), before, 'XYZ'.indexOf(obj.rotationMode[1]));
      before.forEach((v, k) => put(curves, `rotation.${k}`, times[n], clean(v)));
    });
    for (const keys of Object.values(curves)) autoHandles(keys);
    obj.anim = { fcurves: curves, nla: [] };
  });
  // A joint without children still has a length: an empty at its end.
  joints.forEach((j, i) => { if (!j.children.length) { const end = addObject(doc, { type: 'EMPTY', name: `${j.name}_end`, data: {} }); end.parent = made[i].id; end.location = j.tail.map((x, k) => clean(x - j.head[k])); made.push(end); } });
  return made;
}

/** The armature's motion as a BVH file: rest offsets from the bones, and for each frame how every bone turns against its parent. */
export function exportBVH(doc, obj, o = {}) {
  const { scale = 1, rotateMode = 'NATIVE', rootOnly = false } = o;
  const start = o.frameStart || doc.frameStart;
  const end = Math.max(start, o.frameEnd || doc.frameEnd);
  const order = EULERS.includes(rotateMode) ? rotateMode : 'XYZ';
  const { bones } = obj.data;
  const kids = (p) => bones.map((b, i) => i).filter((i) => (bones[i].parent ?? null) === p);
  const n = (x) => x.toFixed(6);
  const joined = (i) => { const b = bones[i]; const p = b.parent == null ? null : bones[b.parent]; return Boolean(p) && (b.connected ?? Math.hypot(...b.head.map((x, k) => x - p.tail[k])) < 1e-6); };
  const lines = ['HIERARCHY'];
  const list = [];
  const six = (i, root) => root || (!rootOnly && !joined(i));
  const write = (i, depth) => {
    const b = bones[i];
    const root = b.parent == null;
    const t = '\t'.repeat(depth);
    const from = root ? [0, 0, 0] : bones[b.parent].head;
    list.push(i);
    lines.push(`${t}${depth === 0 ? 'ROOT' : 'JOINT'} ${b.name.replace(/\s/g, '_')}`, `${t}{`, `${t}\tOFFSET ${b.head.map((x, k) => n((x - from[k]) * scale)).join(' ')}`,
      `${t}\tCHANNELS ${six(i, root) ? '6 Xposition Yposition Zposition' : '3'} ${[...order].map((a) => `${a}rotation`).join(' ')}`);
    const children = kids(i);
    for (const c of children) write(c, depth + 1);
    if (!children.length) lines.push(`${t}\tEnd Site`, `${t}\t{`, `${t}\t\tOFFSET ${b.tail.map((x, k) => n((x - b.head[k]) * scale)).join(' ')}`, `${t}\t}`);
    lines.push(`${t}}`);
  };
  const roots = kids(null);
  if (roots.length === 1) write(roots[0], 0);
  else {
    // One root only is allowed: more hang on one that does nothing.
    let k = 0;
    while (bones.some((b) => b.name === `__${k}`)) k++;
    lines.push(`ROOT __${k}`, '{', '\tOFFSET 0.0 0.0 0.0', '\tCHANNELS 0');
    for (const r of roots) write(r, 1);
    lines.push('}');
  }
  const rests = bones.map((b) => restBoneMatrix(b).invert());
  const was = doc.frame;
  const rows = [];
  const back = [...order].reverse().join('');
  const turns = new Map();
  for (let f = start; f <= end; f++) {
    setFrame(doc, f);
    const poses = bonePoseMatrices(evaluatedArmature(doc, obj));
    const moved = poses.map((m, i) => m.clone().multiply(rests[i]));
    const row = [];
    for (const i of list) {
      const { parent } = bones[i];
      const local = parent == null ? moved[i] : moved[parent].clone().invert().multiply(moved[i]);
      if (six(i, parent == null)) {
        // Where the head is, counted from the parent's.
        const at = new Vector3(...bones[i].head).applyMatrix4(local);
        if (parent != null) at.sub(new Vector3(...bones[parent].head));
        row.push(...at.toArray().map((x) => n(x * scale)));
      }
      const [q, p, s] = [new Quaternion(), new Vector3(), new Vector3()];
      local.decompose(p, q, s);
      const now = nearTurn(rotationFromQuat(q, back), turns.get(i), 'XYZ'.indexOf(back[1]));
      turns.set(i, now);
      for (const a of order) row.push(n(now['XYZ'.indexOf(a)]));
    }
    rows.push(`${row.join(' ')} `);
  }
  setFrame(doc, was);
  return `${[...lines, 'MOTION', `Frames: ${rows.length}`, `Frame Time: ${n(1 / (doc.fps || 24))}`, ...rows].join('\n')}\n`;
}

const path = { name: 'filepath', en: 'File', ko: '파일', type: 'string', def: '', hidden: true };
const content = { name: 'text', en: 'Text', ko: '내용', type: 'string', def: '', hidden: true };
export const BVH_IMPORT = [path, content, choice('target', 'Target', '대상', 'ARMATURE', ['ARMATURE', 'OBJECT']), num('global_scale', 'Scale', '크기', 1, 0.0001, 1000000, 0.1), int('frame_start', 'Start Frame', '시작 프레임', 1),
  bool('use_fps_scale', 'Scale FPS', '시간을 장면 FPS에 맞추기'), bool('update_scene_fps', 'Update Scene FPS', '장면 FPS를 파일에 맞추기'), bool('update_scene_duration', 'Update Scene Duration', '장면 길이 늘리기'), bool('use_cyclic', 'Loop', '반복'),
  choice('rotate_mode', 'Rotation', '회전', 'NATIVE', ['QUATERNION', 'NATIVE', ...EULERS]), choice('axis_forward', 'Forward Axis', '앞 축', '-Z', BVH_AXES), choice('axis_up', 'Up Axis', '위 축', 'Y', BVH_AXES)];
export const BVH_EXPORT = [path, num('global_scale', 'Scale', '크기', 1, 0.0001, 1000000, 0.1), int('frame_start', 'Start Frame (0 = scene)', '시작 프레임 (0 = 장면)', 0), int('frame_end', 'End Frame (0 = scene)', '끝 프레임 (0 = 장면)', 0), choice('rotate_mode', 'Rotation', '회전', 'NATIVE', ['NATIVE', ...EULERS]), bool('root_transform_only', 'Root Translation Only', '루트만 이동')];
export const importSettings = (p) => ({ target: p.target, scale: p.global_scale, frameStart: p.frame_start, fpsScale: p.use_fps_scale, sceneFps: p.update_scene_fps, sceneDuration: p.update_scene_duration, cyclic: p.use_cyclic, forward: p.axis_forward, up: p.axis_up, rotateMode: p.rotate_mode });
export const exportSettings = (p) => ({ scale: p.global_scale, frameStart: p.frame_start, frameEnd: p.frame_end, rotateMode: p.rotate_mode, rootOnly: p.root_transform_only });
