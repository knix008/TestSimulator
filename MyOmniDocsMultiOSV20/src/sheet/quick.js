// Quick Analysis, recommended charts and pivot tables, the performance check and merging copies of a workbook.
// The core reads the data and makes the ops (crates/sheetcore/src/recommend.rs, bookcheck.rs); this file shows the
// choices, previews one on the sheet while the pointer is over it (a scratch copy: no undo step) and applies the one
// chosen as one step.

import { openDialog, confirmDialog } from '../ui/dialog.js';
import { bodyDialog } from '../office/common.js';
import { chartSvg } from '../office/chart.js';
import { chxIconOf, chxKindLabel } from './chx.js';
import { SheetEditor } from './sheeteditor.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

// ───────────────────────── previews on the sheet

const previews = new WeakMap();

/** Shows the sheet as `ops` would leave it (nothing changes in the workbook). */
export async function showPreview(app, e, ops) {
  const st = previews.get(e) ?? { seq: 0, saved: null };
  previews.set(e, st);
  const seq = ++st.seq;
  let res;
  try { res = await app.core('sheet.previewOps', { id: e.id, sheet: e.sheetIndex, ops }); } catch { return false; }
  if (seq !== st.seq || !res?.sheet) return false;
  if (!st.saved) st.saved = { si: e.sheetIndex, sheet: e.book.sheets[e.sheetIndex], cells: e.cells[e.sheetIndex], styles: e.book.styles };
  const { si } = st.saved;
  e.book.sheets[si] = res.sheet;
  e.cells[si] = e.indexCells(res.sheet.cells);
  e.book.styles = res.styles;
  e.geos[si] = undefined;
  e.previewing = true;
  e.draw(); e.placeObjects();
  return true;
}

/** Puts the sheet back as it is. */
export function endPreview(e) {
  const st = previews.get(e);
  if (!st) return;
  st.seq += 1;
  if (!st.saved) return;
  const { si, sheet, cells, styles } = st.saved;
  e.book.sheets[si] = sheet;
  e.cells[si] = cells;
  e.book.styles = styles;
  e.geos[si] = undefined;
  st.saved = null;
  e.previewing = false;
  e.draw(); e.placeObjects();
}

// ───────────────────────── the button at the corner of the selection

let pressQuick = null;
const hasData = (e, range) => {
  const key = `${e.version ?? 0}|${e.sheetIndex}|${range.r1},${range.c1},${range.r2},${range.c2}`;
  if (e.qaData?.key === key) return e.qaData.has;
  let has = false;
  for (const cell of e.cells[e.sheetIndex]?.values() ?? []) if (cell.r >= range.r1 && cell.r <= range.r2 && cell.c >= range.c1 && cell.c <= range.c2 && cell.d !== undefined && cell.d !== '') { has = true; break; }
  e.qaData = { key, has };
  return has;
};
function placeQuickButton(e) {
  let b = e.body?.querySelector('.qa-corner');
  const ranges = e.sel.ranges;
  const r = ranges[0];
  let show = Boolean(pressQuick) && e.mode === 'ready' && !e.chartSheet && !e.previewing && !e.selectedObject && ranges.length === 1 && (r.r2 > r.r1 || r.c2 > r.c1) && hasData(e, r);
  let x = 0; let y = 0;
  if (show) {
    const box = e.boxOf(r);
    x = box.x + box.w; y = box.y + box.h;
    show = x > e.hw + 8 && y > e.hh + 8 && x < e.viewW - 4 && y < e.viewH - 4;
  }
  if (!show) { if (b) b.hidden = true; return; }
  if (!b) {
    b = document.createElement('button');
    b.type = 'button';
    b.className = 'qa-corner';
    b.innerHTML = icon('shQuickAnalysis');
    b.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    b.addEventListener('click', (ev) => { ev.stopPropagation(); pressQuick?.(b); });
    e.body.append(b);
  }
  b.title = `${t('sheet.qa.quickAnalysis')} (Ctrl+Q)`;
  b.setAttribute('aria-label', t('sheet.qa.quickAnalysis'));
  b.hidden = false;
  b.style.left = `${e.fromLeft(x + 2, 24)}px`;
  b.style.top = `${y + 2}px`;
}
SheetEditor.hooks.over.push((e) => placeQuickButton(e));

// ───────────────────────── names

const FORMAT_ICONS = { dataBar: 'shDataBar', colorScale: 'shColorScale', iconSet: 'shCfIcons', greater: 'shQaGreater', top10: 'shQaTop10', duplicate: 'shDedupe', unique: 'shQaUnique', clear: 'shQaClear' };
const TOTAL_ICONS = { sum: 'shSum', average: 'shAverage', count: 'shCount', percent: 'shQaPercent', running: 'shQaRunning' };
const SPARK_ICONS = { line: 'shSparkLine', column: 'shSparkColumn', winLoss: 'shSparkWinLoss' };
const TABS = [['formatting', 'shConditional'], ['charts', 'chartIcon'], ['totals', 'shSum'], ['tables', 'table'], ['sparklines', 'shSparkLine']];

/** "Sum of Qty by Region" */
export const pivotTitle = (p) => t(p.cols ? 'sheet.qa.pv.titleCols' : 'sheet.qa.pv.title', { fn: t(`sheet.qa.fn.${p.func}`), field: p.field, by: p.rows, cols: p.cols ?? '' });
const previewTable = (rows) => `<table class="qa-pv-table"><tbody>${(rows ?? []).map((row, i) => `<tr class="${i < 1 ? 'head' : ''}">${row.map((x) => `<td>${escapeHtml(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const thumb = (drawn, w, h) => chartSvg({ ...drawn, kind: drawn.type, title: '', legend: w > 200 ? drawn.legend : 'none' }, w, h, { background: '#fff' });

export function quickPart({ app, ed, S, has, C }) {
  const newChartId = () => `c${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  const chartOps = (c) => { const id = newChartId(); return [{ op: 'chart', sheet: S(), id, chart: { ...c.chart, id } }]; };
  const pivotOps = (p) => [{ op: 'addSheet', at: S() + 1 }, { op: 'pivot', sheet: S() + 1, id: '', pivot: p.pivot }];

  async function recommend() {
    const e = ed();
    const rec = await app.core('sheet.recommend', { id: e.id, sheet: S(), range: e.range });
    if (!rec?.columns?.some((c) => c.kind !== 'empty')) { app.notify('info', t('sheet.qa.empty')); return null; }
    return rec;
  }

  /** Applies a choice; totals over cells that hold something ask first. */
  async function choose(e, item) {
    endPreview(e);
    if (item.run) { await item.run(); return; }
    if (item.blocked && (await confirmDialog({ title: t('sheet.qa.quickAnalysis'), message: t('sheet.qa.replace'), icon: 'warning' })) !== 'yes') return;
    const before = e.book.sheets.length;
    if (await e.apply(item.label, item.ops) && item.pivot && e.book.sheets.length > before) { e.showSheet(S() + 1); e.select(2, 0); }
  }

  // ── Quick Analysis

  function choices(rec) {
    const fmt = rec.formatting.map((f) => ({ id: f.id, label: t(`sheet.qa.fmt.${f.id}`), glyph: FORMAT_ICONS[f.id] ?? 'shConditional', tip: t(`sheet.qa.fmtTip.${f.id}`, { n: f.value ?? '' }), ops: f.ops }));
    const charts = rec.charts.slice(0, 5).map((c) => ({ id: c.kind, label: chxKindLabel(c.kind), glyph: chxIconOf(c.kind), tip: t(`sheet.qa.why.${c.reason}`), ops: chartOps(c) }));
    if (rec.charts.length) charts.push({ id: 'more', label: t('sheet.qa.moreCharts'), glyph: 'shRecCharts', tip: t('sheet.qa.recCharts'), run: () => recommendedCharts() });
    const totals = rec.totals.map((x) => ({ id: x.id, label: `${t(`sheet.qa.total.${x.func}`)}`, glyph: x.where === 'right' ? 'shQaSumRight' : TOTAL_ICONS[x.func], tip: t(`sheet.qa.totalTip.${x.where}`, { what: t(`sheet.qa.total.${x.func}`) }), ops: x.ops, blocked: x.blocked, group: x.where }));
    const tables = rec.tables.map((x) => ({ id: x.id, label: t('sheet.qa.table'), glyph: 'table', tip: t('sheet.qa.tableTip'), ops: x.ops }));
    for (const p of rec.pivots.slice(0, 3)) tables.push({ id: p.id, label: pivotTitle(p), glyph: 'shPivot', tip: t('sheet.qa.pivotTip'), ops: pivotOps(p), pivot: p, preview: false });
    if (rec.pivots.length) tables.push({ id: 'morePivots', label: t('sheet.qa.morePivots'), glyph: 'shRecPivots', tip: t('sheet.qa.recPivots'), run: () => recommendedPivots() });
    const sparks = rec.sparklines.map((x) => ({ id: x.id, label: t(`sheet.qa.spark.${x.id}`), glyph: SPARK_ICONS[x.id], tip: t('sheet.qa.sparkTip'), ops: x.ops }));
    return { formatting: fmt, charts, totals, tables, sparklines: sparks };
  }

  async function quickAnalysis(anchor) {
    const e = ed();
    const rec = await recommend();
    if (!rec) return;
    const all = choices(rec);
    let tab = TABS.find(([k]) => all[k].length)?.[0] ?? 'formatting';
    const itemsHtml = () => {
      const list = all[tab];
      if (!list.length) return `<p class="qa-none">${escapeHtml(t('sheet.qa.none'))}</p>`;
      return list.map((x, i) => `<button type="button" class="qa-item" data-qa-item="${i}" title="${escapeHtml(x.label)}" aria-label="${escapeHtml(x.label)}">${icon(x.glyph)}<span>${escapeHtml(x.label)}</span></button>`).join('');
    };
    const body = `<div class="qa-pop">
      <div class="qa-tabs" role="tablist">${TABS.map(([k, glyph]) => `<button type="button" role="tab" class="qa-tab" data-qa-tab="${k}" title="${escapeHtml(t(`sheet.qa.tab.${k}`))}">${icon(glyph)}<span>${escapeHtml(t(`sheet.qa.tab.${k}`))}</span></button>`).join('')}</div>
      <div class="qa-items" role="list"></div>
      <div class="qa-note"></div></div>`;
    const sel = e.boxOf(e.range);
    const done = openDialog({
      id: 'quickAnalysis', title: t('sheet.qa.quickAnalysis'), icon: 'shQuickAnalysis', width: 480, body, buttons: [], modeless: true, className: 'qa-dialog',
      onMount: (box, close) => {
        const items = box.querySelector('.qa-items');
        const note = box.querySelector('.qa-note');
        const draw = () => {
          items.innerHTML = itemsHtml();
          box.querySelectorAll('[data-qa-tab]').forEach((b) => { b.classList.toggle('active', b.dataset.qaTab === tab); b.setAttribute('aria-selected', String(b.dataset.qaTab === tab)); });
          note.textContent = t(`sheet.qa.tabTip.${tab}`);
        };
        draw();
        box.addEventListener('click', async (ev) => {
          const tb = ev.target.closest('[data-qa-tab]');
          if (tb) { endPreview(e); tab = tb.dataset.qaTab; draw(); return; }
          const it = ev.target.closest('[data-qa-item]');
          if (!it) return;
          const item = all[tab][Number(it.dataset.qaItem)];
          close('cancel');
          await choose(e, item);
        });
        // The pointer over a choice: the sheet shows it; leaving the choices: as it was.
        items.addEventListener('pointerover', (ev) => {
          const it = ev.target.closest('[data-qa-item]');
          if (!it) return;
          const item = all[tab][Number(it.dataset.qaItem)];
          note.innerHTML = item.pivot ? `${escapeHtml(item.tip)}${previewTable(item.pivot.preview)}` : escapeHtml(item.tip);
          if (item.ops && item.preview !== false) showPreview(app, e, item.ops); else endPreview(e);
        });
        items.addEventListener('focusin', (ev) => ev.target.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
        items.addEventListener('pointerleave', () => endPreview(e));
        // Beside the selection, inside the window.
        const near = anchor?.getBoundingClientRect?.() ?? (() => { const s = e.scroller.getBoundingClientRect(); return { left: s.left + e.fromLeft(sel.x + sel.w, 0), bottom: s.top + sel.y + sel.h }; })();
        requestAnimationFrame(() => {
          const w = box.offsetWidth; const h = box.offsetHeight;
          box.style.position = 'fixed'; box.style.margin = '0';
          box.style.left = `${Math.max(4, Math.min(innerWidth - w - 4, near.left))}px`;
          box.style.top = `${Math.max(4, Math.min(innerHeight - h - 4, (near.bottom ?? near.top) + 4))}px`;
        });
      },
    });
    await done;
    endPreview(e);
  }
  pressQuick = (anchor) => app.run('sh.quickAnalysis', anchor);

  // ── Recommended charts

  async function recommendedCharts() {
    const e = ed();
    const rec = await recommend();
    if (!rec) return;
    if (!rec.charts.length) { app.notify('info', t('sheet.qa.noCharts')); return; }
    let at = 0;
    const show = (box) => {
      const c = rec.charts[at];
      box.querySelectorAll('[data-rec]').forEach((b) => b.classList.toggle('active', Number(b.dataset.rec) === at));
      box.querySelector('.qa-rec-big').innerHTML = thumb(c.drawn, 380, 230);
      box.querySelector('.qa-rec-name').textContent = chxKindLabel(c.kind);
      box.querySelector('.qa-rec-why').textContent = t(`sheet.qa.why.${c.reason}`);
    };
    const v = await bodyDialog({
      title: t('sheet.qa.recCharts'), glyph: 'shRecCharts', width: 680, ok: t('sheet.qa.insert'),
      body: `<div class="qa-rec"><div class="qa-rec-list">${rec.charts.map((c, i) => `<button type="button" class="qa-rec-item" data-rec="${i}" title="${escapeHtml(chxKindLabel(c.kind))}" aria-label="${escapeHtml(chxKindLabel(c.kind))}">${thumb(c.drawn, 150, 90)}<span>${icon(chxIconOf(c.kind))}${escapeHtml(chxKindLabel(c.kind))}</span></button>`).join('')}</div>
        <div class="qa-rec-view"><h4 class="dialog-section qa-rec-head">${icon('chartIcon')}<span class="qa-rec-name"></span></h4><div class="qa-rec-big"></div><p class="qa-rec-why"></p>
        <div class="insp-buttons"><button type="button" class="insp-cmd insp-button" data-rec-all title="${escapeHtml(t('sheet.qa.allCharts'))}">${icon('chartIcon')}<span>${escapeHtml(t('sheet.qa.allCharts'))}</span></button></div></div></div>`,
      onMount: (box) => {
        show(box);
        box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-rec]');
          if (b) { at = Number(b.dataset.rec); show(box); }
          if (ev.target.closest('[data-rec-all]')) { box.querySelector('[data-dialog-button="cancel"]').click(); setTimeout(() => app.run('sh.chart'), 0); }
        });
        box.addEventListener('dblclick', (ev) => { if (ev.target.closest('[data-rec]')) box.querySelector('[data-dialog-button="ok"]').click(); });
      },
      read: () => at,
    });
    if (v === null) return;
    const ops = chartOps(rec.charts[v]);
    if (await e.apply('chart', ops)) e.selectObject?.({ kind: 'chart', id: ops[0].id });
  }

  // ── Recommended pivot tables

  async function recommendedPivots() {
    const e = ed();
    const rec = await recommend();
    if (!rec) return;
    if (!rec.pivots.length) { app.notify('info', t(rec.header ? 'sheet.qa.noPivots' : 'sheet.qa.noHeader')); return; }
    let at = 0;
    const show = (box) => {
      box.querySelectorAll('[data-rpv]').forEach((b) => b.classList.toggle('active', Number(b.dataset.rpv) === at));
      box.querySelector('.qa-rec-name').textContent = pivotTitle(rec.pivots[at]);
      box.querySelector('.qa-rec-big').innerHTML = previewTable(rec.pivots[at].preview);
    };
    const v = await bodyDialog({
      title: t('sheet.qa.recPivots'), glyph: 'shRecPivots', width: 680, ok: t('sheet.qa.insert'),
      body: `<div class="qa-rec"><div class="qa-rec-list qa-pv-list">${rec.pivots.map((p, i) => `<button type="button" class="qa-rec-item qa-pv-item" data-rpv="${i}" title="${escapeHtml(pivotTitle(p))}">${icon('shPivot')}<span>${escapeHtml(pivotTitle(p))}</span></button>`).join('')}</div>
        <div class="qa-rec-view"><h4 class="dialog-section qa-rec-head">${icon('shPivot')}<span class="qa-rec-name"></span></h4><div class="qa-rec-big qa-pv-big"></div><p class="qa-rec-why">${escapeHtml(t('sheet.qa.pivotNewSheet'))}</p>
        <div class="insp-buttons"><button type="button" class="insp-cmd insp-button" data-rpv-blank title="${escapeHtml(t('sheet.qa.blankPivot'))}">${icon('shPivotEdit')}<span>${escapeHtml(t('sheet.qa.blankPivot'))}</span></button></div></div></div>`,
      onMount: (box) => {
        show(box);
        box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-rpv]');
          if (b) { at = Number(b.dataset.rpv); show(box); }
          if (ev.target.closest('[data-rpv-blank]')) { box.querySelector('[data-dialog-button="cancel"]').click(); setTimeout(() => app.run('sh.pivot'), 0); }
        });
        box.addEventListener('dblclick', (ev) => { if (ev.target.closest('[data-rpv]')) box.querySelector('[data-dialog-button="ok"]').click(); });
      },
      read: () => at,
    });
    if (v === null) return;
    await choose(e, { label: 'pivot', ops: pivotOps(rec.pivots[v]), pivot: rec.pivots[v] });
  }

  // ── Check performance

  async function checkPerformance() {
    const e = ed();
    const report = await app.core('sheet.excessFormats', { id: e.id });
    if (!report.total) { app.notify('success', t('sheet.qa.perf.clean')); return; }
    const parts = (s) => [['cells', s.cells], ['rows', s.rows], ['cols', s.cols], ['rules', s.rules], ['validations', s.validations]].filter(([, n]) => n).map(([k, n]) => t(`sheet.qa.perf.${k}`, { n: n.toLocaleString() })).join(' · ');
    const rows = report.sheets.filter((s) => s.total).map((s) => `<div class="qa-perf-row" data-perf-sheet="${s.sheet}">
      <span class="qa-perf-name">${icon('pagesPanel')}<b>${escapeHtml(s.name)}</b></span>
      <span class="qa-perf-what">${escapeHtml(parts(s))}<small>${escapeHtml(t('sheet.qa.perf.used', { used: s.used ?? '—', reach: s.reach ?? '—' }))}</small></span>
      <button type="button" class="insp-cmd insp-button" data-perf-clean="${s.sheet}" title="${escapeHtml(t('sheet.qa.perf.cleanSheet'))}">${icon('shQaClear')}<span>${escapeHtml(t('sheet.qa.perf.cleanSheet'))}</span></button></div>`).join('');
    const cleanOne = async (box, i) => {
      if (await e.apply('cleanExcess', [{ op: 'cleanExcess', sheet: i }])) box.querySelector(`[data-perf-sheet="${i}"]`)?.remove();
      if (!box.querySelector('[data-perf-sheet]')) box.querySelector('[data-dialog-button="cancel"]').click();
    };
    const v = await bodyDialog({
      title: t('sheet.qa.checkPerformance'), glyph: 'shCheckPerf', width: 620, ok: t('sheet.qa.perf.cleanAll'),
      body: `<p class="dialog-note">${escapeHtml(t('sheet.qa.perf.note'))}</p><div class="qa-perf">${rows}</div>`,
      onMount: (box) => box.addEventListener('click', (ev) => { const b = ev.target.closest('[data-perf-clean]'); if (b) cleanOne(box, Number(b.dataset.perfClean)); }),
      read: () => true,
    });
    if (!v) return;
    if (await e.apply('cleanExcess', [{ op: 'cleanExcess' }])) app.notify('success', t('sheet.qa.perf.done'));
  }

  // ── Compare and merge copies

  async function mergeWorkbooks() {
    const e = ed();
    const files = await app.chooseFiles(['xlsx', 'xlsm', 'xlsb', 'xls', 'ods', 'fods', 'json']);
    for (const file of files ?? []) {
      let m;
      try { m = await app.core('sheet.mergeCopy', { id: e.id, data: file.data, name: file.name }); } catch (error) { app.notify('error', String(error?.message ?? error)); continue; }
      if (!m.items.length) { app.notify('info', t('sheet.qa.merge.same', { name: file.name })); continue; }
      const shown = m.items.slice(0, 2000);
      const text = (s) => escapeHtml(s === null || s === undefined || s === '' ? '—' : s);
      const rows = shown.map((x, i) => `<tr class="${x.conflict ? 'conflict' : ''}"><td><input type="checkbox" data-mg="${i}" ${x.conflict ? '' : 'checked'} aria-label="${escapeHtml(t('sheet.qa.merge.take'))}"/></td>
        <td>${escapeHtml(`${x.sheetName}!${x.cell}`)}</td><td>${text(x.mine)}</td><td>${text(x.theirs)}</td>${m.from === 'changes' ? `<td>${text(x.base)}</td><td>${text(x.author)}</td>` : ''}<td>${x.conflict ? `<span class="qa-badge">${escapeHtml(t('sheet.qa.merge.conflict'))}</span>` : ''}</td></tr>`).join('');
      const conflicts = m.items.filter((x) => x.conflict).length;
      const chosen = await bodyDialog({
        title: t('sheet.qa.merge.title', { name: file.name }), glyph: 'shMergeBooks', width: 720, ok: t('sheet.qa.merge.go'),
        body: `<p class="dialog-note">${escapeHtml(t(m.from === 'changes' ? 'sheet.qa.merge.fromChanges' : 'sheet.qa.merge.fromCells', { n: m.count, k: conflicts }))}</p>
          <div class="insp-buttons qa-merge-all"><button type="button" class="insp-cmd insp-button" data-mg-all="1" title="${escapeHtml(t('sheet.qa.merge.allTheirs'))}">${icon('importFile')}<span>${escapeHtml(t('sheet.qa.merge.allTheirs'))}</span></button><button type="button" class="insp-cmd insp-button" data-mg-all="0" title="${escapeHtml(t('sheet.qa.merge.allMine'))}">${icon('shQaClear')}<span>${escapeHtml(t('sheet.qa.merge.allMine'))}</span></button></div>
          <div class="qa-merge"><table><thead><tr><th></th><th>${escapeHtml(t('sheet.cell'))}</th><th>${escapeHtml(t('sheet.qa.merge.mine'))}</th><th>${escapeHtml(t('sheet.qa.merge.theirs'))}</th>${m.from === 'changes' ? `<th>${escapeHtml(t('sheet.qa.merge.base'))}</th><th>${escapeHtml(t('sheet.qa.merge.author'))}</th>` : ''}<th></th></tr></thead><tbody>${rows}</tbody></table></div>`,
        onMount: (box) => box.addEventListener('click', (ev) => { const b = ev.target.closest('[data-mg-all]'); if (b) box.querySelectorAll('[data-mg]').forEach((x) => { x.checked = b.dataset.mgAll === '1'; }); }),
        read: (box) => [...[...box.querySelectorAll('[data-mg]')].filter((x) => x.checked).map((x) => shown[Number(x.dataset.mg)]), ...m.items.slice(2000).filter((x) => !x.conflict)],
      });
      if (!chosen) return;
      if (!chosen.length) continue;
      if (await e.apply('mergeCopy', chosen.map((x) => ({ op: 'set', sheet: x.sheet, r: x.r, c: x.c, input: x.theirs ?? '' })))) app.notify('success', t('sheet.qa.merge.done', { n: chosen.length, name: file.name }));
    }
  }

  const several = () => has() && ed().sel.ranges.length === 1 && !ed().chartSheet;
  const commands = {
    'sh.quickAnalysis': C('sheet.qa.quickAnalysis', 'shQuickAnalysis', (anchor) => quickAnalysis(anchor), { key: 'Ctrl+Q', enabled: several }),
    'sh.recommendedCharts': C('sheet.qa.recCharts', 'shRecCharts', () => recommendedCharts(), { enabled: several }),
    'sh.recommendedPivots': C('sheet.qa.recPivots', 'shRecPivots', () => recommendedPivots(), { enabled: several }),
    'sh.checkPerformance': C('sheet.qa.checkPerformance', 'shCheckPerf', () => checkPerformance()),
    'sh.mergeWorkbooks': C('sheet.qa.mergeWorkbooks', 'shMergeBooks', () => mergeWorkbooks()),
  };

  /** Adds this part's items to the menus { key: items }. */
  const extendMenus = (m, menuItems) => {
    const out = { ...m };
    if (out.insert) out.insert = [...out.insert, 'sep', ...menuItems(['sh.recommendedPivots', 'sh.recommendedCharts', 'sh.quickAnalysis'])];
    if (out.data) out.data = [...out.data, 'sep', ...menuItems(['sh.quickAnalysis'])];
    if (out.review) out.review = [...out.review, 'sep', ...menuItems(['sh.checkPerformance', 'sh.mergeWorkbooks'])];
    return out;
  };
  const cellMenuItems = (e) => {
    const r = e.sel.ranges[0];
    return e.sel.ranges.length === 1 && (r.r2 > r.r1 || r.c2 > r.c1) ? app.menuItems(['sep', 'sh.quickAnalysis']) : [];
  };
  return { commands, extendMenus, cellMenuItems };
}
