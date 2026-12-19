// Tables: making one, rows and columns in and out, merging and splitting cells, borders, styles,
// shading, header rows and sorting. Everything works on the table that holds the caret, through a
// grid that knows which cell covers which slot (merged cells cover several).
import { selectionRange } from './format.js';
import { tableStyle } from './tablestyles.js';
import { setTablePlacement, tablePlacementOf } from './placement.js';
import { addLines, removeLines } from './tablecells.js';

export const TABLE_STYLES = ['plain', 'grid', 'striped', 'header', 'dark', 'colorful', 'minimal'];
export const TABLE_BORDERS = ['grid', 'horizontal', 'outer', 'none'];

export function tableHtml(rows, cols, { header = true, style = 'header' } = {}) {
  const cell = (tag) => `<${tag}><p><br></p></${tag}>`;
  const body = Array.from({ length: rows }, (_, r) => `<tr>${Array.from({ length: cols }, () => cell(header && r === 0 ? 'th' : 'td')).join('')}</tr>`).join('');
  return `<table class="grid" data-borders="grid" data-style="${style}">${body}</table>`;
}

/** Makes `table` `width` px wide (fixed), its columns all alike, as the DOCX layout makes a new table. */
export function fitTableWidth(table, width) {
  const cols = Math.max(1, ...[...table.rows].map((row) => [...row.cells].reduce((n, cell) => n + cell.colSpan, 0)));
  const each = Math.floor((width * 0.75 / cols) * 10) / 10;
  let group = table.querySelector(':scope > colgroup');
  if (!group) {
    group = document.createElement('colgroup');
    table.prepend(group);
  }
  group.innerHTML = Array.from({ length: cols }, () => `<col style="width:${each}pt">`).join('');
  table.style.width = `${(each * cols).toFixed(1)}pt`;
  table.style.tableLayout = 'fixed';
}

/** The cell and table that hold the caret. */
export function caretCell(root) {
  const range = selectionRange();
  if (!range || !root?.contains(range.startContainer)) return null;
  const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const cell = node?.closest('td, th');
  if (!cell || !root.contains(cell)) return null;
  return { cell, row: cell.parentElement, table: cell.closest('table') };
}

/** The table as slots: grid[r][c] = the cell covering that slot. */
export function gridOf(table) {
  const rows = [...table.rows];
  const grid = rows.map(() => []);
  rows.forEach((row, r) => {
    let c = 0;
    for (const cell of row.cells) {
      while (grid[r][c]) c += 1;
      for (let dr = 0; dr < cell.rowSpan; dr += 1) {
        for (let dc = 0; dc < cell.colSpan; dc += 1) {
          if (grid[r + dr]) grid[r + dr][c + dc] = cell;
        }
      }
      c += cell.colSpan;
    }
  });
  return grid;
}

const position = (grid, cell) => {
  for (let r = 0; r < grid.length; r += 1) {
    const c = grid[r].indexOf(cell);
    if (c >= 0) return { r, c };
  }
  return { r: 0, c: 0 };
};

const newCell = (tag = 'td') => {
  const cell = document.createElement(tag);
  cell.innerHTML = '<p><br></p>';
  return cell;
};

function caretInto(cell) {
  const range = document.createRange();
  range.selectNodeContents(cell.querySelector('p') ?? cell);
  range.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}

/** A table with areas of cells that have a look of their own: its lines go in and out with them (tablecells.js). */
const hasAreas = (table) => /"zones"/.test(table.dataset.tx ?? '');
const zoomOf = (table) => table.getBoundingClientRect().width / (table.offsetWidth || 1) || 1;

export function insertRow(root, below) {
  const at = caretCell(root);
  if (!at) return false;
  if (hasAreas(at.table)) return addLines(root, 'row', 1, below, zoomOf(at.table), true);
  const grid = gridOf(at.table);
  const { r } = position(grid, at.cell);
  const target = below ? r + at.cell.rowSpan - 1 : r;
  const width = grid[0]?.length ?? 1;
  const row = document.createElement('tr');
  const seen = new Set();
  for (let c = 0; c < width; c += 1) {
    const cell = grid[target][c];
    // A merged cell that spans across the new row grows instead.
    const spans = below ? position(grid, cell).r + cell.rowSpan - 1 > target : position(grid, cell).r < target;
    if (spans) {
      if (!seen.has(cell)) { cell.rowSpan += 1; seen.add(cell); }
      c += cell.colSpan - 1;
      continue;
    }
    row.append(newCell(cell.tagName === 'TH' && !below ? 'th' : 'td'));
  }
  const ref = at.table.rows[target];
  if (below) ref.after(row); else ref.before(row);
  if (row.cells[0]) caretInto(row.cells[0]);
  return true;
}

export function insertColumn(root, right) {
  const at = caretCell(root);
  if (!at) return false;
  if (hasAreas(at.table)) return addLines(root, 'col', 1, right, zoomOf(at.table), true);
  const grid = gridOf(at.table);
  const { c } = position(grid, at.cell);
  const target = right ? c + at.cell.colSpan - 1 : c;
  const done = new Set();
  grid.forEach((slots, r) => {
    const cell = slots[target];
    if (!cell || done.has(cell)) return;
    const start = position(grid, cell);
    const crosses = right ? start.c + cell.colSpan - 1 > target : start.c < target;
    if (crosses) { cell.colSpan += 1; done.add(cell); return; }
    if (start.r !== r) return;
    const made = newCell(cell.tagName === 'TH' ? 'th' : 'td');
    if (cell.rowSpan > 1) made.rowSpan = cell.rowSpan;
    if (right) cell.after(made); else cell.before(made);
    done.add(cell);
  });
  const cols = at.table.querySelector('colgroup');
  cols?.remove();
  return true;
}

export function deleteRow(root) {
  const at = caretCell(root);
  if (!at) return false;
  if (hasAreas(at.table)) return removeLines(root, 'row', { zoom: zoomOf(at.table), count: 1 });
  const grid = gridOf(at.table);
  const { r } = position(grid, at.cell);
  if (at.table.rows.length <= 1) { deleteTable(root); return true; }
  const row = at.table.rows[r];
  for (const cell of new Set(grid[r])) {
    const start = position(grid, cell);
    if (cell.rowSpan > 1) {
      if (start.r === r) {
        // The merged cell moves down a row.
        const next = at.table.rows[r + 1];
        cell.rowSpan -= 1;
        const after = grid[r + 1].slice(0, start.c).filter((x) => x.parentElement === next).pop();
        if (after) after.after(cell); else next.prepend(cell);
      } else cell.rowSpan -= 1;
    }
  }
  const neighbour = at.table.rows[r + 1] ?? at.table.rows[r - 1];
  row.remove();
  if (neighbour?.cells[0]) caretInto(neighbour.cells[0]);
  return true;
}

export function deleteColumn(root) {
  const at = caretCell(root);
  if (!at) return false;
  if (hasAreas(at.table)) return removeLines(root, 'col', { zoom: zoomOf(at.table), count: 1 });
  const grid = gridOf(at.table);
  const { c } = position(grid, at.cell);
  if ((grid[0]?.length ?? 0) <= 1) { deleteTable(root); return true; }
  for (const cell of new Set(grid.map((slots) => slots[c]))) {
    if (!cell) continue;
    if (cell.colSpan > 1) cell.colSpan -= 1; else cell.remove();
  }
  for (const row of [...at.table.rows]) if (!row.cells.length) row.remove();
  at.table.querySelector('colgroup')?.remove();
  const first = at.table.rows[0]?.cells[Math.max(0, c - 1)] ?? at.table.rows[0]?.cells[0];
  if (first) caretInto(first);
  return true;
}

export function deleteTable(root) {
  const at = caretCell(root);
  if (!at) return false;
  const p = document.createElement('p');
  p.innerHTML = '<br>';
  at.table.replaceWith(p);
  caretInto(p);
  return true;
}

/** Merges the caret's cell with the one to its right (dir 'right') or below ('down'). */
export function mergeCells(root, dir = 'right') {
  const at = caretCell(root);
  if (!at) return false;
  const grid = gridOf(at.table);
  const { r, c } = position(grid, at.cell);
  const other = dir === 'right' ? grid[r][c + at.cell.colSpan] : grid[r + at.cell.rowSpan]?.[c];
  if (!other || other === at.cell) return false;
  const o = position(grid, other);
  if (dir === 'right' && (o.r !== r || other.rowSpan !== at.cell.rowSpan)) return false;
  if (dir === 'down' && (o.c !== c || other.colSpan !== at.cell.colSpan)) return false;
  if (other.textContent.trim() || other.querySelector('img')) at.cell.append(...other.childNodes);
  if (dir === 'right') at.cell.colSpan += other.colSpan; else at.cell.rowSpan += other.rowSpan;
  other.remove();
  return true;
}

// ───────────────────────── a block of cells chosen with the mouse (drag, or Shift+click)

/**
 * The block of cells from cell `a` to cell `b` of `table`: the rectangle of slots between them,
 * grown until no merged cell sticks out of it. { r0, c0, r1, c1, cells } (cells in document order).
 */
export function cellBlock(table, a, b) {
  return blockAround(table, [a, b]);
}

/** The smallest block of `table` that holds every cell of `list` whole (see cellBlock). */
function blockAround(table, list) {
  const grid = gridOf(table);
  const at = list.map((cell) => ({ cell, ...position(grid, cell) }));
  let r0 = Math.min(...at.map((p) => p.r));
  let c0 = Math.min(...at.map((p) => p.c));
  let r1 = Math.max(...at.map((p) => p.r + p.cell.rowSpan - 1));
  let c1 = Math.max(...at.map((p) => p.c + p.cell.colSpan - 1));
  for (let grown = true; grown;) {
    grown = false;
    for (let r = r0; r <= r1; r += 1) {
      for (let c = c0; c <= c1; c += 1) {
        const cell = grid[r]?.[c];
        if (!cell) continue;
        const p = position(grid, cell);
        const next = [Math.min(r0, p.r), Math.min(c0, p.c), Math.max(r1, p.r + cell.rowSpan - 1), Math.max(c1, p.c + cell.colSpan - 1)];
        if (next[0] !== r0 || next[1] !== c0 || next[2] !== r1 || next[3] !== c1) { [r0, c0, r1, c1] = next; grown = true; }
      }
    }
  }
  const inside = new Set();
  for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) if (grid[r]?.[c]) inside.add(grid[r][c]);
  const cells = [...table.querySelectorAll('td, th')].filter((cell) => inside.has(cell));
  return { r0, c0, r1, c1, cells };
}

/** Shows `cells` as chosen (null or an empty list: none in `root`). */
export function markCells(root, cells) {
  for (const cell of root.querySelectorAll('.cell-selected')) {
    cell.classList.remove('cell-selected');
    if (!cell.classList.length) cell.removeAttribute('class');
  }
  for (const cell of cells ?? []) cell.classList.add('cell-selected');
}

/**
 * Merges the chosen block of cells (several rows and columns) into its top-left cell: their text
 * goes into it, one paragraph after another. Rows left with no cell of their own go away.
 */
export function mergeSelection(root) {
  const at = caretCell(root);
  const chosen = at ? [...at.table.querySelectorAll('.cell-selected')] : [];
  if (chosen.length < 2) return false;
  const table = at.table;
  const { r0, c0, r1, c1, cells } = blockAround(table, chosen);
  const grid = gridOf(table);
  const first = grid[r0][c0];
  const empty = (cell) => !cell.textContent.trim() && !cell.querySelector('img, table, .shape, .math, .field');
  if (empty(first)) first.replaceChildren();
  for (const cell of cells) {
    if (cell === first) continue;
    if (!empty(cell)) first.append(...cell.childNodes);
    cell.remove();
  }
  if (!first.childNodes.length) first.innerHTML = '<p><br></p>';
  first.rowSpan = r1 - r0 + 1;
  first.colSpan = c1 - c0 + 1;
  // A row whose every slot is now covered from above has no cells: the cells over it get shorter.
  for (let i = table.rows.length - 1; i >= 0; i -= 1) {
    const row = table.rows[i];
    if (row.cells.length) continue;
    for (const cell of new Set(gridOf(table)[i] ?? [])) if (cell && cell.rowSpan > 1) cell.rowSpan -= 1;
    row.remove();
  }
  markCells(root, null);
  caretInto(first);
  return true;
}

/** Splits a merged cell back into single cells. */
export function splitCell(root) {
  const at = caretCell(root);
  if (!at || (at.cell.colSpan === 1 && at.cell.rowSpan === 1)) return false;
  const grid = gridOf(at.table);
  const { r, c } = position(grid, at.cell);
  const { rowSpan, colSpan } = at.cell;
  at.cell.rowSpan = 1;
  at.cell.colSpan = 1;
  for (let k = 1; k < colSpan; k += 1) at.cell.after(newCell(at.cell.tagName.toLowerCase()));
  for (let dr = 1; dr < rowSpan; dr += 1) {
    const row = at.table.rows[r + dr];
    const before = grid[r + dr].slice(0, c).filter((x) => x.parentElement === row).pop();
    const cells = Array.from({ length: colSpan }, () => newCell());
    if (before) before.after(...cells); else row.prepend(...cells);
  }
  return true;
}

/** Splits a cell into `cols` columns (the others in its column widen). */
export function splitCellInto(root, cols) {
  const at = caretCell(root);
  if (!at || cols < 2) return false;
  const grid = gridOf(at.table);
  const { c } = position(grid, at.cell);
  for (const other of new Set(grid.map((slots) => slots[c]))) if (other && other !== at.cell) other.colSpan += cols - 1;
  for (let k = 1; k < cols; k += 1) at.cell.after(newCell(at.cell.tagName.toLowerCase()));
  at.table.querySelector('colgroup')?.remove();
  return true;
}

export function setTableStyle(root, style) {
  const at = caretCell(root);
  if (!at) return false;
  at.table.dataset.style = style;
  const borders = tableStyle(style)?.borders;
  if (borders) { at.table.dataset.borders = borders; at.table.className = borders; }
  return true;
}

export function setTableBorders(root, borders) {
  const at = caretCell(root);
  if (!at) return false;
  at.table.dataset.borders = borders;
  at.table.className = borders;
  return true;
}

export function setTableAlign(root, align) {
  const at = caretCell(root);
  if (!at) return false;
  // A table the text goes around stays so when it can (left or right); centred, it stands alone.
  setTablePlacement(at.table, align === 'center' ? { wrap: 'inline', align } : { align });
  return true;
}

export const tableAlign = (table) => tablePlacementOf(table).align;

/** The caret's table: alone on its lines ('inline') or with the text around it ('square'). */
export function setTableWrap(root, wrap) {
  const at = caretCell(root);
  if (!at) return false;
  setTablePlacement(at.table, { wrap });
  return true;
}

/** The first `n` rows are header rows (th, repeated on each page when printed). */
export function setHeaderRows(root, n) {
  const at = caretCell(root);
  if (!at) return false;
  [...at.table.rows].forEach((row, i) => {
    for (const cell of [...row.cells]) {
      const want = i < n ? 'TH' : 'TD';
      if (cell.tagName === want) continue;
      const made = document.createElement(want.toLowerCase());
      for (const attr of cell.attributes) made.setAttribute(attr.name, attr.value);
      made.append(...cell.childNodes);
      cell.replaceWith(made);
    }
  });
  return true;
}

export const headerRows = (table) => [...table.rows].findIndex((row) => ![...row.cells].every((cell) => cell.tagName === 'TH')) === -1 ? table.rows.length : [...table.rows].findIndex((row) => ![...row.cells].every((cell) => cell.tagName === 'TH'));

export function setCellShading(root, color) {
  const at = caretCell(root);
  if (!at) return false;
  for (const cell of selectedCells(root, at)) cell.style.backgroundColor = color || '';
  return true;
}

export function setCellAlign(root, valign) {
  const at = caretCell(root);
  if (!at) return false;
  for (const cell of selectedCells(root, at)) cell.style.verticalAlign = valign === 'top' ? '' : valign;
  return true;
}

/** The cells the selection touches (the caret's cell when nothing is selected). */
export function selectedCells(root, at = caretCell(root)) {
  const range = selectionRange();
  if (!at) return [];
  const chosen = [...at.table.querySelectorAll('.cell-selected')];
  if (chosen.length) return chosen;
  if (!range || range.collapsed) return [at.cell];
  const cells = [...at.table.querySelectorAll('td, th')].filter((cell) => range.intersectsNode(cell));
  return cells.length ? cells : [at.cell];
}

/** Sorts the rows under the header by the caret's column (numbers as numbers). */
export function sortRows(root, descending = false) {
  const at = caretCell(root);
  if (!at) return false;
  const grid = gridOf(at.table);
  if (grid.some((slots) => slots.some((cell) => cell.rowSpan > 1))) return false;
  const { c } = position(grid, at.cell);
  const head = headerRows(at.table);
  const rows = [...at.table.rows].slice(head);
  const key = (row) => gridOf(at.table)[[...at.table.rows].indexOf(row)][c]?.textContent.trim() ?? '';
  const keys = new Map(rows.map((row) => [row, key(row)]));
  const num = (text) => Number(text.replace(/[,\s%₩$€]/g, ''));
  rows.sort((a, b) => {
    const x = keys.get(a);
    const y = keys.get(b);
    const order = Number.isFinite(num(x)) && Number.isFinite(num(y)) && x && y ? num(x) - num(y) : x.localeCompare(y);
    return descending ? -order : order;
  });
  const parent = rows[0]?.parentElement;
  for (const row of rows) parent?.append(row);
  return true;
}

/** Tab in a table: the next cell (a new row after the last cell); Shift+Tab: the previous one. */
export function tabInTable(root, back) {
  const at = caretCell(root);
  if (!at) return false;
  const cells = [...at.table.querySelectorAll('td, th')].filter((cell) => cell.closest('table') === at.table);
  const index = cells.indexOf(at.cell);
  const next = cells[index + (back ? -1 : 1)];
  if (next) {
    const range = document.createRange();
    range.selectNodeContents(next);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  }
  if (back) return true;
  insertRow(root, true);
  return true;
}

/** Converts tab- or comma-separated lines (the selection) into a table. */
export function textToTableHtml(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return '';
  const sep = lines.some((line) => line.includes('\t')) ? '\t' : ',';
  const rows = lines.map((line) => line.split(sep));
  const cols = Math.max(...rows.map((r) => r.length));
  const esc = (s) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
  return `<table class="grid" data-borders="grid">${rows.map((r) => `<tr>${Array.from({ length: cols }, (_, i) => `<td><p>${esc((r[i] ?? '').trim()) || '<br>'}</p></td>`).join('')}</tr>`).join('')}</table>`;
}
