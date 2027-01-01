// The left panel's Insert tab: insert tools (tables, pictures, links, fields…), special characters,
// emoji, icons and shapes, each a click away. Every group folds and unfolds on its header; a search
// box filters the current kind; a click inserts at the caret (or replaces the selection).
// Icons go in as small SVG pictures in the colour and size chosen here.
import { SHAPE_GROUPS, SHAPE_KINDS as KINDS, SHAPE_TONES, shapePreview } from '../editor/shapes.js';
import { escapeHtml } from './dom.js';
import { icon, ICON_NAMES } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { loadHistory, pushHistory } from '../domain/symbolhistory.js';
import { EMOJIS, EMOJI_GROUPS as EMOJI_IDS } from '../editor/emojidata.js';
import { LIBRARY, LIBRARY_GROUPS, CLIPART_GROUPS, clipartSvg } from '../editor/clipart.js';

export const INSERT_KINDS = [['tools', 'iconInsert'], ['symbols', 'symbol'], ['emoji', 'emoji'], ['icons', 'diagramThemes'], ['clipart', 'slIcHeart'], ['shapes', 'shapes']];

import { EMBED_TOOLS } from '../diagram/tools.js';

// The insert tools by group: [group key, command ids].
export const TOOL_GROUPS = [
  ['objects', ['insertTable', 'drawTable', 'eraseTable', 'textToTable', 'textBox', 'equation', 'editEquation', 'equationNumber', 'wordArt', 'symbol', 'rubyText', 'encloseChars']],
  ['graphics', ['picture', 'pastePicture', 'insertChart', 'smartArt', 'qrCode', 'barcode', 'signatureLine', 'insertFilm', 'insertObject', 'textFromFile', 'hrule', 'pasteLink']],
  ['diagrams', EMBED_TOOLS],
  ['draw', ['shapes', 'drawingCanvas', 'editGraphic', 'inkMode', 'inkPencil', 'inkLasso', 'inkActionPen', 'inkToShape', 'inkToMath', 'inkToText', 'inkRuler', 'inkReplay']],
  ['forms', ['controlText', 'controlRich', 'controlCheck', 'controlDrop', 'controlCombo', 'controlDate', 'formEdit', 'formCheckBox', 'formRadio', 'formCombo', 'formListBox', 'formButton']],
  ['quick', ['quickParts', 'quickPartNew', 'quickPartExpand', 'quickPartsExport', 'quickPartsImport', 'coverPage', 'pageBreak', 'columnBreak', 'sectionBreak', 'sectionBreakContinuous', 'sectionBreakEven', 'sectionBreakOdd']],
  ['pages', ['toc', 'tocCustom', 'tocMark', 'updateToc', 'caption', 'figureList', 'markIndex', 'insertIndex', 'citation', 'manageSources', 'bibliography', 'tableOfAuthorities']],
  ['links', ['link', 'unlink', 'bookmark', 'crossRef', 'footnote', 'endnote']],
  ['notes', ['comment', 'commentReply', 'commentPrev', 'commentNext', 'commentResolve', 'deleteComments']],
  ['headerFooter', ['editHeader', 'editFooter', 'closeHeader', 'pageNumber', 'pageNumberTotal', 'newPageNumber']],
  ['fields', ['fieldPage', 'fieldPages', 'fieldDate', 'fieldTime', 'fieldTitle', 'fieldAuthor', 'fieldFile', 'dateTime', 'mailInsertField', 'mailIfField', 'mailRecordField', 'mailNextRecordField']],
];

// Characters by group: [group key, characters].
export const SYMBOL_GROUPS = [
  ['common', '©®™§¶†‡•·…—–‰′″¡¿№'],
  ['quotes', '“”‘’«»‹›„‚「」『』【】〈〉《》❛❜❝❞'],
  ['currency', '€£¥₩¢$₹₽₺₿¤₫'],
  ['math', '±×÷≠≤≥≈≡∞√∛∑∏∫∂∇∆∈∉⊂⊃∪∩∧∨¬∀∃∅°‰¹²³½¼¾⅓⅔∝∠⊥'],
  ['greek', 'αβγδεζηθικλμνξοπρστυφχψωΓΔΘΛΞΠΣΦΨΩςΥ'],
  ['arrows', '←↑→↓↔↕⇐⇑⇒⇓⇔↖↗↘↙↩↪⟵⟶➔➜➤⇄⇅'],
  ['shapes', '■□▪▫▲△▶▷▼▽◀◁◆◇○●◎◉★☆♠♣♥♦♤♧♡♢◐◑'],
  ['marks', '✓✔✗✘☐☑☒※†‡⁂☞☜☎✉✂✏✒⌘⌥⏎⌫♪♫'],
  ['numbers', '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ㉠㉡㉢㉣㉤㉮㉯㉰⑯⑰⑱'],
  ['units', '℃℉㎜㎝㎞㎡㎏㎎㎖ℓ㏄㎐㎑㎒㎾Ω㎗㎘'],
];

// The emoji by group (each group's characters in one string, as the symbol groups), and their search words.
export const EMOJI_GROUPS = EMOJI_IDS.map((id) => [id, EMOJIS.filter((x) => x.group === id).map((x) => x.char).join('')]);
const EMOJI_WORDS = new Map(EMOJIS.map((x) => [x.char, x.words]));



const SHAPE_GLYPHS = { rect: 'rectTool', roundrect: 'rectTool', ellipse: 'ellipseTool', arrow: 'arrowEnd', callout: 'comment', line: 'lineTool', textbox: 'textBoxIcon' };
export const SHAPE_KINDS = KINDS.map((kind) => [kind, SHAPE_GLYPHS[kind] ?? 'shapes']);

// The colours an icon can be inserted in.
export const ICON_COLORS = ['#2f5496', '#1f1f1f', '#c0392b', '#d35400', '#c9a227', '#2e8b57', '#16a085', '#2980b9', '#8e44ad', '#7f8c8d'];
export const ICON_SIZES = [12, 16, 24, 32, 48];

/** Splits a string of characters into its visible characters (emoji with joiners and flags stay whole). */
export function graphemes(text) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment);
  return [...text];
}

/** The insert panel's own state (kept while the app runs). */
export const insertState = { kind: 'tools', query: '', color: ICON_COLORS[0], size: 16, folded: loadFolded() };

const FOLD_KEY = 'myomnidocs.insertFolded';
function loadFolded() {
  try { return new Set(JSON.parse(globalThis.localStorage?.getItem(FOLD_KEY) ?? '[]')); } catch { return new Set(); }
}
function saveFolded() {
  try { globalThis.localStorage?.setItem(FOLD_KEY, JSON.stringify([...insertState.folded])); } catch { /* no storage */ }
}

/** A foldable group: a header button (chevron, name, count) and its body. A search shows every match unfolded. */
function group(id, name, count, body, query) {
  const open = Boolean(query) || !insertState.folded.has(id);
  return `<section class="insert-section ${open ? 'open' : 'folded'}"><button type="button" class="insert-group" data-insert-group="${escapeHtml(id)}" aria-expanded="${open}">${icon(open ? 'chevronDown' : 'chevronRight', 'icon tiny')}<span>${escapeHtml(name)}</span><small>${count}</small></button>${open ? body : ''}</section>`;
}
const empty = () => `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('insert.none'))}</span></div>`;

/** An icon as a self-contained SVG picture in one colour (a data: URL an <img> can show and a file can keep). */
export function iconPicture(name, color, sizePt) {
  const svg = icon(name, 'icon')
    .replace(/ class="[^"]*"| data-icon="[^"]*"| data-tone="[^"]*"| data-wash=""| aria-hidden="true"/g, '')
    .replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" width="${+(sizePt * 4 / 3).toFixed(2)}" height="${+(sizePt * 4 / 3).toFixed(2)}" `)
    .replace(/currentColor/g, color);
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return `<img class="inline-icon" src="${url}" alt="${escapeHtml(name)}" style="width:${sizePt}pt;height:${sizePt}pt;vertical-align:middle;">`;
}

const matches = (query, ...texts) => !query || texts.some((text) => String(text ?? '').toLowerCase().includes(query));

function charGrid(groups, kind, query) {
  const html = groups.map(([group_, chars]) => {
    const name = t(`insert.${kind}.${group_}`);
    const all = graphemes(chars).filter((ch) => matches(query, ch, name, group_, EMOJI_WORDS.get(ch)));
    // Without a search a group is whole rows of six (a search lists every match).
    const list = query ? all : all.slice(0, all.length - (all.length % 6));
    if (!list.length) return '';
    return group(`${kind}.${group_}`, name, list.length, `<div class="insert-grid ${kind}">${list.map((ch) => `<button type="button" class="insert-cell" data-insert-char="${escapeHtml(ch)}" title="${escapeHtml(`${ch}  U+${[...ch].map((c) => c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' ')}`)}">${escapeHtml(ch)}</button>`).join('')}</div>`, query);
  }).join('');
  return html || empty();
}

/** Each picture once (some icons share one under several names). */
let pictures = null;
const iconPictures = () => pictures ??= (() => {
  const seen = new Set();
  return ICON_NAMES.filter((name) => { const k = icon(name).replace(/data-(icon|tone)="[^"]*"/g, ''); return !seen.has(k) && seen.add(k); });
})();

function iconGrid(query) {
  // Without a search the grid is whole rows of six; the last few icons (newest) are found by a search, which lists every match.
  const all = iconPictures();
  const list = query ? all.filter((name) => matches(query, name)) : all.slice(0, all.length - (all.length % 6));
  const colors = ICON_COLORS.map((c) => `<button type="button" class="insert-color ${insertState.color === c ? 'on' : ''}" data-insert-color="${c}" style="--swatch:${c}" title="${c}" aria-label="${c}"></button>`).join('');
  const sizes = ICON_SIZES.map((n) => `<button type="button" class="insert-size ${insertState.size === n ? 'on' : ''}" data-insert-size="${n}">${n}</button>`).join('');
  return `<div class="insert-icon-tools"><span class="insert-colors" role="radiogroup" aria-label="${escapeHtml(t('insert.color'))}">${colors}</span><span class="insert-sizes" role="radiogroup" aria-label="${escapeHtml(t('insert.size'))}" title="${escapeHtml(t('insert.size'))}">${sizes}<small>pt</small></span></div>
    ${list.length ? group('icons.all', t('insert.kind.icons'), list.length, `<div class="insert-grid icons" style="--icon-color:${insertState.color}">${list.map((name) => `<button type="button" class="insert-cell icon-cell" data-insert-icon="${name}" title="${escapeHtml(name)}">${icon(name)}</button>`).join('')}</div>`, query) : empty()}`;
}

const lang = () => (getLanguage() === 'ko' ? 'ko' : 'en');

function clipartGrid(query) {
  const colors = ICON_COLORS.map((c) => `<button type="button" class="insert-color ${insertState.color === c ? 'on' : ''}" data-insert-color="${c}" style="--swatch:${c}" title="${c}" aria-label="${c}"></button>`).join('');
  const html = CLIPART_GROUPS.map(([id, items]) => {
    const name = LIBRARY_GROUPS.find((g) => g.id === id)?.[lang()] ?? id;
    const list = items.filter((x) => matches(query, x.id, x.ko, x.en, name));
    if (!list.length) return '';
    return group(`clipart.${id}`, name, list.length, `<div class="insert-grid clipart">${list.map((x) => `<button type="button" class="insert-cell clipart-cell" data-insert-clipart="${escapeHtml(x.id)}" title="${escapeHtml(x[lang()])}" aria-label="${escapeHtml(x[lang()])}">${clipartSvg(x, insertState.color, 24)}</button>`).join('')}</div>`);
  }).join('');
  return `<div class="insert-icon-tools"><span class="insert-colors" role="radiogroup" aria-label="${escapeHtml(t('insert.color'))}">${colors}</span></div>${html || empty()}`;
}

/** A picture of the Pictures tab as it goes into the document (an SVG picture, 48 pt). */
export function clipartPicture(id, color, sizePt = 48) {
  const entry = LIBRARY.find((x) => x.id === id);
  if (!entry) return '';
  const svg = clipartSvg(entry, color, +(sizePt * 4 / 3).toFixed(2));
  return `<img class="clipart" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}" alt="${escapeHtml(entry[lang()])}" style="width:${sizePt}pt;height:${sizePt}pt;vertical-align:middle;">`;
}
function shapeList(query) {
  const html = SHAPE_GROUPS.map(([id, kinds]) => {
    const name = t(`shape.group.${id}`);
    const list = SHAPE_KINDS.filter(([kind]) => kinds.includes(kind) && matches(query, kind, name, t(`shape.${kind}`)));
    if (!list.length) return '';
    return group(`shapes.${id}`, name, list.length, `<div class="insert-shapes">${list.map(([kind, glyph]) => `<button type="button" class="insert-shape" data-insert-shape="${kind}" style="--shape-tone:var(--tone-${SHAPE_TONES[id] ?? 'brown'})" title="${escapeHtml(t(`shape.${kind}`))}" aria-label="${escapeHtml(t(`shape.${kind}`))}">${shapePreview(kind) || icon(glyph)}</button>`).join('')}</div>`, query);
  }).join('');
  return html || empty();
}

/** The insert tools: the Insert menu's commands as labelled buttons, by group. */
function toolList(app, query) {
  const html = TOOL_GROUPS.map(([id, ids]) => {
    const name = t(`insert.tools.${id}`);
    const list = ids.filter((cmd) => app.commands[cmd]).filter((cmd) => matches(query, cmd, name, t(app.commands[cmd].label)));
    if (!list.length) return '';
    return group(`tools.${id}`, name, list.length, `<div class="insert-tools">${list.map((cmd) => {
      const c = app.commands[cmd];
      const label = t(c.label);
      const off = c.enabled && !c.enabled();
      return `<button type="button" class="insert-tool" data-insert-command="${cmd}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${off ? 'disabled' : ''}>${icon(c.icon)}</button>`;
    }).join('')}</div>`, query);
  }).join('');
  return html || empty();
}

/** The Insert tab's body. */
export function insertPanelHtml(app) {
  const query = insertState.query.trim().toLowerCase();
  const kinds = `<div class="insert-kinds segmented" role="tablist">${INSERT_KINDS.map(([id, glyph]) => `<button type="button" class="segment ${insertState.kind === id ? 'active' : ''}" data-insert-kind="${id}" role="tab" aria-selected="${insertState.kind === id}" title="${escapeHtml(t(`insert.kind.${id}`))}">${icon(glyph)}<span>${escapeHtml(t(`insert.kind.${id}`))}</span></button>`).join('')}</div>`;
  const search = `<div class="insert-search-row"><label class="insert-search nav-field">${icon('search')}<input type="search" data-insert-query value="${escapeHtml(insertState.query)}" placeholder="${escapeHtml(t('insert.search'))}" aria-label="${escapeHtml(t('insert.search'))}" spellcheck="false"/></label>
    <button type="button" class="icon-button" data-insert-fold-all="0" title="${escapeHtml(t('insert.unfoldAll'))}" aria-label="${escapeHtml(t('insert.unfoldAll'))}">${icon('chevronDown')}</button><button type="button" class="icon-button" data-insert-fold-all="1" title="${escapeHtml(t('insert.foldAll'))}" aria-label="${escapeHtml(t('insert.foldAll'))}">${icon('chevronUp')}</button></div>`;
  const history = loadHistory().slice(0, 18);
  const recent = history.length && (insertState.kind === 'symbols' || insertState.kind === 'emoji') && !query
    ? group('recent', t('insert.recent'), history.length, `<div class="insert-grid recent">${history.map((ch) => `<button type="button" class="insert-cell" data-insert-char="${escapeHtml(ch)}" title="${escapeHtml(ch)}">${escapeHtml(ch)}</button>`).join('')}</div>`, '') : '';
  let body = '';
  if (insertState.kind === 'tools') body = toolList(app, query);
  else if (insertState.kind === 'emoji') body = charGrid(EMOJI_GROUPS, 'emoji', query);
  else if (insertState.kind === 'icons') body = iconGrid(query);
  else if (insertState.kind === 'clipart') body = clipartGrid(query);
  else if (insertState.kind === 'shapes') body = shapeList(query);
  else body = charGrid(SYMBOL_GROUPS, 'symbols', query);
  const off = app.onDoc() ? '' : `<p class="panel-note">${icon('info')}<span>${escapeHtml(t('insert.noDocument'))}</span></p>`;
  return `<div class="insert-panel">${kinds}${search}${off}<div class="insert-scroll">${recent}${body}</div></div>`;
}

/** A click in the Insert tab; true when it was the tab's. */
export function insertPanelClick(app, target) {
  const fold = target.closest('[data-insert-group]');
  if (fold) {
    const id = fold.dataset.insertGroup;
    if (insertState.folded.has(id)) insertState.folded.delete(id); else insertState.folded.add(id);
    saveFolded();
    app.renderLeftPanel();
    return true;
  }
  const allFold = target.closest('[data-insert-fold-all]');
  if (allFold) { foldAll(app, allFold.dataset.insertFoldAll === '1'); return true; }
  const kind = target.closest('[data-insert-kind]');
  if (kind) { insertState.kind = kind.dataset.insertKind; insertState.query = ''; app.renderLeftPanel(); return true; }
  const color = target.closest('[data-insert-color]');
  if (color) { insertState.color = color.dataset.insertColor; app.renderLeftPanel(); return true; }
  const size = target.closest('[data-insert-size]');
  if (size) { insertState.size = Number(size.dataset.insertSize); app.renderLeftPanel(); return true; }
  if (!app.onDoc()) return Boolean(target.closest('.insert-panel'));
  const tool = target.closest('[data-insert-command]');
  if (tool) { if (!tool.disabled) app.run(tool.dataset.insertCommand, tool); return true; }
  const ch = target.closest('[data-insert-char]');
  if (ch) {
    const text = ch.dataset.insertChar;
    app.insertText(text);
    pushHistory(text);
    app.renderLeftPanel();
    return true;
  }
  const iconButton = target.closest('[data-insert-icon]');
  if (iconButton) { app.insertHtml('icon', iconPicture(iconButton.dataset.insertIcon, insertState.color, insertState.size)); return true; }
  const clip = target.closest('[data-insert-clipart]');
  if (clip) { app.insertHtml('picture', clipartPicture(clip.dataset.insertClipart, insertState.color)); return true; }
  const shape = target.closest('[data-insert-shape]');
  if (shape) { app.insertShape(shape.dataset.insertShape); return true; }
  return false;
}

/** The group ids of the current kind (for fold all / unfold all). */
export function groupIds(kind = insertState.kind) {
  if (kind === 'tools') return TOOL_GROUPS.map(([id]) => `tools.${id}`);
  if (kind === 'symbols') return ['recent', ...SYMBOL_GROUPS.map(([id]) => `symbols.${id}`)];
  if (kind === 'emoji') return ['recent', ...EMOJI_GROUPS.map(([id]) => `emoji.${id}`)];
  if (kind === 'clipart') return CLIPART_GROUPS.map(([id]) => `clipart.${id}`);
  return [`${kind}.all`];
}

function foldAll(app, fold) {
  for (const id of groupIds()) { if (fold) insertState.folded.add(id); else insertState.folded.delete(id); }
  saveFolded();
  app.renderLeftPanel();
}

/** Typing in the search box. */
export function insertPanelInput(app, el) {
  if (!el.matches('[data-insert-query]')) return false;
  insertState.query = el.value;
  const pos = el.selectionStart;
  app.renderLeftPanel();
  const box = document.querySelector('#left-panel [data-insert-query]');
  if (box) { box.focus(); try { box.setSelectionRange(pos, pos); } catch { /* not text */ } }
  return true;
}
