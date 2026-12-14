// package tables: Table Styles gallery, Split Cells, Cell Margins, Number Format, Conditional
// Highlighting and the spreadsheet (XLSX) worksheet editor (dialogs open as OS windows via openDialog).
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { findElement } from '../core/model.js';
import { openDialog, popover } from '../editor/dialogs.js';
import { h, numField, select, check, ibtn, colorButton } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as O from './tableOps.js';
import { galleryGroups, styleThumbSvg, styleById, styleName, RULE_OPS } from './styles.js';
import { MARGIN_PRESETS } from './grid.js';
import { NUMBER_FORMATS, CURRENCIES, colName, parseRef, FUNCTIONS } from './formula.js';
import { normalizeWorksheet, worksheetHtml } from './worksheet.js';

const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const stopKeys = (el) => { el.addEventListener('keydown', (e) => e.stopPropagation()); return el; };

// ── Table Styles gallery ──
export function styleGallery(onPick, { current = null } = {}) {
  const theme = store.doc.theme;
  const el = O.curTable();
  const opts = el?.style || {};
  const lang = getLang();
  const box = h('div', { class: 'tbl-gallery', 'data-testid': 'tbl-gallery' });
  for (const g of galleryGroups()) {
    if (!g.items.length) continue;
    box.appendChild(h('div', { class: 'gallery-head', text: t(`tbl.fam.${g.id}`) }));
    const grid = h('div', { class: 'tbl-gallery-grid' });
    for (const s of g.items) {
      const b = h('button', { type: 'button', class: `tbl-style-cell${s.id === current ? ' on' : ''}`, title: styleName(s, lang), 'data-style': s.id, html: styleThumbSvg(s.id, theme, opts) });
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => onPick(s.id));
      grid.appendChild(b);
    }
    box.appendChild(grid);
  }
  box.appendChild(h('div', { class: 'tbl-gallery-foot' }, ibtn('tblClear', t('cmd.tblClear'), () => { O.clearTable(); onPick(null); })));
  return box;
}
export function stylesPopover(anchor) {
  const el = O.curTable();
  if (!el) return;
  const p = popover(anchor, styleGallery((id) => { if (id) O.setStyle(id); p.close(); }, { current: el.style.styleId }));
}
export function stylesDialog() {
  const el = O.curTable();
  if (!el) return;
  const ctx = openDialog({ id: 'tblstyles', title: t('tbl.styles'), icon: 'tblStyles', size: 'l', body: styleGallery((id) => { if (id) O.setStyle(id); ctx.close(); }, { current: el.style.styleId }), buttons: [{ label: t('btn.close'), icon: 'close', value: null }] });
}
export function currentStyleLabel(el) {
  const s = styleById(el.style?.styleId);
  return s ? styleName(s, getLang()) : t('tbl.legacyStyle');
}

// ── Split Cells ──
export function splitDialog() {
  const st = { rows: 1, cols: 2 };
  openDialog({ id: 'tblsplit', title: t('cmd.tblSplit'), icon: 'tblSplit', size: 's',
    body: form(frow(t('tbl.splitCols'), numField(2, { min: 1, max: 20, onChange: (v) => { st.cols = v; } })), frow(t('tbl.splitRows'), numField(1, { min: 1, max: 20, onChange: (v) => { st.rows = v; } }))),
    buttons: [{ label: t('btn.cancel'), icon: 'close', value: null }, { label: t('btn.ok'), primary: true, icon: 'tblSplit', action: () => O.split(st.rows, st.cols) }] });
}

// ── Cell Margins (custom) ──
export function marginsDialog() {
  const el = O.curTable();
  if (!el) return;
  const r = O.curRect(el);
  const ins = { ...(el.rows[r.r0].cells[r.c0].text?.inset || MARGIN_PRESETS.normal) };
  const pt = (px) => Math.round(px * 72 / 96 * 10) / 10;
  const f = (k) => numField(pt(ins[k] ?? 0), { min: 0, max: 200, step: 0.5, decimals: 1, unit: 'pt', onChange: (v) => { ins[k] = v * 96 / 72; } });
  openDialog({ id: 'tblmargins', title: t('tbl.customMargins'), icon: 'tblMargins', size: 's',
    body: form(frow(t('tbl.mLeft'), f('l')), frow(t('tbl.mRight'), f('r')), frow(t('tbl.mTop'), f('t')), frow(t('tbl.mBottom'), f('b'))),
    buttons: [{ label: t('btn.cancel'), icon: 'close', value: null }, { label: t('btn.ok'), primary: true, icon: 'tblMargins', action: () => O.setMargins(ins) }] });
}

// ── Number Format (Format › Cell) ──
export function numFmtControls(fmt, onChange) {
  const f = { kind: 'auto', decimals: 2, sep: true, symbol: '$', date: 'iso', ...(fmt || {}) };
  const kinds = NUMBER_FORMATS.map((k) => ({ value: k, label: t(`tbl.nf.${k}`) }));
  return { f, kind: select(kinds, f.kind, (v) => { f.kind = v; onChange({ ...f }); }),
    decimals: numField(f.decimals, { min: 0, max: 10, onChange: (v) => { f.decimals = v; onChange({ ...f }); } }),
    symbol: select(CURRENCIES.map((c) => ({ value: c, label: c })), f.symbol, (v) => { f.symbol = v; onChange({ ...f }); }),
    sep: check(t('tbl.nf.sep'), f.sep, (v) => { f.sep = v; onChange({ ...f }); }),
    date: select(['iso', 'short', 'long'].map((k) => ({ value: k, label: t(`tbl.nf.date.${k}`) })), f.date, (v) => { f.date = v; onChange({ ...f }); }) };
}
export function numFmtDialog() {
  const el = O.curTable();
  if (!el) return;
  const r = O.curRect(el);
  let cur = el.rows[r.r0].cells[r.c0].numFmt || { kind: 'auto' };
  const c = numFmtControls(cur, (v) => { cur = v; });
  openDialog({ id: 'tblnumfmt', title: t('tbl.numFmt'), icon: 'tblNumFmt', size: 's',
    body: form(frow(t('tbl.numFmt'), c.kind), frow(t('tbl.decimals'), c.decimals), frow(t('tbl.currency'), c.symbol), frow('', c.sep), frow(t('tbl.dateFmt'), c.date)),
    buttons: [{ label: t('btn.cancel'), icon: 'close', value: null }, { label: t('btn.ok'), primary: true, icon: 'tblNumFmt', action: () => O.setNumFmt(cur) }] });
}

// ── Conditional Highlighting ──
export function rulesDialog() {
  const el = O.curTable();
  if (!el) return;
  const rect = O.curRect(el);
  const whole = rect.r0 === 0 && rect.c0 === 0 && rect.r1 === el.rows.length - 1 && rect.c1 === el.cols.length - 1;
  const rules = JSON.parse(JSON.stringify(el.style.rules || []));
  const list = h('div', { class: 'tbl-rules', 'data-testid': 'tbl-rules' });
  const draw = () => {
    list.innerHTML = '';
    if (!rules.length) list.appendChild(h('div', { class: 'dlg-hint', text: t('tbl.rulesEmpty') }));
    rules.forEach((rule, i) => {
      const range = stopKeys(h('input', { type: 'text', value: rule.range || '', placeholder: t('tbl.wholeTable'), title: t('tbl.rulesRange'), class: 'tbl-rule-range' }));
      range.addEventListener('change', () => { rule.range = range.value.trim().toUpperCase(); });
      const v1 = stopKeys(h('input', { type: 'text', value: rule.value ?? '', class: 'tbl-rule-v1', title: t('tbl.ruleValue') }));
      v1.addEventListener('change', () => { rule.value = v1.value; });
      const v2 = stopKeys(h('input', { type: 'text', value: rule.value2 ?? '', class: 'tbl-rule-v2', title: t('tbl.ruleValue2') }));
      v2.addEventListener('change', () => { rule.value2 = v2.value; });
      v2.style.display = rule.op === 'between' ? '' : 'none';
      const op = select(RULE_OPS.map((o) => ({ value: o, label: t(`tbl.op.${o}`) })), rule.op, (v) => { rule.op = v; v2.style.display = v === 'between' ? '' : 'none'; v1.style.display = /blank/i.test(v) ? 'none' : ''; });
      op.classList.add('tbl-rule-op');
      v1.style.display = /blank/i.test(rule.op) ? 'none' : '';
      list.appendChild(h('div', { class: 'tbl-rule' }, range, op, v1, v2,
        h('span', { class: 'tbl-rule-lbl', text: t('tbl.ruleFill') }), colorButton(rule.fill || null, (v) => { rule.fill = v; }),
        h('span', { class: 'tbl-rule-lbl', text: t('tbl.ruleText') }), colorButton(rule.color || null, (v) => { rule.color = v; }),
        check(t('cmd.bold'), rule.bold, (v) => { rule.bold = v; }),
        ibtn('trash', '', () => { rules.splice(i, 1); draw(); }, { title: t('btn.delete') })));
    });
  };
  draw();
  const addRule = () => { rules.push({ range: whole ? '' : `${colName(rect.c0)}${rect.r0 + 1}:${colName(rect.c1)}${rect.r1 + 1}`, op: 'gt', value: '0', value2: '', fill: '#fde68a', color: null, bold: false }); draw(); };
  openDialog({ id: 'tblrules', title: t('cmd.tblConditional'), icon: 'tblRules', size: 'l',
    body: h('div', {}, list, h('div', { class: 'ibtn-row', style: 'margin-top:8px;--cols:2' }, ibtn('plus', t('tbl.addRule'), addRule), ibtn('trash', t('tbl.clearRules'), () => { rules.length = 0; draw(); }))),
    buttons: [{ label: t('btn.cancel'), icon: 'close', value: null }, { label: t('btn.apply'), primary: true, icon: 'tblRules', action: () => { O.setRules(rules.filter((r) => r.op).map((r) => ({ ...r, range: r.range && parseRef(r.range.split(':')[0]) ? r.range : '' }))); } }] });
}

// ── spreadsheet (XLSX) worksheet editor ──
export function worksheetDialog(elIn) {
  const el = elIn || store.selected().find((x) => x.type === 'worksheet');
  if (!el) return;
  const ws = normalizeWorksheet(JSON.parse(JSON.stringify({ cells: el.cells, colW: el.colW, rowH: el.rowH, fmt: el.fmt, look: el.look, fontSize: el.fontSize, showGrid: el.showGrid, showHeaders: el.showHeaders })));
  let cur = { r: 0, c: 0 };
  const bar = stopKeys(h('input', { type: 'text', class: 'ws-formula', 'data-testid': 'ws-formula', spellcheck: 'false' }));
  const refLbl = h('span', { class: 'ws-ref', text: 'A1' });
  const gridBox = h('div', { class: 'ws-grid-box' });
  const preview = h('div', { class: 'ws-preview' });
  const showPreview = () => {
    const tmp = { ...ws, w: 0, h: 0 };
    preview.innerHTML = worksheetHtml(tmp, { theme: store.doc.theme, lang: getLang() }).replace(/transform:scale\([^)]*\)/, 'transform:none');
  };
  const refOf = (r, c) => `${colName(c)}${r + 1}`;
  const select1 = (r, c) => { cur = { r, c }; refLbl.textContent = refOf(r, c); bar.value = ws.cells[r][c] ?? ''; gridBox.querySelectorAll('input.on').forEach((x) => x.classList.remove('on')); gridBox.querySelector(`input[data-ref="${refOf(r, c)}"]`)?.classList.add('on'); };
  const draw = () => {
    gridBox.innerHTML = '';
    const tb = h('table', { class: 'ws-grid' });
    tb.appendChild(h('tr', {}, h('th', {}), ...ws.cells[0].map((_, c) => h('th', { text: colName(c) }))));
    ws.cells.forEach((row, r) => {
      tb.appendChild(h('tr', {}, h('th', { text: String(r + 1) }), ...row.map((v, c) => {
        const inp = stopKeys(h('input', { type: 'text', value: v ?? '', 'data-ref': refOf(r, c), spellcheck: 'false' }));
        inp.addEventListener('focus', () => select1(r, c));
        inp.addEventListener('input', () => { ws.cells[r][c] = inp.value; if (cur.r === r && cur.c === c) bar.value = inp.value; showPreview(); });
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); gridBox.querySelector(`input[data-ref="${refOf(Math.min(r + 1, ws.cells.length - 1), c)}"]`)?.focus(); } });
        return h('td', {}, inp);
      })));
    });
    gridBox.appendChild(tb);
    showPreview();
  };
  bar.addEventListener('input', () => { ws.cells[cur.r][cur.c] = bar.value; const i = gridBox.querySelector(`input[data-ref="${refOf(cur.r, cur.c)}"]`); if (i) i.value = bar.value; showPreview(); });
  const look = (k, v) => { const ref = refOf(cur.r, cur.c); ws.look[ref] = { ...(ws.look[ref] || {}), [k]: v }; showPreview(); };
  const fmtC = numFmtControls(null, (f) => { ws.fmt[refOf(cur.r, cur.c)] = f.kind === 'auto' ? undefined : f; showPreview(); });
  const tools = h('div', { class: 'ibtn-row ws-tools', style: '--cols:6' },
    ibtn('tblInsBelow', '', () => { ws.cells.push(ws.cells[0].map(() => '')); ws.rowH.push(22); draw(); }, { title: t('dlg.addRow') }),
    ibtn('tblInsRight', '', () => { ws.cells.forEach((r) => r.push('')); ws.colW.push(72); draw(); }, { title: t('dlg.addCol') }),
    ibtn('tblDelRows', '', () => { if (ws.cells.length > 1) { ws.cells.pop(); ws.rowH.pop(); draw(); } }, { title: t('dlg.delRow') }),
    ibtn('tblDelCols', '', () => { if (ws.cells[0].length > 1) { ws.cells.forEach((r) => r.pop()); ws.colW.pop(); draw(); } }, { title: t('dlg.delCol') }),
    ibtn('bold', '', () => look('b', !(ws.look[refOf(cur.r, cur.c)]?.b)), { title: t('cmd.bold') }),
    ibtn('italic', '', () => look('i', !(ws.look[refOf(cur.r, cur.c)]?.i)), { title: t('cmd.italic') }));
  const fx = h('div', { class: 'ws-bar' }, refLbl, h('span', { class: 'ws-fx', html: icon('tblFormula') }), bar);
  const opts = form(
    frow(t('tbl.numFmt'), fmtC.kind), frow(t('tbl.decimals'), fmtC.decimals), frow(t('tbl.currency'), fmtC.symbol),
    frow(t('tbl.ruleFill'), colorButton(null, (v) => look('fill', v))),
    frow('', check(t('tbl.wsGrid'), ws.showGrid, (v) => { ws.showGrid = v; showPreview(); })),
    frow('', check(t('tbl.wsHeaders'), ws.showHeaders, (v) => { ws.showHeaders = v; showPreview(); })),
  );
  draw();
  select1(0, 0);
  openDialog({ id: 'worksheet', title: t('tbl.worksheet'), icon: 'tblSheet', size: 'l', className: 'ws-dialog',
    body: h('div', { class: 'ws-editor', 'data-testid': 'ws-editor' }, fx, tools, h('div', { class: 'ws-main' }, gridBox, opts), h('div', { class: 'dlg-label', text: t('tbl.wsPreview') }), preview),
    buttons: [{ label: t('btn.cancel'), icon: 'close', value: null }, { label: t('btn.apply'), primary: true, icon: 'tblSheet', action: () => {
      store.change(t('tbl.worksheet'), () => {
        const f = findElement(store.slide, el.id);
        if (!f) return;
        const keepRatio = f.el.w / Math.max(1, f.el.colW.reduce((s, x) => s + x, 0));
        Object.assign(f.el, ws);
        for (const k of Object.keys(f.el.fmt)) if (!f.el.fmt[k]) delete f.el.fmt[k];
        const w = ws.colW.reduce((s, x) => s + x, 0) + (ws.showHeaders ? 32 : 0), hh = ws.rowH.reduce((s, x) => s + x, 0) + (ws.showHeaders ? 22 : 0);
        f.el.w = Math.round(w * keepRatio); f.el.h = Math.round(hh * keepRatio);
      });
    } }] });
}
export { FUNCTIONS, escapeHtml };
