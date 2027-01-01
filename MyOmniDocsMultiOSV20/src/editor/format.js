// Formatting the selection: character marks, fonts and colours, paragraph styles and layout,
// lists, case. Each function works on the current selection inside the editable root it is in.
// The browser's editing commands do the splitting of text runs; everything they would write in a
// form the document model does not read (<font size>, <b> with a style) is put right afterwards.
import { spacingOf } from './truewidths.js';
import { listedAs, plainKind } from './fontnames.js';

export const PARAGRAPH_STYLES = ['p', 'title', 'subtitle', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'quote', 'intense', 'code', 'caption', 'nospacing'];
/** A style of the user's own (editor/styles.js): its id is the class of its paragraphs. */
export const isOwnStyle = (id) => /^u-./.test(id ?? '');
const classStyle = (id) => CLASS_STYLES.has(id) || isOwnStyle(id);
const CLASS_STYLES = new Set(['title', 'subtitle', 'quote', 'intense', 'code', 'caption', 'nospacing']);
const BLOCK_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'DIV', 'BLOCKQUOTE', 'PRE', 'TD', 'TH']);
export const LINE_SPACINGS = [1, 1.15, 1.5, 2, 2.5, 3];
export const FONT_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
export const BULLET_FORMATS = ['disc', 'circle', 'square'];
export const NUMBER_FORMATS = ['decimal', 'lower-alpha', 'upper-alpha', 'lower-roman', 'upper-roman', 'decimal-leading-zero', 'hangul'];

const exec = (command, value = null) => { asked = null; return document.execCommand(command, false, value); };

export function selectionRange() {
  const sel = globalThis.getSelection();
  return sel?.rangeCount ? sel.getRangeAt(0) : null;
}

/** The editable root that holds the selection (body, notes or a header being edited). */
export function editableRoot(node) {
  let el = node?.nodeType === 1 ? node : node?.parentElement;
  let root = null;
  while (el) {
    if (el.isContentEditable && el.getAttribute('contenteditable') === 'true') root = el;
    el = el.parentElement;
  }
  return root;
}

/** Gives the keys to the editing place round `node`: the text of a shape is one of its own inside `root`. */
export function focusAt(node, root) {
  const place = (node?.nodeType === 1 ? node : node?.parentElement)?.closest('.bt');
  (place && root.contains(place) ? place : root).focus({ preventScroll: true });
}

/** The block that holds `node` (a paragraph, heading, list item, cell). */
export function blockOf(node, root) {
  let el = node?.nodeType === 1 ? node : node?.parentElement;
  while (el && el !== root) {
    if (BLOCK_TAGS.has(el.tagName) && !(el.tagName === 'DIV' && (el.querySelector('p, h1, h2, h3, h4, h5, h6, ul, ol, table') || el.classList.contains('note')))) return el;
    el = el.parentElement;
  }
  return null;
}

/** Every block the selection touches (inner-most blocks: the paragraphs in a cell, not the cell). */
export function selectedBlocks(root) {
  const range = selectionRange();
  if (!range || !root?.contains(range.commonAncestorContainer)) return [];
  const first = blockOf(range.startContainer.nodeType === 1 ? range.startContainer.childNodes[range.startOffset] ?? range.startContainer : range.startContainer, root);
  if (range.collapsed) return first ? [first] : [];
  const all = [...root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, pre, blockquote, td, th')].filter((el) => {
    if (el.matches('td, th') && el.querySelector('p, h1, h2, h3, h4, h5, h6, li')) return false;
    if (el.tagName === 'LI' && el.querySelector(':scope > p, :scope > h1, :scope > h2, :scope > h3')) return false;
    return range.intersectsNode(el);
  });
  return all.length ? all : first ? [first] : [];
}

// ───────────────────────── characters

let asked = null;
/**
 * The letters of the selection that can be formatted: [{ node, start, end }], without the empty paragraphs, the
 * fields and the note marks in it (where a selection starts with one of these the browser knows no format).
 */
function selectedText() {
  const range = selectionRange();
  if (!range || range.collapsed) return [];
  const same = asked && asked.range.startContainer === range.startContainer && asked.range.startOffset === range.startOffset && asked.range.endContainer === range.endContainer && asked.range.endOffset === range.endOffset;
  if (same) return asked.list;
  const all = textNodesIn(range).filter(({ node }) => node.parentElement?.isContentEditable);
  const list = all.filter(({ node, start, end }) => node.data.slice(start, end).trim());
  asked = { range: range.cloneRange(), list: list.length ? list : all };
  // (Good for one look at the document only: the next one may find it changed.)
  queueMicrotask(() => { asked = null; });
  return asked.list;
}

/** Whether a text node shows a mark. Lines and raised letters come from any element round it up to its paragraph. */
function marked(node, command) {
  const own = node.parentElement;
  if (command === 'bold') return Number(getComputedStyle(own).fontWeight) >= 600;
  if (command === 'italic') return getComputedStyle(own).fontStyle !== 'normal';
  for (let el = own; el && !BLOCK_TAGS.has(el.tagName); el = el.parentElement) {
    if (command === 'superscript' && el.tagName === 'SUP') return true;
    if (command === 'subscript' && el.tagName === 'SUB') return true;
    const cs = getComputedStyle(el);
    if (command === 'underline' && cs.textDecorationLine.includes('underline')) return true;
    if (command === 'strikeThrough' && cs.textDecorationLine.includes('line-through')) return true;
    if (command === 'superscript' && cs.verticalAlign === 'super') return true;
    if (command === 'subscript' && cs.verticalAlign === 'sub') return true;
  }
  return false;
}

const WORD_LETTER = /[\p{L}\p{M}\p{N}_'’]/u;

/** The caret inside a word, nothing selected: the mark is for the whole word. False: it is for what is typed next. */
function toggleWord(command, css) {
  const range = selectionRange();
  if (!range?.collapsed || range.startContainer.nodeType !== 3) return false;
  const root = editableRoot(range.startContainer);
  const block = root && (blockOf(range.startContainer, root) ?? root);
  if (!block) return false;
  const at = charOffset(block, range.startContainer, range.startOffset);
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let text = '';
  for (let n = walker.nextNode(); n; n = walker.nextNode()) text += n.data;
  const letter = (i) => i >= 0 && i < text.length && WORD_LETTER.test(text[i]);
  if (!letter(at - 1) || !letter(at)) return false;
  let start = at;
  let end = at;
  while (letter(start - 1)) start -= 1;
  while (letter(end)) end += 1;
  const sel = getSelection();
  sel.setBaseAndExtent(...pointAt(block, start, false), ...pointAt(block, end, true));
  if (!selectedText().length) { sel.collapse(range.startContainer, range.startOffset); return false; }
  toggleMark(command, { css });
  if (block.isConnected) sel.collapse(...pointAt(block, at, true));
  return true;
}

/** bold, italic, underline, strikeThrough, superscript, subscript: on for all of the selection, or off when all of it has it. */
export function toggleMark(command, { css = false } = {}) {
  exec('styleWithCSS', css);
  if (toggleWord(command, css)) return;
  const pieces = selectedText();
  if (!pieces.length) { exec(command); return; }
  const on = !pieces.every(({ node }) => marked(node, command));
  const root = editableRoot(pieces[0].node);
  const kept = saveTextSelection(root);
  const sel = getSelection();
  const last = pieces.at(-1);
  // From the first letter to the last: the browser goes by what the selection starts with.
  sel.setBaseAndExtent(pieces[0].node, pieces[0].start, last.node, last.end);
  const wrong = () => selectedText().filter(({ node }) => marked(node, command) !== on);
  const before = wrong().length;
  exec(command);
  if (before && wrong().length >= before) exec(command);
  // What it left out (other text boxes, text beside things that cannot be edited), piece by piece.
  for (let round = 0; round < 3; round += 1) {
    const left = wrong();
    if (!left.length) break;
    const range = selectionRange().cloneRange();
    for (const { node, start, end } of left) {
      if (!node.isConnected || end > node.length || marked(node, command) === on) continue;
      sel.setBaseAndExtent(node, start, node, end);
      exec(command);
    }
    if (range.startContainer.isConnected && range.endContainer.isConnected && !range.collapsed) { sel.removeAllRanges(); sel.addRange(range); }
    restoreTextSelection(root, kept);
  }
  restoreTextSelection(root, kept);
}

/** A mark is on when all the selected letters have it; at the caret: what is typed next. */
export function markState(command) {
  const pieces = selectedText();
  if (pieces.length) return pieces.every(({ node }) => marked(node, command));
  try { return document.queryCommandState(command); } catch { return false; }
}

export function setColor(color) {
  exec('styleWithCSS', true);
  exec('foreColor', color);
  exec('styleWithCSS', false);
}

export function setHighlight(color) {
  exec('styleWithCSS', true);
  exec('hiliteColor', color || 'transparent');
  exec('styleWithCSS', false);
}

export function setFont(family) {
  exec('styleWithCSS', true);
  exec('fontName', family);
  exec('styleWithCSS', false);
}

/** A size in points: the browser marks the text <font size=7>, which becomes a span with the size. */
export function setFontSize(root, pt) {
  exec('styleWithCSS', false);
  exec('fontSize', '7');
  for (const font of root.querySelectorAll('font[size="7"]')) {
    const span = document.createElement('span');
    span.style.fontSize = `${pt}pt`;
    for (const attr of ['color', 'face']) if (font.getAttribute(attr)) span.style[attr === 'face' ? 'fontFamily' : 'color'] = font.getAttribute(attr);
    // Inner sizes give way to the new one.
    for (const inner of font.querySelectorAll('[style*="font-size"]')) inner.style.fontSize = '';
    span.append(...font.childNodes);
    font.replaceWith(span);
    reselect(span);
  }
}

/** One step larger or smaller (the list of sizes). */
export function growFont(root, direction) {
  const current = currentFontSize();
  const next = direction > 0 ? FONT_SIZES.find((s) => s > current + 0.01) ?? current + 6 : [...FONT_SIZES].reverse().find((s) => s < current - 0.01) ?? Math.max(1, current - 1);
  setFontSize(root, next);
}

function reselect(el) {
  const sel = getSelection();
  if (!sel.rangeCount || !sel.getRangeAt(0).collapsed) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** The element the caret is in (for the format panel). */
let lastCaretElement = null;
export function caretElement() {
  const range = selectionRange();
  // While a field of a dialog or a panel has the focus: where the caret was in the document.
  if (!range || !editableRoot(range.startContainer)) return lastCaretElement?.isConnected ? lastCaretElement : null;
  // (A selection often starts at the end of the letters before it.)
  const first = selectedText()[0]?.node.parentElement;
  if (first) { lastCaretElement = first; return first; }
  const node = range.startContainer;
  lastCaretElement = node.nodeType !== 1 ? node.parentElement : node.childNodes[range.startOffset]?.nodeType === 1 ? node.childNodes[range.startOffset] : node;
  return lastCaretElement;
}

export function currentFontSize() {
  const el = caretElement();
  return el ? Math.round((parseFloat(getComputedStyle(el).fontSize) * 72 / 96) * 2) / 2 : 11;
}

/** Whether the selected letters have more than one font or size: { font, size }. */
export function mixedText() {
  const seen = { font: new Set(), size: new Set() };
  for (const el of new Set(selectedText().slice(0, 2000).map(({ node }) => node.parentElement))) {
    const cs = getComputedStyle(el);
    seen.font.add(cs.fontFamily.split(',')[0].replace(/["']/g, '').trim().toLowerCase());
    seen.size.add(Math.round(parseFloat(cs.fontSize) * 10));
    if (seen.font.size > 1 && seen.size.size > 1) break;
  }
  return { font: seen.font.size > 1, size: seen.size.size > 1 };
}

/** Bold, italic … as the panel shows them. */
export function currentMarks() {
  const el = caretElement();
  const style = el ? getComputedStyle(el) : null;
  const family = style?.fontFamily?.split(',')[0]?.replace(/["']/g, '').trim() ?? '';
  return {
    bold: markState('bold'),
    italic: markState('italic'),
    underline: markState('underline'),
    strike: markState('strikeThrough'),
    sup: markState('superscript'),
    sub: markState('subscript'),
    size: currentFontSize(),
    font: family,
    color: style ? rgbToHex(style.color) : '#000000',
    highlight: style ? rgbToHex(backgroundOf(el)) : '',
    smallCaps: style?.fontVariantCaps === 'small-caps' || style?.fontVariant === 'small-caps',
    caps: style?.textTransform === 'uppercase',
    // (On the screen a text may have some more or less, editor/truewidths.js.)
    spacing: style ? (el.closest?.('[data-lw]') ? spacingOf(el) : parseFloat(style.letterSpacing) || 0) * 72 / 96 : 0,
  };
}

function backgroundOf(el) {
  let node = el;
  while (node && node.getAttribute?.('contenteditable') !== 'true' && !/^(P|H[1-6]|LI|TD|TH)$/.test(node.tagName)) {
    const bg = getComputedStyle(node).backgroundColor;
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
    node = node.parentElement;
  }
  return '';
}

export function rgbToHex(value) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(value ?? '');
  if (!m) return /^#[0-9a-f]{6}$/i.test(value ?? '') ? value : '';
  if (m[4] !== undefined && Number(m[4]) === 0) return '';
  return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
}

/** A CSS property on the selected text (wrapped in spans): letter spacing, small caps, all caps. */
export function styleSelection(root, property, value) {
  const range = selectionRange();
  if (!range || range.collapsed) return false;
  for (const span of wrapRange(range, 'span')) span.style.setProperty(property, value);
  return true;
}

/** Wraps every piece of text inside `range` in its own `tag` (keeps the structure around it). Returns the wrappers. */
export function wrapRange(range, tag, attrs = {}) {
  const pieces = textNodesIn(range);
  const out = [];
  for (const { node, start, end } of pieces) {
    let target = node;
    if (end < target.length) target.splitText(end);
    if (start > 0) target = target.splitText(start);
    if (!target.length) continue;
    const wrap = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) wrap.setAttribute(k, v);
    target.replaceWith(wrap);
    wrap.append(target);
    out.push(wrap);
  }
  if (out.length) {
    const sel = getSelection();
    const r = document.createRange();
    r.setStartBefore(out[0]);
    r.setEndAfter(out[out.length - 1]);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  return out;
}

// ───────────────────────── keeping a selection through a change

/** Where a node + offset is, as a count of characters from the start of `root`'s text. */
function charOffset(root, node, offset) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let count = 0;
  if (node.nodeType !== 3) {
    // A boundary between children: everything before that child counts.
    const before = node.childNodes[offset] ?? null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (before && (before === n || before.contains(n) || (before.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING))) return count;
      if (!before && !node.contains(n) && (node.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)) return count;
      count += n.length;
    }
    return count;
  }
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n === node) return count + offset;
    count += n.length;
  }
  return count;
}

/** The node + offset at character `count` of `root`'s text (the end of a text node, not the start of the next). */
function pointAt(root, count, preferEnd) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let last = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (count < n.length || (preferEnd && count === n.length)) return [n, count];
    count -= n.length;
    last = n;
  }
  return last ? [last, last.length] : [root, root.childNodes.length];
}

const textLength = (root) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let total = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) total += n.length;
  return total;
};

/** The selection in `root` as character offsets (anchor and focus, so a backwards drag stays backwards), or null. */
export function saveTextSelection(root) {
  const sel = getSelection();
  if (!root || !sel.rangeCount || sel.isCollapsed || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return null;
  return { anchor: charOffset(root, sel.anchorNode, sel.anchorOffset), focus: charOffset(root, sel.focusNode, sel.focusOffset), length: textLength(root), text: sel.toString() };
}

/** Puts a saved selection back when a change moved it but left the text as long as it was. */
export function restoreTextSelection(root, saved) {
  if (!saved || !root?.isConnected || textLength(root) !== saved.length) return false;
  const sel = getSelection();
  const now = sel.rangeCount && root.contains(sel.anchorNode) ? { anchor: charOffset(root, sel.anchorNode, sel.anchorOffset), focus: charOffset(root, sel.focusNode, sel.focusOffset) } : null;
  if (now && now.anchor === saved.anchor && now.focus === saved.focus) return false;
  const backwards = saved.focus < saved.anchor;
  const [an, ao] = pointAt(root, saved.anchor, backwards);
  const [fn, fo] = pointAt(root, saved.focus, !backwards);
  sel.setBaseAndExtent(an, ao, fn, fo);
  return true;
}

/** The text nodes in a range with the part of each that is inside it. */
export function textNodesIn(range) {
  const root = range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode : range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.length;
    if (end > start) out.push({ node, start, end });
  }
  return out;
}

/** UPPER, lower, Title Case, tOGGLE: the selected text changes in place. */
export function changeCase(mode) {
  const range = selectionRange();
  if (!range || range.collapsed) return false;
  const pieces = textNodesIn(range);
  let wordStart = true;
  let sentenceStart = true;
  for (const { node, start, end } of pieces) {
    const text = node.data.slice(start, end);
    let out = '';
    for (const ch of text) {
      let c = ch;
      if (mode === 'upper') c = ch.toUpperCase();
      else if (mode === 'lower') c = ch.toLowerCase();
      else if (mode === 'title') c = wordStart ? ch.toUpperCase() : ch.toLowerCase();
      else if (mode === 'toggle') c = ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase();
      else if (mode === 'sentence') {
        const letter = ch.toLowerCase() !== ch.toUpperCase();
        c = letter && sentenceStart ? ch.toUpperCase() : ch.toLowerCase();
        if (letter) sentenceStart = false;
        else if (/[.!?]/.test(ch)) sentenceStart = true;
      }
      wordStart = /\s/.test(ch);
      out += c;
    }
    node.replaceData(start, end - start, out);
  }
  const sel = getSelection();
  const r = document.createRange();
  r.setStart(pieces[0].node, pieces[0].start);
  const last = pieces[pieces.length - 1];
  r.setEnd(last.node, last.end);
  sel.removeAllRanges();
  sel.addRange(r);
  return true;
}

export function clearFormatting(root) {
  exec('removeFormat');
  exec('unlink');
  for (const block of selectedBlocks(root)) {
    block.removeAttribute('style');
    if (/^H\d$/.test(block.tagName) || block.className) setBlockStyle(block, 'p');
  }
}

// ───────────────────────── paragraphs

/** The paragraph style of a block ('p', 'h1' … or a class style). */
export function blockStyle(block) {
  if (!block) return 'p';
  if (/^H[1-6]$/.test(block.tagName)) return block.tagName.toLowerCase();
  if (block.tagName === 'PRE') return 'code';
  if (block.tagName === 'BLOCKQUOTE') return 'quote';
  const cls = [...block.classList].find(classStyle);
  return cls ?? 'p';
}

/** Turns a block into another paragraph style (keeps its text, its alignment and spacing). */
export function setBlockStyle(block, style) {
  if (!block || block.tagName === 'LI' || block.tagName === 'TD' || block.tagName === 'TH') {
    if (block) { for (const c of [...block.classList].filter(classStyle)) block.classList.remove(c); if (classStyle(style)) block.classList.add(style); }
    return block;
  }
  const tag = /^h[1-6]$/.test(style) ? style : 'p';
  let el = block;
  if (block.tagName.toLowerCase() !== tag) {
    el = document.createElement(tag);
    for (const attr of block.attributes) if (attr.name !== 'id') el.setAttribute(attr.name, attr.value);
    el.append(...block.childNodes);
    block.replaceWith(el);
  }
  for (const c of [...el.classList].filter(classStyle)) el.classList.remove(c);
  if (classStyle(style)) el.classList.add(style);
  if (!el.className) el.removeAttribute('class');
  if (!el.childNodes.length) el.innerHTML = '<br>';
  return el;
}

export function applyBlockStyle(root, style) {
  const range = selectionRange();
  const saved = range ? { sc: range.startContainer, so: range.startOffset, ec: range.endContainer, eo: range.endOffset } : null;
  const blocks = selectedBlocks(root);
  const made = blocks.map((block) => setBlockStyle(block, style));
  // The caret stays where it was when its block was rebuilt (the text nodes moved with it).
  if (saved && made.length) {
    try {
      const r = document.createRange();
      r.setStart(saved.sc.isConnected ? saved.sc : made[0], saved.sc.isConnected ? saved.so : 0);
      r.setEnd(saved.ec.isConnected ? saved.ec : made[made.length - 1], saved.ec.isConnected ? saved.eo : 0);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    } catch { /* the caret stays where the browser put it */ }
  }
  return made.length > 0;
}

export function setAlign(root, align) {
  for (const block of selectedBlocks(root)) { block.style.textAlign = align === 'left' ? '' : align; block.style.textAlignLast = ''; block.style.textJustify = ''; }
}

export function currentAlign(root) {
  const block = selectedBlocks(root)[0];
  const value = block ? getComputedStyle(block).textAlign : 'left';
  return { start: 'left', end: 'right', center: 'center', justify: 'justify', right: 'right' }[value] ?? 'left';
}

/**
 * The DOCX layout's single line, in ems of the font, as measured in the DOCX layout (the core's util::WORD_LINES, the
 * same table): the font's own height, a third more for an East Asian font. The page's --line.
 */
export const WORD_LINES = {
  'malgun gothic': 1.73,
  '맑은 고딕': 1.73,
  'segoe ui': 1.33,
  arial: 1.15,
  helvetica: 1.15,
  calibri: 1.22,
  cambria: 1.17,
  georgia: 1.14,
  'times new roman': 1.15,
  verdana: 1.22,
  tahoma: 1.21,
  consolas: 1.17,
  'courier new': 1.14,
  batang: 1.3,
  바탕: 1.3,
  gulim: 1.3,
  굴림: 1.3,
  dotum: 1.3,
  돋움: 1.3,
  gungsuh: 1.3,
  궁서: 1.3,
  'candara': 1.22,
  'constantia': 1.22,
  'corbel': 1.22,
  'franklin gothic medium': 1.14,
  'gabriola': 1.7,
  'impact': 1.22,
  'lucida console': 1,
  'palatino linotype': 1.35,
  'trebuchet ms': 1.16,
  'comic sans ms': 1.39,
  'ink free': 1.24,
  'gadugi': 1.33,
  'sylfaen': 1.32,
  'segoe print': 1.77,
  'sitka text': 1.25,
  'bahnschrift': 1.2,
  'ms gothic': 1.3,
  'yu gothic': 1.67,
  'simsun': 1.3,
  'microsoft yahei': 1.71,
  'microsoft jhenghei': 1.73,
  'meiryo': 1.95,
  'nanumgothic': 1.5,
  'nanum gothic': 1.5,
  '나눔고딕': 1.5,
  'noto sans kr': 1.88,
};

/** The line of a font the DOCX layout cannot find: it sets the text in Cambria, 1.17 em (measured). */
export const MISSING_FONT_LINE = 1.17;

/**
 * The DOCX layout's single line of `font` in ems ('': the default, Malgun Gothic): the table, else the font
 * as this computer has it (measuredLine), else a missing font's.
 */
export function wordLine(font) {
  const name = String(font ?? '').trim().replace(/^['"]|['"]$/g, '').toLowerCase() || 'malgun gothic';
  return WORD_LINES[name] ?? measuredFont(name)?.line ?? MISSING_FONT_LINE;
}

/**
 * A font the table does not have, measured here, as the DOCX layout works its line out (checked there
 * against 25 fonts): a Latin font's line is its own height with its line gap, which is the page's
 * `line-height: normal`; an East Asian font's is its height without the gap, a third more (1.3 ×).
 * Null where the font is not on this computer or there is no page to measure on.
 */
const MEASURED = new Map();
let measureCanvas = null;
export function measuredFont(name) {
  if (MEASURED.has(name)) return MEASURED.get(name);
  let result = null;
  if (typeof document !== 'undefined' && document.body && name) {
    measureCanvas ??= document.createElement('canvas').getContext('2d');
    const c = measureCanvas;
    const family = `'${name.replace(/'/g, '')}'`;
    const shape = (font, text) => {
      c.font = `100px ${font}`;
      const m = c.measureText(text);
      return [m.width, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent].map((v) => Math.round(v * 10)).join();
    };
    const latin = 'mmmmmlliWQ@';
    const installed = shape(`${family}, monospace`, latin) !== shape('monospace', latin) || shape(`${family}, serif`, latin) !== shape('serif', latin);
    if (installed) {
      // A glyph of its own: the same drawn whichever font would stand in for it.
      const own = (ch) => shape(`${family}, 'Batang'`, ch) === shape(`${family}, 'Malgun Gothic'`, ch) && shape(`${family}, 'Batang'`, ch) === shape(`${family}, 'Gulim'`, ch);
      const hangul = own('가');
      const eastAsian = hangul || own('一') || own('あ');
      let line;
      if (eastAsian) {
        c.font = `100px ${family}`;
        const m = c.measureText('Hg');
        line = ((m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) / 100) * 1.3;
      } else {
        const probe = document.createElement('div');
        probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:100px ${family};line-height:normal`;
        probe.textContent = 'Hg';
        document.body.append(probe);
        line = probe.getBoundingClientRect().height / 100;
        probe.remove();
      }
      if (line > 0.5 && line < 4) result = { line: Math.round(line * 100) / 100, hangul, eastAsian };
    }
  }
  MEASURED.set(name, result);
  return result;
}

/**
 * The DOCX layout's line for Hangul in a font without it: the East Asian font it falls back to (measured):
 * Malgun Gothic's for Times New Roman and for Chinese and Japanese fonts, a 1.3 em one for others.
 */
const HANGUL_FALLBACK_LINES = { 'times new roman': 1.73, 'ms gothic': 1.73, 'yu gothic': 1.73, 'microsoft yahei': 1.73, 'microsoft jhenghei': 1.73, meiryo: 1.73 };
const hangulFallbackLine = (name) => HANGUL_FALLBACK_LINES[name] ?? (measuredFont(name)?.eastAsian ? 1.73 : 1.3);
const EAST_ASIAN = ['malgun', '맑은', 'batang', '바탕', 'gulim', '굴림', 'dotum', '돋움', 'gungsuh', '궁서', 'nanum', '나눔', 'noto sans kr', 'noto serif kr', 'cjk', 'apple sd gothic', 'simsun'];
/** Hangul in this font is its own (it has the glyphs). */
const ownHangul = (name) => EAST_ASIAN.some((n) => name.includes(n)) || (!(name in HANGUL_FALLBACK_LINES) && measuredFont(name)?.hangul === true);
const HANGUL = /[가-힣ᄀ-ᇿ㄰-㆏]/;
const FONTED = '[style*="font-family"], font[face]';

/** The DOCX layout's single line of text in `family` (ems): the font's, or Hangul's fallback where it has none. */
function runLine(family, text) {
  const name = family.replace(/^['"]|['"]$/g, '').toLowerCase();
  let unit = wordLine(family);
  if (HANGUL.test(text) && !ownHangul(name)) unit = Math.max(unit, hangulFallbackLine(name));
  return unit;
}

/**
 * How a paragraph whose text has fonts of its own sets its lines, as the DOCX layout sets each line to its
 * tallest font: each such run its font's line (`runs`: element → --run-line), and the paragraph
 * itself (its strut: --text-line, --text-font) the lowest of them in that font, where all of its
 * text has fonts of its own; text in the style's font keeps the style's line. The core works out
 * the same (export/html.rs text_line, run_line).
 */
export function textLine(block) {
  const runs = new Map();
  if (!block.querySelector(FONTED)) return { line: '', font: '', runs };
  let plain = false;
  let lowest = null;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.data;
    if (!text.trim()) continue;
    const fonted = node.parentElement?.closest(FONTED);
    if (!fonted || !block.contains(fonted)) { plain = true; continue; }
    const family = (fonted.style.fontFamily || fonted.getAttribute('face') || '').split(',')[0].trim();
    const unit = Math.max(runs.get(fonted) ?? 0, runLine(family, text));
    runs.set(fonted, unit);
    if (!lowest || unit < lowest.unit) lowest = { unit, family: family.replace(/^['"]|['"]$/g, '') };
  }
  if (plain || !lowest) return { line: '', font: '', runs };
  return { line: String(lowest.unit), font: `'${lowest.family.replace(/'/g, '')}'`, runs };
}

const SERIF = /명조|바탕|신명|궁서|샘물|옛체|순명|송체|myeongjo|batang|myungjo|gungsuh|serif(?! *kr)|song|mincho|ming|roman|times|garamond|georgia|cambria/i;
const STAND_INS = "Batang, '바탕', AppleMyungjo, 'Noto Serif KR', 'Noto Serif CJK KR', serif";
// (Heavy ones first for those that are heavy by themselves.)
const HEAVY = /견\s*명조|태\s*명조|견출명조|HYMyeongJo-?\s?Extra/i;
const HEAVY_INS = `'OmniBlank', 'HYMyeongJo-Extra', 'HYMyeongJo Extra', 'NanumMyeongjo ExtraBold', ${STAND_INS}`;
const namesOf = (family) => String(family ?? '').split(',').map((n) => n.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
/** The fonts that stand in for those this computer does not have: of their kind (with or without serifs). '' where they are here. */
export function standIns(family) {
  for (const n of namesOf(family)) {
    if (/^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(n) || n.startsWith('var(') || measuredFont(n.toLowerCase())) continue;
    const listed = listedAs(n).filter((l) => measuredFont(l.toLowerCase())).map((l) => `'${l}'`);
    const kind = SERIF.test(n) && !/sans|gothic|고딕|돋움|굴림/i.test(n) ? (HEAVY.test(n) ? HEAVY_INS : STAND_INS) : plainKind(n);
    if (listed.length || kind) return [...(listed.length ? ["'OmniBlank'"] : []), ...listed, kind || 'sans-serif'].join(', ');
  }
  return '';
}

/** The rules that give text in `root` (which `scope` selects) whose fonts are not here others of their kind. */
export function standInSheet(root, scope) {
  const lists = new Map();
  for (const el of root.querySelectorAll(FONTED)) {
    const names = namesOf(el.style.fontFamily || el.getAttribute('face'));
    if (names.length) lists.set(names.join('|'), names);
  }
  // (A longer list says more, a longer name is not the shorter one in it.)
  return [...lists.values()].sort((a, b) => a.length - b.length || a.join().length - b.join().length).map((names) => {
    // (The fonts of this maker draw a box for a space that does not break, also where they are found by their own names.)
    const boxed = names.some((n) => /^H[Y2]/i.test(n));
    const list = standIns(names.join(',')) || (boxed ? 'var(--doc-fallback, sans-serif)' : '');
    if (!list) return '';
    return `${scope} ${names.map((n) => `[style*="${CSS.escape(n)}"]`).join('')} { font-family: ${boxed ? "'OmniBlank', " : ''}${names.map((n) => `'${n.replace(/['\\]/g, '')}'`).join(', ')}, ${list} !important; }`;
  }).filter(Boolean).join('\n');
}

const SPACES = new Map();
/** How wide a space is in these fonts (ems). */
function spaceWidth(family) {
  if (!SPACES.has(family)) {
    measureCanvas ??= document.createElement('canvas').getContext('2d');
    measureCanvas.font = `100px ${family}`;
    SPACES.set(family, Math.round(measureCanvas.measureText(' ').width * 10) / 1000);
  }
  return SPACES.get(family);
}

/**
 * The rules that make every space in `root` (which `scope` selects) half a letter wide, as documents
 * of the .hwp kind have them, in whatever fonts its text has.
 */
export function spacesSheet(root, scope) {
  const at = (selector, family) => `${scope} ${selector} { word-spacing: calc(${Math.round((0.5 - spaceWidth(family)) * 1000) / 1000}em - var(--sp, 0) * 0.5em); }`;
  const names = new Map();
  for (const el of root.querySelectorAll(FONTED)) {
    const name = (el.style.fontFamily || el.getAttribute('face') || '').split(',')[0].trim().replace(/^['"]|['"]$/g, '');
    if (name && !names.has(name)) names.set(name, getComputedStyle(el).fontFamily);
  }
  // Every text by the fonts of its paragraph; text of another size in them measures anew.
  const bodies = new Map();
  for (const el of root.querySelectorAll(`.doc-body :is(${BLOCKS}), .doc-notes :is(${BLOCKS}), .sheet-part :is(${BLOCKS}), .sheet-part`)) {
    const key = `${el.tagName.toLowerCase()}${[...el.classList].filter((c) => /^[\w-]+$/.test(c)).map((c) => `.${c}`).join('')}`;
    if (!bodies.has(key)) bodies.set(key, getComputedStyle(el).fontFamily);
  }
  const own = [...names.keys()].sort((a, b) => a.length - b.length);
  return [
    ...[...bodies].flatMap(([key, family]) => [at(`:where(${key})`, family), at(`:where(${key}) :is(span[style*="font-size"], sup, sub)`, family)]),
    ...own.flatMap((name) => { const s = `:is(.doc-body, .doc-notes, .sheet-part) [style*="${CSS.escape(name)}"]`; return [at(s, names.get(name)), at(`${s} :is(span[style*="font-size"], sup, sub)`, names.get(name))]; }),
  ].join('\n');
}

const SIZED = 'span[style*="font-size"], font[size]';
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, pre, td, th, blockquote';

/**
 * The size of a paragraph's own line (--text-size) where all of its text has sizes of its own: the
 * smallest, so that no line is taller than its letters make it. A paragraph that was empty keeps the
 * size it has (data-mk, fmtx.rs mark_size). The core works out the same (export/html.rs text_size).
 */
function textSize(block) {
  const mark = parseFloat(block.dataset.mk ?? '') || 0;
  let least = 0;
  // (A page number, a date … is a letter of the paragraph's own size.)
  let plain = [...block.querySelectorAll('.field[data-field]')].some((f) => /^(page|pages|date|time|title|author|filename|seq)(:|$)/.test(f.dataset.field) && !block.contains(f.closest(SIZED)));
  if (!plain && block.querySelector(SIZED)) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && !plain; node = walker.nextNode()) {
      if (!node.data.trim()) continue;
      const sized = node.parentElement?.closest(SIZED);
      if (!sized || !block.contains(sized)) { plain = true; break; }
      const size = Math.round((parseFloat(getComputedStyle(sized).fontSize) || 0) * 7.5) / 10;
      if (size && (!least || size < least)) least = size;
    }
  }
  const size = plain ? mark : least || mark;
  return size ? `${size}pt` : '';
}

const setVar = (el, name, value) => {
  if (el.style.getPropertyValue(name).trim() === value) return;
  if (value) el.style.setProperty(name, value); else el.style.removeProperty(name);
};

/** Each paragraph's lines (textLine) brought up to date, in the blocks under `root`. */
export function fitTextLines(root) {
  const blocks = new Set();
  for (const el of root.querySelectorAll(`${FONTED}, ${SIZED}, [data-mk]`)) {
    const block = el.closest(BLOCKS);
    if (block && root.contains(block)) blocks.add(block);
  }
  for (const el of root.querySelectorAll('[style*="--text-line"], [style*="--text-font"], [style*="--text-size"]')) blocks.add(el);
  // (Measured before anything is written.)
  const sizes = new Map([...blocks].map((block) => [block, textSize(block)]));
  const set = new Set();
  for (const block of blocks) {
    const { line, font, runs } = textLine(block);
    setVar(block, '--text-line', line);
    setVar(block, '--text-font', font);
    setVar(block, '--text-size', sizes.get(block));
    // A paragraph's own spacing as --lines too (older pages have only its line-height), for its runs.
    const own = /^calc\(\s*([\d.]+)\s*\*/.exec(block.style.lineHeight ?? '');
    if (own) setVar(block, '--lines', own[1]);
    for (const [el, unit] of runs) { setVar(el, '--run-line', String(unit)); set.add(el); }
  }
  // A run no longer in a font of its own (or with no text) loses its line.
  for (const el of root.querySelectorAll('[style*="--run-line"]')) if (!set.has(el)) el.style.removeProperty('--run-line');
}

export const MIN_LINE_SPACING = 0.5;
export const MAX_LINE_SPACING = 5;

/** A paragraph's own line spacing as the core writes it: m of the DOCX layout's lines in the font. */
const lineCss = (multiple) => `calc(${multiple} * var(--line, 1.15))`;

/** Line spacing as a multiple of the DOCX layout's single line (1, 1.15, 1.5, 2 …); null: the style's. */
export function setLineSpacing(root, multiple) {
  const m = multiple ? Math.round(Math.min(MAX_LINE_SPACING, Math.max(MIN_LINE_SPACING, multiple)) * 100) / 100 : null;
  for (const block of selectedBlocks(root)) {
    setLineRule(block, null);
    // (As its style measures: by the font's line or by the letters.)
    if (m) setLineRule(block, lineRuleOf(block).rule === 'em' ? 'em' : '', m);
  }
}

const LINE_PROPS = ['--lx', '--em', '--lines', 'line-height'];
/**
 * A paragraph's own line rule: '' so many of the font's lines, 'em' so many times the letter size,
 * 'gap' the letters and so many points, 'emLeast' the letters but at least so many points, 'exact',
 * 'atLeast' (of the font's line); null: its style's. (The core: linefit.rs, fmtx.rs html.)
 */
export function setLineRule(block, rule, value = 1) {
  for (const name of LINE_PROPS) block.style.removeProperty(name);
  if (rule === null) return;
  const set = (name, v) => block.style.setProperty(name, v);
  if (rule === 'em') set('--em', String(value));
  else if (rule === 'gap') set('--em', `calc(1em + ${value}pt)`);
  else if (rule === 'emLeast') set('--em', `max(${value}pt, 1em)`);
  else if (rule === 'exact') { set('--lx', 'exact'); set('--em', `${value}pt`); set('line-height', `${value}pt`); } else if (rule === 'atLeast') { set('--lx', 'atLeast'); set('--em', 'initial'); set('line-height', `max(${value}pt, 1em * var(--line, 1.15))`); } else {
    // --lines too: runs in fonts of their own take their lines from it (editor.css).
    set('--lines', String(value));
    set('line-height', lineCss(value));
    set('--em', 'initial');
  }
}

/** How a paragraph's lines are measured, its own way or its style's: { rule, value }. */
export function lineRuleOf(block) {
  const s = block.style;
  const lx = s.getPropertyValue('--lx').trim();
  const points = (text) => { const m = /([\d.]+)(pt|px)/.exec(text); return m ? Math.round(Number(m[1]) * (m[2] === 'px' ? 75 : 100)) / 100 : 0; };
  if (lx) return { rule: lx, value: points(s.lineHeight) };
  const em = getComputedStyle(block).getPropertyValue('--em').trim();
  if (/^[\d.]+$/.test(em)) return { rule: 'em', value: Math.round(Number(em) * 100) / 100 };
  if (em.startsWith('calc(')) return { rule: 'gap', value: points(em) };
  if (em.startsWith('max(')) return { rule: 'emLeast', value: points(em) };
  const own = /^calc\(\s*([\d.]+)\s*\*/.exec(s.lineHeight ?? '');
  const lines = own ? Number(own[1]) : parseFloat(getComputedStyle(block).getPropertyValue('--lines'));
  return { rule: '', value: Number.isFinite(lines) && lines > 0 ? Math.round(lines * 100) / 100 : 1.15 };
}

/** A block's line spacing: its own, or its style's (--lines, editor.css). */
export function lineSpacingOf(block) {
  const { rule, value } = lineRuleOf(block);
  if (rule === '' || rule === 'em') return value;
  // (In points: as so many times the letters.)
  const size = (parseFloat(getComputedStyle(block).fontSize) || 14) * 0.75;
  return Math.round(((rule === 'gap' ? size + value : value) / size) * 100) / 100;
}

/** The line spacing of the paragraph at the caret: its own, or its style's as shown. */
export function currentLineSpacing(root) {
  const block = selectedBlocks(root)[0];
  return block ? lineSpacingOf(block) : 1.15;
}

/** Space before or after, in points. */
export function setSpacing(root, side, pt) {
  for (const block of selectedBlocks(root)) block.style[side === 'before' ? 'marginTop' : 'marginBottom'] = pt === null ? '' : `${pt}pt`;
}

/**
 * A block's own margins: without what the page layout adds (the push to the next page, a section's
 * margins), which live in the view's style sheet and must not show as the paragraph's spacing.
 */
export function ownStyle(block) {
  const push = block.getAttribute('data-push');
  if (!push) return getComputedStyle(block);
  block.removeAttribute('data-push');
  const cs = getComputedStyle(block);
  const out = { marginTop: cs.marginTop, marginBottom: cs.marginBottom, marginLeft: cs.marginLeft, marginRight: cs.marginRight, textIndent: cs.textIndent };
  block.setAttribute('data-push', push);
  return out;
}

export function currentSpacing(root, side) {
  const block = selectedBlocks(root)[0];
  if (!block) return 0;
  return Math.round(parseFloat(ownStyle(block)[side === 'before' ? 'marginTop' : 'marginBottom']) * 72 / 96 * 10) / 10;
}

/** Indents in points: left, right, first (negative = hanging). */
export function setIndent(root, kind, pt) {
  const prop = { left: 'marginLeft', right: 'marginRight', first: 'textIndent' }[kind];
  for (const block of selectedBlocks(root)) block.style[prop] = pt ? `${pt}pt` : '';
}

export function currentIndent(root, kind) {
  const block = selectedBlocks(root)[0];
  if (!block) return 0;
  const prop = { left: 'marginLeft', right: 'marginRight', first: 'textIndent' }[kind];
  return Math.round(parseFloat(ownStyle(block)[prop]) * 72 / 96 * 10) / 10 || 0;
}

/** Increase / decrease indent: a list item moves a level, a paragraph moves 36 pt. */
export function indent(root, direction) {
  const blocks = selectedBlocks(root);
  if (blocks.some((b) => b.tagName === 'LI')) { exec(direction > 0 ? 'indent' : 'outdent'); return; }
  for (const block of blocks) {
    const now = parseFloat(block.style.marginLeft) || 0;
    const next = Math.max(0, now + direction * 36);
    block.style.marginLeft = next ? `${next}pt` : '';
  }
}

export function setShading(root, color) {
  for (const block of selectedBlocks(root)) block.style.backgroundColor = color || '';
}

export function setBorder(root, border) {
  for (const block of selectedBlocks(root)) {
    block.style.border = border || '';
    block.style.padding = border ? '2pt 4pt' : '';
  }
}

export function setKeep(root, key, on) {
  for (const block of selectedBlocks(root)) {
    if (key === 'pageBreakBefore') block.style.breakBefore = on ? 'page' : '';
    if (key === 'rtl') block.style.direction = on ? 'rtl' : '';
    // Keep with next / keep lines together: CSS print breaks (docscore reads them as the DOCX layout's keepNext / keepLines).
    if (key === 'keepNext') {
      // (A heading is kept with its text unless told otherwise.)
      const heading = /^H[1-6]$/.test(block.tagName);
      block.style.breakAfter = on && !heading ? 'avoid' : '';
      const flags = new Set((block.dataset.px ?? '').split(' ').filter((f) => f && f !== 'loose'));
      if (heading && !on) flags.add('loose');
      if (flags.size) block.dataset.px = [...flags].join(' '); else delete block.dataset.px;
    }
    if (key === 'keepLines') block.style.breakInside = on ? 'avoid' : '';
  }
}

/** A drop cap `lines` tall on the selected paragraphs (0 takes it away). */
export function setDropCap(root, lines) {
  for (const block of selectedBlocks(root)) {
    if (!block.matches('p')) continue;
    if (lines > 0) block.dataset.dropCap = String(lines); else delete block.dataset.dropCap;
  }
}

/** Whether a paragraph is kept on one page with the next: headings unless told otherwise (data-px "loose"). */
export const keptWithNext = (block) => block?.style.breakAfter === 'avoid' || (/^H[1-6]$/.test(block?.tagName ?? '') && !block.matches('[data-px~="loose"]'));

/** Whether the paragraph with the caret is kept with the next one ('keepNext') or kept whole ('keepLines'). */
export function currentKeep(root, key) {
  const block = selectedBlocks(root)[0];
  if (!block) return false;
  if (key === 'keepNext') return keptWithNext(block);
  return block.style.breakInside === 'avoid';
}

/** The drop cap of the paragraph with the caret (0 = none). */
export function currentDropCap(root) {
  return Number(selectedBlocks(root)[0]?.dataset?.dropCap) || 0;
}

// ───────────────────────── lists

export function currentList(root) {
  const block = selectedBlocks(root)[0];
  const list = block?.closest?.('ul, ol');
  if (!list || !root.contains(list)) return null;
  const task = list.classList.contains('task-list');
  return { ordered: list.tagName === 'OL', task, format: list.style.listStyleType || (list.tagName === 'OL' ? 'decimal' : 'disc') };
}

/** An element renamed (a new element with the same attributes and children in its place). */
function renameElement(el, tag) {
  if (el.tagName === tag.toUpperCase()) return el;
  const next = document.createElement(tag);
  for (const attr of el.attributes) next.setAttribute(attr.name, attr.value);
  while (el.firstChild) next.append(el.firstChild);
  el.replaceWith(next);
  return next;
}

/** The checkbox of a task-list item (and the space after it) added or taken away. */
function setTaskBox(li, on) {
  const box = li.querySelector(':scope > input[type="checkbox"]');
  if (on && !box) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.contentEditable = 'false';
    li.dataset.checked = 'false';
    li.prepend(input, document.createTextNode(' '));
  } else if (!on && box) {
    const after = box.nextSibling;
    if (after?.nodeType === 3 && after.data === ' ') after.remove();
    else if (after?.nodeType === 3 && after.data.startsWith(' ')) after.deleteData(0, 1);
    box.remove();
    li.removeAttribute('data-checked');
  }
}

/** A list made to be `kind` (bullet | number | check) with the marker `format`. */
function shapeList(list, kind, format) {
  const shaped = renameElement(list, kind === 'number' ? 'ol' : 'ul');
  shaped.classList.toggle('task-list', kind === 'check');
  if (!shaped.classList.length) shaped.removeAttribute('class');
  for (const li of shaped.children) if (li.tagName === 'LI') setTaskBox(li, kind === 'check');
  shaped.style.listStyleType = kind === 'check' ? 'none' : format || (kind === 'number' ? 'decimal' : 'disc');
  return shaped;
}

/** A list item taken out of its list as a paragraph; the list is split around it. */
function unlistItem(li) {
  const list = li.parentElement;
  setTaskBox(li, false);
  const p = document.createElement('p');
  const nested = [];
  for (const child of [...li.childNodes]) {
    if (child.nodeType === 1 && /^(UL|OL)$/.test(child.tagName)) nested.push(child);
    else p.append(child);
  }
  if (!p.childNodes.length) p.append(document.createElement('br'));
  const after = [...list.children].slice([...list.children].indexOf(li) + 1);
  li.remove();
  list.after(p, ...nested);
  if (after.length) {
    const rest = list.cloneNode(false);
    rest.append(...after);
    (nested.at(-1) ?? p).after(rest);
  }
  if (!list.children.length) list.remove();
  return p;
}

/** bullet | number | check | none, with a format for the marker. Done on the DOM (the browser's list
 *  commands put lists inside paragraphs and cannot take a checklist apart). */
export function setList(root, kind, format = '') {
  const range = selectionRange();
  const keep = range ? [range.startContainer, range.startOffset, range.endContainer, range.endOffset] : null;
  const blocks = selectedBlocks(root).filter((b) => !/^(TD|TH)$/.test(b.tagName));
  if (!blocks.length) return;
  const items = blocks.filter((b) => b.tagName === 'LI');
  const others = blocks.filter((b) => b.tagName !== 'LI');
  let first = null;
  if (kind === 'none') {
    for (const li of items) { const p = unlistItem(li); first ??= p; }
  } else {
    for (const list of new Set(items.map((li) => li.parentElement))) first ??= shapeList(list, kind, format);
    // Paragraphs and headings next to each other become one list (joined to a list just before it).
    let list = null;
    for (const block of others) {
      const li = document.createElement('li');
      for (const attr of ['style', 'dir']) if (block.getAttribute(attr)) li.setAttribute(attr, block.getAttribute(attr));
      while (block.firstChild) li.append(block.firstChild);
      if (!list || list.nextElementSibling !== block) {
        const before = block.previousElementSibling;
        const same = before && /^(UL|OL)$/.test(before.tagName) && (before.tagName === 'OL') === (kind === 'number') && before.classList.contains('task-list') === (kind === 'check');
        if (same) list = before;
        else { list = document.createElement(kind === 'number' ? 'ol' : 'ul'); block.before(list); }
      }
      list.append(li);
      block.remove();
      list = shapeList(list, kind, format);
      first ??= list;
    }
  }
  // The selection kept where its text is (text nodes moved with their content).
  if (keep && keep[0].isConnected && keep[2].isConnected) {
    const r = document.createRange();
    try { r.setStart(keep[0], keep[1]); r.setEnd(keep[2], keep[3]); getSelection().removeAllRanges(); getSelection().addRange(r); } catch { /* left as the browser has it */ }
  } else if (first) {
    const r = document.createRange();
    r.selectNodeContents(first.querySelector('li') ?? first);
    r.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }
}

/** The list numbering starts again at `start`. */
export function setListStart(root, start) {
  const list = selectedBlocks(root)[0]?.closest('ol');
  if (list) { if (start > 1) list.setAttribute('start', String(start)); else list.removeAttribute('start'); }
}

// ───────────────────────── inserting

/** A space right before the caret at the end of its text node is collapsed whitespace to the browser,
 *  which drops it when something is inserted after it: made a hard space first (the browser turns it
 *  back into a plain one once words follow). */
function keepSpaceBefore() {
  const sel = getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return () => {};
  const { startContainer: node, startOffset: at } = sel.getRangeAt(0);
  if (node.nodeType !== 3 || at !== node.length || at === 0 || node.data[at - 1] !== ' ') return () => {};
  node.replaceData(at - 1, 1, '\u00a0');
  sel.collapse(node, at);
  // Once something follows it, it is a plain space again.
  return () => {
    if (!node.isConnected || node.data[at - 1] !== '\u00a0' || at !== node.length) return;
    const after = document.createRange();
    after.setStartAfter(node);
    after.setEnd(node.parentElement.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, div') ?? node.parentNode, (node.parentElement.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, div') ?? node.parentNode).childNodes.length);
    if (/^\S/.test(after.toString())) node.replaceData(at - 1, 1, ' ');
  };
}

export function insertHtml(html) {
  const done = keepSpaceBefore();
  exec('insertHTML', html);
  done();
}

/** Inline markup (words, breaks, spans) at the caret as nodes, the caret after them: insertHTML moves
 *  a line break at a paragraph's end out of it. */
export function insertInlineHtml(html) {
  const range = selectionRange();
  if (!range) return false;
  range.deleteContents();
  const frag = range.createContextualFragment(html);
  const last = frag.lastChild;
  if (!last) return false;
  range.insertNode(frag);
  const after = document.createRange();
  after.setStartAfter(last);
  getSelection().removeAllRanges();
  getSelection().addRange(after);
  return true;
}

export function insertText(text) {
  const done = keepSpaceBefore();
  exec('insertText', text);
  done();
}

/** A node at the caret (the selection is replaced), the caret after it. */
export function insertNode(node) {
  const range = selectionRange();
  if (!range) return false;
  range.deleteContents();
  range.insertNode(node);
  const after = document.createRange();
  after.setStartAfter(node);
  after.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(after);
  return true;
}

/** A block after the block that holds the caret (tables, the contents, rules, breaks). */
export function insertBlockHtml(root, html) {
  const range = selectionRange();
  const block = range && root.contains(range.startContainer) ? topBlock(range.startContainer, root) : null;
  const holder = document.createElement('div');
  holder.innerHTML = html;
  const nodes = [...holder.childNodes];
  const empty = block && !block.textContent.trim() && !block.querySelector('img, table, .shape, .field, .math') && block.matches('p');
  if (block) block.after(...nodes); else root.append(...nodes);
  // A paragraph after it, so the text can go on.
  const last = nodes[nodes.length - 1];
  let next = last?.nextElementSibling;
  if (!next || next.matches('table, hr, .toc')) {
    next = document.createElement('p');
    next.innerHTML = '<br>';
    last.after(next);
  }
  if (empty) block.remove();
  const caret = document.createRange();
  const firstCell = nodes.find((n) => n.nodeType === 1 && n.matches('table'))?.querySelector('td, th');
  const target = firstCell?.querySelector('p') ?? firstCell ?? next;
  caret.selectNodeContents(target);
  caret.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(caret);
  return nodes;
}

/** The child of `root` that holds `node`. */
export function topBlock(node, root) {
  let el = node.nodeType === 1 ? node : node.parentElement;
  while (el && el.parentElement !== root) el = el.parentElement;
  return el && el.parentElement === root ? el : null;
}

/** A unique id for new notes and comments. */
export function newId(root, attr, prefix = '') {
  const used = new Set([...root.querySelectorAll(`[${attr}]`)].map((el) => el.getAttribute(attr)));
  let n = used.size + 1;
  while (used.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}
