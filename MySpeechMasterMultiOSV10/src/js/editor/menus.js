// Menu bar (File … Help) and the context menus of each area. Menus are drawn by
// ContextMenu (in the menu overlay window on the desktop, so they can run past the window).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang, L } from '../core/i18n.js';
import { icon, flag } from './uiIcons.js';
import { CUSTOM_ID, customSwatch } from '../shared/customTheme.js';
import { item, run } from './commands.js';
import { LAYOUTS, SLIDE_SIZES } from '../core/model.js';
import { DECK_THEMES } from '../core/deckThemes.js';
import { SHAPES, SHAPE_CATS, shapeIconSvg } from '../render/shapes.js';
import { CHART_FAMILIES, sampleChart } from '../render/charts.js';   // package charts
import { canvas } from './canvas.js';
import * as ops from './ops.js';
import * as files from '../io/files.js';
import { ui } from './ui.js';
import { sessions } from '../core/sessions.js';   // package tabs
import { DIAGRAM_KINDS, diagramDialog } from './insertDialogs.js';
import { spellContextItems } from '../proof/spell.js';   // package proof
import { pictureMenu, screenshotMenu } from '../pictures/picCommands.js';   // package pictures
import { mediaInsertItems, mediaShowItems, mediaElementItems } from '../media/mediaMenus.js';   // package media
import { textFormatMenu, mergeMenu, eyedropperMenu, textElementItems } from './textMenus.js';   // package text
import { actionButtonItems } from './showDialogs.js';   // package show
import { attachmentItems } from '../dnd/attachment.js';   // package dnd
import { layoutMenuItems, masterThemeMenu } from './masterView.js';   // package master
import { linkMenuItems } from '../extras/links.js';   // package extras
import { diagramMenuItems } from '../extras/diagramUi.js';   // package extras
import { drawMenuItems, inkContextItems } from '../draw/drawMenu.js';   // package draw
import { tmSectionMenu, tmStyleMenu, tmDiagramMenu, tmEquationMenu, tmFieldItems, tmElementItems } from '../textmore/tmMenus.js';   // package textmore
import { findElement as findElementTm } from '../core/model.js';   // package textmore
import { recentPinItems } from '../designfile/recentPins.js';   // package designfile
import { designMenuItems, dfViewItems, dfFileExportItems, dfFileItems, dfElementItems, dfShowItems, dfFormatItems, dfInsertItems } from '../designfile/designMenu.js';   // package designfile
import { tableMenuItems, tableContextItems } from '../tables/tableMenu.js';   // package tables
import { addinMenuItems, addinContextItems, isEnabled as onlEnabled } from '../online/addins.js';   // package online
const attachmentMenuItems = (el) => attachmentItems(el, icon);

const SEP = { separator: true };
// ── package collab: File › Info and the Review menu ──
function collabInfoItems() {
  return [item('info'), SEP, item('versionHistory'), item('saveVersion'), SEP,
    { label: t('cmd.protect'), icon: icon('shieldLock'), submenu: [item('encrypt'), item('modifyPassword'), item('markFinal'), item('alwaysReadOnly')] },
    item('inspectDoc'), item('checkCompat'), item('checkDoc'), SEP, item('properties')];
}
function collabReviewItems() {
  return [item('addMemo'), item('showComments'), item('prevComment'), item('nextComment'),
    { label: t('cmd.deleteComments'), icon: icon('commentDelete'), submenu: [item('deleteComment'), item('deleteSlideComments'), item('deleteAllComments')] }, item('showMarkers'), SEP,
    item('compare'), item('acceptAllChanges'), item('rejectAllChanges'), item('endReview'), SEP,
    item('versionHistory'), SEP, item('syncNow'), item('autoSync'), item('share'), SEP, item('checkDoc'), item('inspectDoc')];
}
// ── end collab ──
// ── package proof ──
function proofReviewItems() {
  return [item('spelling'), item('thesaurus'), item('smartLookup'), item('define'),
    { label: t('proof.language'), icon: icon('proofLang'), submenu: [item('proofLanguage'), item('proofLanguageAll'), { separator: true }, item('checkAsYouType'), item('checkGrammar'), item('proofSettings')] },
    { label: t('cmd.translate'), icon: icon('translate'), submenu: [item('translate'), item('translateDeck')] }, item('wordCount'), { separator: true },
    item('accessibility'), item('altText'), item('readingOrder'), { separator: true },
    item('dictate'), item('readAloud'), item('readAloudPane'), item('ttsPlayNotes'), { separator: true }, item('designSuggest'), item('rehearseCoach')];
}
// ── end proof ──
const sub = (label, ic, items) => ({ label, icon: icon(ic), submenu: items });

export function recentItems() {
  const all = settings.get('recent') || [];
  if (!all.length) return [{ label: t('sp.noRecent'), icon: icon('info'), disabled: true }];
  const list = [...all.filter((r) => r.pinned), ...all.filter((r) => !r.pinned)];   // package designfile: pinned files first
  return [
    ...list.slice(0, 12).map((r) => ({ label: `${r.pinned ? '📌 ' : ''}${r.name}`, detail: r.path, icon: icon(r.path?.toLowerCase().endsWith('.pptx') ? 'pptx' : 'document'), action: () => files.openRecent(r),
      remove: { title: t('btn.delete'), action: () => { settings.set('recent', (settings.get('recent') || []).filter((x) => x.path !== r.path)); ContextMenu.refreshSubmenu?.(); } } })),
    SEP, { label: t('df.pinFiles'), icon: icon('dfPin'), submenu: () => recentPinItems() },   // package designfile
    { label: t('cmd.clearRecent'), icon: icon('trash'), action: () => settings.set('recent', (settings.get('recent') || []).filter((x) => x.pinned)) },
  ];
}

export function layoutItems(onPick) {
  if (store.doc?.masters) return layoutMenuItems(onPick);   // package master: the layouts of the slide's master — onPick(layoutId, masterId)
  return LAYOUTS.map((l) => ({ label: L(l), icon: layoutIcon(l.id), checked: store.slide?.layout === l.id, action: () => onPick(l.id) }));
}
// ── package master ──
/** Slide › Slide Master: the commands of the Slide Master view (enabled while it is open). */
export function masterMenuItems() {
  return [item('viewMaster'), item('viewNotesMaster'), item('viewHandoutMaster'), SEP,
    item('masterInsert'), item('layoutInsert'), item('masterDuplicate'), item('masterDelete'), item('masterRename'), item('masterPreserve'), item('masterDeleteUnused'), SEP,
    sub(t('cmd.phInsert'), 'msPlaceholder', [item('phInsert'), item('phObjVert'), item('phBody'), item('phBodyVert'), item('phPic'), item('phChart'), item('phTable'), item('phDiagram'), item('phMedia'), item('phOnline')]),
    item('layoutTitle'), item('layoutFooters'), SEP, item('masterTextStyles'), sub(t('cmd.masterTheme'), 'theme', masterThemeMenu), item('masterBackground'), item('masterHideBg'), SEP, item('headerFooter'), item('masterClose')];
}
// ── end master ──
export function layoutIcon(id) {
  const boxes = { 'title': [[3, 8, 18, 4, 1], [6, 13, 12, 2]], 'title-content': [[3, 3, 18, 3, 1], [3, 8, 18, 12]], 'two-content': [[3, 3, 18, 3, 1], [3, 8, 8.5, 12], [12.5, 8, 8.5, 12]],
    'comparison': [[3, 3, 18, 3, 1], [3, 8, 8.5, 2], [12.5, 8, 8.5, 2], [3, 11, 8.5, 9], [12.5, 11, 8.5, 9]], 'section': [[3, 9, 18, 4, 1], [3, 14, 12, 2]], 'title-only': [[3, 3, 18, 3, 1]], 'blank': [],
    'picture-caption': [[3, 3, 11, 17], [15, 6, 6, 3, 1], [15, 10, 6, 8]], 'quote': [[4, 6, 16, 8, 1], [8, 16, 12, 2]], 'big-number': [[6, 4, 12, 9, 1], [5, 15, 14, 2]], 'agenda': [[3, 3, 18, 3, 1], [5, 8, 14, 12]], 'photo-3': [[3, 3, 18, 3, 1], [3, 8, 5.5, 12], [9.25, 8, 5.5, 12], [15.5, 8, 5.5, 12]] }[id] || [];
  return `<svg viewBox="0 0 24 24"><rect x="1" y="1.5" width="22" height="21" rx="2" fill="#fff" stroke="#64748b"/>${boxes.map(([x, y, w, h, tt]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx=".6" fill="${tt ? '#3b82f6' : '#cbd5e1'}"/>`).join('')}</svg>`;
}

export function shapeMenu() {
  return SHAPE_CATS.map((c) => ({
    label: L(c), icon: shapeIconSvg(SHAPES.find((s) => s.cat === c.id)?.id || 'rect'),
    submenu: SHAPES.filter((s) => s.cat === c.id).map((s) => ({ label: L(s), icon: shapeIconSvg(s.id), action: () => canvas.setTool({ kind: 'shape', shape: s.id }) })),
  })).concat([SEP, item('shapeLibrary'), item('myShapes'), item('saveToMyShapes')]);   // package fillline: shape library, My Shapes
}
/** package charts: chart commands (element context menu, Format › Chart). */
export function chartContextItems() {
  return [item('chartChangeType'), item('chartSelectData'), item('chartEditData'), item('chartSwitchRowCol'), item('chartFilters'), SEP,
    item('chartQuickLayout'), item('chartStyles'), item('chartColors'), item('chartElements'), item('chartFormat'), item('chartReset'), SEP, item('chartSaveTemplate'), item('chartTemplates'), item('chartTemplateOpen'), item('chartTemplateExport')];
}
export function chartMenu() {
  // package charts: Insert Chart… (gallery dialog), then every family with its subtypes
  return [item('chartInsert'), SEP, ...CHART_FAMILIES.map((f) => ({ label: L(f), icon: icon('chart'), submenu: f.types.map((ty) => ({ label: L(ty), icon: icon('chart'), action: () => ops.insertChart(sampleChart(ty.id)) })) }))];
}
export function smartMenu() {
  return DIAGRAM_KINDS.map((k) => ({ label: L(k), icon: icon('diagram'), action: () => diagramDialog(k.id) }));
}
export function deckThemeMenu() {
  return DECK_THEMES.map((th) => ({ label: L(th), icon: `<svg viewBox="0 0 24 24"><rect x="1" y="4" width="22" height="16" rx="2" fill="${th.colors.bg}" stroke="#8888"/><rect x="4" y="8" width="11" height="2.5" fill="${th.colors.title}"/><rect x="4" y="13" width="4" height="3" fill="${th.colors.accent1}"/><rect x="9" y="13" width="4" height="3" fill="${th.colors.accent2}"/><rect x="14" y="13" width="4" height="3" fill="${th.colors.accent3}"/></svg>`, checked: store.doc?.theme.id === th.id, action: () => ops.setDeckTheme(th.id) }));
}
export function uiThemeMenu() {
  const T = window.Themes;
  const col = (kind) => T.ofKind(kind).map((th) => ({ label: T.label(th.id, t), icon: T.swatchSvg(th.id), checked: settings.get('uiTheme') === th.id, action: () => ui.setUiTheme(th.id) }));
  // the user theme and its settings on top (as in MyImageViewer), then dark | light
  return [
    { label: t('theme.system'), icon: icon('monitor'), checked: settings.get('uiTheme') === 'system', action: () => ui.setUiTheme('system') },
    { label: t('theme.custom'), icon: customSwatch(settings.get('customTheme')), checked: settings.get('uiTheme') === CUSTOM_ID, action: () => ui.setUiTheme(CUSTOM_ID) },
    { label: `${t('theme.customSettings')}…`, icon: icon('settings'), action: () => import('./settingsDialog.js').then((m) => m.openSettings('theme')) },
    { separator: true },
    { columns: [{ title: t('set.darkThemes'), items: col('dark') }, { title: t('set.lightThemes'), items: col('light') }] }];
}
export function langMenu() {
  return [
    { label: '한국어', icon: flag('ko'), checked: getLang() === 'ko', action: () => ui.setLanguage('ko') },
    { label: 'English', icon: flag('en'), checked: getLang() === 'en', action: () => ui.setLanguage('en') },
  ];
}

/** View › Document Tabs (package tabs): switch to / close open documents. */
export function tabsMenu() {
  return [item('tabNew'), SEP, item('tabNext'), item('tabPrev'), SEP,
    ...sessions.list.map((s, i) => ({ label: `${i + 1}. ${sessions.titleOf(s, t('untitled'))}${s.dirty ? ' ●' : ''}`, icon: icon('tabGo'), checked: s.active, action: () => import('./docTabs.js').then((m) => m.selectTab(s)) })),
    SEP, item('tabClose'), item('tabCloseOthers'), item('tabCloseRight'), item('tabCloseAll'), SEP, item('tabDuplicate'), item('tabCopyPath'), item('tabReveal')];
}

// Menus that live under menu bar › Advanced instead of on the bar (user rule 2026-12-03: the bar was
// getting too long). Each keeps its id, items and Alt letter; Advanced lists them as submenus.
export const ADVANCED_MENUS = ['arrange', 'slide', 'animation', 'show', 'review', 'developer'];

/** Every menu, the ones under Advanced included (Alt letters, commands that look a menu up by id). */
export function allMenuDefs() {
  return [
    { id: 'file', label: 'menu.file', icon: 'document', items: () => [
      item('new'), item('newFromTemplate'), item('newFromOutline'), item('open'), sub(t('cmd.openRecent'), 'recent', recentItems), SEP,
      item('save'), item('saveAs'), item('saveAsFormat'), ...dfFileItems(), item('library'), item('saveToDb'), item('share'), SEP,   // dfFileItems: package designfile (Save a Copy, options)
      sub(t('cmd.import'), 'download', [item('importPptx'), item('importImages'), item('importOutline'), item('insertFromOutline')]),
      sub(t('cmd.export'), 'export', [item('exportDoc'), item('exportDocHtml'), item('exportDocWord'), item('exportDocPdf'), item('exportDocMarkdown'), SEP, item('exportPdf'), item('exportPptx'), item('exportPptxProtected'), item('exportPpsx'), item('exportPotx'), item('exportOdp'), item('exportPng'), item('exportJpg'), item('exportHtml'), item('exportMovie'), item('ttsExportMovie'), item('exportGif'), item('exportImageSeq'), item('exportOutline'), SEP, item('exportHandouts'), item('packagePresentation'), ...dfFileExportItems()]),   // handouts, package: package extras; .ppt / PDF options / XPS / RTF / picture & strict PPTX / image formats: package designfile
      item('print'), SEP, item('recover'), sub(t('cmd.info'), 'info', collabInfoItems), item('properties'), item('close'), item('tabCloseAll'), SEP, item('exit'),
    ] },
    { id: 'edit', label: 'menu.edit', icon: 'pen', items: () => [
      item('undo', { label: `${t('cmd.undo')} ${store.history.undoLabel()}`.trim() }), item('redo'), SEP,
      item('cut'), item('copy'), item('paste'), item('pasteSpecial'), item('pasteTextOnly'), item('copyStyle'), item('pasteStyle'), item('duplicate'), item('delete'), SEP,   // Paste Special: package textmore
      item('selectAll'), item('find'), item('replace'), item('commandSearch'), SEP, item('settings'),
    ] },
    { id: 'view', label: 'menu.view', icon: 'eye', items: () => [
      item('viewNormal'), item('viewOutline'), item('viewSorter'), item('viewNotes'), item('viewMaster'), item('viewNotesMaster'), item('viewHandoutMaster'), item('readingView'), SEP,
      item('rulers'), item('grid'), item('guides'), item('snap'), item('smartGuides'), sub(t('cmd.guides'), 'guides', [item('addGuideV'), item('addGuideH'), item('clearGuides')]), SEP,
      item('zoomIn'), item('zoomOut'), item('zoomFit'), item('zoom100'), ...dfViewItems(), SEP,   // dfViewItems: package designfile
      item('checkAsYouType'), item('checkGrammar'), SEP,   // package proof
      item('panelLeft'), item('panelBottom'), item('panelRight'), item('selectionPane'), SEP,
      sub(t('tabs.menu'), 'tabs', tabsMenu), SEP,
      sub(t('cmd.uiTheme'), 'theme', uiThemeMenu), sub(t('cmd.language'), 'translate', langMenu),
    ] },
    // Insert, by kind (user rule 2026-12-04: a short top level; every command is still here, one level down)
    { id: 'insert', label: 'menu.insert', icon: 'plus', items: () => [
      sub(t('cmd.newSlide'), 'newSlide', () => [...layoutItems((l, m) => ops.addSlide(l, { master: m })), SEP, item('reuseSlides'), item('duplicateSlide')]), SEP,   // Reuse Slides: package textmore
      sub(t('mg.text'), 'textBox', () => [item('textBox'), item('artText'), SEP, item('date'), item('slideNumber'), ...tmFieldItems(item), item('headerFooter')]),   // fields: package textmore
      sub(t('mg.shapesLines'), 'shape', () => [sub(t('cmd.shape'), 'shape', shapeMenu), sub(t('cmd.line'), 'line', [item('line'), item('arrow'), item('doubleArrow'), item('elbow'), item('curved')]), item('pen')]),
      sub(t('mg.pictures'), 'image', () => [item('image'), ...(onlEnabled('onlinePictures') ? [item('onlinePictures'), item('stockImages')] : []), SEP, item('icon'), item('imageLibrary'), sub(t('pic.screenshot'), 'picScreenshot', () => screenshotMenu(item)), SEP, item('photoAlbum'), item('editPhotoAlbum'), ...dfInsertItems()]),   // dfInsertItems: package designfile (Image Gallery)
      sub(t('menu.table'), 'table', () => [item('table'), item('tblDrawTable'), item('tblSheet'), item('tblPasteTable')]),   // package tables
      sub(t('cmd.chart'), 'chart', chartMenu),
      sub(t('cmd.diagram'), 'diagram', () => [...smartMenu(), SEP, item('convertToDiagram'), item('diagramToText'), item('diagramToShapes')]),
      sub(t('mg.media'), 'video', () => mediaInsertItems()), SEP,
      sub(t('mg.links'), 'link', () => [item('link'), SEP, sub(t('cmd.zoom'), 'zoomSlide', [item('zoomSummary'), item('zoomSection'), item('zoomSlide')]), sub(t('cmd.actionButton'), 'action', actionButtonItems), item('actionSettings')]),   // package show
      sub(t('mg.math'), 'equation', () => [item('equation'), item('inlineEquation'), item('inkEquation'), SEP, item('symbol')]),   // inline equation: package textmore
      sub(t('mg.objects'), 'insertObject', () => [item('insertObject'), sub(t('onl.addins'), 'onlAddins', () => addinMenuItems(item))]), SEP,
      item('comment'),
    ] },
    { id: 'draw', label: 'menu.draw', icon: 'drawTab', items: drawMenuItems },   // package draw: the Draw tab
    { id: 'design', label: 'menu.dfDesign', icon: 'dfDesignTab', items: designMenuItems },   // package designfile: the Design tab
    // Format, by what is formatted (user rule 2026-12-04); the details of the selection are in the Task Pane
    { id: 'format', label: 'menu.format', icon: 'format', items: () => [
      sub(t('cmd.font'), 'bold', () => [item('bold'), item('italic'), item('underline'), item('strike'), item('sup'), item('sub'), SEP, item('bigger'), item('smaller'), item('clearFormat'), SEP, ...(() => { const para = new Set(['paragraphDialog', 'bulletsDialog', 'tabsDialog', 'textOptions'].map((id) => item(id).label)); return textFormatMenu().filter((x) => !x.separator && !para.has(x.label)); })()]),
      sub(t('mg.paragraph'), 'tAlignL', () => [textAlignMenu(), SEP, item('bullets'), item('numbering'), item('indent'), item('outdent'), SEP, item('paragraphDialog'), item('bulletsDialog'), item('tabsDialog'), item('textOptions'), item('autoCorrectOptions')]),
      tmStyleMenu(item), sub(t('cmd.diagram'), 'diagram', () => [item('convertToDiagram'), tmDiagramMenu(item)]), tmEquationMenu(item), SEP,   // package textmore
      sub(t('mg.copyFormat'), 'formatPainter', () => [item('copyStyle'), item('pasteStyle'), item('formatPainter'), sub(t('tx.eyedropper'), 'eyedropper', eyedropperMenu)]),
      sub(t('cmd.shape'), 'shape', () => [sub(t('tx.mergeShapes'), 'mergeShapes', mergeMenu), item('editPoints'), item('toFreeform'), item('breakApart'), SEP, item('moreColors')]),
      sub(t('pic.picture'), 'picFormat', () => [item('crop'), item('replaceImage'), sub(t('pic.picture'), 'picFormat', () => pictureMenu(item)), sub(t('fl.graphics'), 'flGraphicsStyles', () => [item('graphicsFill'), item('graphicsOutline'), item('graphicsStyles'), item('convertToShape'), item('graphicsReset')]), SEP, ...dfFormatItems()]),   // dfFormatItems: package designfile
      sub(t('menu.table'), 'table', () => tableMenuItems(item)), sub(t('cmd.chart'), 'chart', chartContextItems), SEP,
      item('background'), item('designPane'),
    ] },
    { id: 'arrange', label: 'menu.arrange', icon: 'front', items: () => [
      item('front'), item('forward'), item('backward'), item('back'), SEP,
      sub(t('cmd.align'), 'alignL', [item('alignL'), item('alignC'), item('alignR'), SEP, item('alignT'), item('alignM'), item('alignB'), SEP, item('alignToSlide'), item('alignToSelected')]),
      sub(t('cmd.distribute'), 'distH', [item('distH'), item('distV')]), SEP,
      item('group'), item('ungroup'), item('regroup'), sub(t('tx.mergeShapes'), 'mergeShapes', mergeMenu), SEP, item('rotateR'), item('rotateL'), item('rotateBy'), item('flipH'), item('flipV'), item('sizePosition'), SEP, item('lock'), item('unlockEl'), item('hideEl'), item('showAll'), SEP, item('selectionPane'), item('editAltText'),
    ] },
    { id: 'slide', label: 'menu.slide', icon: 'slide', items: () => [
      item('newSlide'), item('duplicateSlide'), item('deleteSlide'), item('hideSlide'), SEP,
      sub(t('cmd.layout'), 'layout', layoutItems((l, m) => ops.setLayout(l, undefined, m))), item('resetSlide'), sub(t('cmd.deckTheme'), 'theme', deckThemeMenu), item('background'), item('dynamicBackground'), item('hideMaster'), item('transition'), SEP,
      item('addSection'), tmSectionMenu(item), item('moveSlideUp'), item('moveSlideDown'), SEP, item('reuseSlides'), item('slideSize'),   // sections, Reuse Slides: package textmore item('viewMaster'), sub(t('ms.title'), 'master', masterMenuItems),
    ] },
    { id: 'animation', label: 'menu.animation', icon: 'animate', items: () => [item('addAnim'), item('moreEntrance'), item('moreEmphasis'), item('moreExit'), item('morePaths'),   // package show
      sub(t('mp.custom'), 'pathCurve', [item('pathLine'), item('pathCurve'), item('pathFreeform'), item('pathScribble')]), item('editPathPoints'), item('reversePath'), item('lockPath'), SEP,
      item('effectOptions'), item('animTiming'), item('animPane'), item('animPainter'), SEP, item('playFrom'), item('previewAnim'), item('removeAnims'), SEP, item('transition'), item('moreTransitions')] },
    { id: 'show', label: 'menu.show', icon: 'play', items: () => [item('playStart'), item('playCurrent'), item('presenterView'), item('readingView'), item('customShows'), item('presentLive'), item('subtitleSettings'), SEP,   // reading view … subtitles: package show
      item('rehearse'), item('rehearseCoach'), item('clearTimings'), ...mediaShowItems(), sub(t('tts.menu'), 'ttsNarrate', [item('ttsNarrate'), item('ttsPlayFromStart'), item('ttsRecordLive'), SEP, item('ttsSaveNarration'), item('ttsExportMovie'), SEP, item('ttsSettings')]), item('setupShow'), item('remoteSettings'), ...dfShowItems(), SEP, item('hideSlide')] },   // dfShowItems: package designfile; remoteSettings: package remote
    // Review (package collab: comments, compare, versions, co-authoring — other packages may add rows)
    { id: 'review', label: 'menu.review', icon: 'comment', items: () => [...proofReviewItems(), SEP, ...collabReviewItems(), SEP, item('deleteSlideInk'), item('deleteAllInk'), item('hideInk')] },   // ink items: package show
    // package macros: the Developer tab (macros, macro editor, recorder, macro security)
    { id: 'developer', label: 'menu.developer', icon: 'developerTab', items: () => [item('macros'), item('basicEditor'), SEP, store._macroRec ? item('stopRecording') : item('recordMacro'), SEP, item('macroSecurity'), item('enableMacros'), SEP, item('actionSettings'), item('saveAsMacro')].filter(Boolean) },
    { id: 'ai', label: 'menu.ai', icon: 'ai', items: () => [
      item('aiGenerate'), SEP, item('aiRewrite'), item('aiShorten'), item('aiExpand'), item('aiFix'), sub(t('cmd.aiTranslate'), 'translate', [item('aiToKo'), item('aiToEn')]), SEP,
      item('aiNotes'), item('aiNotesAll'), item('aiSummary'), item('aiTitles'), item('aiQuiz'), item('aiChat'), SEP,
      item('aiOrganize'), item('aiAddSlide'), item('translateDeck'), item('designSuggest'), SEP, item('aiSettings'),
    ] },
    { id: 'help', label: 'menu.help', icon: 'help', items: () => [item('welcome'), item('tour'), item('guide'), item('tutorial'), item('shortcuts'), SEP, item('templates'), item('samples'), item('checkDoc'), SEP, item('dbSettings'), item('aiSettings'), SEP, item('about')] },
  ];
}

/** The menu bar: every menu except those gathered under Advanced, which sits where the first of them was. */
export function menubarDefs() {
  const all = allMenuDefs();
  const inside = all.filter((m) => ADVANCED_MENUS.includes(m.id));
  const advanced = { id: 'advanced', label: 'menu.advanced', icon: 'advancedMenu', items: () => inside.map((m) => sub(t(m.label), m.icon, () => m.items())) };
  const at = all.findIndex((m) => ADVANCED_MENUS.includes(m.id));
  const bar = all.filter((m) => !ADVANCED_MENUS.includes(m.id));
  if (inside.length) bar.splice(at < 0 ? bar.length : at, 0, advanced);
  return bar;
}

let _open = null;
export function buildMenubar() {
  const box = document.getElementById('menubar-menus');
  box.innerHTML = '';
  for (const m of menubarDefs()) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menubar-btn';
    btn.id = `menubar-${m.id}`;
    btn.setAttribute('aria-haspopup', 'menu');
    btn.innerHTML = `<span class="mb-ico">${icon(m.icon)}</span><span data-l10n="${m.label}">${t(m.label)}</span>`;   // data-l10n: the window minimum measures it in every language
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (_open === m.id) { ContextMenu.hide(); return; }
      openMenu(m, btn);
    });
    btn.addEventListener('click', (e) => e.stopPropagation());
    btn.addEventListener('mouseenter', () => { if (_open && _open !== m.id) openMenu(m, btn); });
    box.appendChild(btn);
  }
  import('./menubarFit.js').then((f) => f.initMenubarFit(menubarDefs, allMenuDefs));   // package start: wraps onto more rows, never clipped
}
function openMenu(m, btn) {
  if (canvas.editing) canvas.endEdit();
  document.querySelectorAll('.menubar-btn.is-open').forEach((b) => b.classList.remove('is-open'));
  btn.classList.add('is-open');
  _open = m.id;
  // measured before anything re-renders, so the menu opens right below its title
  const r = btn.getBoundingClientRect();
  ContextMenu.show(r.left, r.bottom + 2, m.items(), { onHide: () => { btn.classList.remove('is-open'); if (_open === m.id) _open = null; } });
}

// ── context menus ──
export function elementMenu(el) {
  // The menu of what was right-clicked (user rule 2026-12-03): the rows that belong to this kind of object,
  // not every row of every package. Order: clipboard · what this object is about · arrange · link / animate ·
  // "More" (the rest that still applies). Rows that cannot run now are left out (Paste stays).
  const multi = store.selection.length > 1;
  const type = el.type;
  const hasTextBody = el.text !== undefined && type !== 'table';
  const textLike = hasTextBody && (type === 'text' || !!el.placeholder);   // text boxes and placeholders
  const pictureLike = ['image', 'media', 'camera', 'gallery'].includes(type);
  const visual = !textLike && type !== 'ink';
  const items = [...spellContextItems(), item('cut'), item('copy'), item('paste'), item('duplicate'), item('delete'), SEP];

  // what this kind of object is about
  if (type === 'image') items.push(item('crop'), item('replaceImage'), sub(t('pic.picture'), 'picFormat', () => pictureMenu(item)), item('convertToShape'), SEP);   // convertToShape: package fillline
  // package designfile: video format, gallery, adjust image (picture-like objects) and, while View › Grayscale or
  // Black and White is on, that view's setting for any object; the caption is under More
  const df = dfElementItems(el).filter((r) => r && !r.separator && r.label !== t('cmd.dfTitleCaption'));
  items.push(...df.filter((r) => pictureLike || r.submenu), SEP);
  if (['media', 'camera', 'model3d'].includes(type)) items.push(...mediaElementItems(el));   // package media
  if (type === 'attachment') items.push(...attachmentMenuItems(el), SEP);   // package dnd
  items.push(...inkContextItems(el));   // package draw
  if (type === 'ink') items.push(item('deleteSlideInk'), item('deleteAllInk'), item('hideInk'), SEP);   // package show: delete / hide ink
  items.push(...tableContextItems(el, item));   // package tables
  if (type === 'chart') items.push(...chartContextItems(), SEP);   // package charts
  if (type === 'onlineVideo') items.push(item('onlineVideo', { label: t('xov.replace') }), SEP);   // package extras
  items.push(...addinContextItems(el, item));   // package online: poll rows
  if (hasTextBody) items.push(item('fontDialog'), item('paragraphDialog'), textAlignMenu(), item('bulletsDialog'), SEP);   // the text in it (package text)
  if (type === 'shape' || type === 'freeform') items.push(item('editPoints'), SEP);   // package text
  items.push(...diagramMenuItems(el, item));   // package extras: Convert to Diagram Graphic / Text / Shapes
  items.push(...tmElementItems(el, item, store.slide ? (findElementTm(store.slide, el.id)?.parent || null) : null));   // package textmore: Diagram Graphic Design

  // arrange
  items.push(
    sub(t('cmd.front'), 'front', [item('front'), item('forward'), item('backward'), item('back')]),
    sub(t('cmd.align'), 'alignL', [item('alignL'), item('alignC'), item('alignR'), item('alignT'), item('alignM'), item('alignB'), SEP, item('distH'), item('distV')]),
    multi ? item('group') : null, type === 'group' ? item('ungroup') : null, ops.regroupTarget() ? item('regroup') : null,
    multi ? sub(t('tx.mergeShapes'), 'mergeShapes', mergeMenu) : null,
    item('sizePosition'), item('lock'), item('hideEl'), SEP,
    ...linkMenuItems(item), item('addAnim'), SEP,   // links: package extras
  );

  // the rest, one level down
  const more = () => tidyMenu([
    ...(hasTextBody || type === 'table' ? [sub(t('menu.ai'), 'ai', [item('aiRewrite'), item('aiShorten'), item('aiExpand'), item('aiFix'), item('aiToKo'), item('aiToEn')]), item('translate'), item('smartLookup'), item('proofLanguage'), SEP] : []),   // package proof
    item('copyStyle'), item('pasteStyle'), item('formatPainter'), item('setDefaultShape'), item('setDefaultText'), item('setDefaultLine'), SEP,   // Set as Default: under More (the top stays short)
    item('addMemo'), item('viewMemos'), item('deleteElementMemos'), SEP,   // package collab
    visual ? item('picSaveAs') : null, visual ? item('editAltText') : null,   // package pictures; package text
    type === 'image' ? item('designSuggest') : null,   // package proof
    visual ? dfElementItems(el).find((r) => r && r.label === t('cmd.dfTitleCaption')) : null,   // package designfile
    SEP, item('exportSlide'),   // package exportdoc: this slide
  ]);
  items.push(sub(t('ctx.more'), 'ctxMore', more));
  return tidyMenu(items);
}
/** Drops rows that cannot run now (Paste stays: the clipboard may change) and empty / doubled separators. */
function tidyMenu(rows) {
  const keep = new Set([t('cmd.paste')]);
  const out = [];
  for (const r of rows) {
    if (!r) continue;
    if (r.separator) { if (out.length && !out[out.length - 1].separator) out.push(r); continue; }
    if (r.disabled && !keep.has(r.label)) continue;
    if (!r.submenu && out.some((x) => !x.separator && !x.submenu && x.label === r.label)) continue;   // the same row twice (two packages)
    out.push(r);
  }
  while (out.length && out[out.length - 1].separator) out.pop();
  return out;
}
/** Text Alignment: horizontal (paragraphs) and vertical (the text in its shape). */
function textAlignMenu() {
  return sub(t('cmd.textAlign'), 'tAlignC', () => [item('alignTextL'), item('alignTextC'), item('alignTextR'), item('alignTextJ'), SEP, item('textTop'), item('textMiddle'), item('textBottom')]);
}
export function canvasMenu() {
  if (store.editingMaster && store.doc?.masters) return [item('paste'), item('selectAll'), SEP, ...masterMenuItems().slice(4), SEP, item('grid'), item('guides'), item('rulers')];   // package master
  return [item('paste'), item('pasteSpecial'), item('selectAll'), SEP, item('newSlide'), item('reuseSlides'), sub(t('cmd.layout'), 'layout', layoutItems((l, m) => ops.setLayout(l, undefined, m))), item('background'), item('resetSlide'), SEP,
    item('grid'), item('guides'), item('rulers'), sub(t('cmd.guides'), 'guides', [item('addGuideV'), item('addGuideH'), item('clearGuides')]), SEP, item('addMemo'), item('exportSlide'), item('playCurrent')];   // exportSlide: package exportdoc
}
export function slideThumbMenu() {
  return [item('newSlide'), item('duplicateSlide'), item('deleteSlide'), item('hideSlide'), SEP,
    { label: t('cmd.copy'), icon: icon('copy'), action: () => ops.copySlides() }, item('paste'), SEP,
    sub(t('cmd.layout'), 'layout', layoutItems((l, m) => ops.setLayout(l, undefined, m))), item('resetSlide'), item('background'), item('transition'), SEP,
    item('addSection'), tmSectionMenu(item), item('moveSlideUp'), item('moveSlideDown'), SEP, item('exportThisSlide'), item('exportSelectedSlides'), SEP, item('reuseSlides'), item('playCurrent')];   // package textmore; export items: package exportdoc
}
export { SEP, sub, SLIDE_SIZES, run };
