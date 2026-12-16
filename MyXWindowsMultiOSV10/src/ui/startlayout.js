// The start page's card board: three columns, cards snapped to rows, never overlapping.
// Pure: the DOM side is ui/startboard.js. The saved form lives in settings.startLayout.
export const COLS = 3;
/** Fine rows: the gap under every card looks the same, whatever its height. */
export const ROW = 2;
/** No card is lower than this many rows. */
export const MIN_ROWS = 40;
export const GAP = 14;
// Raised when the default arrangement changes: an older saved one starts over once.
// 2: the screen change card came in above the background card. 3: the apps and systems to open.
// 4: every row of cards fills the width; finer rows.
// 5: all cards of one size, the programs in the server's card. 6: 24 cells of one size in every card.
export const LAYOUT_VERSION = 6;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export const rowsFor = (px) => Math.max(MIN_ROWS, Math.ceil((px + GAP) / ROW));

export const overlaps = (a, b) => a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;

/** A cell made valid: inside the columns, not lower than MIN_ROWS. */
export function clampCell(value) {
  const c = value ?? {};
  const w = clamp(Math.round(Number(c.w) || 1), 1, COLS);
  return { col: clamp(Math.round(Number(c.col) || 0), 0, COLS - w), row: Math.max(0, Math.round(Number(c.row) || 0)), w, h: Math.max(MIN_ROWS, Math.round(Number(c.h) || MIN_ROWS)), fit: c.fit !== false };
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
export function cardsOf(saved, ids, defaultSpan, measured = {}, fallbackRows = 80) {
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

/**
 * What is drawn: the cards the user has not sized are all as tall as the tallest of them needs, so they
 * stand in line; one the user sized is never taller than its content needs (no empty lines in it).
 */
export function shownCells(cards, natural = {}) {
  const same = Math.max(MIN_ROWS, ...Object.entries(cards).filter(([id, c]) => c.fit && natural[id]).map(([id]) => natural[id]));
  const out = {};
  for (const [id, c] of Object.entries(cards)) out[id] = { ...c, h: c.fit ? (natural[id] ? same : c.h) : Math.min(c.h, natural[id] ?? c.h) };
  return compact(resolve(out, null));
}

/** Cells beside each other in a card this wide: all of them divide its 24 cells. */
export const tileColumns = (width) => (width >= 800 ? 6 : width >= 420 ? 3 : 2);

/** The board with one card moved or resized. */
export const place = (cards, id, target) => compact(resolve({ ...cards, [id]: { ...cards[id], ...target } }, id));

/** The default arrangement. */
export const autoArrange = (ids, defaultSpan, measured = {}, fallbackRows = 80) => compact(pack([...ids], (id) => defaultSpan[id] || 1, (id) => measured[id] || fallbackRows));

/** The form saved in the settings. */
export function layoutValue(cards) {
  const out = {};
  for (const [id, c] of Object.entries(cards)) out[id] = { col: c.col, row: c.row, w: c.w, h: c.h, fit: c.fit };
  return { version: LAYOUT_VERSION, cards: out };
}
