// Working on the grid by keyboard and pointer, beside the basics in sheeteditor.js: more keys, dragging a block to
// another place, the choices after a fill or a paste, sheets grouped for editing together, what completes an entry.
import { MAX_ROWS, MAX_COLS, norm, inRange } from './refs.js';
import { showMenu } from '../ui/menu.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';

const pad = (n) => String(n).padStart(2, '0');
/** The local day and time as they are typed (toISOString would give the UTC day). */
export const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const clock = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// ───────────────────────── keys of a cell that is not edited

const NUMBER_KEYS = { Digit1: '#,##0.00', Digit2: 'h:mm', Digit3: 'yyyy-mm-dd', Digit6: '0.00E+00', Backquote: null };

/** More keys; true when one was taken. `event.code` names the key where Shift changes its character. */
export function readyKey(e, event) {
  const { key, code } = event;
  const ctrl = event.ctrlKey || event.metaKey;
  const { shiftKey: shift, altKey: alt } = event;
  const run = (id) => { e.ctx.run(id); return true; };
  const { r, c } = e.sel.active;
  if (!ctrl && !alt) {
    if (key === 'Home' && shift) return extendTo(e, e.sel.ranges.at(-1).r2, 0);
    if (key === 'F8') { e.extending = shift ? (e.extending === 'add' ? null : 'add') : e.extending === 'extend' ? null : 'extend'; e.ctx.refresh(e, 'mode'); return true; }
    if (key === 'F5') return run('sh.goTo');
    if (key === 'F9') return run('sh.calculate');
    if (key === 'F2' && shift) return run('sh.comment');
    if (key === 'Backspace' && shift) { e.select(r, c); return true; }
    if (key === 'Escape' && e.extending) { e.extending = null; e.ctx.refresh(e, 'mode'); return true; }
  }
  if (alt && !ctrl) {
    if (key === 'ArrowDown') return run('sh.pickList');
    if (code === 'Semicolon') return run('sh.selectVisible');
    if (code === 'F1') return run('sh.chart');
    return false;
  }
  if (!ctrl || alt) return false;
  if (code === 'Semicolon') { e.beginEdit('enter', shift ? clock() : today()); return true; }
  if (code === 'Quote') {
    if (r === 0) return true;
    const above = e.cell(r - 1, c);
    // Ctrl+': the formula above as it is; Ctrl+Shift+': its value.
    e.beginEdit('edit', shift ? String(above?.v?.e ?? above?.v ?? '') : e.cellInput(r - 1, c));
    return true;
  }
  if (key === 'PageUp' || key === 'PageDown') { stepSheet(e, key === 'PageDown' ? 1 : -1, shift); return true; }
  if (shift && key === 'Home') return extendTo(e, 0, 0);
  if (shift && key === 'End') return extendTo(e, Math.max(0, e.sheet.rows - 1), Math.max(0, e.sheet.cols - 1));
  if (code === 'Digit9') return run(shift ? 'sh.unhideRows' : 'sh.hideRows');
  if (code === 'Digit0') return run(shift ? 'sh.unhideCols' : 'sh.hideCols');
  if (shift && code === 'Digit7') return border(e, 'outside');
  if (shift && code === 'Minus') return border(e, 'none');
  if (shift && code === 'Digit8') return run('sh.selectRegion');
  if (shift && code in NUMBER_KEYS) { e.styleSelection('numFmt', { numFmt: NUMBER_KEYS[code] }); return true; }
  if (key === 'Backspace') { e.scrollIntoView(r, c); return true; }
  if (!shift && code === 'Period') { corner(e); return true; }
  if (!shift && code === 'BracketLeft') return run('sh.selectPrecedents');
  if (!shift && code === 'BracketRight') return run('sh.selectDependents');
  if (!shift && code === 'Backslash') return run('sh.selectRowDiffs');
  return false;
}

function border(e, preset) {
  e.apply('border', [{ op: 'border', sheet: e.sheetIndex, ranges: e.usedRanges(), preset, style: 'thin', color: '#000000' }]);
  return true;
}

/** The selection from its anchor to a cell. */
function extendTo(e, r, c) {
  const sel = e.sel;
  const a = sel.anchor ?? sel.active;
  sel.ranges[sel.ranges.length - 1] = e.expandMerges(norm({ r1: a.r, c1: a.c, r2: r, c2: c }));
  e.scrollIntoView(r, c);
  e.syncBar();
  e.draw();
  e.ctx.refresh(e, 'selection');
  return true;
}

/** Ctrl+.: the active cell goes round the corners of the selection. */
function corner(e) {
  const g = e.range;
  const list = [[g.r1, g.c1], [g.r1, g.c2], [g.r2, g.c2], [g.r2, g.c1]];
  const at = list.findIndex(([r, c]) => r === e.sel.active.r && c === e.sel.active.c);
  const [r, c] = list[(at + 1) % 4];
  e.sel.active = { r, c };
  e.scrollIntoView(r, c);
  e.syncBar();
  e.placeInput();
  e.draw();
}

// ───────────────────────── sheets shown and edited together

export function stepSheet(e, dir, together = false) {
  let i = e.sheetIndex + dir;
  while (e.book.sheets[i]?.hidden) i += dir;
  if (!e.book.sheets[i]) return;
  if (together) { const g = new Set(e.group ?? [e.sheetIndex]); g.add(i); e.showSheet(i, { group: g }); } else e.showSheet(i);
}

/** Ops that mean the same on every sheet of a group. */
const TOGETHER = new Set(['set', 'setMany', 'clear', 'style', 'border', 'fill', 'colWidth', 'rowHeight', 'autoFit', 'hide', 'insertRows', 'insertCols', 'deleteRows', 'deleteCols', 'insertCells', 'deleteCells', 'merge', 'unmerge', 'rich', 'sheetSize', 'sheetColor', 'gridlines', 'zoom', 'view']);

/** The ops, and the same ones for the other sheets of the group. */
export function groupedOps(e, ops) {
  const group = [...(e.group ?? [])].filter((i) => i !== e.sheetIndex && i < e.book.sheets.length);
  if (!group.length) return ops;
  return ops.flatMap((op) => (TOGETHER.has(op.op) && op.sheet === e.sheetIndex ? [op, ...group.map((sheet) => ({ ...op, sheet }))] : [op]));
}

/** A press on a sheet tab: Ctrl adds or removes it, Shift takes all up to it, a plain press ends the group. */
export function pressTab(e, index, event) {
  const now = new Set(e.group ?? [e.sheetIndex]);
  if (event?.ctrlKey || event?.metaKey) {
    if (now.has(index) && now.size > 1) now.delete(index); else now.add(index);
    e.showSheet(now.has(index) ? index : [...now][0], { group: now });
  } else if (event?.shiftKey) {
    const [a, b] = [Math.min(e.sheetIndex, index), Math.max(e.sheetIndex, index)];
    const all = new Set();
    for (let i = a; i <= b; i += 1) if (!e.book.sheets[i].hidden) all.add(i);
    e.showSheet(index, { group: all });
  } else e.showSheet(index, { group: now.size > 1 && now.has(index) ? now : null });
}

// ───────────────────────── dragging the edge of the selection: move, copy, insert

/** Whether a point is on the edge of the one selected block. */
export function onEdge(e, p) {
  if (e.mode !== 'ready' || e.sel.ranges.length !== 1 || p.x < e.hw || p.y < e.hh) return false;
  const box = e.boxOf(e.sel.ranges[0]);
  const near = 3;
  const inX = p.x >= box.x - near && p.x <= box.x + box.w + near;
  const inY = p.y >= box.y - near && p.y <= box.y + box.h + near;
  const on = (v, edge) => Math.abs(v - edge) <= near;
  return (inX && (on(p.y, box.y) || on(p.y, box.y + box.h))) || (inY && (on(p.x, box.x) || on(p.x, box.x + box.w)));
}

export function startMove(e, event, p) {
  const from = e.range;
  const start = e.hit(p.x, p.y);
  const whole = e.sel.ranges[0];
  const rowsOnly = whole.c1 === 0 && whole.c2 >= MAX_COLS - 1; const colsOnly = whole.r1 === 0 && whole.r2 >= MAX_ROWS - 1;
  const grab = { r: Math.min(Math.max(start.r, from.r1), from.r2) - from.r1, c: Math.min(Math.max(start.c, from.c1), from.c2) - from.c1 };
  let to = null;
  const move = (ev) => {
    const q = e.viewPoint(ev);
    if (q.y > e.viewH - 10) e.scroller.scrollTop += 20; else if (q.y < e.hh) e.scroller.scrollTop -= 20;
    if (q.x > e.viewW - 10) e.scrollX += 20; else if (q.x < e.hw) e.scrollX -= 20;
    const h = e.hit(Math.max(e.hw + 1, q.x), Math.max(e.hh + 1, q.y));
    const r = colsOnly ? 0 : Math.max(0, Math.min(MAX_ROWS - 1 - (from.r2 - from.r1), h.r - grab.r));
    const c = rowsOnly ? 0 : Math.max(0, Math.min(MAX_COLS - 1 - (from.c2 - from.c1), h.c - grab.c));
    to = r === from.r1 && c === from.c1 ? null : { r1: r, c1: c, r2: r + from.r2 - from.r1, c2: c + from.c2 - from.c1 };
    e.fillPreview = to;
    e.scroller.style.cursor = ev.ctrlKey ? 'copy' : 'move';
    e.draw();
  };
  const up = async (ev) => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    e.fillPreview = null;
    e.scroller.style.cursor = '';
    e.draw();
    if (!to) return;
    const copy = ev.ctrlKey || ev.metaKey;
    if (ev.shiftKey) { await insertCopied(e, { sheet: e.sheetIndex, range: from, cut: !copy }, to, rowsOnly ? 'row' : colsOnly ? 'col' : null); return; }
    if (hasData(e, to, copy ? null : from) && !(await e.ctx.confirmReplace?.())) return;
    const ok = await e.apply(copy ? 'paste' : 'cut', [{ op: 'copy', sheet: e.sheetIndex, from, toSheet: e.sheetIndex, to: { r: to.r1, c: to.c1 }, what: 'all', cut: !copy }]);
    if (ok) selectRange(e, to);
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  void event;
}

function hasData(e, range, except) {
  for (let r = range.r1; r <= Math.min(range.r2, e.sheet.rows); r += 1) for (let c = range.c1; c <= Math.min(range.c2, e.sheet.cols); c += 1) if (e.cell(r, c)?.d && !(except && inRange(except, r, c))) return true;
  return false;
}

export function selectRange(e, range) {
  e.sel.active = { r: range.r1, c: range.c1 };
  e.sel.anchor = { ...e.sel.active };
  e.sel.ranges = [{ ...range }];
  e.afterSelect();
}

/** Makes room at the target and puts the copied cells there. `way`: row | col | down | right (asked for when null). */
export async function insertCopied(e, clip, target, way = null) {
  const from = clip.range;
  const h = from.r2 - from.r1 + 1; const w = from.c2 - from.c1 + 1;
  const dir = way ?? (from.c1 === 0 && from.c2 >= MAX_COLS - 1 ? 'row' : from.r1 === 0 && from.r2 >= MAX_ROWS - 1 ? 'col' : await e.ctx.askShift?.());
  if (!dir) return false;
  const at = { r: dir === 'col' ? 0 : target.r1, c: dir === 'row' ? 0 : target.c1 };
  const area = { r1: at.r, c1: at.c, r2: at.r + h - 1, c2: at.c + w - 1 };
  const here = e.sheetIndex;
  const ops = [{
    row: { op: 'insertRows', sheet: here, at: at.r, count: h }, col: { op: 'insertCols', sheet: here, at: at.c, count: w },
    down: { op: 'insertCells', sheet: here, range: area, shift: 'down' }, right: { op: 'insertCells', sheet: here, range: area, shift: 'right' },
  }[dir]];
  // The new room may push the source along.
  const src = { ...from };
  if (clip.sheet === here) {
    const down = dir === 'row' || (dir === 'down' && from.c1 >= area.c1 && from.c2 <= area.c2);
    const right = dir === 'col' || (dir === 'right' && from.r1 >= area.r1 && from.r2 <= area.r2);
    if (down && from.r1 >= at.r) { src.r1 += h; src.r2 += h; } else if (down && from.r2 >= at.r) { e.ctx.notify('warning', t('sheet.insertInside')); return false; }
    if (right && from.c1 >= at.c) { src.c1 += w; src.c2 += w; } else if (right && from.c2 >= at.c) { e.ctx.notify('warning', t('sheet.insertInside')); return false; }
  }
  ops.push({ op: 'copy', sheet: clip.sheet, from: src, toSheet: here, to: at, what: 'all', cut: false });
  // A moved block leaves its old room behind closed.
  if (clip.cut) ops.push(dir === 'row' ? { op: 'deleteRows', sheet: clip.sheet, at: src.r1, count: h } : dir === 'col' ? { op: 'deleteCols', sheet: clip.sheet, at: src.c1, count: w } : { op: 'deleteCells', sheet: clip.sheet, range: src, shift: dir === 'down' ? 'up' : 'left' });
  const ok = await e.apply('insertCopied', ops);
  if (ok) {
    const shift = clip.cut && clip.sheet === here ? { r: dir === 'row' && src.r1 < at.r ? -h : 0, c: dir === 'col' && src.c1 < at.c ? -w : 0 } : { r: 0, c: 0 };
    selectRange(e, { r1: area.r1 + shift.r, r2: area.r2 + shift.r, c1: area.c1 + shift.c, c2: area.c2 + shift.c });
    if (clip.cut) e.clip = null;
  }
  return ok;
}

// ───────────────────────── the button after a fill or a paste

/** A small button at the end of `range` whose menu does the last step another way. */
export function offer(e, range, glyph, label, choices, again) {
  withdraw(e);
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'sheet-smart';
  el.title = label;
  el.setAttribute('aria-label', label);
  el.innerHTML = `${icon(glyph)}${icon('chevronDown')}`;
  e.body.append(el);
  const version = e.version;
  let picked = choices[0][0];
  const place = () => { const b = e.boxOf(range); el.style.left = `${e.fromLeft(Math.min(b.x + b.w + 4, e.viewW - 60), el.offsetWidth || 40)}px`; el.style.top = `${Math.min(b.y + b.h + 4, e.viewH - 44)}px`; el.hidden = b.y + b.h < e.hh || b.x + b.w < e.hw; };
  el.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  el.addEventListener('click', () => showMenu(choices.map(([id, text, glyphOf]) => ({
    label: text, icon: glyphOf, checked: picked === id,
    run: async () => {
      if (picked === id || e.smart?.el !== el) return;
      const smart = e.smart;
      e.smart = null; // the undo and the new step are ours: the button stays
      await e.undo();
      const ok = await again(id);
      if (ok) picked = id;
      smart.version = e.version;
      e.smart = smart;
      place();
    },
  })), el));
  e.smart = { el, place, version };
  place();
}

export function withdraw(e) { e.smart?.el.remove(); e.smart = null; }

const FILL_WAYS = () => [['', t('sheet.fill.auto'), 'shFillAuto'], ['copy', t('sheet.fill.copy'), 'copy'], ['series', t('sheet.fill.series'), 'shFillSeriesIcon'], ['formats', t('sheet.fill.formats'), 'formatPainter'], ['noFormats', t('sheet.fill.noFormats'), 'clearFormat'], ['weekdays', t('sheet.fill.weekdays'), 'calendar'], ['months', t('sheet.fill.months'), 'shDateLong'], ['years', t('sheet.fill.years'), 'shYears']];

/** Fills and then offers the other ways; `ask`: the way is picked from a menu first (a drag with the right button). */
export async function fill(e, from, to, { ask = false, point = null } = {}) {
  const sheet = e.sheetIndex;
  const go = async (as) => {
    const ok = await e.apply('fill', [{ op: 'fill', sheet, from, to, ...(as ? { as } : {}) }]);
    if (ok) { e.sel.ranges = [to]; e.draw(); e.ctx.refresh(e, 'selection'); }
    return ok;
  };
  // Dates also count by working days, months and years.
  const dated = e.cell(from.r1, from.c1)?.k === 'n' && /[ymd]/i.test(String(e.style(e.cell(from.r1, from.c1)).numFmt ?? '').replace(/"[^"]*"|\[[^\]]*\]/g, ''));
  const ways = FILL_WAYS().filter(([id]) => dated || !['weekdays', 'months', 'years'].includes(id));
  if (ask) { showMenu(ways.map(([id, label, glyph]) => ({ label, icon: glyph, run: () => go(id) })), point); return; }
  if (await go('')) offer(e, to, 'shFillAuto', t('sheet.fillOptions'), ways, go);
}

const PASTE_WAYS = () => ['all', 'formulas', 'formulasFormats', 'values', 'valuesFormats', 'valuesStyles', 'noBorders', 'widths', 'formats'].map((id) => [id, t(`sheet.paste.${id}`), { all: 'paste', formulas: 'shFunction', values: 'shNumber', formats: 'formatPainter', noBorders: 'shBorderNone', widths: 'shColWidth', formulasFormats: 'shPasteFormulasFmt', valuesFormats: 'shPasteValuesFmt', valuesStyles: 'shPasteValuesStyle' }[id]]);

export function offerPaste(e, range, again) { offer(e, range, 'paste', t('sheet.pasteOptions'), PASTE_WAYS(), again); }

// ───────────────────────── what completes an entry

/** Names, tables and functions that begin with what is typed in a formula. */
export function formulaMatches(e, prefix) {
  const low = prefix.toLowerCase();
  const begins = (s) => s.toLowerCase().startsWith(low);
  const names = (e.book.names ?? []).filter((n) => begins(n.name) && (!n.scope || n.scope === e.sheet.name)).map((n) => ({ name: n.name, description: n.comment || n.ref, glyph: 'tag', insert: n.name }));
  const tables = e.book.sheets.flatMap((s) => s.tables ?? []).filter((x) => begins(x.name)).map((x) => ({ name: x.name, description: t('sheet.tbl.design'), glyph: 'shTblDesign', insert: x.name }));
  const functions = e.functions.filter((f) => f.name.startsWith(prefix.toUpperCase())).map((f) => ({ name: f.name, description: f.description ?? '', glyph: 'shFunction', insert: `${f.name}(` }));
  const seen = new Set();
  return [...names, ...tables, ...functions].filter((x) => !seen.has(x.name.toLowerCase()) && seen.add(x.name.toLowerCase())).slice(0, 12);
}

/** The columns of a table while `Table[` is open before `pos`: { start, items } or null. */
export function tableColumns(e, text, pos) {
  const m = /([A-Za-z_\u00c0-\uffff][\w.\u00c0-\uffff]*)\[([^\][]*)$/.exec(text.slice(0, pos));
  if (!m) return null;
  const table = e.book.sheets.flatMap((s) => s.tables ?? []).find((x) => x.name.toLowerCase() === m[1].toLowerCase());
  if (!table) return null;
  const low = m[2].toLowerCase();
  const items = [...(table.columns ?? []).map((c) => c.name ?? c), '#All', '#Data', '#Headers', '#Totals'].filter((n) => String(n).toLowerCase().startsWith(low));
  return { start: pos - m[2].length, items: items.slice(0, 12).map((n) => ({ name: n, description: table.name, glyph: n.startsWith('#') ? 'shTblDesign' : 'columns', insert: `${n}]` })) };
}

/** The texts in the block of filled cells above and below (r, c), without repeats. */
export function columnTexts(e, r, c) {
  const seen = new Map();
  for (const dir of [-1, 1]) for (let rr = r + dir, n = 0; rr >= 0 && n < 2000; rr += dir, n += 1) {
    const cell = e.cell(rr, c);
    if (!cell?.d) break;
    if (cell.k === 's' && !String(cell.i ?? '').startsWith('=') && !seen.has(cell.d.toLowerCase())) seen.set(cell.d.toLowerCase(), cell.d);
  }
  return [...seen.values()];
}

/** While an entry is typed: the one text of the column that begins with it is put behind the caret, selected. */
export function completeEntry(e, event) {
  if (e.mode !== 'enter' || event?.inputType !== 'insertText' || event.isComposing) return;
  const { input } = e;
  const typed = input.value;
  if (!typed || typed.startsWith('=') || input.selectionStart !== typed.length || /^[\d.+\-]/.test(typed)) return;
  const hits = columnTexts(e, e.editing.r, e.editing.c).filter((x) => x.toLowerCase().startsWith(typed.toLowerCase()));
  if (hits.length !== 1 || hits[0].length === typed.length || hits[0].includes('\n')) return;
  input.value = typed + hits[0].slice(typed.length);
  input.setSelectionRange(typed.length, input.value.length);
}

export const matchRow = (x, i) => `<div class="sheet-complete-item ${i === 0 ? 'active' : ''}" data-complete="${i}">${icon(x.glyph)}<b>${escapeHtml(x.name)}</b><span>${escapeHtml(x.description ?? '')}</span></div>`;

// ───────────────────────── the messages of a validated cell

/** The rule of the active cell, when it says something to the person. */
export function promptAt(e) {
  const { r, c } = e.sel.active;
  const v = (e.sheet.validation ?? []).find((x) => x.range && inRange(x.range, r, c));
  return v && !v.noPrompt && (v.prompt || v.promptTitle) ? v : null;
}

export const listAt = (e) => { const { r, c } = e.sel.active; return (e.sheet.validation ?? []).find((x) => x.type === 'list' && x.range && inRange(x.range, r, c)) ?? null; };
