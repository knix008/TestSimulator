// A text field with suggestions (<input list="…">, the font fields) drawn like the app: the browser's
// own drop-down ignores the theme, so the field gives up its `list` and this one opens instead. The
// <datalist> stays in the page as the source. A list whose id names fonts shows each name in its font.
// Typing narrows the list; ↑ ↓ Enter Esc work; a name that is not in the list can still be typed.
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';

let open = null; // { input, box, active }

const isFont = (input) => /font/i.test(input.dataset.combo);
const optionsOf = (input) => [...(document.getElementById(input.dataset.combo)?.options ?? [])].map((o) => o.value).filter(Boolean);
const plain = (name) => String(name).replace(/['"]/g, '').trim().toLowerCase();

export function closeCombo() {
  if (!open) return;
  open.box.remove();
  open.input.setAttribute('aria-expanded', 'false');
  open = null;
}
export const comboOpen = () => Boolean(open);

function place() {
  const { input, box } = open;
  const r = input.getBoundingClientRect();
  const width = Math.min(innerWidth - 8, Math.max(r.width, 210));
  const below = innerHeight - r.bottom - 8;
  const above = r.top - 8;
  const up = below < 200 && above > below;
  Object.assign(box.style, {
    width: `${width}px`, maxHeight: `${Math.min(340, up ? above : below)}px`, left: `${Math.max(4, Math.min(innerWidth - width - 4, r.left))}px`,
    top: up ? '' : `${r.bottom + 3}px`, bottom: up ? `${innerHeight - r.top + 3}px` : '',
  });
}

function setActive(k) {
  const items = [...open.box.querySelectorAll('.dd-item')];
  if (!items.length) return;
  open.active = (k + items.length) % items.length;
  items.forEach((item, i) => item.classList.toggle('active', i === open.active));
  items[open.active].scrollIntoView({ block: 'nearest' });
}

function fill(filter) {
  const { input, box } = open;
  const now = plain(input.value);
  const names = optionsOf(input).filter((name) => !filter || plain(name).includes(now));
  if (!names.length) { closeCombo(); return; }
  const font = isFont(input);
  box.innerHTML = names.map((name) => `<div class="dd-item ${plain(name) === now ? 'chosen' : ''}" role="option" aria-selected="${plain(name) === now}" data-combo-value="${escapeHtml(name)}" title="${escapeHtml(name)}">${icon(font ? 'font' : 'check')}<span ${font ? `style="font-family:'${escapeHtml(name.replace(/['"]/g, ''))}',sans-serif"` : ''}>${escapeHtml(name)}</span>${plain(name) === now ? icon('check', 'icon dd-check') : ''}</div>`).join('');
  open.active = -1;
  box.querySelector('.chosen')?.scrollIntoView({ block: 'center' });
}

function show(input, filter = false) {
  if (input.disabled || input.readOnly) return;
  if (open?.input !== input) {
    closeCombo();
    const box = document.createElement('div');
    box.className = 'dd-list combo-list';
    box.setAttribute('role', 'listbox');
    document.body.append(box);
    open = { input, box, active: -1 };
    input.setAttribute('aria-expanded', 'true');
    box.addEventListener('pointerdown', (event) => event.preventDefault()); // the field keeps the focus
    box.addEventListener('click', (event) => { const item = event.target.closest('[data-combo-value]'); if (item) pick(item.dataset.comboValue); });
  }
  fill(filter);
  if (open) place();
}

function pick(value) {
  const { input } = open;
  closeCombo();
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  closeCombo(); // the input event opens the list for typing; this was a choice
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function adopt(root) {
  for (const input of root.querySelectorAll?.('input[list]') ?? []) {
    input.dataset.combo = input.getAttribute('list');
    input.removeAttribute('list');
    input.classList.add('combo-input');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'false');
    input.autocomplete = 'off';
  }
}

/** Takes over every field with suggestions, those drawn later too. */
export function installCombos(doc = document) {
  let queued = false;
  const run = () => { queued = false; adopt(doc.body); if (open && !open.input.isConnected) closeCombo(); };
  run();
  new MutationObserver(() => { if (!queued) { queued = true; queueMicrotask(run); } }).observe(doc.body, { childList: true, subtree: true });
  const field = (event) => event.target.closest?.('input[data-combo]');
  doc.addEventListener('pointerdown', (event) => { if (open && !open.box.contains(event.target) && field(event) !== open.input) closeCombo(); }, true);
  doc.addEventListener('click', (event) => { const input = field(event); if (!input) return; if (open?.input === input) closeCombo(); else show(input); });
  doc.addEventListener('input', (event) => { const input = field(event); if (input && event.isTrusted) show(input, true); });
  doc.addEventListener('focusout', (event) => { if (open && event.target === open.input) closeCombo(); });
  doc.addEventListener('scroll', (event) => { if (open && !open.box.contains(event.target) && event.target !== open.input) closeCombo(); }, true);
  doc.defaultView.addEventListener('resize', closeCombo);
  doc.addEventListener('keydown', (event) => {
    const input = field(event);
    if (!input) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) { if (!open) show(input); if (open) setActive(open.active < 0 ? (step > 0 ? 0 : -1) : open.active + step); } else if (event.key === 'Enter' && open?.active >= 0) pick(open.box.querySelectorAll('.dd-item')[open.active].dataset.comboValue);
    else if (event.key === 'Escape' && open) closeCombo();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
}
