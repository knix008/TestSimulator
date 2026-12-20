// The operators of Armature Edit Mode. What they do to the bones is in boneedit.js; here are their ids, settings and keys.
import { Matrix4, Vector3 } from 'three';
import { iksOf } from './ikchain.js';
import { activeObject, addObject, uniqueName, worldMatrix } from './doc.js';
import { unlinkTarget } from './animlink.js';
import {
  activeBone, boneVisible, clearSelection, editJoints, flipSide, headOn, moveJoints, namedPlaces, removeBones, renameBones, selectBone, selectOnly, selectedBones, settleRolls, shownBones, syncJoints, tailOn,
} from './bonekit.js';
import {
  ROLL_TYPES, SIMILAR_TYPES, addAtCursor, alignBones, calculateRoll, clearParent, clearRoll, cutLoose, deleteSelected, dissolve, duplicateSelected, extrude, extrudeTo, fillJoints, growSelection, linkedBones, pathBetween,
  selectMirrored, selectSimilar, setParent, sideName, splitOff, stepHierarchy, subdivide, switchDirection, symmetrize,
} from './boneedit.js';
import { withWords } from './bonewords.js';
import { registerCollectionOps } from './bonecollections.js';
import { bool, choice, given, int, num, text, vec } from './opprops.js';

const rigOf = (ctx) => { const o = activeObject(ctx.doc); return o?.type === 'ARMATURE' ? o : null; };
export const inArmatureEdit = (ctx) => ctx.doc.mode === 'EDIT' && Boolean(rigOf(ctx));
const some = (ctx) => inArmatureEdit(ctx) && rigOf(ctx).data.bones.some((b, i) => boneVisible(rigOf(ctx).data, i, 'EDIT') && (headOn(b) || tailOn(b)));
const whole = (ctx) => inArmatureEdit(ctx) && selectedBones(rigOf(ctx).data, 'EDIT').length > 0;
const hasActiveBone = (ctx) => inArmatureEdit(ctx) && activeBone(rigOf(ctx).data, 'EDIT') >= 0;

/** Gives the selected bones names from what they are called now; shared by Edit and Pose Mode. */
export function renameSelected(doc, arm, mode, nameOf) {
  const names = new Map();
  for (const i of selectedBones(arm, mode)) { const name = nameOf(arm.bones[i]); if (name && name !== arm.bones[i].name) names.set(i, name); }
  return names.size ? renameBones(doc, arm, names) : 0;
}
/** Selects all, none, what was not, or whichever of the first two changes something. */
export function selectAll(arm, mode, action) {
  const list = shownBones(arm, mode, true);
  const part = (i) => (mode === 'EDIT' ? headOn(arm.bones[i]) || tailOn(arm.bones[i]) : arm.bones[i].sel);
  const how = action === 'TOGGLE' ? (list.some(part) ? 'DESELECT' : 'SELECT') : action;
  if (how === 'INVERT' && mode === 'EDIT') {
    selectOnly(arm, mode, list.filter((i) => !arm.bones[i].sel));
    return;
  }
  for (const i of list) selectBone(arm.bones[i], how === 'SELECT' || (how === 'INVERT' && !arm.bones[i].sel), mode);
  if (mode === 'EDIT') syncJoints(arm);
}
/** Cuts the selected bones out into an armature of their own; what hung on them hangs on the new one. */
function separate(doc, obj) {
  const arm = obj.data;
  const on = new Set(selectedBones(arm, 'EDIT'));
  if (!on.size) return null;
  cutLoose(arm, on);
  const names = new Set([...on].map((i) => arm.bones[i].name));
  const data = structuredClone(arm);
  const { id: _id, name: _name, parent, data: _data, modifiers: _m, constraints: _c, anim: _a, cache: _k, ...like } = obj;
  const made = addObject(doc, { ...structuredClone(like), parent, name: uniqueName(doc, obj.name), data });
  if (obj.parentInverse) made.parentInverse = [...obj.parentInverse];
  unlinkTarget(data);
  for (const [holder, key] of [...namedPlaces(doc, arm)]) {
    if (!names.has(holder[key]) || Array.isArray(holder)) continue;
    if (key === 'parentBone') holder.parent = made.id; else if (key === 'subtarget' && 'target' in holder) holder.target = made.id; else if (key === 'poleSubtarget') holder.pole = made.id;
  }
  for (const b of data.bones) for (const c of [...(b.constraints ?? []), ...iksOf(b)]) for (const [t, s] of [['target', 'subtarget'], ['pole', 'poleSubtarget']]) if (c[t] === obj.id && names.has(c[s])) c[t] = made.id;
  removeBones(doc, data, data.bones.flatMap((_, i) => (on.has(i) ? [] : [i])));
  removeBones(doc, arm, on);
  clearSelection(data, 'EDIT');
  syncJoints(arm);
  return made;
}

export function registerArmatureOps(add) {
  const register = (op) => add(withWords(op));
  registerCollectionOps(register);
  /** An operator on the bones being edited. `fn` gives false, 0 or a reason when it did nothing. */
  const op = (id, en, ko, icon, poll, props, fn, more = {}) => register({
    id: `armature.${id}`, en, ko, icon, poll, props, ...more,
    exec: (ctx, p) => {
      const obj = rigOf(ctx);
      const arm = settleRolls(obj.data);
      syncJoints(arm);
      const r = fn(arm, p, ctx, obj);
      return r === false || r === 0 || typeof r === 'string' ? 'CANCELLED' : undefined;
    },
  });
  const pick = (id, en, ko, icon, props, fn, more = {}) => op(id, en, ko, icon, inArmatureEdit, props, fn, { undo: false, ...more });
  const inside = (obj, doc) => new Matrix4().copy(worldMatrix(doc, obj)).invert();
  const pointIn = (obj, doc, p) => new Vector3(...p).applyMatrix4(inside(obj, doc)).toArray();
  const wayIn = (obj, doc) => { const m = inside(obj, doc).setPosition(0, 0, 0); return (v) => new Vector3(...v).applyMatrix4(m).toArray(); };
  const wayOut = (obj, doc) => { const m = new Matrix4().copy(worldMatrix(doc, obj)).setPosition(0, 0, 0); return (v) => new Vector3(...v).applyMatrix4(m).toArray(); };

  // ─────────────── new bones
  op('bone_primitive_add', 'Add Bone at Cursor', '커서에 본 추가', 'add', inArmatureEdit, [text('name', 'Name', '이름')], (arm, p, ctx, obj) => {
    const was = arm.bones[arm.active];
    const b = arm.bones[addAtCursor(arm, p.name, pointIn(obj, ctx.doc, ctx.doc.cursor))];
    const up = wayIn(obj, ctx.doc)([0, 0, 1]);
    b.tail = b.head.map((x, k) => x + up[k]);
    // The bone that was active stays so.
    if (was) arm.active = arm.bones.indexOf(was);
  }, { key: 'Shift+A' });
  const MOVE = vec('value', 'Move', '이동');
  const macro = (name, rows) => [given(`ARMATURE_OT_${name}`, null, 'map'), given('TRANSFORM_OT_translate', null, 'map'), ...rows];
  const moved = (p, ctx, obj) => wayIn(obj, ctx.doc)([...(p.TRANSFORM_OT_translate?.value ?? p.value ?? [0, 0, 0])]);
  const grow = (arm, forked, by) => {
    const made = extrude(arm, { forked });
    if (made.length && Math.hypot(...by)) moveJoints(arm, new Map(made.map((i) => [`${i}:tail`, arm.bones[i].tail.map((x, k) => x + by[k])])));
    return made.length;
  };
  op('extrude', 'Extrude Bones', '본 돌출', 'extrude', some, [bool('forked', 'Forked', '양쪽으로')], (arm, p) => grow(arm, p.forked, [0, 0, 0]));
  op('extrude_move', 'Extrude and Move Bones', '본 돌출하여 이동', 'extrude', some, macro('extrude', [MOVE]), (arm, p, ctx, obj) => grow(arm, Boolean(p.ARMATURE_OT_extrude?.forked), moved(p, ctx, obj)), { key: 'E' });
  op('extrude_forked', 'Extrude Bones Forked', '본 양쪽으로 돌출', 'extrude', some, macro('extrude', [MOVE]), (arm, p, ctx, obj) => grow(arm, p.ARMATURE_OT_extrude?.forked ?? true, moved(p, ctx, obj)), { key: 'Shift+E' });
  op('click_extrude', 'Extrude to Cursor', '커서까지 돌출', 'extrude', hasActiveBone, [{ ...vec('location', 'Location', '위치'), def: null, hidden: true }], (arm, p, ctx, obj) => extrudeTo(arm, pointIn(obj, ctx.doc, p.location ?? ctx.doc.cursor)) !== null);
  const FLIP = bool('do_flip_names', 'Flip Names', '이름 좌우 바꾸기');
  op('duplicate', 'Duplicate Bones', '본 복제', 'duplicate', whole, [FLIP], (arm, p) => Boolean(duplicateSelected(arm, p.do_flip_names)));
  op('duplicate_move', 'Duplicate and Move Bones', '본 복제하여 이동', 'duplicate', whole, macro('duplicate', [FLIP, MOVE]), (arm, p, ctx, obj) => {
    if (!duplicateSelected(arm, p.ARMATURE_OT_duplicate?.do_flip_names ?? p.do_flip_names)) return false;
    const by = moved(p, ctx, obj);
    if (Math.hypot(...by)) moveJoints(arm, new Map(editJoints(arm).map((j) => [j.key, j.point.map((x, k) => x + by[k])])));
    return true;
  }, { key: 'Shift+D' });
  op('fill', 'Fill Between Joints', '관절 사이 채우기', 'join', some, [], (arm, p, ctx, obj) => fillJoints(arm, pointIn(obj, ctx.doc, ctx.doc.cursor)) ?? true, { key: 'F' });
  op('subdivide', 'Subdivide Bones', '본 세분화', 'subdivide', whole, [int('number_cuts', 'Number of Cuts', '컷 수', 1, 1, 1000)], (arm, p) => subdivide(arm, Math.max(1, Math.min(1000, p.number_cuts))));
  op('symmetrize', 'Symmetrize Bones', '본 대칭 만들기', 'symmetry', whole, [choice('direction', 'Direction', '방향', 'NEGATIVE_X', ['NEGATIVE_X', 'POSITIVE_X']), bool('copy_bone_colors', 'Bone Colors', '본 색')], (arm, p) => symmetrize(arm, p.direction, p.copy_bone_colors));

  // ─────────────── fewer bones
  op('delete', 'Delete Bones', '본 삭제', 'delete', whole, [given('confirm', true)], (arm, p, ctx) => deleteSelected(ctx.doc, arm), { key: 'X' });
  op('dissolve', 'Dissolve Bones', '본 용해', 'dissolve', some, [], (arm, p, ctx) => dissolve(ctx.doc, arm), { key: 'Ctrl+X' });
  op('split', 'Split Bones', '본 떼기', 'split', whole, [], (arm) => splitOff(arm), { key: 'Y' });
  op('separate', 'Separate Bones', '본 분리', 'separate', whole, [], (arm, p, ctx, obj) => Boolean(separate(ctx.doc, obj)), { key: 'P' });

  // ─────────────── chains, roll and parents
  op('switch_direction', 'Switch Bone Direction', '본 방향 바꾸기', 'flip', whole, [], (arm) => { switchDirection(arm); syncJoints(arm); }, { key: 'Alt+F' });
  op('align', 'Align Bones', '본 정렬', 'align', hasActiveBone, [], (arm) => alignBones(arm), { key: 'Ctrl+Alt+A' });
  op('calculate_roll', 'Recalculate Roll', '롤 다시 계산', 'rotate', whole, [choice('type', 'Type', '종류', 'POS_X', ROLL_TYPES), bool('axis_flip', 'Flip Axis', '축 뒤집기'), bool('axis_only', 'Shortest Rotation', '가장 짧은 회전'), given('view', null, 'any')], (arm, p, ctx, obj) => {
    const turn = (p.view ?? ctx.view?.())?.turn ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
    return calculateRoll(arm, { type: p.type, flip: p.axis_flip, only: p.axis_only, toArm: wayIn(obj, ctx.doc), cursor: pointIn(obj, ctx.doc, ctx.doc.cursor), view: turn.slice(6, 9) });
  }, { key: 'Shift+N' });
  op('roll_clear', 'Clear Roll', '롤 지우기', 'clear', whole, [{ ...num('roll', 'Roll', '롤', 0, -360, 360, 1), radians: true }], (arm, p) => clearRoll(arm, p.roll), { key: 'Alt+R' });
  op('parent_set', 'Make Bone Parent', '본 부모 만들기', 'parent', hasActiveBone, [choice('type', 'Parent Type', '부모 종류', 'CONNECTED', ['CONNECTED', 'OFFSET'])], (arm, p) => setParent(arm, p.type), { key: 'Ctrl+P' });
  op('parent_clear', 'Clear Bone Parent', '본 부모 지우기', 'unlink', whole, [choice('type', 'Clear Type', '지울 것', 'CLEAR', ['CLEAR', 'DISCONNECT'])], (arm, p) => clearParent(arm, p.type), { key: 'Alt+P' });

  // ─────────────── names
  op('autoside_names', 'Auto-Name Bones by Axis', '축에 따라 본 이름 붙이기', 'rename', whole, [choice('type', 'Axis', '축', 'XAXIS', ['XAXIS', 'YAXIS', 'ZAXIS'])], (arm, p, ctx) => { renameSelected(ctx.doc, arm, 'EDIT', (b) => sideName(b.name, p.type[0], b.head, b.tail)); });
  op('flip_names', 'Flip Bone Names', '본 이름 좌우 바꾸기', 'flip', whole, [bool('do_strip_numbers', 'Strip Numbers', '번호 빼기')], (arm, p, ctx) => { renameSelected(ctx.doc, arm, 'EDIT', (b) => flipSide(b.name, p.do_strip_numbers)); });

  // ─────────────── colours
  register({
    id: 'armature.copy_bone_color_to_selected', en: 'Copy Bone Color to Selected', ko: '본 색을 선택한 본에 복사', icon: 'color', props: [choice('bone_type', 'Type', '종류', 'EDIT', ['EDIT', 'POSE'])],
    poll: (ctx) => Boolean(rigOf(ctx)) && ['EDIT', 'POSE'].includes(ctx.doc.mode) && activeBone(rigOf(ctx).data) >= 0,
    exec: (ctx, p) => {
      const arm = rigOf(ctx).data;
      const key = p.bone_type === 'POSE' ? 'poseColor' : 'color';
      const from = arm.bones[activeBone(arm)][key];
      for (const i of selectedBones(arm, ctx.doc.mode)) if (from) arm.bones[i][key] = structuredClone(from); else delete arm.bones[i][key];
    },
  });

  // ─────────────── hidden ones
  op('hide', 'Hide Bones', '본 숨기기', 'eye-off', inArmatureEdit, [bool('unselected', 'Unselected', '선택 안 한 것')], (arm, p) => {
    const list = shownBones(arm, 'EDIT').filter((i) => Boolean(arm.bones[i].sel) !== p.unselected);
    for (const i of list) arm.bones[i].hideEdit = true;
    for (const i of list) selectBone(arm.bones[i], false, 'EDIT');
    syncJoints(arm);
    return list.length;
  }, { key: 'H' });
  op('reveal', 'Show Hidden Bones', '숨긴 본 보이기', 'eye', inArmatureEdit, [bool('select', 'Select', '선택', true)], (arm, p) => {
    const list = arm.bones.flatMap((b, i) => (b.hideEdit ? [i] : []));
    for (const i of list) { delete arm.bones[i].hideEdit; if (p.select && !arm.bones[i].hideSelect) selectBone(arm.bones[i], true, 'EDIT'); }
    syncJoints(arm);
    return list.length;
  }, { key: 'Alt+H' });

  // ─────────────── selecting
  const EXTEND = bool('extend', 'Extend', '확장');
  pick('select_all', 'Select All Bones', '모든 본 선택', 'select', [{ ...choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT']), hidden: true }], (arm, p) => { selectAll(arm, 'EDIT', p.action); }, { key: 'A' });
  pick('select_hierarchy', 'Select Bone Hierarchy', '본 계층 선택', 'parent', [choice('direction', 'Direction', '방향', 'PARENT', ['PARENT', 'CHILD']), EXTEND], (arm, p) => stepHierarchy(arm, 'EDIT', p.direction, p.extend) >= 0);
  pick('select_more', 'Select More Bones', '본 선택 늘리기', 'select-more', [], (arm) => { growSelection(arm, false); }, { key: 'Ctrl+=' });
  pick('select_less', 'Select Less Bones', '본 선택 줄이기', 'select-less', [], (arm) => { growSelection(arm, true); }, { key: 'Ctrl+-' });
  const FORKS = bool('all_forks', 'All Forks', '모든 갈래');
  pick('select_linked', 'Select Linked Bones', '이어진 본 모두 선택', 'link', [FORKS], (arm, p) => { selectOnly(arm, 'EDIT', linkedBones(arm, arm.bones.flatMap((b, i) => (headOn(b) || tailOn(b) ? [i] : [])), { forks: p.all_forks }), true); }, { key: 'Ctrl+L' });
  pick('select_linked_pick', 'Select Linked Bones under Pointer', '포인터 아래 이어진 본 선택', 'link', [bool('deselect', 'Deselect', '선택 해제'), FORKS, { ...int('bone', 'Bone', '본', -1, -1), hidden: true }], (arm, p) => {
    const i = p.bone >= 0 ? p.bone : activeBone(arm, 'EDIT');
    if (!arm.bones[i]) return false;
    const list = linkedBones(arm, [i], { forks: p.all_forks });
    if (p.deselect) { for (const k of list) selectBone(arm.bones[k], false, 'EDIT'); syncJoints(arm); } else { selectOnly(arm, 'EDIT', list, true); arm.active = i; }
    return list.length;
  }, { key: 'L' });
  pick('select_mirror', 'Select Mirrored Bones', '대칭 본 선택', 'symmetry', [bool('only_active', 'Active Only', '활성 본만'), EXTEND], (arm, p) => { selectMirrored(arm, 'EDIT', { onlyActive: p.only_active, extend: p.extend }); }, { key: 'Ctrl+Shift+M' });
  pick('select_similar', 'Select Similar Bones', '비슷한 본 선택', 'select-similar', [choice('type', 'Type', '종류', 'LENGTH', SIMILAR_TYPES), num('threshold', 'Threshold', '한계값', 0.1, 0, 1, 0.05)], (arm, p, ctx, obj) => { selectSimilar(arm, p.type, p.threshold, wayOut(obj, ctx.doc)); }, { key: 'Shift+G' });
  pick('shortest_path_pick', 'Pick Shortest Bone Path', '본까지 최단 경로 선택', 'select-path', [{ ...int('bone', 'Bone', '본', -1, -1), hidden: true }], (arm, p) => {
    const from = activeBone(arm, 'EDIT');
    const list = from >= 0 && arm.bones[p.bone] ? pathBetween(arm, from, p.bone) : null;
    if (!list) return false;
    const shown = new Set(shownBones(arm, 'EDIT', true));
    selectOnly(arm, 'EDIT', list.filter((i) => shown.has(i)), true);
    arm.active = p.bone;
    return true;
  });
}
