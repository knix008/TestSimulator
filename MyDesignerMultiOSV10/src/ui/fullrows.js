// Tile grids with no gaps at the end: every row is full. A grid's natural column count comes from its
// CSS (auto-fill and the tiles' least width); the count used is the largest one from 60% of that up to
// one more than it that divides the number of tiles. When none does, the last tile widens to fill the last row.

/** The grids of the panels and popovers whose rows are kept full. */
export const FULL_ROW_GRIDS = '.lib-grid, .style-grid, .emoji-grid, .swatches, .template-grid, .upload-grid, .text-combos';

/** Grids whose tiles hold a small fixed-size picture, so their width may vary more. */
const EVEN_GRIDS = '#left-panel .lib-grid.compact, #left-panel .lib-grid.icons, #left-panel .lib-grid.emoji-grid';

const tilesOf = (grid) => [...grid.children].filter((c) => {
  const s = getComputedStyle(c);
  return s.display !== 'none' && s.position !== 'absolute' && s.position !== 'fixed';
});

/** Fills the rows of every grid matching `selector` inside `host`. */
export function fillRows(host, selector = FULL_ROW_GRIDS) {
  if (!host) return;
  for (const grid of host.querySelectorAll(selector)) {
    if (getComputedStyle(grid).display !== 'grid') continue;
    const tiles = tilesOf(grid);
    // Back to the CSS first, to read the natural column count.
    grid.style.gridTemplateColumns = '';
    for (const tile of tiles) { tile.style.gridColumn = ''; tile.style.aspectRatio = ''; tile.style.justifySelf = ''; tile.style.width = ''; }
    const n = tiles.length;
    // A list shorter than one row (two colours of a design …) keeps its tiles' size.
    if (n < 2 || !grid.clientWidth) continue;
    const natural = getComputedStyle(grid).gridTemplateColumns.split(' ').filter((x) => x && x !== '0px').length;
    if (natural < 2 || n < natural) continue;
    // One column more is allowed when the tiles stay at least 78% as wide.
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
    const tileWidth = (c) => (grid.clientWidth - gap * (c - 1)) / c;
    let cols = 0;
    if (grid.matches(EVEN_GRIDS)) {
      // Small fixed pictures (shapes, graphics, stickers): the count nearest the natural one, up to two
      // more columns while a tile stays 30 px wide, so the tiles of every section look alike.
      for (let c = Math.max(2, Math.ceil(natural * 0.6)); c <= natural + 2; c += 1) {
        if (n % c || tileWidth(c) < 30) continue;
        if (!cols || Math.abs(c - natural) < Math.abs(cols - natural) || (Math.abs(c - natural) === Math.abs(cols - natural) && c > cols)) cols = c;
      }
    } else {
      // Tiles with a name under them keep their width when their rows are full already.
      cols = !(grid.matches('.wide') && n % natural === 0) && n % (natural + 1) === 0 && tileWidth(natural + 1) >= tileWidth(natural) * 0.78 ? natural + 1 : 0;
      for (let c = natural; !cols && c >= Math.max(2, Math.ceil(natural * 0.6)); c -= 1) if (n % c === 0) cols = c;
    }
    if (cols) {
      if (cols !== natural) grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      grid.dataset.cols = String(cols);
      continue;
    }
    // No count divides: the last tile widens over the row's free columns (square tiles give up
    // their shape for it).
    const c = Math.min(natural, n);
    grid.style.gridTemplateColumns = `repeat(${c}, minmax(0, 1fr))`;
    grid.dataset.cols = String(c);
    const rest = n % c;
    if (!rest) continue;
    const last = tiles[n - 1];
    last.style.gridColumn = `span ${c - rest + 1}`;
    last.style.aspectRatio = 'auto';
    last.style.justifySelf = 'stretch';
    last.style.width = 'auto';
  }
}
