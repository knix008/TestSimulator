// More work on a whole table (tables.js has rows, columns and merging): even rows and columns, fitting
// to the content or the page, splitting and joining tables, cells split into a grid, tables to text,
// borders side by side, sorting by several keys, rows turned into columns, series and block sums.
import { caretCell, gridOf, cellBlock, selectedCells, headerRows } from './tables.js';
import { planOf, applyPlan, splitAlong, setCellBorder } from './tabledraw.js';
import { setCellX } from './tablelook.js';
import { calcField, setCalc, calcFields, Calculator, columnName, numberIn } from './tableformula.js';
import { continueSeries } from './series.js';

const round1 = (v) => Math.round(v * 10) / 10;
export const emptyCell = (cell) => !cell.textContent.replace(/[\u200b\s]/g, '') && !cell.querySelector('img, table, .shape, .math, .field');
const paragraph = (text = '') => { const p = document.createElement('p'); if (text) p.textContent = text; else p.innerHTML = '<br>'; return p; };
export function caretTo(node, end = false) {
  const range = document.createRange();
  range.selectNodeContents(node.querySelector?.('p') ?? node);
  range.collapse(!end);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}
/** A cell with another tag (td ↔ th), everything else kept. */
export function retag(cell, tag) {
  if (cell.tagName === tag.toUpperCase()) return cell;
  const made = document.createElement(tag);
  for (const a of cell.attributes) made.setAttribute(a.name, a.value);
  made.append(...cell.childNodes);
  cell.replaceWith(made);
  return made;
}
/** The chosen block of cells, or every cell of the table when none is chosen. */
export function blockOf(root, at = caretCell(root)) {
  if (!at) return null;
  const list = selectedCells(root, at).filter((c) => c.closest('table') === at.table);
  return cellBlock(at.table, list[0], list[list.length - 1]);
}

// ───────────────────────── sizes

/** The table's column widths as they are drawn (pt). */
export function columnWidths(table, zoom) {
  const { xs } = planOf(table, zoom);
  return xs.slice(1).map((x, i) => (x - xs[i]) * 0.75);
}
export function setColumnWidths(table, widths) {
  let group = table.querySelector(':scope > colgroup');
  if (!group) { group = document.createElement('colgroup'); table.insertBefore(group, table.querySelector(':scope > caption')?.nextSibling ?? table.firstChild); }
  group.innerHTML = widths.map((w) => `<col style="width:${round1(w)}pt">`).join('');
  table.style.width = `${widths.reduce((a, b) => a + round1(b), 0).toFixed(1)}pt`;
  table.style.tableLayout = 'fixed';
}

/** The columns (of the chosen block, else all) alike; the table keeps its width. */
export function distributeColumns(root, zoom) {
  const at = caretCell(root);
  if (!at) return false;
  const widths = columnWidths(at.table, zoom);
  const block = blockOf(root, at);
  const [a, b] = block && block.c1 > block.c0 ? [block.c0, block.c1] : [0, widths.length - 1];
  const each = widths.slice(a, b + 1).reduce((x, y) => x + y, 0) / (b - a + 1);
  setColumnWidths(at.table, widths.map((w, i) => (i >= a && i <= b ? each : w)));
  return true;
}
export function distributeRows(root, zoom) {
  const at = caretCell(root);
  if (!at) return false;
  const rows = [...at.table.rows];
  const block = blockOf(root, at);
  const [a, b] = block && block.r1 > block.r0 ? [block.r0, block.r1] : [0, rows.length - 1];
  const some = rows.slice(a, b + 1);
  const tall = () => some.map((row) => row.getBoundingClientRect().height);
  const total = tall().reduce((n, h) => n + h, 0);
  // (None can be lower than what stands in it.)
  for (const row of some) row.style.height = '';
  const each = (Math.max(total / some.length, ...tall()) / zoom) * 0.75;
  for (const row of some) row.style.height = `${round1(each)}pt`;
  return true;
}
/** 'content': as wide as what is in it; 'page': as wide as the text (px), the columns in proportion; 'fixed': as it is now. */
export function fitTable(root, how, { zoom = 1, width = 0 } = {}) {
  const at = caretCell(root);
  if (!at) return false;
  const { table } = at;
  if (how === 'content') {
    table.querySelector(':scope > colgroup')?.remove();
    table.style.width = '';
    table.style.tableLayout = '';
    for (const cell of table.querySelectorAll('td, th')) if (cell.closest('table') === table) cell.style.width = '';
    if (!table.getAttribute('style')) table.removeAttribute('style');
    return true;
  }
  const widths = columnWidths(table, zoom);
  const total = widths.reduce((a, b) => a + b, 0);
  setColumnWidths(table, how === 'page' && width > 0 ? widths.map((w) => (w / total) * width * 0.75) : widths);
  return true;
}

// ───────────────────────── one table into two, two into one

/** The caret's row and those under it become a table of their own. */
export function splitTable(root) {
  const at = caretCell(root);
  if (!at) return false;
  const rows = [...at.table.rows];
  const r = rows.indexOf(at.row);
  // Not through a merged cell.
  if (r < 1 || gridOf(at.table)[r].some((cell, c) => cell && cell === gridOf(at.table)[r - 1][c])) return false;
  const rest = at.table.cloneNode(false);
  const group = at.table.querySelector(':scope > colgroup');
  if (group) rest.append(group.cloneNode(true));
  const body = document.createElement('tbody');
  body.append(...rows.slice(r));
  rest.append(body);
  const between = paragraph();
  at.table.after(between, rest);
  caretTo(between);
  return true;
}
/** The table after the caret's (only empty lines between them) goes on as its rows. */
export function joinTables(root) {
  const at = caretCell(root);
  if (!at) return false;
  const gap = [];
  let next = at.table.nextElementSibling;
  while (next && next.tagName === 'P' && !next.textContent.trim() && !next.querySelector('img, .shape, .math, .field')) { gap.push(next); next = next.nextElementSibling; }
  if (next?.tagName !== 'TABLE') return false;
  const width = (table) => Math.max(...gridOf(table).map((l) => l.length));
  const [a, b] = [width(at.table), width(next)];
  for (const el of gap) el.remove();
  const last = at.table.rows[at.table.rows.length - 1];
  last.after(...[...next.rows].map((row) => { for (const cell of [...row.cells]) retag(cell, 'td'); return row; }));
  next.remove();
  // The narrower one's last cells go on to the edge.
  if (a !== b) {
    const all = [...at.table.rows];
    const grid = gridOf(at.table);
    const most = Math.max(a, b);
    all.forEach((row, r) => { const end = grid[r][grid[r].length - 1]; if (grid[r].length < most && end && end.parentElement === row) end.colSpan += most - grid[r].length; });
    if (a < b) at.table.querySelector(':scope > colgroup')?.remove();
  }
  return true;
}

/** A cell split into rows × cols of its own. */
export function splitCellGrid(root, rows, cols, zoom = 1) {
  const at = caretCell(root);
  if (!at || (rows < 2 && cols < 2)) return false;
  const plan = planOf(at.table, zoom);
  const me = plan.cells.find((c) => c.el === at.cell);
  const [x0, x1, y0, y1] = [plan.xs[me.c], plan.xs[me.c + me.cs], plan.ys[me.r], plan.ys[me.r + me.rs]];
  for (let i = 1; i < cols; i += 1) { const x = x0 + ((x1 - x0) * i) / cols; splitAlong(plan, { x0: x, x1: x, y0: y0 + 1, y1: y1 - 1 }); }
  for (let i = 1; i < rows; i += 1) { const y = y0 + ((y1 - y0) * i) / rows; splitAlong(plan, { x0: x0 + 1, x1: x1 - 1, y0: y, y1: y }); }
  applyPlan(plan);
  return true;
}

// ───────────────────────── text

/** The table as lines of text, its cells with `separator` between them ('paragraph': each a line of its own). */
export function tableToText(root, separator = '\t') {
  const at = caretCell(root);
  if (!at) return false;
  const out = [];
  const caption = at.table.querySelector(':scope > caption');
  if (caption?.textContent.trim()) out.push(paragraph(caption.textContent.trim()));
  for (const row of at.table.rows) {
    if (separator === 'paragraph') { for (const cell of row.cells) out.push(...(cell.childNodes.length ? [...cell.childNodes] : [paragraph()])); continue; }
    const line = document.createElement('p');
    [...row.cells].forEach((cell, i) => {
      if (i) line.append(separator);
      // Several paragraphs of a cell stand on one line.
      const blocks = [...cell.children].filter((b) => /^(P|H[1-6]|DIV|LI|PRE)$/.test(b.tagName));
      if (!blocks.length) line.append(...cell.childNodes);
      blocks.forEach((b, k) => { if (k) line.append(' '); line.append(...[...b.childNodes].filter((n) => n.nodeName !== 'BR')); });
    });
    if (!line.textContent && !line.querySelector('*')) line.innerHTML = '<br>';
    out.push(line);
  }
  at.table.replaceWith(...out);
  if (out[0]) caretTo(out[0]);
  return true;
}

// ───────────────────────── borders

/** Draws `css` ('' the table's own, 'hidden' no line) on sides of the chosen cells: all, outer, inner, innerH, innerV, top, right, bottom, left. */
export function setBlockBorders(root, which, css) {
  const at = caretCell(root);
  const block = blockOf(root, at);
  if (!block) return false;
  const grid = gridOf(at.table);
  const { r0, c0, r1, c1 } = block;
  const has = (side) => which === 'all' || which === side || (which === 'outer' && ['top', 'right', 'bottom', 'left'].includes(side)) || (which === 'inner' && side.startsWith('inner'));
  for (let r = r0; r <= r1; r += 1) {
    for (let c = c0; c <= c1; c += 1) {
      const cell = grid[r]?.[c];
      if (!cell) continue;
      // A line is drawn by both cells beside it, so neither's old one wins.
      const line = (side, back, edge, inner, beside) => {
        if (cell === beside || !has(edge ? side : inner)) return;
        setCellBorder(cell, side, css);
        if (beside) setCellBorder(beside, back, css);
      };
      line('top', 'bottom', r === r0, 'innerH', grid[r - 1]?.[c]);
      line('bottom', 'top', r === r1, 'innerH', grid[r + 1]?.[c]);
      line('left', 'right', c === c0, 'innerV', grid[r]?.[c - 1]);
      line('right', 'left', c === c1, 'innerV', grid[r]?.[c + 1]);
    }
  }
  return true;
}

/** Changes what the chosen cells have (tablelook.js CellX). */
export function setCells(root, change) {
  const at = caretCell(root);
  if (!at) return false;
  for (const cell of selectedCells(root, at)) setCellX(cell, change);
  return true;
}

// ───────────────────────── order

const asDate = (text) => { const m = /(\d{4})[-./년 ]+(\d{1,2})[-./월 ]+(\d{1,2})/.exec(text); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) : null; };
/** Sorts by several keys: [{ col, type: 'auto' | 'text' | 'number' | 'date', descending }]. header: the first rows stay. */
export function sortTable(root, keys, { header = true, matchCase = false } = {}) {
  const at = caretCell(root);
  if (!at || !keys.length || [...at.table.querySelectorAll('[rowspan]')].some((c) => c.closest('table') === at.table && c.rowSpan > 1)) return false;
  const head = header ? Math.max(1, headerRows(at.table) % at.table.rows.length) : 0;
  const grid = gridOf(at.table);
  const rows = [...at.table.rows].map((row, i) => ({ row, texts: grid[i].map((cell) => cell.textContent.replace(/\u200b/g, '').trim()) })).slice(head);
  if (rows.length < 2) return false;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: matchCase ? 'variant' : 'accent', caseFirst: matchCase ? 'upper' : 'false' });
  const kinds = keys.map(({ col, type }) => {
    if (type && type !== 'auto') return type;
    const texts = rows.map((r) => r.texts[col] ?? '').filter(Boolean);
    return texts.length && texts.every((x) => numberIn(x) !== null) ? 'number' : texts.length && texts.every((x) => asDate(x) !== null) ? 'date' : 'text';
  });
  const read = { number: numberIn, date: asDate };
  rows.sort((a, b) => {
    for (let i = 0; i < keys.length; i += 1) {
      const { col, descending } = keys[i];
      const [x, y] = [a.texts[col] ?? '', b.texts[col] ?? ''];
      // What is empty (or no number where numbers are sorted) stays last either way.
      const [p, q] = read[kinds[i]] ? [read[kinds[i]](x), read[kinds[i]](y)] : [x || null, y || null];
      if (p === null || q === null) { if (p !== q) return p === null ? 1 : -1; continue; }
      const order = typeof p === 'number' ? p - q : collator.compare(p, q);
      if (order) return descending ? -order : order;
    }
    return 0;
  });
  const parent = rows[0].row.parentElement;
  for (const { row } of rows) parent.append(row);
  return true;
}

/** Rows become columns and columns rows (merged cells too). */
export function transpose(root) {
  const at = caretCell(root);
  if (!at) return false;
  const { table } = at;
  const grid = gridOf(table);
  const head = headerRows(table);
  const places = new Map();
  grid.forEach((line, r) => line.forEach((cell, c) => { if (cell && !places.has(cell)) places.set(cell, { r, c, rs: cell.rowSpan, cs: cell.colSpan }); }));
  const count = Math.max(...grid.map((l) => l.length));
  const body = document.createElement('tbody');
  const firstColumn = grid.every((line) => line[0]?.tagName === 'TH');
  for (let r = 0; r < count; r += 1) {
    const tr = document.createElement('tr');
    const cells = [...places].filter(([, p]) => p.c === r).sort((a, b) => a[1].r - b[1].r);
    for (const [cell, p] of cells) {
      if (p.cs > 1) cell.rowSpan = p.cs; else cell.removeAttribute('rowspan');
      if (p.rs > 1) cell.colSpan = p.rs; else cell.removeAttribute('colspan');
      tr.append(cell);
      retag(cell, (head > 0 && r === 0) || (firstColumn && !head) ? 'th' : 'td');
    }
    body.append(tr);
  }
  for (const part of table.querySelectorAll(':scope > thead, :scope > tbody, :scope > tfoot')) part.remove();
  table.querySelector(':scope > colgroup')?.remove();
  table.append(body);
  caretTo(table.rows[0].cells[0]);
  return true;
}

// ───────────────────────── series and sums

const textOf = (cell) => cell.textContent.replace(/\u200b/g, '').trim();
function write(cell, text) {
  // Into the cell's first paragraph, in the letters' own format.
  const p = cell.querySelector('p, h1, h2, h3, h4, h5, h6, li') ?? cell;
  const run = p.querySelector('span:not(.field), b, i, u, strong, em');
  if (run) { run.textContent = text; for (const n of [...p.childNodes]) if (n !== run && !n.contains(run)) n.remove(); } else p.textContent = text;
}
/** The first filled cells of each chosen column (of each row, when only rows are open) go on as a series. → the number filled. */
export function fillSeries(root, lists = [], direction = '') {
  const at = caretCell(root);
  const block = blockOf(root, at);
  if (!block || block.cells.length < 2) return 0;
  const grid = gridOf(at.table);
  const line = (cells) => [...new Set(cells.filter(Boolean))];
  const columns = Array.from({ length: block.c1 - block.c0 + 1 }, (_, i) => line(Array.from({ length: block.r1 - block.r0 + 1 }, (_x, k) => grid[block.r0 + k][block.c0 + i])));
  const rows = Array.from({ length: block.r1 - block.r0 + 1 }, (_, i) => line(Array.from({ length: block.c1 - block.c0 + 1 }, (_x, k) => grid[block.r0 + i][block.c0 + k])));
  const open = (l) => !emptyCell(l[0]) && l.some(emptyCell);
  const down = direction ? direction === 'down' : rows.length > 1 && columns.some(open) && !(rows.every(open) && rows[0].length > 1 && columns.slice(1).every((c) => c.every(emptyCell)));
  let filled = 0;
  for (const cells of down ? columns : rows) {
    if (!open(cells)) continue;
    const seeds = cells.slice(0, cells.findIndex(emptyCell)).map(textOf);
    const rest = cells.slice(seeds.length).filter(emptyCell);
    continueSeries(seeds, rest.length, lists).forEach((text, i) => { write(rest[i], text); filled += 1; });
  }
  return filled;
}

/** Puts a formula into a cell, in place of what is there. */
export function putFormula(cell, formula, format = '') {
  const old = calcFields(cell).find((f) => f.closest('td, th') === cell);
  const field = old ?? calcField();
  const text = formula.trim().startsWith('=') ? formula.trim() : `=${formula.trim()}`;
  const calc = new Calculator(cell.closest('table'));
  const { text: shown, error } = calc.show(text, format, cell);
  if (!old) {
    const p = cell.querySelector('p, h1, h2, h3, h4, h5, h6') ?? cell;
    p.replaceChildren(field);
  }
  setCalc(field, { shown, format, formula: text });
  return { shown, error };
}

/**
 * Block sum, average, product …: into the empty cells at the end of the chosen rows or columns. With no
 * empty ones there → { value } only. fn: SUM, AVERAGE, PRODUCT, MIN, MAX, COUNT.
 */
export function blockCalc(root, fn, format = '') {
  const at = caretCell(root);
  const block = blockOf(root, at);
  if (!block) return null;
  const grid = gridOf(at.table);
  const { r0, c0, r1, c1 } = block;
  const name = (r, c) => `${columnName(c)}${r + 1}`;
  const numbers = new Calculator(at.table).numbers(block.cells);
  const lastRow = r1 > r0 && Array.from({ length: c1 - c0 + 1 }, (_, i) => grid[r1][c0 + i]).some(emptyCell);
  const lastCol = c1 > c0 && Array.from({ length: r1 - r0 + 1 }, (_, i) => grid[r0 + i][c1]).some(emptyCell);
  let made = 0;
  const some = (cells) => new Calculator(at.table).numbers(cells).length > 0;
  if (lastRow) {
    for (let c = c0; c <= c1; c += 1) {
      const cell = grid[r1][c];
      const above = Array.from({ length: r1 - r0 }, (_, i) => grid[r0 + i][c]);
      if (emptyCell(cell) && some(above)) { putFormula(cell, `=${fn}(${name(r0, c)}:${name(r1 - 1, c)})`, format); made += 1; }
    }
  }
  if (lastCol) {
    for (let r = r0; r <= r1; r += 1) {
      const cell = grid[r][c1];
      const before = Array.from({ length: c1 - c0 }, (_, i) => grid[r][c0 + i]);
      if (emptyCell(cell) && some(before)) { putFormula(cell, `=${fn}(${name(r, c0)}:${name(r, c1 - 1)})`, format); made += 1; }
    }
  }
  const value = { SUM: (v) => v.reduce((a, b) => a + b, 0), AVERAGE: (v) => v.reduce((a, b) => a + b, 0) / v.length, PRODUCT: (v) => v.reduce((a, b) => a * b, 1), MIN: (v) => Math.min(...v), MAX: (v) => Math.max(...v), COUNT: (v) => v.length }[fn];
  return { made, value: numbers.length ? value(numbers) : null, count: numbers.length };
}
