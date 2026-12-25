// The heads of a list: a click sorts, the line at the right edge of a head is dragged to size its column, a
// double click on that line fits the column to what is in it. The right button offers the same and where the
// heads stand. Until a column is sized the style sheet's widths apply, which follow the window.
import { ctx } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from './dom.js';
import { showMenu } from './menu.js';
import { COLUMN_MIN } from '../domain/settings.js';

const kept = (list) => ctx.settings().lists?.[list] ?? { widths: {} };
const keep = (list, patch) => ctx.updateSettings({ lists: { ...ctx.settings().lists, [list]: { ...kept(list), ...patch } } }, { quiet: true });
/** How a list is sorted: { sort, down }, or its own first order. */
export const orderOf = (list, first = { sort: '', down: false }) => (kept(list).sort ? { sort: kept(list).sort, down: kept(list).down } : first);
/** down: columns whose first press puts the largest on top. */
export function sortBy(list, id, first, down = []) {
  const now = orderOf(list, first);
  keep(list, { sort: id, down: now.sort === id ? !now.down : down.includes(id) });
}
/** Sorts by a value for each column; equal ones keep the order they came in. */
export function sorted(rows, of, { sort, down }) {
  const value = of[sort];
  if (!value) return rows;
  const word = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return rows.map((r, i) => [value(r), i, r]).sort(([a, i], [b, j]) => { const c = typeof a === 'number' && typeof b === 'number' ? a - b : word.compare(String(a), String(b)); return (down ? -c : c) || i - j; }).map((x) => x[2]);
}

/** One head. `tag`: 'th' in a table, 'div' in a grid. A column without a name cannot be sorted. */
export function headHtml(id, name, { sort, down }, { tag = 'th', cls = '' } = {}) {
  const on = sort === id;
  return `<${tag} class="col-head ${cls}" data-col="${id}" role="columnheader" aria-sort="${on ? (down ? 'descending' : 'ascending') : 'none'}">${name ? `<button type="button" data-sort="${id}" class="${on ? 'on' : ''}" title="${e(L(`${name}(으)로 정렬`, `Sort by ${name}`))}"><span>${e(name)}</span>${icon(on && !down ? 'chevronUp' : 'chevronDown', 'icon tiny')}</button>` : ''}<i class="col-grip" title="${e(L('끌어서 폭 조절, 두 번 눌러 내용에 맞춤', 'Drag to resize, double-click to fit'))}"></i></${tag}>`;
}
/** Takes the rest of the width once the columns have widths of their own. */
export const restHead = '<th class="col-rest" aria-hidden="true"></th>';
export const restCell = '<td class="col-rest"></td>';

/**
 * box: what is redrawn and scrolls. rows: selector of a row; first: widths for columns that are hidden when
 * the first one is sized. onSort(id): a head was pressed.
 */
export function wireColumns(box, { list, rows, first, onSort }) {
  const heads = () => [...box.querySelectorAll('[data-col]')];
  const all = () => ({ ...first, ...kept(list).widths });
  let live = null;
  function apply() {
    const h = heads();
    const w = live ?? (Object.keys(kept(list).widths).length ? all() : null);
    box.classList.toggle('sized', Boolean(w && h.length));
    if (!h.length) return;
    const table = h[0].closest('table');
    const sizes = w && h.map((x) => w[x.dataset.col] ?? 100);
    const sum = w ? sizes.reduce((a, b) => a + b, 0) : 0;
    if (table) { table.style.width = w ? `max(100%, ${sum}px)` : ''; h.forEach((x, i) => { x.style.width = w ? `${sizes[i]}px` : ''; }); return; }
    if (!w) { box.style.removeProperty('--cols'); return; }
    const style = getComputedStyle(h[0].parentElement);
    box.style.setProperty('--cols', `${sizes.map((x) => `${x}px`).join(' ')} minmax(0, 1fr)`);
    box.style.setProperty('--cols-width', `${sum + sizes.length * (parseFloat(style.columnGap) || 0) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)}px`);
  }
  /** The widths as they are seen now; hidden columns as they would be. */
  const seen = () => { const out = all(); for (const h of heads()) { const w = h.getBoundingClientRect().width; if (w > 0) out[h.dataset.col] = Math.max(COLUMN_MIN, Math.round(w)); } return out; };
  const limit = (w) => Math.max(COLUMN_MIN, Math.min(1600, Math.round(w)));
  function fit(ids) {
    const w = seen();
    const h = heads();
    const pen = document.createRange();
    // Words that wrap are measured on one line.
    box.classList.add('measuring');
    const wide = (el) => { pen.selectNodeContents(el); return pen.getBoundingClientRect().width; };
    for (const id of ids) {
      const i = h.findIndex((x) => x.dataset.col === id);
      if (i < 0) continue;
      const table = Boolean(h[i].closest('table'));
      let most = (h[i].querySelector('button span') ? wide(h[i].querySelector('button span')) : 0) + 36;
      for (const row of [...box.querySelectorAll(rows)].slice(0, 1000)) {
        const cell = row.children[i];
        if (!cell) continue;
        const style = getComputedStyle(cell);
        // A cell that is a box of pieces: each piece, and what lies between them.
        const pieces = style.display.includes('flex') ? [...cell.children] : [];
        const inner = pieces.length ? pieces.reduce((a, x) => a + (x.classList.contains('ellipsis') || !x.children.length ? wide(x) : x.getBoundingClientRect().width), 0) + (parseFloat(style.columnGap) || 0) * (pieces.length - 1) : wide(cell);
        most = Math.max(most, inner + (table ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) : 0) + 3);
      }
      w[id] = Math.max(COLUMN_MIN, Math.min(900, Math.ceil(most)));
    }
    box.classList.remove('measuring');
    keep(list, { widths: w }); apply();
  }
  /** The list is drawn again: the place of the keyboard stays with it. */
  const sort = (id, keys) => { onSort(id); (keys ? box.querySelector(`[data-sort="${id}"]`) : box)?.focus?.({ preventScroll: true }); };
  box.addEventListener('pointerdown', (event) => {
    const grip = event.target.closest('.col-grip');
    if (!grip || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const id = grip.parentElement.dataset.col;
    const widths = seen();
    const [from, x] = [widths[id], event.clientX];
    let changed = false;
    document.body.classList.add('splitting');
    const move = (m) => { const now = limit(from + m.clientX - x); if (now === widths[id] && !changed) return; changed = true; widths[id] = now; live = widths; apply(); };
    const end = () => {
      document.body.classList.remove('splitting');
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      live = null;
      if (changed) { keep(list, { widths }); apply(); }
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
  box.addEventListener('dblclick', (event) => {
    const head = event.target.closest('[data-col]');
    if (!head) return;
    event.stopPropagation();
    if (event.target.closest('.col-grip')) fit([head.dataset.col]);
  });
  box.addEventListener('click', (event) => {
    if (event.target.closest('.col-grip')) { event.stopPropagation(); return; }
    const id = event.target.closest('[data-sort]')?.dataset.sort;
    if (id && onSort) { event.stopPropagation(); sort(id, event.detail === 0); }
  });
  box.addEventListener('contextmenu', (event) => {
    const head = event.target.closest('[data-col]');
    if (!head) return;
    event.preventDefault(); event.stopPropagation();
    const id = head.dataset.col;
    const name = head.querySelector('button span')?.textContent;
    const align = (to) => ({ label: { left: L('머리글 왼쪽 맞춤', 'Heads to the left'), center: L('머리글 가운데 맞춤', 'Heads in the middle'), right: L('머리글 오른쪽 맞춤', 'Heads to the right') }[to], icon: { left: 'textAlignLeft', center: 'textAlignCenter', right: 'textAlignRight' }[to], checked: ctx.settings().headAlign === to, run: () => { ctx.updateSettings({ headAlign: to }, { quiet: true }); showHeads(); } });
    showMenu([...(name && onSort ? [{ label: L(`${name}(으)로 정렬`, `Sort by ${name}`), icon: 'sort', run: () => sort(id, false) }, 'sep'] : []),
      { label: L('이 열을 내용에 맞추기', 'Fit this column'), icon: 'fitWidth', run: () => fit([id]) }, { label: L('모든 열을 내용에 맞추기', 'Fit every column'), icon: 'autoSize', run: () => fit(heads().filter((h) => h.getBoundingClientRect().width).map((h) => h.dataset.col)) }, { label: L('기본 폭으로', 'Default widths'), icon: 'columns', disabled: !Object.keys(kept(list).widths).length, run: () => { keep(list, { widths: {} }); apply(); } }, 'sep', align('left'), align('center'), align('right')], { left: event.clientX, top: event.clientY });
  });
  return { apply };
}
/** Where the heads of every list stand; the middle unless the user chose otherwise. */
export function showHeads() { document.documentElement.dataset.heads = ctx.settings().headAlign; }
