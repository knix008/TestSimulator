// Tables sized with the mouse: a column border inside the table dragged sideways changes the two
// columns beside it; a row's border inside the table sets that row's height. The table's own outer
// border (its right edge, its bottom edge, or the corner between them) sizes the whole table: every
// column, or every row, grows or shrinks in proportion, so the cells keep their shares. The sizes go into <col style="width:…pt">
// and <tr style="height:…pt">, which the document keeps (and the DOCX layout, ODT and HTML files carry).
const EDGE = 4; // how near a border the pointer must be (screen pixels)
const MIN_COL = 14; // pt
const MIN_ROW = 10; // pt
const PT = 4 / 3; // CSS pixels in a point

/** The x positions (screen) of the column borders of `table`: its left edge, then each column's right edge. */
export function columnEdges(table) {
  const left = table.getBoundingClientRect().left;
  const rights = new Set();
  for (const cell of table.querySelectorAll(':scope > tbody > tr > td, :scope > tbody > tr > th, :scope > thead > tr > td, :scope > thead > tr > th, :scope > tr > td, :scope > tr > th')) {
    rights.add(Math.round(cell.getBoundingClientRect().right * 2) / 2);
  }
  return [left, ...[...rights].sort((a, b) => a - b).filter((x, i, all) => i === 0 || x - all[i - 1] > 2)];
}

const rowsOf = (table) => [...table.rows].filter((row) => row.closest('table') === table);

/**
 * What a press at the pointer would resize: { table, kind: 'col', index } (the border after column
 * index), { table, kind: 'row', row }, or the outer border: { table, kind: 'col' | 'row' | 'corner',
 * outer: true } (the right edge, the bottom edge, the corner). null: nothing.
 */
export function tableEdgeAt(event, root) {
  const table = event.target.closest?.('table');
  if (!table || !root.contains(table) || table.closest('.toc')) return null;
  const x = event.clientX;
  const y = event.clientY;
  const edges = columnEdges(table);
  const rows = rowsOf(table);
  const right = Math.abs(x - edges[edges.length - 1]) <= EDGE;
  const bottom = rows.length > 0 && Math.abs(y - rows[rows.length - 1].getBoundingClientRect().bottom) <= EDGE;
  if (right && bottom) return { table, kind: 'corner', outer: true, edges };
  if (right) return { table, kind: 'col', outer: true, index: edges.length - 2, edges };
  if (bottom) return { table, kind: 'row', outer: true };
  for (let i = 1; i < edges.length - 1; i++) if (Math.abs(x - edges[i]) <= EDGE) return { table, kind: 'col', index: i - 1, edges };
  for (const row of rows.slice(0, -1)) if (Math.abs(y - row.getBoundingClientRect().bottom) <= EDGE) return { table, kind: 'row', row };
  return null;
}

/** The rows' heights (pt) as drawn now. */
const rowHeights = (table, zoom) => rowsOf(table).map((row) => row.getBoundingClientRect().height / zoom / PT);

/** Set column widths are exact (as in the DOCX layout): a fixed layout as wide as the columns together. */
function setTableWidth(table, widths) {
  table.style.width = `${widths.reduce((a, b) => a + b, 0).toFixed(1)}pt`;
  table.style.tableLayout = 'fixed';
}

/** The table's column widths (pt) as drawn now, written as its <colgroup>. */
function fixColumns(table, edges, zoom) {
  const widths = edges.slice(1).map((x, i) => (x - edges[i]) / zoom / PT);
  let group = table.querySelector(':scope > colgroup');
  if (!group) {
    group = document.createElement('colgroup');
    table.insertBefore(group, table.querySelector(':scope > caption')?.nextSibling ?? table.firstChild);
  }
  group.innerHTML = widths.map((w) => `<col style="width:${w.toFixed(1)}pt">`).join('');
  setTableWidth(table, widths);
  return widths;
}

/**
 * Drags the border found by tableEdgeAt. view: { zoom, body } (the document view); onDone() when the
 * mouse is let go and something changed. A thin line shows where the border goes.
 */
export function dragTableEdge(event, at, view, onDone) {
  event.preventDefault();
  const zoom = view.zoom || 1;
  const x0 = event.clientX;
  const y0 = event.clientY;
  const guide = document.createElement('div');
  guide.className = `table-drag-guide ${at.kind}`;
  document.body.appendChild(guide);
  const tableRect = at.table.getBoundingClientRect();
  let changed = false;
  let move;
  if (at.outer) {
    // The outer border: all the columns (right edge) and / or all the rows (bottom edge) in proportion.
    const cols = at.kind !== 'row' ? fixColumns(at.table, at.edges, zoom) : null;
    const total = cols ? cols.reduce((a, b) => a + b, 0) : 0;
    const room = view.body.getBoundingClientRect().width / zoom / PT - total;
    const rows = at.kind !== 'col' ? rowsOf(at.table) : [];
    const heights = rows.length ? rowHeights(at.table, zoom) : [];
    const tall = heights.reduce((a, b) => a + b, 0);
    move = (e) => {
      if (cols) {
        // Never narrower than the smallest column allows, never wider than the text column.
        const least = Math.max(...cols.map((w) => MIN_COL / w)) * total;
        const width = Math.max(least, Math.min(total + room, total + (e.clientX - x0) / zoom / PT));
        const k = width / total;
        const next = cols.map((w) => w * k);
        at.table.querySelectorAll(':scope > colgroup > col').forEach((col, i) => { col.style.width = `${next[i].toFixed(1)}pt`; });
        setTableWidth(at.table, next);
        changed = changed || Math.abs(width - total) > 0.2;
      }
      if (rows.length) {
        const least = Math.max(...heights.map((h) => MIN_ROW / h)) * tall;
        const k = Math.max(least, tall + (e.clientY - y0) / zoom / PT) / tall;
        rows.forEach((row, i) => { row.style.height = `${(heights[i] * k).toFixed(1)}pt`; });
        changed = changed || Math.abs(e.clientY - y0) > 1;
      }
      const r = at.table.getBoundingClientRect();
      if (at.kind === 'row') Object.assign(guide.style, { top: `${r.bottom}px`, left: `${r.left}px`, width: `${r.width}px` });
      else if (at.kind === 'col') Object.assign(guide.style, { left: `${r.right}px`, top: `${r.top}px`, height: `${r.height}px` });
      else Object.assign(guide.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    };
  } else if (at.kind === 'col') {
    const widths = fixColumns(at.table, at.edges, zoom);
    const start = [...widths];
    const i = at.index;
    const last = i === widths.length - 1;
    // The table may not grow past the text column.
    const room = (view.body.getBoundingClientRect().width / zoom / PT) - start.reduce((a, b) => a + b, 0);
    move = (e) => {
      let d = (e.clientX - x0) / zoom / PT;
      if (last) d = Math.max(MIN_COL - start[i], Math.min(room, d));
      else d = Math.max(MIN_COL - start[i], Math.min(start[i + 1] - MIN_COL, d));
      const next = [...start];
      next[i] = start[i] + d;
      if (!last) next[i + 1] = start[i + 1] - d;
      at.table.querySelectorAll(':scope > colgroup > col').forEach((col, k) => { col.style.width = `${next[k].toFixed(1)}pt`; });
      setTableWidth(at.table, next);
      const edge = at.edges[i + 1] + d * zoom * PT;
      Object.assign(guide.style, { left: `${edge}px`, top: `${tableRect.top}px`, height: `${tableRect.height}px` });
      changed = changed || Math.abs(d) > 0.2;
    };
  } else {
    const r = at.row.getBoundingClientRect();
    const h0 = r.height / zoom / PT;
    move = (e) => {
      const h = Math.max(MIN_ROW, h0 + (e.clientY - y0) / zoom / PT);
      at.row.style.height = `${h.toFixed(1)}pt`;
      const bottom = at.row.getBoundingClientRect().bottom;
      Object.assign(guide.style, { top: `${bottom}px`, left: `${tableRect.left}px`, width: `${tableRect.width}px` });
      changed = changed || Math.abs(e.clientY - y0) > 1;
    };
  }
  const dragging = { col: 'dragging-col', row: 'dragging-row', corner: 'dragging-corner' }[at.kind];
  document.documentElement.classList.add(dragging);
  move(event);
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    guide.remove();
    document.documentElement.classList.remove(dragging);
    if (changed) onDone();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}
