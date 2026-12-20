// Selection sets: lists of bones kept by name on an armature, to select them again with one click. data.selectionSets: [{ name, bones: [name…], selected }], data.activeSet.
import { selectBone, selectOnly, selectedBones, shownBones } from './bonekit.js';
import { choice, freeName, int } from './opprops.js';

let clipboard = null;
export const setsOf = (arm) => arm.selectionSets ?? [];
export const activeSet = (arm) => setsOf(arm)[arm.activeSet ?? 0] ?? null;
const pickedNames = (arm) => selectedBones(arm, 'POSE').map((i) => arm.bones[i].name);
function addSet(arm, name = 'SelectionSet', bones = []) {
  arm.selectionSets ??= [];
  arm.selectionSets.push({ name: freeName(arm.selectionSets.map((s) => s.name), name), bones: [...bones], selected: false });
  arm.activeSet = arm.selectionSets.length - 1;
}
const tidy = (arm) => { if (!arm.selectionSets?.length) { delete arm.selectionSets; delete arm.activeSet; } else arm.activeSet = Math.max(0, Math.min(arm.selectionSets.length - 1, arm.activeSet ?? 0)); };

export function registerSetOps(register, { inPoseMode, rigOf }) {
  const data = (ctx) => rigOf(ctx).data;
  const some = (ctx) => inPoseMode(ctx) && Boolean(activeSet(data(ctx)));
  const op = (id, en, ko, icon, poll, props, fn, more = {}) => register({ id: `pose.selection_set_${id}`, en, ko, icon, poll, props, ...more, exec: (ctx, p) => (fn(data(ctx), p) === false ? 'CANCELLED' : undefined) });
  op('add', 'Create Selection Set', '선택 세트 만들기', 'add', inPoseMode, [], (arm) => addSet(arm));
  op('add_and_assign', 'Create Selection Set from Bones', '선택한 본으로 선택 세트 만들기', 'collection', inPoseMode, [], (arm) => addSet(arm, 'SelectionSet', pickedNames(arm)));
  op('remove', 'Delete Selection Set', '선택 세트 삭제', 'remove', some, [], (arm) => { arm.selectionSets.splice(arm.activeSet ?? 0, 1); tidy(arm); });
  op('delete_all', 'Delete All Selection Sets', '모든 선택 세트 삭제', 'delete', some, [], (arm) => { arm.selectionSets = []; tidy(arm); });
  op('move', 'Move Selection Set', '선택 세트 이동', 'sort', some, [{ ...choice('direction', 'Move Direction', '이동 방향', 'UP', ['UP', 'DOWN']), hidden: true }], (arm, p) => {
    const at = arm.activeSet ?? 0;
    const to = at + (p.direction === 'UP' ? -1 : 1);
    if (!arm.selectionSets[to]) return false;
    [arm.selectionSets[at], arm.selectionSets[to]] = [arm.selectionSets[to], arm.selectionSets[at]];
    arm.activeSet = to;
    return true;
  });
  op('assign', 'Add Bones to Selection Set', '선택 세트에 본 추가', 'check', inPoseMode, [], (arm) => { if (!activeSet(arm)) addSet(arm); const s = activeSet(arm); s.bones = [...new Set([...s.bones, ...pickedNames(arm)])]; });
  op('unassign', 'Remove Bones from Selection Set', '선택 세트에서 본 빼기', 'clear', some, [], (arm) => { const gone = new Set(pickedNames(arm)); const s = activeSet(arm); s.bones = s.bones.filter((n) => !gone.has(n)); });
  op('remove_bones', 'Remove Bones from All Selection Sets', '모든 선택 세트에서 본 빼기', 'clear', some, [], (arm) => { const gone = new Set(pickedNames(arm)); for (const s of arm.selectionSets) s.bones = s.bones.filter((n) => !gone.has(n)); });
  const bones = (arm, s) => { const names = new Set(s.bones); return shownBones(arm, 'POSE', true).filter((i) => names.has(arm.bones[i].name)); };
  op('select', 'Select Selection Set', '선택 세트 선택', 'select', some, [{ ...int('selection_set_index', 'Selection Set Index', '선택 세트 순서', -1, -1), hidden: true }], (arm, p) => { const s = p.selection_set_index >= 0 ? arm.selectionSets[p.selection_set_index] : activeSet(arm); if (!s) return false; selectOnly(arm, 'POSE', bones(arm, s), true); return true; }, { undo: false });
  op('deselect', 'Deselect Selection Set', '선택 세트 선택 해제', 'select-none', some, [], (arm) => { for (const i of bones(arm, activeSet(arm))) selectBone(arm.bones[i], false); }, { undo: false });
  op('copy', 'Copy Selection Sets', '선택 세트 복사', 'copy', some, [], (arm) => { const list = arm.selectionSets.filter((s) => s.selected); clipboard = structuredClone(list.length ? list : [activeSet(arm)]); }, { undo: false });
  op('paste', 'Paste Selection Sets', '선택 세트 붙여넣기', 'paste', (ctx) => inPoseMode(ctx) && Boolean(clipboard), [], (arm) => { for (const s of clipboard) addSet(arm, s.name, s.bones); });
}
