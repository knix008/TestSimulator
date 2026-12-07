// Tables: making one, rows and columns in and out, merging and splitting cells, borders, styles,
// shading, header rows and sorting. Everything works on the table that holds the caret, through a
// grid that knows which cell covers which slot (merged cells cover several).
import { selectionRange } from './format.js';
import { setTablePlacement, tablePlacementOf } from './placement.js';

export const TABLE_STYLES = ['plain', 'grid', 'striped', 'header', 'dark', 'colorful', 'minimal'];
export const TABLE_BORDERS = ['grid', 'horizontal', 'outer', 'none'];

export function tableHtml(rows, cols, { header = true, style = 'header' } = {}) {
  const cell = (tag) => `<${tag}><p><br></p></${tag}>`;
  const body = Array.from({ length: rows }, (_, r) => `<tr>${Array.from({ length: cols }, () => cell(header && r === 0 ? 'th' : 'td')).join('')}</tr>`).join('');
  return `<table class="grid" data-borders="grid" data-style="${style}">${body}</table>`;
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

export function insertRow(root, below) {
  const at = caretCell(root);
  if (!at) return false;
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
