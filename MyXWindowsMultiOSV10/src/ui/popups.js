// Popups and menus inside the window, in the look of the reference app's popup windows:
// a title row (icon, title, red-on-hover close), a body and a footer; they come in with the
// 3D popup effect (ui/transition.js) and move by their title row. Menus are panels of rows
// (icon · label · shortcut), with separators, check marks and grid sections (the theme menu).
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';
import { playPopup } from './transition.js';

const open = [];
let menuState = null;
let popupOptionsOf = () => ({ kind: 'zoom', duration: 380 });

/** popupOptions(kind) → the effect for a popup (the app passes its settings). */
export function setPopupEffect(fn) { popupOptionsOf = fn; }

export const popupCount = () => open.length;
export const topPopup = () => open[open.length - 1] ?? null;
export const findPopup = (kind) => open.find((p) => p.kind === kind) ?? null;

/**
 * Opens a popup. body/foot are HTML; onMount(element, popup) binds it; onClose(result) runs once.
 * Returns { el, close(result), kind, result: Promise }.
 */
export function openPopup({ kind, title, glyph = 'info', body = '', foot = '', width = 520, height = null, onMount, onClose, modal = true, className = '', closable = true }) {
  findPopup(kind)?.close(null);
  const shield = document.createElement('div');
  shield.className = `popup-shield ${modal ? 'modal' : ''}`;
  const frame = document.createElement('div');
  frame.className = `web-popup in-page popup-kind-${kind}`;
  frame.style.width = `${Math.min(width, innerWidth - 24)}px`;
  if (height) frame.style.height = `${Math.min(height, innerHeight - 24)}px`;
  frame.setAttribute('role', 'dialog');
  frame.setAttribute('aria-modal', String(modal));
  frame.setAttribute('aria-label', title);
  frame.dataset.popup = kind;
  frame.innerHTML = `<div class="popup ${height ? '' : 'fit'} ${className}">
    <div class="popup-head" data-popup-drag><h2>${icon(glyph)}<span>${escapeHtml(title)}</span></h2>
      ${closable ? `<button class="window-button" data-action="close" title="${escapeHtml(globalThis.__closeLabel ?? 'Close')}" aria-label="${escapeHtml(globalThis.__closeLabel ?? 'Close')}">${icon('winClose')}</button>` : ''}</div>
    <div class="popup-body">${body}</div>
    ${foot ? `<div class="popup-foot">${foot}</div>` : ''}
  </div>`;
  shield.appendChild(frame);
  document.body.appendChild(shield);
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  const popup = {
    kind,
    el: frame,
    result,
    close(value = null) {
      if (closed) return;
      closed = true;
      const index = open.indexOf(popup);
      if (index >= 0) open.splice(index, 1);
      shield.remove();
      onClose?.(value);
      resolve(value);
    },
  };
  open.push(popup);
  // Centre, then keep inside the window.
  const place = () => {
    const r = frame.getBoundingClientRect();
    frame.style.left = `${Math.max(8, (innerWidth - r.width) / 2)}px`;
    frame.style.top = `${Math.max(8, (innerHeight - r.height) / 2.4)}px`;
  };
  frame.addEventListener('click', (event) => {
    if (event.target.closest('[data-action="close"]')) popup.close(null);
  });
  if (closable) shield.addEventListener('pointerdown', (event) => { if (event.target === shield && !modal) popup.close(null); });
  // Drag by the title row.
  frame.querySelector('[data-popup-drag]').addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest('button')) return;
    const start = { x: event.clientX, y: event.clientY, left: frame.offsetLeft, top: frame.offsetTop };
    const move = (e) => {
      frame.style.left = `${Math.min(innerWidth - 60, Math.max(-frame.offsetWidth + 80, start.left + e.clientX - start.x))}px`;
      frame.style.top = `${Math.min(innerHeight - 40, Math.max(0, start.top + e.clientY - start.y))}px`;
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });
  onMount?.(frame, popup);
  place();
  playPopup(frame, popupOptionsOf(kind)).catch(() => {});
  const first = frame.querySelector('[autofocus], input:not([type="hidden"]):not([disabled]), select, textarea, .popup-foot .button.primary');
  setTimeout(() => first?.focus(), 30);
  return popup;
}

/** Escape closes the top popup (or the menu). Returns true when something was closed. */
export function closeTop() {
  if (menuState) { closeMenu(); return true; }
  const top = topPopup();
  if (top && top.el.querySelector('[data-action="close"]')) { top.close(null); return true; }
  return false;
}

// ───────────────────────── menus

export function closeMenu() {
  if (!menuState) return;
  menuState.shield.remove();
  menuState.onClose?.();
  menuState = null;
}

export const menuOpen = () => Boolean(menuState);

function itemHtml(item, index) {
  if (item === '-') return '<div class="menu-sep" role="separator"></div>';
  if (item.grid) {
    const rows = Math.ceil(item.items.length / (item.columns ?? 2));
    return `${item.title ? `<div class="menu-grid-title">${item.glyph ? icon(item.glyph) : ''}<span>${escapeHtml(item.title)}</span></div>` : ''}
      <div class="menu-grid" style="--menu-cols:${item.columns ?? 2};--menu-rows:${rows}">${item.items.map((sub, i) => itemHtml(sub, `${index}.${i}`)).join('')}</div>`;
  }
  const check = item.checked === undefined ? '' : item.checked ? icon('check') : '';
  const lead = item.html ?? (item.glyph ? icon(item.glyph) : '');
  return `<button class="menu-item ${item.danger ? 'danger' : ''}" role="menuitem" data-menu-index="${index}" ${item.disabled ? 'disabled' : ''} title="${escapeHtml(item.tip ?? item.label)}">
    <span class="menu-icon">${lead}</span><span class="menu-label">${escapeHtml(item.label)}</span><span class="menu-key">${escapeHtml(item.key ?? '')}</span><span class="menu-check">${check}</span></button>`;
}

function itemAt(items, path) {
  const parts = String(path).split('.').map(Number);
  let item = items[parts[0]];
  for (const p of parts.slice(1)) item = item.items[p];
  return item;
}

/**
 * Shows a menu at an anchor element (below it) or a point {x, y}. Items:
 * { label, glyph | html, key, checked, disabled, danger, tip, run } · '-' · { grid: true, title, glyph, columns, items }.
 */
export function showMenu(items, at, { header = null, onClose = null, className = '' } = {}) {
  closeMenu();
  const shield = document.createElement('div');
  shield.className = 'menu-shield';
  const panel = document.createElement('div');
  panel.className = `popup-menu in-page-menu ${className}`;
  panel.setAttribute('role', 'menu');
  panel.innerHTML = `${header ? `<div class="menu-grid-title">${icon(header.glyph ?? 'menu')}<span>${escapeHtml(header.title)}</span></div>` : ''}${items.map((item, i) => itemHtml(item, i)).join('')}`;
  shield.appendChild(panel);
  document.body.appendChild(shield);
  menuState = { shield, onClose };
  const r = panel.getBoundingClientRect();
  let x;
  let y;
  if (at instanceof Element) {
    const a = at.getBoundingClientRect();
    x = a.left;
    y = a.bottom + 2;
    if (y + r.height > innerHeight - 6) y = Math.max(6, a.top - r.height - 2);
  } else {
    x = at?.x ?? 40;
    y = at?.y ?? 40;
    if (y + r.height > innerHeight - 6) y = Math.max(6, innerHeight - r.height - 6);
  }
  if (x + r.width > innerWidth - 6) x = Math.max(6, innerWidth - r.width - 6);
  panel.style.left = `${x}px`;
  panel.style.top = `${y}px`;
  if (r.height > innerHeight - 12) { panel.style.maxHeight = `${innerHeight - 12}px`; panel.style.overflowY = 'auto'; panel.style.top = '6px'; }
  shield.addEventListener('pointerdown', (event) => { if (event.target === shield) closeMenu(); });
  shield.addEventListener('contextmenu', (event) => { event.preventDefault(); closeMenu(); });
  panel.addEventListener('click', (event) => {
    const button = event.target.closest('[data-menu-index]');
    if (!button || button.disabled) return;
    const item = itemAt(items, button.dataset.menuIndex);
    closeMenu();
    item.run?.();
  });
  panel.addEventListener('keydown', (event) => {
    const buttons = [...panel.querySelectorAll('.menu-item:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') { event.preventDefault(); buttons[(index + 1) % buttons.length]?.focus(); }
    if (event.key === 'ArrowUp') { event.preventDefault(); buttons[(index - 1 + buttons.length) % buttons.length]?.focus(); }
    if (event.key === 'Escape') { event.preventDefault(); closeMenu(); }
  });
  panel.querySelector('.menu-item:not(:disabled)')?.focus({ preventScroll: true });
  return panel;
}

/** A small confirmation popup; resolves true / false. */
export function confirmPopup({ title, message, glyph = 'question', ok, cancel, danger = false, kind = 'confirm' }) {
  const popup = openPopup({
    kind,
    title,
    glyph,
    width: 460,
    body: `<div class="confirm-message">${icon(glyph, `icon big ${danger ? 'danger-text' : ''}`)}<p>${escapeHtml(message)}</p></div>`,
    foot: `<span class="grow"></span><button class="button" data-confirm="no">${icon('close')}<span>${escapeHtml(cancel)}</span></button><button class="button primary ${danger ? 'danger' : ''}" data-confirm="yes">${icon('check')}<span>${escapeHtml(ok)}</span></button>`,
    onMount(el, p) {
      el.addEventListener('click', (event) => {
        const b = event.target.closest('[data-confirm]');
        if (b) p.close(b.dataset.confirm === 'yes');
      });
    },
  });
  return popup.result.then((value) => value === true);
}
