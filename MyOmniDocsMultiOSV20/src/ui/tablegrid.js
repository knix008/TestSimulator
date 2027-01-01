// The table button's size grid: the pointer (or a drag from the first square) chooses how many
// rows and columns the new table has, the squares light up to show it, and letting go (or a
// click) puts it in. The grid grows as the pointer reaches its last row or column. The arrow keys
// and Enter do the same. Below it: the Insert table dialog and Text to table.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { closeMenu } from './menu.js';

const START = { rows: 8, cols: 10 };
const MAX = { rows: 20, cols: 20 };
let current = null;

/** Closes the grid if it is open. */
export function closeTableGrid() {
  if (!current) return;
  const { panel, off } = current;
  current = null;
  off();
  panel.remove();
}

/**
 * Opens the grid under `anchor` (an element or a rect). onPick(rows, cols) inserts; `extra` is a
 * list of { label, icon, run } shown under the grid.
 */
export function showTableGrid(anchor, onPick, extra = []) {
  closeMenu();
  closeTableGrid();
  const panel = document.createElement('div');
  panel.className = 'popup-menu in-page table-grid-menu';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', t('cmd.insertTable'));
  panel.innerHTML = `<div class="table-grid-head">${icon('table')}<span data-grid-size>${escapeHtml(t('tableGrid.hint'))}</span></div>
    <div class="table-grid" role="grid"></div>
    ${extra.length ? '<div class="menu-sep"></div>' : ''}
    ${extra.map((item, i) => `<button type="button" class="menu-item" data-grid-extra="${i}"><span class="menu-check"></span><span class="menu-icon">${icon(item.icon)}</span><span class="menu-label">${escapeHtml(item.label)}</span><span class="menu-key"></span></button>`).join('')}`;
  document.body.append(panel);
  const grid = panel.querySelector('.table-grid');
  const label = panel.querySelector('[data-grid-size]');
  const size = { ...START };
  let chosen = { rows: 0, cols: 0 };
  let dragging = false;

  const draw = () => {
    grid.style.setProperty('--cols', String(size.cols));
    const want = size.rows * size.cols;
    if (grid.children.length !== want) {
      grid.innerHTML = Array.from({ length: want }, (_, i) => `<span class="table-grid-cell" data-r="${Math.floor(i / size.cols) + 1}" data-c="${(i % size.cols) + 1}"></span>`).join('');
    }
    for (const cell of grid.children) cell.classList.toggle('on', Number(cell.dataset.r) <= chosen.rows && Number(cell.dataset.c) <= chosen.cols);
    label.textContent = chosen.rows ? t('tableGrid.size', { rows: chosen.rows, cols: chosen.cols }) : t('tableGrid.hint');
    place();
  };
  const choose = (rows, cols) => {
    chosen = { rows: Math.max(1, Math.min(MAX.rows, rows)), cols: Math.max(1, Math.min(MAX.cols, cols)) };
    // Reaching the last row or column opens one more.
    size.rows = Math.min(MAX.rows, Math.max(size.rows, chosen.rows + 1, START.rows));
    size.cols = Math.min(MAX.cols, Math.max(size.cols, chosen.cols + 1, START.cols));
    draw();
  };
  /** The square under the pointer; past the grid's edge (while dragging), the nearest one. */
  const cellAt = (event, clamp) => {
    const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.table-grid-cell');
    if (hit && grid.contains(hit)) return { rows: Number(hit.dataset.r), cols: Number(hit.dataset.c) };
    if (!clamp) return null;
    // Count the columns left of the pointer and the rows above it (the gaps between go to the last).
    const cells = [...grid.children];
    const cols = cells.slice(0, size.cols).filter((cell) => cell.getBoundingClientRect().left <= event.clientX).length;
    const rows = cells.filter((cell) => cell.dataset.c === '1' && cell.getBoundingClientRect().top <= event.clientY).length;
    return { rows: Math.max(1, rows), cols: Math.max(1, cols) };
  };
  const pick = () => {
    if (!chosen.rows) return;
    const { rows, cols } = chosen;
    closeTableGrid();
    onPick(rows, cols);
  };

  grid.addEventListener('pointermove', (event) => {
    if (dragging) return;
    const at = cellAt(event, false);
    if (at) choose(at.rows, at.cols);
  });
  grid.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const at = cellAt(event, false);
    if (!at) return;
    dragging = true;
    choose(at.rows, at.cols);
    const move = (e) => {
      const to = cellAt(e, true);
      if (to) choose(to.rows, to.cols);
    };
    const up = (e) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      dragging = false;
      const to = cellAt(e, true);
      if (to) choose(to.rows, to.cols);
      pick();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });
  grid.addEventListener('pointerleave', () => { if (!dragging) { chosen = { rows: 0, cols: 0 }; draw(); } });
  for (const button of panel.querySelectorAll('[data-grid-extra]')) {
    button.addEventListener('click', () => {
      const item = extra[Number(button.dataset.gridExtra)];
      closeTableGrid();
      item.run();
    });
  }
  const onKey = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeTableGrid(); return; }
    const step = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[event.key];
    if (step) {
      event.preventDefault();
      event.stopPropagation();
      choose((chosen.rows || 1) + (chosen.rows ? step[0] : 0), (chosen.cols || 1) + (chosen.cols ? step[1] : 0));
      return;
    }
    if (event.key === 'Enter' && chosen.rows) { event.preventDefault(); event.stopPropagation(); pick(); }
  };
  const onOutside = (event) => { if (!panel.contains(event.target)) closeTableGrid(); };
  const onResize = () => closeTableGrid();
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onOutside, true);
  window.addEventListener('blur', onResize);
  window.addEventListener('resize', onResize);
  const off = () => {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onOutside, true);
    window.removeEventListener('blur', onResize);
    window.removeEventListener('resize', onResize);
  };
  current = { panel, off };

  const rect = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
  function place() {
    const w = panel.offsetWidth;
    const h = panel.offsetHeight;
    let left = rect?.left ?? 8;
    let top = rect?.bottom ?? 8;
    if (left + w > innerWidth - 4) left = Math.max(4, innerWidth - w - 4);
    if (top + h > innerHeight - 4) top = Math.max(4, (rect?.top ?? innerHeight) - h);
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }
  // A press in the grid keeps the caret where it is in the document.
  panel.addEventListener('mousedown', (event) => event.preventDefault());
  draw();
  return panel;
}
