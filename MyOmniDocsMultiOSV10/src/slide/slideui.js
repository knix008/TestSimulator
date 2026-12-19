// The presentation's commands, menus, tool bars, panels and dialogs. The editor (slideeditor.js)
// draws and edits a slide; the core (slidecore) converts files, themes, layouts and templates.
import { SlideEditor, newId, shiftLevel, addTableRow, addTableCol, deleteTableRow, deleteTableCol, darker, linePoints, lineFromPoints, walk } from './slideeditor.js';
import { slideHtml, setShapes, setShapeSource, onShapesReady, prepareShapes, shapeList, shapePath, slideTitle, plainText, fitText } from './render.js';
import { runSlideshow } from './slideshow.js';
import { slideMore } from './slidemore.js';
import { drawingPart } from './drawing.js';
import { cropPicture } from './crop.js';
import { openSymbols } from '../ui/symbolwindow.js';
import { CHART_KINDS, chartSvg } from '../office/chart.js';
import { sidePanel, bottomPanel, bottomEmpty, section, row, num, text, area, select, color, toggle, seg, buttons, actions, empty } from '../office/panel.js';
import { swatchMenu, bodyDialog, formRow, formRows, opt, fontNames } from '../office/common.js';
import { chartIconOf } from '../sheet/sheetui.js';
import { showMenu } from '../ui/menu.js';
import { formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';

export const SLIDE_FORMATS = [
  { id: 'pptx', name: 'Presentation (.pptx)', key: 'format.pptx', extensions: ['pptx'] },
  { id: 'odp', name: 'OpenDocument Presentation (.odp)', key: 'format.odp', extensions: ['odp'] },
  { id: 'ppsx', name: 'Slide Show (.ppsx)', key: 'format.ppsx', extensions: ['ppsx'] },
  { id: 'potx', name: 'Presentation Template (.potx)', key: 'format.potx', extensions: ['potx'] },
  { id: 'ppt', name: 'Presentation 97-2003 (.ppt)', key: 'format.ppt', extensions: ['ppt'] },
];

const LAYOUTS = ['title', 'titleContent', 'section', 'twoContent', 'comparison', 'titleOnly', 'blank', 'contentCaption', 'pictureCaption'];
const LAYOUT_ICONS = { title: 'slLayoutTitle', titleContent: 'slLayoutContent', section: 'slLayoutSection', twoContent: 'slLayoutTwo', comparison: 'slLayoutCompare', titleOnly: 'slLayoutTitleOnly', blank: 'slLayoutBlank', contentCaption: 'slLayoutCaption', pictureCaption: 'slLayoutPicture' };
const TRANSITIONS = ['none', 'fade', 'push', 'wipe', 'split', 'reveal', 'cover', 'uncover', 'zoom', 'flip', 'cube', 'morph'];
const EFFECTS = ['appear', 'fade', 'fly', 'wipe', 'zoom', 'float', 'split', 'bounce', 'spin', 'pulse', 'grow'];
const SHAPE_GROUPS = ['lines', 'rects', 'basic', 'arrows', 'math', 'flowchart', 'stars', 'callouts', 'action', 'other'];
const SIZES = [['16:9', 960, 540], ['4:3', 720, 540], ['16:10', 960, 600], ['a4', 780, 540]];
const DASH = ['solid', 'dash', 'dot', 'dashDot', 'longDash'];
const ARROWS = ['none', 'arrow', 'triangle', 'stealth', 'oval', 'diamond'];

export function slideKind(app) {
  const ed = () => app.activeEditor('slide');
  const has = () => Boolean(ed());
  const hasSel = () => has() && ed().selection.length > 0;
  const C = (label, glyph, run, extra = {}) => ({ label, icon: glyph, run, enabled: has, ...extra });
  const panelState = app.panelState('slide', { left: 'slides', right: 'format', bottom: 'notes' });
  let themes = [];
  let templates = [];
  let templatesLang = '';
  let shapesLoaded = false;
  // Outlines sized to their boxes come from the core; the thumbnails are drawn again when they arrive.
  setShapeSource((args) => app.core('slide.shapePath', args));
  onShapesReady(() => { if (ed()) app.renderPanels('left'); });

  async function ensureShapes() {
    if (shapesLoaded) return;
    shapesLoaded = true;
    try { setShapes(await app.core('slide.shapes', {})); } catch { shapesLoaded = false; }
  }
  async function ensureThemes() {
    if (!themes.length) themes = await app.core('slide.themes', { lang: getLanguage() }).catch(() => []);
    return themes;
  }

  const fmt = (prop, value) => () => ed()?.formatText(prop, value);
  const toggleFmt = (prop) => () => { const e = ed(); if (e) e.formatText(prop, !e.textState()[prop]); };
  const checkedFmt = (prop) => () => has() && Boolean(ed().textState()[prop]);
  /** Superscript / subscript: on, or off again when the text already is. */
  const baselineFmt = (value) => () => { const e = ed(); if (!e) return; const now = e.textState().baseline ?? 0; e.formatText('baseline', !e.editing && Math.sign(now) === Math.sign(value) ? null : value); };

  const insertTextBox = () => ed().insert({ type: 'text', w: 360, h: 48, text: { paragraphs: [{ runs: [{ text: '', size: 18 }] }], vAlign: 'top', wrap: true, autofit: 'resize' } }, { label: 'textBox', edit: true });

  const bullet = (type, scheme) => () => ed()?.formatParagraph((p) => {
    if (type === 'none' || (p.bullet?.type === type && (!scheme || (type === 'char' ? (p.bullet.char || '•') === scheme : (p.bullet.scheme ?? 'arabicPeriod') === scheme)))) p.bullet = { type: 'none' };
    else p.bullet = type === 'char' ? { type: 'char', char: scheme ?? '•' } : { type: 'number', scheme: scheme ?? 'arabicPeriod' };
  });

  const commands = {
    // slides
    'sl.newSlide': C('slide.newSlide', 'slNewSlide', () => ed().addSlide(), { key: 'Ctrl+M' }),
    'sl.newSlideMenu': C('slide.newSlide', 'slNewSlide', () => layoutMenu((layout) => ed().addSlide(layout), app.anchor('sl.newSlideMenu')), { sameAs: 'sl.newSlide' }),
    'sl.duplicateSlide': C('slide.duplicateSlide', 'pageDuplicate', () => ed().duplicateSlide()),
    'sl.deleteSlide': C('slide.deleteSlide', 'pageDelete', () => { if (!ed().deleteSlides()) app.notify('warning', t('slide.lastSlide')); }),
    'sl.hideSlide': C('slide.hideSlide', 'slHide', () => ed().setSlide('hideSlide', { hidden: !ed().slide.hidden }), { checked: () => has() && Boolean(ed().slide?.hidden) }),
    'sl.moveUp': C('slide.moveUp', 'pageMoveUp', () => ed().moveSlide(ed().index, ed().index - 1)),
    'sl.moveDown': C('slide.moveDown', 'pageMoveDown', () => ed().moveSlide(ed().index, ed().index + 1)),
    'sl.prevSlide': C('slide.prevSlide', 'pagePrev', () => ed().go(ed().index - 1)),
    'sl.nextSlide': C('slide.nextSlide', 'pageNext', () => ed().go(ed().index + 1)),
    'sl.layout': C('slide.layout', 'slLayoutContent', () => layoutMenu((layout) => changeLayout(layout), app.anchor('sl.layout'))),
    'sl.resetSlide': C('slide.resetSlide', 'refresh', () => changeLayout(ed().slide.layout ?? 'titleContent', true)),
    'sl.background': C('slide.background', 'slBackground', () => backgroundDialog()),
    'sl.size': C('slide.size', 'slSize', () => sizeDialog()),
    'sl.theme': C('slide.theme', 'palette', () => themeMenu(app.anchor('sl.theme'))),
    'sl.transition': C('slide.transition', 'slTransition', () => { panelState.right = 'transition'; app.showPanel('right'); }),
    'sl.animation': C('slide.animation', 'slAnimation', () => { panelState.right = 'animation'; app.showPanel('right'); }, { enabled: hasSel }),
    'sl.fromOutline': C('slide.fromOutline', 'slOutline', () => outlineDialog()),
    'sl.notes': C('slide.notes', 'slNotes', () => { panelState.bottom = 'notes'; app.showPanel('bottom'); }),
    // show
    'sl.showStart': C('slide.showStart', 'slPlay', () => slideshow(0), { key: 'F5' }),
    'sl.showCurrent': C('slide.showCurrent', 'slPlayCurrent', () => slideshow(ed().index), { key: 'Shift+F5' }),
    // insert
    'sl.textBox': C('slide.textBox', 'slTextBox', () => insertTextBox()),
    'sl.drawText': C('slide.drawText', 'slDrawText', () => ed().setTool({ type: 'text' })),
    'sl.shape': C('slide.shape', 'slShapes', () => shapeMenu(app.anchor('sl.shape'))),
    'sl.line': C('slide.line', 'slLine', () => ed().setTool({ type: 'line' })),
    'sl.arrow': C('slide.arrow', 'slArrow', () => ed().setTool({ type: 'line', arrow: 'end' })),
    'sl.picture': C('slide.picture', 'picture', () => app.choosePicture().then(async (file) => { if (file) ed().insertImage(await dataUrl(file)); })),
    'sl.table': C('slide.table', 'table', () => tableDialog()),
    'sl.chart': C('slide.chart', 'chartIcon', () => chartDialog()),
    'sl.link': C('slide.link', 'link', () => linkDialog(), { key: 'Ctrl+K' }),
    'sl.slideNumber': C('slide.slideNumber', 'slNumber', () => insertField('slidenum')),
    'sl.date': C('slide.date', 'calendar', () => insertField('date')),
    'sl.symbol': C('slide.symbol', 'symbol', () => symbolMenu(app.anchor('sl.symbol'))),
    // text
    'sl.bold': C('cmd.bold', 'bold', toggleFmt('bold'), { key: 'Ctrl+B', checked: checkedFmt('bold') }),
    'sl.italic': C('cmd.italic', 'italic', toggleFmt('italic'), { key: 'Ctrl+I', checked: checkedFmt('italic') }),
    'sl.underline': C('cmd.underline', 'underline', toggleFmt('underline'), { key: 'Ctrl+U', checked: checkedFmt('underline') }),
    'sl.strike': C('cmd.strike', 'strike', toggleFmt('strike')),
    'sl.superscript': C('cmd.superscript', 'superscript', baselineFmt(30), { checked: () => has() && ed().textState().baseline > 0 }),
    'sl.subscript': C('cmd.subscript', 'subscript', baselineFmt(-25), { checked: () => has() && ed().textState().baseline < 0 }),
    'sl.fontGrow': C('cmd.fontGrow', 'fontUp', fmt('sizeStep', 1), { key: 'Ctrl+]' }),
    'sl.fontShrink': C('cmd.fontShrink', 'fontDown', fmt('sizeStep', -1), { key: 'Ctrl+[' }),
    'sl.textColor': C('cmd.textColor', 'textColor', () => swatchMenu(app.anchor('sl.textColor'), (c) => ed().formatText('color', c), { auto: true })),
    'sl.highlight': C('cmd.highlight', 'highlight', () => swatchMenu(app.anchor('sl.highlight'), (c) => ed().formatText('highlight', c), { none: true })),
    'sl.alignLeft': C('cmd.alignLeft', 'alignLeft', fmt('align', 'left'), { key: 'Ctrl+L', checked: () => has() && ed().textState().align === 'left' }),
    'sl.alignCenter': C('cmd.alignCenter', 'alignCenter', fmt('align', 'center'), { key: 'Ctrl+E', checked: () => has() && ed().textState().align === 'center' }),
    'sl.alignRight': C('cmd.alignRight', 'alignRight', fmt('align', 'right'), { key: 'Ctrl+R', checked: () => has() && ed().textState().align === 'right' }),
    'sl.alignJustify': C('cmd.alignJustify', 'alignJustify', fmt('align', 'justify'), { key: 'Ctrl+J', checked: () => has() && ed().textState().align === 'justify' }),
    'sl.bullets': C('cmd.bullets', 'listBullet', bullet('char', '•'), { checked: () => has() && ed().textState().bullet === 'char' }),
    'sl.numbering': C('cmd.numbering', 'listNumber', bullet('number', 'arabicPeriod'), { checked: () => has() && ed().textState().bullet === 'number' }),
    'sl.bulletMenu': C('cmd.bullets', 'listBullet', () => bulletMenu(app.anchor('sl.bulletMenu')), { sameAs: 'sl.bullets' }),
    'sl.indentMore': C('cmd.indentMore', 'indentMore', () => ed().formatParagraph((p) => shiftLevel(p, 1))),
    'sl.indentLess': C('cmd.indentLess', 'indentLess', () => ed().formatParagraph((p) => shiftLevel(p, -1))),
    'sl.lineSpacing': C('cmd.lineSpacing', 'lineSpacing', () => showMenu([1, 1.15, 1.5, 2, 2.5, 3].map((v) => ({ label: String(v), icon: 'lineSpacing', run: () => ed().formatParagraph((p) => { p.lineSpacing = v; }) })), app.anchor('sl.lineSpacing'))),
    'sl.textDirection': C('slide.vertical', 'textDirection', () => ed().updateSelected('vertical', (el) => { if (el.text) el.text.vertical = !el.text.vertical; }), { enabled: hasSel }),
    'sl.valign': C('slide.vAlign', 'valignMiddle', () => showMenu(['top', 'middle', 'bottom'].map((v) => ({ label: t(`sheet.v.${v}`), icon: { top: 'valignTop', middle: 'valignMiddle', bottom: 'valignBottom' }[v], run: () => ed().updateSelected('vAlign', (el) => { if (el.text) el.text.vAlign = v; }) })), app.anchor('sl.valign')), { enabled: hasSel }),
    // shape format
    'sl.fill': C('slide.fill', 'fillColor', () => swatchMenu(app.anchor('sl.fill'), (c) => ed().updateSelected('fill', (el) => { el.fill = c ? { type: 'solid', color: c } : { type: 'none' }; }), { none: true }), { enabled: hasSel }),
    'sl.outline': C('slide.outlineColor', 'slOutlineColor', () => swatchMenu(app.anchor('sl.outline'), (c) => ed().updateSelected('line', (el) => { el.line = c ? { ...(el.line ?? { width: 1 }), color: c } : null; }), { none: true }), { enabled: hasSel }),
    'sl.outlineWidth': C('slide.outlineWidth', 'lineWeight', () => showMenu([0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6].map((w) => ({ label: `${w} pt`, icon: 'lineWeight', run: () => ed().updateSelected('lineWidth', (el) => { el.line = { color: el.line?.color ?? '#404040', ...(el.line ?? {}), width: w }; }) })), app.anchor('sl.outlineWidth')), { enabled: hasSel }),
    'sl.shadow': C('slide.shadow', 'shadow', () => ed().updateSelected('shadow', (el) => { el.shadow = el.shadow ? null : { color: '#000000', blur: 6, dx: 3, dy: 3, alpha: 0.35 }; }), { enabled: hasSel, checked: () => hasSel() && Boolean(ed().selected[0]?.shadow) }),
    'sl.changeShape': C('slide.changeShape', 'slChangeShape', () => shapeMenu(app.anchor('sl.changeShape'), (shape) => ed().updateSelected('changeShape', (el) => { if (el.type === 'shape' || el.type === 'text') { el.shape = shape; el.type = 'shape'; } })), { enabled: hasSel }),
    // arrange
    'sl.bringFront': C('slide.bringFront', 'bringFront', () => ed().arrange('front'), { enabled: hasSel, key: 'Ctrl+Shift+]' }),
    'sl.bringForward': C('slide.bringForward', 'bringForward', () => ed().arrange('forward'), { enabled: hasSel }),
    'sl.sendBackward': C('slide.sendBackward', 'sendBackward', () => ed().arrange('backward'), { enabled: hasSel }),
    'sl.sendBack': C('slide.sendBack', 'sendBack', () => ed().arrange('back'), { enabled: hasSel, key: 'Ctrl+Shift+[' }),
    'sl.alignObjLeft': C('slide.align.left', 'slAlignLeft', () => ed().align('left'), { enabled: hasSel }),
    'sl.alignObjCenter': C('slide.align.center', 'slAlignCenter', () => ed().align('center'), { enabled: hasSel }),
    'sl.alignObjRight': C('slide.align.right', 'slAlignRight', () => ed().align('right'), { enabled: hasSel }),
    'sl.alignObjTop': C('slide.align.top', 'slAlignTop', () => ed().align('top'), { enabled: hasSel }),
    'sl.alignObjMiddle': C('slide.align.middle', 'slAlignMiddle', () => ed().align('middle'), { enabled: hasSel }),
    'sl.alignObjBottom': C('slide.align.bottom', 'slAlignBottom', () => ed().align('bottom'), { enabled: hasSel }),
    'sl.distributeH': C('slide.align.distributeH', 'slDistributeH', () => ed().align('distributeH'), { enabled: () => has() && ed().selection.length > 2 }),
    'sl.distributeV': C('slide.align.distributeV', 'slDistributeV', () => ed().align('distributeV'), { enabled: () => has() && ed().selection.length > 2 }),
    'sl.group': C('slide.group', 'group', () => ed().group(), { enabled: () => has() && ed().selection.length > 1 }),
    'sl.ungroup': C('slide.ungroup', 'ungroup', () => ed().ungroup(), { enabled: () => hasSel() && ed().selected.some((el) => el.type === 'group') }),
    'sl.rotateRight': C('slide.rotateRight', 'rotateRight', () => ed().updateSelected('rotate', (el) => { el.rot = ((el.rot ?? 0) + 90) % 360; }), { enabled: hasSel }),
    'sl.rotateLeft': C('slide.rotateLeft', 'rotateLeft', () => ed().updateSelected('rotate', (el) => { el.rot = ((el.rot ?? 0) + 270) % 360; }), { enabled: hasSel }),
    'sl.flipH': C('slide.flipH', 'flipH', () => ed().updateSelected('flip', (el) => { el.flipH = !el.flipH; }), { enabled: hasSel }),
    'sl.flipV': C('slide.flipV', 'flipV', () => ed().updateSelected('flip', (el) => { el.flipV = !el.flipV; }), { enabled: hasSel }),
    'sl.lock': C('slide.lock', 'lock', () => ed().updateSelected('lock', (el) => { el.locked = !el.locked; }), { enabled: hasSel, checked: () => hasSel() && Boolean(ed().selected[0]?.locked) }),
    'sl.duplicate': C('slide.duplicate', 'duplicate', () => ed().duplicateSelected(), { enabled: hasSel, key: 'Ctrl+D' }),
    'sl.delete': C('action.delete', 'trash', () => ed().deleteSelected(), { enabled: hasSel }),
    'sl.editText': C('slide.editText', 'edit', () => ed().startEditing(ed().selection[0]), { enabled: () => hasSel() && ['text', 'shape'].includes(ed().selected[0]?.type) }),
  };
  // Diagrams, the master, sections, comments, clips, zooms, the show's tools, exports and views (slidemore.js).
  const more = slideMore(app, { ed, has, hasSel, C, panelState, dataUrl, chartDialog, keepInk: (e, inks) => draw.keepInk(e, inks) });
  Object.assign(commands, more.commands);
  // Connectors, ink, decorative text, picture tools, captions (drawing.js; the spreadsheet has them too).
  const draw = drawingPart(app, { ed, has, hasSel, C, shapeMenu: (anchor, apply) => shapeMenu(anchor, apply) });
  Object.assign(commands, draw.commands);

  // ───────────────────────── helpers that run commands

  async function slideshow(start) {
    const e = ed();
    if (!e) return;
    if (e.editing) e.finishEditing();
    await prepareShapes(e.pres);
    let inks = null;
    const at = await runSlideshow(e.pres, start, { onInk: (m) => { inks = m; }, labels: { prev: t('slide.prevSlide'), next: t('slide.nextSlide'), end: t('slide.endShow'), ended: t('slide.showEnded') } });
    if (app.activeEditor('slide') !== e) return;
    e.go(at);
    if (inks) await draw.keepInk(e, inks);
  }

  function layoutMenu(apply, anchor) {
    showMenu(LAYOUTS.map((id) => ({ label: t(`slide.layout.${id}`), icon: LAYOUT_ICONS[id], checked: ed()?.slide?.layout === id ? true : undefined, run: () => apply(id) })), anchor);
  }

  /** A new layout: placeholders come from the layout; typed text and other elements stay. */
  async function changeLayout(layout, reset = false) {
    const e = ed();
    const map = await app.core('slide.layouts', { width: e.pres.width, height: e.pres.height, theme: e.pres.theme, lang: getLanguage() });
    // The layout's placeholders carry their prompt as text: the slide gets them empty (the prompt is drawn while empty).
    const fresh = (map?.[layout] ?? []).map((el) => ({ ...el, id: newId(), text: el.text ? { ...el.text, paragraphs: (el.text.paragraphs ?? []).slice(0, 1).map((p) => ({ ...p, runs: (p.runs ?? [{}]).slice(0, 1).map((r) => ({ ...r, text: '' })) })) } : el.text }));
    e.change('layout', () => {
      const old = e.slide.elements;
      const placeholders = old.filter((el) => el.placeholder);
      const kept = old.filter((el) => !el.placeholder);
      const used = new Set();
      for (const el of fresh) {
        const match = placeholders.find((p) => !used.has(p) && (p.placeholder === el.placeholder || (p.placeholder === 'subtitle' && el.placeholder === 'body') || (p.placeholder === 'body' && el.placeholder === 'subtitle')));
        if (match) { used.add(match); if (plainText(match.text)) el.text = { ...el.text, paragraphs: match.text.paragraphs.map((p, i) => ({ ...p, runs: p.runs.map((r) => ({ ...(el.text?.paragraphs?.[Math.min(i, el.text.paragraphs.length - 1)]?.runs?.[0] ?? {}), text: r.text, bold: r.bold, italic: r.italic, underline: r.underline, color: r.color })) })) }; }
      }
      // Text in placeholders the new layout has no room for becomes ordinary text boxes.
      const leftovers = placeholders.filter((p) => !used.has(p) && plainText(p.text)).map((p) => ({ ...p, placeholder: null, type: 'text' }));
      e.slide.elements = [...fresh, ...leftovers, ...kept];
      e.slide.layout = layout;
    });
    app.refresh();
  }

  async function themeMenu(anchor) {
    const list = await ensureThemes();
    const current = ed()?.pres.theme?.id;
    showMenu(list.map((th) => ({ label: th.name, flag: `<span class="menu-swatch theme" style="background:linear-gradient(90deg, ${th.colors.lt1} 0 25%, ${th.colors.dk1} 25% 40%, ${th.colors.accent1} 40% 60%, ${th.colors.accent2} 60% 80%, ${th.colors.accent3} 80%)"></span>`, checked: th.id === current ? true : undefined, run: () => applyTheme(th) })), anchor);
  }

  async function applyTheme(theme) {
    const e = ed();
    const pres = await app.core('slide.applyTheme', { pres: e.pres, theme });
    e.replace('theme', pres);
    app.refresh();
  }

  function shapeMenu(anchor, apply = null) {
    ensureShapes().then(() => {
      const list = shapeList();
      const groups = SHAPE_GROUPS.map((g) => [g, list.filter((s) => (s.group ?? 'other') === g)]).filter(([, l]) => l.length);
      const run = (id) => (apply ? apply(id) : ed().setTool({ type: 'shape', shape: id }));
      const flag = (path) => `<svg class="menu-shape" viewBox="-6 -6 112 112" width="16" height="16"><path d="${escapeHtml(path)}" fill="none" stroke="currentColor" stroke-width="9"/></svg>`;
      showMenu(groups.map(([g, l]) => ({ label: t(`slide.shapes.${g}`), icon: 'slShapes', items: l.map((s) => ({ label: t(`shape.${s.id}`, null, s.id), flag: flag(s.path), run: () => run(s.id) })) })), anchor);
    });
  }

  function bulletMenu(anchor) {
    const chars = ['•', '◦', '▪', '■', '◆', '➢', '✓', '–', '★'];
    const schemes = ['arabicPeriod', 'arabicParenR', 'alphaLcPeriod', 'alphaUcPeriod', 'romanLcPeriod', 'romanUcPeriod'];
    const sample = { arabicPeriod: '1.', arabicParenR: '1)', alphaLcPeriod: 'a.', alphaUcPeriod: 'A.', romanLcPeriod: 'i.', romanUcPeriod: 'I.' };
    showMenu([
      { label: t('slide.noBullet'), icon: 'clear', run: bullet('none') },
      'sep',
      ...chars.map((c) => ({ label: `${c}  ${t('cmd.bullets')}`, icon: 'listBullet', run: bullet('char', c) })),
      'sep',
      ...schemes.map((s) => ({ label: `${sample[s]}  ${t('cmd.numbering')}`, icon: 'listNumber', run: bullet('number', s) })),
    ], anchor);
  }

  function symbolMenu(anchor) {
    const symbols = ['©', '®', '™', '°', '±', '×', '÷', '≠', '≤', '≥', '∞', '√', '∑', 'π', 'Ω', 'µ', '€', '£', '¥', '₩', '→', '←', '↑', '↓', '↔', '⇒', '♥', '★', '☆', '✓', '✗', '•', '…', '※', '§', '¶'];
    showMenu([...symbols.map((s) => ({ label: s, icon: 'symbol', run: () => typeText(s) })), 'sep', { label: t('draw.moreSymbols'), icon: 'symbol', run: () => moreSymbols() }], anchor);
  }

  /** The whole symbol window; the place in the text is kept while it is open. */
  async function moreSymbols() {
    const e = ed();
    const range = e.editing && getSelection()?.rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
    const picked = await openSymbols();
    if (!picked) return;
    if (e.editing && range) { e.editing.box.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(range); }
    typeText(picked);
  }
  function typeText(textValue) {
    const e = ed();
    if (e.editing) { e.editing.box.focus(); document.execCommand('insertText', false, textValue); return; }
    e.insert({ type: 'text', w: 120, h: 40, text: { paragraphs: [{ runs: [{ text: textValue, size: 24 }] }], vAlign: 'top', wrap: true } }, { label: 'insert' });
  }

  function insertField(kind) {
    const e = ed();
    if (kind === 'date') { typeText(new Date().toLocaleDateString(getLanguage() === 'ko' ? 'ko-KR' : 'en-US')); return; }
    if (e.editing) { e.editing.box.focus(); document.execCommand('insertHTML', false, '<span class="sp-field" data-field="slidenum" contenteditable="false">#</span>'); return; }
    e.insert({ type: 'text', x: e.pres.width - 120, y: e.pres.height - 44, w: 90, h: 28, placeholder: 'slideNumber', text: { paragraphs: [{ align: 'right', runs: [{ text: '', field: 'slidenum', size: 12, color: '#7f7f7f' }] }], vAlign: 'middle' } }, { label: 'slideNumber' });
  }

  async function tableDialog() {
    const v = await formDialog({ title: t('slide.table'), icon: 'table', fields: [
      { id: 'rows', label: t('table.rows'), icon: 'rowBelow', type: 'number', value: 3, min: 1, max: 50 },
      { id: 'cols', label: t('table.cols'), icon: 'colRight', type: 'number', value: 4, min: 1, max: 20 },
    ] });
    if (!v) return;
    const e = ed();
    const rows = Math.max(1, Math.min(50, Number(v.rows) || 3)); const cols = Math.max(1, Math.min(20, Number(v.cols) || 4));
    const w = Math.min(e.pres.width - 120, cols * 140); const rh = 34;
    e.insert({ type: 'table', w, h: rows * rh, table: { rows: Array.from({ length: rows }, () => Array.from({ length: cols }, () => ({ text: { paragraphs: [{ runs: [{ text: '', size: 14 }] }] } }))), colWidths: Array.from({ length: cols }, () => w / cols), rowHeights: Array.from({ length: rows }, () => rh), firstRow: true, bandRows: true } }, { label: 'table' });
  }

  /** Chart data as text: the first row is the categories, each further row a series (name, values…). */
  const chartToText = (chart) => [['', ...(chart.categories ?? [])].join('\t'), ...(chart.series ?? []).map((s) => [s.name, ...s.values].join('\t'))].join('\n');
  const textToChart = (value, base) => {
    const lines = value.replace(/\r/g, '').split('\n').filter((l) => l.trim()).map((l) => l.split(/\t|,/));
    if (!lines.length) return base;
    const [head, ...rest] = lines;
    return { ...base, categories: head.slice(1).map((c) => c.trim()), series: rest.map((r, i) => ({ name: r[0]?.trim() || `S${i + 1}`, values: r.slice(1).map((n) => Number(n) || 0), color: base.series?.[i]?.color })) };
  };

  async function chartDialog(existing = null) {
    const ko = getLanguage() === 'ko';
    const base = existing?.chart ?? { kind: 'column', title: ko ? '차트 제목' : 'Chart title', legend: 'bottom', categories: ko ? ['1분기', '2분기', '3분기', '4분기'] : ['Q1', 'Q2', 'Q3', 'Q4'], series: [{ name: ko ? '계열 1' : 'Series 1', values: [4.3, 2.5, 3.5, 4.5] }, { name: ko ? '계열 2' : 'Series 2', values: [2.4, 4.4, 1.8, 2.8] }, { name: ko ? '계열 3' : 'Series 3', values: [2, 2, 3, 5] }] };
    const preview = (chart) => chartSvg({ ...chart, colors: chart.series?.map((s, i) => s.color ?? ed().pres.theme?.colors?.[`accent${(i % 6) + 1}`]) }, 300, 190, { fontSize: 10 });
    const kinds = CHART_KINDS.map((k) => `<button type="button" class="chart-kind ${k === base.kind ? 'active' : ''}" data-kind="${k}" title="${escapeHtml(t(`chart.${k}`))}">${icon(chartIconOf(k))}</button>`).join('');
    const v = await bodyDialog({
      title: t(existing ? 'slide.editChart' : 'slide.chart'), glyph: 'chartIcon', width: 640,
      body: `<div class="chart-dialog"><div class="chart-kinds">${kinds}</div><div class="chart-dialog-body"><div class="chart-preview">${preview(base)}</div><div class="form-rows" style="--label-col:110px">${formRow('textTool', t('sheet.chartTitle'), `<input type="text" data-c="title" value="${escapeHtml(base.title ?? '')}"/>`)}${formRow('list', t('sheet.chartLegend'), `<select data-c="legend">${['right', 'bottom', 'top', 'left', 'none'].map((id) => opt(id, t(`chart.legend.${id}`), base.legend ?? 'bottom')).join('')}</select>`)}</div><label class="field-label">${escapeHtml(t('slide.chartData'))}</label><textarea class="chart-data" data-c="data" rows="7" spellcheck="false">${escapeHtml(chartToText(base))}</textarea></div></div>`,
      onMount: (box) => {
        let kind = base.kind;
        const read = () => textToChart(box.querySelector('[data-c="data"]').value, { ...base, kind, title: box.querySelector('[data-c="title"]').value, legend: box.querySelector('[data-c="legend"]').value });
        const redraw = () => { box.querySelector('.chart-preview').innerHTML = preview(read()); };
        box.addEventListener('click', (event) => { const b = event.target.closest('[data-kind]'); if (!b) return; kind = b.dataset.kind; box.querySelectorAll('.chart-kind').forEach((x) => x.classList.toggle('active', x === b)); redraw(); });
        box.addEventListener('input', redraw);
        box.readChart = read;
      },
      read: (box) => box.readChart(),
    });
    if (!v) return;
    const e = ed();
    if (existing) { e.updateSelected('chart', (el) => { if (el.id === existing.id) el.chart = v; }); return; }
    e.insert({ type: 'chart', w: 560, h: 340, chart: v }, { label: 'chart' });
  }

  async function linkDialog() {
    const e = ed();
    const current = e.selected[0]?.link ?? '';
    const places = more.placesIn(e);
    const inside = places.some(([value]) => value && value === current);
    const v = await formDialog({ title: t('slide.link'), icon: 'link', fields: [
      { id: 'place', label: t('slide.linkPlace'), icon: 'pagesPanel', type: 'select', value: inside ? current : '', options: places },
      { id: 'url', label: t('slide.linkAddress'), icon: 'link', value: inside ? '' : current, placeholder: 'https://', autofocus: true },
    ] });
    if (!v) return;
    if (v.place) v.url = v.place;
    if (e.editing) { e.editing.box.focus(); document.execCommand('createLink', false, v.url); e.editing.box.querySelectorAll('a[href]').forEach((a) => { a.dataset.link = a.getAttribute('href'); a.classList.add('sp-link'); }); return; }
    e.updateSelected('link', (el) => { el.link = v.url || undefined; for (const p of el.text?.paragraphs ?? []) for (const r of p.runs) { if (v.url) r.link = v.url; else delete r.link; } });
  }

  async function backgroundDialog() {
    const e = ed();
    const bg = e.slide.background ?? e.pres.theme?.background ?? { type: 'solid', color: '#ffffff' };
    let reset = false;
    const v = await bodyDialog({
      title: t('slide.background'), glyph: 'slBackground', width: 480,
      body: formRows([
        formRow('slBackground', t('slide.bgType'), `<select data-b="type">${['solid', 'gradient', 'image'].map((k) => opt(k, t(`slide.bg.${k}`), bg.type)).join('')}</select>`),
        formRow('fillColor', t('slide.color1'), `<input type="color" data-b="c1" value="${escapeHtml(bg.color ?? bg.stops?.[0]?.color ?? '#ffffff')}"/>`),
        formRow('fillColor', t('slide.color2'), `<input type="color" data-b="c2" value="${escapeHtml(bg.stops?.[1]?.color ?? '#dbe5f1')}"/>`),
        formRow('rotateRight', t('slide.angle'), `<input type="number" data-b="angle" min="0" max="359" value="${bg.angle ?? 90}"/>`),
        formRow('picture', t('slide.picture'), `<button type="button" class="dialog-button" data-b="pick">${icon('folderOpen')}<span>${escapeHtml(t('slide.choosePicture'))}</span></button>`),
        formRow('pagesPanel', t('slide.applyAll'), '<label class="switch-wrap"><input type="checkbox" data-b="all"/><span class="switch"></span></label>'),
      ]),
      onMount: (box) => {
        box.closest('.popup')?.querySelector('[data-dialog-button="reset"]')?.addEventListener('click', () => { reset = true; });
        box.querySelector('[data-b="pick"]').addEventListener('click', async () => { const file = await app.choosePicture(); if (file) { box.dataset.src = await dataUrl(file); box.querySelector('[data-b="type"]').value = 'image'; } });
        if (bg.type === 'image') box.dataset.src = bg.src;
      },
      read: (box) => {
        const q = (k) => box.querySelector(`[data-b="${k}"]`);
        const type = q('type').value;
        const value = type === 'gradient' ? { type, angle: Number(q('angle').value) || 0, stops: [{ pos: 0, color: q('c1').value }, { pos: 1, color: q('c2').value }] } : type === 'image' ? (box.dataset.src ? { type, src: box.dataset.src, fit: 'cover' } : null) : { type: 'solid', color: q('c1').value };
        return value ? { value, all: q('all').checked } : null;
      },
      extraButtons: [{ id: 'reset', label: t('slide.resetBackground'), icon: 'refresh' }],
    });
    if (reset) e.setSlide('background', { background: null });
    else if (v) e.setSlide('background', { background: v.value }, v.all);
  }

  async function sizeDialog() {
    const e = ed();
    const current = SIZES.find(([, w, h]) => w === e.pres.width && h === e.pres.height)?.[0] ?? 'custom';
    const v = await formDialog({ title: t('slide.size'), icon: 'slSize', fields: [
      { id: 'size', label: t('slide.size'), icon: 'slSize', type: 'select', value: current, options: [...SIZES.map(([id]) => [id, t(`slide.size.${id.replace(':', '_')}`)]), ['custom', t('slide.size.custom')]] },
      { id: 'w', label: t('insp.width'), icon: 'resetSize', type: 'number', value: Math.round(e.pres.width / 72 * 254) / 100, min: 2, max: 140, unit: 'cm' },
      { id: 'h', label: t('insp.height'), icon: 'resetSize', type: 'number', value: Math.round(e.pres.height / 72 * 254) / 100, min: 2, max: 140, unit: 'cm' },
      { id: 'scale', label: t('slide.scaleContent'), icon: 'zoomIn', type: 'checkbox', value: true },
    ] });
    if (!v) return;
    const preset = SIZES.find(([id]) => id === v.size);
    const w = preset ? preset[1] : (Number(v.w) / 2.54) * 72; const h = preset ? preset[2] : (Number(v.h) / 2.54) * 72;
    if (!(w > 50 && h > 50)) return;
    const kx = w / e.pres.width; const ky = h / e.pres.height;
    e.change('slideSize', () => {
      if (v.scale) {
        const k = Math.min(kx, ky); const ox = (w - e.pres.width * k) / 2; const oy = (h - e.pres.height * k) / 2;
        for (const slide of e.pres.slides) walk(slide.elements, (el) => { el.x = el.x * k + ox; el.y = el.y * k + oy; el.w *= k; el.h *= k; for (const p of el.text?.paragraphs ?? []) for (const r of p.runs) if (r.size) r.size = Math.max(1, Math.round(r.size * k * 2) / 2); });
      }
      e.pres.width = w; e.pres.height = h;
    }, { render: false });
    e.layout();
    app.refresh();
  }

  async function outlineDialog() {
    const e = ed();
    const current = (await app.core('slide.outline', { pres: e.pres }).catch(() => [])).map((s) => [s.title, ...(s.body ?? []).map((b) => `\t${b}`)].join('\n')).join('\n');
    const v = await bodyDialog({
      title: t('slide.fromOutline'), glyph: 'slOutline', width: 620,
      body: `<p class="dialog-note">${escapeHtml(t('slide.outlineHelp'))}</p><textarea class="outline-text" data-o="text" rows="16" spellcheck="false">${escapeHtml(current)}</textarea>`,
      onMount: (box) => box.querySelector('textarea').addEventListener('keydown', (event) => { if (event.key === 'Tab') { event.preventDefault(); event.target.setRangeText('\t', event.target.selectionStart, event.target.selectionEnd, 'end'); } }),
      read: (box) => box.querySelector('[data-o="text"]').value,
    });
    if (!v?.trim()) return;
    const pres = await app.core('slide.fromOutline', { text: v, lang: getLanguage(), theme: e.pres.theme });
    pres.width = e.pres.width; pres.height = e.pres.height;
    // The old sections counted the old slides: they go.
    e.replace('fromOutline', { ...e.pres, slides: pres.slides, sections: [] });
    app.refresh();
  }

  // ───────────────────────── menus and tool bars

  function menus(menuItems) {
    return {
      edit: [
        ...menuItems(['undo', 'redo', 'sep', 'cut', 'copy', 'paste', 'sep', 'sl.duplicate', 'sl.delete', 'selectAll', 'sep', 'find', 'replace', 'sep', 'settings']),
      ],
      insert: [
        ...menuItems(['sl.newSlide']),
        { label: t('slide.newSlideLayout'), icon: 'slLayoutContent', items: LAYOUTS.map((id) => ({ label: t(`slide.layout.${id}`), icon: LAYOUT_ICONS[id], disabled: !has(), run: () => ed().addSlide(id) })) },
        ...menuItems(['sl.duplicateSlide', 'sl.fromOutline', 'sl.reuseSlides', 'sep', 'sl.textBox', 'sl.drawText', 'sl.shape', 'sl.line', 'sl.arrow', 'sl.connector', 'sl.ink', 'sl.wordArt', 'sep', 'sl.picture', 'sl.photoAlbum', 'sl.icons', 'sl.table', 'sl.chart', 'sl.diagram', 'sl.equation', 'sep', 'sl.video', 'sl.audio', 'sep', 'sl.link', 'sl.actionButton', 'sl.zoom', 'sl.summaryZoom', 'sep', 'sl.comment', 'sl.symbol', 'sl.headerFooter', 'sl.slideNumber', 'sl.date']),
      ],
      format: [
        { label: t('submenu.font'), icon: 'font', items: menuItems(['sl.bold', 'sl.italic', 'sl.underline', 'sl.strike', 'sl.superscript', 'sl.subscript', 'sep', 'sl.fontGrow', 'sl.fontShrink', 'sep', 'sl.textColor', 'sl.highlight', 'sl.textEffects']) },
        { label: t('submenu.paragraph'), icon: 'paragraphMark', items: menuItems(['sl.alignLeft', 'sl.alignCenter', 'sl.alignRight', 'sl.alignJustify', 'sep', 'sl.bullets', 'sl.numbering', 'sl.bulletMenu', 'sl.indentMore', 'sl.indentLess', 'sl.lineSpacing', 'sep', 'sl.valign', 'sl.textDirection']) },
        { label: t('slide.shapeFormat'), icon: 'slShapes', items: menuItems(['sl.fill', 'sl.outline', 'sl.outlineWidth', 'sl.shadow', 'sl.changeShape', 'sep', 'sl.altText']) },
        { label: t('slide.picture'), icon: 'picture', items: menuItems(['sl.cropPicture', 'sl.cutShape', 'sl.pictureLook']) },
        { label: t('draw.clip'), icon: 'drCaptions', items: menuItems(['sl.trimClip', 'sl.captions']) },
        { label: t('slide.arrange'), icon: 'bringFront', items: menuItems(['sl.bringFront', 'sl.bringForward', 'sl.sendBackward', 'sl.sendBack', 'sep', 'sl.group', 'sl.ungroup', 'sep', 'sl.rotateRight', 'sl.rotateLeft', 'sl.flipH', 'sl.flipV', 'sep', 'sl.lock']) },
        { label: t('slide.alignObjects'), icon: 'slAlignCenter', items: menuItems(['sl.alignObjLeft', 'sl.alignObjCenter', 'sl.alignObjRight', 'sep', 'sl.alignObjTop', 'sl.alignObjMiddle', 'sl.alignObjBottom', 'sep', 'sl.distributeH', 'sl.distributeV']) },
        { label: t('slide.diagram'), icon: 'slDiagram', items: menuItems(['sl.diagramLayout', 'sl.diagramColors', 'sl.diagramText', 'sep', 'sl.diagramAddNode', 'sl.diagramDeleteNode', 'sl.diagramPromote', 'sl.diagramDemote']) },
        ...menuItems(['sl.tableStyle', 'sl.chartData']),
      ],
      design: menuItems(['sl.theme', 'sl.background', 'sl.size', 'sep', 'sl.layout', 'sl.resetSlide', 'sep', 'sl.masterView', 'sl.hideMaster', 'sl.headerFooter']),
      slides: [
        ...menuItems(['sl.newSlide', 'sl.duplicateSlide', 'sl.deleteSlide', 'sl.hideSlide', 'sep', 'sl.moveUp', 'sl.moveDown', 'sep']),
        { label: t('slide.sections'), icon: 'slSectionAdd', items: menuItems(['sl.addSection', 'sl.renameSection', 'sl.removeSection']) },
        ...menuItems(['sep', 'sl.transition', 'sl.animation', 'sl.motionPath', 'sl.animationPane', 'sl.animationPainter', 'sep', 'sl.showStart', 'sl.showCurrent', 'sl.presenterView', 'sl.rehearse', 'sl.setupShow', 'sep', 'sl.exportPictures', 'sl.exportVideo', 'sl.handouts']),
      ],
      review: menuItems(['spelling', 'sl.spelling', 'sep', 'hanja', 'hanjaToHangul', 'sep', 'sl.comment', 'sl.deleteComments']),
      view: [
        ...menuItems(['sl.normalView', 'sl.sorterView', 'sl.outlineView', 'sl.masterView', 'sep']),
        { label: t('submenu.zoom'), icon: 'zoomIn', items: menuItems(['zoomIn', 'zoomOut', 'zoom100', 'sep', 'fitPage']) },
        'sep', ...menuItems(['sl.grid', 'sl.guides', 'sl.addGuide', 'sep', 'sl.notes', 'sep', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep']),
        { label: `${t('cmd.themeMenu')}…`, icon: 'palette', run: () => app.run('themeMenu') },
        ...menuItems(['language', 'sep', 'home']),
      ],
    };
  }

  /** Right click on the slide or an element. */
  function contextMenu(e, event, hit) {
    let items;
    if (hit) {
      items = app.menuItems(['cut', 'copy', 'paste', 'sep', 'sl.editText', 'sl.duplicate', 'sl.delete', 'sep']);
      if (hit.type === 'table') {
        const td = event.target.closest('td[data-r]');
        const r = Number(td?.dataset.r ?? 0); const c = Number(td?.dataset.c ?? 0);
        items.push({ label: t('slide.tableMenu'), icon: 'table', items: [
          { label: t('cmd.rowAbove'), icon: 'rowAbove', run: () => e.change('table', () => addTableRow(hit, r)) },
          { label: t('cmd.rowBelow'), icon: 'rowBelow', run: () => e.change('table', () => addTableRow(hit, r + 1)) },
          { label: t('cmd.colLeft'), icon: 'colLeft', run: () => e.change('table', () => addTableCol(hit, c)) },
          { label: t('cmd.colRight'), icon: 'colRight', run: () => e.change('table', () => addTableCol(hit, c + 1)) },
          'sep',
          { label: t('cmd.rowDelete'), icon: 'rowDelete', run: () => e.change('table', () => deleteTableRow(hit, r)) },
          { label: t('cmd.colDelete'), icon: 'colDelete', run: () => e.change('table', () => deleteTableCol(hit, c)) },
        ] }, 'sep');
      }
      if (hit.type === 'chart') items.push({ label: t('slide.editChart'), icon: 'chartIcon', run: () => chartDialog(hit) }, ...app.menuItems(['sl.chartData']), 'sep');
      if (hit.type === 'table') items.push(...app.menuItems(['sl.tableStyle']), 'sep');
      if (hit.type === 'diagram') items.push({ label: t('slide.diagram'), icon: 'slDiagram', items: app.menuItems(['sl.diagramText', 'sl.diagramLayout', 'sl.diagramColors', 'sep', 'sl.diagramAddNode', 'sl.diagramDeleteNode', 'sl.diagramPromote', 'sl.diagramDemote']) }, 'sep');
      items.push(
        { label: t('slide.arrange'), icon: 'bringFront', items: app.menuItems(['sl.bringFront', 'sl.bringForward', 'sl.sendBackward', 'sl.sendBack']) },
        { label: t('slide.alignObjects'), icon: 'slAlignCenter', items: app.menuItems(['sl.alignObjLeft', 'sl.alignObjCenter', 'sl.alignObjRight', 'sep', 'sl.alignObjTop', 'sl.alignObjMiddle', 'sl.alignObjBottom', 'sep', 'sl.distributeH', 'sl.distributeV']) },
        ...app.menuItems(['sl.group', 'sl.ungroup', 'sep', ...draw.menuIds(hit), 'sl.altText', 'sep', 'sl.link', 'sl.animation', 'sl.motionPath', ...(hit.anim?.length ? ['sl.animationPainter'] : []), 'sl.comment', 'sl.lock']),
      );
      if (hit.link) items.push({ label: t('slide.openLink'), icon: 'hyperlink', run: () => app.openLink(hit.link) });
    } else {
      items = [...app.menuItems(['paste', 'sep', 'sl.newSlide', 'sl.duplicateSlide', 'sl.deleteSlide', 'sl.hideSlide', 'sep']),
        { label: t('slide.layout'), icon: 'slLayoutContent', items: LAYOUTS.map((id) => ({ label: t(`slide.layout.${id}`), icon: LAYOUT_ICONS[id], checked: e.slide.layout === id ? true : undefined, run: () => changeLayout(id) })) },
        ...app.menuItems(['sl.resetSlide', 'sl.background', 'sl.transition', 'sep', 'sl.comment', 'sl.hideMaster', 'sep', 'sl.grid', 'sl.guides', 'sl.addGuide'])];
    }
    items.push(...(app.extraMenu?.('slide') ?? []));
    openAt(e, event, items);
  }

  /** Shows a context menu; over a marked word its corrections come first. */
  function openAt(e, event, items) {
    const at = { left: event.clientX, top: event.clientY };
    const fixes = app.spellingMenu?.(event, (range, text) => e.correct(range, text));
    if (fixes) fixes.then((list) => showMenu([...list, ...items], at)); else showMenu(items, at);
  }
  /** Right click while typing in a shape. */
  function editingMenu(e, event) {
    event.preventDefault();
    openAt(e, event, app.menuItems(['cut', 'copy', 'paste', 'sep', 'sl.bold', 'sl.italic', 'sl.underline', 'sep', 'sl.link', 'sl.symbol']));
  }

  function thumbMenu(index, event) {
    const e = ed();
    if (index !== e.index) e.go(index);
    showMenu([...app.menuItems(['sl.newSlide', 'sl.duplicateSlide', 'sl.deleteSlide', 'sl.hideSlide', 'sep', 'sl.moveUp', 'sl.moveDown', 'sep']),
      { label: t('slide.layout'), icon: 'slLayoutContent', items: LAYOUTS.map((id) => ({ label: t(`slide.layout.${id}`), icon: LAYOUT_ICONS[id], run: () => changeLayout(id) })) },
      ...app.menuItems(['sl.background', 'sl.transition', 'sep', 'sl.addSection', 'sl.renameSection', 'sl.removeSection', 'sep', 'sl.showCurrent'])], { left: event.clientX, top: event.clientY });
  }

  const toolbar = [
    ['new', 'open', 'save', 'print'],
    ['undo', 'redo'],
    ['cut', 'copy', 'paste'],
    ['sl.newSlide', 'sl.layout', 'sl.theme'],
    ['sl.textBox', 'sl.shape', 'sl.picture', 'sl.table', 'sl.chart'],
    ['sl.diagram', 'sl.video', 'sl.comment'],
    ['sl.showStart', 'sl.presenterView', 'find', 'dictation'],
    ['zoom'],
  ];

  function renderFormatbar(host, h) {
    const fonts = fontNames(app);
    host.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">
      <div class="tool-group format-fields">
        <select id="sl-font" class="fb-font" data-icon="font" title="${escapeHtml(t('tip.font'))}" aria-label="${escapeHtml(t('tip.font'))}">${[...new Set(['Malgun Gothic', ...fonts])].map((f) => `<option value="${escapeHtml(f)}" data-font="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('')}</select>
        <span class="stepper fb-size" title="${escapeHtml(t('tip.fontSize'))}">
          <button class="tool-button stepper-button-tool" data-command="sl.fontShrink" title="${escapeHtml(h.tip('sl.fontShrink'))}" aria-label="${escapeHtml(t('cmd.fontShrink'))}">${icon('minus')}</button>
          <input class="stepper-value" id="sl-size" type="text" inputmode="decimal" value="18" aria-label="${escapeHtml(t('tip.fontSize'))}" />
          <span class="stepper-unit" aria-hidden="true">pt</span>
          <button class="tool-button stepper-button-tool" data-command="sl.fontGrow" title="${escapeHtml(h.tip('sl.fontGrow'))}" aria-label="${escapeHtml(t('cmd.fontGrow'))}">${icon('plus')}</button>
        </span>
      </div>
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['sl.bold', 'sl.italic', 'sl.underline', 'sl.strike'])}
      <div class="tool-group">${h.split('sl.textColor')}${h.split('sl.highlight')}</div>
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['sl.alignLeft', 'sl.alignCenter', 'sl.alignRight', 'sl.alignJustify'])}
      <div class="tool-group">${h.split('sl.bulletMenu', true, 'sl.bullets')}</div>
      ${h.group(['sl.numbering', 'sl.indentLess', 'sl.indentMore', 'sl.lineSpacing'])}
      <span class="tool-sep" aria-hidden="true"></span>
      <div class="tool-group">${h.split('sl.fill')}${h.split('sl.outline')}</div>
      ${h.group(['sl.bringFront', 'sl.sendBack', 'sl.group'])}
    </div></div>`;
  }

  function formatbarState(host) {
    const e = ed();
    for (const el of host.querySelectorAll('select, input')) el.disabled = !e;
    if (!e) return;
    const st = e.textState();
    app.setSelect(host.querySelector('#sl-font'), st.font || 'Malgun Gothic');
    const size = host.querySelector('#sl-size');
    if (size && document.activeElement !== size) size.value = String(st.size ?? 18);
  }

  function formatbarChange(el) {
    const e = ed();
    if (!e) return false;
    if (el.id === 'sl-font') { e.formatText('font', el.value); e.focus(); return true; }
    if (el.id === 'sl-size') { const n = parseFloat(el.value); if (n > 0) e.formatText('size', Math.min(400, n)); e.focus(); return true; }
    return false;
  }

  // ───────────────────────── panels

  const LEFT_TABS = () => [['slides', 'pagesPanel', t('slide.panel.slides')], ['outline', 'slOutline', t('slide.panel.outline')]];
  const RIGHT_TABS = () => [['format', 'slShapes', t('slide.panel.format')], ['slide', 'slBackground', t('slide.panel.slide')], ['transition', 'slTransition', t('slide.panel.transition')], ['animation', 'slAnimation', t('slide.panel.animation')], ['comments', 'slComment', t('slide.panel.comments'), ed()?.slide?.comments?.length || 0]];
  let thumbWidth = 168;

  function renderLeft(host, open) {
    const e = ed();
    const tab = panelState.left;
    let body = '';
    if (!e) body = empty('info', t('bottom.noDocument'));
    else if (tab === 'slides') {
      const heads = new Map((e.pres.sections ?? []).map((sec) => [sec.start, sec.name]));
      body = `<div class="slide-thumbs" data-thumbs>${e.pres.slides.map((s, i) => `${heads.has(i) ? `<div class="slide-section-head" data-act="section:${i}">${icon('slSectionAdd')}<span>${escapeHtml(heads.get(i))}</span></div>` : ''}<div class="slide-thumb ${i === e.index ? 'active' : ''} ${s.hidden ? 'hidden-slide' : ''}" data-act="slide:${i}" data-thumb="${i}" draggable="true" title="${escapeHtml(slideTitle(s) || t('slide.untitled'))}"><span class="thumb-num">${i + 1}${s.transition && s.transition.type !== 'none' ? `<span class="thumb-tr">${icon('slTransition')}</span>` : ''}</span><div class="thumb-box">${slideHtml(e.pres, s, thumbWidth).replace(/<span class="sp-field" data-field="slidenum">#<\/span>/g, String(i + 1))}</div></div>`).join('')}<button type="button" class="slide-thumb-add" data-act="addSlide" title="${escapeHtml(t('slide.newSlide'))}">${icon('plus')}</button></div>`;
    } else {
      body = `<div class="slide-outline">${e.pres.slides.map((s, i) => {
        const title = slideTitle(s);
        const rest = s.elements.filter((el) => el.text && el.placeholder !== 'title').flatMap((el) => (el.text.paragraphs ?? []).map((p) => ({ level: p.level ?? 0, text: p.runs.map((r) => r.text ?? '').join('') }))).filter((p) => p.text.trim());
        return `<button type="button" class="outline-slide ${i === e.index ? 'active' : ''}" data-act="slide:${i}"><span class="outline-num">${i + 1}</span>${icon('slLayoutContent')}<b>${escapeHtml(title || t('slide.untitled'))}</b></button>${rest.slice(0, 12).map((p) => `<div class="outline-line" style="padding-left:${44 + p.level * 14}px">${escapeHtml(p.text)}</div>`).join('')}`;
      }).join('')}</div>${buttons([['sl.fromOutline', 'slOutline', t('slide.fromOutline')]])}`;
    }
    host.innerHTML = sidePanel({ side: 'left', open, tabs: LEFT_TABS(), tab, body, glyph: 'navigator' });
    host.querySelectorAll('.slide-thumb .sp-slide').forEach((s) => fitText(s));
    wireThumbs(host);
    host.querySelector('.slide-thumb.active')?.scrollIntoView({ block: 'nearest' });
  }

  function wireThumbs(host) {
    const list = host.querySelector('[data-thumbs]');
    if (!list || list.dataset.wired) return;
    list.dataset.wired = '1';
    // The slides are drawn thumbWidth wide; the panel may be wider or narrower.
    const fit = () => { const box = list.querySelector('.thumb-box'); if (box?.clientWidth) list.style.setProperty('--thumb-zoom', box.clientWidth / thumbWidth); };
    fit();
    new ResizeObserver(() => requestAnimationFrame(fit)).observe(list);
    let from = -1;
    list.addEventListener('dragstart', (event) => { from = Number(event.target.closest('[data-thumb]')?.dataset.thumb ?? -1); event.dataTransfer.effectAllowed = 'move'; });
    list.addEventListener('dragover', (event) => { if (from < 0) return; event.preventDefault(); const over = event.target.closest('[data-thumb]'); list.querySelectorAll('.drop-before').forEach((n) => n.classList.remove('drop-before')); over?.classList.add('drop-before'); });
    list.addEventListener('drop', (event) => { event.preventDefault(); const over = event.target.closest('[data-thumb]'); const to = over ? Number(over.dataset.thumb) : ed().pres.slides.length - 1; if (from >= 0 && to !== from) ed().moveSlide(from, to > from ? to - 1 : to); from = -1; });
    list.addEventListener('dragend', () => { from = -1; list.querySelectorAll('.drop-before').forEach((n) => n.classList.remove('drop-before')); });
    list.addEventListener('contextmenu', (event) => { const th = event.target.closest('[data-thumb]'); if (!th) return; event.preventDefault(); thumbMenu(Number(th.dataset.thumb), event); });
    list.addEventListener('keydown', (event) => {
      const e = ed();
      if (event.key === 'Delete') { event.preventDefault(); app.run('sl.deleteSlide'); }
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); e.go(e.index + (event.key === 'ArrowDown' ? 1 : -1)); }
    });
  }

  /** The format tab for an element (the spreadsheet shows it too: sheet/shapes.js). */
  function formatBody(e, el) {
    const st = e.textState();
    const fonts = fontNames(app);
    const parts = [];
    parts.push(section('position', t('slide.sizePos'), [
      row('position', 'X', num('x', round(el.x), -5000, 10000, 1, 'pt')), row('position', 'Y', num('y', round(el.y), -5000, 10000, 1, 'pt')),
      row('resetSize', t('insp.width'), num('w', round(el.w), 1, 10000, 1, 'pt')), row('resetSize', t('insp.height'), num('h', round(el.h), 1, 10000, 1, 'pt')),
      row('rotateRight', t('slide.rotation'), num('rot', el.rot ?? 0, 0, 359, 1, '°')),
      buttons([['sl.rotateLeft', 'rotateLeft', t('slide.rotateLeft')], ['sl.rotateRight', 'rotateRight', t('slide.rotateRight')], ['sl.flipH', 'flipH', t('slide.flipH')], ['sl.flipV', 'flipV', t('slide.flipV')]], { compact: true }),
    ].join('')));
    if (el.type === 'shape' || el.type === 'text') {
      const fill = el.fill ?? { type: 'none' };
      parts.push(section('fillColor', t('slide.fill'), [
        row('fillColor', t('slide.fillType'), select('fillType', fill.type ?? 'none', [['none', t('slide.fill.none')], ['solid', t('slide.fill.solid')], ['gradient', t('slide.fill.gradient')]], 'fillColor')),
        fill.type === 'solid' ? row('fillColor', t('slide.color'), color('fillColor', fill.color, '#4472c4')) + row('opacity', t('slide.transparency'), num('fillAlpha', Math.round((1 - (fill.alpha ?? 1)) * 100), 0, 100, 5, '%')) : '',
        fill.type === 'gradient' ? row('fillColor', t('slide.color1'), color('grad1', fill.stops?.[0]?.color, '#4472c4')) + row('fillColor', t('slide.color2'), color('grad2', fill.stops?.[1]?.color, '#1f3864')) + row('rotateRight', t('slide.angle'), num('gradAngle', fill.angle ?? 90, 0, 359, 15, '°')) : '',
        el.type === 'shape' ? row('slShapes', t('slide.shapeKind'), `<button type="button" class="insp-shape" data-act="changeShape"><svg viewBox="-4 -4 108 108"><path d="${escapeHtml(shapePath(el.shape))}" fill="none" stroke="currentColor" stroke-width="6" vector-effect="non-scaling-stroke"/></svg><span>${escapeHtml(t(`shape.${el.shape}`, null, el.shape ?? 'rect'))}</span></button>`) : '',
      ].join('')));
    }
    if (['shape', 'text', 'image', 'line'].includes(el.type)) {
      const line = el.line;
      parts.push(section('slOutlineColor', t(el.type === 'line' ? 'slide.lineFormat' : 'slide.outlineColor'), [
        row('slOutlineColor', t('slide.color'), color('lineColor', line?.color, '#404040')),
        row('lineWeight', t('slide.lineWidth'), num('lineWidth', line?.width ?? 0, 0, 50, 0.25, 'pt')),
        row('linePattern', t('slide.dash'), select('lineDash', line?.dash ?? 'solid', DASH.map((d) => [d, t(`slide.dash.${d}`)]), 'linePattern')),
        el.type === 'line' ? row('slArrow', t('slide.arrowStart'), select('arrowTail', el.arrow?.tail ?? 'none', ARROWS.map((a) => [a, t(`slide.arrowKind.${a}`)]), 'slArrow')) + row('slArrow', t('slide.arrowEnd'), select('arrowHead', el.arrow?.head ?? 'none', ARROWS.map((a) => [a, t(`slide.arrowKind.${a}`)]), 'slArrow')) : '',
        row('shadow', t('slide.shadow'), toggle('shadow', Boolean(el.shadow))),
      ].join('')));
    }
    if (el.text || el.type === 'table') {
      parts.push(section('font', t('slide.text'), [
        row('font', t('sheet.fmt.fontName'), select('font', st.font || 'Malgun Gothic', [...new Set([st.font || 'Malgun Gothic', ...fonts])].map((f) => [f, f]), 'font')),
        row('fontUp', t('sheet.fmt.size'), num('size', st.size ?? 18, 1, 400, 1, 'pt')),
        buttons([['sl.bold', 'bold', t('cmd.bold')], ['sl.italic', 'italic', t('cmd.italic')], ['sl.underline', 'underline', t('cmd.underline')], ['sl.strike', 'strike', t('cmd.strike')]], { compact: true }),
        row('textColor', t('slide.textColor'), color('textColor', st.color, '#000000')),
        buttons([['sl.textEffects', 'textEffects', t('draw.textEffects')]]),
        row('alignLeft', t('sheet.fmt.hAlign'), seg('align', st.align ?? 'left', [['left', 'alignLeft', t('cmd.alignLeft')], ['center', 'alignCenter', t('cmd.alignCenter')], ['right', 'alignRight', t('cmd.alignRight')], ['justify', 'alignJustify', t('cmd.alignJustify')]])),
        el.text ? row('valignMiddle', t('sheet.fmt.vAlign'), seg('vAlign', el.text.vAlign ?? 'top', [['top', 'valignTop', t('sheet.v.top')], ['middle', 'valignMiddle', t('sheet.v.middle')], ['bottom', 'valignBottom', t('sheet.v.bottom')]])) : '',
        el.text ? row('autoSize', t('slide.autofit'), select('autofit', el.text.autofit ?? 'none', [['none', t('slide.autofit.none')], ['shrink', t('slide.autofit.shrink')], ['resize', t('slide.autofit.resize')]], 'autoSize')) : '',
        el.text ? row('textDirection', t('slide.vertical'), toggle('vertical', Boolean(el.text.vertical))) : '',
        el.text ? row('columns', t('slide.columns'), num('columns', el.text.columns ?? 1, 1, 6, 1)) : '',
      ].join('')));
    }
    const extra = more.formatSection(el);
    if (extra) parts.push(extra);
    const own = draw.formatSection(el);
    if (own) parts.push(own);
    if (el.type === 'table') parts.push(section('table', t('slide.table'), [row('tableHeader', t('slide.headerRow'), toggle('firstRow', el.table.firstRow !== false)), row('table', t('slide.bandRows'), toggle('bandRows', el.table.bandRows !== false)), actions([['tableAddRow', 'rowBelow', t('cmd.rowBelow')], ['tableAddCol', 'colRight', t('cmd.colRight')], ['tableDelRow', 'rowDelete', t('cmd.rowDelete')], ['tableDelCol', 'colDelete', t('cmd.colDelete')]])].join('')));
    if (el.type === 'chart') parts.push(section('chartIcon', t('slide.chart'), [row('chartIcon', t('sheet.chartType'), select('chartKind', el.chart.kind ?? 'column', CHART_KINDS.map((k) => [k, t(`chart.${k}`), chartIconOf(k)]), chartIconOf(el.chart.kind))), row('textTool', t('sheet.chartTitle'), text('chartTitle', el.chart.title ?? '')), row('list', t('sheet.chartLegend'), select('chartLegend', el.chart.legend ?? 'bottom', ['right', 'bottom', 'top', 'left', 'none'].map((id) => [id, t(`chart.legend.${id}`)]))), actions([['editChart', 'edit', t('slide.editChart')]])].join('')));
    parts.push(section('link', t('slide.more'), [row('tag', t('slide.name'), text('name', el.name ?? '')), draw.altRow(el), row('link', t('slide.link'), text('link', el.link ?? '')), row('lock', t('slide.lock'), toggle('locked', Boolean(el.locked))), actions([['sl.duplicate', 'duplicate', t('slide.duplicate')], ['sl.delete', 'trash', t('action.delete')]])].join('')));
    return parts.join('');
  }

  function renderRight(host, open) {
    const e = ed();
    let tab = panelState.right;
    let body = '';
    const el = e?.selected[0];
    if (!e) body = empty('info', t('bottom.noDocument'));
    else if (tab === 'format') {
      if (!el) body = `${empty('slShapes', t('slide.noSelection'))}${buttons([['sl.textBox', 'slTextBox', t('slide.textBox')], ['sl.shape', 'slShapes', t('slide.shape')], ['sl.connector', 'drConnector', t('draw.connector')], ['sl.wordArt', 'wordArt', t('draw.wordArt')], ['sl.picture', 'picture', t('slide.picture')], ['sl.table', 'table', t('slide.table')], ['sl.chart', 'chartIcon', t('slide.chart')]])}`;
      else body = formatBody(e, el);
    } else if (tab === 'slide') {
      const s = e.slide;
      const bg = s.background ?? e.pres.theme?.background ?? { type: 'solid', color: '#ffffff' };
      body = [
        section('slLayoutContent', t('slide.layout'), `<div class="layout-grid">${LAYOUTS.map((id) => `<button type="button" class="layout-tile ${s.layout === id ? 'active' : ''}" data-act="layout:${id}" title="${escapeHtml(t(`slide.layout.${id}`))}">${icon(LAYOUT_ICONS[id])}<span>${escapeHtml(t(`slide.layout.${id}`))}</span></button>`).join('')}</div>${actions([['sl.resetSlide', 'refresh', t('slide.resetSlide')]])}`),
        section('slBackground', t('slide.background'), [
          row('slBackground', t('slide.bgType'), select('bgType', bg.type, [['solid', t('slide.bg.solid')], ['gradient', t('slide.bg.gradient')], ['image', t('slide.bg.image')]], 'slBackground')),
          bg.type === 'gradient' ? row('fillColor', t('slide.color1'), color('bg1', bg.stops?.[0]?.color, '#ffffff')) + row('fillColor', t('slide.color2'), color('bg2', bg.stops?.[1]?.color, '#dbe5f1')) : row('fillColor', t('slide.color'), color('bgColor', bg.color, '#ffffff')),
          actions([['bgPicture', 'picture', t('slide.choosePicture')], ['bgReset', 'refresh', t('slide.resetBackground')], ['bgAll', 'pagesPanel', t('slide.applyAll')]]),
        ].join('')),
        section('palette', t('slide.theme'), `<div class="theme-grid" data-themes>${themes.map((th) => `<button type="button" class="theme-tile ${th.id === e.pres.theme?.id ? 'active' : ''}" data-act="theme:${escapeHtml(th.id)}" title="${escapeHtml(th.name)}" style="background:${th.background?.color ?? th.colors.lt1};color:${th.colors.dk1}"><b style="font-family:${escapeHtml(th.fonts?.majorLatin ?? '')}">Aa</b><span class="theme-bars">${[1, 2, 3, 4, 5, 6].map((n) => `<i style="background:${th.colors[`accent${n}`]}"></i>`).join('')}</span></button>`).join('') || `<div class="insp-note">${escapeHtml(t('slide.loading'))}</div>`}</div>`),
        section('docProps', t('slide.presentation'), [
          row('slSize', t('slide.size'), `<code>${Math.round(e.pres.width / 72 * 254) / 100} × ${Math.round(e.pres.height / 72 * 254) / 100} cm</code>`),
          actions([['sl.size', 'slSize', t('slide.size')]]),
          row('textTool', t('doc.title'), text('presTitle', e.pres.meta?.title ?? '')),
          row('user', t('doc.author'), text('presAuthor', e.pres.meta?.author ?? '')),
          row('slHide', t('slide.hideSlide'), toggle('hidden', Boolean(s.hidden))),
        ].join('')),
        more.slideTabExtra(e),
      ].join('');
      if (!themes.length) ensureThemes().then((list) => { if (list.length) app.renderPanels('right'); });
    } else if (tab === 'transition') {
      const tr = e.slide.transition ?? { type: 'none' };
      body = [
        section('slTransition', t('slide.transition'), `<div class="transition-grid">${TRANSITIONS.map((id) => `<button type="button" class="layout-tile ${(tr.type ?? 'none') === id ? 'active' : ''}" data-act="transition:${id}">${icon(id === 'none' ? 'close' : 'slTransition')}<span>${escapeHtml(t(`slide.tr.${id}`))}</span></button>`).join('')}</div>`),
        tr.type && tr.type !== 'none' ? section('hourglass', t('slide.timing'), [
          ['push', 'wipe', 'cover', 'uncover'].includes(tr.type) ? row('chevronRight', t('slide.direction'), select('trDir', tr.dir ?? 'l', ['l', 'r', 'u', 'd'].map((d) => [d, t(`slide.dir.${d}`)]))) : '',
          row('hourglass', t('slide.duration'), num('trDuration', tr.duration ?? 0.7, 0.1, 10, 0.1, 's')),
          row('pointer', t('slide.onClick'), toggle('trClick', tr.advanceOnClick !== false)),
          row('clock', t('slide.after'), num('trAfter', tr.advanceAfter ?? 0, 0, 3600, 1, 's')),
          actions([['trAll', 'pagesPanel', t('slide.applyAll')], ['trPreview', 'slPlay', t('slide.preview')]]),
        ].join('')) : '',
      ].join('');
    } else if (tab === 'comments') {
      body = more.commentsTab(e);
    } else {
      const pane = section('slAnimPane', t('slide.animationPane'), more.animationPane(e));
      if (!el) body = `${empty('slAnimation', t('slide.selectForAnimation'))}${pane}`;
      else {
        const list = el.anim ?? [];
        body = [
          section('slAnimation', t('slide.addAnimation'), ['entrance', 'emphasis', 'exit'].map((kind) => `<div class="anim-row"><span class="anim-kind ${kind}">${escapeHtml(t(`slide.anim.${kind}`))}</span><span class="anim-effects">${EFFECTS.filter((fx) => kind === 'emphasis' ? ['pulse', 'spin', 'grow', 'bounce'].includes(fx) : !['pulse', 'grow'].includes(fx)).map((fx) => `<button type="button" class="anim-chip" data-act="anim:${kind}:${fx}">${escapeHtml(t(`slide.fx.${fx}`))}</button>`).join('')}</span></div>`).join('')),
          section('list', t('slide.animations'), list.length ? list.map((a, i) => `<div class="anim-item"><span class="anim-kind ${a.kind}">${escapeHtml(t(`slide.anim.${a.kind}`))}</span><b>${escapeHtml(t(`slide.fx.${a.effect}`))}</b>
            ${select(`animTrigger:${i}`, a.trigger ?? 'click', [['click', t('slide.trigger.click')], ['with', t('slide.trigger.with')], ['after', t('slide.trigger.after')]])}
            ${num(`animDuration:${i}`, a.duration ?? 0.5, 0.1, 10, 0.1, 's')}
            ${['fly', 'wipe'].includes(a.effect) ? select(`animDir:${i}`, a.dir ?? 'd', ['l', 'r', 'u', 'd'].map((d) => [d, t(`slide.dir.${d}`)])) : ''}
            <button type="button" class="icon-button" data-act="animDel:${i}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`).join('') : `<div class="insp-note">${escapeHtml(t('slide.noAnimation'))}</div>`),
          actions([['animPreview', 'slPlay', t('slide.preview')], ['sl.motionPath', 'slMotionPath', t('slide.motionPath')]]),
          pane,
        ].join('');
      }
    }
    host.innerHTML = sidePanel({ side: 'right', open, tabs: RIGHT_TABS(), tab, body, glyph: 'inspector' });
  }

  function renderBottom(host, open) {
    const e = ed();
    const tab = panelState.bottom;
    let body;
    if (!e) body = bottomEmpty(t('bottom.noDocument'));
    else if (tab === 'notes') body = `<textarea class="slide-notes" data-f="notes" placeholder="${escapeHtml(t('slide.notesPlaceholder'))}" spellcheck="${app.spellcheck?.() ? 'true' : 'false'}">${escapeHtml(e.slide?.notes ?? '')}</textarea>`;
    else body = (panelState.found ?? []).length ? `<ol class="bottom-list">${panelState.found.slice(0, 1000).map((f) => `<li><button class="bottom-item" data-act="found:${f.slide}:${escapeHtml(f.id ?? '')}">${icon(f.notes ? 'slNotes' : 'search')}<span class="bottom-num">${f.slide + 1}</span><span>${escapeHtml(f.text)}</span></button></li>`).join('')}</ol>` : bottomEmpty(t('bottom.noResults'));
    host.innerHTML = bottomPanel({ open, tabs: [['notes', 'slNotes', t('slide.panel.notes')], ['found', 'search', t('sheet.panel.found'), (panelState.found ?? []).length]], tab, body });
  }

  // ───────────────────────── panel events

  async function onAct(act) {
    const e = ed();
    if (!e) return;
    const [kind, ...rest] = act.split(':');
    const arg = rest.join(':');
    const el = e.selected[0];
    switch (kind) {
      case 'slide': e.go(Number(arg)); return;
      case 'addSlide': e.addSlide(); return;
      case 'found': { const [s, id] = arg.split(':'); e.go(Number(s)); if (id) e.select(id); return; }
      case 'layout': changeLayout(arg); return;
      case 'theme': { const th = themes.find((x) => x.id === arg); if (th) applyTheme(th); return; }
      case 'transition': e.setSlide('transition', { transition: { ...(e.slide.transition ?? {}), type: arg, duration: e.slide.transition?.duration ?? 0.7 } }); app.renderPanels('right'); return;
      case 'trAll': e.setSlide('transition', { transition: e.slide.transition ?? { type: 'none' } }, true); return;
      case 'trPreview': case 'animPreview': await prepareShapes(e.pres); runSlideshow(e.pres, e.index, { labels: { ended: t('slide.showEnded') } }); return;
      case 'bgPicture': { const file = await app.choosePicture(); if (file) e.setSlide('background', { background: { type: 'image', src: await dataUrl(file), fit: 'cover' } }); app.renderPanels('right'); return; }
      case 'bgReset': e.setSlide('background', { background: null }); app.renderPanels('right'); return;
      case 'bgAll': e.setSlide('background', { background: e.slide.background ?? null }, true); return;
      case 'changeShape': app.run('sl.changeShape'); return;
      case 'editChart': if (el) chartDialog(el); return;
      case 'replacePicture': { const file = await app.choosePicture(); if (file) { const src = await dataUrl(file); e.updateSelected('picture', (x) => { x.src = src; }); } return; }
      case 'resetPicture': e.updateSelected('picture', (x) => { for (const k of ['crop', 'bright', 'contrast', 'opacity', 'shape', 'line', 'shadow']) delete x[k]; x.rot = 0; x.flipH = false; x.flipV = false; }); return;
      case 'clear': clearColor(arg); return;
      case 'tableAddRow': e.updateSelected('table', (x) => x.table && addTableRow(x, x.table.rows.length)); return;
      case 'tableAddCol': e.updateSelected('table', (x) => x.table && addTableCol(x, x.table.rows[0].length)); return;
      case 'tableDelRow': e.updateSelected('table', (x) => x.table && deleteTableRow(x, x.table.rows.length - 1)); return;
      case 'tableDelCol': e.updateSelected('table', (x) => x.table && deleteTableCol(x, x.table.rows[0].length - 1)); return;
      case 'anim': { const [animKind, effect] = arg.split(':'); e.updateSelected('animation', (x) => { x.anim = [...(x.anim ?? []), { kind: animKind, effect, trigger: 'click', duration: 0.5, delay: 0, dir: effect === 'fly' ? 'd' : effect === 'wipe' ? 'l' : undefined }]; }); app.renderPanels('right'); return; }
      case 'animDel': e.updateSelected('animation', (x) => { x.anim?.splice(Number(arg), 1); if (!x.anim?.length) delete x.anim; }); app.renderPanels('right'); return;
      default: if (await more.onAct(kind, arg, e)) return; if (commands[act]) app.run(act);
    }
  }

  /** The × beside a colour: no colour. */
  function clearColor(key) {
    const e = ed();
    if (key === 'textColor') e.formatText('color', null);
    else if (key === 'bgColor') e.setSlide('background', { background: null });
    else e.updateSelected(key, (x) => { if (key === 'fillColor') x.fill = { type: 'none' }; else if (key === 'lineColor') x.line = null; });
    app.renderPanels('right');
  }

  function onField(key, value, elInput) {
    const e = ed();
    if (!e) return;
    const n = Number(value);
    const checked = Boolean(elInput?.checked);
    if (more.onField(key, value, elInput, e) || draw.onField(key, value, elInput, e)) return;
    if (key === 'notes') { e.change('notes', () => { e.slide.notes = value; }, { render: false, merge: true }); return; }
    if (key === 'presTitle' || key === 'presAuthor') { e.change('props', () => { e.pres.meta = { ...(e.pres.meta ?? {}), [key === 'presTitle' ? 'title' : 'author']: value }; }, { render: false, merge: true }); return; }
    if (key === 'hidden') { e.setSlide('hideSlide', { hidden: checked }); return; }
    if (key === 'bgType') { const c = e.slide.background?.color ?? '#ffffff'; if (value === 'image') { onAct('bgPicture'); return; } e.setSlide('background', { background: value === 'gradient' ? { type: 'gradient', angle: 90, stops: [{ pos: 0, color: c }, { pos: 1, color: '#dbe5f1' }] } : { type: 'solid', color: c } }); app.renderPanels('right'); return; }
    if (key === 'bgColor') { e.setSlide('background', { background: { type: 'solid', color: value } }); return; }
    if (key === 'bg1' || key === 'bg2') { const bg = clone(e.slide.background ?? { type: 'gradient', angle: 90, stops: [{ pos: 0, color: '#ffffff' }, { pos: 1, color: '#dbe5f1' }] }); bg.stops[key === 'bg1' ? 0 : 1].color = value; e.setSlide('background', { background: bg }); return; }
    if (key.startsWith('tr')) {
      const tr = { ...(e.slide.transition ?? { type: 'fade' }) };
      if (key === 'trDir') tr.dir = value; if (key === 'trDuration') tr.duration = n || 0.7; if (key === 'trClick') tr.advanceOnClick = checked; if (key === 'trAfter') tr.advanceAfter = n > 0 ? n : null;
      e.setSlide('transition', { transition: tr });
      return;
    }
    if (key.startsWith('anim')) {
      const [field, index] = key.split(':');
      e.updateSelected('animation', (x) => { const a = x.anim?.[Number(index)]; if (!a) return; if (field === 'animTrigger') a.trigger = value; if (field === 'animDuration') a.duration = n || 0.5; if (field === 'animDir') a.dir = value; });
      return;
    }
    // Text formatting of the selected elements.
    if (key === 'font') { e.formatText('font', value); return; }
    if (key === 'size') { if (n > 0) e.formatText('size', n); return; }
    if (key === 'textColor') { e.formatText('color', value); return; }
    if (key === 'align') { e.formatText('align', value); return; }
    const geometry = { x: 'x', y: 'y', w: 'w', h: 'h', rot: 'rot' }[key];
    e.updateSelected(key, (x) => {
      if (geometry) { if (Number.isFinite(n) && (geometry !== 'w' && geometry !== 'h' || n > 0)) { if (geometry === 'x' || geometry === 'y') { const d = n - x[geometry]; walk([x], (k) => { k[geometry] += d; }); } else x[geometry] = n; } return; }
      switch (key) {
        case 'fillType': x.fill = value === 'none' ? { type: 'none' } : value === 'gradient' ? { type: 'gradient', angle: 90, stops: [{ pos: 0, color: x.fill?.color ?? '#4472c4' }, { pos: 1, color: darker(x.fill?.color ?? '#4472c4', 0.55) }] } : { type: 'solid', color: x.fill?.color ?? x.fill?.stops?.[0]?.color ?? '#4472c4' }; break;
        case 'fillColor': x.fill = { ...(x.fill ?? {}), type: 'solid', color: value }; break;
        case 'fillAlpha': x.fill = { ...(x.fill ?? { type: 'solid', color: '#4472c4' }), alpha: Math.max(0, Math.min(1, 1 - n / 100)) }; break;
        case 'grad1': case 'grad2': { const f = x.fill?.type === 'gradient' ? x.fill : { type: 'gradient', angle: 90, stops: [{ pos: 0, color: '#4472c4' }, { pos: 1, color: '#1f3864' }] }; f.stops[key === 'grad1' ? 0 : 1].color = value; x.fill = f; break; }
        case 'gradAngle': if (x.fill?.type === 'gradient') x.fill.angle = n; break;
        case 'lineColor': x.line = { width: 1, ...(x.line ?? {}), color: value }; break;
        case 'lineWidth': x.line = n > 0 ? { color: '#404040', ...(x.line ?? {}), width: n } : (x.type === 'line' ? { ...(x.line ?? {}), width: 0.25 } : null); break;
        case 'lineDash': x.line = { color: '#404040', width: 1, ...(x.line ?? {}), dash: value }; break;
        case 'arrowHead': x.arrow = { ...(x.arrow ?? {}), head: value }; break;
        case 'arrowTail': x.arrow = { ...(x.arrow ?? {}), tail: value }; break;
        case 'shadow': x.shadow = checked ? { color: '#000000', blur: 6, dx: 3, dy: 3, alpha: 0.35 } : null; break;
        case 'vAlign': if (x.text) x.text.vAlign = value; break;
        case 'autofit': if (x.text) x.text.autofit = value; break;
        case 'vertical': if (x.text) x.text.vertical = checked; break;
        case 'columns': if (x.text) x.text.columns = Math.max(1, n); break;
        case 'cropL': case 'cropT': case 'cropR': case 'cropB': x.crop = { ...(x.crop ?? {}), [key.slice(4).toLowerCase()]: Math.max(0, Math.min(0.9, n / 100)) }; break;
        case 'firstRow': if (x.table) x.table.firstRow = checked; break;
        case 'bandRows': if (x.table) x.table.bandRows = checked; break;
        case 'chartKind': if (x.chart) x.chart.kind = value; break;
        case 'chartTitle': if (x.chart) x.chart.title = value; break;
        case 'chartLegend': if (x.chart) x.chart.legend = value; break;
        case 'name': x.name = value; break;
        case 'link': x.link = value || undefined; break;
        case 'locked': x.locked = checked; break;
        default: break;
      }
    }, { merge: ['x', 'y', 'w', 'h', 'rot', 'name', 'link', 'chartTitle'].includes(key) });
    if (['fillType', 'shadow'].includes(key)) app.renderPanels('right');
  }

  function onSeg(key, value) { onField(key, value, { checked: false }); }

  function status(e) {
    const items = [];
    items.push(`<span class="status-item" title="${escapeHtml(t('slide.panel.slides'))}">${icon('pagesPanel')}<span>${escapeHtml(t('slide.status', { n: e.index + 1, total: e.pres.slides.length }))}</span></span>`);
    items.push(`<span class="status-item">${icon('slLayoutContent')}<span>${escapeHtml(t(`slide.layout.${e.slide?.layout ?? 'blank'}`))}</span></span>`);
    if (e.pres.theme?.name) items.push(`<span class="status-item">${icon('palette')}<span>${escapeHtml(e.pres.theme.name)}</span></span>`);
    if (e.selection.length) items.push(`<span class="status-item">${icon('pointer')}<span>${escapeHtml(t('slide.selected', { n: e.selection.length }))}</span></span>`);
    if (e.editing) items.push(`<span class="status-item modified">${icon('edit')}<span>${escapeHtml(t('slide.editingText'))}</span></span>`);
    if (e.slide?.hidden) items.push(`<span class="status-item">${icon('slHide')}<span>${escapeHtml(t('slide.hidden'))}</span></span>`);
    if (e.masterMode) items.push(`<button class="status-item modified" data-command="sl.masterView" title="${escapeHtml(t('slide.closeMaster'))}">${icon('slMaster')}<span>${escapeHtml(t('slide.masterEditing'))}</span></button>`);
    else if (e.view !== 'normal') items.push(`<button class="status-item" data-command="sl.normalView" title="${escapeHtml(t('slide.normalView'))}">${icon(e.view === 'sorter' ? 'slSorter' : 'slOutlineView')}<span>${escapeHtml(t(e.view === 'sorter' ? 'slide.sorterView' : 'slide.outlineView'))}</span></button>`);
    if (e.slide?.comments?.length) items.push(`<span class="status-item">${icon('slComment')}<span>${e.slide.comments.length}</span></span>`);
    return items.join('');
  }

  async function find(query, opts) {
    const e = ed();
    panelState.found = e && query ? e.findAll(query, opts) : [];
    if (panelState.found.length) { const f = panelState.found[0]; e.go(f.slide); if (f.id) e.select(f.id); }
    return panelState.found;
  }

  function replaceAll(query, replacement, opts) { return ed()?.replaceAll(query, replacement, opts) ?? 0; }

  /** HTML pages for printing / PDF: one slide a page (or handouts with notes). */
  async function printPages(e, { notes = false } = {}) {
    await prepareShapes(e.pres);
    const ratio = e.pres.height / e.pres.width;
    return e.pres.slides.filter((s) => !s.hidden).map((s) => {
      const html = slideHtml(e.pres, s, 1000).replace(/<span class="sp-field" data-field="slidenum">#<\/span>/g, String(e.pres.slides.indexOf(s) + 1));
      return notes ? `<section class="print-slide notes"><div class="print-slide-box" style="aspect-ratio:${1 / ratio}">${html}</div><div class="print-notes">${escapeHtml(s.notes ?? '')}</div></section>` : `<section class="print-slide"><div class="print-slide-box" style="aspect-ratio:${1 / ratio}">${html}</div></section>`;
    });
  }

  return {
    type: 'slide',
    commands,
    menuIcons: { edit: 'edit', insert: 'iconInsert', format: 'font', design: 'palette', slides: 'slPlay', review: 'trackChanges', view: 'eye' },
    menuOrder: ['file', 'edit', 'insert', 'format', 'design', 'slides', 'review', 'view', 'help'],
    menus,
    toolbar,
    renderFormatbar,
    formatbarState,
    formatbarChange,
    renderLeft, renderRight, renderBottom,
    leftTabs: LEFT_TABS, rightTabs: RIGHT_TABS,
    onAct, onField, onSeg,
    formatBody, shapeMenu, typeText, clearColor,
    drawIds: draw.menuIds,
    status,
    find,
    replaceAll,
    printPages,
    formats: SLIDE_FORMATS,
    defaultFormat: 'pptx',
    hooks: { contextMenu, editingMenu, editChart: (e, el) => chartDialog(el), pictureMenu: (e, el) => cropPicture(e, el), ...more.hooks, ...draw.hooks },
    handoutPages: (e, per, lines) => more.handoutPages(e, per, lines),
    ensure: ensureShapes,
    templates: async (reload = false) => { if (reload || !templates.length || templatesLang !== getLanguage()) { templatesLang = getLanguage(); templates = await app.core('slide.templates', { lang: templatesLang }).catch(() => []); } return templates; },
    create: (host, ctx, pres) => new SlideEditor(host, ctx, pres),
    setThumbWidth: (w) => { thumbWidth = w; },
  };
}

const round = (v) => Math.round((v ?? 0) * 10) / 10;
const clone = (v) => JSON.parse(JSON.stringify(v));
const dataUrl = (file) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
export { linePoints, lineFromPoints };
