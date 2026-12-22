// Formatted tables and slicers: the commands, the Table Design panel, how a table is painted under the
// cells (bands, header, total row, filter buttons) and the slicer objects floating over the sheet.
// The core (crates/sheetcore/src/tables.rs) keeps the tables; this file only shows and asks.

import { rangeName, parseRange } from './refs.js';
import { section, row, text, select, toggle, buttons, empty } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { showMenu } from '../ui/menu.js';
import { t, getLanguage } from '../i18n.js';
import { customCellLook } from './calcx.js';

export const TOTAL_FUNCS = ['none', 'sum', 'average', 'count', 'countNums', 'max', 'min', 'stdDev', 'var'];
export const SLICER_STYLES = ['SlicerStyleLight1', 'SlicerStyleLight2', 'SlicerStyleLight3', 'SlicerStyleLight4', 'SlicerStyleLight5', 'SlicerStyleLight6', 'SlicerStyleDark1', 'SlicerStyleDark2', 'SlicerStyleDark3', 'SlicerStyleDark4', 'SlicerStyleDark5', 'SlicerStyleDark6'];
export const TIMELINE_STYLES = SLICER_STYLES.map((s) => `Time${s}`);
const TIMELINE_LEVELS = [['years', 'shTimelineYears'], ['quarters', 'shTimelineQuarters'], ['months', 'shTimelineMonths'], ['days', 'shTimelineDays']];
const SLICER_ACCENTS = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'];

const inside = (rg, r, c) => r >= rg.r1 && r <= rg.r2 && c >= rg.c1 && c <= rg.c2;

/** The table covering (r, c) on a sheet. */
export function tableAt(sheet, r, c) {
  return (sheet?.tables ?? []).find((x) => inside(x.range, r, c)) ?? null;
}

/** The data rows of a table (null when it has none). */
export function tableData(tb) {
  const r1 = tb.range.r1 + (tb.header ? 1 : 0);
  const r2 = tb.range.r2 - (tb.totals ? 1 : 0);
  return r2 >= r1 ? { r1, c1: tb.range.c1, r2, c2: tb.range.c2 } : null;
}

/** What a table style gives cell (r, c): its fill, text colour and weight (cell formats win over it). */
export function tableCellLook(tb, r, c) {
  const l = tb.look ?? {};
  // A style the user made: its parts, painted in order.
  if (l.elements) return customCellLook(tb, l.elements, r, c);
  if (tb.header && r === tb.range.r1) return { fill: l.headerFill, color: l.headerColor, bold: true };
  if (tb.totals && r === tb.range.r2) return { fill: l.totalFill, color: l.bodyColor, bold: true };
  const d = tableData(tb);
  if (!d) return { fill: null, color: null, bold: false };
  const emph = (tb.firstCol && c === tb.range.c1) || (tb.lastCol && c === tb.range.c2);
  const ri = r - d.r1; const ci = c - tb.range.c1;
  let fill = null;
  if (emph && l.emphasisFill) fill = l.emphasisFill;
  else if (tb.bandedRows && ri % 2 === 0 && l.band) fill = l.band;
  else if (tb.bandedRows && ri % 2 === 1 && l.band2) fill = l.band2;
  else if (tb.bandedCols && ci % 2 === 0) fill = l.colBand ?? l.band ?? null;
  return { fill, color: l.bodyColor, bold: emph };
}

/** The table's text colour and weight at (r, c) (for the cell's text). */
export function tableTextAt(sheet, r, c) {
  const tb = tableAt(sheet, r, c);
  return tb ? tableCellLook(tb, r, c) : null;
}

/** Fills under the cells: called before the cells' own fills are painted. */
export function paintTableFills(ed, ctx, first, last, at) {
  const g = ed.geo;
  for (const tb of ed.sheet.tables ?? []) {
    const rg = tb.range;
    if (rg.r2 < first.r || rg.r1 > last.r || rg.c2 < first.c || rg.c1 > last.c) continue;
    for (let r = Math.max(first.r, rg.r1); r <= Math.min(last.r, rg.r2); r += 1) {
      const h = g.h(r);
      if (!h) continue;
      for (let c = Math.max(first.c, rg.c1); c <= Math.min(last.c, rg.c2); c += 1) {
        const { fill } = tableCellLook(tb, r, c);
        if (!fill) continue;
        const p = at(g.x(c), g.y(r));
        ctx.fillStyle = fill;
        ctx.fillRect(p.x, p.y, g.w(c), h);
      }
    }
  }
}

/** Lines (outline, header and total rule) and the filter buttons: called after the cells' borders. */
export function paintTableLines(ed, ctx, colors, first, last, at) {
  const g = ed.geo;
  for (const tb of ed.sheet.tables ?? []) {
    const rg = tb.range;
    if (rg.r2 < first.r || rg.r1 > last.r || rg.c2 < first.c || rg.c1 > last.c) continue;
    const l = tb.look ?? {};
    const a = at(g.x(rg.c1), g.y(rg.r1));
    const b = at(g.x(rg.c2 + 1), g.y(rg.r2 + 1));
    const hline = (y, color, width = 1, double = false) => {
      if (!color) return;
      ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath();
      const yy = Math.round(y) - 0.5;
      ctx.moveTo(a.x, yy); ctx.lineTo(b.x, yy);
      if (double) { ctx.moveTo(a.x, yy + 2); ctx.lineTo(b.x, yy + 2); }
      ctx.stroke();
    };
    if (l.border) {
      ctx.strokeStyle = l.border; ctx.lineWidth = 1;
      ctx.beginPath();
      // Inner row lines for styles with a grid.
      for (let r = rg.r1 + 1; r <= rg.r2; r += 1) { const y = Math.round(at(0, g.y(r)).y) - 0.5; ctx.moveTo(a.x, y); ctx.lineTo(b.x, y); }
      ctx.stroke();
    }
    if (l.headerBorder && tb.header) hline(at(0, g.y(rg.r1 + 1)).y, l.headerBorder);
    if (tb.totals) hline(at(0, g.y(rg.r2)).y, l.totalBorder ?? l.border ?? '#808080', 1, true);
    if (l.border || l.headerBorder) { hline(a.y + 1, l.headerBorder ?? l.border); hline(b.y, l.border ?? l.headerBorder); }
    // Filter buttons on the header row.
    if (!ed.printing && tb.header && tb.filterButton && rg.r1 >= first.r && rg.r1 <= last.r) {
      const r = rg.r1;
      for (let c = Math.max(first.c, rg.c1); c <= Math.min(last.c, rg.c2); c += 1) {
        const p = at(g.x(c), g.y(r));
        const w = g.w(c); const h = g.h(r);
        if (!w || !h) continue;
        const s = Math.min(16, h - 4);
        const active = tb.filter?.[c] || tb.filter?.[String(c)];
        ctx.fillStyle = active ? colors.accent : '#f3f4f6';
        ctx.strokeStyle = '#9aa3af';
        ctx.lineWidth = 1;
        ctx.fillRect(p.x + w - s - 2, p.y + (h - s) / 2, s, s);
        ctx.strokeRect(p.x + w - s - 2 + 0.5, p.y + (h - s) / 2 + 0.5, s - 1, s - 1);
        ctx.fillStyle = active ? '#fff' : '#444';
        ctx.beginPath();
        const cx = p.x + w - s / 2 - 2; const cy = p.y + h / 2;
        ctx.moveTo(cx - 4, cy - 2); ctx.lineTo(cx + 4, cy - 2); ctx.lineTo(cx, cy + 3); ctx.fill();
      }
    }
  }
}

/** A click on a table's filter button → the table's name (else null). */
export function tableFilterHit(ed, h, p) {
  if (h.header) return null;
  const tb = tableAt(ed.sheet, h.r, h.c);
  if (!tb || !tb.header || !tb.filterButton || h.r !== tb.range.r1) return null;
  const box = ed.cellRect(h.r, h.c);
  const s = Math.min(16, box.h - 4);
  return p.x >= box.x + box.w - s - 2 ? tb.name : null;
}

// ───────────────────────── slicers

function slicerColors(style) {
  const name = style || 'SlicerStyleLight1';
  const dark = name.includes('Dark');
  const n = Math.max(1, Math.min(6, Number(name.replace(/\D+/g, '')) || 1));
  const accent = SLICER_ACCENTS[n - 1];
  return dark ? { head: '#ffffff', headBg: accent, on: accent, onText: '#ffffff', off: '#3a3a3a', offText: '#dddddd', bg: '#262626', border: accent } : { head: '#1f1f1f', headBg: '#ffffff', on: accent, onText: '#ffffff', off: '#ffffff', offText: '#1f1f1f', bg: '#ffffff', border: '#c8c8c8' };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** An item of a grouped date field as it is shown: the core keeps "Jan", "Qtr1" and "1-Jan" in every language. */
export function groupLabel(by, text) {
  if (getLanguage() !== 'ko' || !by) return text;
  const month = (x) => MONTHS.indexOf(x) + 1;
  if (by === 'months' && month(text)) return `${month(text)}월`;
  if (by === 'quarters' && /^Qtr\d$/.test(text)) return `${text.slice(3)}사분기`;
  const day = by === 'days' ? /^(\d+)-([A-Z][a-z]{2})$/.exec(text) : null;
  return day && month(day[2]) ? `${month(day[2])}월 ${day[1]}일` : text;
}

const styleVars = (k) => `--sl-bg:${k.bg};--sl-border:${k.border};--sl-on:${k.on};--sl-on-text:${k.onText};--sl-off:${k.off};--sl-off-text:${k.offText};--sl-head:${k.head};--sl-head-bg:${k.headBg}`;
const pad2 = (n) => String(n).padStart(2, '0');
const isoDay = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The periods of a timeline from its first to its last day: { from, to, label, group } (group: the year or month over it). */
export function timelinePeriods(span, level) {
  if (!span?.min) return [];
  const ko = getLanguage() === 'ko';
  const [y1, m1, d1] = span.min.split('-').map(Number);
  const [y2, m2, d2] = span.max.split('-').map(Number);
  const year = (y) => (ko ? `${y}년` : String(y));
  const out = [];
  if (level === 'years') for (let y = y1; y <= y2; y += 1) out.push({ from: isoDay(y, 1, 1), to: isoDay(y, 12, 31), label: String(y), group: '' });
  else if (level === 'quarters') for (let q = y1 * 4 + Math.floor((m1 - 1) / 3); q <= y2 * 4 + Math.floor((m2 - 1) / 3); q += 1) { const y = Math.floor(q / 4); const m = (q % 4) * 3 + 1; out.push({ from: isoDay(y, m, 1), to: isoDay(y, m + 2, lastDay(y, m + 2)), label: ko ? `${(q % 4) + 1}분기` : `Q${(q % 4) + 1}`, group: year(y) }); }
  else if (level === 'days') {
    const end = Date.UTC(y2, m2 - 1, d2);
    for (let d = Date.UTC(y1, m1 - 1, d1); d <= end && out.length < 20000; d += 864e5) { const x = new Date(d); const iso = x.toISOString().slice(0, 10); const m = x.getUTCMonth(); out.push({ from: iso, to: iso, label: String(x.getUTCDate()), group: ko ? `${x.getUTCFullYear()}년 ${m + 1}월` : `${MONTHS[m]} ${x.getUTCFullYear()}` }); }
  } else for (let n = y1 * 12 + m1 - 1; n <= y2 * 12 + m2 - 1; n += 1) { const y = Math.floor(n / 12); const m = (n % 12) + 1; out.push({ from: isoDay(y, m, 1), to: isoDay(y, m, lastDay(y, m)), label: ko ? `${m}월` : MONTHS[m - 1], group: year(y) }); }
  return out;
}

/** The inside of a timeline: its caption, what is chosen, the level, and a strip of periods to drag over. */
function timelineHtml(s) {
  const k = slicerColors(s.style);
  const level = s.timeline.level || 'months';
  const list = timelinePeriods(s.span, level);
  const days = s.span?.days ?? null;
  const on = (p) => !days || (p.to >= days[0] && p.from <= days[1]);
  const chosen = days ? list.filter(on) : [];
  const full = (p) => `${p.group} ${p.label}${level === 'days' && getLanguage() === 'ko' ? '일' : ''}`.trim();
  const said = !days ? t('sheet.pv.allPeriods') : !chosen.length ? days.join(' – ') : chosen.length === 1 ? full(chosen[0]) : `${full(chosen[0])} – ${full(chosen[chosen.length - 1])}`;
  const groups = [];
  for (const p of list) { const g = groups[groups.length - 1]; if (g?.name === p.group) g.list.push(p); else groups.push({ name: p.group, list: [p] }); }
  const cell = (p) => `<span class="slicer-tl-cell"><button type="button" class="slicer-tl-bar ${on(p) ? 'on' : ''}" data-tl-from="${p.from}" data-tl-to="${p.to}" title="${escapeHtml(full(p))}" aria-label="${escapeHtml(full(p))}" aria-pressed="${on(p)}"></button><span>${escapeHtml(p.label)}</span></span>`;
  const cells = groups.map((g) => `<div class="slicer-tl-group" style="flex-grow:${g.list.length}"><small>${escapeHtml(g.name)}</small><div class="slicer-tl-cells">${g.list.map(cell).join('')}</div></div>`).join('');
  const tool = (act, glyph, label, off = false) => `<button type="button" class="slicer-tool" data-slicer-act="${act}" ${off ? 'disabled' : ''} title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
  return `<div class="slicer-box slicer-tl" style="${styleVars(k)}"><div class="slicer-head"><span>${escapeHtml(s.caption || s.field)}</span>${tool('level', TIMELINE_LEVELS.find(([x]) => x === level)?.[1] ?? 'shTimelineMonths', `${t('sheet.pv.level')}: ${t(`sheet.pv.unit.${level}`)}`)}${tool('clear', 'shTblSlicerClear', t('sheet.tbl.slicerClear'), !days)}</div>
    <div class="slicer-tl-said">${escapeHtml(said)}</div><div class="slicer-items slicer-tl-strip ${level}">${cells || `<span>${escapeHtml(t('sheet.pv.noDates'))}</span>`}</div></div>`;
}

/** Draws a slicer into its object, keeping where its list was scrolled to. */
export function slicerBody(body, s) {
  const old = body.querySelector('.slicer-items');
  const [left, top] = [old?.scrollLeft, old?.scrollTop];
  body.innerHTML = slicerHtml(s);
  const list = body.querySelector('.slicer-items');
  if (old) { list.scrollLeft = left; list.scrollTop = top; } else if (s.span?.days) { const first = list.querySelector('.on'); if (first) list.scrollLeft += first.getBoundingClientRect().left - list.getBoundingClientRect().left; }
}

/** The inside of a slicer object: its caption, the clear button and the item buttons. */
export function slicerHtml(s) {
  if (s.timeline) return timelineHtml(s);
  const k = slicerColors(s.style);
  const label = (it) => (it.text ? groupLabel(s.by, it.text) : t('sheet.blanks'));
  const cols = Math.max(1, s.columns || 1);
  const filtered = (s.items ?? []).some((it) => !it.selected);
  return `<div class="slicer-box" style="${styleVars(k)}">
    <div class="slicer-head"><span>${escapeHtml(s.caption || s.field)}</span>
    <button type="button" class="slicer-tool ${s.multi ? 'on' : ''}" data-slicer-act="multi" title="${escapeHtml(t('sheet.tbl.slicerMulti'))}" aria-label="${escapeHtml(t('sheet.tbl.slicerMulti'))}">${icon('shTblSlicerMulti')}</button>
    <button type="button" class="slicer-tool" data-slicer-act="clear" ${filtered ? '' : 'disabled'} title="${escapeHtml(t('sheet.tbl.slicerClear'))}" aria-label="${escapeHtml(t('sheet.tbl.slicerClear'))}">${icon('shTblSlicerClear')}</button></div>
    <div class="slicer-items" style="grid-template-columns:repeat(${cols}, minmax(0, 1fr))">${(s.items ?? []).map((it) => `<button type="button" class="slicer-item ${it.selected ? 'on' : ''} ${it.has ? '' : 'empty'}" data-slicer-item="${escapeHtml(it.text)}" title="${escapeHtml(label(it))}">${escapeHtml(label(it))}</button>`).join('')}</div></div>`;
}

const levelMenu = (ed, s, anchor) => showMenu(TIMELINE_LEVELS.map(([id, glyph]) => ({ label: t(`sheet.pv.unit.${id}`), icon: glyph, checked: (s.timeline.level || 'months') === id ? true : undefined, run: () => ed.apply('timelineLevel', [{ op: 'slicer', sheet: ed.sheetIndex, id: s.id, slicer: slicerPlain({ ...s, timeline: { level: id } }) }]) })), anchor);

/** A press on a timeline's strip: one period, the periods dragged over, or with Shift up to the pressed one. */
function timelinePress(ed, s, event, bar) {
  const box = bar.closest('.slicer-items');
  const bars = [...box.querySelectorAll('.slicer-tl-bar')];
  const at = bars.indexOf(bar);
  const days = s.span?.days;
  let a = at; let b = at;
  if (event.shiftKey && days) { const on = bars.map((x, i) => (x.dataset.tlTo >= days[0] && x.dataset.tlFrom <= days[1] ? i : -1)).filter((i) => i >= 0); if (on.length) a = at < on[0] ? on[on.length - 1] : on[0]; }
  const show = () => bars.forEach((x, i) => x.classList.toggle('on', i >= Math.min(a, b) && i <= Math.max(a, b)));
  show();
  const move = (e) => {
    const r = box.getBoundingClientRect();
    if (e.clientX > r.right - 12) box.scrollLeft += 12; else if (e.clientX < r.left + 12) box.scrollLeft -= 12;
    let i = bars.findIndex((x) => e.clientX < x.getBoundingClientRect().right);
    if (i < 0) i = bars.length - 1;
    if (i !== b) { b = i; show(); }
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    const [p, q] = [bars[Math.min(a, b)], bars[Math.max(a, b)]];
    // The only period chosen, pressed again: everything.
    const again = a === b && !event.shiftKey && days && days[0] === p.dataset.tlFrom && days[1] === q.dataset.tlTo;
    ed.apply('slicerSelect', [{ op: 'slicerSelect', sheet: ed.sheetIndex, id: s.id, days: again ? null : [p.dataset.tlFrom, q.dataset.tlTo] }]);
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}

/** A click inside a slicer: an item (Ctrl / multi-select adds to the choice) or a header tool. True when handled. */
export function slicerClick(ed, s, event) {
  const tool = event.target.closest('[data-slicer-act]');
  const bar = event.target.closest('.slicer-tl-bar');
  if (bar) { event.preventDefault(); event.stopPropagation(); timelinePress(ed, s, event, bar); return true; }
  const item = event.target.closest('[data-slicer-item]');
  if (!tool && !item) return false;
  event.preventDefault();
  event.stopPropagation();
  const sheet = ed.sheetIndex;
  if (tool) {
    if (tool.dataset.slicerAct === 'level') levelMenu(ed, s, tool);
    else if (tool.dataset.slicerAct === 'clear') ed.apply('slicerClear', [{ op: 'slicerSelect', sheet, id: s.id, items: null }]);
    else ed.apply('slicerMulti', [{ op: 'slicer', sheet, id: s.id, slicer: slicerPlain({ ...s, multi: !s.multi }) }]);
    return true;
  }
  const text = item.dataset.slicerItem;
  const all = (s.items ?? []).map((it) => it.text);
  const chosen = (s.items ?? []).filter((it) => it.selected).map((it) => it.text);
  const everything = chosen.length === all.length;
  let next;
  if (event.ctrlKey || event.metaKey || s.multi) {
    const base = everything ? [] : chosen;
    next = base.includes(text) ? base.filter((x) => x !== text) : [...base, text];
    if (!next.length || next.length === all.length) next = null;
  } else next = everything || chosen.length !== 1 || chosen[0] !== text ? [text] : null;
  ed.apply('slicerSelect', [{ op: 'slicerSelect', sheet, id: s.id, items: next }]);
  return true;
}

/** A slicer without what the core computes. */
export function slicerPlain(s) {
  const { items, span, by, ...rest } = s;
  void items; void span; void by;
  return rest;
}

// ───────────────────────── commands, menus and the panel

/**
 * The table and slicer part of the spreadsheet's commands. `ctx` gives the sheet UI's helpers:
 * { app, ed, S, has, C, currentRegion, looksLikeHeader, panelState, filterMenu }.
 */
export function tablesPart(ctx) {
  const { app, ed, S, has, C, currentRegion, looksLikeHeader, panelState } = ctx;
  const here = () => (has() ? tableAt(ed().sheet, ed().sel.active.r, ed().sel.active.c) : null);
  const inTable = () => Boolean(here());
  const slicer = () => { const o = has() ? ed().selectedObject : null; return o?.kind === 'slicer' ? (ed().sheet.slicers ?? []).find((x) => x.id === o.id) ?? null : null; };
  const update = (label, patch) => { const tb = here(); if (tb) return ed().apply(label, [{ op: 'tableUpdate', sheet: S(), table: tb.name, patch }]); return null; };
  const flag = (key, label) => C(`sheet.tbl.${label}`, `shTbl${label[0].toUpperCase()}${label.slice(1)}`, () => update(label, { [key]: !here()[key] }), { enabled: () => has() && inTable(), checked: () => has() && Boolean(here()?.[key]) });
  let gallery = null;
  const styles = async () => { if (!gallery) gallery = await app.core('sheet.tableStyles', {}).catch(() => []); return gallery; };

  async function createTable() {
    const e = ed();
    let range = e.range;
    if (range.r1 === range.r2 && range.c1 === range.c2) range = currentRegion(e, range.r1, range.c1);
    if (here()) { app.notify('warning', t('sheet.tbl.already')); return; }
    const v = await formDialog({
      title: t('sheet.tbl.create'), icon: 'shTblCreate',
      fields: [
        { id: 'range', label: t('sheet.tbl.range'), icon: 'table', value: rangeName(range), autofocus: true },
        { id: 'headers', label: t('sheet.tbl.hasHeaders'), icon: 'shTblHeaderRow', type: 'checkbox', value: looksLikeHeader(e, range) || range.r2 > range.r1 },
      ],
    });
    if (!v) return;
    const rg = parseRange(String(v.range ?? '').trim());
    if (!rg) { app.notify('warning', t('sheet.tbl.badRange')); return; }
    await e.apply('tableCreate', [{ op: 'tableCreate', sheet: S(), range: rg, headers: v.headers !== false }]);
    e.select(rg.r1, rg.c1);
    panelState.right = 'table';
    app.renderPanels('right');
  }

  async function renameTable() {
    const tb = here();
    if (!tb) return;
    const v = await formDialog({ title: t('sheet.tbl.rename'), icon: 'shTblRename', fields: [{ id: 'name', label: t('sheet.tbl.name'), icon: 'shTblRename', value: tb.name, autofocus: true }] });
    if (v?.name?.trim()) await ed().apply('tableRename', [{ op: 'tableUpdate', sheet: S(), table: tb.name, patch: { name: v.name.trim() } }]);
  }

  async function resizeTable() {
    const tb = here();
    if (!tb) return;
    const v = await formDialog({ title: t('sheet.tbl.resize'), icon: 'shTblResize', fields: [{ id: 'range', label: t('sheet.tbl.range'), icon: 'table', value: rangeName(tb.range), autofocus: true }] });
    const rg = v && parseRange(String(v.range ?? '').trim());
    if (rg) await ed().apply('tableResize', [{ op: 'tableResize', sheet: S(), table: tb.name, range: rg }]);
  }

  async function convertTable() {
    const tb = here();
    if (!tb) return;
    if ((await confirmDialog({ title: t('sheet.tbl.convert'), message: t('sheet.tbl.convertAsk', { name: tb.name }), yes: t('sheet.tbl.convert'), icon: 'shTblConvert' })) !== 'yes') return;
    await ed().apply('tableConvert', [{ op: 'tableConvert', sheet: S(), table: tb.name }]);
  }

  async function deleteTable() {
    const tb = here();
    if (!tb) return;
    if ((await confirmDialog({ title: t('sheet.tbl.delete'), message: t('sheet.tbl.deleteAsk', { name: tb.name }), yes: t('sheet.tbl.delete'), danger: true, icon: 'shTblDelete' })) !== 'yes') return;
    await ed().apply('tableDelete', [{ op: 'tableDelete', sheet: S(), table: tb.name }]);
  }

  const swatch = (s, current) => {
    const l = s.look ?? {};
    return `<button type="button" class="tbl-swatch ${current === s.name ? 'active' : ''}" data-tbl-style="${escapeHtml(s.name)}" title="${escapeHtml(styleLabel(s.name))}" aria-label="${escapeHtml(styleLabel(s.name))}"><i style="background:${l.headerFill ?? 'transparent'};border-bottom:1px solid ${l.headerBorder ?? l.border ?? 'transparent'}"></i><i style="background:${l.band ?? 'transparent'}"></i><i style="background:${l.band2 ?? 'transparent'}"></i><i style="background:${l.band ?? 'transparent'}"></i></button>`;
  };
  const galleryHtml = (list, current, own = []) => `${own.length ? `<div class="insp-note muted">${escapeHtml(t('sheet.cx.customGroup'))}</div><div class="tbl-gallery">${own.map((s) => swatch(s, current)).join('')}</div>` : ''}${['light', 'medium', 'dark'].map((k) => `<div class="insp-note muted">${escapeHtml(t(`sheet.tbl.styles.${k}`))}</div><div class="tbl-gallery">${list.filter((s) => s.name.startsWith('TableStyle') && s.name.toLowerCase().includes(k)).map((s) => swatch(s, current)).join('')}</div>`).join('')}`;

  /** The style gallery: a swatch per built-in style (and "no style"). */
  async function styleDialog() {
    const tb = here();
    if (!tb) return;
    const list = await styles();
    const own = ((await app.core('sheet.customStyles', { id: ed().id }).catch(() => null))?.styles ?? []).filter((s) => !s.pivot);
    let picked = tb.style;
    const v = await bodyDialog({
      title: t('sheet.tbl.style'), glyph: 'shTblStyle', width: 520,
      body: `<div class="tbl-style-dialog"><button type="button" class="insp-button ${picked === 'None' ? 'active' : ''}" data-tbl-style="None">${icon('clearFormat')}<span>${escapeHtml(t('sheet.tbl.styles.none'))}</span></button>${galleryHtml(list, picked, own)}</div>`,
      onMount: (box) => box.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-tbl-style]');
        if (!b) return;
        picked = b.dataset.tblStyle;
        box.querySelectorAll('[data-tbl-style]').forEach((x) => x.classList.toggle('active', x === b));
      }),
      read: () => ({ style: picked }),
    });
    if (v && v.style !== tb.style) await update('tableStyle', { style: v.style });
  }

  /** The total row's function (or label) of the active column. */
  async function totalDialog() {
    const tb = here();
    if (!tb) return;
    const col = tb.columns[ed().sel.active.c - tb.range.c1];
    if (!col) return;
    const v = await bodyDialog({
      title: t('sheet.tbl.totalFn'), glyph: 'shTblTotalFn', width: 420,
      body: formRows([
        formRow('table', t('sheet.tbl.column'), `<code>${escapeHtml(col.name)}</code>`),
        formRow('shSum', t('sheet.tbl.totalFn'), `<select data-tt="total">${TOTAL_FUNCS.map((f) => opt(f, t(`sheet.tbl.total.${f}`), col.total ?? 'none')).join('')}</select>`),
        formRow('textTool', t('sheet.tbl.totalLabel'), `<input type="text" data-tt="label" value="${escapeHtml(col.totalLabel ?? '')}"/>`),
      ], 120),
      read: (box) => ({ total: box.querySelector('[data-tt="total"]').value, label: box.querySelector('[data-tt="label"]').value }),
    });
    if (!v) return;
    const op = { op: 'tableTotal', sheet: S(), table: tb.name, col: col.name, total: v.total };
    if (v.total === 'none') op.label = v.label;
    await ed().apply('tableTotal', [op]);
  }

  function tableRows(insert) {
    const tb = here();
    if (!tb) return;
    const d = tableData(tb);
    const rg = ed().range;
    if (!d) return;
    if (insert) { const at = Math.max(d.r1, Math.min(rg.r1, d.r2 + 1)); ed().apply('tableRowInsert', [{ op: 'tableRow', sheet: S(), table: tb.name, at, n: Math.max(1, Math.min(rg.r2, d.r2) - Math.max(rg.r1, d.r1) + 1) }]); return; }
    const r1 = Math.max(rg.r1, d.r1); const r2 = Math.min(rg.r2, d.r2);
    if (r2 >= r1) ed().apply('tableRowDelete', [{ op: 'tableRow', sheet: S(), table: tb.name, at: r1, n: -(r2 - r1 + 1) }]);
  }

  /** The slicer dialog: the fields of the table (or the pivot table) at the active cell, one slicer each. */
  async function slicerDialog(timeline = false) {
    const e = ed();
    const tb = timeline ? null : here();
    const pv = ctx.pivotAt?.();
    if (!tb && !pv) { app.notify('warning', t(timeline ? 'sheet.pv.timelineWhere' : 'sheet.tbl.slicerWhere')); return; }
    const info = tb ? null : await ctx.pivotFields(pv);
    // A timeline needs a field with dates, of the source itself.
    const grouped = new Set((pv?.groups ?? []).filter((g) => g.name !== g.field).map((g) => g.name));
    const fields = tb ? tb.columns.map((c) => c.name) : info.fields.filter((f, i) => !timeline || (info.kinds[i] === 'date' && !grouped.has(f)));
    if (!fields.length) { app.notify('info', t('sheet.pv.noDates')); return; }
    const list = timeline ? TIMELINE_STYLES : SLICER_STYLES;
    const v = await bodyDialog({
      title: t(timeline ? 'sheet.pv.timeline' : 'sheet.tbl.slicer'), glyph: timeline ? 'shTimeline' : 'shTblSlicer', width: 420,
      body: `<div class="slicer-dialog"><p class="muted">${escapeHtml(tb ? t('sheet.tbl.slicerOfTable', { name: tb.name }) : t(timeline ? 'sheet.pv.timelineOf' : 'sheet.tbl.slicerOfPivot', { name: pv.name || pv.id }))}</p>
        <div class="filter-values">${fields.map((f, i) => `<label class="check-row"><input type="checkbox" data-sl-field="${i}" ${i === 0 ? 'checked' : ''}/><span>${escapeHtml(f)}</span></label>`).join('')}</div>
        ${formRows([formRow('shTblStyle', t('sheet.tbl.slicerStyle'), `<select data-sl="style">${list.map((s) => opt(s, styleLabel(s), list[0])).join('')}</select>`)], 110)}</div>`,
      read: (box) => {
        const picked = fields.filter((_, i) => box.querySelector(`[data-sl-field="${i}"]`)?.checked);
        if (!picked.length) { app.notify('warning', t('sheet.tbl.slicerPick')); return null; }
        return { fields: picked, style: box.querySelector('[data-sl="style"]').value };
      },
    });
    if (!v) return;
    const g = e.geo;
    const anchor = tb ? tb.range : pv.range ?? { r1: pv.r, c1: pv.c, r2: pv.r, c2: pv.c };
    const x0 = g.x(Math.min(anchor.c2 + 2, 16000)); const y0 = g.y(anchor.r1);
    const ops = v.fields.map((f, i) => ({ op: 'slicer', sheet: S(), id: '', slicer: { id: '', name: f, field: f, caption: f, table: tb ? tb.name : undefined, pivot: tb ? undefined : pv.id, x: Math.round(x0 + i * 24), y: Math.round(y0 + i * 24), ...(timeline ? { w: 340, h: 140, timeline: { level: 'months' } } : { w: 180, h: 220 }), columns: 1, style: v.style } }));
    await e.apply('slicer', ops);
    const last = (e.sheet.slicers ?? [])[e.sheet.slicers.length - 1];
    if (last) e.selectObject({ kind: 'slicer', id: last.id });
  }

  /** The pivot tables a slicer or timeline filters. */
  async function linksDialog() {
    const e = ed();
    const s = slicer();
    if (!s?.pivot) return;
    const all = e.book.sheets.flatMap((sh, si) => (sh.pivots ?? []).map((p) => ({ si, sheet: sh.name, p })));
    const infos = await Promise.all(all.map((x) => app.core('sheet.pivotFields', { id: e.id, sheet: x.si, pivot: x.p }).catch(() => null)));
    const now = [s.pivot, ...(s.more ?? [])];
    const fits = all.map((x, i) => { const n = infos[i]?.fields.indexOf(s.field) ?? -1; return n >= 0 && (!s.timeline || infos[i].kinds[n] === 'date'); });
    const v = await bodyDialog({
      title: t('sheet.pv.links'), glyph: 'shSlicerLinks', width: 460,
      body: `<div class="slicer-dialog"><p class="muted">${escapeHtml(t('sheet.pv.linksOf', { name: s.caption || s.field }))}</p><div class="filter-values">${all.map((x, i) => `<label class="check-row"><input type="checkbox" data-sl-link="${i}" ${now.includes(x.p.id) ? 'checked' : ''} ${fits[i] || now.includes(x.p.id) ? '' : 'disabled'}/><span>${escapeHtml(`${x.p.name || x.p.id} · ${x.sheet}`)}</span></label>`).join('')}</div></div>`,
      read: (box) => {
        const ids = all.filter((_, i) => box.querySelector(`[data-sl-link="${i}"]`).checked).map((x) => x.p.id);
        if (!ids.length) { app.notify('warning', t('sheet.pv.linksNone')); return null; }
        return ids;
      },
    });
    if (!v) return;
    const pivot = v.includes(s.pivot) ? s.pivot : v[0];
    await e.apply('slicerLinks', [{ op: 'slicer', sheet: S(), id: s.id, slicer: slicerPlain({ ...s, pivot, more: v.filter((x) => x !== pivot) }) }]);
  }

  const commands = {
    'sh.timeline': C('sheet.pv.timeline', 'shTimeline', () => slicerDialog(true), { enabled: () => has() && Boolean(ctx.pivotAt?.()) }),
    'sh.slicerLinks': C('sheet.pv.links', 'shSlicerLinks', () => linksDialog(), { enabled: () => has() && Boolean(slicer()?.pivot) }),
    'sh.tableCreate': C('sheet.tbl.create', 'shTblCreate', () => createTable(), { key: 'Ctrl+T' }),
    'sh.tableStyle': C('sheet.tbl.style', 'shTblStyle', () => styleDialog(), { enabled: () => has() && inTable() }),
    'sh.tableRename': C('sheet.tbl.rename', 'shTblRename', () => renameTable(), { enabled: () => has() && inTable() }),
    'sh.tableResize': C('sheet.tbl.resize', 'shTblResize', () => resizeTable(), { enabled: () => has() && inTable() }),
    'sh.tableConvert': C('sheet.tbl.convert', 'shTblConvert', () => convertTable(), { enabled: () => has() && inTable() }),
    'sh.tableDelete': C('sheet.tbl.delete', 'shTblDelete', () => deleteTable(), { enabled: () => has() && inTable() }),
    'sh.tableHeader': flag('header', 'headerRow'),
    'sh.tableTotals': flag('totals', 'totalRow'),
    'sh.tableBandedRows': flag('bandedRows', 'bandedRows'),
    'sh.tableBandedCols': flag('bandedCols', 'bandedCols'),
    'sh.tableFirstCol': flag('firstCol', 'firstCol'),
    'sh.tableLastCol': flag('lastCol', 'lastCol'),
    'sh.tableFilterButton': flag('filterButton', 'filterButton'),
    'sh.tableTotalFn': C('sheet.tbl.totalFn', 'shTblTotalFn', () => totalDialog(), { enabled: () => has() && inTable() }),
    'sh.tableRowInsert': C('sheet.tbl.rowInsert', 'shTblRowInsert', () => tableRows(true), { enabled: () => has() && inTable() }),
    'sh.tableRowDelete': C('sheet.tbl.rowDelete', 'shTblRowDelete', () => tableRows(false), { enabled: () => has() && inTable() }),
    'sh.slicer': C('sheet.tbl.slicer', 'shTblSlicer', () => slicerDialog(), { enabled: () => has() && (inTable() || Boolean(ctx.pivotAt?.())) }),
    'sh.slicerClear': C('sheet.tbl.slicerClear', 'shTblSlicerClear', () => { const s = slicer(); if (s) ed().apply('slicerClear', [{ op: 'slicerSelect', sheet: S(), id: s.id, items: null }]); }, { enabled: () => has() && Boolean(slicer()) }),
    'sh.slicerMulti': C('sheet.tbl.slicerMulti', 'shTblSlicerMulti', () => { const s = slicer(); if (s) ed().apply('slicerMulti', [{ op: 'slicer', sheet: S(), id: s.id, slicer: slicerPlain({ ...s, multi: !s.multi }) }]); }, { enabled: () => has() && Boolean(slicer()) && !slicer().timeline, checked: () => has() && Boolean(slicer()?.multi) }),
    'sh.slicerDelete': C('sheet.tbl.slicerDelete', 'shTblSlicerDelete', () => { const s = slicer(); if (s) { ed().selectedObject = null; ed().apply('slicerDelete', [{ op: 'slicer', sheet: S(), id: s.id, slicer: null }]); } }, { enabled: () => has() && Boolean(slicer()) }),
  };

  const TABLE_ITEMS = ['sh.tableCreate', 'sh.tableStyle', 'sh.tableRename', 'sh.tableResize', 'sep', 'sh.tableHeader', 'sh.tableTotals', 'sh.tableBandedRows', 'sh.tableBandedCols', 'sh.tableFirstCol', 'sh.tableLastCol', 'sh.tableFilterButton', 'sep', 'sh.tableTotalFn', 'sh.tableRowInsert', 'sh.tableRowDelete', 'sep', 'sh.tableConvert', 'sh.tableDelete'];
  const SLICER_ITEMS = ['sh.slicer', 'sh.timeline', 'sh.slicerLinks', 'sep', 'sh.slicerMulti', 'sh.slicerClear', 'sh.slicerDelete'];

  /** The Insert menu's entries. */
  const insertMenu = (menuItems) => [{ label: t('sheet.tbl.menu'), icon: 'shTblCreate', items: menuItems(TABLE_ITEMS) }, { label: t('sheet.tbl.slicers'), icon: 'shTblSlicer', items: menuItems(SLICER_ITEMS) }];

  /** Right click inside a table. */
  function cellMenuItems() {
    if (!inTable()) return [];
    return ['sep', { label: t('sheet.tbl.menu'), icon: 'shTblCreate', items: app.menuItems(TABLE_ITEMS.filter((x) => x !== 'sh.tableCreate')) }];
  }

  function objectMenuItems(e) {
    return e.selectedObject?.kind === 'slicer' ? [...app.menuItems(['sh.slicerMulti', 'sh.slicerClear', 'sh.slicerLinks']), 'sep'] : [];
  }

  const styleLabel = (name) => {
    const m = /^(Table|Slicer|TimeSlicer)Style(Light|Medium|Dark)(\d+)$/.exec(name);
    return m ? `${t(`sheet.tbl.styles.${m[2].toLowerCase()}`)} ${m[3]}` : name;
  };

  /** The Table Design tab. */
  function panel(e) {
    const tb = here();
    if (!tb) return `${empty('shTblCreate', t('sheet.tbl.none'))}${buttons([['sh.tableCreate', 'shTblCreate', t('sheet.tbl.create')], ['sh.slicer', 'shTblSlicer', t('sheet.tbl.slicer')]])}`;
    if (!gallery) styles().then(() => app.renderPanels('right'));
    const d = tableData(tb);
    const col = tb.columns[e.sel.active.c - tb.range.c1];
    return [
      section('shTblCreate', t('sheet.tbl.design'), [
        row('shTblRename', t('sheet.tbl.name'), text('tblName', tb.name)),
        row('table', t('sheet.tbl.range'), `<code>${escapeHtml(rangeName(tb.range))}</code>`),
        row('list', t('sheet.tbl.rows'), `<code>${d ? d.r2 - d.r1 + 1 : 0}</code>`),
        buttons([['sh.tableResize', 'shTblResize', t('sheet.tbl.resize')], ['sh.tableConvert', 'shTblConvert', t('sheet.tbl.convert')], ['sh.tableDelete', 'shTblDelete', t('sheet.tbl.delete')], ['sh.slicer', 'shTblSlicer', t('sheet.tbl.slicer')]]),
      ].join('')),
      section('check', t('sheet.tbl.options'), [
        ['header', 'headerRow'], ['totals', 'totalRow'], ['bandedRows', 'bandedRows'], ['bandedCols', 'bandedCols'], ['firstCol', 'firstCol'], ['lastCol', 'lastCol'], ['filterButton', 'filterButton'],
      ].map(([key, label]) => row(`shTbl${label[0].toUpperCase()}${label.slice(1)}`, t(`sheet.tbl.${label}`), toggle(`tbl:${key}`, Boolean(tb[key])))).join('')),
      col ? section('shTblTotalFn', `${t('sheet.tbl.column')} · ${col.name}`, [
        row('shSum', t('sheet.tbl.totalFn'), select('tblTotal', col.total ?? 'none', TOTAL_FUNCS.map((f) => [f, t(`sheet.tbl.total.${f}`)]))),
        row('textTool', t('sheet.tbl.totalLabel'), text('tblLabel', col.totalLabel ?? '')),
        row('shFunction', t('sheet.tbl.calculated'), `<code>${escapeHtml(col.formula ?? '—')}</code>`),
        buttons([['sh.tableRowInsert', 'shTblRowInsert', t('sheet.tbl.rowInsert')], ['sh.tableRowDelete', 'shTblRowDelete', t('sheet.tbl.rowDelete')]]),
      ].join('')) : '',
      section('shTblStyle', t('sheet.tbl.style'), gallery ? galleryHtml(gallery, tb.style).replace(/data-tbl-style="/g, 'data-act="tblStyle:') : `<div class="insp-note muted">…</div>`),
    ].join('');
  }

  /** The slicer's settings in the Object tab. */
  function objectPanel(e, obj) {
    if (obj?.kind !== 'slicer') return '';
    const s = (e.sheet.slicers ?? []).find((x) => x.id === obj.id);
    if (!s) return '';
    const list = s.timeline ? TIMELINE_STYLES : SLICER_STYLES;
    const source = s.table ?? [s.pivot, ...(s.more ?? [])].map((id) => e.book.sheets.flatMap((x) => x.pivots ?? []).find((p) => p.id === id)?.name || id).join(', ');
    return section(s.timeline ? 'shTimeline' : 'shTblSlicer', t(s.timeline ? 'sheet.pv.timeline' : 'sheet.tbl.slicer').replace(/…$/, ''), [
      row('textTool', t('sheet.tbl.slicerCaption'), text('slCaption', s.caption ?? '')),
      row('table', t('sheet.tbl.slicerSource'), `<code title="${escapeHtml(source)}">${escapeHtml(source)} · ${escapeHtml(s.field)}</code>`),
      row('shTblStyle', t('sheet.tbl.slicerStyle'), select('slStyle', s.style || list[0], list.map((x) => [x, styleLabel(x)]))),
      ...(s.timeline ? [row('shTimelineMonths', t('sheet.pv.level'), select('slLevel', s.timeline.level || 'months', TIMELINE_LEVELS.map(([x]) => [x, t(`sheet.pv.unit.${x}`)])))] : [
        row('grid', t('sheet.tbl.slicerColumns'), `<input type="number" data-f="slColumns" min="1" max="20" step="1" value="${s.columns || 1}"/>`),
        row('shTblSlicerMulti', t('sheet.tbl.slicerMulti'), toggle('slMulti', Boolean(s.multi)))]),
      row('position', 'X', `<input type="number" data-f="objX" min="0" max="100000" step="1" value="${s.x}"/>`), row('position', 'Y', `<input type="number" data-f="objY" min="0" max="100000" step="1" value="${s.y}"/>`),
      row('resetSize', t('insp.width'), `<input type="number" data-f="objW" min="40" max="5000" step="1" value="${s.w}"/>`), row('resetSize', t('insp.height'), `<input type="number" data-f="objH" min="40" max="5000" step="1" value="${s.h}"/>`),
      buttons([...(s.pivot ? [['sh.slicerLinks', 'shSlicerLinks', t('sheet.pv.links')]] : []), ['sh.slicerClear', 'shTblSlicerClear', t('sheet.tbl.slicerClear')], ['sh.slicerDelete', 'shTblSlicerDelete', t('sheet.tbl.slicerDelete')]]),
    ].join(''));
  }

  /** Panel buttons (`data-act`): true when handled. */
  function onAct(kind, arg) {
    if (kind === 'tblStyle') { update('tableStyle', { style: arg }); return true; }
    return false;
  }

  /** Panel fields: true when handled. */
  function onField(key, value, el) {
    const e = ed();
    const tb = here();
    if (key.startsWith('tbl:') && tb) { update(key.slice(4), { [key.slice(4)]: el.checked }); return true; }
    if (key === 'tblName' && tb) { if (value.trim() && value.trim() !== tb.name) e.apply('tableRename', [{ op: 'tableUpdate', sheet: S(), table: tb.name, patch: { name: value.trim() } }]); return true; }
    if ((key === 'tblTotal' || key === 'tblLabel') && tb) {
      const col = tb.columns[e.sel.active.c - tb.range.c1];
      if (col) e.apply('tableTotal', [key === 'tblTotal' ? { op: 'tableTotal', sheet: S(), table: tb.name, col: col.name, total: value } : { op: 'tableTotal', sheet: S(), table: tb.name, col: col.name, total: col.total ?? 'none', label: value }]);
      return true;
    }
    const s = slicer();
    if (!s) return false;
    const patch = { slCaption: { caption: value }, slStyle: { style: value }, slLevel: { timeline: { level: value } }, slColumns: { columns: Math.max(1, Number(value) || 1) }, slMulti: { multi: el.checked }, objX: { x: Number(value) }, objY: { y: Number(value) }, objW: { w: Number(value) }, objH: { h: Number(value) } }[key];
    if (!patch) return false;
    e.apply('slicer', [{ op: 'slicer', sheet: S(), id: s.id, slicer: slicerPlain({ ...s, ...patch }) }]);
    return true;
  }

  return { commands, insertMenu, cellMenuItems, objectMenuItems, panel, objectPanel, onAct, onField, here };
}
