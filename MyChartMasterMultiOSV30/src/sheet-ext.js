// The data editor's further tools (src/sheet.js calls createSheetExt with what it needs): View › Split, New Window,
// Arrange, Page Break Preview, Page Layout, Custom Views; Page Layout › Page Setup, margins, orientation, breaks,
// headers and footers; Insert › Symbol, Equation, Checkbox, form controls, charts on the sheet, slicers and
// timelines; Review › threaded comments, Track Changes, Compare and Merge, Accessibility, Translate, Protect
// Workbook, Share Workbook; Developer › Macros, the macro editor and recorder. The data tools (Solver, Analysis
// ToolPak, Forecast Sheet, queries, data model, data types, 3D Maps) are in ./sheet-data.js.
import { equationToMathML, EQUATIONS, SPECIAL_CHARS, SYMBOL_SETS, CONTROL_KINDS, controlItems, controlValue, operateControl, chartObjectTable, setCheckboxes, toggleCheckbox, checkState } from './domain/data/sheet-insert.js';
import { MARGIN_PRESETS, PAPERS, pageBreaks, pageList, pageSetupOf, setPageSetup, insertPageBreak, removePageBreak, resetPageBreaks, headerText, saveView, deleteView, showView } from './domain/data/sheet-page.js';
import { addComment, editComment, deleteComment, resolveThread, threadList, notesToComments, diffCells, logChanges, pendingChanges, resolveChanges, historyTable, compareSheets, mergeSheets, checkAccessibility, protectBook, unprotectBook, bookLocked } from './domain/data/sheet-review.js';
import { eventHandler, macroNames, procedureCount, runMacro, recordedSub, upsertSub, removeSub, MacroError, parseModule } from './domain/data/macro.js';
import { addSlicer, updateSlicer, removeSlicer, slicerItems, timelinePeriods } from './domain/data/sheet-analysis.js';
import { isImageValue, imageOf } from './domain/data/formula-ext.js';
import { isTypedValue, typedOf } from './domain/data/datatypes.js';
import { renderChart } from './domain/chart/render.js';
import { CHART_IDS } from './domain/chart/types.js';
import { cellText, columnLetter, parseNumber } from './domain/data/table.js';
import { addressOf, rangeAddress, parseRange, isFormula } from './domain/data/formula.js';
import { cellKey, cloneSheet, emptySheet } from './domain/data/sheet.js';

const CHART_KINDS = ['column', 'bar', 'line', 'area', 'pie', 'doughnut', 'scatter', 'radar'];

export function createSheetExt(A) {
  const { S, t, icon, escapeHtml } = A;
  const el = () => A.el();
  const has = () => Boolean(S.docId);
  const field = A.field;
  const options = A.options;
  const num = (v, d = 0) => { const n = parseNumber(String(v ?? '')); return n == null ? d : n; };
  const box1 = (r, c) => ({ r0: r, c0: c, r1: r, c1: c });
  const boxText = (b) => rangeAddress(b);
  const refBox = (text) => { const b = parseRange(String(text ?? '').trim().replace(/\$/g, '')); return b && Number.isFinite(b.r1) && Number.isFinite(b.c1) ? { r0: b.r0, c0: b.c0, r1: b.r1, c1: b.c1 } : null; };
  const sheetName = () => S.sheets?.names?.[S.sheets?.active ?? 0] ?? 'Sheet1';
  const user = () => A.settings()?.userName || t('sheet.x.me');

  // ───────────────────────── the workbook's own parts (kept by the main window with undo)

  const book = () => S.workbook ?? null;
  function setBook(next, { quiet = false } = {}) {
    S.workbook = next && Object.keys(next).length ? next : null;
    A.send({ type: 'book', id: S.docId, workbook: S.workbook });
    if (!quiet) A.updateToolbarState();
  }

  /** Track changes: an edit's changed cells go into the workbook's change log (sent with the edit). */
  function trackEdit(beforeCells, beforeSheet, afterCells, afterSheet) {
    const b = book();
    if (!b?.changes?.on) return undefined;
    const recs = diffCells(beforeCells, afterCells, beforeSheet, afterSheet, { sheetName: sheetName(), user: user() });
    if (!recs.length) return undefined;
    S.workbook = logChanges(b, recs);
    return S.workbook;
  }

  // ───────────────────────── View › Split, New Window, Arrange, page views, custom views

  function splitCmd() {
    if (S.split) { S.split = null; A.layout(); A.draw(); return; }
    const body = el().body;
    const top = A.rowAt(A.posAtY(body.scrollTop));
    const left = A.colAt(body.scrollLeft);
    let rows = Math.max(0, S.active.r - top);
    let cols = Math.max(0, S.active.c - left);
    if (!rows && !cols) rows = Math.max(2, Math.floor(body.clientHeight / A.rowHeight() / 2));
    // Freeze and split do not go together: the freeze ends.
    if (S.sheet?.freeze && (S.sheet.freeze.rows || S.sheet.freeze.cols)) { const s = cloneSheet(S.sheet); s.freeze = { rows: 0, cols: 0, none: true }; A.apply({ cells: S.cells, sheet: s }, 'freeze', { quiet: true }); }
    S.frozen = false;
    S.split = { rows, cols, top, left };
    A.layout();
    A.draw();
  }
  /** The wheel over a split pane scrolls that pane alone. */
  function splitWheel(event) {
    const sp = S.split;
    if (!sp || !(sp.rows || sp.cols)) return false;
    const body = el().body.getBoundingClientRect();
    const h = A.paneHeight();
    const w = A.paneWidth();
    const y = event.clientY - body.top;
    const x = event.clientX - body.left;
    const step = Math.sign(event.deltaY || event.deltaX) * 3;
    if (sp.rows && y >= 0 && y < h && !event.shiftKey) { sp.top = Math.max(0, sp.top + step); A.draw(); return true; }
    if (sp.cols && x >= 0 && x < w) { sp.left = Math.max(0, sp.left + Math.sign(step)); A.draw(); return true; }
    return false;
  }

  /** New Window: a second view of the workbook beside the cells (its own scroll; arranged side by side or stacked). */
  function newWindowCmd() {
    if (S.view2) { S.view2 = null; renderView2(); return; }
    S.view2 = { r0: 0, c0: 0, arrange: 'vertical', sync: false };
    renderView2();
  }
  function renderView2() {
    const host = el()?.sx.querySelector('.sx-gridwrap');
    if (!host) return;
    let pane = host.querySelector('.sx-view2');
    if (!S.view2) { pane?.remove(); host.classList.remove('has-view2', 'v2-vertical', 'v2-horizontal'); return; }
    if (!pane) {
      pane = document.createElement('div');
      pane.className = 'sx-view2';
      pane.setAttribute('role', 'grid');
      host.append(pane);
      pane.addEventListener('wheel', (event) => { event.preventDefault(); const v = S.view2; if (!v) return; if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) v.c0 = Math.max(0, v.c0 + Math.sign(event.deltaX || event.deltaY)); else v.r0 = Math.max(0, v.r0 + Math.sign(event.deltaY) * 3); renderView2(); }, { passive: false });
      pane.addEventListener('click', (event) => {
        const td = event.target.closest('[data-v2r]');
        if (td && !S.view2?.sheet) { A.select(Number(td.dataset.v2r), Number(td.dataset.v2c)); return; }
        const act = event.target.closest('[data-v2]')?.dataset.v2;
        if (act === 'close') { S.view2 = null; renderView2(); }
        if (act === 'arrange') arrangeCmd();
        if (act === 'sync') { S.view2.sync = !S.view2.sync; renderView2(); }
      });
    }
    const v = S.view2;
    host.classList.add('has-view2');
    host.classList.toggle('v2-vertical', v.arrange === 'vertical');
    host.classList.toggle('v2-horizontal', v.arrange === 'horizontal');
    if (v.sync) { v.r0 = A.rowAt(A.posAtY(el().body.scrollTop)); v.c0 = A.colAt(el().body.scrollLeft); }
    const rows = 40;
    const cols = 12;
    const s = A.sel();
    // View Side by Side: another sheet of the workbook in the second pane (its values as the main window sent them).
    const other = v.sheet ? S.book?.[String(v.sheet).toUpperCase()] ?? [] : null;
    const text = (r, c) => (other ? cellText(other[r]?.[c] ?? null) : A.display(r, c));
    const head = `<tr><th></th>${Array.from({ length: cols }, (_, j) => `<th>${columnLetter(v.c0 + j)}</th>`).join('')}</tr>`;
    const body = Array.from({ length: rows }, (_, i) => {
      const r = v.r0 + i;
      return `<tr><th>${r + 1}</th>${Array.from({ length: cols }, (_, j) => { const c = v.c0 + j; const on = r >= s.r0 && r <= s.r1 && c >= s.c0 && c <= s.c1; return `<td data-v2r="${r}" data-v2c="${c}" class="${on && !other ? 'on' : ''} ${typeof (other ? other[r]?.[c] : S.cells[r]?.[c]) === 'number' ? 'num' : ''}">${escapeHtml(text(r, c))}</td>`; }).join('')}</tr>`;
    }).join('');
    pane.innerHTML = `<header><b>${icon(v.sheet ? 'oSideBySide' : 'newWindow')}${escapeHtml(v.sheet ? v.sheet : `${S.title || S.name}:2`)}</b><span class="grow"></span>
      <button type="button" class="sx-tool small ${v.sync ? 'on' : ''}" data-v2="sync" title="${escapeHtml(t('sheet.cmd.syncScroll'))}" aria-label="${escapeHtml(t('sheet.cmd.syncScroll'))}">${icon('syncScroll')}</button>
      <button type="button" class="sx-tool small" data-v2="arrange" title="${escapeHtml(t('sheet.cmd.arrangeWindows'))}" aria-label="${escapeHtml(t('sheet.cmd.arrangeWindows'))}">${icon('arrangeWindows')}</button>
      <button type="button" class="sx-tool small" data-v2="close" title="${escapeHtml(t('common.close'))}" aria-label="${escapeHtml(t('common.close'))}">${icon('close')}</button></header>
      <div class="sx-view2-grid"><table>${head}${body}</table></div>`;
  }
  function arrangeCmd() {
    if (!S.view2) newWindowCmd();
    S.view2.arrange = S.view2.arrange === 'vertical' ? 'horizontal' : 'vertical';
    renderView2();
  }

  function setViewMode(mode) { S.viewMode = mode; A.drawOverlay(); A.updateToolbarState(); }
  /** The print area (or the used cells) and where its pages break. */
  function pagesOf() {
    const used = A.usedSize();
    const area = S.sheet?.printArea ?? { r0: 0, c0: 0, r1: Math.max(0, used.rows - 1), c1: Math.max(0, used.cols - 1) };
    const pt = S.sheet?.printTitles ?? {};
    const titleRows = pt.rows ? A.lines(pt.rows[0], pt.rows[1]).filter((r) => r < area.r0) : [];
    const titleCols = pt.cols ? A.lines(pt.cols[0], pt.cols[1]).filter((c) => c < area.c0) : [];
    const breaks = pageBreaks(S.sheet, area, { widths: (c) => (A.colHidden(c) ? 0 : A.baseWidth(c)), heights: (r) => (S.sheet?.hiddenRows?.[r] ? 0 : A.baseHeight(r)), titleRows, titleCols });
    return { area, breaks, pages: pageList(area, breaks, pageSetupOf(S.sheet).order) };
  }
  /** Page Break Preview: blue page edges (solid where a break was put by hand), "Page n" on each page, the rest grey. */
  function overlayHtml() {
    if (!S.viewMode || S.viewMode === 'normal' || !has()) return '';
    const { area, breaks, pages } = pagesOf();
    const out = [];
    const manual = S.sheet?.pageBreaks ?? { rows: [], cols: [] };
    const setup = pageSetupOf(S.sheet);
    for (const p of pages) {
      const r = A.rectOf(p);
      if (S.viewMode === 'breaks') {
        out.push(`<div class="sx-page ${manual.rows.includes(p.r0) || manual.cols.includes(p.c0) ? 'manual' : ''}" data-page="${p.n}" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px"><span>${escapeHtml(t('sheet.x.pageN', { n: p.n }))}</span></div>`);
      } else {
        const ctx = { page: p.n, pages: pages.length, file: S.name, sheet: sheetName(), language: A.lang() };
        const part = (spec) => ['left', 'center', 'right'].map((k) => `<span class="${k}">${escapeHtml(headerText(spec[k], ctx))}</span>`).join('');
        out.push(`<div class="sx-page layout" data-page="${p.n}" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px"><div class="sx-page-head">${part(setup.header)}</div><div class="sx-page-foot">${part(setup.footer)}</div></div>`);
      }
    }
    const a = A.rectOf(area);
    out.push(`<div class="sx-page-area ${S.viewMode}" style="left:${a.x}px;top:${a.y}px;width:${a.w}px;height:${a.h}px"></div>`);
    void breaks;
    return out.join('');
  }

  function customViewsDialog() {
    const list = S.sheet?.views ?? [];
    A.dialog({
      title: t('sheet.cmd.customViews'), glyph: 'customViews', kind: 'customViews',
      body: `<div class="sx-sheet-list" role="radiogroup">${list.length ? list.map((v, i) => `<label><input type="radio" name="view" value="${escapeHtml(v.name)}" ${i === 0 ? 'checked' : ''} /><span>${icon('customViews')}${escapeHtml(v.name)}</span></label>`).join('') : `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.noViews'))}</p>`}</div>
        <div class="sx-form">${field(t('sheet.x.viewName'), `<input type="text" data-cv="name" value="${escapeHtml(t('sheet.x.viewDefault', { n: list.length + 1 }))}" />`)}</div>
        <div class="sx-dialog-row"><button type="button" class="button" data-cv-act="add">${icon('plus')}<span>${escapeHtml(t('sheet.x.viewAdd'))}</span></button><button type="button" class="button" data-cv-act="delete" ${list.length ? '' : 'disabled'}>${icon('trash')}<span>${escapeHtml(t('sheet.x.viewDelete'))}</span></button></div>`,
      okLabel: t('sheet.x.viewShow'),
      ok: (dlg) => {
        const name = dlg.querySelector('input[name="view"]:checked')?.value;
        const out = name ? showView(S.sheet, name) : null;
        if (!out) return true;
        A.apply({ cells: S.cells, sheet: out.sheet }, 'view');
        if (out.view.zoom) A.setZoom(out.view.zoom);
        if (out.view.gridlines != null) S.gridlines = out.view.gridlines;
        if (out.view.active) A.select(out.view.active.r, out.view.active.c);
        A.draw();
        return true;
      },
    });
    const box = el().modal;
    box.querySelector('[data-cv-act="add"]').addEventListener('click', () => {
      const name = box.querySelector('[data-cv="name"]').value.trim();
      const next = saveView(S.sheet, { name, zoom: S.zoom, gridlines: S.gridlines, active: { ...S.active }, hiddenRows: S.sheet?.hiddenRows ?? null, hiddenCols: S.sheet?.hiddenCols ?? null, freeze: S.sheet?.freeze ?? null, printArea: S.sheet?.printArea ?? null, pageSetup: S.sheet?.pageSetup ?? null });
      if (!next) { A.toast(t('sheet.x.viewNeedName'), 'error'); return; }
      A.changeSheet(next, 'view');
      A.closeDialog(false);
      customViewsDialog();
    });
    box.querySelector('[data-cv-act="delete"]').addEventListener('click', () => {
      const name = box.querySelector('input[name="view"]:checked')?.value;
      if (!name) return;
      A.changeSheet(deleteView(S.sheet, name), 'view');
      A.closeDialog(false);
      customViewsDialog();
    });
  }

  // ───────────────────────── Page Layout

  function pageSetupDialog(focus = 'page') {
    const p = pageSetupOf(S.sheet);
    const fit = p.fitW != null || p.fitH != null;
    const numIn = (key, value, step = 0.1) => `<input type="number" data-ps="${key}" value="${escapeHtml(String(value))}" step="${step}" min="0" />`;
    const hf = (which) => ['left', 'center', 'right'].map((k) => field(t(`sheet.x.hf.${k}`), `<input type="text" data-ps="${which}.${k}" value="${escapeHtml(p[which][k])}" />`)).join('');
    A.dialog({
      title: t('sheet.cmd.pageSetup'), glyph: 'pageSetup', kind: 'pageSetup', wide: true,
      body: `<div class="sx-tabs-row" role="tablist">${['page', 'margins', 'header', 'sheet'].map((k) => `<button type="button" class="button small ${k === focus ? 'primary' : ''}" data-ps-tab="${k}">${escapeHtml(t(`sheet.x.ps.${k}`))}</button>`).join('')}</div>
        <div class="sx-form" data-ps-page="page" ${focus === 'page' ? '' : 'hidden'}>
          ${field(t('sheet.x.paper'), `<select data-ps="paper">${options(Object.keys(PAPERS), p.paper)}</select>`)}
          ${field(t('sheet.x.orientation'), `<select data-ps="orientation">${options(['portrait', 'landscape'], p.orientation, (x) => t(`sheet.x.${x}`))}</select>`)}
          ${field(t('sheet.x.scale'), numIn('scale', p.scale, 1))}
          <label class="sx-check-line"><input type="checkbox" data-ps="fit" ${fit ? 'checked' : ''} /><span>${escapeHtml(t('sheet.x.fitTo'))}</span></label>
          ${field(t('sheet.x.fitW'), numIn('fitW', p.fitW ?? 1, 1))}${field(t('sheet.x.fitH'), numIn('fitH', p.fitH ?? 0, 1))}
          ${field(t('sheet.x.firstNumber'), numIn('firstNumber', p.firstNumber, 1))}
        </div>
        <div class="sx-form" data-ps-page="margins" ${focus === 'margins' ? '' : 'hidden'}>
          ${['top', 'bottom', 'left', 'right', 'header', 'footer'].map((k) => field(t(`sheet.x.m.${k}`), numIn(`m.${k}`, p.margins[k]))).join('')}
          <label class="sx-check-line"><input type="checkbox" data-ps="centerH" ${p.centerH ? 'checked' : ''} /><span>${escapeHtml(t('sheet.x.centerH'))}</span></label>
          <label class="sx-check-line"><input type="checkbox" data-ps="centerV" ${p.centerV ? 'checked' : ''} /><span>${escapeHtml(t('sheet.x.centerV'))}</span></label>
        </div>
        <div class="sx-form" data-ps-page="header" ${focus === 'header' ? '' : 'hidden'}>
          <p class="sx-dialog-note">${escapeHtml(t('sheet.x.hfCodes'))}</p>
          <b>${escapeHtml(t('sheet.x.header'))}</b>${hf('header')}<b>${escapeHtml(t('sheet.x.footer'))}</b>${hf('footer')}
        </div>
        <div class="sx-form" data-ps-page="sheet" ${focus === 'sheet' ? '' : 'hidden'}>
          <label class="sx-check-line"><input type="checkbox" data-ps="gridlines" ${p.gridlines ? 'checked' : ''} /><span>${escapeHtml(t('sheet.cmd.printGridlines'))}</span></label>
          <label class="sx-check-line"><input type="checkbox" data-ps="headings" ${p.headings ? 'checked' : ''} /><span>${escapeHtml(t('sheet.cmd.printHeadings'))}</span></label>
          ${field(t('sheet.x.order'), `<select data-ps="order">${options(['down', 'over'], p.order, (x) => t(`sheet.x.order.${x}`))}</select>`)}
        </div>`,
      ok: (dlg) => {
        const v = (k) => dlg.querySelector(`[data-ps="${k}"]`);
        const fitOn = v('fit').checked;
        const patch = {
          paper: v('paper').value, orientation: v('orientation').value, scale: num(v('scale').value, 100),
          fitW: fitOn ? num(v('fitW').value, 1) : null, fitH: fitOn ? num(v('fitH').value, 0) : null, firstNumber: num(v('firstNumber').value, 1),
          margins: Object.fromEntries(['top', 'bottom', 'left', 'right', 'header', 'footer'].map((k) => [k, num(v(`m.${k}`).value, MARGIN_PRESETS.normal[k])])),
          centerH: v('centerH').checked, centerV: v('centerV').checked, gridlines: v('gridlines').checked, headings: v('headings').checked, order: v('order').value,
          header: Object.fromEntries(['left', 'center', 'right'].map((k) => [k, v(`header.${k}`).value])), footer: Object.fromEntries(['left', 'center', 'right'].map((k) => [k, v(`footer.${k}`).value])),
        };
        A.changeSheet(setPageSetup(S.sheet, patch), 'pageSetup');
        return true;
      },
    });
    const box = el().modal;
    for (const b of box.querySelectorAll('[data-ps-tab]')) b.addEventListener('click', () => {
      for (const x of box.querySelectorAll('[data-ps-tab]')) x.classList.toggle('primary', x === b);
      for (const pg of box.querySelectorAll('[data-ps-page]')) pg.hidden = pg.dataset.psPage !== b.dataset.psTab;
    });
  }
  const setup = (patch, label = 'pageSetup') => A.changeSheet(setPageSetup(S.sheet, patch), label);
  /** What the print window needs of the page setup (its own option names), the header / footer and the manual breaks. */
  function printSetup() {
    const p = pageSetupOf(S.sheet);
    if (!S.sheet?.pageSetup) return null;
    return {
      paper: p.paper, orientation: p.orientation, margin: 'custom', marginTop: p.margins.top, marginBottom: p.margins.bottom, marginLeft: p.margins.left, marginRight: p.margins.right,
      fit: p.fitW != null || p.fitH != null ? 'page' : p.scale !== 100 ? 'scale' : 'actual', scale: p.scale, centerH: p.centerH, centerV: p.centerV, sheetGrid: p.gridlines, sheetHeadings: p.headings,
      header: true, footer: true, hf: { header: p.header, footer: p.footer, file: S.name, sheet: sheetName(), language: A.lang(), first: p.firstNumber },
    };
  }

  // ───────────────────────── Insert › Symbol, Equation

  function insertText(text) {
    if (!has()) return;
    if (!S.editing) A.beginEdit('edit');
    const ed = el().editor;
    const a = ed.selectionStart ?? ed.value.length;
    const b = ed.selectionEnd ?? a;
    const value = ed.value.slice(0, a) + text + ed.value.slice(b);
    A.editText(value);
    ed.value = value;
    ed.setSelectionRange(a + text.length, a + text.length);
  }
  function symbolDialog() {
    const sets = Object.keys(SYMBOL_SETS);
    let chosen = null;
    A.dialog({
      title: t('sheet.cmd.insertSymbol'), glyph: 'insertSymbol', kind: 'symbol', wide: true, okLabel: t('sheet.x.insert'),
      body: `<div class="sx-tabs-row"><button type="button" class="button small primary" data-sym-tab="symbols">${escapeHtml(t('sheet.x.symbols'))}</button><button type="button" class="button small" data-sym-tab="special">${escapeHtml(t('sheet.x.special'))}</button></div>
        <div data-sym-page="symbols">${field(t('sheet.x.subset'), `<select data-sym="set">${options(sets, sets[0], (k) => t(`sheet.x.set.${k}`))}</select>`)}<div class="sx-symbols" role="listbox"></div></div>
        <div data-sym-page="special" hidden><div class="sx-sheet-list">${SPECIAL_CHARS.map(([ch, k]) => `<button type="button" class="sx-special" data-sym-ch="${escapeHtml(ch)}"><b>${escapeHtml(ch.trim() ? ch : '·')}</b><span>${escapeHtml(t(`sheet.x.sc.${k}`))}</span></button>`).join('')}</div></div>
        <p class="sx-dialog-note" data-sym="picked"></p>`,
      ok: () => { if (chosen) setTimeout(() => insertText(chosen), 0); return true; },
    });
    const box = el().modal;
    const fill = () => { box.querySelector('.sx-symbols').innerHTML = SYMBOL_SETS[box.querySelector('[data-sym="set"]').value].map((ch) => `<button type="button" class="sx-sym" data-sym-ch="${escapeHtml(ch)}" title="U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}">${escapeHtml(ch)}</button>`).join(''); };
    fill();
    box.querySelector('[data-sym="set"]').addEventListener('change', fill);
    for (const b of box.querySelectorAll('[data-sym-tab]')) b.addEventListener('click', () => { for (const x of box.querySelectorAll('[data-sym-tab]')) x.classList.toggle('primary', x === b); for (const pg of box.querySelectorAll('[data-sym-page]')) pg.hidden = pg.dataset.symPage !== b.dataset.symTab; });
    box.addEventListener('click', (event) => {
      const b = event.target.closest('[data-sym-ch]');
      if (!b) return;
      chosen = b.dataset.symCh;
      for (const x of box.querySelectorAll('[data-sym-ch].on')) x.classList.remove('on');
      b.classList.add('on');
      box.querySelector('[data-sym="picked"]').textContent = `${chosen}  U+${chosen.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
      if (event.detail >= 2) A.closeDialog(true);
    });
  }
  function equationDialog(existing = null) {
    A.dialog({
      title: t('sheet.cmd.insertEquation'), glyph: 'insertEquation', kind: 'equation', wide: true, okLabel: existing ? t('common.ok') : t('sheet.x.insert'),
      body: `<div class="sx-eq-gallery">${Object.entries(EQUATIONS).map(([k, src]) => `<button type="button" class="sx-eq-pick" data-eq="${escapeHtml(src)}" title="${escapeHtml(t(`sheet.x.eq.${k}`))}">${equationToMathML(src, { display: false })}<span>${escapeHtml(t(`sheet.x.eq.${k}`))}</span></button>`).join('')}</div>
        ${field(t('sheet.x.eqSource'), `<textarea data-eq-src rows="3" spellcheck="false" data-dialog-input>${escapeHtml(existing?.text ?? 'x^2+y^2=r^2')}</textarea>`)}
        <p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.x.eqHint'))}</span></p>
        <div class="sx-eq-preview" data-eq-preview></div>`,
      ok: (dlg) => {
        const src = dlg.querySelector('[data-eq-src]').value.trim();
        if (!src) return false;
        if (existing) A.changeSheet(A.updateObject(S.sheet, existing.id, { text: src }), 'object');
        else A.addObjectAt({ kind: 'equation', text: src, w: Math.min(520, 40 + src.length * 9), h: 70, alt: src });
        return true;
      },
    });
    const box = el().modal;
    const area = box.querySelector('[data-eq-src]');
    const preview = () => { box.querySelector('[data-eq-preview]').innerHTML = equationToMathML(area.value); };
    area.addEventListener('input', preview);
    for (const b of box.querySelectorAll('[data-eq]')) b.addEventListener('click', () => { area.value = b.dataset.eq; preview(); });
    preview();
  }

  // ───────────────────────── Insert › Checkbox, form controls, charts on the sheet

  function checkboxCmd(on) {
    const out = setCheckboxes(S.cells, S.sheet, A.sel(), on);
    A.apply({ cells: A.recalcCells(out.cells, out.sheet), sheet: out.sheet }, 'checkbox');
  }
  function toggleCellCheck(r, c) {
    if (!A.fmtOf(r, c)?.check) return false;
    if (S.sheet?.protect?.on && A.lockedAt(r, c)) { A.toast(t('sheet.protected'), 'error'); return true; }
    const before = S.cells[r]?.[c];
    const cells = toggleCheckbox(S.cells, r, c);
    record({ kind: 'value', box: box1(r, c), value: checkState(before) === true ? 'FALSE' : 'TRUE' });
    A.apply({ cells: A.recalcCells(cells, S.sheet), sheet: S.sheet }, 'checkbox');
    return true;
  }
  const CONTROL_DEFAULTS = {
    button: { w: 110, h: 30 }, checkbox: { w: 130, h: 26 }, option: { w: 130, h: 26 }, combo: { w: 140, h: 28 }, list: { w: 140, h: 96 },
    spin: { w: 56, h: 44, min: 0, max: 100, step: 1 }, scroll: { w: 180, h: 24, min: 0, max: 100, step: 1, page: 10 }, group: { w: 220, h: 140 }, label: { w: 120, h: 24 },
  };
  function addControl(kind) {
    const n = (S.sheet?.objects ?? []).filter((o) => o.kind === kind).length + 1;
    const d = CONTROL_DEFAULTS[kind];
    const text = ['button', 'checkbox', 'option', 'group', 'label'].includes(kind) ? t(`sheet.x.ctl.${kind}N`, { n }) : null;
    const id = A.addObjectAt({ kind, ...d, ...(text ? { text } : {}) });
    if (id && kind !== 'label' && kind !== 'group') controlDialog(id);
    return id;
  }
  function controlDialog(id = S.objSel) {
    const o = A.objectAt(id);
    if (!o) return;
    const isCtl = CONTROL_KINDS.includes(o.kind);
    const isChart = o.kind === 'chart';
    const macros = macroNames(book()?.macros ?? '');
    A.dialog({
      title: t('sheet.cmd.controlProperties'), glyph: 'controlProperties', kind: 'control', wide: true,
      body: `<div class="sx-form">
        ${['button', 'checkbox', 'option', 'group', 'label'].includes(o.kind) || isChart ? field(isChart ? t('sheet.x.chartTitle') : t('sheet.x.ctlText'), `<input type="text" data-ct="text" value="${escapeHtml(isChart ? o.title ?? '' : o.text ?? '')}" />`) : ''}
        ${isCtl && !['button', 'group', 'label'].includes(o.kind) ? field(t('sheet.x.ctlLink'), `<input type="text" data-ct="link" value="${escapeHtml(o.link ?? '')}" placeholder="B2" data-dialog-input />`) : ''}
        ${['combo', 'list'].includes(o.kind) || isChart ? field(isChart ? t('sheet.x.chartRange') : t('sheet.x.ctlRange'), `<input type="text" data-ct="range" value="${escapeHtml(isChart ? o.src ?? '' : o.range ?? '')}" placeholder="A2:A9" />`) : ''}
        ${isChart ? field(t('sheet.x.chartType'), `<select data-ct="chart">${options(CHART_KINDS, o.chart ?? 'column', (k) => t(`chart.${k}`, null, k))}</select>`) + field(t('sheet.obj.alt'), `<input type="text" data-ct="alt" value="${escapeHtml(o.alt ?? '')}" />`) : ''}
        ${['spin', 'scroll'].includes(o.kind) ? ['min', 'max', 'step', ...(o.kind === 'scroll' ? ['page'] : [])].map((k) => field(t(`sheet.x.ctl.${k}`), `<input type="number" data-ct="${k}" value="${escapeHtml(String(o[k] ?? CONTROL_DEFAULTS[o.kind][k] ?? ''))}" />`)).join('') : ''}
        ${isCtl ? field(t('sheet.x.ctlMacro'), `<select data-ct="macro"><option value="">${escapeHtml(t('sheet.x.none'))}</option>${options(macros, o.macro ?? '')}</select>`) : ''}
      </div>`,
      ok: (dlg) => {
        const v = (k) => dlg.querySelector(`[data-ct="${k}"]`)?.value;
        const patch = {};
        if (isChart) { patch.title = v('text') || undefined; patch.src = v('range') || o.src; patch.chart = v('chart'); patch.alt = v('alt') || undefined; }
        else {
          if (v('text') != null) patch.text = v('text');
          if (v('link') != null) { const at = refBox(v('link')); if (v('link') && !at) { A.toast(t('sheet.wi.badRef'), 'error'); return false; } patch.link = at ? addressOf(at.r0, at.c0) : undefined; }
          if (v('range') != null) patch.range = v('range').replace(/\$/g, '').toUpperCase() || undefined;
          for (const k of ['min', 'max', 'step', 'page']) if (v(k) != null) patch[k] = num(v(k), CONTROL_DEFAULTS[o.kind][k] ?? 0);
          if (v('macro') != null) patch.macro = v('macro') || undefined;
        }
        A.changeSheet(A.updateObject(S.sheet, o.id, patch), 'object');
        return true;
      },
    });
  }
  function chartObjectCmd() {
    const s = A.sel();
    const used = A.usedSize();
    const b = s.r0 === s.r1 && s.c0 === s.c1 ? { r0: 0, c0: 0, r1: Math.max(1, used.rows - 1), c1: Math.max(1, used.cols - 1) } : s;
    const id = A.addObjectAt({ kind: 'chart', src: boxText(b), chart: 'column', w: 460, h: 280, alt: t('sheet.x.chartAlt', { range: boxText(b) }) });
    if (id) A.toast(t('sheet.x.chartAdded', { range: boxText(b) }), 'success');
    return id;
  }
  /** The inside of an object that is not a picture or a shape (equation, chart, form control), or null. */
  function objectBody(o, w, h) {
    if (o.kind === 'equation') return `<div class="sx-eq">${equationToMathML(o.text ?? '')}</div>`;
    if (o.kind === 'chart') {
      const table = chartObjectTable(S.cells, o.src);
      if (!table || !table.rows.length) return `<div class="sx-chart-empty">${escapeHtml(t('sheet.x.chartEmpty'))}</div>`;
      try {
        const out = renderChart({ chart: { type: o.chart ?? 'column', title: o.title ?? '' }, table: A.inferTypes(table) }, { width: w, height: h, language: A.lang() });
        if (out?.svg && !out.error) return out.svg;
      } catch { /* shown as empty below */ }
      return `<div class="sx-chart-empty">${escapeHtml(t('sheet.x.chartEmpty'))}</div>`;
    }
    if (!CONTROL_KINDS.includes(o.kind)) return null;
    const v = controlValue(S.cells, o);
    const items = ['combo', 'list'].includes(o.kind) ? controlItems(S.cells, o) : [];
    const z = S.zoom;
    const fs = `font-size:${Math.round(12 * z)}px`;
    switch (o.kind) {
      case 'button': return `<button type="button" class="sx-ctl-button" data-ctl="press" style="${fs}">${escapeHtml(o.text ?? '')}</button>`;
      case 'checkbox': return `<label class="sx-ctl-check" style="${fs}"><input type="checkbox" data-ctl="toggle" ${v === true ? 'checked' : ''} /><span>${escapeHtml(o.text ?? '')}</span></label>`;
      case 'option': { const group = (S.sheet?.objects ?? []).filter((x) => x.kind === 'option' && (x.link ?? '') === (o.link ?? '')).sort((a, b) => a.r - b.r || a.c - b.c || a.dy - b.dy || a.dx - b.dx); const k = group.findIndex((x) => x.id === o.id) + 1; return `<label class="sx-ctl-check" style="${fs}"><input type="radio" data-ctl="toggle" ${v === k ? 'checked' : ''} /><span>${escapeHtml(o.text ?? '')}</span></label>`; }
      case 'combo': return `<select class="sx-ctl-select" data-ctl="pick" style="${fs}"><option value="0"></option>${items.map((x, i) => `<option value="${i + 1}" ${v === i + 1 ? 'selected' : ''}>${escapeHtml(x)}</option>`).join('')}</select>`;
      case 'list': return `<select class="sx-ctl-select" data-ctl="pick" size="${Math.max(2, Math.floor(h / (18 * z)))}" style="${fs}">${items.map((x, i) => `<option value="${i + 1}" ${v === i + 1 ? 'selected' : ''}>${escapeHtml(x)}</option>`).join('')}</select>`;
      case 'spin': return `<div class="sx-ctl-spin" style="${fs}"><b>${escapeHtml(String(v ?? ''))}</b><span><button type="button" data-ctl="up" aria-label="+">${icon('caretUp')}</button><button type="button" data-ctl="down" aria-label="−">${icon('caretDown')}</button></span></div>`;
      case 'scroll': return `<input type="range" class="sx-ctl-range" data-ctl="slide" min="${escapeHtml(String(o.min ?? 0))}" max="${escapeHtml(String(o.max ?? 100))}" step="${escapeHtml(String(o.step ?? 1))}" value="${escapeHtml(String(v ?? o.min ?? 0))}" />`;
      case 'group': return `<fieldset class="sx-ctl-group" style="${fs}"><legend>${escapeHtml(o.text ?? '')}</legend></fieldset>`;
      case 'label': return `<span class="sx-ctl-label" style="${fs}">${escapeHtml(o.text ?? '')}</span>`;
      default: return null;
    }
  }
  /** A press on a form control works it (Developer › Design Mode off); true when the press was the control's. */
  function controlPointer(event, o) {
    if (!CONTROL_KINDS.includes(o.kind) || S.designMode) return false;
    const part = event.target.closest('[data-ctl]')?.dataset.ctl;
    if (!part) return false;
    if (part === 'pick' || part === 'slide') return true; // their change event does it
    event.preventDefault();
    if (part === 'press') { if (o.macro) runMacroNamed(o.macro); return true; }
    if (part === 'toggle') { workControl(o, {}); return true; }
    if (part === 'up' || part === 'down') { workControl(o, { delta: part === 'up' ? 1 : -1 }); return true; }
    return true;
  }
  function controlChange(event) {
    const node = event.target.closest('[data-obj]');
    const part = event.target.closest('[data-ctl]');
    if (!node || !part) return;
    const o = A.objectAt(node.dataset.obj);
    if (!o) return;
    if (part.dataset.ctl === 'pick') workControl(o, { pick: Number(part.value) || null });
    if (part.dataset.ctl === 'slide') { const cur = controlValue(S.cells, o) ?? Number(o.min ?? 0); const step = Number(o.step ?? 1) || 1; workControl(o, { delta: (Number(part.value) - cur) / step }); }
  }
  function workControl(o, how) {
    const out = operateControl(S.cells, S.sheet?.objects ?? [], o, how);
    if (!out) return;
    if (out.at) { record({ kind: 'value', box: box1(out.at.r, out.at.c), value: out.value }); A.apply({ cells: A.recalcCells(out.cells, S.sheet), sheet: S.sheet }, 'control'); }
    if (o.macro) runMacroNamed(o.macro);
  }

  // ───────────────────────── Insert › Slicer, Timeline (Data too)

  function slicerDialog(kind = 'slicer') {
    const region = A.currentRegionBox();
    if (!region || region.r1 <= region.r0) { A.toast(t('sheet.x.needTable'), 'error'); return; }
    const cols = A.lines(region.c0, region.c1);
    const dateCol = cols.find((c) => S.cells.slice(region.r0 + 1, region.r0 + 30).some((row) => /^\d{4}-\d{2}-\d{2}/.test(String(row?.[c] ?? '')) || (A.fmtOf(region.r0 + 1, c)?.fmt === 'date')));
    A.dialog({
      title: t(kind === 'timeline' ? 'sheet.cmd.insertTimeline' : 'sheet.cmd.insertSlicer'), glyph: kind === 'timeline' ? 'insertTimeline' : 'insertSlicer', kind,
      body: `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.slicerFor', { range: boxText(region) }))}</p><div class="sx-sheet-list" role="radiogroup">${cols.map((c, i) => `<label><input type="radio" name="slc" value="${c}" ${(kind === 'timeline' ? c === (dateCol ?? cols[0]) : i === 0) ? 'checked' : ''} /><span>${icon(kind === 'timeline' ? 'insertTimeline' : 'insertSlicer')}${escapeHtml(cellText(S.cells[region.r0]?.[c] ?? null) || columnLetter(c))}</span></label>`).join('')}</div>`,
      ok: (dlg) => {
        const col = Number(dlg.querySelector('input[name="slc"]:checked')?.value ?? cols[0]);
        const r = A.rectOf(box1(region.r0, region.c1 + 1));
        const out = addSlicer(S.sheet, { kind, col, box: region, x: Math.round(r.x / S.zoom) + 16, y: Math.round(r.y / S.zoom), name: cellText(S.cells[region.r0]?.[col] ?? null) || columnLetter(col) });
        A.changeSheet(out.sheet, 'slicer');
        return true;
      },
    });
  }
  function slicersHtml() {
    const z = S.zoom;
    return (S.sheet?.slicers ?? []).map((sl) => {
      const style = `left:${sl.x * z}px;top:${sl.y * z}px;width:${sl.w * z}px;height:${sl.h * z}px;font-size:${Math.round(12 * z)}px`;
      const head = `<header data-sl-drag="${escapeHtml(sl.id)}"><b>${escapeHtml(sl.name || columnLetter(sl.col))}</b><span class="grow"></span><button type="button" class="sx-tool small" data-sl-clear="${escapeHtml(sl.id)}" title="${escapeHtml(t('sheet.x.slicerClear'))}" aria-label="${escapeHtml(t('sheet.x.slicerClear'))}">${icon('filterClear')}</button><button type="button" class="sx-tool small" data-sl-remove="${escapeHtml(sl.id)}" title="${escapeHtml(t('sheet.x.slicerRemove'))}" aria-label="${escapeHtml(t('sheet.x.slicerRemove'))}">${icon('close')}</button></header>`;
      if (sl.kind === 'timeline') {
        const periods = timelinePeriods(S.cells, sl);
        const on = (p) => sl.from != null && p.from >= sl.from && p.to <= sl.to;
        return `<div class="sx-slicer timeline" data-slicer="${escapeHtml(sl.id)}" style="${style}">${head}<div class="sx-tl-levels">${['year', 'quarter', 'month', 'day'].map((k) => `<button type="button" class="${(sl.level ?? 'month') === k ? 'on' : ''}" data-sl-level="${k}">${escapeHtml(t(`sheet.x.tl.${k}`))}</button>`).join('')}</div><div class="sx-tl-periods">${periods.map((p) => `<button type="button" class="${on(p) ? 'on' : ''}" data-sl-from="${p.from}" data-sl-to="${p.to}">${escapeHtml(p.label)}</button>`).join('')}</div></div>`;
      }
      const items = slicerItems(S.cells, sl.box, sl.col);
      return `<div class="sx-slicer" data-slicer="${escapeHtml(sl.id)}" style="${style}">${head}<div class="sx-sl-items">${items.map((x) => `<button type="button" class="${!sl.selected || sl.selected.includes(x) ? 'on' : ''}" data-sl-item="${escapeHtml(x)}">${escapeHtml(x || t('sheet.x.blank'))}</button>`).join('')}</div></div>`;
    }).join('');
  }
  function slicerClick(event) {
    const node = event.target.closest('[data-slicer]');
    if (!node) return false;
    const sl = (S.sheet?.slicers ?? []).find((x) => x.id === node.dataset.slicer);
    if (!sl) return true;
    const b = event.target.closest('button');
    if (!b) return true;
    if (b.dataset.slRemove) { A.changeSheet(removeSlicer(S.sheet, sl.id), 'slicer'); return true; }
    if (b.dataset.slClear) { A.changeSheet(updateSlicer(S.sheet, sl.id, sl.kind === 'timeline' ? { from: null, to: null } : { selected: null }), 'slicer'); return true; }
    if (b.dataset.slLevel) { A.changeSheet(updateSlicer(S.sheet, sl.id, { level: b.dataset.slLevel, from: null, to: null }), 'slicer'); return true; }
    if (b.dataset.slFrom) {
      const from = Number(b.dataset.slFrom); const to = Number(b.dataset.slTo);
      const next = event.shiftKey && sl.from != null ? { from: Math.min(sl.from, from), to: Math.max(sl.to, to) } : { from, to };
      A.changeSheet(updateSlicer(S.sheet, sl.id, next), 'slicer');
      return true;
    }
    if (b.dataset.slItem != null) {
      const item = b.dataset.slItem;
      const all = slicerItems(S.cells, sl.box, sl.col);
      let selected;
      if (event.ctrlKey || event.metaKey) { const cur = sl.selected ?? all; selected = cur.includes(item) ? cur.filter((x) => x !== item) : [...cur, item]; if (!selected.length || selected.length === all.length) selected = null; }
      else selected = sl.selected?.length === 1 && sl.selected[0] === item ? null : [item];
      A.changeSheet(updateSlicer(S.sheet, sl.id, { selected }), 'slicer');
    }
    return true;
  }
  function slicerDrag(event) {
    const h = event.target.closest('[data-sl-drag]');
    if (!h || event.target.closest('button') || event.button !== 0) return false;
    const sl = (S.sheet?.slicers ?? []).find((x) => x.id === h.dataset.slDrag);
    if (!sl) return false;
    event.preventDefault();
    const node = h.closest('[data-slicer]');
    const x0 = event.clientX; const y0 = event.clientY;
    const move = (e) => { node.style.left = `${(sl.x * S.zoom) + e.clientX - x0}px`; node.style.top = `${(sl.y * S.zoom) + e.clientY - y0}px`; };
    const up = (e) => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); const dx = (e.clientX - x0) / S.zoom; const dy = (e.clientY - y0) / S.zoom; if (Math.abs(dx) + Math.abs(dy) > 2) A.changeSheet(updateSlicer(S.sheet, sl.id, { x: Math.max(0, Math.round(sl.x + dx)), y: Math.max(0, Math.round(sl.y + dy)) }), 'slicer'); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return true;
  }

  // ───────────────────────── Review › comments (threads)

  function commentDialog(r = S.active.r, c = S.active.c) {
    const key = cellKey(r, c);
    const thread = S.sheet?.threads?.[key] ?? [];
    A.dialog({
      title: t(thread.length ? 'sheet.x.thread' : 'sheet.cmd.newComment'), glyph: 'newComment', kind: 'comment', wide: true, okLabel: t(thread.length ? 'sheet.x.reply' : 'sheet.x.post'),
      body: `<p class="sx-dialog-note">${escapeHtml(addressOf(r, c))}${thread[0]?.resolved ? ` · ${escapeHtml(t('sheet.x.resolved'))}` : ''}</p>
        <div class="sx-thread">${thread.map((m) => `<div class="sx-msg" data-msg="${escapeHtml(m.id)}"><header><b>${escapeHtml(m.author || t('sheet.x.me'))}</b><span class="muted">${escapeHtml(new Date(m.at).toLocaleString())}</span><span class="grow"></span><button type="button" class="sx-tool small" data-msg-edit="${escapeHtml(m.id)}" title="${escapeHtml(t('sheet.x.edit'))}" aria-label="${escapeHtml(t('sheet.x.edit'))}">${icon('edit')}</button><button type="button" class="sx-tool small" data-msg-del="${escapeHtml(m.id)}" title="${escapeHtml(t('sheet.x.deleteMsg'))}" aria-label="${escapeHtml(t('sheet.x.deleteMsg'))}">${icon('trash')}</button></header><p>${escapeHtml(m.text).replace(/@([\p{L}\p{N}_.-]+)/gu, '<mark>@$1</mark>')}</p></div>`).join('')}</div>
        <textarea data-cm="text" rows="3" placeholder="${escapeHtml(t('sheet.x.commentHint'))}" data-dialog-input></textarea>
        ${thread.length ? `<div class="sx-dialog-row"><button type="button" class="button" data-cm-act="resolve">${icon('check')}<span>${escapeHtml(t(thread[0]?.resolved ? 'sheet.x.reopen' : 'sheet.cmd.resolveComment'))}</span></button></div>` : ''}`,
      ok: (dlg) => {
        const text = dlg.querySelector('[data-cm="text"]').value.trim();
        if (!text) return thread.length > 0;
        A.changeSheet(addComment(S.sheet, r, c, { author: user(), text }), 'comment');
        return true;
      },
    });
    const box = el().modal;
    box.querySelector('[data-cm-act="resolve"]')?.addEventListener('click', () => { A.changeSheet(resolveThread(S.sheet, r, c, !thread[0]?.resolved), 'comment'); A.closeDialog(false); });
    for (const b of box.querySelectorAll('[data-msg-del]')) b.addEventListener('click', () => { A.changeSheet(deleteComment(S.sheet, r, c, b.dataset.msgDel), 'comment'); A.closeDialog(false); if (S.sheet?.threads?.[key]) commentDialog(r, c); });
    for (const b of box.querySelectorAll('[data-msg-edit]')) b.addEventListener('click', () => {
      const p = b.closest('.sx-msg').querySelector('p');
      const m = thread.find((x) => x.id === b.dataset.msgEdit);
      const area = box.querySelector('[data-cm="text"]');
      area.value = m?.text ?? '';
      area.focus();
      S.dialog.ok = () => { const text = area.value.trim(); if (text) A.changeSheet(editComment(S.sheet, r, c, m.id, text), 'comment'); return true; };
      p.classList.add('editing');
    });
  }
  function stepComment(dir) {
    const list = threadList(S.sheet);
    if (!list.length) return;
    const at = S.active;
    const after = (x) => x.r > at.r || (x.r === at.r && x.c > at.c);
    const before = (x) => x.r < at.r || (x.r === at.r && x.c < at.c);
    const hit = dir > 0 ? list.find(after) ?? list[0] : [...list].reverse().find(before) ?? list[list.length - 1];
    A.select(hit.r, hit.c);
    commentDialog(hit.r, hit.c);
  }
  function commentsPaneHtml() {
    if (!S.showComments) return '';
    const list = threadList(S.sheet);
    return `<aside class="sx-comments" aria-label="${escapeHtml(t('sheet.cmd.showComments'))}"><header>${icon('showComments')}<b>${escapeHtml(t('sheet.cmd.showComments'))}</b><span class="grow"></span><button type="button" class="sx-tool small" data-cmp="close" title="${escapeHtml(t('common.close'))}" aria-label="${escapeHtml(t('common.close'))}">${icon('close')}</button></header>
      ${list.length ? list.map((x) => `<button type="button" class="sx-cmp-item ${x.resolved ? 'resolved' : ''}" data-cmp-cell="${x.r},${x.c}"><b>${escapeHtml(addressOf(x.r, x.c))}</b><span>${escapeHtml(x.messages[0]?.text ?? '')}</span><i>${escapeHtml(t('sheet.x.replies', { n: x.messages.length - 1 }))}</i></button>`).join('') : `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.noComments'))}</p>`}</aside>`;
  }
  function renderCommentsPane() {
    const host = el()?.sx.querySelector('.sx-gridwrap');
    if (!host) return;
    host.querySelector('.sx-comments')?.remove();
    const html = commentsPaneHtml();
    if (!html) return;
    host.insertAdjacentHTML('beforeend', html);
    const pane = host.querySelector('.sx-comments');
    pane.addEventListener('click', (event) => {
      if (event.target.closest('[data-cmp="close"]')) { S.showComments = false; renderCommentsPane(); A.updateToolbarState(); return; }
      const item = event.target.closest('[data-cmp-cell]');
      if (item) { const [r, c] = item.dataset.cmpCell.split(',').map(Number); A.select(r, c); commentDialog(r, c); }
    });
  }

  // ───────────────────────── Review › Track Changes, Compare and Merge

  function trackCmd() {
    const b = book() ?? {};
    const on = !b.changes?.on;
    setBook({ ...b, changes: { on, log: b.changes?.log ?? [] } });
    A.toast(t(on ? 'sheet.x.trackOn' : 'sheet.x.trackOff'), 'info');
  }
  function changesDialog() {
    const list = pendingChanges(book(), sheetName());
    S.trackMarks = list.map((g) => ({ r: g.r, c: g.c }));
    A.drawOverlay();
    A.dialog({
      title: t('sheet.cmd.acceptChanges'), glyph: 'acceptChanges', kind: 'changes', wide: true, okLabel: t('sheet.x.acceptAll'),
      body: list.length ? `<div class="sx-sheet-list sx-check-list">${list.map((g) => `<label><input type="checkbox" data-ch="${escapeHtml(g.records.map((x) => x.id).join(' '))}" checked /><span>${icon('trackChanges')}<b>${escapeHtml(addressOf(g.r, g.c))}</b> ${escapeHtml(t('sheet.x.changeLine', { who: g.last.user || '?', before: g.first.formulaBefore ?? cellText(g.first.before ?? null), after: g.last.formulaAfter ?? cellText(g.last.after ?? null) }))}</span></label>`).join('')}</div>
        <div class="sx-dialog-row"><button type="button" class="button" data-ch-act="accept">${icon('check')}<span>${escapeHtml(t('sheet.x.acceptSel'))}</span></button><button type="button" class="button" data-ch-act="reject">${icon('close')}<span>${escapeHtml(t('sheet.x.rejectSel'))}</span></button><button type="button" class="button" data-ch-act="history">${icon('historySheet')}<span>${escapeHtml(t('sheet.x.historySheet'))}</span></button></div>`
        : `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.noChanges'))}</p>`,
      ok: () => { resolve(null, true); return true; },
      cancel: () => { S.trackMarks = null; A.drawOverlay(); },
    });
    const box = el().modal;
    const chosen = () => [...box.querySelectorAll('[data-ch]:checked')].flatMap((x) => x.dataset.ch.split(' '));
    function resolve(ids, accept) {
      const out = resolveChanges(book(), S.cells, S.sheet, sheetName(), { accept, ids });
      S.trackMarks = null;
      // Putting cells back is not itself a tracked change.
      if (!accept) { S.workbook = { ...out.book, changes: { ...out.book.changes, on: false } }; A.apply({ cells: A.recalcCells(out.cells, out.sheet), sheet: out.sheet }, 'reject'); }
      setBook(out.book);
    }
    box.querySelector('[data-ch-act="accept"]')?.addEventListener('click', () => { resolve(chosen(), true); A.closeDialog(false); });
    box.querySelector('[data-ch-act="reject"]')?.addEventListener('click', () => { resolve(chosen(), false); A.closeDialog(false); });
    box.querySelector('[data-ch-act="history"]')?.addEventListener('click', () => {
      const h = historyTable(book(), Object.fromEntries(['when', 'who', 'sheet', 'cell', 'before', 'after', 'state'].map((k) => [k, t(`sheet.x.hist.${k}`)])));
      A.send({ type: 'add-sheet-table', id: S.docId, name: t('sheet.x.historyName'), names: h.names, rows: h.rows });
      S.trackMarks = null;
      A.closeDialog(false);
    });
  }
  function compareDialog() {
    const names = (S.sheets?.names ?? []).filter((_, i) => i !== (S.sheets?.active ?? 0));
    A.dialog({
      title: t('sheet.cmd.compareSheets'), glyph: 'compareSheets', kind: 'compare', wide: true, okLabel: t('sheet.x.compare'),
      body: `<div class="sx-form">${field(t('sheet.x.compareWith'), `<select data-cmp="with"><option value="">${escapeHtml(t('sheet.x.fromFile'))}</option>${options(names, names[0] ?? '')}</select>`)}
        ${field(t('sheet.x.mergeMode'), `<select data-cmp="mode">${options(['report', 'fill', 'theirs'], 'report', (k) => t(`sheet.x.merge.${k}`))}</select>`)}</div>
        <p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.x.compareHint'))}</span></p>`,
      ok: (dlg) => {
        const w = dlg.querySelector('[data-cmp="with"]').value;
        const mode = dlg.querySelector('[data-cmp="mode"]').value;
        if (w) { const theirs = S.book?.[w.toUpperCase()] ?? null; if (!theirs) { A.toast(t('sheet.x.noSheet'), 'error'); return false; } setTimeout(() => compareWith(theirs, null, mode, w), 0); return true; }
        setTimeout(async () => { const other = await A.readSheetFile(); if (other) compareWith(other.cells, other.sheet, mode, other.name); }, 0);
        return true;
      },
    });
  }
  function compareWith(theirs, theirSheet, mode, name) {
    const diffs = compareSheets(S.cells, theirs, S.sheet, theirSheet);
    if (mode !== 'report') {
      const out = mergeSheets(S.cells, theirs, S.sheet, theirSheet, mode);
      A.apply({ cells: A.recalcCells(out.cells, out.sheet), sheet: out.sheet }, 'merge');
      S.compareMarks = out.conflicts.map((d) => ({ r: d.r, c: d.c }));
      A.drawOverlay();
      A.toast(t('sheet.x.merged', { n: out.merged, k: out.conflicts.length }), out.conflicts.length ? 'info' : 'success');
      return;
    }
    S.compareMarks = diffs.map((d) => ({ r: d.r, c: d.c, kind: d.kind }));
    A.drawOverlay();
    A.dialog({
      title: t('sheet.x.compareResult', { name }), glyph: 'compareSheets', kind: 'compareResult', wide: true, okLabel: t('sheet.x.reportSheet'),
      body: diffs.length ? `<div class="sx-sheet-list sx-diff-list">${diffs.slice(0, 500).map((d) => `<button type="button" class="sx-diff ${d.kind}" data-go="${d.r},${d.c}"><b>${escapeHtml(addressOf(d.r, d.c))}</b><span>${escapeHtml(d.mine)}</span>${icon('chevronRight')}<span>${escapeHtml(d.theirs)}</span><i>${escapeHtml(t(`sheet.x.diff.${d.kind}`))}</i></button>`).join('')}</div>` : `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.same'))}</p>`,
      ok: () => {
        if (diffs.length) A.send({ type: 'add-sheet-table', id: S.docId, name: t('sheet.x.compareName'), names: [t('sheet.x.hist.cell'), t('sheet.x.mine'), t('sheet.x.theirs'), t('sheet.x.kind')], rows: diffs.map((d) => [addressOf(d.r, d.c), d.mine, d.theirs, t(`sheet.x.diff.${d.kind}`)]) });
        S.compareMarks = null;
        A.drawOverlay();
        return true;
      },
      cancel: () => { S.compareMarks = null; A.drawOverlay(); },
    });
    el().modal.addEventListener('click', (event) => { const b = event.target.closest('[data-go]'); if (b) { const [r, c] = b.dataset.go.split(',').map(Number); A.select(r, c); } });
  }

  // ───────────────────────── Review › Accessibility, Translate, Protect Workbook, Share Workbook

  function accessibilityDialog() {
    const issues = checkAccessibility(S.cells, S.sheet, { sheetName: sheetName(), sheetNames: S.sheets?.names ?? [], hidden: S.sheets?.hidden ?? [] });
    A.dialog({
      title: t('sheet.cmd.checkAccessibility'), glyph: 'checkAccessibility', kind: 'accessibility', wide: true,
      body: issues.length ? `<div class="sx-sheet-list sx-diff-list">${issues.map((x) => `<button type="button" class="sx-issue ${x.level}" ${x.r != null ? `data-go="${x.r},${x.c}"` : ''}>${icon(x.level === 'error' ? 'error' : x.level === 'warning' ? 'warning' : 'info')}<b>${escapeHtml(t(`sheet.x.acc.${x.kind}`))}</b><span>${escapeHtml(x.r != null ? addressOf(x.r, x.c) : x.sheet ?? '')}${x.ratio ? ` · ${x.ratio}:1` : ''}</span></button>`).join('')}</div><p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.x.accHint'))}</span></p>`
        : `<p class="sx-dialog-note">${icon('check')}${escapeHtml(t('sheet.x.accOk'))}</p>`,
      ok: () => true,
    });
    el().modal.addEventListener('click', (event) => { const b = event.target.closest('[data-go]'); if (b) { const [r, c] = b.dataset.go.split(',').map(Number); A.closeDialog(false); A.select(r, c); } });
    return issues;
  }
  const LANGS = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'fr', 'de', 'es', 'it', 'pt', 'ru', 'vi', 'th', 'id', 'ar', 'hi'];
  function translateDialog() {
    const s = A.sel();
    const text = A.lines(s.r0, s.r1).flatMap((r) => A.lines(s.c0, s.c1).map((c) => A.display(r, c))).filter(Boolean).join('\n');
    A.dialog({
      title: t('sheet.cmd.translate'), glyph: 'translate', kind: 'translate', wide: true, okLabel: t('sheet.x.translateInto'),
      body: `<div class="sx-form">${field(t('sheet.x.from'), `<select data-tr="from"><option value="auto">${escapeHtml(t('sheet.x.detect'))}</option>${options(LANGS, '', (k) => t(`sheet.x.lang.${k}`, null, k))}</select>`)}
        ${field(t('sheet.x.to'), `<select data-tr="to">${options(LANGS, A.lang() === 'ko' ? 'en' : 'ko', (k) => t(`sheet.x.lang.${k}`, null, k))}</select>`)}</div>
        <textarea data-tr="src" rows="4" readonly>${escapeHtml(text)}</textarea>
        <p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.x.translateHint'))}</span></p>`,
      ok: (dlg) => {
        const from = dlg.querySelector('[data-tr="from"]').value;
        const to = dlg.querySelector('[data-tr="to"]').value;
        // A TRANSLATE formula beside each cell: it fills in when the answer arrives, and stays live.
        const cells = S.cells.map((row) => [...(row ?? [])]);
        const sh = cloneSheet(S.sheet) ?? emptySheet();
        const outCol = s.c1 + 1;
        for (let r = s.r0; r <= s.r1; r++) for (let c = s.c0; c <= s.c1; c++) {
          if (!A.display(r, c)) continue;
          const key = cellKey(r, outCol + (c - s.c0));
          sh.formulas[key] = `=TRANSLATE(${addressOf(r, c)},"${from}","${to}")`;
          while (cells.length <= r) cells.push([]);
        }
        A.apply({ cells: A.recalcCells(cells, sh), sheet: sh }, 'translate');
        return true;
      },
    });
  }
  function protectBookCmd() {
    const b = book();
    const locked = bookLocked(b);
    A.dialog({
      title: t(locked ? 'sheet.x.unprotectBook' : 'sheet.cmd.protectBook'), glyph: 'protectBook', kind: 'protectBook',
      body: `<div class="sx-form">${field(t('sheet.x.password'), '<input type="password" data-pb="pw" autocomplete="new-password" data-dialog-input />')}${locked ? '' : field(t('sheet.x.password2'), '<input type="password" data-pb="pw2" autocomplete="new-password" />')}</div>
        <p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.x.protectBookHint'))}</span></p>`,
      ok: (dlg) => {
        const pw = dlg.querySelector('[data-pb="pw"]').value;
        if (locked) { const next = unprotectBook(b, pw); if (!next) { A.toast(t('sheet.x.badPassword'), 'error'); return false; } setBook(next); A.toast(t('sheet.x.bookUnprotected'), 'success'); return true; }
        if (pw !== dlg.querySelector('[data-pb="pw2"]').value) { A.toast(t('sheet.x.pwMismatch'), 'error'); return false; }
        setBook(protectBook(b, pw));
        A.toast(t('sheet.x.bookProtected'), 'success');
        return true;
      },
    });
  }
  /**
   * Share Workbook (co-authoring through a shared file): the saved file is watched (its path on the desktop, its
   * handle on the web, read by the main window); when someone else saves it, every sheet of theirs is merged into
   * this workbook cell by cell against the version both started from (three-way). Windows of the same browser that
   * share the same file also send each other every edit at once (a broadcast channel named for the file). A cell
   * both changed keeps this copy and counts as a conflict; sheets the other side added come in as new sheets.
   * Saving writes the merged workbook back for the others.
   */
  const shareKey = () => String(S.shareFile ?? (S.path ? S.path.split(/[\\/]/).pop() : '')).toLowerCase();
  function shareCmd() {
    const b = book() ?? {};
    if (b.shared?.on) { setBook({ ...b, shared: { ...b.shared, on: false } }); stopShare(); A.toast(t('sheet.x.shareOff'), 'info'); return; }
    if (!shareKey()) { A.toast(t('sheet.x.shareNeedFile'), 'error'); return; }
    setBook({ ...b, shared: { on: true, user: user() } });
    startShare();
    A.toast(t('sheet.x.shareOn', { file: S.shareFile ?? S.name }), 'success');
  }
  const share = { timer: 0, stamp: null, base: null, bc: null, key: '', tab: Math.random().toString(36).slice(2), busy: false, sendTimer: 0 };
  const snapshot = (pages) => pages.map((p) => ({ name: p.name, cells: (p.cells ?? []).map((r) => [...(r ?? [])]), sheet: cloneSheet(p.sheet ?? null) }));
  function stopShare() {
    clearInterval(share.timer); clearTimeout(share.sendTimer);
    share.timer = 0; share.stamp = null; share.base = null;
    try { share.bc?.close(); } catch { /* closed already */ }
    share.bc = null; share.key = '';
  }
  function startShare() {
    const key = shareKey();
    if (share.timer && share.key === key) return;
    stopShare();
    if (!key) return;
    share.key = key;
    currentPages().then((pages) => { share.base = snapshot(pages); });
    readShared(null).then((r) => { if (r?.stamp) share.stamp = r.stamp; });
    share.timer = setInterval(checkShared, 2000);
    if (typeof BroadcastChannel === 'function') {
      share.bc = new BroadcastChannel(`mychartmaster-share-${key}`);
      share.bc.onmessage = (event) => { const m = event.data; if (m?.tab !== share.tab && Array.isArray(m?.pages)) mergeShared(m.pages, 'tab'); };
    }
  }
  // The main window reads the file: { stamp, pages } when it changed since `stamp`, { stamp } when not.
  const shareWaits = new Map();
  let shareReq = 0;
  function readShared(stamp) {
    const req = ++shareReq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { shareWaits.delete(req); resolve(null); }, 4000);
      shareWaits.set(req, (m) => { clearTimeout(timer); shareWaits.delete(req); resolve(m); });
      A.send({ type: 'share-read', id: S.docId, req, stamp });
    });
  }
  function shareArrived(m) { if (m.id === S.docId) shareWaits.get(m.req)?.(m); }
  /** Every sheet as the workbook has it now (the shown one from this window). */
  async function currentPages() {
    const got = await requestBook();
    const start = got?.active ?? S.sheets?.active ?? 0;
    const pages = got?.pages?.length ? got.pages : localBook().pages;
    return pages.map((p, i) => ({ name: p.name, cells: i === start ? S.cells : p.cells ?? [], sheet: i === start ? S.sheet : p.sheet ?? null, color: p.color, hidden: p.hidden, from: i }));
  }
  async function checkShared() {
    if (!book()?.shared?.on || !shareKey()) { stopShare(); return; }
    if (share.busy) return;
    const r = await readShared(share.stamp);
    if (!r?.stamp) return;
    const changed = share.stamp && (r.stamp[0] !== share.stamp[0] || r.stamp[1] !== share.stamp[1]);
    share.stamp = r.stamp;
    if (changed && Array.isArray(r.pages)) await mergeShared(r.pages, 'file');
  }
  /** Their workbook (every sheet) merged into this one; one undo step. Returns { changed, conflicts, added }. */
  async function mergeShared(theirs, from = 'file') {
    if (share.busy) return null;
    share.busy = true;
    try {
      const mine = await currentPages();
      const result = mergeBook(share.base ?? snapshot(mine), mine, theirs);
      share.base = snapshot(result.pages);
      const start = mine.findIndex((p) => p.from === (S.sheets?.active ?? 0));
      const onlyShown = !result.added && result.pages.every((p, i) => !p.changed || i === start);
      if (result.changed || result.added) {
        if (onlyShown) {
          const p = result.pages[start];
          if (p?.changed) A.apply({ cells: A.recalcCells(p.cells, p.sheet), sheet: p.sheet }, 'shared');
        } else {
          A.send({ type: 'macro-pages', id: S.docId, active: Math.max(0, start), pages: result.pages.map((p) => ({ name: p.name, from: p.from ?? null, cells: p.cells, sheet: p.sheet, ...(p.hidden ? { hidden: true } : {}), ...(p.color ? { color: p.color } : {}) })) });
        }
        A.toast(t('sheet.x.shareMerged', { n: result.changed + result.added, k: result.conflicts }), result.conflicts ? 'info' : 'success');
      }
      S.shareLast = { from, changed: result.changed, conflicts: result.conflicts, added: result.added };
      return S.shareLast;
    } finally { share.busy = false; }
  }
  /** Every sheet three-way: sheets matched by name; one only they have (and the base had not) is added. */
  function mergeBook(base, mine, theirs) {
    const find = (list, name) => list.find((p) => String(p.name).toUpperCase() === String(name).toUpperCase());
    let changed = 0; let conflicts = 0; let added = 0;
    const pages = mine.map((p) => {
      const th = find(theirs, p.name);
      if (!th) return { ...p, changed: false };
      const b = find(base, p.name) ?? { cells: p.cells, sheet: p.sheet };
      const m = threeWay({ cells: b.cells ?? [], sheet: b.sheet }, { cells: p.cells ?? [], sheet: p.sheet }, { cells: th.cells ?? [], sheet: th.sheet });
      changed += m.changed; conflicts += m.conflicts;
      return m.changed ? { ...p, cells: m.cells, sheet: m.sheet, changed: true } : { ...p, changed: false };
    });
    for (const th of theirs) {
      if (find(mine, th.name) || find(base, th.name)) continue;
      pages.push({ name: th.name, from: null, cells: th.cells ?? [], sheet: th.sheet ?? null, changed: true });
      added++;
    }
    return { pages, changed, conflicts, added };
  }
  /** An edit here goes to the other windows sharing the file (not the merges that came from them). */
  function shareEdited(label) {
    if (!share.bc || label === 'shared' || !book()?.shared?.on) return;
    clearTimeout(share.sendTimer);
    share.sendTimer = setTimeout(async () => {
      if (share.busy || !share.bc) return;
      const pages = await currentPages();
      share.base = snapshot(pages);
      share.bc?.postMessage({ tab: share.tab, pages: snapshot(pages) });
    }, 250);
  }
  /** Three-way merge of one sheet: their change wins where this copy left the cell as it was in the base. */
  function threeWay(base, mine, theirs) {
    const out = mine.cells.map((r) => [...(r ?? [])]);
    const sh = cloneSheet(mine.sheet) ?? emptySheet();
    let changed = 0; let conflicts = 0;
    const rows = Math.max(base.cells.length, mine.cells.length, theirs.cells.length);
    const show = (src, r, c) => src.sheet?.formulas?.[cellKey(r, c)] ?? cellText(src.cells[r]?.[c] ?? null);
    for (let r = 0; r < rows; r++) {
      const cols = Math.max(base.cells[r]?.length ?? 0, mine.cells[r]?.length ?? 0, theirs.cells[r]?.length ?? 0);
      for (let c = 0; c < cols; c++) {
        const b = show(base, r, c); const m = show(mine, r, c); const th = show(theirs, r, c);
        if (th === b || th === m) continue;
        if (m !== b) { conflicts++; continue; }
        while (out.length <= r) out.push([]);
        out[r][c] = theirs.cells[r]?.[c] ?? null;
        const f = theirs.sheet?.formulas?.[cellKey(r, c)];
        if (f) sh.formulas[cellKey(r, c)] = f; else delete sh.formulas[cellKey(r, c)];
        changed++;
      }
    }
    return { cells: out, sheet: sh, changed, conflicts };
  }

  // ───────────────────────── Developer › Macros, editor, recorder

  /** The workbook as this window has it: every sheet's cells (the shown one with its extras). */
  function localBook() {
    const names = S.sheets?.names ?? [sheetName()];
    const active = Math.max(0, Math.min(names.length - 1, S.sheets?.active ?? 0));
    return {
      pages: names.map((name, i) => (i === active ? { name, cells: S.cells, sheet: S.sheet } : { name, cells: S.book?.[String(name).toUpperCase()] ?? [], sheet: null })),
      active, selection: { sheet: names[active], box: A.sel(), active: { ...S.active } }, bookName: S.name ?? '', bookPath: S.path ?? null,
    };
  }
  // Every sheet with its extras comes from the main window before a macro runs (this window has only the shown one's).
  const bookWaits = new Map();
  let bookReq = 0;
  function requestBook() {
    const req = ++bookReq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { bookWaits.delete(req); resolve(null); }, 1500);
      bookWaits.set(req, (m) => { clearTimeout(timer); bookWaits.delete(req); resolve(m); });
      A.send({ type: 'macro-book-get', id: S.docId, req });
    });
  }
  function bookArrived(m) { if (m.id === S.docId) bookWaits.get(m.req)?.(m); }

  // MsgBox and InputBox: tests answer through hooks; otherwise the browser's own boxes (a plain message is a toast).
  function msgBox(text, buttons = 0, title = '') {
    const hook = globalThis.__MYCHARTMASTER_MSGBOX__;
    if (typeof hook === 'function') return Number(hook(String(text), buttons, title)) || 1;
    const kind = buttons & 7;
    if (kind === 0 || typeof globalThis.confirm !== 'function') { S.macroMessages?.push(String(text)); return 1; }
    const yes = globalThis.confirm(`${title ? `${title}\n\n` : ''}${text}`);
    return { 1: yes ? 1 : 2, 2: yes ? 4 : 3, 3: yes ? 6 : 7, 4: yes ? 6 : 7, 5: yes ? 4 : 2 }[kind] ?? 1;
  }
  function inputBox(prompt, title = '', def = '') {
    const hook = globalThis.__MYCHARTMASTER_INPUTBOX__;
    if (typeof hook === 'function') return hook(String(prompt), title, def);
    return typeof globalThis.prompt === 'function' ? globalThis.prompt(`${title ? `${title}\n\n` : ''}${prompt}`, def ?? '') : def ?? '';
  }
  const macroLog = (text) => { S.macroLog = [...(S.macroLog ?? []), String(text)].slice(-500); const out = el()?.modal?.querySelector('[data-vb="log"]'); if (out) { out.value = S.macroLog.join('\n'); out.scrollTop = out.scrollHeight; } };

  /**
   * Runs a macro over the whole workbook: `args` (an event's Target as { range }, Cancel as { ref }), `sheet` the
   * sheet block of an event procedure. What it changed comes back: the shown sheet alone as one edit, more (other
   * sheets, sheets added, removed, renamed, hidden, coloured) through the main window as one step.
   */
  async function runMacroNamed(name, { args = [], sheet = null, quietErrors = false } = {}) {
    if (S.macroRunning) return false;
    const src = book()?.macros ?? '';
    S.macroRunning = true;
    S.macroTrusted = S.docId;
    S.macroMessages = [];
    const got = await requestBook();
    const base = got?.pages?.length ? { pages: got.pages, active: got.active ?? 0 } : localBook();
    const start = base.active;
    const names = base.pages.map((p) => p.name);
    const pages = base.pages.map((p, i) => ({ ...p, from: i, cells: i === start ? S.cells : p.cells, sheet: i === start ? S.sheet : p.sheet }));
    const metaOf = (p) => `${p.name}|${p.hidden ? 1 : 0}|${p.color ?? ''}|${p.from}`;
    const before = pages.map(metaOf).join('/');
    const queue = [];
    const env = {
      pages, active: start, selection: { sheet: names[start], box: A.sel(), active: { ...S.active } }, enableEvents: S.macroEvents !== false,
      protectStructure: Boolean(book()?.protect?.structure), bookName: got?.name ?? S.name ?? '', bookPath: got?.path ?? S.path ?? null, readOnly: false,
      ui: {
        message: msgBox, input: inputBox, log: macroLog, userName: user(),
        status: (text) => { if (text) A.toast(String(text), 'info'); },
        save: () => { if (A.commands().saveFile) queue.push('saveFile'); },
        command: (id) => { if (!A.commands()[id] || ['macros', 'vbaEditor', 'recordMacro'].includes(id)) throw new MacroError(`noCommand:${id}`); queue.push(id); },
      },
    };
    const protectBefore = env.protectStructure;
    let error = null;
    try { runMacro(src, name, env, { args, sheet }); } catch (e) { error = e; }
    S.macroEvents = env.enableEvents !== false;
    try {
      const structural = env.structure || env.active !== start || pages.map(metaOf).join('/') !== before || env.protectStructure !== protectBefore;
      const others = pages.some((p) => p.changed && p.from !== start);
      if (!structural && !others) {
        const p = pages.find((x) => x.from === start);
        if (p?.changed) A.apply({ cells: p.cells, sheet: p.sheet }, 'macro');
        if (env.selection?.box && String(env.selection.sheet ?? '').toUpperCase() === String(names[start]).toUpperCase()) { S.macroSelecting = true; A.selectBox(env.selection.box, env.selection.active); S.macroSelecting = false; }
      } else {
        A.send({
          type: 'macro-pages', id: S.docId, active: env.active, protectStructure: env.protectStructure !== protectBefore ? env.protectStructure : undefined, select: env.selection,
          pages: pages.map((p) => ({ name: p.name, from: p.from, cells: p.cells, sheet: p.sheet, ...(p.hidden ? { hidden: true } : {}), ...(p.color ? { color: p.color } : {}) })),
        });
        // The shown sheet comes back from the main window before the commands act on it.
        const until = Date.now() + 1500;
        while ((S.page ?? 0) !== env.active && Date.now() < until) await new Promise((r) => setTimeout(r, 30));
      }
      for (const id of queue) await A.run(id);
      for (const m of S.macroMessages) A.toast(m, 'info');
    } finally {
      S.macroRunning = false;
      S.macroMessages = null;
    }
    if (error) {
      if (!quietErrors || !(error instanceof MacroError)) A.toast(macroErrorMessage(error), 'error');
      return false;
    }
    return true;
  }
  const macroErrorText = (m) => { const [k, arg] = String(m).split(':'); const text = t(`sheet.x.me.${k}`, { name: arg ?? '' }, ''); return text || m; };
  const macroErrorMessage = (error) => (error instanceof MacroError ? t('sheet.x.macroError', { line: error.line || '?', error: error.description ? `${error.description} (${error.number})` : macroErrorText(error.message) }) : String(error?.message ?? error));

  // ── events: the module's Workbook_… and Worksheet_… procedures run when the workbook does those things.
  // A file's macros run on their own only once the user allows it (a dialog), or after running one of them.
  const handlerOf = (event, sheet = sheetName()) => (book()?.macros ? eventHandler(book().macros, event, sheet) : null);
  function trusted(then) {
    if (S.macroTrusted === S.docId) { then(); return; }
    if (S.macroAsking) return;
    S.macroAsking = true;
    A.dialog({
      title: t('sheet.x.enableMacros'), glyph: 'macros', kind: 'enableMacros', okLabel: t('sheet.x.enable'),
      body: `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.enableMacrosText'))}</p>`,
      ok: () => { S.macroTrusted = S.docId; S.macroAsking = false; setTimeout(then, 0); return true; },
      cancel: () => { S.macroAsking = false; S.macroDeclined = S.docId; },
    });
  }
  function fireEvent(event, args = [], { sheet = sheetName(), book: bookEvent = null } = {}) {
    if (S.macroRunning || S.macroEvents === false || S.macroDeclined === S.docId) return false;
    const own = handlerOf(event, sheet);
    const wb = bookEvent ? handlerOf(bookEvent) : null;
    if (!own && !wb) return false;
    trusted(async () => {
      if (own) await runMacroNamed(own.name, { args, sheet: own.sheet });
      if (wb) await runMacroNamed(wb.name, { args: [{ worksheet: sheet }, ...args] });
    });
    return true;
  }
  /** After an edit (not a macro's): Worksheet_Change / Workbook_SheetChange with the changed cells as Target. */
  function afterEdit(beforeCells, beforeSheet, label, afterCells = S.cells, afterSheet = S.sheet) {
    shareEdited(label);
    if (label === 'macro' || S.macroRunning || !book()?.macros) return;
    // The cells the edit wrote (not the column names the table makes up for new columns).
    let box = null;
    const rows = Math.max(beforeCells.length, afterCells.length);
    for (let r = 0; r < rows; r++) {
      const a = beforeCells[r] ?? []; const b = afterCells[r] ?? [];
      for (let c = 0; c < Math.max(a.length, b.length); c++) {
        const key = cellKey(r, c);
        if ((a[c] ?? null) === (b[c] ?? null) && (beforeSheet?.formulas?.[key] ?? null) === (afterSheet?.formulas?.[key] ?? null)) continue;
        if (!box) box = box1(r, c); else box = { r0: Math.min(box.r0, r), c0: Math.min(box.c0, c), r1: Math.max(box.r1, r), c1: Math.max(box.c1, c) };
      }
    }
    if (box) fireEvent('Worksheet_Change', [{ range: { sheet: sheetName(), box } }], { book: 'Workbook_SheetChange' });
  }
  function afterSelect() {
    if (S.macroRunning || S.macroSelecting || !book()?.macros) return;
    clearTimeout(afterSelect.timer);
    afterSelect.timer = setTimeout(() => fireEvent('Worksheet_SelectionChange', [{ range: { sheet: sheetName(), box: A.sel() } }], { book: 'Workbook_SheetSelectionChange' }), 60);
  }
  function afterActivate() { record({ kind: 'sheet', name: sheetName() }); if (book()?.macros) fireEvent('Worksheet_Activate', [], { book: 'Workbook_SheetActivate' }); }
  /** A file just shown: its Workbook_Open (once a file, asking first). */
  function afterOpen(opened) {
    if (opened || !book()?.macros) return;
    const h = handlerOf('Workbook_Open');
    if (!h) return;
    A.send({ type: 'macro-opened', id: S.docId });
    trusted(() => runMacroNamed(h.name));
  }
  /** Before the file is saved: Workbook_BeforeSave(SaveAsUI, Cancel); true when the macro cancelled. */
  async function beforeSave(saveAs = false) {
    const h = handlerOf('Workbook_BeforeSave');
    if (!h || S.macroRunning || S.macroEvents === false || S.macroTrusted !== S.docId) return false;
    const cancel = { value: false };
    await runMacroNamed(h.name, { args: [Boolean(saveAs), { ref: cancel }] });
    return Boolean(cancel.value) && cancel.value !== 'FALSE';
  }
  function macrosDialog() {
    const list = macroNames(book()?.macros ?? '');
    A.dialog({
      title: t('sheet.cmd.macros'), glyph: 'macros', kind: 'macros', wide: true, okLabel: t('sheet.x.run'),
      body: `<div class="sx-sheet-list" role="radiogroup">${list.length ? list.map((m, i) => `<label><input type="radio" name="macro" value="${escapeHtml(m)}" ${i === 0 ? 'checked' : ''} /><span>${icon('macros')}${escapeHtml(m)}</span></label>`).join('') : `<p class="sx-dialog-note">${escapeHtml(t('sheet.x.noMacros'))}</p>`}</div>
        <div class="sx-dialog-row"><button type="button" class="button" data-mc="edit">${icon('edit')}<span>${escapeHtml(t('sheet.x.edit'))}</span></button><button type="button" class="button" data-mc="delete" ${list.length ? '' : 'disabled'}>${icon('trash')}<span>${escapeHtml(t('sheet.x.deleteMacro'))}</span></button><button type="button" class="button" data-mc="new">${icon('plus')}<span>${escapeHtml(t('sheet.x.newMacro'))}</span></button></div>`,
      ok: (dlg) => { const name = dlg.querySelector('input[name="macro"]:checked')?.value; if (name) setTimeout(() => runMacroNamed(name), 0); return true; },
    });
    const box = el().modal;
    const picked = () => box.querySelector('input[name="macro"]:checked')?.value;
    box.querySelector('[data-mc="edit"]').addEventListener('click', () => { A.closeDialog(false); editorDialog(picked()); });
    box.querySelector('[data-mc="new"]').addEventListener('click', () => { const n = list.length + 1; A.closeDialog(false); const b = book() ?? {}; setBook({ ...b, macros: upsertSub(b.macros ?? '', `Sub Macro${n}()\n    \nEnd Sub`) }); editorDialog(`Macro${n}`); });
    box.querySelector('[data-mc="delete"]').addEventListener('click', () => { const name = picked(); if (!name) return; const b = book() ?? {}; setBook({ ...b, macros: removeSub(b.macros ?? '', name) || undefined }); A.closeDialog(false); macrosDialog(); });
  }
  function editorDialog(focusName = null) {
    const src = book()?.macros ?? `Sub Macro1()\n    Range("A1").Value = "Hello"\nEnd Sub\n`;
    A.dialog({
      title: t('sheet.cmd.vbaEditor'), glyph: 'vbaEditor', kind: 'vbaEditor', wide: true, okLabel: t('sheet.x.saveModule'),
      body: `<textarea class="sx-code" data-vb="src" rows="18" spellcheck="false" wrap="off" data-dialog-input>${escapeHtml(src)}</textarea>
        <div class="sx-dialog-row"><button type="button" class="button" data-vb="check">${icon('check')}<span>${escapeHtml(t('sheet.x.compile'))}</span></button><button type="button" class="button" data-vb="run">${icon('macros')}<span>${escapeHtml(t('sheet.x.runSub'))}</span></button><span class="sx-dialog-note" data-vb="status"></span></div>
        <label class="sx-field sx-vb-log"><span>${escapeHtml(t('sheet.x.immediate'))}</span><textarea class="sx-code" data-vb="log" rows="4" readonly spellcheck="false" wrap="off">${escapeHtml((S.macroLog ?? []).join('\n'))}</textarea></label>
        <p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.x.vbaHint'))}</span></p>`,
      ok: (dlg) => {
        const text = dlg.querySelector('[data-vb="src"]').value;
        try { parseModule(text); } catch (error) { dlg.querySelector('[data-vb="status"]').textContent = t('sheet.x.macroError', { line: error.line || '?', error: macroErrorText(error.message) }); return false; }
        const b = book() ?? {};
        setBook({ ...b, macros: text.trim() ? text : undefined });
        A.toast(t('sheet.x.moduleSaved'), 'success');
        return true;
      },
    });
    const box = el().modal;
    const area = box.querySelector('[data-vb="src"]');
    if (focusName) { const i = area.value.search(new RegExp(`Sub\\s+${String(focusName).replace(/[^\wÀ-￿]/g, '')}\\b`, 'i')); if (i >= 0) setTimeout(() => { area.focus(); area.setSelectionRange(i, i); }, 0); }
    area.addEventListener('keydown', (event) => { if (event.key === 'Tab') { event.preventDefault(); area.setRangeText('    ', area.selectionStart, area.selectionEnd, 'end'); } });
    // Run Sub: the procedure the caret is in (saved first, as the editor of a spreadsheet program does).
    box.querySelector('[data-vb="run"]').addEventListener('click', () => {
      const status = box.querySelector('[data-vb="status"]');
      const text = area.value;
      try { parseModule(text); } catch (error) { status.textContent = t('sheet.x.macroError', { line: error.line || '?', error: macroErrorText(error.message) }); return; }
      const upto = text.slice(0, area.selectionStart);
      const subs = [...upto.matchAll(/^\s*(?:Public\s+|Private\s+)?Sub\s+([\wÀ-￿]+)/gim)];
      const name = subs.length ? subs[subs.length - 1][1] : macroNames(text)[0];
      if (!name) { status.textContent = t('sheet.x.noMacros'); return; }
      const b = book() ?? {};
      if ((b.macros ?? '') !== text) setBook({ ...b, macros: text.trim() ? text : undefined }, { quiet: true });
      status.textContent = '';
      runMacroNamed(name).then((ok) => { if (ok) status.textContent = t('sheet.x.ranSub', { name }); });
    });
    box.querySelector('[data-vb="check"]').addEventListener('click', () => {
      const status = box.querySelector('[data-vb="status"]');
      try { status.textContent = t('sheet.x.compiled', { n: procedureCount(area.value) }); } catch (error) { status.textContent = t('sheet.x.macroError', { line: error.line || '?', error: macroErrorText(error.message) }); }
    });
  }
  // The recorder: cell entries, selections and commands while it runs become a Sub.
  function record(step) { if (S.recording) S.recording.steps.push(step); }
  function recordCmd() {
    if (S.recording) {
      const rec = S.recording;
      S.recording = null;
      const b = book() ?? {};
      setBook({ ...b, macros: upsertSub(b.macros ?? '', recordedSub(rec.name, rec.steps, rec.description)) });
      A.toast(t('sheet.x.recorded', { name: rec.name, n: rec.steps.length }), 'success');
      return;
    }
    const n = macroNames(book()?.macros ?? '').length + 1;
    A.dialog({
      title: t('sheet.cmd.recordMacro'), glyph: 'recordMacro', kind: 'record',
      body: `<div class="sx-form">${field(t('sheet.x.macroName'), `<input type="text" data-rc="name" value="Macro${n}" data-dialog-input />`)}${field(t('sheet.x.description'), '<input type="text" data-rc="desc" />')}</div>`,
      ok: (dlg) => {
        const name = dlg.querySelector('[data-rc="name"]').value.trim().replace(/[^\wÀ-￿]/g, '_');
        if (!name) return false;
        S.recording = { name, description: dlg.querySelector('[data-rc="desc"]').value.trim(), steps: [] };
        A.toast(t('sheet.x.recording', { name }), 'info');
        A.updateToolbarState();
        return true;
      },
    });
  }
  const RECORD_SKIP = new Set(['recordMacro', 'macros', 'vbaEditor', 'runMacro', 'undo', 'redo', 'commitEdit', 'cancelEdit', 'reconnect']);
  function onCommand(id) { if (S.recording && !RECORD_SKIP.has(id) && !id.startsWith('text')) record({ kind: 'command', id }); }
  function onEntry(r, c, input) { if (!S.recording) return; record({ kind: 'select', box: box1(r, c) }); record(isFormula(input) ? { kind: 'formula', box: box1(r, c), formula: input } : { kind: 'value', box: box1(r, c), value: A.parseInput(input) }); }

  // ───────────────────────── cells: pictures (IMAGE), check boxes, linked data types

  /** What a cell shows instead of its text, or null. */
  function cellContent(r, c, v, f, w, h) {
    if (f?.check) return `<input type="checkbox" class="sx-cellcheck" data-check="${r},${c}" ${checkState(v) ? 'checked' : ''} tabindex="-1" aria-label="${escapeHtml(addressOf(r, c))}" />`;
    if (isImageValue(v)) {
      const img = imageOf(v);
      if (!img) return null;
      const fit = { 0: 'contain', 1: 'fill', 2: 'none', 3: 'none' }[img.sizing ?? 0] ?? 'contain';
      const size = img.sizing === 3 && img.width ? `width:${img.width * S.zoom}px;height:${(img.height ?? img.width) * S.zoom}px;` : 'width:100%;height:100%;';
      return `<img class="sx-cellimg" src="${escapeHtml(img.src)}" alt="${escapeHtml(img.alt ?? '')}" style="${size}object-fit:${fit}" draggable="false" referrerpolicy="no-referrer" />`;
    }
    if (isTypedValue(v)) {
      const d = typedOf(v);
      return `<span class="sx-typed">${icon({ stock: 'typeStock', currency: 'typeCurrency', geography: 'typeGeo' }[d?.kind] ?? 'dataTypes')}<span>${escapeHtml(d?.label ?? '')}</span></span>`;
    }
    void w; void h;
    return null;
  }
  /** Marks over the cells: tracked changes, compared cells, comment corners. */
  function marksHtml() {
    const out = [];
    const mark = (r, c, cls) => { const b = A.rectOf(box1(r, c)); out.push(`<div class="${cls}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px"></div>`); };
    for (const m of S.trackMarks ?? []) mark(m.r, m.c, 'sx-track');
    for (const m of S.compareMarks ?? []) mark(m.r, m.c, `sx-cmpmark ${m.kind ?? 'changed'}`);
    if (book()?.changes?.on && !S.trackMarks) for (const g of pendingChanges(book(), sheetName())) mark(g.r, g.c, 'sx-track light');
    for (const x of threadList(S.sheet)) { const b = A.rectOf(box1(x.r, x.c)); out.push(`<i class="sx-thread-mark ${x.resolved ? 'resolved' : ''}" style="left:${b.x + b.w - 9}px;top:${b.y}px" title="${escapeHtml(`${x.messages[0]?.author ?? ''}: ${x.messages[0]?.text ?? ''}`)}"></i>`); }
    return out.join('') + overlayHtml();
  }

  // ───────────────────────── the commands

  const sel = () => A.sel();
  const commands = {
    // View
    splitWindow: { icon: 'splitWindow', enabled: has, checked: () => Boolean(S.split), run: () => splitCmd() },
    newWindow: { icon: 'newWindow', enabled: has, checked: () => Boolean(S.view2), run: () => newWindowCmd() },
    arrangeWindows: { icon: 'arrangeWindows', enabled: has, run: () => arrangeCmd() },
    syncScroll: { icon: 'syncScroll', enabled: () => has() && Boolean(S.view2), checked: () => Boolean(S.view2?.sync), run: () => { S.view2.sync = !S.view2.sync; renderView2(); } },
    normalView: { icon: 'normalView', enabled: has, checked: () => !S.viewMode || S.viewMode === 'normal', run: () => setViewMode('normal') },
    pageBreakPreview: { icon: 'pageBreakPreview', enabled: has, checked: () => S.viewMode === 'breaks', run: () => setViewMode('breaks') },
    pageLayoutView: { icon: 'pageLayoutView', enabled: has, checked: () => S.viewMode === 'layout', run: () => setViewMode('layout') },
    customViews: { icon: 'customViews', enabled: has, run: () => customViewsDialog() },
    // Page Layout
    pageSetup: { icon: 'pageSetup', enabled: has, run: () => pageSetupDialog('page') },
    headerFooter: { icon: 'headerFooter', enabled: has, run: () => pageSetupDialog('header') },
    orientPortrait: { icon: 'orientPortrait', enabled: has, checked: () => pageSetupOf(S.sheet).orientation === 'portrait', run: () => setup({ orientation: 'portrait' }) },
    orientLandscape: { icon: 'orientLandscape', enabled: has, checked: () => pageSetupOf(S.sheet).orientation === 'landscape', run: () => setup({ orientation: 'landscape' }) },
    ...Object.fromEntries(Object.keys(MARGIN_PRESETS).map((k) => [`margins${k[0].toUpperCase()}${k.slice(1)}`, { icon: 'margins', enabled: has, checked: () => JSON.stringify(pageSetupOf(S.sheet).margins) === JSON.stringify(MARGIN_PRESETS[k]), run: () => setup({ margins: { ...MARGIN_PRESETS[k] } }) }])),
    fitOnePage: { icon: 'fitOnePage', enabled: has, checked: () => pageSetupOf(S.sheet).fitW === 1 && pageSetupOf(S.sheet).fitH === 1, run: () => { const p = pageSetupOf(S.sheet); setup(p.fitW === 1 && p.fitH === 1 ? { fitW: null, fitH: null } : { fitW: 1, fitH: 1 }); } },
    printGridlines: { icon: 'grid', enabled: has, checked: () => pageSetupOf(S.sheet).gridlines, run: () => setup({ gridlines: !pageSetupOf(S.sheet).gridlines }) },
    printHeadings: { icon: 'printHeadings', enabled: has, checked: () => pageSetupOf(S.sheet).headings, run: () => setup({ headings: !pageSetupOf(S.sheet).headings }) },
    insertPageBreak: { icon: 'insertPageBreak', enabled: () => has() && (S.active.r > 0 || S.active.c > 0), run: () => A.changeSheet(insertPageBreak(S.sheet, S.active, S.active.c === 0 ? 'row' : S.active.r === 0 ? 'col' : 'both'), 'pageBreak') },
    removePageBreak: { icon: 'removePageBreak', enabled: () => has() && Boolean(S.sheet?.pageBreaks), run: () => A.changeSheet(removePageBreak(S.sheet, S.active), 'pageBreak') },
    resetPageBreaks: { icon: 'resetPageBreaks', enabled: () => has() && Boolean(S.sheet?.pageBreaks), run: () => A.changeSheet(resetPageBreaks(S.sheet), 'pageBreak') },
    // Insert
    insertSymbol: { icon: 'insertSymbol', enabled: has, run: () => symbolDialog() },
    insertEquation: { icon: 'insertEquation', enabled: has, run: () => equationDialog() },
    insertCheckbox: { icon: 'insertCheckbox', enabled: has, run: () => checkboxCmd(true) },
    removeCheckbox: { icon: 'removeCheckbox', enabled: () => has() && Object.values(S.sheet?.formats ?? {}).some((f) => f.check), run: () => checkboxCmd(false) },
    controlMenu: { icon: 'controlMenu', enabled: has, run: () => A.openToolMenu('controlMenu', CONTROL_ITEMS) },
    ...Object.fromEntries(CONTROL_KINDS.map((k) => [`control:${k}`, { icon: `ctl${k[0].toUpperCase()}${k.slice(1)}`, enabled: has, run: () => addControl(k) }])),
    controlProperties: { icon: 'controlProperties', enabled: () => { const o = A.objectAt(S.objSel); return Boolean(o) && (CONTROL_KINDS.includes(o.kind) || o.kind === 'chart'); }, run: () => controlDialog() },
    designMode: { icon: 'designMode', enabled: has, checked: () => Boolean(S.designMode), run: () => { S.designMode = !S.designMode; A.drawObjects(); } },
    insertSheetChart: { icon: 'insertSheetChart', enabled: has, run: () => chartObjectCmd() },
    insertSlicer: { icon: 'insertSlicer', enabled: has, run: () => slicerDialog('slicer') },
    insertTimeline: { icon: 'insertTimeline', enabled: has, run: () => slicerDialog('timeline') },
    // Review
    newComment: { icon: 'newComment', key: 'Ctrl+Alt+M', enabled: has, run: () => commentDialog() },
    deleteComment: { icon: 'deleteComment', enabled: () => has() && Boolean(S.sheet?.threads?.[cellKey(S.active.r, S.active.c)]), run: () => A.changeSheet(deleteComment(S.sheet, S.active.r, S.active.c), 'comment') },
    resolveComment: { icon: 'resolveComment', enabled: () => has() && Boolean(S.sheet?.threads?.[cellKey(S.active.r, S.active.c)]), run: () => { const th = S.sheet.threads[cellKey(S.active.r, S.active.c)]; A.changeSheet(resolveThread(S.sheet, S.active.r, S.active.c, !th[0]?.resolved), 'comment'); } },
    prevComment: { icon: 'prevComment', enabled: () => has() && Boolean(S.sheet?.threads), run: () => stepComment(-1) },
    nextComment: { icon: 'nextComment', enabled: () => has() && Boolean(S.sheet?.threads), run: () => stepComment(1) },
    showComments: { icon: 'showComments', enabled: has, checked: () => Boolean(S.showComments), run: () => { S.showComments = !S.showComments; renderCommentsPane(); } },
    notesToComments: { icon: 'notesToComments', enabled: () => has() && Boolean(S.sheet?.notes), run: () => { const s = notesToComments(S.sheet, user()); if (s) A.changeSheet(s, 'comment'); } },
    trackChanges: { icon: 'trackChanges', enabled: has, checked: () => Boolean(book()?.changes?.on), run: () => trackCmd() },
    acceptChanges: { icon: 'acceptChanges', enabled: () => has() && Boolean(book()?.changes?.log?.length), run: () => changesDialog() },
    compareSheets: { icon: 'compareSheets', enabled: has, run: () => compareDialog() },
    checkAccessibility: { icon: 'checkAccessibility', enabled: has, run: () => accessibilityDialog() },
    translate: { icon: 'translate', enabled: has, run: () => translateDialog() },
    protectBook: { icon: 'protectBook', enabled: has, checked: () => bookLocked(book()), run: () => protectBookCmd() },
    shareWorkbook: { icon: 'shareWorkbook', enabled: has, checked: () => Boolean(book()?.shared?.on), run: () => shareCmd() },
    // Developer
    macros: { icon: 'macros', key: 'Alt+F8', enabled: has, run: () => macrosDialog() },
    vbaEditor: { icon: 'vbaEditor', key: 'Alt+F11', enabled: has, run: () => editorDialog() },
    recordMacro: { icon: 'recordMacro', enabled: has, checked: () => Boolean(S.recording), run: () => recordCmd() },
  };
  const CONTROL_ITEMS = CONTROL_KINDS.map((k) => `control:${k}`);
  const MARGIN_ITEMS = Object.keys(MARGIN_PRESETS).map((k) => `margins${k[0].toUpperCase()}${k.slice(1)}`);
  const menus = {
    view: ['-', 'normalView', 'pageBreakPreview', 'pageLayoutView', 'customViews', '-', 'newWindow', 'arrangeWindows', 'syncScroll', 'splitWindow'],
    insert: ['-', 'insertSheetChart', 'insertSlicer', 'insertTimeline', 'controlMenu', 'insertCheckbox', 'removeCheckbox', '-', 'insertEquation', 'insertSymbol'],
    review: ['-', 'newComment', 'deleteComment', 'resolveComment', 'prevComment', 'nextComment', 'showComments', 'notesToComments', '-', 'trackChanges', 'acceptChanges', 'compareSheets', '-', 'checkAccessibility', 'translate', '-', 'protectBook', 'shareWorkbook'],
    pageLayout: ['pageSetup', 'orientPortrait', 'orientLandscape', ...MARGIN_ITEMS, 'fitOnePage', '-', 'setPrintArea', 'clearPrintArea', 'printTitles', 'headerFooter', '-', 'insertPageBreak', 'removePageBreak', 'resetPageBreaks', '-', 'printGridlines', 'printHeadings', '-', 'pageBreakPreview', 'pageLayoutView', 'normalView'],
    developer: ['macros', 'recordMacro', 'vbaEditor', '-', 'controlMenu', 'controlProperties', 'designMode'],
  };
  const drops = { controlMenu: CONTROL_ITEMS };
  const objectItems = ['controlProperties', 'designMode'];

  return {
    commands, menus, drops, objectItems, book, setBook, trackEdit, splitWheel, renderView2, overlayHtml, marksHtml, printSetup, cellContent, objectBody, controlPointer, controlChange,
    slicersHtml, slicerClick, slicerDrag, toggleCellCheck, onCommand, onEntry, renderCommentsPane, runMacroNamed, localBook, bookArrived, shareArrived, mergeShared, mergeBook, shareEdited, afterEdit, afterSelect, afterActivate, afterOpen, beforeSave, startShare, stopShare, threeWay, insertText, pagesOf,
  };
}
