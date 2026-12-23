/**
 * Where each card of the overview sits once the reader has moved or resized
 * one. Until then the overview is a grid that folds with the window; the first
 * move takes every card's place from that grid, and from there on each card
 * keeps its own rectangle. Sizes are CSS pixels inside the zoomed content.
 */

/** A card never gets smaller than its header, its gauge and a few rows. */
export const CARD_MIN = { width: 240, height: 170 };

/** Cards land on this grid so they line up with each other. */
export const CARD_SNAP = 10;

/** Room kept below and right of the last card (the content already pads its edges; more would scroll a window-sized arrangement). */
export const LAYOUT_PAD = 0;

const LIMIT = 20000;

function whole(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : fallback;
}

export function snap(value) {
  return Math.round(value / CARD_SNAP) * CARD_SNAP;
}

/** One card's rectangle, kept on the page and no smaller than the minimum. */
export function sanitizeCardRect(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (!["x", "y", "width", "height"].every((key) => Number.isFinite(Number(raw[key])))) return null;
  return {
    x: Math.min(LIMIT, Math.max(0, whole(raw.x, 0))),
    y: Math.min(LIMIT, Math.max(0, whole(raw.y, 0))),
    width: Math.min(LIMIT, Math.max(CARD_MIN.width, whole(raw.width, CARD_MIN.width))),
    height: Math.min(LIMIT, Math.max(CARD_MIN.height, whole(raw.height, CARD_MIN.height))),
    z: Math.max(0, whole(raw.z, 0)),
  };
}

/** The saved arrangement, or null for the folding grid. Rectangles of unknown areas are dropped. */
export function sanitizeCardLayout(raw, areas) {
  if (!raw || typeof raw !== "object") return null;
  const layout = {};
  for (const area of areas) {
    const rect = sanitizeCardRect(raw[area]);
    if (rect) layout[area] = rect;
  }
  return Object.keys(layout).length ? layout : null;
}

/** A card that joins placed cards gets this size, at the foot of the page. */
export const CARD_NEW = { width: 340, height: 340 };

/**
 * The places of exactly the areas on show. A hidden area's place is kept in the saved
 * arrangement but not drawn; one without a place yet goes below the others.
 */
export function layoutFor(layout, areas, width = 0) {
  if (!layout) return null;
  const out = {};
  for (const area of areas) if (layout[area]) out[area] = layout[area];
  const below = layoutExtent(out).height;
  let x = 0;
  let y = below ? below + ARRANGE_GAP : 0;
  for (const area of areas) {
    if (out[area]) continue;
    if (x && x + CARD_NEW.width > width) {
      x = 0;
      y += CARD_NEW.height + ARRANGE_GAP;
    }
    out[area] = { x, y, ...CARD_NEW, z: 0 };
    x += CARD_NEW.width + ARRANGE_GAP;
  }
  return out;
}

/** The card moved by (dx, dy), on the grid and never above or left of the page. */
export function movedCard(rect, dx, dy) {
  return { ...rect, x: Math.max(0, snap(rect.x + dx)), y: Math.max(0, snap(rect.y + dy)) };
}

/** The page the cards need: as wide and as tall as the farthest card reaches. */
export function layoutExtent(layout) {
  let width = 0;
  let height = 0;
  for (const rect of Object.values(layout || {})) {
    width = Math.max(width, rect.x + rect.width);
    height = Math.max(height, rect.y + rect.height);
  }
  return { width: width + LAYOUT_PAD, height: height + LAYOUT_PAD };
}

/** The card the reader just touched comes to the front; the others keep their order. */
export function raiseCard(layout, section) {
  const order = Object.keys(layout)
    .filter((id) => id !== section)
    .sort((a, b) => layout[a].z - layout[b].z);
  order.push(section);
  const next = {};
  for (const id of Object.keys(layout)) next[id] = { ...layout[id], z: order.indexOf(id) + 1 };
  return next;
}

/**
 * The card resized from one edge or corner: `edge` holds n, s, e and/or w.
 * The edge being dragged lands on the grid; the opposite one stays put.
 */
export function resizedEdge(rect, edge, dx, dy) {
  const next = { ...rect };
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  if (edge.includes("e")) next.width = Math.max(CARD_MIN.width, snap(rect.width + dx));
  if (edge.includes("s")) next.height = Math.max(CARD_MIN.height, snap(rect.height + dy));
  if (edge.includes("w")) {
    next.x = Math.min(right - CARD_MIN.width, Math.max(0, snap(rect.x + dx)));
    next.width = right - next.x;
  }
  if (edge.includes("n")) {
    next.y = Math.min(bottom - CARD_MIN.height, Math.max(0, snap(rect.y + dy)));
    next.height = bottom - next.y;
  }
  return next;
}

/** The edges a card can be resized from, and the pointer each one shows. */
export const CARD_EDGES = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", nw: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", se: "nwse-resize" };

/** A card on the folding grid is at least this wide. */
export const GRID_CARD = 320;

/**
 * The folding grid with no empty places: as few rows as the width allows, the cards shared
 * out evenly, and every row as wide as the window. 16 cards three across become rows of
 * 3, 3, 3, 3, 2 and 2. Returns the number of grid columns and how many each card takes.
 */
export function gridSpans(count, width) {
  const across = Math.max(1, Math.min(count, Math.floor((width + ARRANGE_GAP) / (GRID_CARD + ARRANGE_GAP))));
  const rows = Math.ceil(count / across);
  const each = Math.floor(count / Math.max(1, rows));
  const wider = count - each * rows;
  const columns = wider ? each * (each + 1) : Math.max(1, each);
  const spans = [];
  for (let row = 0; row < rows; row += 1) {
    const cards = row < wider ? each + 1 : each;
    for (let at = 0; at < cards; at += 1) spans.push(columns / cards);
  }
  return { columns, spans };
}

/** Space between arranged cards. */
export const ARRANGE_GAP = 10;

/**
 * The cards in rows as they stand, top to bottom: a card belongs to the row
 * above when its top is above the middle of that row's first card. Each row
 * is ordered left to right.
 */
export function cardRows(layout) {
  const ids = Object.keys(layout || {}).sort((a, b) => layout[a].y - layout[b].y || layout[a].x - layout[b].x);
  const rows = [];
  for (const id of ids) {
    const row = rows[rows.length - 1];
    const lead = row && layout[row[0]];
    if (lead && layout[id].y < lead.y + lead.height / 2) row.push(id);
    else rows.push([id]);
  }
  for (const row of rows) row.sort((a, b) => layout[a].x - layout[b].x);
  return rows;
}

/**
 * `total` split in proportion to `values`, no share under `min`, in whole
 * pixels that add up to `total` exactly. With too little room every share is `min`.
 */
export function shareOut(values, total, min) {
  const count = values.length;
  if (!count) return [];
  if (total <= min * count) return values.map(() => min);
  const fixed = new Array(count).fill(false);
  let shares = [];
  for (let pass = 0; pass <= count; pass += 1) {
    const weight = values.reduce((sum, value, index) => (fixed[index] ? sum : sum + Math.max(1, value)), 0);
    const room = total - fixed.filter(Boolean).length * min;
    shares = values.map((value, index) => (fixed[index] ? min : (room * Math.max(1, value)) / weight));
    let changed = false;
    shares.forEach((share, index) => {
      if (!fixed[index] && share < min) {
        fixed[index] = true;
        changed = true;
      }
    });
    if (!changed) break;
  }
  const whole = shares.map((share) => Math.floor(share));
  let rest = total - whole.reduce((sum, share) => sum + share, 0);
  for (let index = 0; rest > 0; index = (index + 1) % count, rest -= 1) whole[index] += 1;
  return whole;
}

/**
 * The placed cards arranged for a window of another width: in the order they stand, as
 * many to a row as the folding grid would put there, each row as wide as the window. In a
 * row the cards share the width in proportion to the widths the reader gave them, and all
 * take the tallest one's height. The arrangement passed in is not changed, so a window
 * that comes back to its old width gets its old arrangement back.
 */
export function reflowCards(layout, width) {
  const order = cardRows(layout).flat();
  if (!order.length || !(width > 0)) return layout;
  const { columns, spans } = gridSpans(order.length, width);
  const placed = {};
  let top = 0;
  for (let at = 0; at < order.length; ) {
    const row = order.slice(at, at + columns / spans[at]);
    const widths = shareOut(row.map((id) => layout[id].width), Math.floor(width) - ARRANGE_GAP * (row.length - 1), Math.min(CARD_MIN.width, Math.floor(width)));
    const height = Math.max(...row.map((id) => layout[id].height));
    let left = 0;
    row.forEach((id, index) => {
      placed[id] = { ...layout[id], x: left, y: top, width: widths[index], height };
      left += widths[index] + ARRANGE_GAP;
    });
    top += height + ARRANGE_GAP;
    at += row.length;
  }
  return Object.fromEntries(Object.keys(layout).map((id) => [id, placed[id]]));
}
