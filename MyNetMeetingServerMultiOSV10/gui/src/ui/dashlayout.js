// The dashboard's cards: where each one stands and how big it is, chosen by the user and kept in the
// settings (settings.dashLayout). The cards stand on a grid of 12 columns and rows of ROW px (the space
// under a card is its bottom margin, so a card is as tall as it needs to the pixel): a card's header moves
// it (drag it onto another card), the grip in its corner sizes it (whole columns, steps of 10 px).
// A card whose height was never chosen is as tall as what is in it.

export const DASH_CARDS = ['status', 'numbers', 'addresses', 'checks', 'dashMeetings'];
export const COLUMNS = 12;
export const ROW = 2;
const GAP = 14;
const MIN_W = 3;
/** Heights in rows: 60 px at least, 1200 px at most, sized in steps of STEP rows (10 px). */
const MIN_H = Math.ceil((60 + GAP) / ROW);
const MAX_H = Math.ceil((1200 + GAP) / ROW);
const STEP = 5;

const DEFAULT_W = { status: 6, numbers: 6, addresses: 6, checks: 6, dashMeetings: 12 };

export function defaultDashLayout() {
  return { order: [...DASH_CARDS], size: {} };
}

/** A stored layout made safe: every card once, in the stored order (new cards at the end), sizes in range. */
export function normalizeDashLayout(raw) {
  const layout = defaultDashLayout();
  if (!raw || typeof raw !== 'object') return layout;
  const order = Array.isArray(raw.order) ? raw.order.filter((id, i, all) => DASH_CARDS.includes(id) && all.indexOf(id) === i) : [];
  layout.order = [...order, ...DASH_CARDS.filter((id) => !order.includes(id))];
  for (const id of DASH_CARDS) {
    const s = raw.size?.[id];
    if (!s || typeof s !== 'object') continue;
    const w = Math.round(Number(s.w));
    const h = Math.round(Number(s.h));
    const size = {};
    if (Number.isFinite(w)) size.w = Math.min(COLUMNS, Math.max(MIN_W, w));
    if (Number.isFinite(h) && h > 0) size.h = Math.min(MAX_H, Math.max(MIN_H, h));
    if (size.w || size.h) layout.size[id] = size;
  }
  return layout;
}

export const cardWidth = (layout, id) => layout.size[id]?.w ?? DEFAULT_W[id] ?? 6;

/** The card's place on the grid (style attribute) and its sizing grip. */
export function cardAttrs(layout, id) {
  const h = layout.size[id]?.h;
  return `data-dash-card="${id}" style="grid-column: span ${cardWidth(layout, id)};${h ? ` grid-row: span ${h};` : ''}"${h ? ' data-fixed-height' : ''}`;
}

export function gripHtml(icon, title) {
  return `<span class="card-grip" data-card-grip title="${title}" aria-label="${title}" role="separator">${icon}</span>`;
}

const rowsFor = (px) => Math.max(MIN_H, Math.ceil((px + GAP) / ROW));

function fitCards(grid) {
  for (const card of grid.querySelectorAll('[data-dash-card]:not([data-fixed-height])')) {
    card.style.gridRow = 'span 1';
    card.style.gridRow = `span ${rowsFor(card.scrollHeight + card.offsetHeight - card.clientHeight)}`;
  }
}

/**
 * Cards without a chosen height: as many rows as their content needs. Measured after the page is
 * drawn and again whenever the dashboard gets wider or narrower (a panel folds, the window is sized).
 */
export function fitDashboard(host) {
  const grid = host.querySelector('.dash-grid');
  if (!grid) return;
  fitCards(grid);
  let width = grid.clientWidth;
  const observer = new ResizeObserver(() => {
    if (!grid.isConnected) { observer.disconnect(); return; }
    if (grid.clientWidth === width) return;
    width = grid.clientWidth;
    fitCards(grid);
  });
  observer.observe(grid);
  requestAnimationFrame(() => { if (grid.isConnected) fitCards(grid); });
}

/**
 * A press on a card's header (move) or grip (size). `hold(on)` stops the page from being drawn again
 * while the card is dragged; `save(layout)` keeps the new layout. Returns true when it took the press.
 */
export function dashPointerDown(event, { layout, pointerDrag, hold, save }) {
  if (event.button !== 0) return false;
  const grip = event.target.closest('[data-card-grip]');
  const head = !grip && event.target.closest('.dash-grid [data-dash-card] > h3');
  if (!grip && !head) return false;
  if (head && event.target.closest('button, a, input, select, .badge')) return false;
  const card = event.target.closest('[data-dash-card]');
  const grid = card.closest('.dash-grid');
  const id = card.dataset.dashCard;
  event.preventDefault();
  hold(true);
  const next = normalizeDashLayout(layout);
  if (grip) {
    const box = card.getBoundingClientRect();
    const column = (grid.clientWidth - GAP * (COLUMNS - 1)) / COLUMNS;
    card.classList.add('sizing');
    pointerDrag(event, {
      cursor: 'nwse-resize',
      threshold: 1,
      move: (dx, dy) => {
        const w = Math.min(COLUMNS, Math.max(MIN_W, Math.round((box.width + dx + GAP) / (column + GAP))));
        const h = Math.min(MAX_H, Math.max(MIN_H, Math.round((box.height + dy + GAP) / ROW / STEP) * STEP));
        next.size[id] = { w, h };
        card.style.gridColumn = `span ${w}`;
        card.style.gridRow = `span ${h}`;
        card.dataset.fixedHeight = '';
      },
      end: (_e, moved) => {
        card.classList.remove('sizing');
        if (moved) save(next);
        hold(false);
      },
    });
    return true;
  }
  card.classList.add('moving');
  grid.classList.add('arranging');
  pointerDrag(event, {
    cursor: 'grabbing',
    threshold: 4,
    move: (_dx, _dy, e) => {
      const over = card.ownerDocument.elementFromPoint(e.clientX, e.clientY)?.closest('[data-dash-card]');
      if (!over || over === card || over.parentElement !== grid) return;
      const r = over.getBoundingClientRect();
      // Before the card under the pointer in its left (or upper) half, after it in the other.
      const before = r.width > r.height * 1.6 ? e.clientX < r.left + r.width / 2 : e.clientY < r.top + r.height / 2;
      grid.insertBefore(card, before ? over : over.nextSibling);
    },
    end: (_e, moved) => {
      card.classList.remove('moving');
      grid.classList.remove('arranging');
      if (moved) {
        next.order = [...grid.querySelectorAll('[data-dash-card]')].map((c) => c.dataset.dashCard);
        save(next);
      }
      hold(false);
    },
  });
  return true;
}
