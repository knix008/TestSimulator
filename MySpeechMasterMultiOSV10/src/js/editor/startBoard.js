// Start screen card board. Every card has a move marker (✥, top left) and a resize marker
// (a triangle of dots, bottom right). Cards sit at absolute positions in px (snapped to an
// 8 px grid) and keep their sizes: the window size never moves, reflows or rescales them —
// a smaller window just scrolls the board. A card dropped onto others pushes them down; a
// double click on the resize marker fits the card's height to its content. The layout is
// kept in the settings ('startLayout' = { version, cards: { id: { x, y, w, h } } }).
//
// The layout functions at the top are pure (tests/unit/start.test.mjs).

export const SNAP = 8;
export const GAP = 16;
export const MIN_W = 240;
export const MIN_H = 96;
export const LAYOUT_VERSION = 5;   // 3: template / sample cards show everything by default; 4: 'what you can do' above the samples; 5: … and above the templates
/** Default widths as a fraction of the board's first width. */
/** Cards fixed in place (user rule: the program-information card can't be moved or resized). */
export const FIXED = ['hero'];
export const SPAN = { hero: 1, start: 2 / 3, recent: 1 / 3, templates: 1, samples: 1, features: 1, background: 1 };
/** Default heights are the content's (rounded up to the grid), so no card scrolls at its default size. */
export const MAX_DEFAULT_H = {};   // no caps: every card shows all of its content at the default size

export const snap = (v) => Math.round((Number(v) || 0) / SNAP) * SNAP;
export const overlaps = (a, b, gap = GAP) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

export function clampCard(c) {
  const v = c || {};
  return { x: Math.max(0, snap(v.x)), y: Math.max(0, snap(v.y)), w: Math.max(MIN_W, snap(v.w)), h: Math.max(MIN_H, snap(v.h)) };
}

/**
 * Pushes cards down so none overlaps another (keeping the gap). `pinned` stays where it is;
 * the rest are placed top to bottom, each below whatever it would cover.
 */
export function resolve(cards, pinned = null) {
  const rank = (id) => (FIXED.includes(id) ? 0 : id === pinned ? 1 : 2);
  const ids = Object.keys(cards).sort((a, b) => rank(a) - rank(b) || cards[a].y - cards[b].y || cards[a].x - cards[b].x);
  const placed = [];
  const out = {};
  for (const id of ids) {
    const c = clampCard(cards[id]);
    for (let guard = 0; guard < 500; guard += 1) {
      const hit = placed.filter((p) => overlaps(c, p));
      if (!hit.length) break;
      c.y = Math.ceil(Math.max(...hit.map((p) => p.y + p.h + GAP)) / SNAP) * SNAP;
    }
    placed.push(c);
    out[id] = c;
  }
  return out;
}

/**
 * The default arrangement for a board `width` px wide: the info card, then Get started (2/3)
 * and Recent (1/3) on one row, then the full-width cards. `heightOf(id)` is the content height.
 */
export function defaultLayout(ids, width, heightOf = () => 200) {
  const W = Math.max(MIN_W * 3 + GAP * 2, snap(width));
  const out = {};
  let x = 0, y = 0, rowH = 0;
  for (const id of ids) {
    const span = SPAN[id] ?? 1;
    let w = span >= 1 ? W : snap((W + GAP) * span - GAP);
    if (x > 0 && x + w > W + 1) { y += rowH + GAP; x = 0; rowH = 0; }
    if (x > 0 && x + w > W - SNAP) w = W - x;                 // last in the row fills it up
    const cap = MAX_DEFAULT_H[id];
    const h = Math.max(MIN_H, Math.ceil(Math.min(cap || 1e9, heightOf(id) || 200) / SNAP) * SNAP);   // round up: no scroll bar
    out[id] = { x, y, w, h };
    rowH = Math.max(rowH, h);
    x += w + GAP;
    if (x >= W) { y += rowH + GAP; x = 0; rowH = 0; }
  }
  // cards on one row share the row's height
  const rows = new Map();
  for (const [id, c] of Object.entries(out)) rows.set(c.y, [...(rows.get(c.y) || []), id]);
  for (const list of rows.values()) { const hh = Math.max(...list.map((id) => out[id].h)); for (const id of list) out[id].h = hh; }
  return out;
}

/** The saved layout if it is valid and has every card; `null` otherwise (→ default). */
export function validLayout(saved, ids) {
  if (!saved || typeof saved !== 'object' || saved.version !== LAYOUT_VERSION || !saved.cards || typeof saved.cards !== 'object') return null;
  const cards = {};
  for (const id of ids) if (saved.cards[id]) cards[id] = clampCard(saved.cards[id]);
  return Object.keys(cards).length ? cards : null;
}

/** Adds cards missing from `cards` under the others (full width of the board). */
export function withMissing(cards, ids, heightOf = () => 200) {
  const out = { ...cards };
  const W = Math.max(MIN_W, ...Object.values(cards).map((c) => c.x + c.w));
  let bottom = Math.max(0, ...Object.values(cards).map((c) => c.y + c.h + GAP));
  for (const id of ids) {
    if (out[id]) continue;
    out[id] = clampCard({ x: 0, y: bottom, w: W, h: Math.min(MAX_DEFAULT_H[id] || 1e9, heightOf(id) || 200) });
    bottom = out[id].y + out[id].h + GAP;
  }
  return out;
}

export const boardSize = (cards) => ({
  w: Math.max(0, ...Object.values(cards).map((c) => c.x + c.w)),
  h: Math.max(0, ...Object.values(cards).map((c) => c.y + c.h)),
});
export const layoutValue = (cards) => ({ version: LAYOUT_VERSION, cards: Object.fromEntries(Object.entries(cards).map(([id, c]) => [id, { x: c.x, y: c.y, w: c.w, h: c.h }])) });

// ───────────────────────── DOM

/** Move marker: a four-way arrow (✥). */
export const MOVE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M3 12h18M12 3l-2.6 2.6M12 3l2.6 2.6M12 21l-2.6-2.6M12 21l2.6-2.6M3 12l2.6-2.6M3 12l2.6 2.6M21 12l-2.6-2.6M21 12l-2.6 2.6"/></svg>';
/** Resize marker: a triangle of dots. */
// the resize marker: three horizontal lines (user rule 2026-12-05; the colour stays)
export const GRIP_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="2.6" rx="1.3"/><rect x="3" y="10.7" width="18" height="2.6" rx="1.3"/><rect x="3" y="16.4" width="18" height="2.6" rx="1.3"/></svg>';

/**
 * Runs the board in `host` (.sp-board holding .sp-card[data-card] children).
 * `load()` / `save(layout)` keep the layout; `defaultWidth()` is used for a first layout.
 */
export function startBoard(host, { load, save, defaultWidth }) {
  const ids = [...host.querySelectorAll(':scope > .sp-card')].map((el) => el.dataset.card);
  const cardEl = (id) => host.querySelector(`:scope > .sp-card[data-card="${id}"]`);
  const scroller = host.closest('.start-scroll');

  /** A card's content height at its width (the body's natural height). */
  function natural(id) {
    const el = cardEl(id);
    const body = el.querySelector(':scope > .sp-card-body');
    const old = el.style.height;
    el.style.height = 'auto';
    if (body) body.style.overflow = 'visible';
    const hh = el.offsetHeight;
    el.style.height = old;
    if (body) body.style.overflow = '';
    return hh + 2;
  }
  function measureDefault(width) {
    // lay the cards out at their default widths first, then measure their heights
    const proto = defaultLayout(ids, width, () => 200);
    for (const id of ids) { const el = cardEl(id); el.style.width = `${proto[id].w}px`; }
    return defaultLayout(ids, width, (id) => natural(id));
  }

  let cards = validLayout(load(), ids);
  if (!cards) { cards = measureDefault(defaultWidth()); save(layoutValue(cards)); }
  else if (ids.some((id) => !cards[id])) {
    for (const id of ids) if (!cards[id]) cardEl(id).style.width = `${Math.max(...Object.values(cards).map((c) => c.x + c.w))}px`;
    cards = resolve(withMissing(cards, ids, (id) => natural(id)));
    save(layoutValue(cards));
  }
  // fixed cards: always at the top left, full board width, as tall as their content
  function placeFixed() {
    const others = Object.entries(cards).filter(([id]) => !FIXED.includes(id)).map(([, c]) => c.x + c.w);
    // the board's width comes from the other cards, never from the window
    const W = Math.max(MIN_W, ...(others.length ? others : [snap(defaultWidth())]));
    for (const id of FIXED) {
      if (!cards[id]) continue;
      cardEl(id).style.width = `${W}px`;
      cards[id] = { x: 0, y: 0, w: W, h: Math.max(MIN_H, Math.ceil(natural(id) / SNAP) * SNAP) };
    }
    cards = resolve(cards);
  }
  placeFixed();

  function paint(shown = cards, animate = false) {
    for (const id of ids) {
      const c = shown[id];
      const el = cardEl(id);
      const moved = el.style.left !== `${c.x}px` || el.style.top !== `${c.y}px`;
      if (animate && moved && !el.classList.contains('dragging') && el.animate) {
        const ox = parseFloat(el.style.left) || c.x, oy = parseFloat(el.style.top) || c.y;
        el.animate([{ transform: `translate(${ox - c.x}px, ${oy - c.y}px)` }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
      }
      Object.assign(el.style, { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w}px`, height: `${c.h}px` });
    }
    const size = boardSize(shown);
    host.style.width = `${size.w}px`;
    host.style.height = `${size.h}px`;
    host.dispatchEvent(new CustomEvent('board-size', { detail: size }));
  }

  const autoScroll = (ev) => {
    if (!scroller) return;
    const r = scroller.getBoundingClientRect();
    if (ev.clientY > r.bottom - 40) scroller.scrollTop += 16;
    else if (ev.clientY < r.top + 40) scroller.scrollTop -= 16;
    if (ev.clientX > r.right - 40) scroller.scrollLeft += 16;
    else if (ev.clientX < r.left + 40) scroller.scrollLeft -= 16;
  };
  const follow = (el, pointerId, move, done) => {
    try { el.setPointerCapture(pointerId); } catch { /* synthetic */ }
    const up = (ev) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      done(ev);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  // board coordinates of a pointer (follows scrolling while dragging)
  const at = (ev) => { const r = host.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };

  function startMove(ev, id, handle) {
    ev.preventDefault();
    const el = cardEl(id);
    const c0 = cards[id];
    const p0 = at(ev);
    let preview = cards;
    el.classList.add('dragging');
    follow(handle, ev.pointerId, (mv) => {
      autoScroll(mv);
      const p = at(mv);
      const next = clampCard({ ...c0, x: c0.x + p.x - p0.x, y: c0.y + p.y - p0.y });
      // the card follows the pointer freely; the others make room at the snapped place
      el.style.left = `${Math.max(0, c0.x + p.x - p0.x)}px`;
      el.style.top = `${Math.max(0, c0.y + p.y - p0.y)}px`;
      if (next.x !== preview[id].x || next.y !== preview[id].y) {
        preview = resolve({ ...cards, [id]: next }, id);
        const others = { ...preview, [id]: { ...preview[id], x: parseFloat(el.style.left), y: parseFloat(el.style.top) } };
        paint(others, true);
      }
    }, (end) => {
      el.classList.remove('dragging');
      if (end.type === 'pointerup' && preview !== cards) { cards = preview; save(layoutValue(cards)); }
      paint(cards, true);
    });
  }

  function startResize(ev, id, grip) {
    ev.preventDefault();
    ev.stopPropagation();
    const el = cardEl(id);
    const c0 = cards[id];
    const p0 = at(ev);
    let preview = cards;
    el.classList.add('resizing');
    follow(grip, ev.pointerId, (mv) => {
      autoScroll(mv);
      const p = at(mv);
      const next = clampCard({ ...c0, w: c0.w + p.x - p0.x, h: c0.h + p.y - p0.y });
      if (next.w !== preview[id].w || next.h !== preview[id].h) { preview = resolve({ ...cards, [id]: next }, id); paint(preview, true); }
    }, (end) => {
      el.classList.remove('resizing');
      if (end.type === 'pointerup' && preview !== cards) { cards = preview; save(layoutValue(cards)); }
      paint(cards, true);
    });
  }

  const onDown = (ev) => {
    if (ev.button !== 0) return;
    const mover = ev.target.closest('[data-card-move]');
    if (mover && host.contains(mover) && !FIXED.includes(mover.dataset.cardMove)) { startMove(ev, mover.dataset.cardMove, mover); return; }
    const grip = ev.target.closest('[data-card-resize]');
    if (grip && host.contains(grip) && !FIXED.includes(grip.dataset.cardResize)) startResize(ev, grip.dataset.cardResize, grip);
  };
  const onDbl = (ev) => {
    const grip = ev.target.closest('[data-card-resize]');
    if (!grip) return;
    const id = grip.dataset.cardResize;
    cards = resolve({ ...cards, [id]: clampCard({ ...cards[id], h: natural(id) }) }, id);
    save(layoutValue(cards));
    paint(cards, true);
  };
  host.addEventListener('pointerdown', onDown);
  host.addEventListener('dblclick', onDbl);
  paint();

  return {
    ids,
    cells: () => ({ ...cards }),
    /** Back to the default arrangement for `width` (Reset layout). */
    reset(width) { cards = measureDefault(width); placeFixed(); save(layoutValue(cards)); paint(cards, true); },
    destroy() { host.removeEventListener('pointerdown', onDown); host.removeEventListener('dblclick', onDbl); },
  };
}
