// Drop-down menus inside the page: the menu bar's menus, submenus, split-button and context
// menus. An item is { id, label, icon, key, checked, disabled, danger, items (submenu), run }
// or 'sep', or { bar: [item …], columns }: a strip of icon buttons in rows (the text commands of a
// selection). Arrow keys move, Enter runs, Esc / a click outside closes.
import { escapeHtml, keyLabel } from './dom.js';
import { icon } from '../icons.js';
import * as native from '../platform/native.js';

let layer = null;
let current = null; // { panels: [element], onClose, anchor }

function ensureLayer() {
  if (layer?.isConnected) return layer;
  layer = document.createElement('div');
  layer.className = 'menu-layer';
  document.body.appendChild(layer);
  return layer;
}

/** The buttons of a strip: pictures only, the name (and key) in the tooltip; all of one size, in rows and columns. */
function barHtml(item, index) {
  const buttons = item.bar.map((b, n) => {
    const name = b.key ? `${b.label} (${keyLabel(b.key)})` : b.label;
    return `<button type="button" class="menu-item menu-tool" role="menuitem${b.checked !== undefined ? 'checkbox' : ''}" ${b.checked !== undefined ? `aria-checked="${Boolean(b.checked)}"` : ''} data-index="${index}.${n}" ${b.disabled ? 'disabled' : ''} title="${escapeHtml(name)}" aria-label="${escapeHtml(b.label)}">${icon(b.icon)}<span class="menu-label">${escapeHtml(b.label)}</span></button>`;
  }).join('');
  return `<div class="menu-tools" role="group" data-columns="${item.columns}" style="--menu-tools:${item.columns}">${buttons}</div>`;
}

/** The item of a button ("4", or "0.7" for the eighth button of a strip). */
const itemAt = (items, key) => { const [at, n] = String(key).split('.'); return n === undefined ? items[Number(at)] : items[Number(at)]?.bar?.[Number(n)]; };

/** The corrections of a marked word go to the top of a context menu, below its strip of text commands. */
export function withFixes(fixes, items) {
  if (!fixes.length) return items;
  if (!items[0]?.bar) return [...fixes, ...items];
  const rest = items.slice(items[1] === 'sep' ? 2 : 1);
  return [items[0], 'sep', ...(rest.length || fixes.at(-1) !== 'sep' ? fixes : fixes.slice(0, -1)), ...rest];
}

function panelHtml(items) {
  return items.map((item, index) => {
    if (item === 'sep') return '<div class="menu-sep" role="separator"></div>';
    if (item.bar) return barHtml(item, index);
    const check = item.checked === undefined ? '' : item.checked ? icon('check') : '';
    const glyph = item.flag ?? (item.icon ? icon(item.icon) : '');
    return `<button type="button" class="menu-item ${item.danger ? 'danger' : ''} ${item.items ? 'has-sub' : ''}" role="menuitem${item.checked !== undefined ? 'checkbox' : ''}" ${item.checked !== undefined ? `aria-checked="${Boolean(item.checked)}"` : ''} data-index="${index}" ${item.disabled ? 'disabled' : ''} ${item.items ? 'aria-haspopup="true"' : ''} title="${escapeHtml(item.tip ?? '')}">
      <span class="menu-check">${check}</span><span class="menu-icon">${glyph}</span><span class="menu-label">${escapeHtml(item.label)}</span><span class="menu-key">${item.items ? icon('caretRight', 'icon tiny') : escapeHtml(item.key ? keyLabel(item.key) : '')}</span>
    </button>`;
  }).join('');
}

function place(panel, rect, { side = false } = {}) {
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = side ? rect.right - 2 : rect.left;
  let top = side ? rect.top - 6 : rect.bottom + 2;
  if (left + width > vw - 4) left = side ? rect.left - width + 2 : vw - width - 4;
  if (top + height > vh - 4) top = side ? vh - height - 4 : Math.max(4, rect.top - height - 2);
  panel.style.left = `${Math.max(4, left)}px`;
  panel.style.top = `${Math.max(4, top)}px`;
  panel.style.maxHeight = `${vh - 8}px`;
}

function openPanel(items, rect, depth, side) {
  const host = ensureLayer();
  const panel = document.createElement('div');
  // A menu with nothing to tick has no tick column: its icons start at the left edge.
  panel.className = `popup-menu in-page ${items.some((item) => item !== 'sep' && item.checked !== undefined) ? 'has-checks' : 'no-checks'}`;
  panel.setAttribute('role', 'menu');
  panel.dataset.depth = String(depth);
  panel.innerHTML = panelHtml(items);
  host.appendChild(panel);
  place(panel, rect, { side });
  panel.items = items;
  let hoverTimer = 0;
  panel.addEventListener('pointerover', (event) => {
    const button = event.target.closest('.menu-item');
    if (!button || !panel.contains(button)) return;
    clearTimeout(hoverTimer);
    button.focus({ preventScroll: true });
    const item = itemAt(items, button.dataset.index);
    hoverTimer = setTimeout(() => {
      closeDeeper(depth);
      if (item?.items && !button.disabled) openSub(button, item, depth);
    }, item?.items ? 90 : 120);
  });
  panel.addEventListener('click', (event) => {
    const button = event.target.closest('.menu-item');
    if (!button || button.disabled) return;
    const item = itemAt(items, button.dataset.index);
    if (item.items) { closeDeeper(depth); openSub(button, item, depth); return; }
    activate(item);
  });
  current.panels.push(panel);
  return panel;
}

function openSub(button, item, depth) {
  button.classList.add('open');
  const panel = openPanel(item.items, button.getBoundingClientRect(), depth + 1, true);
  panel.owner = button;
  return panel;
}

function closeDeeper(depth) {
  while (current && current.panels.length > depth + 1) {
    const panel = current.panels.pop();
    panel.owner?.classList.remove('open');
    panel.remove();
  }
}

function activate(item) {
  closeMenu();
  // After the menu is gone: a command that opens a dialog should not see the menu's focus.
  setTimeout(() => item.run?.(), 0);
}

// ───────────────────────── menus in a window of their own (Windows desktop)
// The menu goes to the menu window (menuwindow.js) as data; it answers with menu-event:
// choose (path), close, side (← →) or switch (another menu-bar menu under the pointer).

let remote = null; // { seq, options, key }
let remoteSeq = 0;
const remoteItems = new Map(); // seq → Map(path → item): a choice can arrive after the close
let listening = null;

function serialize(items, prefix, map) {
  return items.map((item, index) => {
    if (item === 'sep') return 'sep';
    const path = `${prefix}${index}`;
    if (item.bar) return { bar: serialize(item.bar, `${path}.`, map), columns: item.columns };
    map.set(path, item);
    return { path, label: item.label, icon: item.icon, flag: item.flag, key: item.key, checked: item.checked, disabled: item.disabled, danger: item.danger, tip: item.tip, items: item.items ? serialize(item.items, `${path}.`, map) : undefined };
  });
}

function finishRemote() {
  if (!remote) return;
  const done = remote;
  remote = null;
  done.options.onClose?.();
}

function listenRemote() {
  listening ??= native.listenHere('menu-event', (event) => {
    const { seq, type } = event ?? {};
    if (type === 'choose') {
      const item = remoteItems.get(seq)?.get(event.path);
      if (remote?.seq === seq) finishRemote();
      setTimeout(() => item?.run?.(), 0);
      return;
    }
    if (!remote || remote.seq !== seq) return;
    if (type === 'close') finishRemote();
    else if (type === 'side') remote.options.onSide?.(event.dir);
    else if (type === 'switch') remote.options.onSwitch?.(event.key);
  });
  return listening;
}

async function showRemote(items, rect, options) {
  finishRemote();
  const seq = ++remoteSeq;
  const map = new Map();
  remoteItems.set(seq, map);
  for (const old of remoteItems.keys()) if (old < seq - 4) remoteItems.delete(old);
  remote = { seq, options, key: options.key ?? null };
  const serial = serialize(items, '', map);
  await listenRemote();
  const origin = await native.windowOrigin();
  const screen = (r) => ({ left: r.left + origin.x, top: r.top + origin.y, right: r.right + origin.x, bottom: r.bottom + origin.y, width: r.width, height: r.height });
  // The menu-bar menus under the pointer switch the open menu (the menu window covers them).
  const bar = options.key ? [...document.querySelectorAll('[data-menu]')].map((el) => ({ key: el.dataset.menu, rect: screen(el.getBoundingClientRect()) })) : [];
  if (remote?.seq !== seq) return;
  const payload = { seq, owner: origin.label, items: serial, anchor: screen(rect), key: options.key ?? null, header: options.header ?? null, focus: options.focus !== false, side: Boolean(options.onSide), bar };
  native.openMenuWindow(origin.label, JSON.stringify(payload)).catch(() => finishRemote());
}

/** Whether menus here open in the menu window (the desktop app on Windows, not inside the menu window). */
export const menusInWindow = () => native.menuWindows && !globalThis.window?.__MYOMNIDOCS_VIEW__;

export function closeMenu() {
  if (remote) { finishRemote(); native.hideMenuWindow(); }
  if (!current) return;
  const done = current;
  current = null;
  for (const panel of done.panels) panel.remove();
  document.removeEventListener('pointerdown', onOutside, true);
  document.removeEventListener('keydown', onKey, true);
  window.removeEventListener('blur', closeMenu);
  window.removeEventListener('resize', closeMenu);
  done.onClose?.();
}

export const menuOpen = () => Boolean(current || remote);
export const menuKey = () => current?.key ?? remote?.key ?? null;

function onOutside(event) {
  if (!current) return;
  if (event.target.closest?.('.menu-layer')) return;
  // The menu bar handles its own buttons (click another menu → that menu).
  if (current.anchor && event.target.closest?.('[data-menu]') && current.key) return;
  closeMenu();
}

function onKey(event) {
  if (!current) return;
  const panel = current.panels.find((p) => p.contains(document.activeElement)) ?? current.panels[current.panels.length - 1];
  const buttons = [...panel.querySelectorAll('.menu-item:not(:disabled)')];
  const index = buttons.indexOf(document.activeElement);
  const depth = Number(panel.dataset.depth);
  const stop = () => { event.preventDefault(); event.stopPropagation(); };
  if (event.key === 'Escape') { stop(); if (depth > 0) { const owner = panel.owner; closeDeeper(depth - 1); owner?.focus(); } else closeMenu(); return; }
  // In a strip ← → go along it, ↑ ↓ from row to row and out of it.
  const strip = document.activeElement?.closest?.('.menu-tools');
  if (strip && panel.contains(strip) && event.key.startsWith('Arrow')) {
    stop();
    const all = [...strip.children];
    const at = all.indexOf(document.activeElement);
    const columns = Number(strip.dataset.columns);
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    let to = at + step;
    while (all[to]?.disabled) to += step;
    if (all[to]) all[to].focus();
    else if (event.key === 'ArrowDown') (buttons.find((b) => !strip.contains(b)) ?? buttons[0])?.focus();
    else if (event.key === 'ArrowUp') buttons[buttons.length - 1]?.focus();
    return;
  }
  if (event.key === 'ArrowDown') { stop(); buttons[(index + 1) % buttons.length]?.focus(); return; }
  if (event.key === 'ArrowUp') { stop(); buttons[(index - 1 + buttons.length) % buttons.length]?.focus(); return; }
  if (event.key === 'Home') { stop(); buttons[0]?.focus(); return; }
  if (event.key === 'End') { stop(); buttons[buttons.length - 1]?.focus(); return; }
  const item = index >= 0 ? itemAt(panel.items, buttons[index].dataset.index) : null;
  if (event.key === 'ArrowRight') {
    stop();
    if (item?.items) { closeDeeper(depth); openSub(buttons[index], item, depth).querySelector('.menu-item:not(:disabled)')?.focus(); } else current.onSide?.(1);
    return;
  }
  if (event.key === 'ArrowLeft') {
    stop();
    if (depth > 0) { const owner = panel.owner; closeDeeper(depth - 1); owner?.focus(); } else current.onSide?.(-1);
    return;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    stop();
    if (!item) return;
    if (item.items) { closeDeeper(depth); openSub(buttons[index], item, depth).querySelector('.menu-item:not(:disabled)')?.focus(); } else activate(item);
    return;
  }
  // Tab and other keys: the menu goes away, the key does its normal job.
  if (event.key === 'Tab') closeMenu();
}

/**
 * Opens a menu below (or beside) `anchor` (an element or a DOMRect / {left, top}).
 * options: key (which menu-bar menu), onClose, onSide(direction) for ← → between menu-bar menus,
 * onSwitch(key) for another menu-bar menu under the pointer (menu window), focus (first item), header.
 */
export function showMenu(items, anchor, options = {}) {
  const rect = anchor instanceof Element ? anchor.getBoundingClientRect()
    : anchor && 'width' in anchor ? anchor : { left: anchor.left, right: anchor.left, top: anchor.top, bottom: anchor.top, width: 0, height: 0 };
  if (menusInWindow()) {
    if (current) closeMenu();
    showRemote(items, rect, options);
    return null;
  }
  closeMenu();
  current = { panels: [], onClose: options.onClose, onSide: options.onSide, key: options.key ?? null, anchor };
  const panel = openPanel(items, rect, 0, false);
  if (options.header) panel.insertAdjacentHTML('afterbegin', `<div class="menu-header">${icon(options.header.icon)}<span>${escapeHtml(options.header.title)}</span></div>`);
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', closeMenu);
  // (The menu window is sized to the screen just before it draws a menu: that is no reason to close it.)
  if (globalThis.window?.__MYOMNIDOCS_VIEW__ !== 'menu') window.addEventListener('resize', closeMenu);
  if (options.focus !== false) panel.querySelector('.menu-item:not(:disabled)')?.focus({ preventScroll: true });
  return panel;
}
