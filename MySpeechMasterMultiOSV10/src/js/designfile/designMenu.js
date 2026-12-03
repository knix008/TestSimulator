// package designfile — menu rows: the Design tab (menu bar › Design) and this package's rows in the
// View, File, Insert, Format and Slide Show menus and the object context menu.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { icon } from '../editor/uiIcons.js';
import { item } from '../editor/commands.js';
import * as D from './designUi.js';
import { bwModeItems } from './viewUi.js';

const SEP = { separator: true };
const sub = (label, ic, items) => ({ label, icon: icon(ic), submenu: items });

/** Design: Themes (all / selected slides), Variants, Colors, Fonts, Effects, Background Styles, theme files, Slide Size. */
export function designMenuItems() {
  const rows = designRows();
  if (store.doc) return rows;
  // no document (start screen): the whole menu, greyed, under a note — not an empty-looking menu
  return [{ label: t('df.noDoc'), icon: icon('info'), disabled: true }, SEP,
    ...rows.map((r) => (r.separator ? r : { label: r.label, icon: r.icon, disabled: true }))];
}
function designRows() {
  return [
    sub(t('df.themes'), 'theme', () => D.themesMenu()),
    sub(t('df.applySelected'), 'dfApplySelected', () => D.themesSelectedMenu()),
    sub(t('df.variants'), 'dfVariants', () => D.variantsMenu()),
    SEP,
    sub(t('df.colors'), 'dfColors', () => D.colorsMenu()),
    sub(t('df.fonts'), 'dfFonts', () => D.fontsMenu()),
    sub(t('df.effects'), 'dfEffects', () => D.effectsMenu()),
    sub(t('df.bgStyles'), 'dfBgStyles', () => D.bgStylesMenu()),
    SEP,
    item('dfCustomizeColors'), item('dfCustomizeFonts'), SEP,
    item('dfSaveTheme'), item('dfBrowseThemes'), item('dfBrowseThemesSelected'), SEP,
    item('slideSize'), item('background'), item('designSuggest'),
  ].filter(Boolean);
}
/** View: colour views, Grid and Guides, Zoom, windows. */
export function dfViewItems() {
  return [
    sub(t('df.colorGray'), 'dfGrayscale', [item('dfColorView'), item('dfGrayscale'), item('dfBlackWhite')]),
    item('dfGridGuides'), item('dfZoomDialog'),
    sub(t('df.window'), 'dfNewWindow', [item('dfNewWindow'), item('dfArrangeAll'), item('dfCascade')]),
  ];
}
/** File › Export rows. */
export function dfFileExportItems() {
  return [
    SEP, item('dfSavePpt'), item('dfExportPdfOptions'), item('dfExportXps'), item('dfExportOxps'), item('dfExportRtf'),
    item('dfExportPicturePptx'), item('dfExportStrict'),
    item('dfExportGif'), item('dfExportTiff'), item('dfExportBmp'), item('dfExportSvg'), item('dfExportEmf'),
  ];
}
export function dfFileItems() { return [item('dfSaveCopy'), item('dfDocOptions')]; }
export function dfInsertItems() { return [item('dfGallery')]; }
export function dfFormatItems() { return [item('dfTitleCaption'), item('dfAdjustImage'), item('dfFormatVideo'), item('dfEditGallery')]; }
export function dfShowItems() { return [item('dfSwapDisplays'), sub(t('df.mediaTools'), 'dfCompress', [item('dfCompressMedia'), item('dfOptimizeMedia'), item('dfSaveMediaAs')])]; }
/** Object context menu rows. */
export function dfElementItems(el) {
  const out = [];
  if (el.type === 'media' && el.kind !== 'audio') out.push(item('dfFormatVideo'));
  if (el.type === 'media') out.push(item('dfSaveMediaAs'));
  if (el.type === 'gallery') out.push(item('dfEditGallery'));
  if (el.type === 'image') out.push(item('dfAdjustImage'), item('dfAutoEnhance'));
  out.push(item('dfTitleCaption'));
  if (store.colorMode) out.push(sub(t(store.colorMode === 'bw' ? 'df.bwSettingBw' : 'df.bwSetting'), store.colorMode === 'bw' ? 'dfBlackWhite' : 'dfGrayscale', () => bwModeItems()));
  out.push(SEP);
  return out;
}
