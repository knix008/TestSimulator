// The operators of the pose library. Poses are assets like any other: they show in the asset browser, from the file or from the user's library.
import { actionById, addSlot, assignSlot, ensureAction, newAction, slotBag, unlinkTarget } from './animlink.js';
import { evalFCurve, getPath, setPath } from './anim.js';
import { putKey } from './animops.js';
import { activeObject } from './doc.js';
import { bool, choice, freeName, given, num, text } from './opprops.js';
import { withWords } from './bonewords.js';
import { picked } from './poseedit.js';
import { ASSET_CHANGES, blendPoseAsset, bonesOfAsset, changePoseAsset, makePoseAsset, selectAssetBones } from './poseassets.js';

const rigOf = (ctx) => { const o = activeObject(ctx.doc); return o?.type === 'ARMATURE' ? o : null; };
const posing = (ctx) => ctx.doc.mode === 'POSE' && Boolean(rigOf(ctx));
let copied = null;

const poses = (list) => (list ?? []).filter((a) => a.kind === 'POSE');
const inLibrary = (ctx) => poses(ctx.library?.list?.());
export const poseAssets = (ctx) => [...poses(ctx.doc.poseAssets), ...inLibrary(ctx)];
/** The asset an operator is about: the one named, else the one last chosen or made. */
const assetOf = (ctx, p) => { const all = poseAssets(ctx); return p.asset ? all.find((a) => a.id === p.asset || a.name === p.asset) : all.find((a) => a.id === ctx.doc.poseAsset) ?? all.at(-1); };

function keep(ctx, asset, where) {
  asset.name = freeName(poseAssets(ctx).map((a) => a.name), asset.name);
  if (where === 'USER') return ctx.library?.save([...ctx.library.list(), asset]) ? asset : null;
  (ctx.doc.poseAssets ??= []).push(asset);
  ctx.doc.poseAsset = asset.id;
  return asset;
}
/** Writes back an asset that was changed, or takes it away. */
function store(ctx, asset, gone = false) {
  const { doc } = ctx;
  const i = doc.poseAssets?.findIndex((a) => a.id === asset.id) ?? -1;
  if (i >= 0) { if (gone) doc.poseAssets.splice(i, 1); else doc.poseAssets[i] = asset; if (gone && doc.poseAsset === asset.id) delete doc.poseAsset; return true; }
  const list = ctx.library.list();
  return ctx.library.save(gone ? list.filter((a) => a.id !== asset.id) : list.map((a) => (a.id === asset.id ? asset : a)));
}

/** Keys a pose in an action of its own, which the rig plays from now on; what it played before is remembered. */
export function playAsAction(doc, rig, asset) {
  const arm = rig.data;
  if (arm.anim && Object.keys(arm.anim.fcurves ?? {}).length) ensureAction(doc, arm);
  const before = arm.anim?.action ? { action: arm.anim.action, slot: arm.anim.slot ?? null } : null;
  const action = newAction(doc, asset.name);
  assignSlot(doc, arm, action, addSlot(action, arm.name ?? rig.name, 'ARMATURE', { bones: arm.bones.map((b) => b.name) }));
  for (const [i, { pose }] of bonesOfAsset(arm, asset)) for (const [name, value] of Object.entries(pose)) [value].flat().forEach((v, k) => putKey(arm.anim, `bones.${i}.pose.${name}${Array.isArray(value) ? `.${k}` : ''}`, doc.frame, v));
  arm.previousAction = before ?? { action: null };
}

export function registerPoseLibOps(add) {
  const register = (op) => add(withWords(op));
  const op = (id, en, ko, icon, poll, props, fn, more = {}) => register({ id: `poselib.${id}`, en, ko, icon, poll, props, exec: (ctx, p) => (fn(ctx, p) ? undefined : 'CANCELLED'), ...more });
  const some = (ctx) => posing(ctx) && poseAssets(ctx).length > 0;
  const asset = given('asset');
  const flipped = bool('flipped', 'Apply Flipped', '뒤집어 적용');
  const where = choice('asset_library_reference', 'Library', '라이브러리', 'LOCAL', ['LOCAL', 'USER']);

  op('create_pose_asset', 'Create Pose Asset', '포즈 애셋 만들기', 'bookmark', (ctx) => posing(ctx) && picked(rigOf(ctx).data).length > 0,
    [text('pose_name', 'Pose Name', '포즈 이름'), where, text('catalog_path', 'Catalog', '카탈로그'), given('activate_new_action', false)], (ctx, p) => {
      const rig = rigOf(ctx);
      const made = keep(ctx, makePoseAsset(rig.data, p.pose_name.trim() || 'Pose', p.catalog_path.trim()), p.asset_library_reference);
      if (made && p.activate_new_action) playAsAction(ctx.doc, rig, made);
      return made;
    });
  op('restore_previous_action', 'Restore Previous Action', '이전 액션으로 되돌리기', 'undo', (ctx) => posing(ctx) && Boolean(rigOf(ctx).data.previousAction), [], (ctx) => {
    const arm = rigOf(ctx).data;
    const { action: id, slot } = arm.previousAction;
    const action = actionById(ctx.doc, id);
    if (action) assignSlot(ctx.doc, arm, action, slot == null ? null : slotBag(action, slot)); else { unlinkTarget(arm); arm.anim.fcurves = {}; }
    delete arm.previousAction;
    return true;
  });
  op('copy_as_asset', 'Copy Pose as Asset', '포즈를 애셋으로 복사', 'copy', (ctx) => posing(ctx) && picked(rigOf(ctx).data).length > 0, [], (ctx) => { copied = makePoseAsset(rigOf(ctx).data, 'Pose'); return true; }, { undo: false });
  op('paste_asset', 'Paste as New Asset', '새 애셋으로 붙여넣기', 'paste', () => Boolean(copied), [where, text('catalog_path', 'Catalog', '카탈로그')], (ctx, p) => {
    const again = { ...structuredClone(copied), id: `${copied.id}_${poseAssets(ctx).length}` };
    while (poseAssets(ctx).some((a) => a.id === again.id)) again.id += '_';
    if (p.catalog_path.trim()) again.catalog = p.catalog_path.trim();
    return keep(ctx, again, p.asset_library_reference);
  });
  op('apply_pose_asset', 'Apply Pose Asset', '포즈 애셋 적용', 'check', some, [num('blend_factor', 'Blend Factor', '섞기 비율', 1, -1, 1, 0.05), flipped, asset],
    (ctx, p) => { const a = assetOf(ctx, p); return a && blendPoseAsset(rigOf(ctx).data, a, { factor: p.blend_factor, flipped: p.flipped }); });
  op('blend_pose_asset', 'Blend Pose Asset', '포즈 애셋 섞기', 'pose-blend', some, [num('blend_factor', 'Blend Factor', '섞기 비율', 0, -1, 1, 0.05), flipped, asset, given('release_confirm', false)],
    (ctx, p) => { const a = assetOf(ctx, p); return a && blendPoseAsset(rigOf(ctx).data, a, { factor: p.blend_factor, flipped: p.flipped }); });
  op('pose_asset_select_bones', 'Select Bones', '본 선택', 'tool-select', some, [bool('select', 'Select', '선택', true), bool('flipped', 'Flipped', '뒤집기'), asset],
    (ctx, p) => { const a = assetOf(ctx, p); return a && selectAssetBones(rigOf(ctx).data, a, p); }, { undo: false });
  op('asset_modify', 'Modify Pose Asset', '포즈 애셋 고치기', 'pencil', (ctx) => some(ctx) && picked(rigOf(ctx).data).length > 0, [choice('mode', 'Overwrite Mode', '덮어쓰기 방식', 'ADJUST', ASSET_CHANGES), asset], (ctx, p) => {
    const a = assetOf(ctx, p);
    if (!a) return false;
    const now = structuredClone(a);
    return changePoseAsset(rigOf(ctx).data, now, p.mode) && store(ctx, now);
  });
  op('asset_delete', 'Delete Pose Asset', '포즈 애셋 삭제', 'delete', (ctx) => poseAssets(ctx).length > 0, [asset], (ctx, p) => { const a = assetOf(ctx, p); return a && store(ctx, a, true); });
  // The old way to keep poses: an action with a named marker for each.
  const marked = (ctx) => { const a = actionById(ctx.doc, rigOf(ctx)?.data.anim?.action); return a?.markers?.length ? a : null; };
  op('convert_old_poselib', 'Convert Legacy Pose Library', '옛 포즈 라이브러리 변환', 'refresh', (ctx) => posing(ctx) && Boolean(marked(ctx)), [], (ctx) => {
    const { doc } = ctx;
    const arm = rigOf(ctx).data;
    const scratch = structuredClone({ bones: arm.bones });
    const paths = Object.keys(arm.anim.fcurves).filter((path) => /^bones\.\d+\.pose\./.test(path));
    const list = [...new Set(paths.map((path) => Number(path.split('.')[1])))].filter((i) => arm.bones[i]).sort((a, b) => a - b);
    for (const { frame, name } of marked(ctx).markers) {
      for (const path of paths) if (getPath(arm, path) !== undefined || /\.\d$/.test(path)) setPath(scratch, path, evalFCurve(arm.anim, path, frame));
      keep(ctx, makePoseAsset(scratch, name || 'Pose', marked(ctx).name, list), 'LOCAL');
    }
    return list.length;
  });
}
