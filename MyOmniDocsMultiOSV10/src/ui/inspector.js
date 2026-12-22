// The right panel, Pages' format inspector: four tabs —
//   Format    the paragraph style, the font, alignment and spacing, lists; and, when the caret is in
//             one, the table; when a picture, shape or equation is selected, that object
//   Layout    paper, orientation, margins, columns, headers and footers, page numbers
//   Document  properties (title, author …), the look (page colour, watermark, border, body font), counts
//   Review    tracked changes and comments
// Every field carries data-insp="key"; inspectorChange() applies it as one undo step.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as fmt from '../editor/format.js';
import { styleList } from '../editor/styles.js';
import { applyStyleTo } from '../wordformat.js';
import { tabsOf } from '../editor/tabs.js';
import * as tables from '../editor/tables.js';
import * as review from '../editor/review.js';
import { PAPERS } from '../domain/settings.js';
import { PT } from '../editor/docview.js';
import { SHAPE_KINDS, paintShape } from '../editor/shapes.js';
import { linesOf, setText } from '../editor/drawnlook.js';
import { fitGroup, groupHolding, isGroup, prepareDrawn } from '../editor/drawnedit.js';
import { moreOf, setMore } from '../editor/picturelook.js';
import { ALL_TABLE_STYLES } from '../editor/tablestyles.js';
import { styleName } from './tablewindows.js';
import { WRAPS, WRAP_ICONS, placementOf, setPlacement, isObject, tablePlacementOf } from '../editor/placement.js';

const TABS = [['format', 'formatShape'], ['layout', 'pageSetup'], ['document', 'docProps'], ['review', 'trackChanges']];

const row = (glyph, label, control, tip = '') => `<div class="insp-row" ${tip ? `title="${escapeHtml(tip)}"` : ''}><span class="insp-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="insp-control">${control}</span></div>`;
const num = (key, value, min, max, step, unit = '') => `<input type="number" data-insp="${key}" value="${Number.isFinite(value) ? Math.round(value * 100) / 100 : 0}" min="${min}" max="${max}" step="${step}" ${unit ? `data-unit="${escapeHtml(unit)}"` : ''}/>`;
const text = (key, value, placeholder = '') => `<input type="text" data-insp="${key}" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(placeholder)}" spellcheck="false"/>`;
const select = (key, value, options, glyph = '') => `<select data-insp="${key}" ${glyph ? `data-icon="${glyph}"` : ''}>${options.map(([v, label, ic]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? 'selected' : ''} ${ic ? `data-icon="${ic}"` : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
const COLOR_FALLBACK = { highlight: '#ffff00', shading: '#f2f2f2', cellShading: '#dae3f3', pageColor: '#ffffff', shapeFill: '#dae3f3', shapeStroke: '#404040' };
const color = (key, value) => `<span class="insp-color ${value ? '' : 'empty'}"><input type="color" data-insp="${key}" value="${/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : COLOR_FALLBACK[key] ?? '#000000'}"/><code>${escapeHtml(value || t('color.none'))}</code>${value ? `<button class="icon-button" data-insp-clear="${key}" title="${escapeHtml(t('color.none'))}" aria-label="${escapeHtml(t('color.none'))}">${icon('close')}</button>` : ''}</span>`;
const toggle = (key, on) => `<label class="switch-wrap"><input type="checkbox" data-insp="${key}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
const seg = (key, value, options) => `<span class="segmented insp-seg">${options.map(([v, glyph, label]) => `<button type="button" class="segment ${String(value) === String(v) ? 'active' : ''}" data-insp-seg="${key}" data-value="${v}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-pressed="${String(value) === String(v)}">${icon(glyph)}</button>`).join('')}</span>`;
/** Command buttons: icon and label (two to a line); `compact` → icons only (inside a row). */
const buttons = (list, { compact = false } = {}) => compact
  ? `<div class="insp-buttons compact">${list.map(([cmd, glyph, label]) => `<button type="button" class="icon-button insp-cmd" data-command="${cmd}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`).join('')}</div>`
  : `<div class="insp-buttons">${list.map(([cmd, glyph, label]) => `<button type="button" class="insp-cmd insp-button" data-command="${cmd}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</div>`;
/** A length in pt written in the unit of the settings. */
const PT_PER = { mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pt: 1 };
const length = (pt, unit) => `${Math.round((pt / (PT_PER[unit] ?? 1)) * 10) / 10} ${PT_PER[unit] ? unit : 'pt'}`;
const section = (glyph, title, body, cls = '') => `<section class="insp-section ${cls}"><h3>${icon(glyph)}<span>${escapeHtml(title)}</span></h3>${body}</section>`;

/** The root and block of the caret (from the last selection in the editor). */
function caret(app) {
  const range = app.lastRange();
  const v = app.view();
  if (!range || !v?.el.contains(range.startContainer)) return null;
  const root = fmt.editableRoot(range.startContainer);
  return root ? { root, range } : null;
}

/** Runs fn with the editor's selection restored (the panel had the focus). */
function withSelection(app, fn) {
  const range = app.lastRange();
  if (range) {
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }
  return fn();
}

// ───────────────────────── format

/** How the text goes around a picture, shape or equation, as in the DOCX layout options. */
function placementRows(el) {
  const place = placementOf(el);
  const aligns = place.wrap === 'square' ? ['left', 'right'] : ['left', 'center', 'right'];
  return [
    row('imageWrap', t('insp.wrap'), select('imgWrap', place.wrap, WRAPS.map((id) => [id, t(`wrap.${id}`), WRAP_ICONS[id]]), WRAP_ICONS[place.wrap])),
    place.wrap === 'square' || place.wrap === 'topBottom' ? row('alignLeft', t('insp.picAlign'), seg('imgAlign', place.align, aligns.map((id) => [id, { left: 'alignLeft', center: 'alignCenter', right: 'alignRight' }[id], t(`wrap.align.${id}`)]))) : '',
    place.wrap === 'behind' || place.wrap === 'front' ? row('chevronRight', t('insp.picX'), num('imgX', place.x, -2000, 2000, 1, 'pt'), t('insp.picXTip')) : '',
    place.wrap === 'behind' || place.wrap === 'front' ? row('chevronDown', t('insp.picY'), num('imgY', place.y, -2000, 2000, 1, 'pt'), t('insp.picYTip')) : '',
    place.wrap === 'inline' ? '' : row('margins', t('insp.picDist'), num('imgDist', place.dist, 0, 72, 1, 'pt')),
  ].join('');
}

/** The words in a shape (a drawn one keeps them in paragraphs). */
const shapeWords = (el) => (el.classList.contains('drawn') ? [...(linesOf(el)?.children ?? [])].map((p) => p.textContent).join('\n') : el.textContent);

function objectSection(app, el) {
  // A group of objects: where it stands; each of them has its own rows after a double click on it.
  if (isGroup(el)) return section('objectGroup', t('ox.group'), placementRows(el) + app.objects().objectRows(el, kit) + buttons([['objectUngroup', 'objectUngroup', t('cmd.objectUngroup')], ['insp:objDelete', 'trash', t('insp.deleteObject')]]), 'insp-object');
  if (el.tagName === 'IMG') {
    const w = parseFloat(el.style.width) || Math.round(el.getBoundingClientRect().width / app.view().zoom / PT);
    const h = parseFloat(el.style.height) || Math.round(el.getBoundingClientRect().height / app.view().zoom / PT);
    return section('picture', t('insp.picture'), [
      row('resetSize', t('insp.width'), num('imgWidth', w, 4, 2000, 1, 'pt')),
      row('resetSize', t('insp.height'), num('imgHeight', h, 4, 2000, 1, 'pt')),
      placementRows(el),
      row('textTool', t('insp.alt'), text('imgAlt', el.getAttribute('alt'))),
      row('notes', t('insp.caption'), text('imgCaption', el.dataset.caption)),
      app.objects().objectRows(el, kit),
      buttons([['insp:imgNatural', 'resetSize', t('insp.naturalSize')], ['insp:imgReplace', 'imageReplace', t('insp.replacePicture')], ['insp:objDelete', 'trash', t('insp.deleteObject')]]),
    ].join(''), 'insp-object');
  }
  if (el.classList.contains('shape')) {
    return section('shapes', t('insp.shape'), [
      row('shapes', t('insp.shapeKind'), select('shapeKind', el.dataset.shape, SHAPE_KINDS.map((k) => [k, t(`shape.${k}`)]), 'shapes')),
      row('resetSize', t('insp.width'), num('shapeW', Number(el.dataset.w) || 100, 4, 2000, 1, 'pt')),
      row('resetSize', t('insp.height'), num('shapeH', Number(el.dataset.h) || 60, 1, 2000, 1, 'pt')),
      row('fillColor', t('insp.fill'), color('shapeFill', el.dataset.fill)),
      row('lineColor', t('insp.stroke'), color('shapeStroke', el.dataset.stroke)),
      row('lineWeight', t('insp.strokeWidth'), num('shapeSW', Number(el.dataset.sw) || 1, 0, 20, 0.5, 'pt')),
      row('textTool', t('insp.shapeText'), text('shapeText', shapeWords(el))),
      placementRows(el),
      app.objects().objectRows(el, kit),
      buttons([['insp:objDelete', 'trash', t('insp.deleteObject')]]),
    ].join(''), 'insp-object');
  }
  if (el.classList.contains('math')) {
    // The TeX field and the equation editor's button share one row (an equation is deleted in the text, with the keys).
    const edit = `<button type="button" class="icon-button insp-cmd" data-command="insp:mathEdit" title="${escapeHtml(t('cmd.editEquation'))}" aria-label="${escapeHtml(t('cmd.editEquation'))}">${icon('equationEdit')}</button>`;
    return section('equation', t('insp.equation'), row('equation', t('form.tex'), `<span class="insp-inline">${text('mathTex', el.dataset.tex)}${edit}</span>`) + placementRows(el), 'insp-object');
  }
  return '';
}

/** What the rows of the table, picture and review tools are made with (wordobjects.js). */
const kit = { row, num, text, select, color, toggle, seg, buttons };

function tableSection(app, at) {
  const table = at.table;
  return section('table', t('insp.table'), [
    row('styles', t('insp.tableStyle'), select('tableStyle', table.dataset.style || 'plain', ALL_TABLE_STYLES.map((s) => [s, styleName(s)]), 'table')),
    row('tableBorders', t('insp.borders'), select('tableBorders', table.dataset.borders || 'grid', tables.TABLE_BORDERS.map((b) => [b, t(`borders.${b}`)]), 'tableBorders')),
    row('imageWrap', t('insp.wrap'), seg('tableWrap', tablePlacementOf(table).wrap, [['inline', 'table', t('wrap.tableInline')], ['square', 'imageWrap', t('wrap.square')], ['behind', 'objectBack', t('wrap.behind')], ['front', 'objectFront', t('wrap.front')]])),
    row('alignCenter', t('insp.tableAlign'), seg('tableAlign', tables.tableAlign(table), [['left', 'textAlignLeft', t('cmd.alignLeft')], ['center', 'textAlignCenter', t('cmd.alignCenter')], ['right', 'textAlignRight', t('cmd.alignRight')]])),
    row('tableHeader', t('insp.headerRows'), num('headerRows', tables.headerRows(table), 0, Math.max(1, table.rows.length), 1)),
    row('cellShading', t('insp.cellShading'), color('cellShading', fmt.rgbToHex(at.cell.style.backgroundColor))),
    row('valignMiddle', t('insp.cellAlign'), seg('cellAlign', at.cell.style.verticalAlign || 'top', [['top', 'valignTop', t('valign.top')], ['middle', 'valignMiddle', t('valign.middle')], ['bottom', 'valignBottom', t('valign.bottom')]])),
    app.objects().tableRows(at, kit),
    row('textTool', t('insp.caption'), text('tableCaption', table.querySelector('caption')?.textContent ?? '')),
    buttons([['rowAbove', 'rowAbove', t('cmd.rowAbove')], ['rowBelow', 'rowBelow', t('cmd.rowBelow')], ['colLeft', 'colLeft', t('cmd.colLeft')], ['colRight', 'colRight', t('cmd.colRight')], ['deleteRow', 'rowDelete', t('cmd.deleteRow')], ['deleteCol', 'colDelete', t('cmd.deleteCol')], ['mergeCells', 'mergeCells', t('cmd.mergeCells')], ['mergeRight', 'mergeCells', t('cmd.mergeRight')], ['splitCell', 'splitCell', t('cmd.splitCell')], ['sortAsc', 'sortRows', t('cmd.sortAsc')], ['deleteTable', 'tableDelete', t('cmd.deleteTable')]]),
  ].join(''));
}

function formatTab(app) {
  const c = caret(app);
  const object = app.selectedObject();
  const parts = [];
  if (object && app.view().el.contains(object)) parts.push(objectSection(app, object));
  if (!c) return parts.join('') + `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('insp.placeCaret'))}</span></div>`;
  const { root } = c;
  const block = fmt.selectedBlocks(root)[0];
  const m = fmt.currentMarks();
  const list = fmt.currentList(root);
  const fonts = app.fonts();
  const fontValue = fonts.find((f) => f.toLowerCase() === m.font.toLowerCase()) ?? m.font;
  const fontOptions = [...new Set([fontValue, ...fonts])].filter(Boolean).map((f) => [f, f]);
  parts.push(section('styles', t('insp.style'), row('styles', t('insp.paragraphStyle'), select('style', fmt.blockStyle(block), styleList(app.doc()?.model)))));
  parts.push(section('font', t('insp.font'), [
    row('font', t('insp.fontFamily'), `<select data-insp="font" data-icon="font">${fontOptions.map(([v, l]) => `<option value="${escapeHtml(v)}" data-font="${escapeHtml(v)}" ${v === fontValue ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select>`),
    row('fontUp', t('insp.fontSize'), num('size', m.size, 1, 400, 0.5, 'pt')),
    `<div class="insp-marks">${[['bold', 'bold', m.bold], ['italic', 'italic', m.italic], ['underline', 'underline', m.underline], ['strike', 'strike', m.strike], ['superscript', 'superscript', m.sup], ['subscript', 'subscript', m.sub], ['smallCaps', 'smallCaps', m.smallCaps], ['allCaps', 'caseChange', m.caps]].map(([cmd, glyph, on]) => `<button type="button" class="icon-button insp-cmd ${on ? 'active' : ''}" data-command="${cmd}" aria-pressed="${on}" title="${escapeHtml(t(app.commands[cmd].label))}" aria-label="${escapeHtml(t(app.commands[cmd].label))}">${icon(glyph)}</button>`).join('')}</div>`,
    row('textColor', t('insp.color'), color('color', m.color)),
    row('highlight', t('insp.highlight'), color('highlight', m.highlight)),
    row('letterSpacing', t('insp.spacing'), num('letterSpacing', m.spacing, -5, 50, 0.5, 'pt')),
  ].join('')));
  parts.push(section('paragraphMark', t('insp.paragraph'), [
    row('textAlignLeft', t('insp.align'), seg('align', fmt.currentAlign(root), [['left', 'textAlignLeft', t('cmd.alignLeft')], ['center', 'textAlignCenter', t('cmd.alignCenter')], ['right', 'textAlignRight', t('cmd.alignRight')], ['justify', 'alignJustify', t('cmd.alignJustify')]])),
    row('lineSpacing', t('insp.lineSpacing'), num('lineSpacing', fmt.currentLineSpacing(root), 0.5, 5, 0.05, '×')),
    row('paraSpacing', t('insp.spaceBefore'), num('spaceBefore', fmt.currentSpacing(root, 'before'), 0, 200, 1, 'pt')),
    row('paraSpacing', t('insp.spaceAfter'), num('spaceAfter', fmt.currentSpacing(root, 'after'), 0, 200, 1, 'pt')),
    row('indentMore', t('insp.indentLeft'), num('indentLeft', fmt.currentIndent(root, 'left'), 0, 400, 1, 'pt')),
    row('indentLess', t('insp.indentRight'), num('indentRight', fmt.currentIndent(root, 'right'), 0, 400, 1, 'pt')),
    row('indentMore', t('insp.indentFirst'), num('indentFirst', fmt.currentIndent(root, 'first'), -200, 200, 1, 'pt')),
    row('fillColor', t('insp.shading'), color('shading', fmt.rgbToHex(block?.style.backgroundColor ?? ''))),
    row('pageBorder', t('insp.border'), select('border', borderKind(block), [['', t('border.none')], ['1pt solid #404040', t('border.thin')], ['2pt solid #404040', t('border.thick')], ['3pt double #404040', t('border.double')], ['1pt dashed #808080', t('border.dashed')]], 'pageBorder')),
    row('pageBreak', t('insp.breakBefore'), toggle('breakBefore', block?.style.breakBefore === 'page')),
    row('keepNext', t('insp.keepNext'), toggle('keepNext', fmt.keptWithNext(block))),
    row('keepLines', t('insp.keepLines'), toggle('keepLines', block?.style.breakInside === 'avoid')),
    row('dropCap', t('insp.dropCap'), select('dropCap', String(fmt.currentDropCap(root)), [['0', t('dropCap.none')], ...[2, 3, 4, 5].map((n) => [String(n), t('dropCap.lines', { n })])], 'dropCap')),
    row('arrowStart', t('insp.rtl'), toggle('rtl', block?.style.direction === 'rtl')),
    row('tabStops', t('insp.tabs'), `<span class="insp-tabs"><span class="muted">${escapeHtml(tabsOf(block).map((tab) => length(tab.pos, app.state.settings.unit)).join(', ') || t('tabs.leader.none'))}</span>${buttons([['tabs', 'tabStops', t('cmd.tabs')]], { compact: true })}</span>`),
  ].join('')));
  parts.push(section('listBullet', t('insp.list'), [
    row('listBullet', t('insp.listKind'), select('listKind', !list ? 'none' : list.task ? 'check' : list.ordered ? 'number' : 'bullet', [['none', t('list.none'), 'paragraphMark'], ['bullet', t('list.bullet'), 'listBullet'], ['number', t('list.number'), 'listNumber'], ['check', t('list.check'), 'listCheck']])),
    list && !list.task ? row('listNumber', t('insp.listFormat'), select('listFormat', list.format, (list.ordered ? fmt.NUMBER_FORMATS : fmt.BULLET_FORMATS).map((f) => [f, t(`listFormat.${f}`)]))) : '',
    list?.ordered ? row('listNumber', t('insp.listStart'), num('listStart', Number(fmt.selectedBlocks(root)[0]?.closest('ol')?.getAttribute('start') ?? 1), 1, 9999, 1)) : '',
    buttons([['outdent', 'indentLess', t('cmd.outdent')], ['indent', 'indentMore', t('cmd.indent')]]),
  ].join('')));
  const at = tables.caretCell(root);
  if (at) parts.push(tableSection(app, at));
  return parts.join('');
}

function borderKind(block) {
  const b = block?.style.border ?? '';
  if (!b) return '';
  if (b.includes('double')) return '3pt double #404040';
  if (b.includes('dashed')) return '1pt dashed #808080';
  return parseFloat(b) >= 2 ? '2pt solid #404040' : '1pt solid #404040';
}

// ───────────────────────── layout

function layoutTab(app) {
  const doc = app.doc();
  const page = app.sectionPage();
  const landscape = page.width > page.height;
  const paper = Object.entries(PAPERS).find(([, [w, h]]) => Math.abs(Math.min(page.width, page.height) - w) < 0.6 && Math.abs(Math.max(page.width, page.height) - h) < 0.6)?.[0] ?? 'custom';
  const v = app.view();
  const sections = v.body.querySelectorAll(':scope > hr.section-break').length + 1;
  const note = sections > 1 ? `<p class="insp-note insp-section-note">${icon('sectionBreak')}<span>${escapeHtml(t('insp.sectionNote', { n: v.caretSection() + 1, total: sections }))}</span></p>` : '';
  return note + [
    section('paperSize', t('insp.paper'), [
      row('paperSize', t('insp.paperSize'), select('paper', paper, [...Object.keys(PAPERS).map((id) => [id, t(`paper.${id}`)]), ['custom', t('paper.custom')]], 'paperSize')),
      row('orientation', t('insp.orientation'), seg('orientation', landscape ? 'landscape' : 'portrait', [['portrait', 'paperSize', t('layout.portrait')], ['landscape', 'orientation', t('layout.landscape')]])),
      row('resetSize', t('insp.width'), num('pageWidth', page.width, 50, 1200, 0.5, 'mm')),
      row('resetSize', t('insp.height'), num('pageHeight', page.height, 50, 1200, 0.5, 'mm')),
    ].join('')),
    section('margins', t('insp.margins'), [
      row('margins', t('insp.marginPreset'), select('marginPreset', '', [['', t('margins.choose')], ...Object.keys(app.marginPresets).map((id) => [id, t(`margins.${id}`)])], 'margins')),
      row('valignTop', t('insp.marginTop'), num('marginTop', page.marginTop, 0, 200, 0.5, 'mm')),
      row('valignBottom', t('insp.marginBottom'), num('marginBottom', page.marginBottom, 0, 200, 0.5, 'mm')),
      row('textAlignLeft', t('insp.marginLeft'), num('marginLeft', page.marginLeft, 0, 200, 0.5, 'mm')),
      row('textAlignRight', t('insp.marginRight'), num('marginRight', page.marginRight, 0, 200, 0.5, 'mm')),
    ].join('')),
    section('columns', t('insp.columns'), [
      row('columns', t('insp.columnCount'), num('columns', page.columns || 1, 1, 6, 1)),
      row('columns', t('insp.columnGap'), num('columnGap', page.columnGap ?? 12.7, 0, 100, 0.5, 'mm')),
      row('columnLine', t('insp.columnLine'), toggle('columnLine', Boolean(page.columnLine))),
      // (A section after the first can go on on the page of the one before it.)
      app.view()?.caretSection() > 0 ? row('sectionContinuous', t('insp.continuous'), toggle('sectionContinuous', Boolean(page.continuous))) : '',
    ].join('')),
    section('header', t('insp.headerFooter'), [
      row('header', t('insp.headerDistance'), num('headerDistance', page.headerDistance ?? 12.7, 0, 100, 0.5, 'mm')),
      row('footer', t('insp.footerDistance'), num('footerDistance', page.footerDistance ?? 12.7, 0, 100, 0.5, 'mm')),
      row('pageNumber', t('insp.differentFirst'), toggle('differentFirst', doc.model.differentFirst)),
      row('oddEven', t('insp.differentOddEven'), toggle('differentOddEven', doc.model.differentOddEven)),
      row('pageNumber', t('insp.startNumber'), num('startNumber', page.startNumber || 1, 1, 9999, 1)),
      buttons([['editHeader', 'header', t('cmd.editHeader')], ['editFooter', 'footer', t('cmd.editFooter')], ['pageNumber', 'pageNumber', t('cmd.pageNumber')], ['pageNumberTotal', 'pagesPanel', t('cmd.pageNumberTotal')]]),
    ].join('')),
  ].join('');
}

// ───────────────────────── document

function documentTab(app) {
  const doc = app.doc();
  const meta = doc.model.meta;
  const look = doc.model.look;
  const fonts = app.fonts();
  const v = app.view();
  const words = (`${v.body.innerText} ${v.notes.innerText}`.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) ?? []).length;
  const chars = v.body.innerText.replace(/\n/g, '').length;
  return [
    section('docProps', t('insp.properties'), [
      row('docProps', t('meta.title'), text('metaTitle', meta.title)),
      row('user', t('meta.author'), text('metaAuthor', meta.author)),
      row('tag', t('meta.subject'), text('metaSubject', meta.subject)),
      row('key', t('meta.keywords'), text('metaKeywords', meta.keywords)),
      row('notes', t('meta.description'), text('metaDescription', meta.description)),
      row('globe', t('meta.language'), select('metaLanguage', meta.language || 'ko', [['ko', '한국어'], ['en', 'English'], ['ja', '日本語'], ['zh', '中文'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español']], 'globe')),
      meta.created ? row('calendar', t('meta.created'), `<span class="insp-value">${escapeHtml(meta.created.replace('T', ' '))}</span>`) : '',
      meta.modified ? row('clock', t('meta.modified'), `<span class="insp-value">${escapeHtml(meta.modified.replace('T', ' '))}</span>`) : '',
    ].join('')),
    section('pageColor', t('insp.look'), [
      row('font', t('insp.bodyFont'), `<select data-insp="lookFont" data-icon="font">${fonts.map((f, i) => `<option value="${i === 0 ? '' : escapeHtml(f)}" ${i ? `data-font="${escapeHtml(f)}"` : ''} ${(i === 0 ? '' : f) === (look.font || '') ? 'selected' : ''}>${escapeHtml(f)}</option>`).join('')}</select>`),
      row('fontUp', t('insp.bodySize'), num('lookSize', look.fontSize || 11, 6, 72, 0.5, 'pt')),
      row('pageColor', t('insp.pageColor'), color('pageColor', look.pageColor)),
      row('watermark', t('insp.watermark'), text('watermark', look.watermark, t('insp.watermarkHint'))),
      row('pageBorder', t('insp.pageBorder'), select('pageBorder', look.pageBorder || '', [['', t('border.none')], ['1pt solid #404040', t('border.thin')], ['3pt solid #2f5496', t('border.thick')], ['4pt double #404040', t('border.double')], ['2pt dashed #808080', t('border.dashed')]], 'pageBorder')),
      row('lineNumbers', t('insp.lineNumbers'), toggle('lineNumbers', look.lineNumbers)),
      row('hyphenate', t('insp.hyphenate'), toggle('hyphenate', look.hyphenate)),
      row('letterSpacing', t('insp.halfSpaces'), toggle('halfSpaces', look.x?.halfSpaces)),
    ].join('')),
    section('docStats', t('insp.counts'), `<dl class="insp-stats"><dt>${escapeHtml(t('stats.pages'))}</dt><dd>${v.pages}</dd><dt>${escapeHtml(t('stats.words'))}</dt><dd>${words.toLocaleString()}</dd><dt>${escapeHtml(t('stats.characters'))}</dt><dd>${chars.toLocaleString()}</dd><dt>${escapeHtml(t('stats.paragraphs'))}</dt><dd>${v.body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li').length.toLocaleString()}</dd></dl>${buttons([['wordCount', 'wordCount', t('cmd.wordCount')]])}`),
  ].join('');
}

// ───────────────────────── review

function reviewTab(app) {
  const v = app.view();
  const s = app.settings();
  const changes = app.objects().shownChanges(v);
  const comments = app.objects().shownComments(v).filter((c) => !c.sign);
  const changeRows = changes.slice(0, 200).map((c, i) => `<div class="insp-change ${c.kind}">
      <button class="insp-change-text" data-review-change="${i}" title="${escapeHtml(c.text)}">${icon(c.kind === 'ins' ? 'plus' : 'minus', 'icon tiny')}<span>${escapeHtml(c.text.slice(0, 60))}</span></button>
      <small>${escapeHtml(c.author)} · ${escapeHtml((c.date ?? '').replace('T', ' '))}</small>
      <span class="insp-change-actions"><button class="icon-button" data-review-accept="${i}" title="${escapeHtml(t('cmd.acceptChange'))}" aria-label="${escapeHtml(t('cmd.acceptChange'))}">${icon('check')}</button><button class="icon-button" data-review-reject="${i}" title="${escapeHtml(t('cmd.rejectChange'))}" aria-label="${escapeHtml(t('cmd.rejectChange'))}">${icon('close')}</button></span>
    </div>`).join('');
  const commentRows = comments.map((c) => `<article class="insp-comment ${c.done ? 'done' : ''}" data-comment-card="${escapeHtml(c.id)}">
      <header>${icon('user', 'icon tiny')}<b>${escapeHtml(c.author || t('review.defaultAuthor'))}</b><small>${escapeHtml((c.date ?? '').replace('T', ' '))}</small><span class="grow"></span>
        <button class="icon-button" data-comment-resolve="${escapeHtml(c.id)}" title="${escapeHtml(t(c.done ? 'review.reopen' : 'review.resolve'))}" aria-label="${escapeHtml(t(c.done ? 'review.reopen' : 'review.resolve'))}">${icon(c.done ? 'refresh' : 'commentResolve')}</button>
        <button class="icon-button" data-comment-delete="${escapeHtml(c.id)}" title="${escapeHtml(t('review.delete'))}" aria-label="${escapeHtml(t('review.delete'))}">${icon('trash')}</button></header>
      <button class="insp-comment-quote" data-comment-go="${escapeHtml(c.id)}" title="${escapeHtml(t('review.goTo'))}">“${escapeHtml(c.quote)}”</button>
      <textarea data-comment-text="${escapeHtml(c.id)}" rows="2" aria-label="${escapeHtml(t('form.comment'))}">${escapeHtml(c.text)}</textarea>
      ${c.replies.map((r, i) => `<div class="insp-reply">${icon('reply', 'icon tiny')}<b>${escapeHtml(r.author ?? '')}</b><span>${escapeHtml(r.text ?? '')}</span><button type="button" class="icon-button" data-reply-delete="${escapeHtml(c.id)}" data-n="${i}" title="${escapeHtml(t('review.deleteReply'))}" aria-label="${escapeHtml(t('review.deleteReply'))}">${icon('close')}</button></div>`).join('')}
      <label class="nav-field insp-reply-field">${icon('reply')}<input type="text" data-comment-reply="${escapeHtml(c.id)}" placeholder="${escapeHtml(t('review.replyHint'))}" aria-label="${escapeHtml(t('review.replyHint'))}"/></label>
    </article>`).join('');
  return [
    section('trackChanges', t('insp.trackChanges'), [
      row('trackChanges', t('cmd.trackChanges'), `<label class="switch-wrap"><input type="checkbox" data-insp="trackChanges" ${s.trackChanges ? 'checked' : ''}/><span class="switch"></span></label>`),
      row('user', t('insp.author'), text('author', s.author, t('review.defaultAuthor'))),
      buttons([['prevChange', 'prevChange', t('cmd.prevChange')], ['nextChange', 'nextChange', t('cmd.nextChange')], ['acceptAll', 'acceptChange', t('cmd.acceptAll')], ['rejectAll', 'rejectChange', t('cmd.rejectAll')]]),
      `<div class="insp-changes">${changeRows || `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('review.noChanges'))}</span></div>`}</div>`,
    ].join('')),
    section('comment', t('insp.comments', { n: comments.length }), [
      buttons([['comment', 'commentAdd', t('cmd.comment')], ['commentPrev', 'commentPrev', t('cmd.commentPrev')], ['commentNext', 'commentNext', t('cmd.commentNext')], ['deleteComments', 'commentDelete', t('cmd.deleteComments')]]),
      `<div class="insp-comments">${commentRows || `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('review.noComments'))}</span></div>`}</div>`,
    ].join('')),
    app.objects().reviewRows({ section, row, seg, buttons }),
  ].join('');
}

// ───────────────────────── drawing and events

export function renderInspector(app, host) {
  const s = app.settings();
  if (!s.rightOpen) {
    // Folded: the same red panel button unfolds it, then a button per tab.
    host.innerHTML = `<div class="panel-rail-thin"><button class="icon-button panel-fold" data-insp-open="${s.rightTab === 'comments' ? 'review' : s.rightTab}" title="${escapeHtml(t('tip.unfoldPanel'))}" aria-label="${escapeHtml(t('tip.unfoldPanel'))}">${icon('inspector')}</button><span class="rail-sep" aria-hidden="true"></span>${TABS.map(([id, glyph]) => `<button class="icon-button" data-insp-open="${id}" title="${escapeHtml(t(`insp.tab.${id}`))}" aria-label="${escapeHtml(t(`insp.tab.${id}`))}">${icon(glyph)}</button>`).join('')}</div>`;
    return;
  }
  const tab = s.rightTab === 'comments' ? 'review' : s.rightTab;
  const tabs = `<div class="panel-title side-title" title="${escapeHtml(t(`insp.tab.${tab}`))}">${icon(TABS.find(([id]) => id === tab)?.[1] ?? 'inspector')}<span class="panel-name">${escapeHtml(t('panel.rightName'))}</span>
    <span class="panel-tabs" role="tablist">${TABS.map(([id, glyph]) => `<button class="panel-tab ${tab === id ? 'active' : ''}" data-insp-tab="${id}" role="tab" aria-selected="${tab === id}" title="${escapeHtml(t(`insp.tab.${id}`))}" aria-label="${escapeHtml(t(`insp.tab.${id}`))}">${icon(glyph)}</button>`).join('')}</span>
    <button class="icon-button panel-fold" data-insp-fold title="${escapeHtml(t('tip.foldPanel'))}" aria-label="${escapeHtml(t('tip.foldPanel'))}">${icon('inspector')}</button></div>`;
  let body = '';
  if (app.onDoc()) body = tab === 'layout' ? layoutTab(app) : tab === 'document' ? documentTab(app) : tab === 'review' ? reviewTab(app) : formatTab(app);
  host.innerHTML = `${tabs}<div class="panel-body insp-body">${body}</div>`;
}

/** While a field of the panel is typed in, only the other values follow the caret. */
export function refreshInspectorValues() { /* the panel is drawn again when the field loses the focus */ }

const pt = (value) => `${Math.round(value * 10) / 10}pt`;

export function inspectorChange(app, event) {
  const el = event.target;
  const v = app.view();
  if (!v) return;
  if (el.dataset.commentText) { app.edit('comment', () => review.editComment(v.body, el.dataset.commentText, el.value)); return; }
  if (el.dataset.commentReply) { if (el.value.trim()) app.edit('reply', () => review.replyComment(v.body, el.dataset.commentReply, el.value.trim(), app.authorName())); app.renderRightPanel(); return; }
  const key = el.dataset.insp;
  if (!key) return;
  const value = el.type === 'checkbox' ? el.checked : el.value;
  const n = Number(value);
  const object = app.selectedObject();
  const model = (label, fn) => app.changeModel(label, fn);
  const text = (label, fn) => withSelection(app, () => app.edit(label, fn));
  if (app.objects().panelChange(key, value, object, event)) return;
  switch (key) {
    // object
    case 'imgWrap': case 'imgX': case 'imgY': case 'imgDist': {
      if (!isObject(object)) return;
      app.flushTyping();
      const change = key === 'imgWrap' ? { wrap: value } : { [{ imgX: 'x', imgY: 'y', imgDist: 'dist' }[key]]: n };
      if (key !== 'imgWrap' && !Number.isFinite(n)) return;
      setPlacement(object, change);
      v.layout();
      v.placeFrame();
      app.commit('wrap');
      if (key === 'imgWrap') app.renderRightPanel();
      return;
    }
    case 'imgWidth': case 'imgHeight': case 'imgAlt': case 'imgCaption': case 'shapeW': case 'shapeH': case 'shapeFill': case 'shapeStroke': case 'shapeSW': case 'shapeText': case 'shapeKind': case 'mathTex': {
      if (!object) return;
      app.flushTyping();
      const ratio = object.tagName === 'IMG' && object.naturalWidth ? object.naturalHeight / object.naturalWidth : null;
      if (key === 'imgWidth' && n > 0) { object.style.width = pt(n); if (ratio && !event.shiftKey) object.style.height = pt(n * ratio); }
      if (key === 'imgHeight' && n > 0) { object.style.height = pt(n); if (ratio && !event.shiftKey) object.style.width = pt(n / ratio); }
      if (key === 'imgAlt') object.setAttribute('alt', value);
      if (key === 'imgCaption') { if (value) object.dataset.caption = value; else delete object.dataset.caption; }
      if (key === 'shapeW' && n > 0) { object.dataset.w = String(n); object.style.width = pt(n); }
      if (key === 'shapeH' && n > 0) { object.dataset.h = String(n); object.style.height = pt(n); }
      const boxed = !object.classList.contains('drawn');
      if (key === 'shapeFill') { object.dataset.fill = value; if (boxed) object.style.background = value || 'transparent'; else if (moreOf(object).fill) setMore(object, { fill: null }); }
      if (key === 'shapeStroke') { object.dataset.stroke = value; if (boxed) object.style.borderColor = value || '#404040'; }
      if (key === 'shapeSW') { object.dataset.sw = String(n); if (boxed) object.style.borderWidth = pt(n); }
      if (key === 'shapeText') { if (boxed) object.textContent = value; else { setText(object, value); prepareDrawn(object.parentElement); } }
      if (key === 'shapeKind') { object.dataset.shape = value; if (!boxed) setMore(object, { geo: null }); else object.style.borderRadius = value === 'ellipse' ? '50%' : value === 'roundrect' ? '10pt' : ''; }
      if (object.classList.contains('shape')) paintShape(object);
      if (key === 'mathTex') {
        // Drawn again from the new TeX (the document keeps the TeX; the drawing follows it).
        object.dataset.tex = value;
        import('./mathedit.js').then(({ equationLook }) => equationLook(object, value)).then((m) => { if (object.dataset.tex === value) { object.innerHTML = m; v.layout(); v.placeFrame(); } });
      }
      v.layout();
      v.placeFrame();
      app.commit('object');
      return;
    }
    // characters and paragraphs
    case 'style': text('style', (r) => applyStyleTo(r, value, app.doc()?.model)); return;
    case 'font': text('font', () => fmt.setFont(value)); return;
    case 'size': if (n > 0) text('fontSize', (r) => fmt.setFontSize(r, n)); return;
    case 'color': if (event.type === 'change') text('color', () => fmt.setColor(value)); return;
    case 'highlight': if (event.type === 'change') text('highlight', () => fmt.setHighlight(value)); return;
    case 'letterSpacing': text('spacing', (r) => fmt.styleSelection(r, 'letter-spacing', n ? pt(n) : 'normal')); return;
    case 'lineSpacing': if (n > 0) text('lineSpacing', (r) => fmt.setLineSpacing(r, n)); return;
    case 'spaceBefore': text('spacing', (r) => fmt.setSpacing(r, 'before', n)); return;
    case 'spaceAfter': text('spacing', (r) => fmt.setSpacing(r, 'after', n)); return;
    case 'indentLeft': text('indent', (r) => fmt.setIndent(r, 'left', n)); return;
    case 'indentRight': text('indent', (r) => fmt.setIndent(r, 'right', n)); return;
    case 'indentFirst': text('indent', (r) => fmt.setIndent(r, 'first', n)); return;
    case 'shading': if (event.type === 'change') text('shading', (r) => fmt.setShading(r, value)); return;
    case 'border': text('border', (r) => fmt.setBorder(r, value)); return;
    case 'breakBefore': text('break', (r) => fmt.setKeep(r, 'pageBreakBefore', value)); return;
    case 'rtl': text('rtl', (r) => fmt.setKeep(r, 'rtl', value)); return;
    case 'keepNext': text('keep', (r) => fmt.setKeep(r, 'keepNext', value)); return;
    case 'keepLines': text('keep', (r) => fmt.setKeep(r, 'keepLines', value)); return;
    case 'dropCap': text('dropCap', (r) => fmt.setDropCap(r, Number(value) || 0)); return;
    case 'listKind': text('list', (r) => fmt.setList(r, value)); return;
    case 'listFormat': text('list', (r) => fmt.setList(r, fmt.currentList(r)?.ordered ? 'number' : 'bullet', value)); return;
    case 'listStart': text('list', (r) => fmt.setListStart(r, n)); return;
    // tables
    case 'tableStyle': text('table', (r) => tables.setTableStyle(r, value)); return;
    case 'tableBorders': text('table', (r) => tables.setTableBorders(r, value)); return;
    case 'headerRows': text('table', (r) => tables.setHeaderRows(r, Math.max(0, n))); return;
    case 'cellShading': if (event.type === 'change') text('table', (r) => tables.setCellShading(r, value)); return;
    case 'tableCaption': text('table', (r) => {
      const at = tables.caretCell(r);
      if (!at) return false;
      let caption = at.table.querySelector('caption');
      if (!value) { caption?.remove(); return true; }
      if (!caption) { caption = document.createElement('caption'); at.table.prepend(caption); }
      caption.textContent = value;
      return true;
    }); return;
    // page
    case 'paper': app.setPaper(value); return;
    case 'pageWidth': if (n >= 50) model('page', (m) => { m.page.width = n; }); return;
    case 'pageHeight': if (n >= 50) model('page', (m) => { m.page.height = n; }); return;
    case 'marginPreset': if (value) app.setMargins(value); return;
    case 'marginTop': case 'marginBottom': case 'marginLeft': case 'marginRight': case 'headerDistance': case 'footerDistance': case 'columnGap':
      if (n >= 0) model('margins', (m) => { m.page[key] = n; }); return;
    case 'columns': if (n >= 1) model('columns', (m) => { m.page.columns = Math.round(n); if (m.page.x?.columns) m.page.x = { ...m.page.x, columns: undefined }; }); app.renderRightPanel(); return;
    case 'startNumber': if (n >= 1) model('pageNumber', (m) => { m.page.startNumber = Math.round(n); if (app.view().caretSection() > 0) m.page.x = { ...(m.page.x ?? {}), restart: true }; }); return;
    case 'columnLine': model('columns', (m) => { m.page.columnLine = Boolean(value); }); return;
    case 'sectionContinuous': model('sectionBreak', (m) => { m.page.continuous = Boolean(value); }); return;
    case 'differentFirst': model('header', (m) => { m.differentFirst = Boolean(value); }); return;
    case 'differentOddEven': model('header', (m) => { m.differentOddEven = Boolean(value); }); return;
    // document
    case 'metaTitle': model('meta', (m) => { m.meta.title = value; }); return;
    case 'metaAuthor': model('meta', (m) => { m.meta.author = value; }); return;
    case 'metaSubject': model('meta', (m) => { m.meta.subject = value; }); return;
    case 'metaKeywords': model('meta', (m) => { m.meta.keywords = value; }); return;
    case 'metaDescription': model('meta', (m) => { m.meta.description = value; }); return;
    case 'metaLanguage': model('meta', (m) => { m.meta.language = value; }); return;
    case 'lookFont': model('look', (m) => { m.look.font = value; }); return;
    case 'lookSize': if (n > 0) model('look', (m) => { m.look.fontSize = n; }); return;
    case 'pageColor': if (event.type === 'change') model('look', (m) => { m.look.pageColor = value === '#ffffff' ? '' : value; }); return;
    case 'watermark': model('look', (m) => { m.look.watermark = value; }); return;
    case 'pageBorder': model('look', (m) => { m.look.pageBorder = value; }); return;
    case 'lineNumbers': model('look', (m) => { m.look.lineNumbers = Boolean(value); }); return;
    case 'halfSpaces': model('look', (m) => { m.look.x = { ...(m.look.x ?? {}) }; if (value) m.look.x.halfSpaces = true; else delete m.look.x.halfSpaces; }); return;
    case 'hyphenate': model('look', (m) => { m.look.hyphenate = Boolean(value); }); return;
    // review
    case 'trackChanges': app.updateSettings({ trackChanges: Boolean(value) }, { quiet: true }); return;
    case 'author': app.updateSettings({ author: value }, { quiet: true }); return;
    default:
  }
}

export function inspectorClick(app, event) {
  const target = event.target;
  const tab = target.closest('[data-insp-tab]');
  if (tab) { app.updateSettings({ rightTab: tab.dataset.inspTab }, { quiet: true }); return true; }
  const open = target.closest('[data-insp-open]');
  if (open) { app.updateSettings({ rightOpen: true, rightTab: open.dataset.inspOpen }, { quiet: true }); return true; }
  if (target.closest('[data-insp-fold]')) { app.updateSettings({ rightOpen: false }, { quiet: true }); return true; }
  const v = app.view();
  if (!v) return false;
  const segButton = target.closest('[data-insp-seg]');
  if (segButton) {
    const key = segButton.dataset.inspSeg;
    const value = segButton.dataset.value;
    const object = app.selectedObject();
    const text = (label, fn) => withSelection(app, () => app.edit(label, fn));
    if (withSelection(app, () => app.objects().panelClick(key, value, object))) return true;
    if (key === 'align') text('align', (r) => fmt.setAlign(r, value));
    else if (key === 'orientation') app.setOrientation(value === 'landscape');
    else if (key === 'tableAlign') text('table', (r) => tables.setTableAlign(r, value));
    else if (key === 'tableWrap') text('wrap', (r) => tables.setTableWrap(r, value));
    else if (key === 'cellAlign') text('table', (r) => tables.setCellAlign(r, value));
    else if (key === 'imgAlign' && object) {
      app.flushTyping();
      setPlacement(object, { align: value });
      v.layout();
      app.commit('wrap');
    } else if ((key === 'imgFloat' || key === 'shapeFloat') && object) {
      app.flushTyping();
      object.style.float = value;
      object.style.margin = value === 'left' ? '0 8pt 4pt 0' : value === 'right' ? '0 0 4pt 8pt' : '';
      if (key === 'shapeFloat') object.dataset.float = value;
      v.layout();
      app.commit('wrap');
    }
    app.renderRightPanel();
    return true;
  }
  const clear = target.closest('[data-insp-clear]');
  if (clear) {
    const key = clear.dataset.inspClear;
    const object = app.selectedObject();
    const text = (label, fn) => withSelection(app, () => app.edit(label, fn));
    if (key === 'highlight') text('highlight', () => fmt.setHighlight(''));
    else if (key === 'shading') text('shading', (r) => fmt.setShading(r, ''));
    else if (key === 'cellShading') text('table', (r) => tables.setCellShading(r, ''));
    else if (key === 'pageColor') app.changeModel('look', (m) => { m.look.pageColor = ''; });
    else if (key === 'color') text('color', () => fmt.setColor('#000000'));
    else if ((key === 'shapeFill' || key === 'shapeStroke') && object) {
      app.flushTyping();
      if (key === 'shapeFill') { object.dataset.fill = ''; object.style.background = 'transparent'; } else { object.dataset.stroke = ''; object.style.borderColor = '#404040'; }
      paintShape(object);
      app.commit('object');
    }
    app.renderRightPanel();
    return true;
  }
  const cmd = target.closest('[data-command^="insp:"]');
  if (cmd) {
    const object = app.selectedObject();
    const action = cmd.dataset.command.slice(5);
    if (action === 'mathEdit' && object?.classList.contains('math')) { app.insertEquation(object); return true; }
    if (action === 'objDelete' && object) { app.flushTyping(); const group = groupHolding(object); object.remove(); fitGroup(group); v.selectObject(null); v.layout(); app.commit('delete'); }
    if (action === 'imgNatural' && object?.tagName === 'IMG') app.objects().pictureNatural();
    if (action === 'imgReplace' && object?.tagName === 'IMG') {
      app.objects().pictureReplace().catch((error) => app.showError(error));
    }
    app.renderRightPanel();
    return true;
  }
  const command = target.closest('.insp-cmd[data-command]');
  if (command) {
    withSelection(app, () => app.run(command.dataset.command));
    setTimeout(() => app.renderRightPanel(), 0);
    return true;
  }
  // review
  if (app.objects().reviewClick(target)) return true;
  const changes = () => app.objects().shownChanges(v);
  const go = target.closest('[data-review-change]');
  if (go) {
    const c = changes()[Number(go.dataset.reviewChange)];
    if (c) { const r = document.createRange(); r.selectNodeContents(c.el); getSelection().removeAllRanges(); getSelection().addRange(r); app.rememberRange(); v.reveal(c.el); }
    return true;
  }
  const accept = target.closest('[data-review-accept]') ?? target.closest('[data-review-reject]');
  if (accept) {
    const c = changes()[Number(accept.dataset.reviewAccept ?? accept.dataset.reviewReject)];
    if (c) app.edit('review', () => review.resolveOne(c.el, accept.dataset.reviewAccept !== undefined));
    app.renderRightPanel();
    return true;
  }
  const goComment = target.closest('[data-comment-go]');
  if (goComment) { const span = review.selectComment(v.body, goComment.dataset.commentGo); if (span) { app.rememberRange(); v.reveal(span); } return true; }
  const resolve = target.closest('[data-comment-resolve]');
  if (resolve) {
    const id = resolve.dataset.commentResolve;
    const done = !review.commentsIn(v.body).find((c) => c.id === id)?.done;
    app.flushTyping();
    review.resolveComment(v.body, id, done);
    app.commit('comment');
    app.renderRightPanel();
    return true;
  }
  const del = target.closest('[data-comment-delete]');
  if (del) { app.flushTyping(); review.deleteComment(v.body, del.dataset.commentDelete); app.commit('comment'); app.renderRightPanel(); return true; }
  return false;
}
