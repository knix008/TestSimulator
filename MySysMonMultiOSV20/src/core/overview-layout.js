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

/**
 * The saved arrangement, or null for the folding grid. It counts only when
 * every part has a rectangle: a part added later sends the overview back to
 * the grid rather than dropping that card somewhere arbitrary.
 */
export function sanitizeOverviewLayout(raw, sections) {
  if (!raw || typeof raw !== "object") return null;
  const layout = {};
  for (const section of sections) {
    const rect = sanitizeCardRect(raw[section]);
    if (!rect) return null;
    layout[section] = rect;
  }
  return layout;
}

/** The card moved by (dx, dy), on the grid and never above or left of the page. */
export function movedCard(rect, dx, dy) {
  return { ...rect, x: Math.max(0, snap(rect.x + dx)), y: Math.max(0, snap(rect.y + dy)) };
}

/** The card grown by (dx, dy) from its bottom-right corner, on the grid and no smaller than the minimum. */
export function resizedCard(rect, dx, dy) {
  return {
    ...rect,
    width: Math.max(CARD_MIN.width, snap(rect.width + dx)),
    height: Math.max(CARD_MIN.height, snap(rect.height + dy)),
  };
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
 * Tidies the cards from where the reader left them: rows as they stand, each
 * row packed from the left in its order with an even gap, nothing overlapping.
 *
 * Given the room the window offers (`area`), the cards also fit it: a row with
 * more cards than the width can hold at their smallest folds onto the next
 * line, each line's cards share the width in proportion to their widths, and
 * the lines share the height in proportion to their tallest cards, so every
 * card shows. Only when even the smallest cards do not fit does the page scroll.
 * Without `area`, sizes are kept and tops line up.
 */
export function arrangeCards(layout, area) {
  const width = Number(area?.width) > 0 ? Math.floor(Number(area.width)) : 0;
  const height = Number(area?.height) > 0 ? Math.floor(Number(area.height)) : 0;
  const room = width ? Math.max(1, Math.floor((width + ARRANGE_GAP) / (CARD_MIN.width + ARRANGE_GAP))) : Infinity;
  let lines = [];
  for (const row of cardRows(layout)) {
    for (let at = 0; at < row.length; at += room) lines.push(row.slice(at, at + room));
  }
  // Too many rows for the height even at their smallest: the cards, in the same
  // order, flow into as few rows as the width allows, shared out evenly.
  const tall = (list) => list.length * CARD_MIN.height + ARRANGE_GAP * (list.length - 1);
  if (height && width && tall(lines) > height) {
    const order = lines.flat();
    const count = Math.ceil(order.length / room);
    const each = Math.ceil(order.length / count);
    const packed = [];
    for (let at = 0; at < order.length; at += each) packed.push(order.slice(at, at + each));
    if (packed.length < lines.length) lines = packed;
  }
  const tallest = lines.map((line) => Math.max(...line.map((id) => layout[id].height)));
  const heights = height ? shareOut(tallest, height - ARRANGE_GAP * (lines.length - 1), CARD_MIN.height) : tallest;
  const next = {};
  let top = 0;
  lines.forEach((line, row) => {
    const natural = line.map((id) => layout[id].width);
    const widths = width ? shareOut(natural, width - ARRANGE_GAP * (line.length - 1), CARD_MIN.width) : natural;
    let left = 0;
    line.forEach((id, index) => {
      next[id] = { ...layout[id], x: left, y: top, width: widths[index], height: height ? heights[row] : layout[id].height };
      left += widths[index] + ARRANGE_GAP;
    });
    top += heights[row] + ARRANGE_GAP;
  });
  // Keep the caller's key order, so the saved layout reads the same as before.
  return Object.fromEntries(Object.keys(layout || {}).map((id) => [id, next[id]]));
}

/** Most saved arrangements kept. */
export const MAX_SAVED_LAYOUTS = 20;

/** A saved arrangement's name: trimmed, one line, not too long. */
export function layoutName(raw) {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
}

/** The arrangements the reader saved by name, each a full layout. Bad entries are dropped. */
export function sanitizeSavedLayouts(raw, sections) {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    const name = layoutName(entry?.name);
    const layout = sanitizeOverviewLayout(entry?.layout, sections);
    if (!name || !layout || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, layout });
    if (out.length >= MAX_SAVED_LAYOUTS) break;
  }
  return out;
}

/** The list with `layout` saved under `name`: a name already there is replaced in place. */
export function withSavedLayout(list, name, layout) {
  const clean = layoutName(name);
  if (!clean || !layout) return list;
  const entry = { name: clean, layout: JSON.parse(JSON.stringify(layout)) };
  const at = list.findIndex((item) => item.name === clean);
  if (at >= 0) return list.map((item, index) => (index === at ? entry : item));
  return [...list, entry].slice(-MAX_SAVED_LAYOUTS);
}
