// The word processor's writing tools, beside wordtools.js: decorative text and text effects, Hanja and
// back, ruby text, enclosed letters, quick parts, cover pages, the thesaurus, fields to fill in and the
// fill-in-only mode, drawing a table, ink on the pages, manuscript paper and vertical writing.
//
// app.js hands over what it has (ctx) and gets commands, the menus' command ids and an API back. As in
// wordtools.js every function that asks takes the answers instead (`values`): the checks use that.
import { formDialog } from './ui/dialog.js';
import { t } from './i18n.js';
import { escapeHtml } from './ui/dom.js';
import * as fmt from './editor/format.js';
import * as native from './platform/native.js';
import { cleanHtml } from './editor/docview.js';
import { setPlacement } from './editor/placement.js';
import { pageModes, inkOf, inkPictures, inkToText as convertInk } from './editor/pagemodes.js';
import { CONTROL_KINDS, ctlOf, ctlData, setCtl, makeControl, freshId, dateIn, DATE_PATTERNS, fillControl, controlsOf, goToControl, nextControl, prepareControls, wireControls, defaultPrompt } from './editor/controls.js';
import { wordArtPng, normalizeArt, parseEffect, textEffectCss } from './ui/wordart.js';
import { openWordArt, openTextEffects } from './ui/wordartwindow.js';
import { openHanja, openThesaurus, openGallery, openEnclose, encloseHtml } from './ui/pluswindows.js';
import { loadHanja, toHangul, hasHan, hasHangul, formText, rememberChoice, convert } from './domain/hanja.js';
import { sameCase } from './domain/thesaurus.js';
import { quickParts, partCategories, savePart, partAtEnd, exportParts, importParts } from './domain/quickparts.js';
import { COVER_IDS, COVER_TAG, coverCategory, coverPicture, coverLines } from './domain/covers.js';

const round = (v) => Math.round(v * 100) / 100;
const WORD = /[\p{L}\p{M}\p{N}'’-]/u;
const ATOMS = '.field, .math, .shape, sup.fn-ref, .ruby, .enclose, .toc, table';

/** The whole word round a place in the text (a range; null: no letter there). */
export function wordAround(node, offset, root) {
  const block = fmt.blockOf(node, root) ?? root;
  const nodes = [];
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let text = '';
  let at = -1;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n === node) at = text.length + offset;
    else if (at < 0 && node.nodeType === 1 && (node.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_CONTAINED_BY ? [...node.childNodes].findIndex((c) => c.contains(n)) >= offset : node.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)) at = text.length;
    // (What is not typed letter by letter ends a word.)
    const atom = n.parentElement.closest(ATOMS);
    const own = atom && block.contains(atom) && atom !== block && !atom.contains(node) ? ' '.repeat(n.length) : n.data;
    nodes.push({ n, from: text.length });
    text += own;
  }
  if (at < 0) at = text.length;
  let a = at;
  let b = at;
  while (a > 0 && WORD.test(text[a - 1])) a -= 1;
  while (b < text.length && WORD.test(text[b])) b += 1;
  if (a === b) return null;
  const place = (i, end) => { for (const { n, from } of nodes) if (end ? i > from && i <= from + n.length : i >= from && i < from + n.length) return [n, i - from]; return null; };
  const [s, e] = [place(a, false), place(b, true)];
  if (!s || !e) return null;
  const range = document.createRange();
  range.setStart(...s);
  range.setEnd(...e);
  return range;
}

/** Puts nodes in place of a range's text (in the letters' own format) and selects them. */
function replaceWith(range, nodes) {
  // Into the first letter's own node, so the new text looks like the old.
  if (range.startContainer.nodeType === 3 && range.endContainer !== range.startContainer) {
    const first = range.startContainer;
    const rest = range.cloneRange();
    rest.setStart(first, range.startOffset);
    rest.deleteContents();
    range = document.createRange();
    range.setStart(first, first.length);
    range.collapse(true);
  } else range.deleteContents();
  const list = nodes.map((n) => (typeof n === 'string' ? document.createTextNode(n) : n)).filter((n) => n.nodeType !== 3 || n.data);
  for (const n of [...list].reverse()) range.insertNode(n);
  if (!list.length) return;
  const after = document.createRange();
  after.setStartBefore(list[0]);
  after.setEndAfter(list[list.length - 1]);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(after);
}

const rubyNode = (word, ruby, under = false) => {
  const el = document.createElement('span');
  el.className = 'ruby';
  el.dataset.ruby = ruby;
  if (under) el.dataset.under = '1';
  const rb = document.createElement('span');
  rb.className = 'rb';
  rb.textContent = word;
  el.append(rb);
  el.contentEditable = 'false';
  return el;
};
const nodeOf = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d.firstChild; };

export function wordPlus(ctx) {
  const { C } = ctx;
  const has = () => ctx.onDoc();
  const view = () => ctx.view();
  const doc = () => ctx.activeDoc();
  /** A dialog, with the text's selection as it was when the dialog closes (a field in it takes the focus). */
  async function keeping(open) {
    ctx.rememberRange();
    const range = ctx.lastRange()?.cloneRange() ?? null;
    const result = await open();
    const root = range?.startContainer.isConnected && view()?.el.contains(range.startContainer) ? fmt.editableRoot(range.startContainer) ?? view().body : null;
    if (root) {
      root.focus({ preventScroll: true });
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      ctx.rememberRange();
    }
    return result;
  }
  const ask = (params) => keeping(() => formDialog(params));
  const selectedPicture = (kind) => { const el = ctx.selectedObject(); return el?.isConnected && el.matches?.(`img[data-graphic="${kind}"]`) ? el : null; };
  const protectedFor = () => doc()?.model?.protection?.mode || '';
  const filling = () => protectedFor() === 'forms';

  /** The selection, or the word at the caret, made the selection. → { range, text } or null (with a word to the user). */
  function chosen({ quiet = false, whole = false } = {}) {
    const v = view();
    if (!v) return null;
    ctx.rememberRange();
    let range = ctx.lastRange()?.cloneRange() ?? null;
    const root = range && (fmt.editableRoot(range.startContainer) ?? (v.flow.contains(range.startContainer) ? v.body : null));
    if (range?.collapsed) range = whole ? null : wordAround(range.startContainer, range.startOffset, root);
    const text = range?.toString() ?? '';
    if (!root || !range || !text.trim()) { if (!quiet) ctx.notify('info', t('plus.chooseWord')); return null; }
    // Without the spaces at its ends.
    if (range.startContainer.nodeType === 3 && range.endContainer.nodeType === 3) {
      const lead = /^\s*/.exec(range.startContainer.data.slice(range.startOffset))[0].length;
      const tail = /\s*$/.exec(range.endContainer.data.slice(0, range.endOffset))[0].length;
      if (lead && range.startOffset + lead < range.startContainer.length) range.setStart(range.startContainer, range.startOffset + lead);
      if (tail && range.endOffset - tail > 0) range.setEnd(range.endContainer, range.endOffset - tail);
    }
    root.focus({ preventScroll: true });
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    ctx.rememberRange();
    return { range, text: range.toString(), root };
  }
  const oneLine = (range) => { const a = fmt.blockOf(range.startContainer, view().body); return a === fmt.blockOf(range.endContainer, view().body); };

  // ───────────────────────── decorative text

  /** Insert → Decorative text… (or edit the selected one). values: the art (ui/wordart.js). */
  async function wordArt(values = null, target = selectedPicture('wordart')) {
    let old = null;
    if (target) try { old = normalizeArt(JSON.parse(target.dataset.graphicData)); } catch { old = null; }
    const picked = !old && !values ? chosen({ quiet: true, whole: true })?.text.trim().slice(0, 200) : '';
    const art = values ? normalizeArt({ ...old, ...values }) : await keeping(() => openWordArt({ art: old ?? (picked ? { ...normalizeArt({}), text: picked } : null), fonts: ctx.fonts().slice(1) }));
    if (!art || !art.text.trim()) return false;
    const { png, width, height } = wordArtPng(art);
    const v = view();
    const p = v.pageSize();
    const most = ((p.width - p.left - p.right) * 72) / 96;
    let scale = Math.min(1, most / width);
    if (target && old) {
      // As large as the user had made it.
      const was = wordArtPng(old, 1);
      const now = parseFloat(target.style.width);
      if (now && was.width) scale = now / was.width;
    }
    const size = (img) => {
      img.src = png;
      img.alt = art.text;
      img.style.width = `${round(width * scale)}pt`;
      img.style.height = `${round(height * scale)}pt`;
      img.dataset.graphic = 'wordart';
      img.dataset.graphicData = JSON.stringify(art);
    };
    return ctx.edit('wordArt', () => {
      if (target?.isConnected) { size(target); return true; }
      const img = document.createElement('img');
      size(img);
      return fmt.insertNode(img);
    });
  }

  /** Pictures of decorative text read from a file that keeps only the text and its look: drawn here. */
  function drawArt(img) {
    try { const art = normalizeArt(JSON.parse(img.dataset.graphicData)); return wordArtPng(art).png; } catch { return ''; }
  }

  /** Format → Text effects…: outline, shadow and glow on the selected text. values { effect } ('' takes them off). */
  async function textEffects(values = null) {
    const at = chosen();
    if (!at) return false;
    const start = (at.range.startContainer.nodeType === 1 ? at.range.startContainer : at.range.startContainer.parentElement).closest('[data-fx]');
    const now = start?.dataset.fx ?? '';
    const effect = values ? values.effect ?? '' : await keeping(() => openTextEffects({ effect: now, sample: at.text }));
    if (effect === null) return false;
    return ctx.edit('textEffects', (root) => {
      const range = fmt.selectionRange();
      if (!range || range.collapsed) return false;
      for (const span of fmt.wrapRange(range, 'span')) {
        // Directly in a span that is only there for the older effect: that one changes.
        const outer = span.parentElement;
        const only = outer?.matches('span[data-fx]') && outer.childNodes.length === 1;
        const el = only ? outer : span;
        if (only) span.replaceWith(...span.childNodes);
        const inside = el.parentElement?.closest('[data-fx]');
        if (effect || inside && root.contains(inside) && inside.dataset.fx) {
          el.dataset.fx = effect;
          const css = textEffectCss(parseEffect(effect));
          for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v || (inside ? { '-webkit-text-stroke': '0', 'paint-order': 'normal', 'text-shadow': 'none' }[k] : ''));
        } else {
          delete el.dataset.fx;
          for (const k of ['-webkit-text-stroke', 'paint-order', 'text-shadow']) el.style.removeProperty(k);
          if (!el.getAttribute('style')) el.removeAttribute('style');
          if (!el.attributes.length) el.replaceWith(...el.childNodes);
        }
      }
      return true;
    });
  }

  // ───────────────────────── Hanja

  /** The nodes a conversion gives: text, or the words with their reading above. */
  const hanNodes = (parts, form) => (form === 'ruby'
    ? parts.map((p) => (p.han ? rubyNode(p.han, p.text) : p.text))
    : [parts.map((p) => (p.han ? formText(p.text, p.han, form) : p.text)).join('')]);

  /**
   * Edit → Hanja (F9): the selection or the word at the caret. Hanja goes back to Hangul at once, Hangul
   * asks which Hanja. values { form, parts: [{ text, han }] } or { form } (each word's first candidate).
   */
  async function hanja(values = null) {
    const office = !has() && ctx.textHost?.();
    if (office) return hanjaIn(office, values);
    const at = chosen();
    if (!at) return false;
    if (!hasHangul(at.text) && hasHan(at.text)) return hanjaToHangul();
    if (!hasHangul(at.text)) { ctx.notify('info', t('hanja.noHangul')); return false; }
    await ctx.busy(t('hanja.loading'), () => loadHanja());
    const form = values?.form ?? ctx.state.hanjaForm ?? 'han';
    const result = values?.parts ? values : values ? { form, text: convert(at.text, form) } : await keeping(() => openHanja({ text: at.text, ruby: oneLine(at.range), form }));
    if (!result) return false;
    ctx.state.hanjaForm = result.form;
    for (const p of result.parts ?? []) if (p.han) rememberChoice(p.text, p.han);
    return ctx.edit('hanja', () => { const range = fmt.selectionRange(); if (!range || range.collapsed) return false; replaceWith(range, result.parts ? hanNodes(result.parts, result.form) : [result.text]); return true; });
  }

  /** The same in a spreadsheet's cells or a presentation's text. host: { text, replace(text) }. */
  async function hanjaIn(host, values = null, back = false) {
    if (!host.text.trim()) { ctx.notify('info', t('plus.chooseWord')); return false; }
    await ctx.busy(t('hanja.loading'), () => loadHanja());
    if (back || !hasHangul(host.text) && hasHan(host.text)) return host.convert(toHangul);
    if (!hasHangul(host.text)) { ctx.notify('info', t('hanja.noHangul')); return false; }
    const form = values?.form ?? 'han';
    if (values && !values.parts) return host.convert((s) => convert(s, form));
    const result = values ?? await openHanja({ text: host.text, form: ctx.state.hanjaForm ?? 'han' });
    if (!result) return false;
    for (const p of result.parts) if (p.han) rememberChoice(p.text, p.han);
    return host.replace(result.parts.map((p) => (p.han ? formText(p.text, p.han, result.form) : p.text)).join(''));
  }

  /** Edit → Hanja to Hangul (Alt+F9): the Hanja of the selection (or the word at the caret) as it is read. */
  async function hanjaToHangul() {
    const office = !has() && ctx.textHost?.();
    if (office) return hanjaIn(office, null, true);
    const at = chosen();
    if (!at) return false;
    if (!hasHan(at.text)) { ctx.notify('info', t('hanja.noHan')); return false; }
    await ctx.busy(t('hanja.loading'), () => loadHanja());
    return ctx.edit('hanja', () => {
      const range = fmt.selectionRange();
      if (!range || range.collapsed) return false;
      // A word with its reading over it: the reading is the word.
      const rubies = [...view().flow.querySelectorAll('.ruby')].filter((r) => range.intersectsNode(r) && hasHan(r.textContent));
      for (const r of rubies) r.replaceWith(document.createTextNode(/^[가-힣]+$/.test(r.dataset.ruby) ? r.dataset.ruby : toHangul(r.textContent)));
      const pieces = fmt.textNodesIn(fmt.selectionRange() ?? range);
      if (pieces.length === 1 && !rubies.length) { const { node, start, end } = pieces[0]; const text = toHangul(node.data.slice(start, end)); node.replaceData(start, end - start, text); getSelection().setBaseAndExtent(node, start, node, start + text.length); return true; }
      for (const { node, start, end } of pieces) { const s = node.data.slice(start, end); if (hasHan(s)) node.replaceData(start, end - start, toHangul(s)); }
      return true;
    });
  }

  // ───────────────────────── ruby and enclosed letters

  const atomAt = (selector) => {
    const object = getSelection().rangeCount ? getSelection().getRangeAt(0) : null;
    const v = view();
    if (!v || !object) return null;
    const near = (object.startContainer.nodeType === 1 ? object.startContainer.childNodes[object.startOffset] : null);
    const hit = (near?.nodeType === 1 ? near : object.startContainer.parentElement)?.closest?.(selector);
    return hit && v.flow.contains(hit) ? hit : null;
  };

  /** Insert → Ruby text…: a note over (or under) the selected word. values { text, position: 'over' | 'under' }; an empty text takes it away. target: the ruby to change. */
  async function rubyText(values = null, target = atomAt('.ruby')) {
    const at = target ? { text: target.querySelector('.rb')?.textContent ?? target.textContent } : chosen();
    if (!at) return false;
    if (!target && !oneLine(at.range)) { ctx.notify('info', t('ruby.oneLine')); return false; }
    let suggestion = target?.dataset.ruby ?? '';
    if (!values && !target && hasHan(at.text)) { await loadHanja().catch(() => {}); suggestion = toHangul(at.text); }
    values ??= await ask({ title: t('cmd.rubyText'), icon: 'rubyText', note: t('ruby.note'), fields: [
      { id: 'word', label: t('ruby.word'), icon: 'textTool', type: 'info', value: at.text.slice(0, 60) },
      { id: 'text', label: t('ruby.text'), icon: 'rubyText', type: 'text', value: suggestion, autofocus: true },
      { id: 'position', label: t('ruby.position'), icon: 'textStyle', type: 'select', value: target?.dataset.under ? 'under' : 'over', options: ['over', 'under'].map((p) => [p, t(`ruby.${p}`)]) },
    ] });
    if (!values) return false;
    const ruby = String(values.text ?? '').trim();
    return ctx.edit('rubyText', () => {
      if (target?.isConnected) {
        if (!ruby) target.replaceWith(...(target.querySelector('.rb') ?? target).childNodes);
        else { target.dataset.ruby = ruby; if (values.position === 'under') target.dataset.under = '1'; else delete target.dataset.under; }
        return true;
      }
      const range = fmt.selectionRange();
      if (!ruby || !range || range.collapsed) return false;
      replaceWith(range, [rubyNode(range.toString(), ruby, values.position === 'under')]);
      return true;
    });
  }

  /** Insert → Enclosed characters…: letters in a circle, square … or over one another. values { text, shape, stack }. */
  async function encloseChars(values = null, target = atomAt('.enclose')) {
    const at = target ? null : chosen({ quiet: true, whole: true });
    const start = target ? { text: target.textContent, shape: target.dataset.enclose, stack: target.dataset.stack === '1' } : { text: at?.text.trim().slice(0, 9) ?? '', shape: 'circle', stack: false };
    const made = values ? { ...start, ...values } : await keeping(() => openEnclose(start));
    if (!made) return false;
    const text = String(made.text ?? '').replace(/\s+/g, '');
    return ctx.edit('encloseChars', () => {
      const el = text ? nodeOf(encloseHtml(text, made.shape, made.stack)) : null;
      if (el) el.contentEditable = 'false';
      if (target?.isConnected) { if (el) target.replaceWith(el); else target.remove(); return true; }
      return el ? fmt.insertNode(el) : false;
    });
  }

  // ───────────────────────── quick parts

  /** The selection as the document keeps it: whole blocks when it has more than one. */
  function selectionHtml() {
    const v = view();
    ctx.rememberRange();
    const picked = ctx.selectedObject();
    const holder = document.createElement('div');
    if (picked?.isConnected && v.body.contains(picked)) holder.append(picked.cloneNode(true));
    else {
      const range = ctx.lastRange();
      if (!range || range.collapsed) return '';
      const [a, b] = [fmt.topBlock(range.startContainer, v.body), fmt.topBlock(range.endContainer, v.body)];
      if (a && b && a !== b) for (let el = a; el; el = el.nextElementSibling) { holder.append(el.cloneNode(true)); if (el === b) break; } else if (a?.matches('table')) holder.append(a.cloneNode(true)); else holder.append(range.cloneContents());
    }
    // Notes and comments belong to the document they are in.
    for (const el of holder.querySelectorAll('sup.fn-ref')) el.remove();
    for (const el of holder.querySelectorAll('[data-comment]')) el.removeAttribute('data-comment');
    return cleanHtml(holder);
  }

  /** Insert → Quick parts → Save selection…: values { name, category }. */
  async function quickPartNew(values = null) {
    const html = selectionHtml();
    if (!html.trim()) { ctx.notify('info', t('quickparts.select')); return null; }
    const words = nodeOf(`<div>${html}</div>`).textContent.trim().split(/\s+/).slice(0, 4).join(' ').slice(0, 30);
    values ??= await ask({ title: t('cmd.quickPartNew'), icon: 'quickPartNew', note: t('quickparts.note', { key: 'Alt+I' }), fields: [
      { id: 'name', label: t('gallery.name'), icon: 'quickPartNew', type: 'text', value: words, autofocus: true },
      { id: 'category', label: t('gallery.category'), icon: 'folder', type: 'text', value: partCategories()[0] ?? t('quickparts.general') },
    ] });
    if (!values) return null;
    try {
      const part = savePart({ ...values, html });
      if (!part) { ctx.notify('warning', t('quickparts.needsName')); return null; }
      ctx.notify('success', t('quickparts.saved', { name: part.name }));
      return part;
    } catch { ctx.notify('error', t('quickparts.full')); return null; }
  }

  /** Puts a part in at the caret (before: what was typed, letters before the caret to take away). */
  function insertPart(part, before = 0) {
    return ctx.edit('quickPart', (root) => {
      const sel = getSelection();
      if (before && sel.focusNode?.nodeType === 3 && sel.focusOffset >= before) { const n = sel.focusNode; const at = sel.focusOffset - before; n.deleteData(at, before); sel.collapse(n, at); }
      const holder = document.createElement('div');
      holder.innerHTML = part.html;
      // Fields to fill in get numbers of their own.
      const list = [...holder.querySelectorAll('.ctl[data-ctl]')];
      let id = Number(freshId(root)) || 1;
      for (const el of list) { while (root.querySelector(`.ctl[data-ctl*='"id":"${id}"']`)) id += 1; setCtl(el, { id: String(id) }); id += 1; }
      for (const el of holder.querySelectorAll('[id]')) if (root.querySelector(`[id="${CSS.escape(el.id)}"]`)) el.removeAttribute('id');
      const blocks = [...holder.children].some((el) => el.matches('p, h1, h2, h3, h4, h5, h6, ul, ol, table, pre, blockquote, hr, div'));
      if (blocks) {
        fmt.insertBlockHtml(root, holder.innerHTML);
        return true;
      }
      const range = fmt.selectionRange();
      range.deleteContents();
      const frag = document.createDocumentFragment();
      frag.append(...holder.childNodes);
      const last = frag.lastChild;
      range.insertNode(frag);
      if (last) { const after = document.createRange(); after.setStartAfter(last); after.collapse(true); sel.removeAllRanges(); sel.addRange(after); }
      return true;
    });
  }

  /** Insert → Quick parts → Gallery…: choose, rename, delete, insert. values { id } or { name }. */
  async function partGallery(values = null) {
    ctx.rememberRange();
    const picked = values ?? await keeping(() => openGallery({ kind: 'parts' }));
    const part = picked && quickParts().find((p) => p.id === picked.id || p.name === picked.name);
    return part ? insertPart(part) : false;
  }

  /** Insert → Quick parts → Insert by name (Alt+I): the name typed before the caret gives way to its part. */
  function quickPartExpand() {
    const sel = getSelection();
    if (!sel.isCollapsed || sel.focusNode?.nodeType !== 3 || !view()?.flow.contains(sel.focusNode)) { ctx.notify('info', t('quickparts.typeName')); return false; }
    ctx.flushTyping();
    view().releaseParts();
    const part = partAtEnd(sel.focusNode.data.slice(0, sel.focusOffset));
    if (!part) { ctx.notify('info', t('quickparts.noName')); return false; }
    return insertPart(part, part.name.length);
  }

  async function quickPartsExport(values = null) {
    if (!quickParts().length) { ctx.notify('info', t('gallery.empty')); return null; }
    const text = exportParts();
    if (values?.textOnly) return text;
    const saved = await native.saveBytes(new TextEncoder().encode(text), 'quick-parts.json', 'JSON', 'json');
    if (saved) ctx.notify('success', t('quickparts.exported', { n: quickParts().length }));
    return saved;
  }
  /** values { text } or a file the user chooses. → how many were added. */
  async function quickPartsImport(values = null) {
    let text = values?.text;
    if (text === undefined) {
      const [file] = await native.chooseFiles([{ name: t('quickparts.files'), extensions: ['json'] }], { multiple: false });
      if (!file) return 0;
      text = new TextDecoder().decode(native.fromBase64(await native.readBase64(file)));
    }
    try { const n = importParts(text); ctx.notify('success', t('quickparts.imported', { n })); return n; } catch (error) { ctx.notify('error', t(error.message === 'QUICKPART_FULL' ? 'quickparts.full' : 'quickparts.badFile')); return 0; }
  }

  // ───────────────────────── cover pages

  const coverFields = (v = view()) => [...(v?.body.querySelectorAll('.ctl[data-ctl]') ?? [])].filter((el) => String(ctlData(el).tag ?? '').startsWith(COVER_TAG));
  /** The cover's blocks: from the start of the document to its page break ([]: no cover). */
  function coverBlocks(v = view()) {
    const out = [];
    for (const el of v?.body.children ?? []) { out.push(el); if (el.matches('hr.page-break, hr.section-break')) break; }
    return out.length && out[out.length - 1].matches('hr') && coverFields(v).some((f) => out.some((b) => b.contains(f))) ? out : [];
  }

  /** Insert → Cover page…: values { id } (src/domain/covers.js). One that is there already is replaced; what was filled in stays. */
  async function coverPage(values = null) {
    const d = doc();
    if (!d?.view) return false;
    const page = d.view.sectionSetups()[0] ?? d.model.page;
    const texts = { title: t('cover.title'), subtitle: t('cover.subtitle'), author: t('cover.author'), date: t('cover.date') };
    const picked = values ?? await openGallery({ kind: 'covers', items: COVER_IDS.map((id) => ({ id, name: t(`cover.${id}`), category: t(`cover.category.${coverCategory(id)}`), picture: coverPicture(id, page.width, page.height, { pixels: 210, texts }) })) });
    if (!picked || !COVER_IDS.includes(picked.id)) return false;
    const was = {};
    for (const el of coverFields()) { const c = ctlData(el); if (!c.empty) was[c.tag.slice(COVER_TAG.length)] = el.textContent; }
    const filled = { title: d.model.meta?.title || '', subtitle: d.model.meta?.subject || '', author: d.model.meta?.author || ctx.state.settings.author || '', ...was };
    const { align, lines } = coverLines(picked.id, page);
    return ctx.edit('coverPage', () => {
      const v = view();
      for (const el of coverBlocks(v)) el.remove();
      const nodes = [];
      const sheet = document.createElement('p');
      const img = document.createElement('img');
      img.src = coverPicture(picked.id, page.width, page.height);
      img.alt = t('cover.alt');
      img.style.width = `${round((page.width * 72) / 25.4)}pt`;
      img.style.height = `${round((page.height * 72) / 25.4)}pt`;
      img.style.maxWidth = 'none';
      sheet.style.cssText = 'margin-top:0pt;margin-bottom:0pt;';
      sheet.append(img, document.createElement('br'));
      nodes.push(sheet);
      for (const l of lines) {
        const p = document.createElement('p');
        p.style.cssText = `text-align:${align};margin-top:${round(l.before)}pt;margin-bottom:0pt;${l.start ? `margin-left:${round(l.start)}pt;` : ''}line-height:1.2;`;
        const kind = l.part === 'date' ? 'date' : 'text';
        const el = makeControl(v.body, { kind, title: texts[l.part], tag: `${COVER_TAG}${l.part}`, prompt: t(`cover.${l.part}Prompt`), ...(kind === 'date' ? { format: ctx.lang() === 'ko' ? 'yyyy년 M월 d일' : 'MMMM d, yyyy' } : {}) }, filled[l.part] ?? '');
        const look = document.createElement('span');
        look.style.cssText = `color:${l.color};font-size:${round(l.size)}pt;`;
        let inner = look;
        if (l.bold) { inner = document.createElement('b'); look.append(inner); }
        inner.append(el);
        p.append(look);
        nodes.push(p);
      }
      const end = document.createElement('hr');
      end.className = 'page-break';
      nodes.push(end);
      v.body.prepend(...nodes);
      // (freshId looked at the document without the new fields.)
      let id = Number(freshId(v.body)) || 1;
      for (const el of nodes.flatMap((n) => [...n.querySelectorAll('.ctl[data-ctl]')])) { setCtl(el, { id: String(id) }); id += 1; while (v.body.querySelector(`.ctl[data-ctl*='"id":"${id}"']`)) id += 1; }
      // As large as the paper, its corner on the paper's corner.
      setPlacement(img, { wrap: 'behind', x: (-page.marginLeft * 72) / 25.4, y: (-page.marginTop * 72) / 25.4, dist: 0 });
      if (page.vertical) setPlacement(img, { x: -((page.width - page.marginRight) * 72) / 25.4 + (sheet.offsetWidth * 72) / 96 });
      return true;
    });
  }
  function coverRemove() {
    if (!coverBlocks().length) { ctx.notify('info', t('cover.none')); return false; }
    return ctx.edit('coverPage', () => { for (const el of coverBlocks()) el.remove(); if (!view().body.firstElementChild) view().body.innerHTML = '<p><br></p>'; return true; });
  }

  // ───────────────────────── the thesaurus

  /** Review → Thesaurus… (Shift+F7): values { word, action: 'replace' | 'insert' }. */
  async function thesaurus(values = null) {
    const at = chosen({ quiet: true });
    const word = at?.text.trim() ?? '';
    const result = values ?? await keeping(() => openThesaurus({ word: word.length > 40 ? '' : word }));
    if (!result?.word) return false;
    const text = sameCase(word || result.word, result.word);
    return ctx.edit('thesaurus', () => {
      const range = fmt.selectionRange();
      if (!range) return false;
      if (result.action === 'insert' || !at) { range.collapse(false); range.insertNode(document.createTextNode(`${at ? ' ' : ''}${text}`)); range.collapse(false); return true; }
      replaceWith(range, [text]);
      return true;
    });
  }

  // ───────────────────────── fields to fill in

  const currentControl = () => { const v = view(); const sel = getSelection(); return (sel.rangeCount && v?.flow.contains(sel.focusNode) ? ctlOf(sel.focusNode) : null) ?? v?.flow.querySelector('.ctl.ctl-focus') ?? null; };
  const itemsOf = (text) => [...new Set(String(text ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean))].slice(0, 200);

  /** Insert → Form field → …: values: what the field is ({ title, prompt, items, format … }). */
  async function insertControl(kind, values = null) {
    if (!CONTROL_KINDS.includes(kind)) return null;
    const list = kind === 'dropdown' || kind === 'combo';
    if (!values && list) {
      const v = await ask({ title: t(`cmd.control.${kind}`), icon: kind === 'combo' ? 'controlCombo' : 'controlDrop', fields: [
        { id: 'title', label: t('control.title'), icon: 'tag', type: 'text', value: '' },
        { id: 'items', label: t('control.items'), icon: 'controlDrop', type: 'textarea', rows: 6, value: '', placeholder: t('control.itemsHint'), autofocus: true },
      ] });
      if (!v) return null;
      values = { title: v.title.trim(), items: itemsOf(v.items) };
    }
    let made = null;
    const range = ctx.lastRange();
    const picked = kind !== 'checkbox' && kind !== 'date' && range && !range.collapsed && oneLine(range) ? range.toString().trim() : '';
    const ok = ctx.edit('controlNew', (root) => {
      if (ctlOf(getSelection().focusNode)) { ctx.notify('info', t('control.notInside')); return false; }
      made = makeControl(root, { kind, ...(kind === 'date' ? { format: ctx.lang() === 'ko' ? 'yyyy년 M월 d일' : 'MMMM d, yyyy' } : {}), ...values }, values?.text ?? picked);
      return fmt.insertNode(made);
    });
    if (!ok || !made.isConnected) return null;
    if (kind !== 'checkbox' && !picked) goToControl(view(), made);
    return made;
  }

  /** Insert → Form field → Properties…: name, prompt, choices, format, locks. values: the same as a patch. */
  async function controlProps(values = null, el = currentControl()) {
    if (!el) { ctx.notify('info', t('control.select')); return false; }
    const c = ctlData(el);
    const list = c.kind === 'dropdown' || c.kind === 'combo';
    if (!values) {
      const v = await ask({ title: t('cmd.controlProps'), icon: 'controlProps', labelWidth: 190, fields: [
        { id: 'title', label: t('control.title'), icon: 'tag', type: 'text', value: c.title ?? '', autofocus: true },
        { id: 'tag', label: t('control.tag'), icon: 'textTool', type: 'text', value: c.tag ?? '' },
        ...(c.kind === 'checkbox' ? [] : [{ id: 'prompt', label: t('control.promptText'), icon: 'info', type: 'text', value: c.prompt ?? '' }]),
        ...(list ? [{ id: 'items', label: t('control.items'), icon: 'controlDrop', type: 'textarea', rows: 5, value: (c.items ?? []).join('\n') }] : []),
        ...(c.kind === 'date' ? [{ id: 'format', label: t('control.format'), icon: 'calendar', type: 'select', value: c.format ?? DATE_PATTERNS[0], options: DATE_PATTERNS.map((f) => [f, dateIn(new Date().toISOString().slice(0, 10), f)]) }] : []),
        { id: 'lockDelete', label: t('control.lockDelete'), icon: 'lock', type: 'checkbox', value: Boolean(c.lockDelete) },
        { id: 'lockEdit', label: t('control.lockEdit'), icon: 'fileLock', type: 'checkbox', value: Boolean(c.lockEdit) },
      ] });
      if (!v) return false;
      values = { ...v, ...(list ? { items: itemsOf(v.items) } : {}) };
    }
    return ctx.edit('controlProps', () => {
      const next = setCtl(el, values);
      if (next.empty) { delete el.dataset.active; el.textContent = next.prompt || defaultPrompt(next.kind); }
      return true;
    });
  }
  /** Takes the field away; what was filled in stays as text. */
  function controlRemove(el = currentControl()) {
    if (!el) { ctx.notify('info', t('control.select')); return false; }
    const c = ctlData(el);
    if (c.lockDelete) { ctx.notify('warning', t('control.locked')); return false; }
    return ctx.edit('controlRemove', () => { if (c.empty) el.remove(); else el.replaceWith(...el.childNodes); return true; });
  }
  function controlStep(dir) {
    const v = view();
    const el = v && nextControl(v, dir);
    if (!el) { ctx.notify('info', t('control.noneHere')); return null; }
    goToControl(v, el);
    ctx.rememberRange();
    return el;
  }
  /** Tab in a field, or anywhere while only fields can be filled in. → whether it was taken. */
  function tabKey(back) {
    if (!has()) return false;
    const v = view();
    const inView = v.flow.contains(getSelection().focusNode) || v.el.contains(document.activeElement);
    if (!(filling() && inView) && !(currentControl() && inView && v.flow.contains(document.activeElement))) return false;
    return Boolean(controlStep(back ? -1 : 1));
  }

  /** Review → Fill in fields only: the rest of the document is locked (protection for forms, as files keep it). */
  async function fillMode(on = !filling()) {
    const d = doc();
    if (!d?.view || on === filling()) return false;
    if (!on) return ctx.word().stopProtection();
    if (!controlsOf(d.view).length && !d.view.body.querySelector('li > input[type="checkbox"]')) { ctx.notify('info', t('control.noneHere')); return false; }
    const next = await native.core('protect', { protection: d.model.protection ?? {}, mode: 'forms', password: '' });
    ctx.changeModel('protect', (m) => { m.protection = next; });
    ctx.word().applyProtection(d);
    controlStep(1);
    return true;
  }

  /** A date for a field: the form with the browser's own calendar. */
  async function askDate(el, c) {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const v = await ask({ title: c.title || t('cmd.control.date'), icon: 'controlDate', fields: [{ id: 'date', label: t('control.date'), icon: 'calendar', type: 'date', value: today, autofocus: true }] });
    return v ? v.date : null;
  }

  /** A view is made: its fields answer clicks and keys. */
  function wireView(v) {
    const mine = () => doc()?.view === v;
    wireControls(v, {
      edit: (fn) => { if (mine()) ctx.edit('control', () => { fn(); return true; }); },
      changed: (type) => ctx.typed(v.body, type),
      askDate,
      locked: () => ctx.notify('warning', t('control.locked')),
      filling,
      readOnly: () => ['readOnly', 'comments'].includes(protectedFor()),
    });
  }
  /** The text of a view was read or changed: what is not typed letter by letter is not editable. */
  function prepare(root, d = doc()) {
    for (const el of root.querySelectorAll('.ruby, .enclose')) el.contentEditable = 'false';
    prepareControls(root, d?.model?.protection?.mode === 'forms');
  }

  // ───────────────────────── the table pen, ink

  const modes = pageModes({ view, edit: (label, fn) => ctx.edit(label, fn), onChange: () => ctx.renderToolbarState(), toText: () => inkToText().catch(ctx.showError), toMath: () => inkToMath() });
  /** Ink to math: the equation window with its handwriting pad; what is read goes in as an equation. */
  const inkToMath = () => ctx.insertEquation?.(null, { pad: true });
  /** The drawing tools (Draw): ink with a tool or an option on. */
  const inkWith = (patch) => { if (protectedFor() && protectedFor() !== 'trackedChanges') { ctx.notify('warning', t('protect.blocked')); return false; } if (view().view !== 'print') ctx.updateSettings({ view: 'print' }, { quiet: true }); return modes.inkWith(patch); };
  const inkTool = (tool) => modes.active() === 'ink' && modes.ink.tool === tool;
  /** Handwriting to text: the chosen ink picture, or all of them on the page being looked at. → lines read. */
  async function inkToText(picture = ctx.selectedObject?.()) {
    if (protectedFor() && protectedFor() !== 'trackedChanges') { ctx.notify('warning', t('protect.blocked')); return 0; }
    const v = view();
    const own = picture?.isConnected && inkOf(picture) ? [picture] : null;
    const all = inkPictures(v);
    const pageOf = (img) => v.pageAtY((img.getBoundingClientRect().top - v.stack.getBoundingClientRect().top) / v.zoom);
    const here = all.filter((img) => pageOf(img) === v.currentPage());
    const n = all.length ? await convertInk(v, own ?? (here.length ? here : all), (fn) => { v.selectObject(null); ctx.edit('inkText', fn); }) : 0;
    ctx.notify(n ? 'success' : 'info', t(n ? 'ink.text.done' : all.length ? 'ink.text.nothing' : 'ink.text.none', { n }));
    return n;
  }
  function mode(kind) {
    if (protectedFor() && protectedFor() !== 'trackedChanges') { ctx.notify('warning', t('protect.blocked')); return false; }
    if (view().view !== 'print') ctx.updateSettings({ view: 'print' }, { quiet: true });
    return modes.start(kind);
  }

  // ───────────────────────── manuscript paper and vertical writing

  const PAPERS = { 200: [20, 10], 400: [20, 20], 1000: [25, 40] };
  /** Changes the page setup of every section. */
  function allPages(label, fn) {
    const d = doc();
    ctx.changeModel(label, (m) => {
      fn(m.page);
      for (const hr of d.view.body.querySelectorAll(':scope > hr.section-break')) { let p; try { p = JSON.parse(hr.dataset.section || '{}'); } catch { continue; } fn(p); hr.dataset.section = JSON.stringify(p); }
      if (m.page !== d.model.page) fn(d.model.page);
    });
  }
  /** Margins that make the boxes square (the space between two lines about a third of a box). */
  function fitBoxes(p, cols, rows) {
    const line = p.vertical ? p.height : p.width;
    const across = p.vertical ? p.width : p.height;
    const edge = 15;
    const box = Math.min((line - 2 * edge) / cols, (across - 2 * edge) / (rows * 1.35));
    const [a, b] = [round((line - box * cols) / 2), round((across - box * rows * 1.35) / 2)];
    if (p.vertical) Object.assign(p, { marginTop: a, marginBottom: a, marginLeft: b, marginRight: b }); else Object.assign(p, { marginLeft: a, marginRight: a, marginTop: b, marginBottom: b });
  }
  /** Format → Manuscript paper…: values { kind: 'none' | '200' | '400' | '1000' | 'custom', cols, rows, color, vertical, fit }. */
  async function manuscript(values = null) {
    const d = doc();
    if (!d?.view) return false;
    const now = d.model.page.manuscript;
    const kindOf = () => (!now ? '400' : Object.keys(PAPERS).find((k) => PAPERS[k][0] === now.cols && PAPERS[k][1] === now.rows) ?? 'custom');
    values ??= await ask({ title: t('cmd.manuscript'), icon: 'manuscript', labelWidth: 190, note: t('manuscript.note'), fields: [
      { id: 'kind', label: t('manuscript.kind'), icon: 'manuscript', type: 'select', value: kindOf(), options: ['none', '200', '400', '1000', 'custom'].map((k) => [k, t(`manuscript.${k}`)]) },
      { id: 'cols', label: t('manuscript.cols'), icon: 'columns', type: 'number', value: now?.cols ?? 20, min: 5, max: 60, step: 1 },
      { id: 'rows', label: t('manuscript.rows'), icon: 'lineSpacing', type: 'number', value: now?.rows ?? 20, min: 4, max: 60, step: 1 },
      { id: 'color', label: t('manuscript.color'), icon: 'palette', type: 'color', value: now?.color || '#c0504d' },
      { id: 'vertical', label: t('cmd.verticalText'), icon: 'verticalText', type: 'checkbox', value: Boolean(d.model.page.vertical) },
      { id: 'fit', label: t('manuscript.fit'), icon: 'margins', type: 'checkbox', value: true },
    ] });
    if (!values) return false;
    const off = values.kind === 'none';
    const count = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || lo));
    const [cols, rows] = PAPERS[values.kind] ?? [count(values.cols, 5, 60), count(values.rows, 4, 60)];
    allPages('manuscript', (p) => {
      const had = Boolean(p.manuscript);
      p.vertical = values.vertical === undefined ? Boolean(p.vertical) : Boolean(values.vertical);
      if (off) { delete p.manuscript; if (had && values.fit !== false) Object.assign(p, { marginTop: 25.4, marginBottom: 25.4, marginLeft: 25.4, marginRight: 25.4 }); return; }
      p.manuscript = { cols, rows, color: /^#[0-9a-f]{6}$/i.test(values.color ?? '') ? values.color : '#c0504d' };
      p.columns = 1;
      if (values.fit !== false) fitBoxes(p, cols, rows);
    });
    return true;
  }
  function verticalText(on = !doc()?.model.page.vertical) {
    if (!has()) return false;
    allPages('verticalText', (p) => {
      p.vertical = Boolean(on);
      if (p.manuscript) fitBoxes(p, p.manuscript.cols, p.manuscript.rows);
    });
    return true;
  }

  // ───────────────────────── the commands

  const D = { enabled: has };
  const inText = () => has() || Boolean(ctx.textHost?.());
  const onField = { enabled: () => has() && Boolean(currentControl()) };
  const commands = {
    wordArt: C('cmd.wordArt', 'wordArt', () => wordArt(), D),
    textEffects: C('cmd.textEffects', 'textEffects', () => textEffects(), D),
    hanja: C('cmd.hanja', 'hanja', () => hanja(), { enabled: inText, key: 'F9' }),
    hanjaToHangul: C('cmd.hanjaToHangul', 'hanjaBack', () => hanjaToHangul(), { enabled: inText, key: 'Alt+F9' }),
    rubyText: C('cmd.rubyText', 'rubyText', () => rubyText(), D),
    encloseChars: C('cmd.encloseChars', 'encloseChars', () => encloseChars(), D),
    quickPartNew: C('cmd.quickPartNew', 'quickPartNew', () => quickPartNew(), D),
    quickParts: C('cmd.quickParts', 'quickParts', () => partGallery(), D),
    quickPartExpand: C('cmd.quickPartExpand', 'quickPartExpand', () => quickPartExpand(), { ...D, key: 'Alt+I' }),
    quickPartsExport: C('cmd.quickPartsExport', 'quickPartsExport', () => quickPartsExport(), D),
    quickPartsImport: C('cmd.quickPartsImport', 'quickPartsImport', () => quickPartsImport(), D),
    coverPage: C('cmd.coverPage', 'coverPage', () => coverPage(), D),
    coverRemove: C('cmd.coverRemove', 'coverRemove', () => coverRemove(), { enabled: () => has() && coverBlocks().length > 0 }),
    thesaurus: C('cmd.thesaurus', 'thesaurus', () => thesaurus(), { ...D, key: 'Shift+F7' }),
    controlText: C('cmd.control.text', 'controlText', () => insertControl('text'), D),
    controlRich: C('cmd.control.rich', 'controlRich', () => insertControl('rich'), D),
    controlCheck: C('cmd.control.checkbox', 'controlCheck', () => insertControl('checkbox'), D),
    controlDrop: C('cmd.control.dropdown', 'controlDrop', () => insertControl('dropdown'), D),
    controlCombo: C('cmd.control.combo', 'controlCombo', () => insertControl('combo'), D),
    controlDate: C('cmd.control.date', 'controlDate', () => insertControl('date'), D),
    controlProps: C('cmd.controlProps', 'controlProps', () => controlProps(), onField),
    controlRemove: C('cmd.controlRemove', 'controlRemove', () => controlRemove(), onField),
    controlNext: C('cmd.controlNext', 'controlNext', () => controlStep(1), D),
    controlPrev: C('cmd.controlPrev', 'controlPrev', () => controlStep(-1), D),
    fillMode: C('cmd.fillMode', 'fillMode', () => fillMode(), { ...D, checked: filling }),
    drawTable: C('cmd.drawTable', 'tablePen', () => mode('table'), { ...D, checked: () => !['', 'ink'].includes(modes.active()) && modes.tool() === 'draw' }),
    eraseTable: C('cmd.eraseTable', 'tableEraser', () => mode('tableErase'), { ...D, checked: () => !['', 'ink'].includes(modes.active()) && modes.tool() === 'erase' }),
    inkMode: C('cmd.ink', 'inkMode', () => mode('ink'), { ...D, checked: () => modes.active() === 'ink' }),
    inkToText: C('cmd.inkText', 'inkText', () => inkToText(), D),
    inkPencil: C('inkgap.pencil', 'inkgapPencil', () => inkWith({ tool: 'pencil' }), { ...D, checked: () => inkTool('pencil') }),
    inkLasso: C('inkgap.lasso', 'inkgapLasso', () => inkWith({ tool: 'lasso' }), { ...D, checked: () => inkTool('lasso') }),
    inkActionPen: C('inkgap.actionPen', 'inkgapAction', () => inkWith({ tool: 'action' }), { ...D, checked: () => inkTool('action') }),
    inkToShape: C('inkgap.toShape', 'inkgapShape', () => inkWith((s) => ({ shapes: !s.shapes, tool: ['pen', 'pencil'].includes(s.tool) ? s.tool : 'pen' })), { ...D, checked: () => modes.active() === 'ink' && Boolean(modes.ink.shapes) }),
    inkRuler: C('inkgap.ruler', 'inkgapRuler', () => inkWith((s) => ({ ruler: { ...(s.ruler ?? { angle: 0 }), on: !s.ruler?.on } })), { ...D, checked: () => modes.active() === 'ink' && Boolean(modes.ink.ruler?.on) }),
    inkReplay: C('inkgap.replay', 'inkgapReplay', () => { if (!modes.replay()) ctx.notify('info', t('ink.text.none')); }, { enabled: () => has() && inkPictures(view()).length > 0 }),
    inkToMath: C('inkgap.toMath', 'inkgapMath', () => inkToMath(), D),
    manuscript: C('cmd.manuscript', 'manuscript', () => manuscript(), { ...D, checked: () => Boolean(doc()?.model?.page?.manuscript) }),
    verticalText: C('cmd.verticalText', 'verticalText', () => verticalText(), { ...D, checked: () => Boolean(doc()?.model?.page?.vertical) }),
  };
  const menus = {
    characters: ['rubyText', 'encloseChars'],
    quick: ['quickParts', 'quickPartExpand', 'sep', 'quickPartNew', 'sep', 'quickPartsExport', 'quickPartsImport'],
    cover: ['coverPage', 'coverRemove'],
    fields: ['controlText', 'controlRich', 'controlCheck', 'controlDrop', 'controlCombo', 'controlDate', 'sep', 'controlProps', 'controlRemove', 'sep', 'controlPrev', 'controlNext', 'fillMode'],
    language: ['hanja', 'hanjaToHangul', 'thesaurus'],
    table: ['drawTable', 'eraseTable'],
    draw: ['inkMode', 'inkPencil', 'inkLasso', 'inkActionPen', 'sep', 'inkToShape', 'inkToMath', 'inkToText', 'sep', 'inkRuler', 'inkReplay'],
    page: ['manuscript', 'verticalText'],
  };

  /** For the menu of the right button: what is under the pointer. */
  function contextItems(target) {
    const out = [];
    const ruby = target.closest?.('.ruby');
    const enclosed = target.closest?.('.enclose');
    if (ruby) out.push({ label: t('cmd.rubyText'), icon: 'rubyText', run: () => rubyText(null, ruby).catch(ctx.showError) });
    if (enclosed) out.push({ label: t('cmd.encloseChars'), icon: 'encloseChars', run: () => encloseChars(null, enclosed).catch(ctx.showError) });
    const field = ctlOf(target);
    const written = target.closest?.('img[data-graphic="drawing"]');
    if (written && inkOf(written)) out.push({ label: t('cmd.inkText'), icon: 'inkText', run: () => inkToText(written).catch(ctx.showError) });
    if (field) out.push({ label: t('cmd.controlProps'), icon: 'controlProps', run: () => controlProps(null, field).catch(ctx.showError) }, { label: t('cmd.controlRemove'), icon: 'controlRemove', run: () => controlRemove(field) });
    return out;
  }
  /** A double click on what this module made opens its dialog. → whether it was one. */
  function doubleClick(target) {
    const ruby = target.closest?.('.ruby');
    const enclosed = target.closest?.('.enclose');
    if (!view()?.flow.contains(target) || protectedFor()) return false;
    if (ruby) rubyText(null, ruby).catch(ctx.showError); else if (enclosed) encloseChars(null, enclosed).catch(ctx.showError); else return false;
    return true;
  }

  const api = { wordArt, drawArt, textEffects, hanja, hanjaIn, hanjaToHangul, rubyText, encloseChars, quickPartNew, insertPart, partGallery, quickPartExpand, quickPartsExport, quickPartsImport, coverPage, coverRemove, coverBlocks, coverFields, thesaurus, insertControl, controlProps, controlRemove, controlStep, fillControl, controls: () => controlsOf(view()), currentControl, tabKey, fillMode, filling, wireView, prepare, modes, inkOf, inkToText, manuscript, verticalText, contextItems, doubleClick, chosen, escapeHtml };
  return { commands, menus, api };
}
