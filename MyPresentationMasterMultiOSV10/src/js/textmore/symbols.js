// Package textmore — Insert › Symbol: a full Unicode browser. Font picker (installed fonts on the
// desktop through listFonts), subset (Unicode block) list, search by character name, character
// code entry (Unicode hex / ASCII decimal), recently used symbols, and a Special Characters tab
// (em dash, ©, ®, ™, §, ¶, non-breaking space …). The dialog stays open; Insert puts the character
// at the caret (with its font when one was picked).
import { settings } from '../core/settings.js';
import { t, L } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h, select } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { canvas } from '../editor/canvas.js';
import * as ops from '../editor/ops.js';
import { store } from '../core/store.js';
import { insertHtmlAtCaret, commitKeepingCaret } from './caret.js';
import { BLOCKS, SPECIALS, charName, searchChars, parseCharCode } from './symbolData.js';

export { BLOCKS, SPECIALS, charName, searchChars, parseCharCode };

let NAMES = null;
async function names() {
  if (NAMES) return NAMES;
  try { NAMES = await (await fetch(new URL('./unicodeNames.json', import.meta.url))).json(); } catch { NAMES = {}; }
  return NAMES;
}
const recent = () => { const r = settings.get('recentSymbols'); return Array.isArray(r) ? r : []; };
function remember(ch, font) { settings.set('recentSymbols', [{ ch, font: font || '' }, ...recent().filter((x) => !(x.ch === ch && (x.font || '') === (font || '')))].slice(0, 20)); }

/** Put a character where the user is typing (with a font when given). */
export async function insertSymbol(ch, font = '') {
  remember(ch, font);
  // a selected text object (no caret): the symbol goes at the end of its text, like PowerPoint's caret there
  if (!canvas.editing) {
    const sel = store.selected().find((e) => e.text);
    if (sel) {
      canvas.beginEdit(sel.id);
      const r = document.createRange(); r.selectNodeContents(canvas.editing.el); r.collapse(false);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }
  }
  if (canvas.editing) {
    const d = canvas.editing.el.ownerDocument;
    canvas.editing.el.focus();
    if (font) insertHtmlAtCaret(canvas.editing.el, `<span data-patch="${escapeHtml(JSON.stringify({ font }))}">${escapeHtml(ch)}</span>`);
    else d.execCommand('insertText', false, ch);
    commitKeepingCaret(canvas);
    return;
  }
  const el = ops.insertText(ch);
  if (font && el) ops.updateEl(el.id, t('cmd.symbol'), (x) => { for (const p of x.text.paragraphs) for (const r of p.runs) r.font = font; });
}

const CELL = 34, COLS = 16;
export async function symbolDialog() {
  const P = await import('../io/platform.js');
  let fonts = [];
  try { fonts = await P.listFonts(); } catch { /* */ }
  const st = { tab: 'symbols', font: '', block: 0, cp: 0x00A9, from: 'unicode', list: null, query: '' };
  const tbl = await names();
  const fontSel = select([{ value: '', label: t('sym.normalText') }, ...fonts.map((f) => ({ value: f, label: f, style: `font-family:'${f}'` }))], '', (v) => { st.font = v; drawGrid(); drawInfo(); });
  fontSel.dataset.testid = 'sym-font';
  const blockSel = select(BLOCKS.map((b, i) => ({ value: String(i), label: L({ ko: b[2], en: b[3] }) })), '0', (v) => { st.block = Number(v); st.list = null; search.value = ''; scroller.scrollTop = 0; drawGrid(); });
  blockSel.dataset.testid = 'sym-subset';
  const search = h('input', { type: 'search', placeholder: t('sym.search'), 'data-testid': 'sym-search' });
  search.addEventListener('keydown', (e) => e.stopPropagation());
  search.addEventListener('input', () => { st.query = search.value; st.list = search.value.trim() ? searchChars(search.value, tbl) : null; scroller.scrollTop = 0; drawGrid(); });
  const scroller = h('div', { class: 'tm-sym-scroll', tabindex: '0', 'data-testid': 'sym-grid' });
  const inner = h('div', { class: 'tm-sym-inner' });
  scroller.appendChild(inner);
  const codes = () => st.list || Array.from({ length: BLOCKS[st.block][1] - BLOCKS[st.block][0] + 1 }, (_, i) => BLOCKS[st.block][0] + i);
  const drawGrid = () => {
    const list = codes();
    const rows = Math.ceil(list.length / COLS);
    inner.style.height = `${rows * CELL}px`;
    const first = Math.max(0, Math.floor(scroller.scrollTop / CELL) - 2), last = Math.min(rows, first + Math.ceil((scroller.clientHeight || 300) / CELL) + 4);
    inner.innerHTML = '';
    for (let r = first; r < last; r++) {
      for (let c = 0; c < COLS; c++) {
        const cp = list[r * COLS + c];
        if (cp == null) break;
        const b = h('button', { type: 'button', class: `tm-sym-cell${cp === st.cp ? ' on' : ''}`, 'data-cp': cp.toString(16), style: `left:${c * CELL}px;top:${r * CELL}px;${st.font ? `font-family:'${st.font}'` : ''}`, text: String.fromCodePoint(cp) });
        inner.appendChild(b);
      }
    }
  };
  scroller.addEventListener('scroll', () => drawGrid());
  scroller.addEventListener('click', (e) => { const b = e.target.closest('.tm-sym-cell'); if (!b) return; pick(parseInt(b.dataset.cp, 16)); });
  scroller.addEventListener('dblclick', (e) => { const b = e.target.closest('.tm-sym-cell'); if (b) insertSymbol(String.fromCodePoint(parseInt(b.dataset.cp, 16)), st.font).then(drawRecent); });
  scroller.addEventListener('keydown', (e) => {
    e.stopPropagation();
    const list = codes(); const i = list.indexOf(st.cp);
    const mv = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS }[e.key];
    if (mv) { e.preventDefault(); const n = list[Math.max(0, Math.min(list.length - 1, i + mv))]; if (n != null) pick(n, true); }
    if (e.key === 'Enter') { e.preventDefault(); insertSymbol(String.fromCodePoint(st.cp), st.font).then(drawRecent); }
  });
  const recentRow = h('div', { class: 'tm-sym-recent', 'data-testid': 'sym-recent' });
  const drawRecent = () => {
    recentRow.innerHTML = '';
    const r = recent();
    if (!r.length) recentRow.appendChild(h('span', { class: 'dlg-hint', text: t('sym.noRecent') }));
    for (const x of r) {
      const b = h('button', { type: 'button', class: 'tm-sym-rcell', title: charName(x.ch.codePointAt(0), tbl), style: x.font ? `font-family:'${x.font}'` : '', text: x.ch });
      b.addEventListener('click', () => { if (x.font && fonts.includes(x.font)) { fontSel.value = x.font; st.font = x.font; } pick(x.ch.codePointAt(0)); });
      b.addEventListener('dblclick', () => insertSymbol(x.ch, x.font).then(drawRecent));
      recentRow.appendChild(b);
    }
  };
  const nameEl = h('div', { class: 'tm-sym-name', 'data-testid': 'sym-name' });
  const codeIn = h('input', { type: 'text', class: 'tm-sym-code', 'data-testid': 'sym-code', spellcheck: 'false' });
  const fromSel = select([{ value: 'unicode', label: t('sym.fromUnicode') }, { value: 'ascii', label: t('sym.fromAscii') }], 'unicode', (v) => { st.from = v; drawInfo(); });
  fromSel.dataset.testid = 'sym-from';
  codeIn.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); const n = parseCharCode(codeIn.value, st.from); if (n != null) pick(n, true); else toast(t('sym.badCode'), { kind: 'warn' }); } });
  codeIn.addEventListener('change', () => { const n = parseCharCode(codeIn.value, st.from); if (n != null) pick(n, true); });
  const preview = h('div', { class: 'tm-sym-preview' });
  const drawInfo = () => {
    const ch = String.fromCodePoint(st.cp);
    nameEl.textContent = `${charName(st.cp, tbl) || t('sym.unnamed')}`;
    codeIn.value = st.from === 'ascii' ? String(st.cp) : st.cp.toString(16).toUpperCase().padStart(4, '0');
    preview.textContent = ch;
    preview.style.fontFamily = st.font ? `'${st.font}'` : '';
  };
  const pick = (cp, scroll = false) => {
    st.cp = cp;
    if (!st.list) { const bi = BLOCKS.findIndex((b) => cp >= b[0] && cp <= b[1]); if (bi >= 0 && bi !== st.block) { st.block = bi; blockSel.value = String(bi); } }
    if (scroll) { const i = codes().indexOf(cp); if (i >= 0) { const top = Math.floor(i / COLS) * CELL; if (top < scroller.scrollTop || top > scroller.scrollTop + scroller.clientHeight - CELL) scroller.scrollTop = top - CELL; } }
    drawGrid(); drawInfo();
  };
  // special characters
  const spList = h('div', { class: 'tm-sym-special', role: 'listbox', 'data-testid': 'sym-special' });
  let spSel = 0;
  const drawSpecial = () => {
    spList.innerHTML = '';
    SPECIALS.forEach(([ch, key, sc], i) => {
      const r = h('button', { type: 'button', class: `tm-sp-row${i === spSel ? ' on' : ''}`, 'data-i': String(i), html: `<span class="tm-sp-ch">${escapeHtml(/\s|[​-‍­]/.test(ch) ? '·' : ch)}</span><span class="tm-sp-name">${escapeHtml(t(key))}</span><span class="tm-sp-key">${escapeHtml(sc)}</span>` });
      r.addEventListener('click', () => { spSel = i; drawSpecial(); });
      r.addEventListener('dblclick', () => insertSymbol(SPECIALS[i][0]).then(drawRecent));
      spList.appendChild(r);
    });
  };
  drawSpecial();
  const pageSymbols = h('div', { class: 'tm-sym-page' },
    h('div', { class: 'tm-sym-top' }, h('label', { text: t('sym.font') }), fontSel, h('label', { text: t('sym.subset') }), blockSel),
    h('div', { class: 'tm-sym-top' }, search),
    scroller,
    h('div', { class: 'tm-sym-label', text: t('sym.recent') }), recentRow,
    h('div', { class: 'tm-sym-info' }, preview, h('div', { class: 'tm-sym-meta' }, nameEl, h('div', { class: 'tm-sym-coderow' }, h('label', { text: t('sym.code') }), codeIn, h('label', { text: t('sym.from') }), fromSel))));
  const pageSpecial = h('div', { class: 'tm-sym-page', hidden: true }, spList);
  const tabs = h('div', { class: 'seg tm-sym-tabs' });
  for (const [id, label, ic] of [['symbols', 'sym.tabSymbols', 'symbol'], ['special', 'sym.tabSpecial', 'symSpecial']]) {
    const b = h('button', { type: 'button', class: id === st.tab ? 'on' : '', 'data-tab': id, html: `${icon(ic)}<span>${escapeHtml(t(label))}</span>` });
    b.addEventListener('click', () => { st.tab = id; tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); pageSymbols.hidden = id !== 'symbols'; pageSpecial.hidden = id !== 'special'; if (id === 'symbols') drawGrid(); });
    tabs.appendChild(b);
  }
  const body = h('div', { class: 'tm-sym' }, tabs, pageSymbols, pageSpecial);
  const ctx = openDialog({ id: 'symbol', title: t('dlg.symbolTitle'), icon: 'symbol', size: 'l', body, buttons: [
    { label: t('btn.close'), value: null },
    { label: t('btn.insert'), primary: true, icon: 'symbol', action: async () => { if (st.tab === 'special') await insertSymbol(SPECIALS[spSel][0]); else await insertSymbol(String.fromCodePoint(st.cp), st.font); drawRecent(); return false; } },
  ] });
  pick(st.cp, true);
  drawRecent();
  requestAnimationFrame(() => drawGrid());
  return ctx;
}
