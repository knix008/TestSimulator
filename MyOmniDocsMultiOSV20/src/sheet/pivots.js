// Pivot tables: the commands, the dialogs, the field list of the Data tools panel, and what is drawn over a
// table's cells (the buttons that fold items, the drop-downs of the field names).
// The core (crates/sheetcore/src/pivot*) works the tables out; this file only shows and asks.

import { SheetEditor } from './sheeteditor.js';
import { colName, rangeName, parseRange, MAX_COLS } from './refs.js';
import { section, row, select, toggle, buttons } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { FILTER_PERIODS, MONTH_PERIODS, periodName } from './rules.js';
import { t } from '../i18n.js';

export const PIVOT_FUNCS = ['sum', 'count', 'average', 'max', 'min', 'product', 'countNums', 'stdDev', 'stdDevp', 'var', 'varp'];
const SHOW_AS = ['', 'grand', 'col', 'row', 'parentRow', 'parentCol', 'parent', 'pctOf', 'diff', 'pctDiff', 'running', 'pctRunning', 'rankAsc', 'rankDesc', 'index'];
const NEEDS_FIELD = ['parent', 'pctOf', 'diff', 'pctDiff', 'running', 'pctRunning', 'rankAsc', 'rankDesc'];
const NEEDS_ITEM = ['pctOf', 'diff', 'pctDiff'];
const VALUE_TESTS = ['equals', 'notEquals', 'greater', 'greaterEqual', 'less', 'lessEqual', 'between', 'notBetween'];
const LABEL_TESTS = ['equals', 'notEquals', 'beginsWith', 'notBeginsWith', 'endsWith', 'notEndsWith', 'contains', 'notContains', 'greater', 'greaterEqual', 'less', 'lessEqual', 'between', 'notBetween'];
const UNITS = ['seconds', 'minutes', 'hours', 'days', 'months', 'quarters', 'years'];
const FORMATS = ['#,##0', '#,##0.00', '0.0', '0%', '0.00%', '₩#,##0', '$#,##0.00', 'yyyy-mm-dd'];
/** The place of the values among the row or column fields. */
const VALUES = '\u0000values';
const AREAS = [['filter', 'filter'], ['cols', 'colRight'], ['rows', 'rowBelow'], ['values', 'shSum']];

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const serialOf = (iso) => { const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(iso).trim()); return m ? Math.round((Date.UTC(+m[1], m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 864e5) : null; };
const isoOf = (n) => new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 864e5).toISOString().slice(0, 10);

// ───────────────────────── a pivot table's definition (changed copies, never in place)

const copy = (p) => structuredClone(p);
const isOn = (p, f) => p.rows.includes(f) || p.cols.includes(f);
/** Report filters: fields only a slicer filters have no row of their own. */
const pageFields = (p) => p.filters.filter((x) => !isOn(p, x.field) && !(p.slicerFields ?? []).includes(x.field)).map((x) => x.field);
const settingsOf = (p, f) => (p.fields ?? []).find((x) => same(x.field, f)) ?? null;
export const funcName = (f) => t(`sheet.pv.fn.${PIVOT_FUNCS.includes(f) ? f : 'sum'}`);
const captionOf = (p, f) => settingsOf(p, f)?.caption || f;
const valueName = (v) => v.name || t('sheet.pv.valueOf', { fn: funcName(v.func), field: v.field });

/** The fields of an axis in order, with the values among them when there are several. */
function axisList(p, axis) {
  const list = [...p[axis]];
  if (p.values.length > 1 && (axis === 'rows') === Boolean(p.valuesOnRows)) list.splice(Math.min(p.valuesAt ?? list.length, list.length), 0, VALUES);
  return list;
}
const areaList = (p, area) => (area === 'values' ? p.values.map((v) => v.field) : area === 'filter' ? pageFields(p) : axisList(p, area));

function setAxis(p, axis, list) {
  const i = list.indexOf(VALUES);
  p[axis] = list.filter((x) => x !== VALUES);
  if (i >= 0) {
    p.valuesOnRows = axis === 'rows';
    if (i < p[axis].length) p.valuesAt = i; else delete p.valuesAt;
  }
}

/** Sorting and filtering by a value follows the value to its new place (`map[old]`), or goes with it. */
function renumber(p, map) {
  for (const f of p.fields ?? []) {
    if (f.sortBy !== undefined) { if (map[f.sortBy] === undefined) { delete f.sortBy; delete f.sort; } else f.sortBy = map[f.sortBy]; }
    for (const k of ['value', 'top']) if (f[k]) { const to = map[f[k].by ?? 0]; if (to === undefined) delete f[k]; else f[k].by = to; }
  }
}

function takeOut(p, area, i) {
  if (area === 'values') {
    const map = {};
    p.values.forEach((_, n) => { if (n !== i) map[n] = n > i ? n - 1 : n; });
    renumber(p, map);
    return p.values.splice(i, 1)[0];
  }
  const f = areaList(p, area)[i];
  if (area !== 'filter') setAxis(p, area, areaList(p, area).filter((_, n) => n !== i));
  if (f !== VALUES && !(p.slicerFields ?? []).includes(f)) p.filters = p.filters.filter((x) => x.field !== f);
  return f;
}

function putIn(p, area, what, at = Infinity) {
  if (area === 'values') {
    const v = typeof what === 'string' ? { field: what, func: 'sum' } : what;
    const i = Math.min(at, p.values.length);
    const map = {};
    p.values.forEach((_, n) => { map[n] = n >= i ? n + 1 : n; });
    renumber(p, map);
    p.values.splice(i, 0, v);
    return;
  }
  if (area === 'filter') {
    if (p.slicerFields) p.slicerFields = p.slicerFields.filter((x) => x !== what);
    const old = p.filters.find((x) => x.field === what) ?? { field: what, items: null };
    const pages = pageFields(p).filter((x) => x !== what);
    const rest = p.filters.filter((x) => x.field !== what);
    const before = pages[at];
    rest.splice(before === undefined ? rest.length : rest.findIndex((x) => x.field === before), 0, old);
    p.filters = rest;
    return;
  }
  const list = areaList(p, area);
  list.splice(Math.min(at, list.length), 0, what);
  setAxis(p, area, list);
}

/** Takes a field off the rows, columns and filters (its chosen items stay). */
function unplace(p, f) {
  p.rows = axisWithout(p, 'rows', f);
  p.cols = axisWithout(p, 'cols', f);
}
function axisWithout(p, axis, f) { setAxis(p, axis, axisList(p, axis).filter((x) => x !== f)); return p[axis]; }

/** Moves a field or a chip: `from` is { area, i } or { field }. */
function moved(p0, from, area, at) {
  const p = copy(p0);
  let what = from.field;
  if (from.area) {
    what = areaList(p, from.area)[from.i];
    if (what === VALUES && area !== 'rows' && area !== 'cols') return null;
    if (from.area === 'values') {
      const v = takeOut(p, 'values', from.i);
      if (area === 'values') { putIn(p, area, v, at > from.i ? at - 1 : at); return p; }
      what = v.field;
      if ((p.calc ?? []).some((c) => !c.field && c.name === what)) return null;
    } else if (area === from.area && at > from.i) at -= 1;
  } else if (area !== 'values' && (p.calc ?? []).some((c) => !c.field && c.name === what)) return null;
  if (what === VALUES) { setAxis(p, from.area, areaList(p, from.area).filter((x) => x !== VALUES)); const list = [...p[area]]; list.splice(at, 0, VALUES); setAxis(p, area, list); return p; }
  if (area !== 'values') unplace(p, what);
  else if (from.area) takeOut(p, from.area, from.i);
  putIn(p, area, what, at);
  return p;
}

/** A field's settings with `patch` (undefined takes a setting away); a field with none left has no entry. */
function withSettings(p0, f, patch) {
  const p = copy(p0);
  const one = { ...(settingsOf(p, f) ?? {}), ...patch, field: f };
  for (const [k, v] of Object.entries(one)) if (v === undefined || v === '' || (Array.isArray(v) && !v.length && k !== 'subtotals')) delete one[k];
  p.fields = (p.fields ?? []).filter((x) => !same(x.field, f));
  if (Object.keys(one).length > 1) p.fields.push(one);
  return p;
}
function withItems(p, f, items) {
  const on = isOn(p, f);
  const had = p.filters.find((x) => x.field === f);
  const next = { ...(had ?? { field: f }), items };
  if (had) p.filters = p.filters.map((x) => (x === had ? next : x)).filter((x) => x !== next || !on || items || x.days || x.period);
  else if (items || !on) p.filters.push(next);
  return p;
}

/** A period that goes with the day (this month …) or comes back every year (May …), or none. */
function withPeriod(p, f, period) {
  const had = p.filters.find((x) => x.field === f);
  if (had) { const next = { ...had }; if (period) { next.period = period; delete next.days; } else if (next.period) { delete next.period; delete next.days; } p.filters = p.filters.map((x) => (x === had ? next : x)).filter((x) => x !== next || !isOn(p, f) || x.items || x.days || x.period); } else if (period) p.filters.push({ field: f, period });
  return p;
}

// ───────────────────────── what is drawn over the cells

/** The fold buttons and field drop-downs of the sheet shown, asked from the core when the tables change. */
function marks(ed) {
  const pivots = ed.sheet?.pivots;
  if (!pivots?.length) return null;
  const now = ed.pivotMarks;
  if (now?.pivots !== pivots) {
    // Until the answer is there the old buttons stay (they are on the same cells most of the time).
    ed.pivotMarks = { pivots, folds: now?.sheet === ed.sheetIndex ? now.folds : new Map(), menus: now?.sheet === ed.sheetIndex ? now.menus : new Map(), sheet: ed.sheetIndex };
    const mine = ed.pivotMarks;
    mine.ready = ed.ctx.core('sheet.pivotFolds', { id: ed.id, sheet: ed.sheetIndex }).then((x) => {
      mine.folds = new Map(x.folds.map((f) => [`${f.r},${f.c}`, f]));
      mine.menus = new Map(x.menus.map((f) => [`${f.r},${f.c}`, f]));
      if (ed.pivotMarks === mine) ed.draw();
    }).catch(() => {});
  }
  return ed.pivotMarks;
}

const foldSize = (ed, h) => Math.max(7, Math.min(11 * ed.zoom, h - 6));
function foldBox(ed, box, r, c) {
  const s = foldSize(ed, box.h);
  const indent = ed.style(ed.cell(r, c) ?? {})?.indent ?? 0;
  return { x: box.x + (3 + indent * 9) * ed.zoom, y: box.y + (box.h - s) / 2, s };
}
const menuSize = (h) => Math.max(8, Math.min(16, h - 4));

function paint(ed, ctx, first, last, at) {
  const m = marks(ed);
  if (!m) return;
  const g = ed.geo;
  const each = (map, draw) => { for (const x of map.values()) if (x.r >= first.r && x.r <= last.r && x.c >= first.c && x.c <= last.c && g.w(x.c) > 12 && g.h(x.r) > 8) { const p = at(g.x(x.c), g.y(x.r)); draw(x, { x: p.x, y: p.y, w: g.w(x.c), h: g.h(x.r) }); } };
  ctx.lineWidth = 1;
  each(m.folds, (x, box) => {
    const b = foldBox(ed, box, x.r, x.c);
    const px = Math.round(b.x) + 0.5; const py = Math.round(b.y) + 0.5; const s = Math.round(b.s);
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#8a929e';
    ctx.fillRect(px, py, s, s); ctx.strokeRect(px, py, s, s);
    ctx.strokeStyle = '#333333';
    ctx.beginPath();
    ctx.moveTo(px + 2, py + s / 2); ctx.lineTo(px + s - 2, py + s / 2);
    if (x.collapsed) { ctx.moveTo(px + s / 2, py + 2); ctx.lineTo(px + s / 2, py + s - 2); }
    ctx.stroke();
  });
  each(m.menus, (x, box) => {
    const s = menuSize(box.h);
    const bx = box.x + box.w - s - 2; const by = box.y + (box.h - s) / 2;
    ctx.fillStyle = x.on ? '#2f5496' : '#f3f4f6'; ctx.strokeStyle = '#9aa3af';
    ctx.fillRect(bx, by, s, s); ctx.strokeRect(bx + 0.5, by + 0.5, s - 1, s - 1);
    ctx.fillStyle = x.on ? '#ffffff' : '#444444';
    ctx.beginPath(); ctx.moveTo(bx + s / 2 - 4, by + s / 2 - 2); ctx.lineTo(bx + s / 2 + 4, by + s / 2 - 2); ctx.lineTo(bx + s / 2, by + s / 2 + 3); ctx.fill();
  });
}

/** The fold button or drop-down under a point: { fold } | { menu, box }. */
function hitMark(ed, p) {
  const m = ed.mode === 'ready' ? marks(ed) : null;
  if (!m || (!m.folds.size && !m.menus.size)) return null;
  const h = ed.hit(p.x, p.y);
  if (h.header) return null;
  const key = `${h.r},${h.c}`;
  const fold = m.folds.get(key); const menu = m.menus.get(key);
  if (!fold && !menu) return null;
  const box = ed.cellRect(h.r, h.c);
  if (fold) { const b = foldBox(ed, box, h.r, h.c); if (p.x >= b.x - 2 && p.x <= b.x + b.s + 2 && p.y >= b.y - 2 && p.y <= b.y + b.s + 2) return { fold }; }
  if (menu && p.x >= box.x + box.w - menuSize(box.h) - 2) return { menu, box };
  return null;
}

/** The part that has the commands (set by pivotsPart); the hooks below call it. */
let part = null;

SheetEditor.hooks.cells.push(paint);
SheetEditor.hooks.pad.push((ed, r, c, h) => { const f = ed.pivotMarks?.sheet === ed.sheetIndex && ed.sheet.pivots?.length ? ed.pivotMarks.folds.has(`${r},${c}`) : false; return f ? foldSize(ed, h) + 3 * ed.zoom : 0; });
SheetEditor.hooks.hover.push((ed, p) => (hitMark(ed, p) ? 'pointer' : ''));
SheetEditor.hooks.down.push((ed, event, p) => {
  const hit = hitMark(ed, p);
  if (!hit) return false;
  if (hit.fold) {
    const f = hit.fold;
    ed.select(f.r, f.c);
    ed.apply('pivotExpand', [{ op: 'pivotExpand', sheet: ed.sheetIndex, id: f.id, field: f.field, item: f.item, collapsed: !f.collapsed }]);
  } else {
    ed.select(hit.menu.r, hit.menu.c);
    part?.fieldMenu(hit.menu, ed.below(hit.box, hit.box.x + hit.box.w - 18));
  }
  return true;
});
SheetEditor.hooks.dbl.push((ed, event, h) => {
  if (!part || !(ed.sheet.pivots ?? []).some((p) => p.range && h.r >= p.range.r1 && h.r <= p.range.r2 && h.c >= p.range.c1 && h.c <= p.range.c2)) return false;
  ed.select(h.r, h.c);
  part.opened(h.r, h.c);
  return true;
});

// ───────────────────────── commands, menus and the panel

/**
 * The pivot table part of the spreadsheet's commands. `ctx`: { app, ed, S, has, C, currentRegion, panelState }.
 */
export function pivotsPart(ctx) {
  const { app, ed, S, has, C, currentRegion, panelState } = ctx;

  /** The pivot table under the active cell (or `r`, `c`). */
  function pivotAt(r = ed()?.sel.active.r, c = ed()?.sel.active.c) {
    const e = ed();
    return e ? (e.sheet.pivots ?? []).find((p) => p.range && r >= p.range.r1 && r <= p.range.r2 && c >= p.range.c1 && c <= p.range.c2) ?? null : null;
  }
  const inPivot = () => has() && Boolean(pivotAt());
  const fieldsOf = (pivot) => app.core('sheet.pivotFields', { id: ed().id, sheet: S(), pivot }).catch(() => ({ fields: [], items: [], labels: [], kinds: [], by: [], limits: [], calc: [] }));
  const cellAt = (r, c) => app.core('sheet.pivotCell', { id: ed().id, sheet: S(), r, c }).catch(() => null);
  const activeCell = () => { const a = ed().sel.active; return cellAt(a.r, a.c); };
  const op = (label, p, what) => ed().apply(label, [{ op: label, sheet: S(), id: p.id, ...what }]);
  const save = (label, p) => ed().apply(label, [{ op: 'pivot', sheet: S(), id: p.id, pivot: { ...p, range: null } }]);

  /** The table being changed: the one on the sheet, or the dialog's draft. */
  const live = { get: pivotAt, set: (label, p) => save(label, p) };
  let draft = null;

  /** A dialog that comes back with what was entered while the core refuses it. */
  async function ask(store, label, start, show) {
    for (let p = start; p;) {
      p = await show(p);
      if (!p || await store.set(label, p) !== false) return;
    }
  }

  // ── the field list and the four areas (in the dialog and in the panel)

  const roleOf = (p, f) => (p.rows.includes(f) ? 'rows' : p.cols.includes(f) ? 'cols' : p.values.some((v) => v.field === f) ? 'values' : pageFields(p).includes(f) ? 'filter' : '');
  const calcFields = (p) => (p.calc ?? []).filter((c) => !c.field).map((c) => c.name);
  const allFields = (p, info) => [...info.fields, ...calcFields(p)];

  function buildHtml(p, info) {
    if (!info.fields.length) return `<p class="muted">${escapeHtml(t('sheet.pv.noFields'))}</p>`;
    const calc = calcFields(p);
    const list = allFields(p, info).map((f, i) => {
      const roles = calc.includes(f) && i >= info.fields.length ? ['', 'values'] : ['', 'rows', 'cols', 'values', 'filter'];
      const glyph = i >= info.fields.length ? 'shFunction' : info.by[i] ? 'shGroup' : { date: 'shDateLong', number: 'shNumber' }[info.kinds[i]] ?? 'tag';
      return `<div class="pv-field" data-pv-drag="field:${i}" data-pv-name="${escapeHtml(f)}">${icon(glyph)}<span class="pv-name" title="${escapeHtml(f)}">${escapeHtml(f)}</span><select data-f="pvRole:${i}" data-pv-role="${i}" aria-label="${escapeHtml(f)}">${roles.map((id) => opt(id, t(`sheet.pv.role.${id || 'none'}`), roleOf(p, f))).join('')}</select></div>`;
    }).join('');
    const chip = (area, f, i) => {
      const v = area === 'values' ? p.values[i] : null;
      const name = f === VALUES ? `Σ ${t('sheet.pv.role.values')}` : v ? v.name || v.field : captionOf(p, f);
      const mark = f !== VALUES && !v && (p.filters.some((x) => x.field === f && (x.items || x.days || x.period)) || ['label', 'value', 'top'].some((k) => settingsOf(p, f)?.[k])) ? icon('filter', 'icon pv-mark') : '';
      return `<div class="pv-chip" data-pv-drag="${area}:${i}" data-pv-name="${escapeHtml(name)}"><span class="pv-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>${mark}${v ? `<select data-f="pvFunc:${i}" data-pv-func="${i}" aria-label="${escapeHtml(t('sheet.pv.func'))}">${PIVOT_FUNCS.map((id) => opt(id, funcName(id), v.func ?? 'sum')).join('')}</select>` : ''}<button type="button" class="icon-button" data-act="pvChip:${area}:${i}" title="${escapeHtml(t('sheet.pv.chipMenu'))}" aria-label="${escapeHtml(t('sheet.pv.chipMenu'))}">${icon('chevronDown')}</button></div>`;
    };
    const areas = AREAS.map(([area, glyph]) => `<div class="pv-area" data-pv-area="${area}"><h5>${icon(glyph)}<span>${escapeHtml(t(`sheet.pv.role.${area}`))}</span></h5><div class="pv-chips">${areaList(p, area).map((f, i) => chip(area, f, i)).join('') || `<span class="pv-hint">${escapeHtml(t('sheet.pv.dropHere'))}</span>`}</div></div>`).join('');
    return `<div class="pv-build"><div class="pv-list">${list}</div><div class="pv-areas">${areas}</div></div>`;
  }

  function setRole(store, info, i, role) {
    const p = store.get();
    const f = p && allFields(p, info)[i];
    if (!f) return;
    const next = copy(p);
    unplace(next, f);
    // Going to another axis or to the filters keeps the chosen items.
    if (!role || role === 'values') for (let n; (n = pageFields(next).indexOf(f)) >= 0;) takeOut(next, 'filter', n);
    for (let n; (n = next.values.findIndex((v) => v.field === f)) >= 0;) takeOut(next, 'values', n);
    if (role) putIn(next, role, f);
    store.set('pivotEdit', next);
  }

  function setFunc(store, i, func) {
    const next = copy(store.get());
    if (next.values[i]) { next.values[i].func = func; store.set('pivotEdit', next); }
  }

  /** The menu of a field in an area. */
  function chipMenu(store, area, i, anchor) {
    const p = store.get();
    const list = p ? areaList(p, area) : [];
    const f = list[i];
    if (f === undefined) return;
    const go = (to, at) => () => { const next = moved(p, { area, i }, to, at); if (next) store.set('pivotEdit', next); };
    const calc = calcFields(p).includes(f);
    const items = [
      { label: t('sheet.pv.up'), icon: 'shPivotItemUp', disabled: i === 0, run: go(area, i - 1) },
      { label: t('sheet.pv.down'), icon: 'shPivotItemDown', disabled: i >= list.length - 1, run: go(area, i + 2) },
      'sep',
      ...AREAS.filter(([a]) => a !== area && (f !== VALUES || a === 'rows' || a === 'cols') && !calc).map(([a, glyph]) => ({ label: t(`sheet.pv.to.${a}`), icon: glyph, run: go(a, Infinity) })),
    ];
    if (f !== VALUES) {
      items.push('sep', area === 'values'
        ? { label: t('sheet.pv.valueSettings'), icon: 'shPivotValue', run: () => valueDialog(store, i) }
        : { label: t('sheet.pv.fieldSettings'), icon: 'shPivotField', run: () => fieldDialog(store, f) });
      if (area === 'values' && !calc) items.push({ label: t('sheet.pv.again'), icon: 'copy', run: () => { const next = copy(p); putIn(next, 'values', { ...next.values[i], name: '' }, i + 1); store.set('pivotEdit', next); } });
      items.push({ label: t('sheet.pv.remove'), icon: 'trash', run: () => { const next = copy(p); takeOut(next, area, i); store.set('pivotEdit', next); } });
    }
    showMenu(items, anchor);
  }

  // Fields and chips are dragged between the areas (and out of them, which takes them away).
  document.addEventListener('pointerdown', (ev) => {
    const el = ev.button === 0 ? ev.target.closest?.('[data-pv-drag]') : null;
    if (!el || ev.target.closest('button, select, .icon-select')) return;
    const host = el.closest('.pv-dialog, #right-panel');
    const store = host?.classList.contains('pv-dialog') ? draft : live;
    if (!host || !store) return;
    const [area, n] = el.dataset.pvDrag.split(':');
    const x0 = ev.clientX; const y0 = ev.clientY;
    let ghost = null; let drop = null;
    const clear = () => host.querySelectorAll('.pv-over, .pv-before').forEach((x) => x.classList.remove('pv-over', 'pv-before'));
    const move = (e) => {
      if (!ghost) {
        if (Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) < 5) return;
        ghost = document.createElement('div');
        ghost.className = 'pv-ghost';
        ghost.textContent = el.dataset.pvName;
        document.body.append(ghost);
      }
      e.preventDefault();
      ghost.style.transform = `translate(${e.clientX + 10}px, ${e.clientY + 8}px)`;
      clear();
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-pv-area]');
      drop = null;
      if (!over || !host.contains(over)) return;
      const chips = [...over.querySelectorAll('.pv-chip')];
      const at = chips.findIndex((c) => { const b = c.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
      drop = { area: over.dataset.pvArea, at: at < 0 ? chips.length : at };
      over.classList.add('pv-over');
      if (at >= 0) chips[at].classList.add('pv-before');
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      clear();
      if (!ghost) return;
      ghost.remove();
      const p = store.get();
      if (!p) return;
      const from = area === 'field' ? { field: el.dataset.pvName } : { area, i: Number(n) };
      let next = null;
      if (drop) next = moved(p, from, drop.area, drop.at);
      else if (from.area && areaList(p, area)[from.i] !== VALUES) { next = copy(p); takeOut(next, area, from.i); }
      if (next) store.set('pivotEdit', next);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  });

  // ── the dialogs

  async function pivotDialog(existing = null) {
    const e = ed();
    let range = e.range;
    if (!existing && range.r1 === range.r2 && range.c1 === range.c2) range = currentRegion(e, range.r1, range.c1);
    let p = existing ? { values: [], filters: [], rows: [], cols: [], ...copy(existing) } : { source: `${e.quotedSheet()}!${rangeName(range)}`, rows: [], cols: [], values: [], filters: [], subtotals: true, rowTotals: true, colTotals: true };
    let place = 'new'; let where = `${colName(Math.min(MAX_COLS - 1, range.c2 + 2))}${range.r1 + 1}`;
    const outer = draft;
    for (;;) {
      let info = await fieldsOf(p);
      let box = null;
      const render = () => { box.querySelector('.pv-fields').innerHTML = buildHtml(p, info); };
      draft = {
        get: () => p,
        set: async (_label, next) => {
          const other = next.source !== p.source || JSON.stringify([next.groups, next.calc]) !== JSON.stringify([p.groups, p.calc]);
          p = next;
          if (other) info = await fieldsOf(p);
          render();
          return true;
        },
      };
      const v = await bodyDialog({
        title: t(existing ? 'sheet.pivotEdit' : 'sheet.pivot'), glyph: existing ? 'shPivotEdit' : 'shPivot', width: 720,
        body: `<div class="pv-dialog">${formRows([
          formRow('table', t('sheet.pv.source'), `<input type="text" data-pv="source" value="${escapeHtml(p.source)}" spellcheck="false"/>`),
          existing ? '' : formRow('pageAdd', t('sheet.pv.place'), `<select data-pv="place">${opt('new', t('sheet.pv.newSheet'), place)}${opt('here', t('sheet.pv.thisSheet'), place)}</select><input type="text" data-pv="at" value="${escapeHtml(where)}" spellcheck="false"/>`),
        ], 150)}<h4 class="dialog-section">${icon('list')}${escapeHtml(t('sheet.pv.fields'))}</h4><div class="pv-fields">${buildHtml(p, info)}</div>
          <div class="insp-buttons pv-more">${[['options', 'shPivotLayout', 'sheet.pv.layout'], ['style', 'shPivotStyle', 'sheet.pv.style'], ['calc', 'shPivotCalcField', 'sheet.pv.calcField'], ['item', 'shPivotCalcItem', 'sheet.pv.calcItem']].map(([id, glyph, key]) => `<button type="button" class="insp-cmd insp-button" data-pv-more="${id}" title="${escapeHtml(t(key))}">${icon(glyph)}<span>${escapeHtml(t(key))}</span></button>`).join('')}</div></div>`,
        onMount: (b) => {
          box = b;
          b.addEventListener('change', (ev) => {
            const el = ev.target;
            if (el.matches('[data-pv="source"]')) draft.set('', { ...p, source: el.value.trim() });
            else if (el.matches('[data-pv-role]')) setRole(draft, info, Number(el.dataset.pvRole), el.value);
            else if (el.matches('[data-pv-func]')) setFunc(draft, Number(el.dataset.pvFunc), el.value);
          });
          b.addEventListener('click', (ev) => {
            const act = ev.target.closest('[data-act^="pvChip:"]');
            if (act) { const [, area, i] = act.dataset.act.split(':'); chipMenu(draft, area, Number(i), act); return; }
            const more = ev.target.closest('[data-pv-more]')?.dataset.pvMore;
            if (more === 'options') optionsDialog(draft);
            if (more === 'style') styleDialog(draft);
            if (more === 'calc') calcDialog(draft, '');
            if (more === 'item') calcDialog(draft, p.rows[0] ?? p.cols[0] ?? info.fields[0] ?? '');
          });
        },
        read: (b) => {
          if (!p.values.length && !p.rows.length && !p.cols.length) { app.notify('warning', t('sheet.pv.pickField')); return null; }
          place = b.querySelector('[data-pv="place"]')?.value ?? 'here';
          where = b.querySelector('[data-pv="at"]')?.value ?? '';
          return { source: b.querySelector('[data-pv="source"]').value.trim() };
        },
      });
      draft = outer;
      if (!v) return;
      p = { ...p, source: v.source };
      if (existing) { if (await save('pivotEdit', p)) return; continue; }
      if (place === 'new') {
        const at = S() + 1;
        if (!await e.apply('pivot', [{ op: 'addSheet', at }, { op: 'pivot', sheet: at, id: '', pivot: { ...p, r: pageFields(p).length ? 0 : 2, c: 0 } }])) continue;
        if (e.sheetIndex === at) e.select(2, 0);
        return;
      }
      const at = parseRange(where) ?? { r1: 0, c1: 0 };
      if (await e.apply('pivot', [{ op: 'pivot', sheet: S(), id: '', pivot: { ...p, r: at.r1, c: at.c1 } }])) return;
    }
  }

  const checkRow = (attr, on, label) => `<label class="check-row"><input type="checkbox" ${attr} ${on ? 'checked' : ''}/><span>${escapeHtml(label)}</span></label>`;
  const sw = (attr, on) => `<label class="switch-wrap"><input type="checkbox" ${attr} ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
  const head = (glyph, key) => `<h4 class="dialog-section">${icon(glyph)}${escapeHtml(t(key))}</h4>`;
  const valueOpts = (p, cur) => p.values.map((v, i) => opt(i, valueName(v), cur ?? 0)).join('');

  /** How a field is named, sorted, filtered and totalled. */
  function fieldDialog(store, field) {
    return ask(store, 'pivotField', store.get(), async (p) => {
      const info = await fieldsOf(p);
      const at = info.fields.findIndex((f) => same(f, field));
      if (at < 0) return null;
      const on = isOn(p, field);
      const axis = p.rows.includes(field) ? p.rows : p.cols;
      const outer = on && axis.indexOf(field) < axis.length - 1;
      const s = settingsOf(p, field) ?? {};
      const chosen = p.filters.find((f) => f.field === field)?.items ?? null;
      const items = info.items[at] ?? []; const labels = info.labels[at] ?? items;
      const isDate = info.kinds[at] === 'date';
      const period = p.filters.find((f) => f.field === field)?.period ?? '';
      // Sorted by a value: which column (or row) of the table says the order.
      const across = p.rows.includes(field) ? p.cols : p.rows;
      const places = [{ at: [], name: t('sheet.pv.sortAt.total') }];
      for (const f of across) { const i = info.fields.findIndex((x) => same(x, f)); for (const [n, it] of (info.items[i] ?? []).entries()) places.push({ at: [{ field: f, item: it }], name: `${captionOf(p, f)}: ${info.labels[i]?.[n] || it || t('sheet.blanks')}` }); }
      const nowAt = JSON.stringify(s.sortAt ?? []);
      if (!places.some((x) => JSON.stringify(x.at) === nowAt)) places.push({ at: s.sortAt, name: s.sortAt.map((x) => `${captionOf(p, x.field)}: ${x.item}`).join(' · ') });
      const test = (kind, ops) => `<select data-pv-${kind}="op">${opt('', t('sheet.pv.noFilter'), s[kind]?.op ?? '')}${ops.map((o) => opt(o, t(`sheet.pv.test.${o}`), s[kind]?.op ?? '')).join('')}</select><input type="text" data-pv-${kind}="a" value="${escapeHtml(s[kind]?.a ?? '')}" aria-label="${escapeHtml(t('sheet.pv.compareWith'))}"/><input type="text" data-pv-${kind}="b" value="${escapeHtml(s[kind]?.b ?? '')}" aria-label="${escapeHtml(t('sheet.pv.compareTo'))}"/>`;
      const own = s.subtotals;
      return bodyDialog({
        title: `${t('sheet.pv.fieldSettings')} · ${field}`, glyph: 'shPivotField', width: 620,
        body: `<div class="pv-settings">${formRows([
          formRow('textTool', t('sheet.pv.caption'), `<input type="text" data-pv-s="caption" value="${escapeHtml(s.caption ?? '')}" placeholder="${escapeHtml(field)}"/>`),
          on ? formRow('sort', t('sheet.pv.sort'), `<select data-pv-s="sort">${['asc', 'desc', 'manual'].map((x) => opt(x, t(`sheet.pv.sort.${x}`), s.sort || 'asc')).join('')}</select><select data-pv-s="sortBy">${opt('', t('sheet.pv.sort.labels'), s.sortBy ?? '')}${p.values.map((v, i) => opt(i, valueName(v), s.sortBy ?? '')).join('')}</select>`) : '',
          on && p.values.length && places.length > 1 ? formRow(p.rows.includes(field) ? 'colRight' : 'rowBelow', t('sheet.pv.sortAt'), `<select data-pv-s="sortAt">${places.map((x, i) => opt(i, x.name, places.findIndex((y) => JSON.stringify(y.at) === nowAt))).join('')}</select>`) : '',
        ], 130)}
        ${head('filter', 'sheet.pv.items')}
        <div class="pv-item-tools"><input type="text" data-pv-find placeholder="${escapeHtml(t('sheet.pv.findItem'))}" aria-label="${escapeHtml(t('sheet.pv.findItem'))}"/><button type="button" class="button" data-pv-all="1">${icon('check')}<span>${escapeHtml(t('sheet.pv.checkAll'))}</span></button><button type="button" class="button" data-pv-all="">${icon('clear')}<span>${escapeHtml(t('sheet.pv.checkNone'))}</span></button></div>
        <div class="filter-values pv-items">${items.map((it, i) => checkRow(`data-pv-item="${i}"`, !chosen || chosen.includes(it), labels[i] || t('sheet.blanks'))).join('')}</div>
        ${isDate ? `${head('calendar', 'sheet.pv.datePeriod')}${formRows([formRow('calendar', t('sheet.pv.period'), `<select data-pv-s="period">${opt('', t('sheet.pv.noFilter'), period)}${[...FILTER_PERIODS, ...MONTH_PERIODS].map((x) => opt(x, periodName(x), period)).join('')}</select>`)], 130)}` : ''}
        ${on ? `${head('shPivotSortAsc', 'sheet.pv.filters')}${formRows([
          formRow('textTool', t('sheet.pv.labelFilter'), test('label', LABEL_TESTS)),
          p.values.length ? formRow('shNumber', t('sheet.pv.valueFilter'), test('value', VALUE_TESTS)) : '',
          p.values.length ? formRow('shSum', t('sheet.pv.valueFilterBy'), `<select data-pv-value="by">${valueOpts(p, s.value?.by)}</select>`) : '',
          p.values.length ? formRow('shTopBottom', t('sheet.pv.top'), `<select data-pv-top="side">${opt('', t('sheet.pv.noFilter'), s.top ? 'x' : '')}${opt('top', t('sheet.pv.top.top'), s.top && !s.top.bottom ? 'top' : 'x')}${opt('bottom', t('sheet.pv.top.bottom'), s.top?.bottom ? 'bottom' : 'x')}</select><input type="number" data-pv-top="n" min="0" step="any" value="${s.top?.n ?? 10}" aria-label="${escapeHtml(t('sheet.pv.top.n'))}"/><select data-pv-top="kind">${['items', 'percent', 'sum'].map((k) => opt(k, t(`sheet.pv.top.${k}`), s.top?.kind || 'items')).join('')}</select>`) : '',
          p.values.length ? formRow('shSum', t('sheet.pv.topBy'), `<select data-pv-top="by">${valueOpts(p, s.top?.by)}</select>`) : '',
        ], 130)}` : ''}
        ${outer ? `${head('shSubtotal', 'sheet.pv.subtotals')}${formRows([formRow('shSubtotal', t('sheet.pv.subtotals'), `<select data-pv-s="subs">${[['', 'asTable'], ['auto', 'auto'], ['none', 'none'], ['own', 'own']].map(([id, key]) => opt(id, t(`sheet.pv.subs.${key}`), !own ? '' : !own.length ? 'none' : own.length === 1 && own[0] === 'auto' ? 'auto' : 'own')).join('')}</select>`)], 130)}<div class="pv-subs">${PIVOT_FUNCS.map((f) => checkRow(`data-pv-sub="${f}"`, own?.includes(f), funcName(f))).join('')}</div>` : ''}</div>`,
        onMount: (box) => {
          const sync = () => {
            const subs = box.querySelector('[data-pv-s="subs"]');
            box.querySelectorAll('[data-pv-sub]').forEach((x) => { x.disabled = subs?.value !== 'own'; });
            for (const k of ['label', 'value']) {
              const o = box.querySelector(`[data-pv-${k}="op"]`);
              if (!o) continue;
              box.querySelector(`[data-pv-${k}="a"]`).disabled = !o.value;
              box.querySelector(`[data-pv-${k}="b"]`).disabled = !/etween$/.test(o.value);
            }
            const by = box.querySelector('[data-pv-value="by"]');
            if (by) by.disabled = !box.querySelector('[data-pv-value="op"]').value;
            const side = box.querySelector('[data-pv-top="side"]');
            if (side) for (const k of ['n', 'kind', 'by']) box.querySelector(`[data-pv-top="${k}"]`).disabled = !side.value;
            const sort = box.querySelector('[data-pv-s="sort"]');
            const sortBy = box.querySelector('[data-pv-s="sortBy"]');
            if (sort) sortBy.disabled = sort.value === 'manual';
            const sortAt = box.querySelector('[data-pv-s="sortAt"]');
            if (sortAt) sortAt.disabled = sortBy.disabled || sortBy.value === '';
          };
          sync();
          box.addEventListener('change', sync);
          box.querySelector('[data-pv-find]').addEventListener('input', (ev) => { const q = ev.target.value.trim().toLowerCase(); box.querySelectorAll('.pv-items .check-row').forEach((x) => { x.hidden = !x.textContent.toLowerCase().includes(q); }); });
          box.addEventListener('click', (ev) => {
            const all = ev.target.closest('[data-pv-all]');
            if (all) box.querySelectorAll('.pv-items .check-row:not([hidden]) input').forEach((x) => { x.checked = Boolean(all.dataset.pvAll); });
          });
        },
        read: (box) => {
          const g = (sel) => box.querySelector(`[data-pv-${sel}]`)?.value;
          const picked = items.filter((_, i) => box.querySelector(`[data-pv-item="${i}"]`).checked);
          if (items.length && !picked.length) { app.notify('warning', t('sheet.pv.noneChecked')); return null; }
          const patch = { caption: g('s="caption"').trim() };
          if (on) {
            const sort = g('s="sort"'); const by = sort === 'manual' ? '' : g('s="sortBy"');
            patch.sort = sort === 'asc' && by === '' ? undefined : sort;
            patch.sortBy = by === '' ? undefined : Number(by);
            const sortAt = g('s="sortAt"');
            patch.sortAt = by === '' ? undefined : sortAt === undefined ? s.sortAt : places[Number(sortAt)].at;
            patch.order = sort === 'manual' ? (s.order?.length ? s.order : items) : undefined;
            const cond = (k) => { const o = g(`${k}="op"`); if (!o) return undefined; const x = { op: o, a: g(`${k}="a"`).trim() }; if (/etween$/.test(o)) x.b = g(`${k}="b"`).trim(); return x; };
            patch.label = cond('label');
            if (p.values.length) {
              patch.value = cond('value');
              if (patch.value) patch.value.by = Number(g('value="by"'));
              const side = g('top="side"');
              patch.top = side ? { n: Math.max(0, Number(g('top="n"')) || 0), kind: g('top="kind"'), bottom: side === 'bottom', by: Number(g('top="by"')) } : undefined;
            }
            if (outer) { const how = g('s="subs"'); patch.subtotals = how === '' ? undefined : how === 'none' ? [] : how === 'auto' ? ['auto'] : PIVOT_FUNCS.filter((f) => box.querySelector(`[data-pv-sub="${f}"]`).checked); }
          }
          const next = withItems(withSettings(p, field, patch), field, picked.length === items.length ? null : picked);
          return isDate ? withPeriod(next, field, g('s="period"')) : next;
        },
      });
    });
  }

  /** How a value is summed, shown and formatted. */
  function valueDialog(store, index) {
    return ask(store, 'pivotValue', store.get(), async (p) => {
      const v = p.values[index];
      if (!v) return null;
      const info = await fieldsOf(p);
      const axis = [...p.rows, ...p.cols];
      const list = (f) => { const i = info.fields.indexOf(f); return i < 0 ? [] : (info.items[i] ?? []).map((x, n) => [x, info.labels[i]?.[n] || x || t('sheet.blanks')]); };
      const itemOpts = (f, cur) => `${opt('@previous', t('sheet.pv.previous'), cur)}${opt('@next', t('sheet.pv.next'), cur)}${list(f).map(([x, l]) => opt(x, l, cur)).join('')}`;
      const fmt = v.numFmt ?? '';
      return bodyDialog({
        title: `${t('sheet.pv.valueSettings')} · ${v.field}`, glyph: 'shPivotValue', width: 540,
        body: `<div class="pv-settings">${formRows([
          formRow('shSum', t('sheet.pv.func'), `<select data-pv-v="func">${PIVOT_FUNCS.map((f) => opt(f, funcName(f), v.func ?? 'sum')).join('')}</select>`),
          formRow('textTool', t('sheet.pv.caption'), `<input type="text" data-pv-v="name" value="${escapeHtml(v.name ?? '')}" placeholder="${escapeHtml(valueName({ ...v, name: '' }))}"/>`),
          formRow('percent', t('sheet.pv.showAs'), `<select data-pv-v="showAs">${SHOW_AS.map((x) => opt(x, t(`sheet.pv.as.${x || 'none'}`), v.showAs ?? '')).join('')}</select>`),
          formRow('tag', t('sheet.pv.baseField'), `<select data-pv-v="baseField">${axis.map((f) => opt(f, captionOf(p, f), v.baseField ?? '')).join('')}</select>`),
          formRow('list', t('sheet.pv.baseItem'), `<select data-pv-v="baseItem">${itemOpts(v.baseField || axis[0], v.baseItem ?? '@previous')}</select>`),
          formRow('shNumGeneral', t('sheet.numberFormat'), `<select data-pv-v="fmt">${opt('', t('sheet.pv.fmtSource'), fmt)}${FORMATS.map((f) => opt(f, f, fmt)).join('')}${opt('custom', t('sheet.pv.fmtCustom'), fmt && !FORMATS.includes(fmt) ? 'custom' : 'x')}</select><input type="text" data-pv-v="custom" value="${escapeHtml(fmt)}" spellcheck="false" aria-label="${escapeHtml(t('sheet.pv.fmtCustom'))}"/>`),
        ], 140)}</div>`,
        onMount: (box) => {
          const el = (k) => box.querySelector(`[data-pv-v="${k}"]`);
          const sync = () => {
            el('baseField').disabled = !NEEDS_FIELD.includes(el('showAs').value);
            el('baseItem').disabled = !NEEDS_ITEM.includes(el('showAs').value);
            el('custom').disabled = el('fmt').value !== 'custom';
          };
          sync();
          box.addEventListener('change', (ev) => {
            if (ev.target === el('baseField')) el('baseItem').innerHTML = itemOpts(el('baseField').value, '@previous');
            sync();
          });
        },
        read: (box) => {
          const g = (k) => box.querySelector(`[data-pv-v="${k}"]`).value;
          const as = g('showAs');
          if (NEEDS_FIELD.includes(as) && !g('baseField')) { app.notify('warning', t('sheet.pv.needsAxis')); return null; }
          const next = copy(p);
          const one = { ...next.values[index], func: g('func'), name: g('name').trim(), showAs: as, baseField: NEEDS_FIELD.includes(as) ? g('baseField') : '', baseItem: NEEDS_ITEM.includes(as) ? g('baseItem') : '', numFmt: g('fmt') === 'custom' ? g('custom').trim() : g('fmt') };
          next.values[index] = one;
          return next;
        },
      });
    });
  }

  /** The form, the totals and the other options of the table. */
  function optionsDialog(store) {
    return ask(store, 'pivotOptions', store.get(), (p) => bodyDialog({
      title: t('sheet.pv.layout'), glyph: 'shPivotLayout', width: 500,
      body: `<div class="pv-settings">${formRows([
        formRow('textTool', t('sheet.tbl.name'), `<input type="text" data-pv-o="name" value="${escapeHtml(p.name ?? '')}"/>`),
        formRow('shPivotLayout', t('sheet.pv.form'), `<select data-pv-o="form">${['compact', 'outline', ''].map((x) => opt(x, t(`sheet.pv.form.${x || 'tabular'}`), p.form ?? '')).join('')}</select>`),
        formRow('shSubtotal', t('sheet.pv.subtotals'), `<select data-pv-o="subs">${['bottom', 'top', 'none'].map((x) => opt(x, t(`sheet.pv.subs.${x}`), subsOf(p))).join('')}</select>`),
        formRow('list', t('sheet.pv.repeatLabels'), sw('data-pv-o="repeatLabels"', p.repeatLabels)),
        formRow('rowBelow', t('sheet.pv.blankRows'), sw('data-pv-o="blankRows"', p.blankRows)),
        formRow('shPivotValue', t('sheet.pv.valuesOnRows'), sw('data-pv-o="valuesOnRows"', p.valuesOnRows)),
        formRow('shSum', t('sheet.pv.colTotals'), sw('data-pv-o="colTotals"', p.colTotals !== false)),
        formRow('colRight', t('sheet.pv.rowTotals'), sw('data-pv-o="rowTotals"', p.rowTotals !== false)),
        formRow('clear', t('sheet.pv.emptyText'), `<input type="text" data-pv-o="emptyText" value="${escapeHtml(p.emptyText ?? '')}"/>`),
        formRow('warning', t('sheet.pv.errorText'), `<input type="text" data-pv-o="errorText" value="${escapeHtml(p.errorText ?? '')}"/>`),
      ], 190)}</div>`,
      read: (box) => {
        const el = (k) => box.querySelector(`[data-pv-o="${k}"]`);
        const next = copy(p);
        if (el('name').value.trim()) next.name = el('name').value.trim();
        for (const k of ['form', 'emptyText', 'errorText']) next[k] = el(k).value;
        for (const k of ['repeatLabels', 'blankRows', 'colTotals', 'rowTotals']) next[k] = el(k).checked;
        if (el('valuesOnRows').checked !== Boolean(p.valuesOnRows)) { next.valuesOnRows = el('valuesOnRows').checked; delete next.valuesAt; }
        setSubs(next, el('subs').value);
        return next;
      },
    }));
  }
  const subsOf = (p) => (p.subtotals === false ? 'none' : p.subtotalsTop ? 'top' : 'bottom');
  const setSubs = (p, v) => { p.subtotals = v !== 'none'; p.subtotalsTop = v === 'top'; };

  let gallery = null;
  const styles = async () => { gallery ??= await app.core('sheet.pivotStyles', {}).catch(() => null); return gallery ?? []; };
  const styleLabel = (name) => { const m = /Style(Light|Medium|Dark)(\d+)$/.exec(name); return m ? `${t(`sheet.tbl.styles.${m[1].toLowerCase()}`)} ${m[2]}` : name; };
  /** The style gallery and what the style marks. */
  function styleDialog(store) {
    return ask(store, 'pivotStyle', store.get(), async (p) => {
      const list = await styles();
      // The workbook's own pivot styles come first.
      const own = ((await app.core('sheet.customStyles', { id: ed().id }).catch(() => null))?.styles ?? []).filter((x) => x.pivot).map((x) => x.swatch);
      const s = p.style ?? {};
      let picked = s.name ?? '';
      const swatch = (x) => `<button type="button" class="tbl-swatch ${picked === x.name ? 'active' : ''}" data-pv-style="${escapeHtml(x.name)}" title="${escapeHtml(styleLabel(x.name))}" aria-label="${escapeHtml(styleLabel(x.name))}">${['header', 'sub', 'body', 'grand'].map((k) => `<i style="background:${x[k] ?? 'transparent'};${k === 'header' ? `border-bottom:1px solid ${x.line ?? 'transparent'}` : ''}"></i>`).join('')}</button>`;
      return bodyDialog({
        title: t('sheet.pv.style'), glyph: 'shPivotStyle', width: 560,
        body: `<div class="pv-settings"><div class="pv-plain">${[['', 'sheet.pv.style.default', 'shPivot'], ['None', 'sheet.tbl.styles.none', 'clearFormat']].map(([id, key, glyph]) => `<button type="button" class="insp-button ${picked === id ? 'active' : ''}" data-pv-style="${id}">${icon(glyph)}<span>${escapeHtml(t(key))}</span></button>`).join('')}</div>
          ${own.length ? `<div class="insp-note muted">${escapeHtml(t('sheet.cx.customGroup'))}</div><div class="pv-gallery">${own.map(swatch).join('')}</div>` : ''}
          ${['Light', 'Medium', 'Dark'].map((k) => `<div class="insp-note muted">${escapeHtml(t(`sheet.tbl.styles.${k.toLowerCase()}`))}</div><div class="pv-gallery">${list.filter((x) => x.name.includes(k)).map(swatch).join('')}</div>`).join('')}
          ${formRows([['rowHeaders', 'shTblFirstCol', true], ['colHeaders', 'shTblHeaderRow', true], ['rowStripes', 'shTblBandedRows', false], ['colStripes', 'shTblBandedCols', false]].map(([k, glyph, def]) => formRow(glyph, t(`sheet.pv.style.${k}`), sw(`data-pv-mark="${k}"`, s[k] ?? def))), 150)}</div>`,
        onMount: (box) => box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-pv-style]');
          if (!b) return;
          picked = b.dataset.pvStyle;
          box.querySelectorAll('[data-pv-style]').forEach((x) => x.classList.toggle('active', x === b));
        }),
        read: (box) => ({ ...copy(p), style: { name: picked, ...Object.fromEntries([...box.querySelectorAll('[data-pv-mark]')].map((x) => [x.dataset.pvMark, x.checked])) } }),
      });
    });
  }

  /** Calculated fields (`field` empty) and calculated items of a field. */
  function calcDialog(store, field) {
    return ask(store, 'pivotCalc', store.get(), async (p) => {
      const info = await fieldsOf({ ...p, calc: [] });
      let calc = (p.calc ?? []).map((c) => ({ ...c }));
      const quote = (x) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(x) ? x : `'${x.replace(/'/g, "''")}'`);
      const list = () => calc.map((c, i) => [c, i]).filter(([c]) => Boolean(c.field) === Boolean(field));
      const pickOpts = (cur) => `${opt('', t('sheet.pv.calcNew'), cur)}${list().map(([c, i]) => opt(i, c.field ? `${c.field} · ${c.name}` : c.name, cur)).join('')}`;
      const names = (f) => (f ? info.items[info.fields.indexOf(f)] ?? [] : [...info.fields.filter((_, i) => !info.by[i]), ...calc.filter((c) => !c.field).map((c) => c.name)]);
      const insertOpts = (f) => `${opt('', t('sheet.pv.calcInsert'), '')}${names(f).filter(Boolean).map((x) => opt(quote(x), x, '')).join('')}`;
      let el = null;
      const store1 = (box) => {
        const name = el('name').value.trim(); const formula = el('formula').value.trim().replace(/^=\s*/, '');
        if (!name && !formula) return true;
        if (!name || !formula) { app.notify('warning', t('sheet.pv.calcNeeds')); return false; }
        const one = { name, formula, ...(field ? { field: el('field').value } : {}) };
        const i = el('pick').value;
        if (i === '') calc.push(one); else calc[Number(i)] = one;
        void box;
        return true;
      };
      const show = (i) => {
        const c = i === '' ? { name: '', formula: '', field } : calc[Number(i)];
        el('pick').innerHTML = pickOpts(i);
        el('name').value = c.name; el('formula').value = c.formula ? `=${c.formula}` : '';
        if (field) { if (c.field) el('field').value = c.field; el('field').dispatchEvent(new Event('change', { bubbles: true })); }
        el('insert').innerHTML = insertOpts(field && el('field').value);
        el('delete').disabled = i === '';
      };
      return bodyDialog({
        title: t(field ? 'sheet.pv.calcItem' : 'sheet.pv.calcField'), glyph: field ? 'shPivotCalcItem' : 'shPivotCalcField', width: 560,
        body: `<div class="pv-settings">${formRows([
          formRow('list', t('sheet.pv.calcList'), `<select data-pv-c="pick">${pickOpts('')}</select>`),
          field ? formRow('tag', t('sheet.pv.calcOf'), `<select data-pv-c="field">${info.fields.map((f) => opt(f, f, field)).join('')}</select>`) : '',
          formRow('textTool', t('sheet.pv.name'), '<input type="text" data-pv-c="name" spellcheck="false"/>'),
          formRow('shFunction', t('sheet.pv.calcFormula'), `<input type="text" data-pv-c="formula" spellcheck="false" placeholder="${escapeHtml(t(field ? 'sheet.pv.calcItemHint' : 'sheet.pv.calcFieldHint'))}"/>`),
          formRow('tag', t('sheet.pv.calcInsertLabel'), `<select data-pv-c="insert">${insertOpts(field)}</select>`),
        ], 130)}<div class="pv-item-tools end"><button type="button" class="button" data-pv-c="add">${icon('check')}<span>${escapeHtml(t('sheet.pv.calcAdd'))}</span></button><button type="button" class="button" data-pv-c="delete" disabled>${icon('trash')}<span>${escapeHtml(t('action.delete'))}</span></button></div></div>`,
        onMount: (box) => {
          el = (k) => box.querySelector(`[data-pv-c="${k}"]`);
          box.addEventListener('change', (ev) => {
            const k = ev.target.dataset?.pvC;
            if (k === 'pick') show(ev.target.value);
            if (k === 'field') el('insert').innerHTML = insertOpts(ev.target.value);
            if (k === 'insert' && ev.target.value) { const f = el('formula'); f.setRangeText(ev.target.value, f.selectionStart ?? f.value.length, f.selectionEnd ?? f.value.length, 'end'); el('insert').innerHTML = insertOpts(field && el('field').value); f.focus(); }
          });
          box.addEventListener('click', (ev) => {
            const k = ev.target.closest('button[data-pv-c]')?.dataset.pvC;
            if (k === 'add' && store1(box)) show('');
            if (k === 'delete') { calc.splice(Number(el('pick').value), 1); show(''); }
          });
        },
        read: (box) => {
          if (!store1(box)) return null;
          const next = copy(p);
          const before = calcFields(p);
          next.calc = calc;
          const now = calcFields(next);
          for (let n; (n = next.values.findIndex((v) => before.includes(v.field) && !now.includes(v.field) && !info.fields.includes(v.field))) >= 0;) takeOut(next, 'values', n);
          for (const name of now) if (!before.includes(name)) putIn(next, 'values', name);
          calc = calc.map((c) => ({ ...c }));
          return next;
        },
      });
    });
  }

  // ── grouping

  /** The labels of one field that are selected on the sheet. */
  async function pickedItems() {
    const e = ed();
    const cells = [];
    for (const g of e.sel.ranges) for (let r = g.r1; r <= Math.min(g.r2, g.r1 + 999) && cells.length < 400; r += 1) for (let c = g.c1; c <= Math.min(g.c2, g.c1 + 63) && cells.length < 400; c += 1) if (e.cell(r, c)?.d && pivotAt(r, c)) cells.push([r, c]);
    const found = (await Promise.all(cells.map(([r, c]) => cellAt(r, c)))).filter((x) => x?.kind === 'item' && !x.calc);
    const field = found[0]?.field;
    return { field, items: [...new Set(found.filter((x) => x.field === field).map((x) => x.item))] };
  }

  async function groupCommand() {
    const p = pivotAt();
    if (!p) return;
    const { field, items } = await pickedItems();
    if (items.length > 1) { await op('pivotGroup', p, { field, items }); return; }
    const here = field ?? (await activeCell())?.field;
    await groupDialog(p, here && isOn(p, here) ? here : p.rows[0] ?? p.cols[0], items);
  }

  async function groupDialog(p, start, picked) {
    if (!start) { app.notify('info', t('sheet.pv.groupWhere')); return; }
    const info = await fieldsOf(p);
    const axis = [...p.rows, ...p.cols];
    const rootOf = (f) => (p.groups ?? []).find((g) => g.by !== 'items' && same(g.name, f))?.field ?? f;
    const about = (f) => {
      const i = info.fields.indexOf(f);
      const root = rootOf(f);
      const now = (p.groups ?? []).filter((g) => g.by !== 'items' && same(g.field, root));
      return { i, kind: info.limits[i] ? (info.kinds[i] === 'date' ? 'date' : 'number') : 'text', limits: info.limits[i], now };
    };
    let field = start;
    const body = () => {
      const { i, kind, limits, now } = about(field);
      const set = now[0] ?? {};
      const val = (x) => (x === undefined || x === null ? '' : kind === 'date' ? isoOf(x) : x);
      const ends = limits ? [
        formRow('shMin', t('sheet.pv.start'), `<input type="text" data-pv-g="start" value="${val(set.start)}" placeholder="${val(limits.start)}"/>`),
        formRow('shMax', t('sheet.pv.end'), `<input type="text" data-pv-g="end" value="${val(set.end)}" placeholder="${val(limits.end)}"/>`),
      ] : [];
      const labels = info.labels[i] ?? []; const items = info.items[i] ?? [];
      return `${formRows([
        formRow('tag', t('sheet.pv.field'), `<select data-pv-g="field">${axis.map((f) => opt(f, captionOf(p, f), field)).join('')}</select>`),
        formRow('shPivotGroup', t('sheet.pv.groupBy'), `<select data-pv-g="mode">${kind === 'text' ? '' : opt('step', t(`sheet.pv.groupBy.${kind}`), 'step')}${opt('items', t('sheet.pv.groupBy.items'), kind === 'text' ? 'items' : 'step')}</select>`),
      ], 130)}
      ${limits ? `<div data-pv-mode="step">${formRows([...ends, formRow('shNumber', t(kind === 'date' ? 'sheet.pv.dayStep' : 'sheet.pv.step'), `<input type="number" data-pv-g="step" min="0" step="any" value="${set.step ?? ''}" placeholder="${kind === 'date' ? 1 : limits.step}"/>`)], 130)}${kind === 'date' ? `<div class="pv-subs">${UNITS.map((u) => checkRow(`data-pv-unit="${u}"`, now.length ? now.some((g) => g.by === u) : u === 'months', t(`sheet.pv.unit.${u}`))).join('')}</div>` : ''}</div>` : ''}
      <div data-pv-mode="items">${formRows([formRow('textTool', t('sheet.pv.groupName'), `<input type="text" data-pv-g="name" placeholder="${escapeHtml(t('sheet.pv.groupAuto'))}"/>`)], 130)}<div class="filter-values pv-items">${items.map((it, n) => checkRow(`data-pv-gi="${n}"`, picked.includes(it), labels[n] || t('sheet.blanks'))).join('')}</div></div>`;
    };
    for (;;) {
      const v = await bodyDialog({
        title: t('sheet.pv.group'), glyph: 'shPivotGroup', width: 480,
        body: `<div class="pv-settings pv-group">${body()}</div>`,
        onMount: (box) => {
          const sync = () => { const mode = box.querySelector('[data-pv-g="mode"]').value; box.querySelectorAll('[data-pv-mode]').forEach((x) => { x.hidden = x.dataset.pvMode !== mode; }); const days = box.querySelector('[data-pv-unit="days"]'); if (days) { const only = [...box.querySelectorAll('[data-pv-unit]')].every((x) => x.checked === (x === days)); box.querySelector('[data-pv-g="step"]').disabled = !only; } };
          sync();
          box.addEventListener('change', (ev) => {
            if (ev.target.matches('[data-pv-g="field"]')) { field = ev.target.value; picked = []; box.querySelector('.pv-group').innerHTML = body(); }
            sync();
          });
        },
        read: (box) => {
          const g = (k) => box.querySelector(`[data-pv-g="${k}"]`);
          if (g('mode').value === 'items') {
            const all = info.items[info.fields.indexOf(field)] ?? [];
            const items = all.filter((_, n) => box.querySelector(`[data-pv-gi="${n}"]`).checked);
            if (!items.length) { app.notify('warning', t('sheet.pv.noneChecked')); return null; }
            return { field, items, name: g('name').value.trim() };
          }
          const date = about(field).kind === 'date';
          const out = { field, by: date ? UNITS.filter((u) => box.querySelector(`[data-pv-unit="${u}"]`).checked) : ['number'] };
          if (!out.by.length) { app.notify('warning', t('sheet.pv.noUnit')); return null; }
          for (const k of ['start', 'end', 'step']) {
            const raw = g(k).value.trim();
            if (!raw || g(k).disabled) continue;
            const n = date && k !== 'step' ? serialOf(raw) : Number(raw);
            if (n === null || !Number.isFinite(n)) { app.notify('warning', t('sheet.pv.badLimit')); return null; }
            out[k] = n;
          }
          return out;
        },
      });
      if (!v || await op('pivotGroup', p, v)) return;
    }
  }

  async function ungroup() {
    const p = pivotAt();
    const groups = p?.groups ?? [];
    if (!groups.length) return;
    const c = await activeCell();
    const own = groups.find((g) => c?.field && same(g.name, c.field));
    if (own?.by === 'items' && c.item !== undefined && own.groups?.some((g) => g.name === c.item)) { await op('pivotUngroup', p, { field: own.name, items: [c.item] }); return; }
    const g = own ?? groups.find((x) => c?.field && same(x.field, c.field)) ?? groups[0];
    await op('pivotUngroup', p, { field: g.name });
  }

  // ── folding, details, sorting by menu

  async function fold(collapsed, all) {
    const p = pivotAt();
    if (!p) return;
    const c = await activeCell();
    const axis = c?.axis === 'cols' ? p.cols : p.rows;
    const field = c?.outer ? c.field : axis.length > 1 ? axis[Math.max(0, Math.min(axis.indexOf(c?.field) - 1, axis.length - 2))] : null;
    if (!field) { app.notify('info', t('sheet.pv.foldWhere')); return; }
    const item = all ? undefined : c?.outer ? c.item : c?.path?.find((x) => x.field === field)?.item;
    if (!all && item === undefined) { app.notify('info', t('sheet.pv.foldWhere')); return; }
    await op('pivotExpand', p, { field, ...(all ? {} : { item }), collapsed });
  }

  async function detail() {
    const p = pivotAt();
    const a = ed().sel.active;
    if (p) await op('pivotDetail', p, { r: a.r, c: a.c });
  }

  async function moveItem(by) {
    const p = pivotAt();
    const c = p && await activeCell();
    if (c?.kind !== 'item' || c.item === undefined) { app.notify('info', t('sheet.pv.itemWhere')); return; }
    const a = { ...ed().sel.active };
    if (!await op('pivotMoveItem', p, { field: c.field, item: c.item, by })) return;
    // The selection goes with the item.
    const now = pivotAt(a.r, a.c);
    for (let n = 0; now && n < 200; n += 1) {
      const [r, cc] = c.axis === 'cols' ? [a.r, a.c + by * n] : [a.r + by * n, a.c];
      if (!pivotAt(r, cc)) break;
      const x = await cellAt(r, cc);
      if (x?.kind === 'item' && x.field === c.field && x.item === c.item) { ed().select(r, cc); break; }
    }
  }

  /** The field the active cell is about: a label's own, or the innermost row field beside a value. */
  async function fieldHere(p) {
    const c = await activeCell();
    return c?.field ?? c?.path?.findLast?.((x) => p.rows.includes(x.field))?.field ?? p.rows.at(-1) ?? p.cols.at(-1) ?? pageFields(p)[0];
  }

  async function sortHere(dir) {
    const p = pivotAt();
    if (!p) return;
    const c = await activeCell();
    const byValue = (c?.kind === 'value' || (c?.kind === 'caption' && !c.field)) && Number.isInteger(c.value);
    const f = await fieldHere(p);
    if (!f || !isOn(p, f)) return;
    await save('pivotSort', withSettings(p, f, { sort: dir, sortBy: byValue ? c.value : undefined, sortAt: byValue ? across(p, f, c.path) : undefined, order: undefined }));
  }
  /** The items of the other axis the active value stands under: the column (or row) that says the order. */
  const across = (p, f, path) => { const other = p.rows.includes(f) ? p.cols : p.rows; return (path ?? []).filter((x) => other.some((o) => same(o, x.field))); };

  const clearField = (p, f) => withPeriod(withItems(withSettings(p, f, { label: undefined, value: undefined, top: undefined }), f, null), f, '');

  /** The drop-down of a field name on the sheet (compact tables have one for all fields of the axis). */
  function fieldMenu(m, anchor) {
    const p = (ed().sheet.pivots ?? []).find((x) => x.id === m.id);
    if (!p) return;
    const store = { get: () => p, set: live.set };
    const itemsOf = (f) => {
      const on = isOn(p, f); const s = settingsOf(p, f) ?? {};
      const axis = p.rows.includes(f) ? p.rows : p.cols;
      const filtered = p.filters.some((x) => x.field === f && (x.items || x.period)) || Boolean(s.label || s.value || s.top);
      return [
        ...(on ? [
          { label: t('sheet.pv.sortAsc'), icon: 'shPivotSortAsc', checked: !s.sort || (s.sort === 'asc' && s.sortBy === undefined) ? true : undefined, run: () => save('pivotSort', withSettings(p, f, { sort: undefined, sortBy: undefined, sortAt: undefined, order: undefined })) },
          { label: t('sheet.pv.sortDesc'), icon: 'shPivotSortDesc', checked: s.sort === 'desc' && s.sortBy === undefined ? true : undefined, run: () => save('pivotSort', withSettings(p, f, { sort: 'desc', sortBy: undefined, sortAt: undefined, order: undefined })) },
          'sep'] : []),
        { label: `${t('sheet.pv.sortFilter')}…`, icon: 'shPivotField', run: () => fieldDialog(store, f) },
        { label: t('sheet.pv.clearFilter'), icon: 'shPivotClear', disabled: !filtered, run: () => save('pivotFilter', clearField(p, f)) },
        ...(on && axis.indexOf(f) < axis.length - 1 ? ['sep',
          { label: t('sheet.pv.expandAll'), icon: 'shPivotExpandAll', run: () => op('pivotExpand', p, { field: f, collapsed: false }) },
          { label: t('sheet.pv.collapseAll'), icon: 'shPivotCollapseAll', run: () => op('pivotExpand', p, { field: f, collapsed: true }) }] : []),
      ];
    };
    showMenu(m.fields.length === 1 ? itemsOf(m.fields[0]) : m.fields.map((f) => ({ label: captionOf(p, f), icon: 'tag', items: itemsOf(f) })), anchor);
  }

  /** A double click in a table: a value lists its records, an outer item folds, a name opens its settings. */
  async function opened(r, c) {
    const p = pivotAt(r, c);
    const x = p && await cellAt(r, c);
    if (!x) return;
    if (x.kind === 'value') await op('pivotDetail', p, { r, c });
    else if (x.kind === 'item' && x.outer) await op('pivotExpand', p, { field: x.field, item: x.item, collapsed: !x.collapsed });
    else if (x.kind === 'caption' && Number.isInteger(x.value)) await valueDialog(live, x.value);
    else if (x.field) await fieldDialog(live, x.field);
  }

  async function valueCommand() {
    const p = pivotAt();
    if (!p) return;
    if (!p.values.length) { app.notify('info', t('sheet.pv.noValues')); return; }
    const v = (await activeCell())?.value;
    await valueDialog(live, Number.isInteger(v) ? v : 0);
  }
  async function fieldCommand() {
    const p = pivotAt();
    const f = p && await fieldHere(p);
    if (f) await fieldDialog(live, f);
  }
  async function calcItemCommand() {
    const p = pivotAt();
    const f = p && await fieldHere(p);
    if (f) await calcDialog(live, f);
  }

  const here = { enabled: inPivot };
  const folds = { enabled: () => inPivot() && Math.max(pivotAt().rows.length, pivotAt().cols.length) > 1 };
  const commands = {
    'sh.pivot': C('sheet.pivot', 'shPivot', () => pivotDialog()),
    'sh.pivotEdit': C('sheet.pivotEdit', 'shPivotEdit', () => pivotDialog(pivotAt()), here),
    'sh.pivotRefresh': C('sheet.pivotRefresh', 'shPivotRefresh', () => { const p = pivotAt() ?? (ed().sheet.pivots ?? [])[0]; if (p) return ed().apply('refreshPivot', [{ op: 'refreshPivot', sheet: S(), id: p.id }]); return null; }, { enabled: () => has() && Boolean((ed().sheet.pivots ?? []).length) }),
    'sh.pivotRefreshAll': C('sheet.pivotRefreshAll', 'shPivotRefreshAll', () => ed().apply('refreshPivot', [{ op: 'refreshPivot' }]), { enabled: () => has() && ed().book.sheets.some((s) => (s.pivots ?? []).length) }),
    'sh.pivotDelete': C('sheet.pivotDelete', 'shPivotDelete', () => { const p = pivotAt(); return p ? ed().apply('pivotDelete', [{ op: 'pivot', sheet: S(), id: p.id, pivot: null }]) : null; }, here),
    'sh.pivotValue': C('sheet.pv.valueSettings', 'shPivotValue', () => valueCommand(), here),
    'sh.pivotField': C('sheet.pv.fieldSettings', 'shPivotField', () => fieldCommand(), here),
    'sh.pivotSortAsc': C('sheet.pv.sortAsc', 'shPivotSortAsc', () => sortHere('asc'), here),
    'sh.pivotSortDesc': C('sheet.pv.sortDesc', 'shPivotSortDesc', () => sortHere('desc'), here),
    'sh.pivotItemUp': C('sheet.pv.itemUp', 'shPivotItemUp', () => moveItem(-1), here),
    'sh.pivotItemDown': C('sheet.pv.itemDown', 'shPivotItemDown', () => moveItem(1), here),
    'sh.pivotClearFilters': C('sheet.pv.clearFilters', 'shPivotClear', () => { const p = pivotAt(); let next = copy(p); for (const f of [...p.rows, ...p.cols, ...pageFields(p)]) next = clearField(next, f); return save('pivotFilter', next); }, here),
    'sh.pivotGroup': C('sheet.pv.group', 'shPivotGroup', () => groupCommand(), here),
    'sh.pivotUngroup': C('sheet.pv.ungroup', 'shPivotUngroup', () => ungroup(), { enabled: () => inPivot() && Boolean(pivotAt().groups?.length) }),
    'sh.pivotCalcField': C('sheet.pv.calcField', 'shPivotCalcField', () => calcDialog(live, ''), here),
    'sh.pivotCalcItem': C('sheet.pv.calcItem', 'shPivotCalcItem', () => calcItemCommand(), here),
    'sh.pivotLayout': C('sheet.pv.layout', 'shPivotLayout', () => optionsDialog(live), here),
    'sh.pivotStyle': C('sheet.pv.style', 'shPivotStyle', () => styleDialog(live), here),
    'sh.pivotExpand': C('sheet.pv.expand', 'shPivotExpand', () => fold(false, false), folds),
    'sh.pivotCollapse': C('sheet.pv.collapse', 'shPivotCollapse', () => fold(true, false), folds),
    'sh.pivotExpandAll': C('sheet.pv.expandAll', 'shPivotExpandAll', () => fold(false, true), folds),
    'sh.pivotCollapseAll': C('sheet.pv.collapseAll', 'shPivotCollapseAll', () => fold(true, true), folds),
    'sh.pivotDetail': C('sheet.pv.detail', 'shPivotDetail', () => detail(), here),
  };

  const submenus = (menuItems) => [
    { label: t('sheet.pv.sortFilterMenu'), icon: 'shPivotField', items: menuItems(['sh.pivotField', 'sep', 'sh.pivotSortAsc', 'sh.pivotSortDesc', 'sh.pivotItemUp', 'sh.pivotItemDown', 'sep', 'sh.pivotClearFilters']) },
    { label: t('sheet.pv.groupMenu'), icon: 'shPivotGroup', items: menuItems(['sh.pivotGroup', 'sh.pivotUngroup']) },
    { label: t('sheet.pv.foldMenu'), icon: 'shPivotExpand', items: menuItems(['sh.pivotExpand', 'sh.pivotCollapse', 'sep', 'sh.pivotExpandAll', 'sh.pivotCollapseAll']) },
    { label: t('sheet.pv.calcMenu'), icon: 'shPivotCalcField', items: menuItems(['sh.pivotCalcField', 'sh.pivotCalcItem']) },
  ];
  /** The Data menu's entry. */
  const menu = (menuItems) => ({ label: t('sheet.pivotMenu'), icon: 'shPivot', items: [...menuItems(['sh.pivot', 'sh.pivotEdit', 'sep', 'sh.pivotValue']), ...submenus(menuItems), ...menuItems(['sep', 'sh.pivotLayout', 'sh.pivotStyle', 'sh.pivotDetail', 'sep', 'sh.slicer', 'sh.timeline', 'sh.pivotChart', 'sep', 'sh.pivotRefresh', 'sh.pivotRefreshAll', 'sh.pivotDelete']) ] });
  /** Right click inside a table. */
  const cellMenuItems = () => (pivotAt() ? ['sep', menu(app.menuItems), ...app.menuItems(['sh.pivotDetail', 'sh.pivotRefresh'])] : []);

  // ── the Data tools panel

  const infoKey = (p) => JSON.stringify([ed().id, S(), p.source, p.groups, p.calc]);
  function panel() {
    const p = pivotAt();
    if (!p) return section('shPivot', t('sheet.pivotMenu'), buttons([['sh.pivot', 'shPivot', t('sheet.pivot')], ['sh.pivotRefreshAll', 'shPivotRefreshAll', t('sheet.pivotRefreshAll')]]));
    const key = infoKey(p);
    if (panelState.pvFields?.key !== key) {
      panelState.pvFields = { key, info: panelState.pvFields?.info ?? null };
      fieldsOf(p).then((info) => { if (panelState.pvFields.key !== key) return; panelState.pvFields.info = info; app.renderPanels('right'); });
    }
    const info = panelState.pvFields.info;
    return [
      section('shPivot', `${t('sheet.pivotMenu')} · ${p.name || p.id}`, [
        row('table', t('sheet.pv.source'), `<code>${escapeHtml(p.source)}</code>`),
        info ? buildHtml(p, info) : '',
      ].join('')),
      section('shPivotLayout', t('sheet.pv.layout'), [
        row('shPivotLayout', t('sheet.pv.form'), select('pvForm', p.form ?? '', ['compact', 'outline', ''].map((x) => [x, t(`sheet.pv.form.${x || 'tabular'}`)]))),
        row('shSubtotal', t('sheet.pv.subtotals'), select('pvSubs', subsOf(p), ['bottom', 'top', 'none'].map((x) => [x, t(`sheet.pv.subs.${x}`)]))),
        row('shSum', t('sheet.pv.grandTotals'), toggle('pvTotals', p.colTotals !== false)),
        row('list', t('sheet.pv.repeatLabels'), toggle('pvFlag:repeatLabels', p.repeatLabels)),
        row('rowBelow', t('sheet.pv.blankRows'), toggle('pvFlag:blankRows', p.blankRows)),
        row('shPivotValue', t('sheet.pv.valuesOnRows'), toggle('pvFlag:valuesOnRows', p.valuesOnRows)),
      ].join('')),
      section('shPivotEdit', t('sheet.pv.actions'), buttons([
        ['sh.pivotField', 'shPivotField', t('sheet.pv.fieldSettings')], ['sh.pivotValue', 'shPivotValue', t('sheet.pv.valueSettings')],
        ['sh.pivotGroup', 'shPivotGroup', t('sheet.pv.group')], ['sh.pivotUngroup', 'shPivotUngroup', t('sheet.pv.ungroup')],
        ['sh.pivotCalcField', 'shPivotCalcField', t('sheet.pv.calcField')], ['sh.pivotCalcItem', 'shPivotCalcItem', t('sheet.pv.calcItem')],
        ['sh.slicer', 'shTblSlicer', t('sheet.tbl.slicer')], ['sh.timeline', 'shTimeline', t('sheet.pv.timeline')],
        ['sh.pivotLayout', 'shPivotLayout', t('sheet.pv.layout')], ['sh.pivotStyle', 'shPivotStyle', t('sheet.pv.style')],
        ['sh.pivotRefresh', 'shPivotRefresh', t('sheet.pivotRefresh')], ['sh.pivotDelete', 'shPivotDelete', t('sheet.pivotDelete')],
      ])),
    ].join('');
  }

  /** Panel buttons (`data-act`): true when handled. */
  function onAct(kind, arg) {
    if (kind !== 'pvChip') return false;
    const [area, i] = arg.split(':');
    chipMenu(live, area, Number(i), document.querySelector(`#right-panel [data-act="pvChip:${arg}"]`));
    return true;
  }

  /** Panel fields: true when handled. */
  function onField(key, value, el) {
    if (!/^pv(Role|Func|Flag):|^pv(Form|Subs|Totals)$/.test(key)) return false;
    const p = pivotAt();
    if (!p) return true;
    const [kind, arg] = key.split(':');
    const next = copy(p);
    if (kind === 'pvRole') { const info = panelState.pvFields?.info; if (info) setRole(live, info, Number(arg), value); return true; }
    if (kind === 'pvFunc') { setFunc(live, Number(arg), value); return true; }
    if (kind === 'pvForm') next.form = value;
    if (kind === 'pvSubs') setSubs(next, value);
    if (kind === 'pvTotals') { next.rowTotals = el.checked; next.colTotals = el.checked; }
    if (kind === 'pvFlag') { next[arg] = el.checked; if (arg === 'valuesOnRows') delete next.valuesAt; }
    save('pivotOptions', next);
    return true;
  }

  part = { fieldMenu, opened };
  return { commands, at: pivotAt, fieldsOf, menu, cellMenuItems, panel, onAct, onField };
}
