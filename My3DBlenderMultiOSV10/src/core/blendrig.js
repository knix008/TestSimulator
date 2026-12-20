// What a .blend file says about a rig beyond where its bones are: how bones inherit and bend, their locks, limits, colours, shapes and collections, the
// rotation each is posed in, and the keys of their poses. Bones rest in the same frames here as there, so poses and keys are taken as they stand.
import { BBONE_DEFAULTS, BBONE_POSE } from './bbone.js';
import { listOf } from './blendfile.js';
import { IK_JOINT, IK_SETTINGS } from './ikchain.js';
import { tidy } from './blendsettings.js';

const DEG = 180 / Math.PI;
const MODES = { [-1]: 'AXIS_ANGLE', 0: 'QUATERNION', 1: 'XYZ', 2: 'XZY', 3: 'YXZ', 4: 'YZX', 5: 'ZXY', 6: 'ZYX' };
const SCALES = { 1: 'FIX_SHEAR', 2: 'AVERAGE', 3: 'NONE', 4: 'NONE_LEGACY', 5: 'ALIGNED' };
const DISPLAYS = { 0: 'OCTAHEDRAL', 1: 'STICK', 2: 'BBONE', 3: 'ENVELOPE', 4: 'WIRE' };
const HANDLES = { 0: 'AUTO', 1: 'ABSOLUTE', 2: 'RELATIVE', 3: 'TANGENT' };
const BONE = { hiddenPose: 64, noRotation: 512, hiddenEdit: 1024, multiply: 2048, noDeform: 4096, noScale: 32768, wire: 131072, noCyclic: 262144, noSelect: 2097152, noLocalLocation: 4194304, relative: 8388608 };
/** Bendy numbers by the file's names; the rolls are angles. */
const BENDS = { rollIn: ['roll1', DEG], rollOut: ['roll2', DEG], curveInX: ['curveInX'], curveInZ: ['curveInY'], curveOutX: ['curveOutX'], curveOutZ: ['curveOutY'], easeIn: ['ease1'], easeOut: ['ease2'] };
const three = (n) => [0, 1, 2].map((k) => Boolean(n & (1 << k)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Keeps of `values` what differs from `rest`; null when nothing does. */
const changed = (values, rest) => { const out = Object.entries(values).filter(([k, v]) => v !== undefined && !same(v, rest[k])); return out.length ? Object.fromEntries(out) : null; };

/** A colour of a bone's own, or undefined for the default one. Blender's custom colours are bytes. */
function colorOf(index, custom) {
  if (!index) return undefined;
  if (index > 0) return { palette: `THEME${String(index).padStart(2, '0')}` };
  const tone = (name) => (custom?.small(name) ?? [0, 0, 0]).slice(0, 3).map((x) => tidy(x / 255));
  return { palette: 'CUSTOM', custom: { normal: tone('solid'), select: tone('select'), active: tone('active') } };
}

/** Fills a bone from its record. `nameAt` names the bone at an address. */
export function readBone(b, made, nameAt) {
  const flag = b.get('flag') ?? 0;
  if (flag & 16) made.connected = true;
  if (flag & BONE.hiddenPose) made.hide = true;
  if (flag & BONE.hiddenEdit) made.hideEdit = true;
  if (flag & BONE.noSelect) made.hideSelect = true;
  if (flag & BONE.noDeform) made.deform = false;
  if (flag & BONE.noRotation) made.inheritRotation = false;
  if (flag & BONE.noLocalLocation) made.localLocation = false;
  if (flag & BONE.relative) made.relativeParent = true;
  if (flag & BONE.noCyclic) made.cyclicOffset = false;
  if (flag & BONE.wire) made.showWire = true;
  const scale = b.has('inherit_scale_mode') ? SCALES[b.get('inherit_scale_mode')] : flag & BONE.noScale ? 'NONE_LEGACY' : undefined;
  if (scale) made.inheritScale = scale;
  const display = b.has('drawtype') ? DISPLAYS[b.get('drawtype')] : undefined;
  if (display && b.get('drawtype') !== 255) made.displayType = display;
  const envelope = { head: tidy(b.get('rad_head') ?? 0.1), tail: tidy(b.get('rad_tail') ?? 0.05), distance: tidy(b.get('dist') ?? 0.25), weight: tidy(b.get('weight') ?? 1), multiply: Boolean(flag & BONE.multiply) };
  if (!same(envelope, { head: 0.1, tail: 0.05, distance: 0.25, weight: 1, multiply: false })) { made.envelope = envelope; if (envelope.weight === 1) delete envelope.weight; if (!envelope.multiply) delete envelope.multiply; }
  const color = colorOf(b.sub('color')?.get('palette_index'), b.sub('color')?.sub('custom'));
  if (color) made.color = color;
  const both = (side) => { const v = b.get(side === 'In' ? 'scale_in' : 'scale_out'); if (v) return v.map(tidy); const s = b.get(`scale${side}`); return s ? [tidy(s), 1, tidy(b.get(`scale_${side.toLowerCase()}_y`) || s)] : undefined; };
  const [handle, next, bend] = [b.get('bbone_prev_flag') ?? 0, b.get('bbone_next_flag') ?? 0, b.get('bbone_flag') ?? 0];
  const bendy = changed({
    segments: b.get('segments') ?? 1, mapping: b.get('bbone_mapping_mode') ? 'CURVED' : 'STRAIGHT', x: tidy(b.get('xwidth') ?? 0.1), z: tidy(b.get('zwidth') ?? 0.1),
    handleIn: HANDLES[b.get('bbone_prev_type') ?? 0] ?? 'AUTO', handleOut: HANDLES[b.get('bbone_next_type') ?? 0] ?? 'AUTO', boneIn: nameAt(b.get('bbone_prev')), boneOut: nameAt(b.get('bbone_next')),
    scaleHandleIn: three(handle), easeHandleIn: Boolean(handle & 8), scaleHandleOut: three(next), easeHandleOut: Boolean(next & 8), endRollIn: Boolean(bend & 1), scaleEasing: Boolean(bend & 2),
    ...Object.fromEntries(Object.entries(BENDS).map(([ours, [name, by = 1]]) => [ours, b.get(name) == null ? undefined : tidy(b.get(name) * by)])), scaleIn: both('In'), scaleOut: both('Out'),
  }, BBONE_DEFAULTS);
  if (bendy) made.bbone = bendy;
}

/** What an armature says for all its bones, as settings for its data. `at` finds a bone's index by address; `layers` are the bones' old layer bits. */
export function readArmature(file, arm, bones, at, layers = []) {
  const flag = arm.get('flag') ?? 0;
  const out = changed({
    displayType: DISPLAYS[arm.get('drawtype') ?? 0] ?? 'OCTAHEDRAL', posePosition: flag & 1 ? 'REST' : 'POSE', showAxes: Boolean(flag & 4), showNames: Boolean(flag & 8), relationLine: flag & 32 ? 'HEAD' : 'TAIL', useMirrorX: Boolean(flag & 256),
    showShapes: !(flag & 1024), showColors: file.version < 400 || Boolean(flag & 2048), axesPosition: tidy(arm.get('axes_position') ?? 0),
  }, { displayType: 'OCTAHEDRAL', posePosition: 'POSE', showAxes: false, showNames: false, relationLine: 'TAIL', useMirrorX: false, showShapes: true, showColors: true, axesPosition: 0 }) ?? {};
  const active = at(arm.get('act_bone'));
  if (active >= 0) out.active = active;
  const put = (i, name) => { if (i >= 0) (bones[i].collections ??= []).push(name); };
  if (arm.has('collections')) {
    // Roots first, then the children of each together: a collection says where its own start in this list.
    const list = listOf(file, arm.sub('collections'));
    const parent = list.map(() => null);
    list.forEach((c, i) => { const [first, n] = [c.get('child_index') ?? 0, c.get('child_count') ?? 0]; for (let k = first; k < first + n && k < list.length; k++) if (k !== i) parent[k] = c.get('name'); });
    if (list.length) {
      out.collections = list.map((c, i) => ({ name: c.get('name'), parent: parent[i], visible: Boolean((c.get('flags') ?? 1) & 1), solo: Boolean((c.get('flags') ?? 0) & 16), expanded: Boolean((c.get('flags') ?? 0) & 32) }));
      out.activeCollection = arm.get('active_collection_name') || out.collections[0].name;
      for (const c of list) for (const m of listOf(file, c.sub('bones'))) put(at(m.get('bone')), c.get('name'));
    }
  } else {
    // Before there were collections, bones were on numbered layers. They only matter where more than one is in use.
    const used = [...Array(32).keys()].filter((k) => layers.some((x) => (x >>> k) & 1));
    const shown = arm.get('layer') ?? 1;
    if (used.length > 1) {
      out.collections = used.map((k) => ({ name: `Layer ${k + 1}`, parent: null, visible: Boolean((shown >>> k) & 1), solo: false, expanded: true }));
      out.activeCollection = out.collections[0].name;
      layers.forEach((x, i) => { for (const k of used) if ((x >>> k) & 1) put(i, `Layer ${k + 1}`); });
    }
  }
  return out;
}

/** The pose a rig holds: how each bone turns and by how much, its locks, its joint in a chain, and the object that stands for it. */
export function readPose(file, pose, data, c) {
  const flag = pose.get('flag') ?? 0;
  if (flag & 512) data.poseMirrorX = true;
  if (flag & 1024) data.poseMirrorRelative = true;
  if (flag & 256) data.autoIK = true;
  const channels = listOf(file, pose.sub('chanbase'));
  const named = new Map(channels.map((ch) => [ch.address, ch.get('name')]));
  const groups = listOf(file, pose.sub('agroups'));
  const index = new Map(data.bones.map((b, i) => [b.name, i]));
  for (const ch of channels) {
    const bone = data.bones[index.get(ch.get('name'))];
    if (!bone) continue;
    bone.rotationMode = MODES[ch.get('rotmode') ?? 0] ?? 'QUATERNION';
    bone.pose = { ...bone.pose, location: (ch.get('loc') ?? [0, 0, 0]).map(tidy), scale: (ch.get('size') ?? [1, 1, 1]).map(tidy), rotation: (ch.get('eul') ?? [0, 0, 0]).map((a) => tidy(a * DEG)) };
    if (bone.rotationMode === 'QUATERNION') bone.pose.quaternion = ch.get('quat') ?? [1, 0, 0, 0];
    if (bone.rotationMode === 'AXIS_ANGLE') bone.pose.axisAngle = [tidy((ch.get('rotAngle') ?? 0) * DEG), ...(ch.get('rotAxis') ?? [0, 1, 0]).map(tidy)];
    const bends = changed({ ...Object.fromEntries(Object.entries(BENDS).map(([ours, [name, by = 1]]) => [poseBend(ours), tidy((ch.get(name) ?? 0) * by)])), bboneScaleIn: (ch.get('scale_in') ?? [1, 1, 1]).map(tidy), bboneScaleOut: (ch.get('scale_out') ?? [1, 1, 1]).map(tidy) }, BBONE_POSE);
    if (bends) Object.assign(bone.pose, bends);
    const locks = ch.get('protectflag') ?? 0;
    for (const [name, shift] of [['lockLocation', 0], ['lockRotation', 3], ['lockScale', 6]]) if ((locks >> shift) & 7) bone[name] = three(locks >> shift);
    if (locks & 512) bone.lockRotationW = true;
    if (locks & 1024) bone.lockRotations4d = true;
    const ik = ch.get('ikflag') ?? 0;
    const joint = changed({ lock: three(ik), limit: three(ik >> 3), min: (ch.get('limitmin') ?? [-Math.PI, -Math.PI, -Math.PI]).map((a) => tidy(a * DEG)), max: (ch.get('limitmax') ?? [Math.PI, Math.PI, Math.PI]).map((a) => tidy(a * DEG)), stiffness: (ch.get('stiffness') ?? [0, 0, 0]).map(tidy), stretch: tidy(ch.get('ikstretch') ?? 0) }, IK_JOINT);
    if (joint) bone.ikJoint = { ...structuredClone(IK_JOINT), ...joint };
    const object = c.link(ch.get('custom'));
    const draw = ch.get('drawflag') ?? 0;
    const shape = changed({
      scale: ch.has('custom_scale_xyz') ? ch.get('custom_scale_xyz').map(tidy) : Array(3).fill(tidy(ch.get('custom_scale') || 1)), translation: (ch.get('custom_translation') ?? [0, 0, 0]).map(tidy), rotation: (ch.get('custom_rotation_euler') ?? [0, 0, 0]).map((a) => tidy(a * DEG)),
      useBoneSize: !(draw & 1), override: named.get(ch.get('custom_tx')) ?? '', wireWidth: tidy(ch.get('custom_shape_wire_width') || 1),
    }, { scale: [1, 1, 1], translation: [0, 0, 0], rotation: [0, 0, 0], useBoneSize: true, override: '', wireWidth: 1 });
    if (object) bone.shape = { object, ...shape };
    const group = groups[(ch.get('agrp_index') ?? 0) - 1];
    const color = colorOf(ch.sub('color')?.get('palette_index'), ch.sub('color')?.sub('custom')) ?? (group && !ch.has('color') ? colorOf(group.get('customCol'), group.sub('cs')) : undefined);
    if (color) bone.poseColor = color;
  }
}
const poseBend = (name) => `bbone${name[0].toUpperCase()}${name.slice(1)}`;

/** An inverse kinematics constraint as a bone's own. */
export function readIK(d, con, c) {
  const flag = d.get('flag') ?? 0;
  if (d.get('type')) c.left('IK by distance');
  const ik = {
    ...IK_SETTINGS, target: c.link(d.get('tar')), subtarget: d.get('subtarget') ?? '', pole: c.link(d.get('poletar')), poleSubtarget: d.get('polesubtarget') ?? '', poleAngle: tidy((d.get('poleangle') ?? 0) * DEG),
    chain: Math.max(0, d.get('rootbone') ?? 0), iterations: d.get('iterations') ?? 500, influence: tidy(con.get('enforce') ?? 1), useTail: Boolean(flag & 1), useStretch: Boolean(flag & 16), useLocation: Boolean(flag & 32), useRotation: Boolean(flag & 2), weight: tidy(d.get('weight') ?? 1), orientWeight: tidy(d.get('orientweight') ?? 1),
  };
  if ((con.get('flag') ?? 0) & 512) ik.enabled = false;
  if (con.get('name') && con.get('name') !== 'IK') ik.name = con.get('name');
  return ik;
}

const SPLINE = { 2: 'useChainOffset', 8: 'useEvenDivisions', 32: 'useBulgeMin', 64: 'useBulgeMax', 128: 'useOriginalScale' };
export function readSplineIK(c, d) {
  const flag = d.get('flag') ?? 0;
  for (const [bit, name] of Object.entries(SPLINE)) c[name] = Boolean(flag & bit);
  Object.assign(c, { chain: d.get('chainlen') ?? 2, useCurveRadius: !(flag & 16), yScaleMode: { 0: 'NONE', 1: 'FIT_CURVE', 2: 'BONE_ORIGINAL' }[d.get('yScaleMode') ?? 1] ?? 'FIT_CURVE', xzScaleMode: { 1: 'BONE_ORIGINAL', 2: 'INVERSE_PRESERVE', 3: 'VOLUME_PRESERVE' }[d.get('xzScaleMode') ?? 0] ?? 'NONE' });
  for (const [ours, name] of [['bulge', 'bulge'], ['bulgeMin', 'bulge_min'], ['bulgeMax', 'bulge_max'], ['bulgeSmooth', 'bulge_smooth']]) if (d.get(name) != null) c[ours] = tidy(d.get(name));
}

/** Blender's names of what a bone's pose keeps: [ours, what a value is multiplied by (degrees for a radian), the only number it goes for]. */
export const POSE_FIELDS = {
  location: ['location'], scale: ['scale'], rotation_euler: ['rotation', DEG], rotation_quaternion: ['quaternion'], rotation_axis_angle: ['axisAngle', DEG, 0], bbone_scalein: ['bboneScaleIn'], bbone_scaleout: ['bboneScaleOut'], bbone_curveiny: ['bboneCurveInZ'], bbone_curveouty: ['bboneCurveOutZ'],
  ...Object.fromEntries(Object.keys(BENDS).map((k) => [`bbone_${k.toLowerCase()}`, [poseBend(k), /^roll/.test(k) ? DEG : 1]])),
};
/**
 * Where a curve on a bone goes here: { path, by } with what its values are multiplied by; null when it moves something a bone has no place for.
 * `index` finds a bone by name, `ties` its constraints: a map of their names to paths.
 */
export function boneCurve(curve, index, ties = null) {
  const at = /^pose\.bones\["((?:[^"\\]|\\.)*)"\]\.(.+)$/.exec(curve.path);
  const i = at ? index.get(at[1].replace(/\\(.)/g, '$1')) : undefined;
  if (i === undefined) return null;
  const key = POSE_FIELDS[at[2]];
  if (key) {
    const [name, by = 1, only] = key;
    const row = Array.isArray(BBONE_POSE[name]) || !(name in BBONE_POSE);
    return { path: `bones.${i}.pose.${name}${row ? `.${curve.index}` : ''}`, by: only === undefined || curve.index === only ? by : 1, bone: i };
  }
  const tie = /^constraints\["((?:[^"\\]|\\.)*)"\]\.influence$/.exec(at[2]);
  const to = tie && ties?.get(`${i}/${tie[1]}`);
  return to ? { path: `bones.${i}.${to}.influence`, by: 1, bone: i } : null;
}
/** Keys as this program's, with their handles. */
export const scaledKeys = (keys, by = 1) => keys.map((k) => ({ f: k.f, v: k.v * by, interp: k.interp, hl: [k.hl[0], k.hl[1] * by], hr: [k.hr[0], k.hr[1] * by], handleType: 'FREE' }));

/** An action of poses marked as an asset, as a pose asset's bones: what its curves hold at their first key. */
export function assetPose(curves, bones, valueAt) {
  const index = new Map(bones.map((b, i) => [b.name, i]));
  const frame = Math.min(...curves.flatMap((x) => x.keys.map((k) => k.f)));
  const out = {};
  for (const curve of curves) {
    const to = boneCurve(curve, index);
    if (!to) continue;
    const bone = bones[to.bone];
    const held = out[bone.name] ??= { mode: bone.rotationMode ?? null, pose: { location: [0, 0, 0], scale: [1, 1, 1] } };
    const [name, k] = to.path.split('.').slice(3);
    const value = tidy(valueAt(curve.keys, frame) * to.by);
    if (k === undefined) held.pose[name] = value;
    else (held.pose[name] ??= structuredClone(BBONE_POSE[name] ?? { quaternion: [1, 0, 0, 0], axisAngle: [0, 0, 1, 0], scale: [1, 1, 1] }[name] ?? [0, 0, 0]))[k] = value;
  }
  return out;
}
