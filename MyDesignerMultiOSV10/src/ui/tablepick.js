// The table size picker that opens under the toolbar's Table button and the left panel's
// "Custom" table tile: a grid of cells; moving (or dragging with the button down) over it marks
// columns × rows from the top-left corner, and a click or the release adds a table of that size.
// The arrow keys move the mark and Enter picks it; Escape or a press outside closes it.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export const TABLE_PICK = { cols: 10, rows: 8 };

let current = null;

export function closeTablePicker() {
  current?.close();
}

export const tablePickerOpen = () => Boolean(current);

/** Opens the picker under `anchor`; onPick(cols, rows) when a size is chosen. */
export function openTablePicker(anchor, onPick) {
  closeTablePicker();
  const pop = document.createElement('div');
  pop.className = 'table-pick';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', t('tablePick.title'));
  const cells = [];
  for (let r = 1; r <= TABLE_PICK.rows; r += 1) for (let c = 1; c <= TABLE_PICK.cols; c += 1) cells.push(`<i data-c="${c}" data-r="${r}"></i>`);
  pop.innerHTML = `<h4>${icon('table')}<span class="table-pick-size">${escapeHtml(t('tablePick.hint'))}</span></h4>
    <div class="table-pick-grid" style="--cols:${TABLE_PICK.cols}" data-table-grid>${cells.join('')}</div>`;
  document.body.append(pop);
  const r0 = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  pop.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, r0.left))}px`;
  pop.style.top = `${r0.bottom + h + 6 < innerHeight ? r0.bottom + 4 : Math.max(6, r0.top - h - 4)}px`;

  const label = pop.querySelector('.table-pick-size');
  const grid = pop.querySelector('[data-table-grid]');
  let mark = null;
  let dragging = false;
  const show = (c, r) => {
    mark = c && r ? { c, r } : null;
    for (const cell of grid.children) cell.classList.toggle('on', Boolean(mark) && Number(cell.dataset.c) <= c && Number(cell.dataset.r) <= r);
    label.textContent = mark ? t('tablePick.size', { c, r }) : t('tablePick.hint');
  };
  const cellAt = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    return el?.closest?.('[data-table-grid] > i') ?? null;
  };
  const pick = () => {
    if (!mark) return;
    const { c, r } = mark;
    close();
    onPick(c, r);
  };
  const close = () => {
    pop.remove();
    removeEventListener('pointerdown', outside, true);
    removeEventListener('keydown', key, true);
    removeEventListener('pointerup', up, true);
    if (current?.pop === pop) current = null;
  };
  const outside = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    const move = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
    if (move) {
      e.preventDefault(); e.stopPropagation();
      const c = Math.max(1, Math.min(TABLE_PICK.cols, (mark?.c ?? 0) + move[0] || 1));
      const r = Math.max(1, Math.min(TABLE_PICK.rows, (mark?.r ?? 0) + move[1] || 1));
      show(c, r);
    } else if (e.key === 'Enter' && mark) { e.preventDefault(); e.stopPropagation(); pick(); }
  };
  const up = (e) => {
    if (!dragging) return;
    dragging = false;
    const cell = cellAt(e);
    if (cell) { show(Number(cell.dataset.c), Number(cell.dataset.r)); pick(); }
  };
  grid.addEventListener('pointermove', (e) => {
    const cell = cellAt(e);
    if (cell) show(Number(cell.dataset.c), Number(cell.dataset.r));
  });
  grid.addEventListener('pointerdown', (e) => {
    const cell = cellAt(e);
    if (!cell) return;
    e.preventDefault();
    dragging = true;
    show(Number(cell.dataset.c), Number(cell.dataset.r));
  });
  // A press may start on the grid and end on another cell (a drag): the release picks.
  addEventListener('pointerup', up, true);
  addEventListener('pointerdown', outside, true);
  addEventListener('keydown', key, true);
  current = { pop, close, show, pick };
  return current;
}
