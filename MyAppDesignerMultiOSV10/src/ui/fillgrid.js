// Tile grids without holes: every row of a [data-fill] grid is full, at any width.
//
// The grid gets the most columns that fit (data-fill = the narrowest tile in px) and that divide the
// number of tiles. When no such count fits, the tiles of the last row widen to fill it: the grid is cut
// into lcm(columns, last-row tiles) tracks, the other tiles span columns-worth and the last ones the rest.
// Pure planning (planFill) is unit tested; fitGrids applies it and follows size changes.

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/**
 * The column plan for `count` tiles in `width` px: { tracks, span, lastSpan, lastFrom }.
 * Every tile spans `span` tracks, except tiles from index `lastFrom` on, which span `lastSpan`.
 */
export function planFill(count, width, minTile, gap = 6) {
  if (count <= 0) return { columns: 1, tracks: 1, span: 1, lastSpan: 1, lastFrom: 0 };
  const fit = Math.max(1, Math.floor((width + gap) / (minTile + gap)));
  const most = Math.min(fit, count);
  // A divisor of the count, not narrower than half of what fits (else the tiles get too wide).
  for (let c = most; c >= Math.max(1, Math.ceil(most / 2)); c -= 1) {
    if (count % c === 0) return { columns: c, tracks: c, span: 1, lastSpan: 1, lastFrom: count };
  }
  const rest = count % most;
  const tracks = (most * rest) / gcd(most, rest);
  return { columns: most, tracks, span: tracks / most, lastSpan: tracks / rest, lastFrom: count - rest };
}

const watched = new WeakSet();
let observer = null;

function apply(grid) {
  const tiles = [...grid.children].filter((el) => !el.hidden && getComputedStyle(el).display !== 'none');
  const width = grid.clientWidth;
  if (!width) return;
  const style = getComputedStyle(grid);
  const gap = parseFloat(style.columnGap) || 0;
  const plan = planFill(tiles.length, width, Number(grid.dataset.fill) || 120, gap);
  const key = `${tiles.length}|${plan.tracks}|${plan.span}|${plan.lastSpan}`;
  if (grid.dataset.fillPlan === key) return;
  grid.dataset.fillPlan = key;
  grid.style.gridTemplateColumns = `repeat(${plan.tracks}, minmax(0, 1fr))`;
  tiles.forEach((tile, i) => { tile.style.gridColumn = `span ${i >= plan.lastFrom ? plan.lastSpan : plan.span}`; });
}

/** Fits every [data-fill] grid under `scope` now and again whenever its width changes. */
export function fitGrids(scope = document) {
  observer ??= typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => { for (const e of entries) apply(e.target); }) : null;
  for (const grid of scope.querySelectorAll('[data-fill]')) {
    delete grid.dataset.fillPlan;
    apply(grid);
    if (observer && !watched.has(grid)) { watched.add(grid); observer.observe(grid); }
  }
}
