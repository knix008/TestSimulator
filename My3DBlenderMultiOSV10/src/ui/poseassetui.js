// Pose assets in the asset browser: what can be done with one, and how new ones are made.
import { getOp } from '../core/ops.js';
import { activeObject } from '../core/doc.js';
import { nameOf, t } from './i18n.js';

const CHANGES = { ADJUST: ['Adjust to Selected Bones', '선택한 본에 맞추기'], REPLACE: ['Replace with Selected Bones', '선택한 본으로 바꾸기'], ADD: ['Add Selected Bones', '선택한 본 더하기'], REMOVE: ['Remove Selected Bones', '선택한 본 빼기'] };
const item = (app, id, props, label, icon) => ({ label: label ?? nameOf(getOp(id)), icon: icon ?? getOp(id).icon, op: id, disabled: !app.canRun(id), testid: `${id}${props ? `-${Object.entries(props).filter(([k]) => k !== 'asset').map(([, v]) => v).join('-')}` : ''}`, onClick: () => app.op(id, props) });
const usable = (list) => list.filter((x) => !x?.disabled);

/** Puts a pose asset on the active armature, going to Pose Mode first when it is not there. */
export function applyPose(app, asset, props) {
  if (app.doc.mode === 'OBJECT' && activeObject(app.doc)?.type === 'ARMATURE') app.op('object.mode_set', { mode: 'POSE' });
  if (!app.canRun('poselib.apply_pose_asset')) { app.status(t('Make an armature active to put a pose on it', '포즈를 적용할 아마추어를 활성으로 만드세요'), true); return false; }
  return app.op('poselib.apply_pose_asset', { asset: asset.id, ...props });
}
export function poseAssetItems(app, asset) {
  const of = (id, props, label, icon) => item(app, `poselib.${id}`, { asset: asset.id, ...props }, label, icon);
  return usable([
    ...[[{}, t('Apply', '적용')], [{ flipped: true }, t('Apply Flipped', '뒤집어 적용'), 'flip']].map(([props, label, icon]) => ({ ...of('apply_pose_asset', props, label, icon), disabled: activeObject(app.doc)?.type !== 'ARMATURE', onClick: () => applyPose(app, asset, props) })),
    { label: t('Blend...', '섞기...'), icon: 'pose-blend', testid: 'pose-asset-blend', disabled: !app.canRun('poselib.blend_pose_asset') || !app.blendPose, onClick: () => app.blendPose(asset) }, null,
    of('pose_asset_select_bones', { select: true }), of('pose_asset_select_bones', { select: false }, t('Deselect Bones', '본 선택 해제'), 'select-none'), null,
    ...Object.entries(CHANGES).map(([mode, name]) => of('asset_modify', { mode }, t(...name))), null, of('asset_delete', {}),
  ]);
}
export const posePaste = (app) => ['create_pose_asset', 'copy_as_asset', 'paste_asset', 'restore_previous_action', 'convert_old_poselib'].map((id) => item(app, `poselib.${id}`));
