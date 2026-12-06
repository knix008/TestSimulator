// Tile grids without holes and with one tile width per card: every tile of a card (all its groups) has
// the same width and every row is full. The column count is the largest one that fits the width (tiles
// no narrower than the grid's minimum) and divides the tile count of every grid in the card; the start
// page keeps its counts divisible (12 actions, 24 workbench tiles and backgrounds, samples in sixes).
// Only when no such count fits, the last row's tiles widen so the row still reaches the right edge.

/** The greatest common divisor of the counts (0 for none). */
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Columns for grids of `counts` tiles each, at most `maxCols` (pure, for tests): the largest column
 *  count that divides every count, or `maxCols` when only 1 would (the last rows then widen). */
export function uniformColumns(counts, maxCols) {
  const max = Math.max(1, maxCols | 0);
  const g = counts.filter((n) => n > 0).reduce((acc, n) => gcd(acc, n), 0);
  if (!g) return max;
  for (let c = Math.min(max, g); c >= 2; c--) if (g % c === 0) return c;
  return Math.min(max, Math.max(...counts));
}

/** Columns and spans for `count` tiles in `columns` columns (pure, for tests): { track, spans }.
 *  Full rows span 1 each; a short last row (only when the count does not divide) widens to fill. */
export function rowSpans(count, columns) {
  const n = Math.max(0, count | 0);
  const c = Math.max(1, Math.min(columns | 0 || 1, n || 1));
  const rest = n % c;
  if (!rest) return { track: c, spans: new Array(n).fill(1) };
  return { track: c * rest, spans: Array.from({ length: n }, (_, i) => (i >= n - rest ? c : rest)) };
}

const tilesOf = (grid) => [...grid.children].filter((el) => el.nodeType === 1 && getComputedStyle(el).display !== 'none');

function layoutCard(grids, minWidth) {
  const first = grids[0];
  const width = first.clientWidth;
  if (!width) return;
  const counts = grids.map((g) => tilesOf(g).length);
  // Only a new width or tile count changes the plan (a height change from our own layout does not).
  const key = `${width}:${counts.join(',')}`;
  if (first.dataset.fillKey === key) return;
  first.dataset.fillKey = key;
  const gap = parseFloat(getComputedStyle(first).columnGap) || 0;
  const maxCols = Math.max(1, Math.floor((width + gap) / (minWidth + gap)));
  const columns = uniformColumns(counts, maxCols);
  for (const grid of grids) {
    const tiles = tilesOf(grid);
    const { track, spans } = rowSpans(tiles.length, columns);
    grid.style.gridTemplateColumns = `repeat(${track}, minmax(0, 1fr))`;
    grid.dataset.fillColumns = String(columns);
    tiles.forEach((tile, i) => { tile.style.gridColumn = `span ${spans[i]}`; });
  }
}

/** Keeps the tile grids matched by each selector (value: minimum tile width in px) inside `root` free
 *  of holes, with one tile width per card. Returns a function that stops watching. */
export function fillRows(root, rules) {
  const cards = [];
  for (const [selector, minWidth] of Object.entries(rules)) {
    const byCard = new Map();
    for (const grid of root.querySelectorAll(selector)) {
      const card = grid.closest('.start-card') ?? grid;
      byCard.set(card, [...(byCard.get(card) ?? []), grid]);
    }
    for (const grids of byCard.values()) cards.push([grids, minWidth]);
  }
  const run = () => { for (const [grids, minWidth] of cards) layoutCard(grids, minWidth); };
  run();
  const observer = globalThis.ResizeObserver ? new ResizeObserver(run) : null;
  if (observer) for (const [grids] of cards) observer.observe(grids[0]);
  return () => observer?.disconnect();
}
