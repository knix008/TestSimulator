// The operators of Pose Mode. What they do is in poseedit.js; here are their ids, settings and keys.
import { Vector3 } from 'three';
import { BONE_CONSTRAINTS, bonePoseMatrices, createBoneConstraint } from './armature.js';
import { autoHandles } from './anim.js';
import { IK_SETTINGS, addIK, iksOf, setIKs } from './ikchain.js';
import { ROTATION_MODES } from './bonepose.js';
import { activeObject, addObject, evaluatedArmature, getObject, selectedObjects, worldMatrix } from './doc.js';
import { calculateMotionPath } from './scenes.js';
import { activeBone, boneLength, boneVisible, flipSide, mirrorOnto, selectBone, selectOnly, shownBones } from './bonekit.js';
import { jointsInParent, linkedBones, selectMirrored, sideName, stepHierarchy } from './boneedit.js';
import { renameSelected, selectAll } from './armatureops.js';
import {
  GROUP_TYPES, PROPAGATE_MODES, SLIDE_CHANNELS, applyAsRest, applyVisual, boneCurves, clearPose, clearUserTransforms, copyPose, flipQuaternions, groupOf, hasPose, pastePose, picked, propagatePose,
  setRotationMode, slidePose, targetsOf,
} from './poseedit.js';
import { withWords } from './bonewords.js';
import { pathsOfSet } from './keying.js';
import { bool, choice, freeName, int, num } from './opprops.js';
import { registerSetOps } from './bonesets.js';

const rigOf = (ctx) => { const o = activeObject(ctx.doc); return o?.type === 'ARMATURE' ? o : null; };
export const inPoseMode = (ctx) => ctx.doc.mode === 'POSE' && Boolean(rigOf(ctx));
const whole = (ctx) => inPoseMode(ctx) && picked(rigOf(ctx).data).length > 0;
const withActive = (ctx) => inPoseMode(ctx) && activeBone(rigOf(ctx).data, 'POSE') >= 0;

/** The kinds of constraints a bone can be given with a target; inverse kinematics is one of them. */
export const BONE_CONSTRAINT_TYPES = () => ['IK', ...Object.keys(BONE_CONSTRAINTS)];

export function registerPoseOps(add) {
  const kinds = Object.fromEntries([...Object.entries(BONE_CONSTRAINTS).map(([k, c]) => [k, [c.en, c.ko]]), ['IK', ['Inverse Kinematics', '역운동학']]]);
  const register = (op) => add(withWords(op, op.id === 'pose.constraint_add_with_targets' ? kinds : null));
  /** An operator on the posed bones. `fn` gives false or 0 when it did nothing. */
  const op = (id, en, ko, icon, poll, props, fn, more = {}) => register({
    id: `pose.${id}`, en, ko, icon, poll, props, ...more,
    exec: (ctx, p) => { const obj = rigOf(ctx); const r = fn(obj.data, p, ctx, obj); return r === false || r === 0 ? 'CANCELLED' : undefined; },
  });
  const pick = (id, en, ko, icon, props, fn, more = {}) => op(id, en, ko, icon, inPoseMode, props, fn, { undo: false, ...more });
  const mirrored = (arm, list) => { if (arm.poseMirrorX) for (const i of list) mirrorOnto(arm, i); return list.length; };

  // ─────────────── back to rest
  const clearing = (id, en, ko, parts, key) => op(id, en, ko, 'clear', whole, [], (arm) => { const list = picked(arm); for (const i of list) clearPose(arm.bones[i], parts); return mirrored(arm, list); }, { key });
  clearing('loc_clear', 'Clear Pose Location', '포즈 위치 지우기', ['location'], 'Alt+G');
  clearing('rot_clear', 'Clear Pose Rotation', '포즈 회전 지우기', ['rotation'], 'Alt+R');
  clearing('scale_clear', 'Clear Pose Scale', '포즈 크기 지우기', ['scale'], 'Alt+S');
  op('transforms_clear', 'Clear Pose', '포즈 지우기', 'clear', (ctx) => Boolean(rigOf(ctx)), [], (arm) => {
    const some = picked(arm);
    for (const b of some.length ? some.map((i) => arm.bones[i]) : arm.bones) clearPose(b, ['location', 'rotation', 'scale']);
  });
  op('user_transforms_clear', 'Reset Unkeyed Pose', '키 없는 포즈 되돌리기', 'reset', inPoseMode, [bool('only_selected', 'Only Selected', '선택한 것만', true)], (arm, p, ctx) => clearUserTransforms(ctx.doc, arm, p.only_selected ? picked(arm) : arm.bones.map((_, i) => i)));

  // ─────────────── rest and what is seen
  op('armature_apply', 'Apply Pose as Rest Pose', '포즈를 기본 자세로', 'check', inPoseMode, [bool('selected', 'Selected Only', '선택한 것만')], (arm, p, ctx, obj) => { const list = p.selected ? picked(arm) : null; return list && !list.length ? false : applyAsRest(ctx.doc, obj, list); }, { key: 'Ctrl+A' });
  op('visual_transform_apply', 'Apply Visual Transform to Pose', '보이는 트랜스폼을 포즈에 적용', 'eye', whole, [], (arm, p, ctx, obj) => applyVisual(ctx.doc, obj, picked(arm)));

  // ─────────────── copies
  op('copy', 'Copy Pose', '포즈 복사', 'copy', whole, [], (arm) => copyPose(arm), { key: 'Ctrl+C', undo: false });
  op('paste', 'Paste Pose', '포즈 붙여넣기', 'paste', (ctx) => inPoseMode(ctx) && hasPose(), [bool('flipped', 'Flipped on X-Axis', 'X축으로 뒤집기'), bool('selected_mask', 'On Selected Only', '선택한 본에만')], (arm, p) => pastePose(arm, { flipped: p.flipped, onlySelected: p.selected_mask }), { key: 'Ctrl+V' });

  // ─────────────── rotation
  op('rotation_mode_set', 'Set Rotation Mode', '회전 모드 설정', 'rotate', whole, [choice('type', 'Rotation Mode', '회전 모드', 'QUATERNION', ROTATION_MODES)], (arm, p) => { for (const i of picked(arm)) setRotationMode(arm.bones[i], p.type); }, { key: 'Ctrl+R' });
  op('quaternions_flip', 'Flip Quaternions', '쿼터니언 뒤집기', 'flip', whole, [], (arm) => flipQuaternions(arm, picked(arm)));

  // ─────────────── between poses in time
  const SLIDE = [num('factor', 'Factor', '비율', 0.5, 0, 1, 0.05), { ...int('prev_frame', 'Previous Keyframe', '앞 키프레임', 0), soft: [0, 50] }, { ...int('next_frame', 'Next Keyframe', '뒤 키프레임', 0), soft: [0, 50] }, choice('channels', 'Channels', '채널', 'ALL', SLIDE_CHANNELS), choice('axis_lock', 'Axis Lock', '축 잠금', 'FREE', ['FREE', 'X', 'Y', 'Z'])];
  const slide = (id, en, ko, icon, kind, key) => op(id, en, ko, icon, whole, SLIDE, (arm, p, ctx, obj) => { const list = picked(arm); return slidePose(ctx.doc, obj, list, kind, { factor: p.factor, prev: p.prev_frame, next: p.next_frame, channels: p.channels, axis: p.axis_lock }) && mirrored(arm, list); }, { key, slide: kind });
  slide('breakdown', 'Pose Breakdowner', '포즈 중간 자세', 'pose-breakdown', 'BREAKDOWN', 'Shift+E');
  slide('push', 'Push Pose from Breakdown', '중간 자세에서 밀어내기', 'pose-push', 'PUSH');
  slide('relax', 'Relax Pose to Breakdown', '중간 자세로 풀기', 'pose-relax', 'RELAX');
  slide('blend_with_rest', 'Blend Pose with Rest Pose', '기본 자세와 섞기', 'pose-blend', 'REST');
  slide('blend_to_neighbor', 'Blend to Neighbor Pose', '이웃 포즈와 섞기', 'pose-blend', 'NEIGHBOR');
  op('propagate', 'Propagate Pose', '포즈 전파', 'keyframe', whole, [choice('mode', 'Terminate Mode', '끝나는 곳', 'NEXT_KEY', PROPAGATE_MODES), num('end_frame', 'End Frame', '끝 프레임', 250, 0, 1e6, 1)], (arm, p, ctx, obj) => {
    const list = picked(arm);
    const n = propagatePose(ctx.doc, obj, list, p.mode, p.end_frame);
    for (const i of list) for (const c of boneCurves(obj, i)) autoHandles(c.target.anim.fcurves[c.path]);
    return n;
  }, { key: 'Alt+P' });

  // ─────────────── motion paths
  const trace = (ctx, obj, range) => {
    const list = obj.data.bones.flatMap((b, i) => (b.motionPath ? [i] : []));
    for (const i of list) { const old = obj.data.bones[i].motionPath; obj.data.bones[i].motionPath = { ...old, ...calculateMotionPath(ctx.doc, obj, { ...(range ?? { start: old.start, end: old.end }), step: old.step ?? 1, bone: i }) }; }
    return list.length;
  };
  const hasPaths = (ctx) => Boolean(rigOf(ctx)?.data.bones.some((b) => b.motionPath));
  op('paths_update', 'Update Bone Paths', '본 경로 갱신', 'refresh', hasPaths, [], (arm, p, ctx, obj) => trace(ctx, obj, null));
  op('paths_range_update', 'Update Path Range from Scene', '씬에서 경로 범위 갱신', 'clock', hasPaths, [], (arm, p, ctx, obj) => { const [start, end] = ctx.doc.previewRange ?? [ctx.doc.frameStart, ctx.doc.frameEnd]; return trace(ctx, obj, { start, end }); });

  // ─────────────── constraints
  op('constraint_add_with_targets', 'Add Bone Constraint (with Targets)', '목표와 함께 본 컨스트레인트 추가', 'constraint', withActive, [choice('type', 'Type', '종류', 'IK', BONE_CONSTRAINT_TYPES())], (arm, p, ctx, obj) => {
    const { doc } = ctx;
    const index = activeBone(arm, 'POSE');
    const b = arm.bones[index];
    const spec = p.type === 'IK' ? { target: { object: true } } : BONE_CONSTRAINTS[p.type].props;
    const aim = {};
    const kind = spec.target?.object;
    if (kind) {
      // Another selected bone, another object that was selected, or an empty made for it.
      const bone = kind === true || kind === 'ARMATURE' ? picked(arm).find((i) => i !== index) : undefined;
      const others = [...selectedObjects(doc), ...(doc.beforeEdit ?? []).map((id) => getObject(doc, id))].filter((o) => o && o !== obj && (kind === true || o.type === kind));
      if (bone !== undefined) Object.assign(aim, { target: obj.id, subtarget: arm.bones[bone].name });
      else if (others.length) aim.target = others[0].id;
      else if (kind === true) {
        const m = bonePoseMatrices(evaluatedArmature(doc, obj))[index];
        const at = new Vector3(0, p.type === 'IK' ? boneLength(b) : 0, 0).applyMatrix4(m).applyMatrix4(worldMatrix(doc, obj));
        aim.target = addObject(doc, { type: 'EMPTY', name: 'Empty', collection: obj.collection, location: at.toArray(), data: { display: 'PLAIN_AXES', size: 1 } }).id;
      }
    }
    if (p.type === 'IK') { const names = iksOf(b).map((x) => x.name ?? 'IK'); addIK(b, { ...structuredClone(IK_SETTINGS), chain: 0, ...aim, ...(names.length ? { name: freeName(names, 'IK') } : {}) }); return true; }
    const c = { ...createBoneConstraint(p.type), ...aim };
    c.name = freeName((b.constraints ?? []).map((x) => x.name), c.name);
    (b.constraints ??= []).push(c);
    return true;
  }, { key: 'Ctrl+Shift+C' });
  const has = (b) => Boolean(b.constraints?.length || b.ik);
  op('constraints_clear', 'Clear Pose Constraints', '포즈 컨스트레인트 지우기', 'remove', (ctx) => whole(ctx) && picked(rigOf(ctx).data).some((i) => has(rigOf(ctx).data.bones[i])), [], (arm) => { for (const i of picked(arm)) { const b = arm.bones[i]; if (b.constraints) b.constraints = []; setIKs(b, []); } }, { key: 'Ctrl+Alt+C' });
  op('constraints_copy', 'Copy Constraints to Selected Bones', '선택한 본에 컨스트레인트 복사', 'copy', (ctx) => withActive(ctx) && has(rigOf(ctx).data.bones[activeBone(rigOf(ctx).data)]) && picked(rigOf(ctx).data).some((i) => i !== activeBone(rigOf(ctx).data)), [], (arm) => {
    const from = arm.bones[activeBone(arm)];
    for (const i of picked(arm)) {
      const b = arm.bones[i];
      if (b === from) continue;
      b.constraints = structuredClone(from.constraints ?? []);
      setIKs(b, structuredClone(iksOf(from)));
    }
  });

  // ─────────────── names
  op('autoside_names', 'Auto-Name Posed Bones by Axis', '축에 따라 포즈 본 이름 붙이기', 'rename', whole, [choice('axis', 'Axis', '축', 'XAXIS', ['XAXIS', 'YAXIS', 'ZAXIS'])], (arm, p, ctx) => {
    // Which side a bone is on is asked where its parent ends, along the parent's own axes.
    const own = new Map(arm.bones.map((b) => [b, jointsInParent(arm, b)]));
    renameSelected(ctx.doc, arm, 'POSE', (b) => sideName(b.name, p.axis[0], ...own.get(b)));
  });
  op('flip_names', 'Flip Posed Bone Names', '포즈 본 이름 좌우 바꾸기', 'flip', whole, [bool('do_strip_numbers', 'Strip Numbers', '번호 빼기')], (arm, p, ctx) => { renameSelected(ctx.doc, arm, 'POSE', (b) => flipSide(b.name, p.do_strip_numbers)); });

  // ─────────────── hidden ones
  op('hide', 'Hide Posed Bones', '포즈 본 숨기기', 'eye-off', inPoseMode, [bool('unselected', 'Unselected', '선택 안 한 것')], (arm, p) => {
    const list = shownBones(arm, 'POSE').filter((i) => Boolean(arm.bones[i].sel) !== p.unselected);
    for (const i of list) { arm.bones[i].hide = true; selectBone(arm.bones[i], false); }
    return list.length;
  }, { key: 'H' });
  op('reveal', 'Show Hidden Posed Bones', '숨긴 포즈 본 보이기', 'eye', inPoseMode, [bool('select', 'Select', '선택', true)], (arm, p) => {
    const list = arm.bones.filter((b) => b.hide);
    for (const b of list) { b.hide = false; if (!b.hideSelect) selectBone(b, p.select); }
    return list.length;
  }, { key: 'Alt+H' });

  // ─────────────── selecting
  const EXTEND = bool('extend', 'Extend', '확장');
  pick('select_all', 'Select All Posed Bones', '모든 포즈 본 선택', 'select', [{ ...choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT']), hidden: true }], (arm, p) => { selectAll(arm, 'POSE', p.action); }, { key: 'A' });
  pick('select_grouped', 'Select Grouped Bones', '묶음으로 본 선택', 'select-similar', [EXTEND, choice('type', 'Type', '종류', 'COLLECTION', GROUP_TYPES)], (arm, p, ctx, obj) => {
    let keyed = null;
    if (p.type === 'KEYINGSET') {
      keyed = new Set(pathsOfSet(ctx.doc, '').flatMap(({ target, path }) => { const m = /(?:^|^data\.)bones\.(\d+)\./.exec(path); return m && (target === arm || target === obj) ? [Number(m[1])] : []; }));
      if (!keyed.size) return false;
    }
    const before = JSON.stringify(arm.bones.map((b) => Boolean(b.sel)));
    selectOnly(arm, 'POSE', groupOf(arm, p.type, activeBone(arm, 'POSE'), keyed), p.extend || p.type === 'CHILDREN');
    return JSON.stringify(arm.bones.map((b) => Boolean(b.sel))) !== before;
  }, { key: 'Shift+G' });
  pick('select_hierarchy', 'Select Posed Bone Hierarchy', '포즈 본 계층 선택', 'parent', [choice('direction', 'Direction', '방향', 'PARENT', ['PARENT', 'CHILD']), EXTEND], (arm, p) => stepHierarchy(arm, 'POSE', p.direction, p.extend) >= 0);
  const linked = (arm, from) => linkedBones(arm, from, { forks: true, mode: 'POSE' });
  pick('select_linked', 'Select Linked Posed Bones', '이어진 포즈 본 선택', 'link', [], (arm) => { selectOnly(arm, 'POSE', linked(arm, picked(arm)), true); }, { key: 'Ctrl+L' });
  pick('select_linked_pick', 'Select Linked Posed Bones under Pointer', '포인터 아래 이어진 포즈 본 선택', 'link', [EXTEND, { ...int('bone', 'Bone', '본', -1, -1), hidden: true }], (arm, p) => {
    const i = p.bone >= 0 ? p.bone : activeBone(arm, 'POSE');
    if (!arm.bones[i] || !boneVisible(arm, i)) return false;
    const list = linked(arm, [i]);
    // Extending a chain that is selected already lets go of it.
    if (p.extend && list.every((k) => arm.bones[k].sel)) { for (const k of list) selectBone(arm.bones[k], false); return true; }
    selectOnly(arm, 'POSE', list, p.extend);
    arm.active = i;
    return true;
  }, { key: 'L' });
  pick('select_parent', 'Select Parent of Posed Bones', '포즈 본의 부모 선택', 'parent', [], (arm) => {
    const active = activeBone(arm);
    const up = arm.bones[active]?.parent;
    if (up == null || !boneVisible(arm, up) || arm.bones[up].hideSelect) return false;
    selectOnly(arm, 'POSE', [up], true);
    arm.active = up;
    return true;
  }, { key: 'Shift+P' });
  pick('select_mirror', 'Select Mirrored Posed Bones', '대칭 포즈 본 선택', 'symmetry', [bool('only_active', 'Active Only', '활성 본만'), EXTEND], (arm, p) => { selectMirrored(arm, 'POSE', { onlyActive: p.only_active, extend: p.extend }); }, { key: 'Ctrl+Shift+M' });
  pick('select_constraint_target', 'Select Constraint Targets', '컨스트레인트 목표 선택', 'constraint', [], (arm, p, ctx) => {
    const ids = new Set(ctx.doc.objects.filter((o) => o.data === arm).map((o) => o.id));
    const list = picked(arm).flatMap((i) => targetsOf(arm, i, ids));
    selectOnly(arm, 'POSE', list, true);
    return list.length;
  });
  registerSetOps(register, { inPoseMode, rigOf });
}
