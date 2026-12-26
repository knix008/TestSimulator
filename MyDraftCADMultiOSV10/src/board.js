// The cards of the start page: three columns, cards snapped to rows, never one over another.
// The handle moves a card, and so does Ctrl with the mouse anywhere on it; the corner resizes it, a double click on the corner fits it again.
const COLS = 3;
const ROW = 20;
const GAP = 14;
const VERSION = 3;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const over = (a, b) => a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;
const across = (a, b) => a.col < b.col + b.w && b.col < a.col + a.w;
const inOrder = (cards) => Object.keys(cards).sort((a, b) => cards[a].row - cards[b].row || cards[a].col - cards[b].col);

/** Every card in turn, left to right; one that finds no room begins a new line. `list`: [id, columns]. */
export function pack(list, rows) {
  const out = {};
  let [col, row, next] = [0, 0, 0];
  for (const [id, w] of list) {
    if (col + w > COLS) [col, row] = [0, next];
    out[id] = { col, row, w, h: rows(id), fit: true };
    next = Math.max(next, row + out[id].h);
    col += w;
  }
  return out;
}
/** Cards that meet move down, the held one stays; then all rise as far as they can. */
export function settle(cards, held) {
  const order = inOrder(cards).sort((a, b) => (b === held) - (a === held));
  const put = {};
  for (const id of order) {
    const c = { ...cards[id] };
    for (let hit; (hit = Object.values(put).filter((p) => over(c, p))).length;) c.row = Math.max(...hit.map((p) => p.row + p.h));
    put[id] = c;
  }
  const out = {};
  for (const id of inOrder(put)) out[id] = { ...put[id], row: Math.max(0, ...Object.values(out).filter((p) => across(p, put[id])).map((p) => p.row + p.h)) };
  return out;
}

/** What was kept, as it is used now. A board from before version 3 is put right once: new drawings
 *  above the shortcuts, both above the examples. The other cards keep their places. */
export function kept(saved) {
  if (saved?.version === VERSION) return saved.cards;
  if (saved?.version !== 1 && saved?.version !== 2) return null;
  let cards = saved.cards;
  const above = [cards.make, cards.quick].filter((c) => c && cards.examples && c.row > cards.examples.row);
  if (above.length) cards = settle({ ...cards, examples: { ...cards.examples, row: Math.max(...above.map((c) => c.row + c.h)) - 0.5 } });
  const { make, quick } = cards;
  if (make && quick && make.row > quick.row) cards = settle({ ...cards, make: { ...make, row: quick.row - 0.5 } });
  return cards;
}

/** `host` holds sections with data-card and data-span; `saved` is what `keep` was given last. */
export function board(host, saved, keep) {
  const els = Object.fromEntries([...host.querySelectorAll(':scope > [data-card]')].map((e) => [e.dataset.card, e]));
  const list = Object.entries(els).map(([id, e]) => [id, Number(e.dataset.span)]);
  const tall = {};
  let own = kept(saved);
  let moving = null;
  const measure = () => { let new_ = false; for (const [id, e] of Object.entries(els)) { const h = Math.max(4, Math.ceil((e.firstElementChild.offsetHeight + 2 + GAP) / ROW)); if (tall[id] !== h) { tall[id] = h; new_ = true; } } return new_; };
  const now = () => {
    const rows = (id) => tall[id] ?? 8;
    if (!own) return pack(list, rows);
    const cards = {};
    for (const [id, w] of list) {
      const c = own[id];
      cards[id] = c ? { ...c, h: c.fit ? rows(id) : c.h } : { col: 0, row: 9999, w, h: rows(id), fit: true };
    }
    return settle(cards);
  };
  const paint = () => {
    const cards = moving ?? now();
    for (const [id, e] of Object.entries(els)) {
      const c = cards[id];
      // A card reaches down to the next one: neighbours end on one line.
      const next = Math.min(...Object.values(cards).filter((o) => o !== c && o.row >= c.row + c.h && across(o, c)).map((o) => o.row), Infinity);
      const beside = Math.max(...Object.values(cards).filter((o) => o.row === c.row).map((o) => o.row + o.h));
      const end = c.fit ? Math.max(c.row + c.h, Math.min(next, beside)) : c.row + c.h;
      e.style.gridArea = `${c.row + 1} / ${c.col + 1} / span ${end - c.row} / span ${c.w}`;
      e.classList.toggle('held', !c.fit);
    }
  };
  const fit = () => { if (measure()) paint(); };
  const store = (cards) => { own = settle(cards); moving = null; paint(); keep({ version: VERSION, cards: own }); };

  host.onpointerdown = (e) => {
    const handle = e.target.closest('[data-move], [data-size]');
    const grip = handle ?? (e.ctrlKey || e.metaKey ? e.target.closest('[data-card]') : null);
    if (!grip || e.button) return;
    e.preventDefault();
    const size = 'size' in grip.dataset;
    const id = grip.closest('[data-card]').dataset.card;
    const el = els[id];
    const from = now();
    const cell = from[id];
    const box = el.getBoundingClientRect();
    const scroller = host.closest('main');
    const at = [e.clientX, e.clientY + scroller.scrollTop];
    const wide = (host.clientWidth + GAP) / COLS;
    let want = null;
    const move = (m) => {
      // Ctrl and a click that shakes a little is still a click.
      if (!handle && !want && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 5) return;
      el.classList.add(size ? 'sizing' : 'lifted');
      const r = scroller.getBoundingClientRect();
      if (m.clientY > r.bottom - 36) scroller.scrollTop += 14; else if (m.clientY < r.top + 36) scroller.scrollTop -= 14;
      const [dx, dy] = [m.clientX - at[0], m.clientY + scroller.scrollTop - at[1]];
      want = size ? { w: clamp(Math.round((box.width + dx) / wide), 1, COLS - cell.col), h: Math.max(4, Math.round((box.height + dy + GAP) / ROW)), fit: false }
        : { col: clamp(Math.round(cell.col + dx / wide), 0, COLS - cell.w), row: Math.max(0, Math.round(cell.row + dy / ROW)) };
      moving = settle({ ...from, [id]: { ...cell, ...want } }, id);
      paint();
      if (!size) {
        // The card itself follows the pointer; its place on the board is marked by the others making room.
        el.style.transform = '';
        const p = el.getBoundingClientRect();
        el.style.transform = `translate(${box.left + dx - p.left}px, ${m.clientY - (at[1] - scroller.scrollTop) + box.top + (scroller.scrollTop - (at[1] - e.clientY)) - p.top}px)`;
      }
    };
    // Pictures and words under the mouse are neither dragged nor marked, and the button let go of is not pressed.
    const no = (x) => { x.preventDefault(); x.stopPropagation(); };
    const up = (u) => {
      removeEventListener('dragstart', no, true); removeEventListener('selectstart', no, true);
      if (want && !handle) { el.addEventListener('click', no, true); setTimeout(() => el.removeEventListener('click', no, true)); }
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      el.classList.remove('sizing', 'lifted');
      el.style.transform = '';
      if (want && u.type === 'pointerup') store(moving); else { moving = null; paint(); }
    };
    addEventListener('dragstart', no, true); addEventListener('selectstart', no, true);
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };
  host.ondblclick = (e) => { const c = e.target.closest('[data-size]'); if (c) { const id = c.closest('[data-card]').dataset.card; const cards = now(); store({ ...cards, [id]: { ...cards[id], fit: true, h: tall[id] } }); } };
  const watch = new ResizeObserver(fit);
  for (const e of Object.values(els)) watch.observe(e.firstElementChild);
  measure(); paint(); fit();
  return { arrange() { own = null; paint(); keep(null); }, stop() { watch.disconnect(); } };
}
