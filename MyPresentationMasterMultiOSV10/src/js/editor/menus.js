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
import { CHART_KINDS, sampleChart } from '../render/charts.js';
import { canvas } from './canvas.js';
import * as ops from './ops.js';
import * as files from '../io/files.js';
import { ui } from './ui.js';
import { sessions } from '../core/sessions.js';   // package tabs
import { SMARTART_KINDS, smartArtDialog } from './insertDialogs.js';
import { spellContextItems } from '../proof/spell.js';   // package proof
import { pictureMenu, screenshotMenu } from '../pictures/picCommands.js';   // package pictures
import { mediaInsertItems, mediaShowItems, mediaElementItems } from '../media/mediaMenus.js';   // package media
import { textFormatMenu, mergeMenu, eyedropperMenu, textElementItems } from './textMenus.js';   // package text
import { actionButtonItems } from './showDialogs.js';   // package show
import { attachmentItems } from '../dnd/attachment.js';   // package dnd
const attachmentMenuItems = (el) => attachmentItems(el, icon);

const SEP = { separator: true };
// ── package collab: File › Info and the Review menu ──
function collabInfoItems() {
  return [item('info'), SEP, item('versionHistory'), item('saveVersion'), SEP,
    { label: t('cmd.protect'), icon: icon('shieldLock'), submenu: [item('encrypt'), item('modifyPassword'), item('markFinal'), item('alwaysReadOnly')] },
    item('inspectDoc'), item('checkCompat'), item('checkDoc'), SEP, item('properties')];
}
function collabReviewItems() {
  return [item('comment'), item('showComments'), item('prevComment'), item('nextComment'),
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
    item('dictate'), item('readAloud'), item('readAloudPane'), { separator: true }, item('designer'), item('rehearseCoach')];
}
// ── end proof ──
const sub = (label, ic, items) => ({ label, icon: icon(ic), submenu: items });

export function recentItems() {
  const list = settings.get('recent') || [];
  if (!list.length) return [{ label: t('sp.noRecent'), icon: icon('info'), disabled: true }];
  return [
    ...list.slice(0, 12).map((r) => ({ label: r.name, detail: r.path, icon: icon(r.path?.toLowerCase().endsWith('.pptx') ? 'pptx' : 'document'), action: () => files.openRecent(r),
      remove: { title: t('btn.delete'), action: () => { settings.set('recent', (settings.get('recent') || []).filter((x) => x.path !== r.path)); ContextMenu.refreshSubmenu?.(); } } })),
    SEP, { label: t('cmd.clearRecent'), icon: icon('trash'), action: () => settings.set('recent', []) },
  ];
}

export function layoutItems(onPick) {
  return LAYOUTS.map((l) => ({ label: L(l), icon: layoutIcon(l.id), checked: store.slide?.layout === l.id, action: () => onPick(l.id) }));
}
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
  }));
}
export function chartMenu() {
  return CHART_KINDS.map((k) => ({ label: L(k), icon: icon('chart'), action: () => ops.insertChart(sampleChart(k.id)) }));
}
export function smartMenu() {
  return SMARTART_KINDS.map((k) => ({ label: L(k), icon: icon('smartart'), action: () => smartArtDialog(k.id) }));
}
export function deckThemeMenu() {
  return DECK_THEMES.map((th) => ({ label: L(th), icon: `<svg viewBox="0 0 24 24"><rect x="1" y="4" width="22" height="16" rx="2" fill="${th.colors.bg}" stroke="#8888"/><rect x="4" y="8" width="11" height="2.5" fill="${th.colors.title}"/><rect x="4" y="13" width="4" height="3" fill="${th.colors.accent1}"/><rect x="9" y="13" width="4" height="3" fill="${th.colors.accent2}"/><rect x="14" y="13" width="4" height="3" fill="${th.colors.accent3}"/></svg>`, checked: store.doc?.theme.id === th.id, action: () => ops.setDeckTheme(th.id) }));
}
export function uiThemeMenu() {
  const T = window.Themes;
  const col = (kind) => T.ofKind(kind).map((th) => ({ label: T.label(th.id, t), icon: T.swatchSvg(th.id), checked: settings.get('uiTheme') === th.id, action: () => ui.setUiTheme(th.id) }));
  // the user theme and its settings on top (as in MyImageViewer), then dark | light
  return [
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

export function menubarDefs() {
  return [
    { id: 'file', label: 'menu.file', icon: 'document', items: () => [
      item('new'), item('newFromTemplate'), item('newFromOutline'), item('open'), sub(t('cmd.openRecent'), 'recent', recentItems), SEP,
      item('save'), item('saveAs'), item('saveAsFormat'), item('library'), item('saveToDb'), item('share'), SEP,
      sub(t('cmd.import'), 'download', [item('importPptx'), item('importImages'), item('importOutline'), item('insertFromOutline')]),
      sub(t('cmd.export'), 'export', [item('exportPdf'), item('exportPptx'), item('exportPptxProtected'), item('exportPpsx'), item('exportPotx'), item('exportOdp'), item('exportPng'), item('exportJpg'), item('exportHtml'), item('exportMovie'), item('exportGif'), item('exportImageSeq'), item('exportOutline')]),
      item('print'), SEP, item('recover'), sub(t('cmd.info'), 'info', collabInfoItems), item('properties'), item('close'), item('tabCloseAll'), SEP, item('exit'),
    ] },
    { id: 'edit', label: 'menu.edit', icon: 'pen', items: () => [
      item('undo', { label: `${t('cmd.undo')} ${store.history.undoLabel()}`.trim() }), item('redo'), SEP,
      item('cut'), item('copy'), item('paste'), item('copyStyle'), item('pasteStyle'), item('duplicate'), item('delete'), SEP,
      item('selectAll'), item('find'), item('replace'), SEP, item('settings'),
    ] },
    { id: 'view', label: 'menu.view', icon: 'eye', items: () => [
      item('viewNormal'), item('viewOutline'), item('viewSorter'), item('viewNotes'), item('viewMaster'), item('readingView'), SEP,
      item('rulers'), item('grid'), item('guides'), item('snap'), item('smartGuides'), sub(t('cmd.guides'), 'guides', [item('addGuideV'), item('addGuideH'), item('clearGuides')]), SEP,
      item('zoomIn'), item('zoomOut'), item('zoomFit'), item('zoom100'), SEP,
      item('checkAsYouType'), item('checkGrammar'), SEP,   // package proof
      item('panelLeft'), item('panelBottom'), item('panelRight'), item('selectionPane'), SEP,
      sub(t('tabs.menu'), 'tabs', tabsMenu), SEP,
      sub(t('cmd.uiTheme'), 'theme', uiThemeMenu), sub(t('cmd.language'), 'translate', langMenu),
    ] },
    { id: 'insert', label: 'menu.insert', icon: 'plus', items: () => [
      sub(t('cmd.newSlide'), 'newSlide', layoutItems((l) => ops.addSlide(l))), item('duplicateSlide'), SEP,
      item('textBox'), sub(t('cmd.shape'), 'shape', shapeMenu), item('image'), item('photoAlbum'), item('editPhotoAlbum'), sub(t('pic.screenshot'), 'picScreenshot', () => screenshotMenu(item)), item('table'), sub(t('cmd.chart'), 'chart', chartMenu),
      sub(t('cmd.smartart'), 'smartart', smartMenu), item('icon'), item('imageLibrary'), ...mediaInsertItems(), item('insertObject'), SEP,
      sub(t('cmd.line'), 'line', [item('line'), item('arrow'), item('doubleArrow'), item('elbow'), item('curved')]), item('pen'), SEP,
      sub(t('cmd.zoom'), 'zoomSlide', [item('zoomSummary'), item('zoomSection'), item('zoomSlide')]), sub(t('cmd.actionButton'), 'action', actionButtonItems), item('actionSettings'), SEP,   // package show
      item('link'), item('comment'), item('wordart'), item('equation'), item('inkEquation'), item('symbol'), item('date'), item('slideNumber'),
    ] },
    { id: 'format', label: 'menu.format', icon: 'format', items: () => [
      sub(t('cmd.font'), 'bold', [item('bold'), item('italic'), item('underline'), item('strike'), item('sup'), item('sub'), SEP, item('bigger'), item('smaller'), item('clearFormat')]),
      sub(t('cmd.textAlign'), 'tAlignL', [item('alignTextL'), item('alignTextC'), item('alignTextR'), item('alignTextJ')]),
      item('bullets'), item('numbering'), item('indent'), item('outdent'), ...textFormatMenu(), SEP,
      item('copyStyle'), item('pasteStyle'), item('formatPainter'), sub(t('tx.eyedropper'), 'eyedropper', eyedropperMenu), SEP, sub(t('tx.mergeShapes'), 'mergeShapes', mergeMenu), item('editPoints'), item('toFreeform'), item('breakApart'), SEP, item('crop'), item('replaceImage'), sub(t('pic.picture'), 'picFormat', () => pictureMenu(item)), SEP, sub(t('cmd.deckTheme'), 'theme', deckThemeMenu), item('background'), item('designer'),
    ] },
    { id: 'arrange', label: 'menu.arrange', icon: 'front', items: () => [
      item('front'), item('forward'), item('backward'), item('back'), SEP,
      sub(t('cmd.align'), 'alignL', [item('alignL'), item('alignC'), item('alignR'), SEP, item('alignT'), item('alignM'), item('alignB'), SEP, item('alignToSlide'), item('alignToSelected')]),
      sub(t('cmd.distribute'), 'distH', [item('distH'), item('distV')]), SEP,
      item('group'), item('ungroup'), sub(t('tx.mergeShapes'), 'mergeShapes', mergeMenu), SEP, item('rotateR'), item('rotateL'), item('rotateBy'), item('flipH'), item('flipV'), item('sizePosition'), SEP, item('lock'), item('unlockEl'), item('hideEl'), item('showAll'), SEP, item('selectionPane'), item('editAltText'),
    ] },
    { id: 'slide', label: 'menu.slide', icon: 'slide', items: () => [
      item('newSlide'), item('duplicateSlide'), item('deleteSlide'), item('hideSlide'), SEP,
      sub(t('cmd.layout'), 'layout', layoutItems((l) => ops.setLayout(l))), item('resetSlide'), sub(t('cmd.deckTheme'), 'theme', deckThemeMenu), item('background'), item('dynamicBackground'), item('hideMaster'), item('transition'), SEP,
      item('addSection'), item('moveSlideUp'), item('moveSlideDown'), SEP, item('slideSize'), item('viewMaster'),
    ] },
    { id: 'animation', label: 'menu.animation', icon: 'animate', items: () => [item('addAnim'), item('moreEntrance'), item('moreEmphasis'), item('moreExit'), item('morePaths'),   // package show
      sub(t('mp.custom'), 'pathCurve', [item('pathLine'), item('pathCurve'), item('pathFreeform'), item('pathScribble')]), item('editPathPoints'), item('reversePath'), item('lockPath'), SEP,
      item('effectOptions'), item('animTiming'), item('animPane'), item('animPainter'), SEP, item('playFrom'), item('previewAnim'), item('removeAnims'), SEP, item('transition'), item('moreTransitions')] },
    { id: 'show', label: 'menu.show', icon: 'play', items: () => [item('playStart'), item('playCurrent'), item('presenterView'), item('readingView'), item('customShows'), item('keynoteLive'), item('subtitleSettings'), SEP,   // reading view … subtitles: package show
      item('rehearse'), item('rehearseCoach'), item('clearTimings'), ...mediaShowItems(), item('setupShow'), SEP, item('hideSlide')] },
    // Review (package collab: comments, compare, versions, co-authoring — other packages may add rows)
    { id: 'review', label: 'menu.review', icon: 'comment', items: () => [...proofReviewItems(), SEP, ...collabReviewItems()] },
    { id: 'ai', label: 'menu.ai', icon: 'ai', items: () => [
      item('aiGenerate'), SEP, item('aiRewrite'), item('aiShorten'), item('aiExpand'), item('aiFix'), sub(t('cmd.aiTranslate'), 'translate', [item('aiToKo'), item('aiToEn')]), SEP,
      item('aiNotes'), item('aiNotesAll'), item('aiSummary'), item('aiTitles'), item('aiQuiz'), item('aiChat'), SEP,
      item('aiOrganize'), item('aiAddSlide'), item('translateDeck'), item('designer'), SEP, item('aiSettings'),
    ] },
    { id: 'help', label: 'menu.help', icon: 'help', items: () => [item('guide'), item('tutorial'), item('shortcuts'), SEP, item('templates'), item('samples'), item('checkDoc'), SEP, item('dbSettings'), item('aiSettings'), SEP, item('about')] },
  ];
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
    btn.innerHTML = `<span class="mb-ico">${icon(m.icon)}</span><span>${t(m.label)}</span>`;
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (_open === m.id) { ContextMenu.hide(); return; }
      openMenu(m, btn);
    });
    btn.addEventListener('click', (e) => e.stopPropagation());
    btn.addEventListener('mouseenter', () => { if (_open && _open !== m.id) openMenu(m, btn); });
    box.appendChild(btn);
  }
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
  const items = [...spellContextItems(), item('cut'), item('copy'), item('paste'), item('duplicate'), item('delete'), SEP];
  if (el.text !== undefined || el.type === 'table') items.push(sub(t('menu.ai'), 'ai', [item('aiRewrite'), item('aiShorten'), item('aiExpand'), item('aiFix'), item('aiToKo'), item('aiToEn')]), item('translate'), item('smartLookup'), item('proofLanguage'), SEP);
  if (['media', 'camera', 'model3d'].includes(el.type)) items.push(...mediaElementItems(el));   // package media
  if (el.type === 'attachment') items.push(...attachmentMenuItems(el), SEP);   // package dnd
  if (el.type === 'image') items.push(item('crop'), item('replaceImage'), sub(t('pic.picture'), 'picFormat', () => pictureMenu(item)), item('picSaveAs'), SEP);
  else items.push(item('picSaveAs'), SEP);   // pictures package: Save as Picture for any object
  if (['image', 'chart', 'table', 'media', 'icon', 'group', 'shape'].includes(el.type)) items.push(item('altText'), item('designer'), SEP);   // package proof
  if (el.type === 'chart') items.push({ label: t('i.editData'), icon: icon('chart'), action: () => canvas.emit('editChart', el) }, SEP);
  items.push(
    sub(t('cmd.front'), 'front', [item('front'), item('forward'), item('backward'), item('back')]),
    sub(t('cmd.align'), 'alignL', [item('alignL'), item('alignC'), item('alignR'), item('alignT'), item('alignM'), item('alignB'), SEP, item('distH'), item('distV')]),
    item('group'), item('ungroup'), item('lock'), item('hideEl'), SEP,
    item('link'), item('addAnim'), item('comment'), SEP, item('copyStyle'), item('pasteStyle'),
    ...textElementItems(el),   // package text
  );
  return items;
}
export function canvasMenu() {
  return [item('paste'), item('selectAll'), SEP, item('newSlide'), sub(t('cmd.layout'), 'layout', layoutItems((l) => ops.setLayout(l))), item('background'), item('resetSlide'), SEP,
    item('grid'), item('guides'), item('rulers'), sub(t('cmd.guides'), 'guides', [item('addGuideV'), item('addGuideH'), item('clearGuides')]), SEP, item('comment'), item('playCurrent')];
}
export function slideThumbMenu() {
  return [item('newSlide'), item('duplicateSlide'), item('deleteSlide'), item('hideSlide'), SEP,
    { label: t('cmd.copy'), icon: icon('copy'), action: () => ops.copySlides() }, item('paste'), SEP,
    sub(t('cmd.layout'), 'layout', layoutItems((l) => ops.setLayout(l))), item('resetSlide'), item('background'), item('transition'), SEP,
    item('addSection'), item('moveSlideUp'), item('moveSlideDown'), SEP, item('playCurrent')];
}
export { SEP, sub, SLIDE_SIZES, run };
