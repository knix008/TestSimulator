// More work on the cells of a table, all through its plan (tabledraw.js planOf): several rows or columns put
// in or taken out at once, cells split with even heights or merged first, the cells' text emptied, a block
// copied turned by a quarter, cells made wider or higher with the keyboard, thousands commas and decimal
// places, and the areas with a look of their own (tablefx.js) kept on their cells.
import { caretCell, gridOf, cellBlock, markCells, deleteTable, mergeSelection } from './tables.js';
import { planOf, applyPlan } from './tabledraw.js';
import { tableX, setTableX, cellX, setCellX, redrawKinds } from './tablelook.js';
import { blockOf, caretTo } from './tableops.js';
import { numberIn } from './tableformula.js';

const PARA = '<p><br></p>';
const SIDE = { row: ['r', 'rs', 'ys'], col: ['c', 'cs', 'xs'] };

/** A new cell that looks like `like`: its colours, its lines and room, not its name or text. */
export function cellLike(like, tag = like.tagName) {
  const cell = document.createElement(tag);
  if (like.getAttribute('style')) cell.setAttribute('style', like.getAttribute('style'));
  for (const name of ['cellBorders', 'kinds']) if (like.dataset[name]) cell.dataset[name] = like.dataset[name];
  if (like.dataset.cx) { cell.dataset.cx = like.dataset.cx; setCellX(cell, { name: '', ...(tag === like.tagName ? {} : { heading: false }) }); }
  cell.style.width = '';
  // The paragraph it begins with is like the other's first one.
  const p = like.querySelector(':scope > p')?.cloneNode(false) ?? document.createElement('p');
  for (const name of ['id', 'data-push', 'data-hnum']) p.removeAttribute(name);
  p.innerHTML = '<br>';
  cell.append(p);
  return cell;
}

/** The areas of a table after `n` lines (rows, columns) came in before line `at` (n < 0: went away from there on). */
function shiftZones(table, kind, at, n) {
  const x = tableX(table);
  if (!x.zones?.length) return;
  const [a, b] = kind === 'row' ? [0, 2] : [1, 3];
  const zones = x.zones.map((z) => {
    const place = [...z.at];
    if (n > 0) { if (place[a] >= at) place[a] += n; if (place[b] >= at) place[b] += n; } else {
      const gone = (v) => Math.min(-n, Math.max(0, v - at));
      place[a] -= gone(place[a]);
      place[b] = place[b] + 1 - gone(place[b] + 1) - 1;
    }
    return { ...z, at: place };
  }).filter((z) => z.at[2] >= z.at[0] && z.at[3] >= z.at[1]);
  setTableX(table, { zones });
}

/** `n` rows or columns beside the chosen block (`own`: the caret's cell, whatever is chosen; `after` it or before), as high or wide as the line they stand by. */
export function addLines(root, kind, n, after, zoom = 1, own = false) {
  const at = caretCell(root);
  const block = own && at ? cellBlock(at.table, at.cell, at.cell) : blockOf(root, at);
  if (!block || n < 1) return false;
  const [pos, span, edges] = SIDE[kind];
  const [other, otherSpan] = kind === 'row' ? ['c', 'cs'] : ['r', 'rs'];
  const plan = planOf(at.table, zoom);
  const from = after ? (kind === 'row' ? block.r1 : block.c1) : (kind === 'row' ? block.r0 : block.c0);
  const line = after ? from + 1 : from;
  const size = plan[edges][from + 1] - plan[edges][from];
  const through = plan.cells.filter((c) => c[pos] < line && c[pos] + c[span] > line);
  const models = plan.cells.filter((c) => c[pos] <= from && c[pos] + c[span] > from && !through.includes(c));
  // Rows under the heading are no heading.
  const heads = (cells) => cells.length > 0 && cells.every((c) => c.tagName === 'TH');
  const plain = kind === 'row' && after && heads([...at.table.rows[from].cells]) && !heads([...(at.table.rows[line]?.cells ?? [])]);
  const made = [];
  for (let i = 0; i < n; i += 1) for (const m of models) made.push({ el: cellLike(m.el, plain ? 'TD' : m.el.tagName), [pos]: line + i, [span]: 1, [other]: m[other], [otherSpan]: m[otherSpan] });
  for (const c of plan.cells) { if (c[pos] >= line) c[pos] += n; else if (through.includes(c)) c[span] += n; }
  plan[edges] = [...plan[edges].slice(0, line), ...Array.from({ length: n }, (_, i) => plan[edges][line] + size * i), ...plan[edges].slice(line).map((v) => v + size * n)];
  plan.cells.push(...made);
  applyPlan(plan);
  shiftZones(at.table, kind, line, n);
  if (made[0]) caretTo(made[0].el);
  return true;
}

/** Takes the chosen block's rows or columns out (`count`: so many from the caret's on). */
export function removeLines(root, kind, { zoom = 1, count = 0 } = {}) {
  const at = caretCell(root);
  const block = count && at ? cellBlock(at.table, at.cell, at.cell) : blockOf(root, at);
  if (!block) return false;
  const [pos, span, edges] = SIDE[kind];
  const plan = planOf(at.table, zoom);
  const a = kind === 'row' ? block.r0 : block.c0;
  const b = Math.min(plan[edges].length - 2, count ? a + count - 1 : kind === 'row' ? block.r1 : block.c1);
  if (a === 0 && b === plan[edges].length - 2) return deleteTable(root);
  const size = plan[edges][b + 1] - plan[edges][a];
  const n = b - a + 1;
  plan.cells = plan.cells.filter((c) => {
    const inside = Math.max(0, Math.min(c[pos] + c[span], b + 1) - Math.max(c[pos], a));
    if (inside === c[span]) { c.el.remove(); return false; }
    if (c[pos] > b) c[pos] -= n; else { if (c[pos] > a) c[pos] = a; c[span] -= inside; }
    return true;
  });
  plan[edges] = [...plan[edges].slice(0, a + 1), ...plan[edges].slice(b + 2).map((v) => v - size)];
  applyPlan(plan);
  shiftZones(at.table, kind, a, -n);
  const near = plan.cells.find((c) => c[pos] + c[span] > Math.min(a, plan[edges].length - 2)) ?? plan.cells[0];
  if (near) caretTo(near.el);
  return true;
}

/** The text of the chosen cells goes away; cells that cannot be changed keep theirs. → the number emptied. */
export function emptyCells(root) {
  const at = caretCell(root);
  const block = blockOf(root, at);
  let n = 0;
  for (const cell of block?.cells ?? []) if (!cellX(cell).protect) { const p = cell.querySelector(':scope > p')?.cloneNode(false); if (p) { p.innerHTML = '<br>'; cell.replaceChildren(p); } else cell.innerHTML = PARA; n += 1; }
  if (n) caretTo(block.cells[0]);
  return n;
}

/** Whether the chosen block takes up whole rows or whole columns ('row' | 'col' | 'all' | ''). */
export function wholeLines(root) {
  const at = caretCell(root);
  const block = blockOf(root, at);
  if (!block) return '';
  const grid = gridOf(at.table);
  const across = block.c0 === 0 && block.c1 === grid[0].length - 1;
  const down = block.r0 === 0 && block.r1 === grid.length - 1;
  return across && down ? 'all' : across ? 'row' : down ? 'col' : '';
}

/**
 * Every chosen cell split into rows × cols. `even`: the rows of the block are alike afterwards; `merge`: the
 * chosen cells are made one first.
 */
export function splitInto(root, rows, cols, { even = false, merge = false, zoom = 1 } = {}) {
  let at = caretCell(root);
  let block = blockOf(root, at);
  if (!block) return false;
  if (merge && block.cells.length > 1) { mergeSelection(root); at = caretCell(root); block = blockOf(root, at); } else if (rows < 2 && cols < 2) return false;
  if (rows < 2 && cols < 2) return true;
  const plan = planOf(at.table, zoom);
  const mine = plan.cells.filter((c) => block.cells.includes(c.el));
  const boxes = plan.cells.filter((c) => !mine.includes(c)).map((c) => ({ el: c.el, x0: plan.xs[c.c], x1: plan.xs[c.c + c.cs], y0: plan.ys[c.r], y1: plan.ys[c.r + c.rs] }));
  // A row as low as it can be grows to hold its new ones.
  const least = 18;
  for (const c of mine) {
    const [x0, x1, y0, y1] = [plan.xs[c.c], plan.xs[c.c + c.cs], plan.ys[c.r], plan.ys[c.r + c.rs]];
    for (let r = 0; r < rows; r += 1) for (let k = 0; k < cols; k += 1) boxes.push({ el: r || k ? cellLike(c.el) : c.el, x0: x0 + ((x1 - x0) * k) / cols, x1: x0 + ((x1 - x0) * (k + 1)) / cols, y0: y0 + ((y1 - y0) * r) / rows, y1: y0 + ((y1 - y0) * (r + 1)) / rows });
  }
  const next = regrid(at.table, boxes);
  if (even && rows > 1 && mine.length > 1) {
    const [a, b] = [Math.min(...mine.map((c) => plan.ys[c.r])), Math.max(...mine.map((c) => plan.ys[c.r + c.rs]))];
    const inside = next.ys.map((y, i) => i).filter((i) => next.ys[i] > a + 0.5 && next.ys[i] < b - 0.5);
    const high = Math.max((b - a) / (inside.length + 1), least);
    const more = high * (inside.length + 1) - (b - a);
    inside.forEach((i, k) => { next.ys[i] = a + high * (k + 1); });
    next.ys = next.ys.map((y, i) => (inside.includes(i) ? y : y >= b - 0.5 ? y + more : y));
  }
  applyPlan(next);
  caretTo(mine[0].el);
  return true;
}

/** A plan from cells given by their edges (px): a line wherever one of them begins or ends. */
function regrid(table, boxes) {
  const lines = (list) => { const out = []; for (const v of [...list].sort((p, q) => p - q)) if (!out.length || v - out[out.length - 1] > 0.6) out.push(v); return out; };
  const xs = lines(boxes.flatMap((b) => [b.x0, b.x1]));
  const ys = lines(boxes.flatMap((b) => [b.y0, b.y1]));
  const near = (list, v) => { let best = 0; list.forEach((e, i) => { if (Math.abs(e - v) < Math.abs(list[best] - v)) best = i; }); return best; };
  return { table, xs, ys, cells: boxes.map((b) => { const [c, c1, r, r1] = [near(xs, b.x0), near(xs, b.x1), near(ys, b.y0), near(ys, b.y1)]; return { el: b.el, c, r, cs: Math.max(1, c1 - c), rs: Math.max(1, r1 - r) }; }) };
}

/**
 * Makes the chosen cells wider or higher by `d` px (less: narrower). how: 'table' the table grows with them,
 * 'line' the line beside them moves between them and their neighbours, 'cells' only in their own rows (columns).
 */
export function resizeBlock(root, kind, d, how, zoom = 1) {
  const at = caretCell(root);
  const block = blockOf(root, at);
  if (!block) return false;
  const x = tableX(at.table);
  if (x.locked || x.fixed) return false;
  const plan = planOf(at.table, zoom);
  const across = kind === 'col';
  const edges = across ? plan.xs : plan.ys;
  const line = (across ? block.c1 : block.r1) + 1;
  const start = across ? block.c0 : block.r0;
  const least = 8;
  const last = line === edges.length - 1;
  if (edges[line] + d < edges[line - 1] + least && how !== 'table') return false;
  if (how === 'table' || (last && how === 'line')) {
    // Each of the block's lines gets its part.
    const n = line - start;
    if (edges[line] - edges[start] + d < least * n) return false;
    for (let i = edges.length - 1; i > start; i -= 1) edges[i] += i >= line ? d : (d * (i - start)) / n;
  } else if (how === 'line') {
    if (edges[line] + d > edges[line + 1] - least) return false;
    edges[line] += d;
  } else {
    const [pos, span, a, b, p0, p1] = across ? ['c', 'cs', 'x0', 'x1', 'r', 'rs'] : ['r', 'rs', 'y0', 'y1', 'c', 'cs'];
    const boxes = plan.cells.map((c) => ({ ...c, x0: plan.xs[c.c], x1: plan.xs[c.c + c.cs], y0: plan.ys[c.r], y1: plan.ys[c.r + c.rs] }));
    const [lo, hi] = across ? [block.r0, block.r1] : [block.c0, block.c1];
    const beside = boxes.filter((c) => c[p0] + c[p1] > lo && c[p0] <= hi);
    // Only where every cell ends at the same line and the neighbours have room.
    if (beside.some((c) => c[pos] < line && c[pos] + c[span] > line) || beside.some((c) => c[p0] < lo || c[p0] + c[p1] - 1 > hi)) return false;
    const next = beside.filter((c) => c[pos] === line);
    if (last || next.some((c) => c[b] - c[a] - d < least)) return false;
    for (const c of beside) { if (c[pos] + c[span] === line) c[b] += d; else if (c[pos] === line) c[a] += d; }
    const grid = regrid(at.table, boxes);
    plan.xs = grid.xs; plan.ys = grid.ys; plan.cells = grid.cells;
  }
  const chosen = block.cells;
  applyPlan(plan);
  caretTo(at.cell);
  markCells(root, chosen);
  return true;
}

/** The chosen cells as the HTML of a table of their own, rows as columns and columns as rows. */
export function turnedBlock(root) {
  const at = caretCell(root);
  const block = blockOf(root, at);
  if (!block) return '';
  const grid = gridOf(at.table);
  const table = at.table.cloneNode(false);
  for (const name of ['data-push', 'data-tx']) table.removeAttribute(name);
  table.removeAttribute('style');
  const body = table.appendChild(document.createElement('tbody'));
  for (let c = block.c0; c <= block.c1; c += 1) {
    const tr = body.appendChild(document.createElement('tr'));
    for (let r = block.r0; r <= block.r1; r += 1) {
      const cell = grid[r][c];
      if (!cell || (r > block.r0 && grid[r - 1][c] === cell) || (c > block.c0 && grid[r][c - 1] === cell)) continue;
      const copy = cell.cloneNode(true);
      copy.classList.remove('cell-selected');
      if (!copy.classList.length) copy.removeAttribute('class');
      const { rowSpan, colSpan } = cell;
      copy.removeAttribute('rowspan');
      copy.removeAttribute('colspan');
      if (colSpan > 1) copy.rowSpan = colSpan;
      if (rowSpan > 1) copy.colSpan = rowSpan;
      for (const el of [copy, ...copy.querySelectorAll('[data-push], [id]')]) { el.removeAttribute('data-push'); el.removeAttribute('id'); }
      tr.append(copy);
    }
  }
  return table.outerHTML;
}

// ───────────────────────── numbers in cells

/** The text node of a cell that holds its number, with the number's place in it. */
function numberNode(cell) {
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const m = /[-+]?\d[\d,]*(?:\.\d+)?/.exec(n.data);
    if (m && !n.parentElement.closest('.field')) return { node: n, text: m[0], at: m.index };
  }
  return null;
}
/** Commas in the numbers of the chosen cells, or away when they all have them. → the number changed. */
export function toggleThousands(root) {
  const cells = (blockOf(root)?.cells ?? []).map(numberNode).filter((x) => x && numberIn(x.text) !== null && Math.abs(numberIn(x.text)) >= 1000);
  const off = cells.length > 0 && cells.every((x) => x.text.includes(','));
  for (const { node, text, at } of cells) {
    const [whole, part] = text.replace(/,/g, '').split('.');
    const next = `${off ? whole : whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${part === undefined ? '' : `.${part}`}`;
    node.data = node.data.slice(0, at) + next + node.data.slice(at + text.length);
  }
  return cells.length;
}
/** One decimal place more (`by` 1) or less (−1, rounded) in the numbers of the chosen cells. → the number changed. */
export function changeDecimals(root, by) {
  let n = 0;
  for (const cell of blockOf(root)?.cells ?? []) {
    const x = numberNode(cell);
    if (!x) continue;
    const places = /\.(\d+)/.exec(x.text)?.[1].length ?? 0;
    const to = Math.max(0, Math.min(12, places + by));
    if (to === places) continue;
    const comma = x.text.includes(',');
    const plain = x.text.replace(/,/g, '');
    let [whole, part = ''] = (to > places ? `${plain}${places ? '' : '.'}0` : roundText(plain, to)).split('.');
    if (comma) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    part = part ? `.${part}` : '';
    x.node.data = x.node.data.slice(0, x.at) + whole + part + x.node.data.slice(x.at + x.text.length);
    n += 1;
  }
  return n;
}
/** A number's text with `places` decimals, halves rounded away from zero, with no binary fractions in between. */
function roundText(text, places) {
  const sign = /^[-+]/.exec(text)?.[0] ?? '';
  const [whole, part = ''] = text.slice(sign.length).split('.');
  const digits = (BigInt(whole + part.slice(0, places)) + (Number(part[places] ?? 0) >= 5 ? 1n : 0n)).toString().padStart(places + 1, '0');
  return `${sign}${places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits}`;
}

// ───────────────────────── one look over the whole block

/** The chosen block gets an area with lines round it, a fill and corner lines of its own, as if it were one cell. */
export function setBlockZone(root, { borders = null, color, x } = {}) {
  const at = caretCell(root);
  const block = blockOf(root, at);
  if (!block) return false;
  const place = [block.r0, block.c0, block.r1, block.c1];
  const zones = (tableX(at.table).zones ?? []).filter((z) => JSON.stringify(z.at) !== JSON.stringify(place));
  const zone = { at: place, ...(borders?.some(Boolean) ? { borders } : {}), ...(color ? { color } : {}), ...(x && Object.keys(x).length ? { x } : {}) };
  if (Object.keys(zone).length > 1) zones.push(zone);
  setTableX(at.table, { zones });
  return true;
}
export const zoneOfBlock = (root) => { const at = caretCell(root); const b = blockOf(root, at); return b ? (tableX(at.table).zones ?? []).find((z) => JSON.stringify(z.at) === JSON.stringify([b.r0, b.c0, b.r1, b.c1])) ?? null : null; };
export { redrawKinds };
