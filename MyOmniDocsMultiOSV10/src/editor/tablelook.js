// What a table and its cells have beyond rows and spans (docscore/src/objx.rs TableX, CellX): the room
// in the cells, the space between them, the parts of the style shown, the caption's side; a cell's own
// room, its diagonal lines, its pattern and the direction of its text. Each is kept whole as JSON in a
// data attribute (data-tx, data-cx); the CSS beside it, the same that the core writes, shows it.
const round = (v) => Math.round(v * 100) / 100;
const parse = (text) => { try { return text ? JSON.parse(text) : {}; } catch { return {}; } };
/** Without what says nothing ("", 0, false, an empty list), in the order of the core's fields. */
const tidy = (x, order) => Object.fromEntries(order.filter((k) => x[k] && (!Array.isArray(x[k]) || x[k].length)).map((k) => [k, x[k]]));
const four = (m) => (m?.length === 4 ? m.map((v) => `${round(Math.max(0, v))}pt`).join(' ') : '');

/** Width, style and colour of a line ("1pt dashed #ff0000"), or null. */
export function lineParts(line) {
  if (!line || line === 'none' || line === 'hidden') return null;
  const w = /([\d.]+)pt/.exec(line);
  return { width: w ? Number(w[1]) : 0.5, style: /dashed|dotted|double/.exec(line)?.[0] ?? 'solid', color: /#[0-9a-f]{6}/i.exec(line)?.[0].toLowerCase() ?? '#000000' };
}

// ───────────────────────── tables

const TABLE_FIELDS = ['margins', 'spacing', 'keepRows', 'indent', 'alt', 'look', 'captionSide'];
export const tableX = (table) => parse(table.dataset.tx);

/** Changes what `change` names; the rest stays. */
export function setTableX(table, change) {
  const x = tidy({ ...tableX(table), ...change }, TABLE_FIELDS);
  if (Object.keys(x).length) table.dataset.tx = JSON.stringify(x); else delete table.dataset.tx;
  if (x.look) table.dataset.look = x.look; else delete table.dataset.look;
  if (x.alt) table.setAttribute('aria-label', x.alt); else table.removeAttribute('aria-label');
  const s = table.style;
  if (x.margins) s.setProperty('--cm', four(x.margins)); else s.removeProperty('--cm');
  s.borderCollapse = x.spacing ? 'separate' : '';
  s.borderSpacing = x.spacing ? `${round(x.spacing)}pt` : '';
  s.captionSide = x.captionSide === 'bottom' ? 'bottom' : '';
  if ('indent' in change && !['auto'].includes(s.marginLeft) && !s.float) s.marginLeft = x.indent ? `${round(x.indent)}pt` : '';
  if (!table.getAttribute('style')) table.removeAttribute('style');
  return x;
}

// ───────────────────────── cells

/** The patterns: one 8 × 8 tile of each (objx.rs PATTERNS). */
export const PATTERNS = {
  horizontal: 'M0 4H8',
  vertical: 'M4 0V8',
  down: 'M-2 -2L10 10M-2 6L2 10M6 -2L10 2',
  up: 'M-2 10L10 -2M-2 2L2 -2M6 10L10 6',
  cross: 'M0 4H8M4 0V8',
  diagonal: 'M-2 -2L10 10M-2 10L10 -2',
  p10: 'M1 1h1v1h-1zM5 5h1v1h-1z',
  p25: 'M0 1h2v2h-2zM4 1h2v2h-2zM2 5h2v2h-2zM6 5h2v2h-2z',
  p50: 'M0 0h2v2h-2zM4 0h2v2h-2zM2 2h2v2h-2zM6 2h2v2h-2zM0 4h2v2h-2zM4 4h2v2h-2zM2 6h2v2h-2zM6 6h2v2h-2z',
};
export const DIRECTIONS = ['', 'down', 'up', 'vertical'];
const CELL_FIELDS = ['margins', 'diagonalDown', 'diagonalUp', 'direction', 'noWrap', 'pattern', 'patternColor'];
export const cellX = (cell) => parse(cell.dataset.cx);

const encoded = (svg) => `url("data:image/svg+xml,${svg.replace(/</g, '%3C').replace(/>/g, '%3E')}")`;
/** What a cell's pictures are: [image, size, repeat] lists (the diagonal lines, then the pattern under them). */
function backgrounds(x) {
  const lines = [[x.diagonalDown, 0, 100], [x.diagonalUp, 100, 0]].map(([border, y1, y2]) => {
    const p = lineParts(border);
    if (!p) return '';
    const dash = { dashed: " stroke-dasharray='4 3'", dotted: " stroke-dasharray='1 2'" }[p.style] ?? '';
    return `<line x1='0' y1='${y1}' x2='100' y2='${y2}' stroke='${p.color.replace('#', '%23')}' stroke-width='${round(p.width)}pt'${dash} vector-effect='non-scaling-stroke'/>`;
  }).join('');
  const out = [];
  if (lines) out.push([encoded(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'>${lines}</svg>`), '100% 100%', 'no-repeat']);
  if (PATTERNS[x.pattern]) {
    const color = (x.patternColor || '#808080').replace('#', '%23');
    const paint = x.pattern.startsWith('p') ? `fill='${color}'` : `fill='none' stroke='${color}' stroke-width='1'`;
    out.push([encoded(`<svg xmlns='http://www.w3.org/2000/svg' width='8' height='8'><path d='${PATTERNS[x.pattern]}' ${paint}/></svg>`), '8px 8px', 'repeat']);
  }
  return out;
}

export function setCellX(cell, change) {
  const x = tidy({ ...cellX(cell), ...change }, CELL_FIELDS);
  if (!x.pattern) delete x.patternColor;
  if (Object.keys(x).length) cell.dataset.cx = JSON.stringify(x); else delete cell.dataset.cx;
  const s = cell.style;
  const images = backgrounds(x);
  s.padding = four(x.margins);
  s.backgroundImage = images.map((i) => i[0]).join(', ');
  s.backgroundSize = images.map((i) => i[1]).join(', ');
  s.backgroundRepeat = images.map((i) => i[2]).join(', ');
  s.writingMode = { down: 'vertical-rl', up: 'sideways-lr', vertical: 'vertical-rl' }[x.direction] ?? '';
  s.textOrientation = { down: 'sideways', vertical: 'upright' }[x.direction] ?? '';
  s.whiteSpace = x.noWrap ? 'nowrap' : '';
  if (!cell.getAttribute('style')) cell.removeAttribute('style');
  return x;
}
