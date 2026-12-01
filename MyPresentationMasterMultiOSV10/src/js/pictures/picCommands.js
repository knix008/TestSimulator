// Entry points of the pictures package for commands.js, menus.js and the inspector.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { icon } from '../editor/uiIcons.js';
import * as UI from './picUI.js';
import * as D from './picDialogs.js';
import * as T from './picTools.js';
import { initPicEngine, picturesReady } from './picEngine.js';

export const hasPic = () => UI.hasPic();
export const hasDoc = () => !!store.doc;
export const hasSel = () => !!store.doc && store.selection.length > 0;

export const formatPictureDialog = (tab) => UI.formatPictureDialog(tab);
export const removeBackground = () => D.removeBackgroundDialog();
export const instantAlpha = () => T.startInstantAlpha();
export const setTransparent = () => T.startPickTransparent();
export const cropFill = () => UI.cropFillFit('fill');
export const cropFit = () => UI.cropFillFit('fit');
export const editMask = () => UI.editMask();
export const compress = () => D.compressDialog();
export const changePicture = () => UI.changePicture();
export const resetPicture = (size = false) => UI.resetPicture(size);
export const saveAsPicture = () => D.saveAsPictureDialog();
export const photoAlbum = () => D.photoAlbumDialog();
export const editPhotoAlbum = () => D.photoAlbumDialog({ edit: true });
export const screenshot = () => D.screenshotDialog();
export const screenClip = () => D.screenClipping();

/** Format › Picture and the picture context menu. `item(id)` builds a command row. */
export function pictureMenu(item) {
  return [
    item('picFormat'), { separator: true },
    item('picCorrections'), item('picColor'), item('picArtistic'), item('picTransparency'), { separator: true },
    item('picRemoveBg'), item('picInstantAlpha'), item('picSetTransparent'), { separator: true },
    { label: t('cmd.crop'), icon: icon('crop'), disabled: !hasPic(), submenu: UI.cropMenu() }, item('picEditMask'), item('picFillCrop'), item('picFitCrop'), { separator: true },
    item('picStyles'), { label: t('pic.border'), icon: icon('picBorder'), disabled: !hasPic(), submenu: UI.borderMenu() }, { label: t('pic.effects'), icon: icon('picEffects'), disabled: !hasSel(), submenu: UI.effectsMenu() }, { separator: true },
    item('picCompress'), item('picChange'), item('picReset'), item('picResetSize'), item('picSaveAs'),
  ];
}
export function screenshotMenu(item) { return [item('screenshot'), item('screenClip')]; }

export function initPictures() { UI.initPictures(); initPicEngine(); }
export { picturesReady };
