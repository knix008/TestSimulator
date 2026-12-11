// The start page's card board: three columns, cards snapped to rows, never overlapping.
// Pure: the DOM side is ui/startboard.js. The saved form lives in settings.startLayout.
export const COLS = 3;
// Rows are 2 px so a card that fits its content ends right under it (no blank strip below the content).
export const ROW = 2;
export const GAP = 14;
// Raised when the default arrangement changes: an older saved one starts over once.
// 2: rows of 2 px (were 20 px), so saved heights in rows mean something else.
export const LAYOUT_VERSION = 2;
/** The smallest card a resize may leave (px), and the height of a card not measured yet. */
export const MIN_CARD = 60;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export const rowsFor = (px) => Math.max(2, Math.ceil((px + GAP) / ROW));

export const overlaps = (a, b) => a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;

/** A cell made valid: inside the columns, at least two rows tall. */
export function clampCell(value) {
  const c = value ?? {};
  const w = clamp(Math.round(Number(c.w) || 1), 1, COLS);
  return { col: clamp(Math.round(Number(c.col) || 0), 0, COLS - w), row: Math.max(0, Math.round(Number(c.row) || 0)), w, h: Math.max(2, Math.round(Number(c.h) || 2)), fit: c.fit !== false };
}

/** The cards in order, each put in the columns where it can start highest. */
function pack(order, widthOf, heightOf) {
  const top = new Array(COLS).fill(0);
  const out = {};
  for (const id of order) {
    const w = clamp(Math.round(widthOf(id) || 1), 1, COLS);
    let best = 0;
    let bestRow = Infinity;
    for (let c = 0; c + w <= COLS; c += 1) {
      const row = Math.max(...top.slice(c, c + w));
      if (row < bestRow) { bestRow = row; best = c; }
    }
    out[id] = { col: best, row: bestRow, w, h: heightOf(id), fit: true };
    for (let c = best; c < best + w; c += 1) top[c] = bestRow + out[id].h;
  }
  return out;
}

/** Pushes overlapping cards down; the pinned card (the one being moved) stays. */
function resolve(cards, pinned) {
  const ids = Object.keys(cards).sort((a, b) => (a === pinned ? -1 : b === pinned ? 1 : cards[a].row - cards[b].row || cards[a].col - cards[b].col));
  const placed = [];
  const out = {};
  for (const id of ids) {
    const c = { ...cards[id] };
    if (id !== pinned) {
      for (let guard = 0; guard < 200; guard += 1) {
        const hit = placed.filter((p) => overlaps(c, p));
        if (!hit.length) break;
        c.row = Math.max(...hit.map((p) => p.row + p.h));
      }
    }
    placed.push(c);
    out[id] = c;
  }
  return out;
}

/** Moves every card up as far as the cards above it allow. */
export function compact(cards) {
  const ids = Object.keys(cards).sort((a, b) => cards[a].row - cards[b].row || cards[a].col - cards[b].col);
  const placed = [];
  const out = {};
  for (const id of ids) {
    const c = { ...cards[id] };
    let row = 0;
    for (const p of placed) if (p.col < c.col + c.w && c.col < p.col + p.w) row = Math.max(row, p.row + p.h);
    c.row = row;
    placed.push(c);
    out[id] = c;
  }
  return out;
}

/** The board from the saved layout (or the default), for these cards; fit cards take their measured heights. */
export function cardsOf(saved, ids, defaultSpan, measured = {}, fallbackRows = rowsFor(146)) {
  const rows = (id) => measured[id] || fallbackRows;
  let cards;
  if (saved && typeof saved === 'object' && saved.version === LAYOUT_VERSION && saved.cards && typeof saved.cards === 'object') {
    cards = {};
    for (const id of ids) if (saved.cards[id]) cards[id] = clampCell(saved.cards[id]);
    let bottom = Math.max(0, ...Object.values(cards).map((c) => c.row + c.h));
    for (const id of ids) {
      if (cards[id]) continue;
      cards[id] = { col: 0, row: bottom, w: clamp(defaultSpan[id] || 1, 1, COLS), h: rows(id), fit: true };
      bottom += cards[id].h;
    }
  } else {
    cards = pack([...ids], (id) => defaultSpan[id] || 1, rows);
  }
  for (const id of Object.keys(cards)) if (cards[id].fit && measured[id]) cards[id] = { ...cards[id], h: measured[id] };
  return compact(resolve(cards, null));
}

/** The board with one card moved or resized. */
export const place = (cards, id, target) => compact(resolve({ ...cards, [id]: { ...cards[id], ...target } }, id));

/** The default arrangement. */
export const autoArrange = (ids, defaultSpan, measured = {}, fallbackRows = rowsFor(146)) => compact(pack([...ids], (id) => defaultSpan[id] || 1, (id) => measured[id] || fallbackRows));

/** The form saved in the settings. */
export function layoutValue(cards) {
  const out = {};
  for (const [id, c] of Object.entries(cards)) out[id] = { col: c.col, row: c.row, w: c.w, h: c.h, fit: c.fit };
  return { version: LAYOUT_VERSION, cards: out };
}

/**
 * The board as drawn: no holes. A card widens into free columns beside it (over all its rows), then
 * grows down to the card below it or to the bottom of the board, so the cards fill the board like
 * tiles. Cells only grow; the saved layout keeps the sizes the user chose.
 */
export function fillGaps(cards) {
  const out = {};
  for (const [id, c] of Object.entries(cards)) out[id] = { ...c };
  const ids = Object.keys(out).sort((a, b) => out[a].row - out[b].row || out[a].col - out[b].col);
  const free = (id, col, row, h) => ids.every((other) => {
    if (other === id) return true;
    const o = out[other];
    return !(o.col <= col && col < o.col + o.w && o.row < row + h && row < o.row + o.h);
  });
  for (const id of ids) {
    const c = out[id];
    while (c.col + c.w < COLS && free(id, c.col + c.w, c.row, c.h)) c.w += 1;
    while (c.col > 0 && free(id, c.col - 1, c.row, c.h)) { c.col -= 1; c.w += 1; }
  }
  const bottom = Math.max(0, ...ids.map((id) => out[id].row + out[id].h));
  for (const id of ids) {
    const c = out[id];
    let limit = bottom;
    for (const other of ids) {
      const o = out[other];
      if (other === id || o.row < c.row + c.h) continue;
      if (o.col < c.col + c.w && c.col < o.col + o.w) limit = Math.min(limit, o.row);
    }
    c.h = Math.max(c.h, limit - c.row);
  }
  return out;
}
