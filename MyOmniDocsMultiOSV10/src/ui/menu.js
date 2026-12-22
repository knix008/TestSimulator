// Drop-down menus inside the page: the menu bar's menus, submenus, split-button and context
// menus. An item is { id, label, icon, key, checked, disabled, danger, items (submenu), run }
// or 'sep', or { bar: [item …], columns }: a strip of icon buttons in rows (a context menu: the
// commands that apply to what is selected, see strips); the name of the button under the pointer stands below. Arrow keys move, Enter runs, Esc / a click outside closes.
import { foldMenu } from './menufold.js';
import { escapeHtml, keyLabel } from './dom.js';
import { icon } from '../icons.js';
import * as native from '../platform/native.js';
import { uiZoom } from '../uizoom.js';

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
    return `<button type="button" class="menu-item menu-tool ${b.first ? 'first' : ''} ${b.danger ? 'danger' : ''} ${b.items ? 'has-sub' : ''}" ${b.items ? 'aria-haspopup="true"' : ''} role="menuitem${b.checked !== undefined ? 'checkbox' : ''}" ${b.checked !== undefined ? `aria-checked="${Boolean(b.checked)}"` : ''} data-index="${index}.${n}" ${b.disabled ? 'disabled' : ''} title="${escapeHtml(name)}" aria-label="${escapeHtml(b.label)}">${icon(b.icon)}<span class="menu-label">${escapeHtml(b.label)}</span></button>`;
  }).join('');
  return `<div class="menu-tools" role="group" data-columns="${item.columns}" style="--menu-tools:${item.columns}">${buttons}</div>`;
}

/** The item of a button ("4", or "0.7" for the eighth button of a strip or of the look rows). */
const itemAt = (items, key) => { const [at, n] = String(key).split('.'); const whole = items[Number(at)]; return n === undefined ? whole : (whole?.bar ?? whole?.look)?.[Number(n)]; };

/**
 * The look of the selected text on top of its context menu, as a small format bar: the font (a
 * drop-down list showing the current one), the size (typed, stepped with − and +, or picked) and the
 * style. `parts` are from lookRow (ui/look.js); what is chosen here is applied with the menu kept open.
 */
function lookHtml(item, index) {
  const parts = item.look.map((p, n) => {
    const at = `data-index="${index}.${n}"`; const name = `title="${escapeHtml(p.label)}" aria-label="${escapeHtml(p.label)}"`;
    if (p.kind === 'size') {
      const step = (dir, glyph, label) => `<button type="button" class="menu-step" data-step="${dir}" ${at} tabindex="-1" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
      return `<span class="menu-size" role="group" aria-label="${escapeHtml(p.label)}">${step(-1, 'minus', p.less)}<input class="menu-size-value" type="text" inputmode="decimal" ${at} value="${escapeHtml(p.value)}" ${name} />
        <button type="button" class="menu-item menu-combo menu-size-list has-sub" aria-haspopup="true" ${at} title="${escapeHtml(p.pick)}" aria-label="${escapeHtml(p.pick)}"><span class="menu-label">${escapeHtml(p.label)}</span>${icon('chevronDown')}</button>${step(1, 'plus', p.more)}</span>`;
    }
    return `<button type="button" class="menu-item menu-combo menu-${p.kind} has-sub" aria-haspopup="true" ${at} ${name}>${icon(p.icon)}<span class="menu-value" ${p.kind === 'font' && p.value ? `style="font-family:'${escapeHtml(p.value)}'"` : ''}>${escapeHtml(p.value)}</span><span class="menu-label">${escapeHtml(p.label)}</span>${icon('chevronDown')}</button>`;
  });
  return `<div class="menu-look">${parts.join('')}</div>`;
}

/** Sets a size typed, stepped or picked: the field shows it and the text takes it, the menu stays. */
function setSize(panel, item, value) {
  const n = Math.round(Math.min(400, Math.max(1, parseFloat(String(value).replace(',', '.')))) * 10) / 10;
  const field = panel.querySelector('.menu-size-value');
  if (Number.isFinite(n) && String(n) !== item.value) { item.value = String(n); for (const x of item.items) x.checked = Number(x.label) === n; item.set(n); }
  if (field) field.value = item.value;
}
/** The next size of the list above (or below) the one shown. */
function stepSize(panel, item, dir) {
  const now = parseFloat(panel.querySelector('.menu-size-value').value) || parseFloat(item.value) || 11;
  const sizes = item.items.map((x) => Number(x.label));
  const next = dir > 0 ? sizes.find((n) => n > now) ?? now + 10 : sizes.findLast((n) => n < now) ?? now - 1;
  setSize(panel, item, next);
}

const INLINE = 12; // a submenu of up to so many plain commands is laid out in the strips themselves

/**
 * A context menu's items as strips of icons, `columns` in a row: only what can be used now, each
 * command once. Groups (between 'sep') share a row where they fit, with a line between them, else
 * they begin a row of their own. Short submenus are laid open (`inline: false` keeps one closed,
 * `inline: true` opens a longer one); what has no icon of its own (a suggested word) stays a list
 * below. `fixes`: the corrections of a marked word, above that list.
 */
export function strips(items, { columns = 10, fixes = [] } = {}) {
  const groups = [[]];
  const list = [];
  const seen = new Set();
  const part = () => { if (groups[groups.length - 1].length) groups.push([]); };
  const usable = (item) => item !== 'sep' && !item.disabled && (!item.items || item.items.some(usable));
  const add = (item) => {
    if (item === 'sep') { part(); return; }
    if (!item || !usable(item)) return;
    const inner = item.items?.filter((x) => x !== 'sep');
    if (inner && item.inline !== false && inner.every((x) => x.icon && !x.flag && !x.items) && (item.inline || inner.length <= INLINE)) {
      part(); item.items.forEach(add); part();
      return;
    }
    const key = item.id ?? `${item.icon} ${item.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (item.flag || !item.icon) list.push(item); else groups[groups.length - 1].push(item);
  };
  items.forEach(add);
  const bars = [];
  for (const group of groups.filter((g) => g.length)) {
    const last = bars[bars.length - 1];
    if (last && last.length + group.length <= columns) last.push({ ...group[0], first: true }, ...group.slice(1));
    else bars.push([...group]);
  }
  // Each button of the strips has a picture of its own (they show no names): a repeat is reported for the checks.
  const shown = bars.flat();
  const twice = shown.filter((b) => shown.filter((x) => x.icon === b.icon).length > 1);
  if (twice.length) (globalThis.__myomnidocsErrors ??= []).push(`context menu: the same icon for ${twice.map((b) => `${b.label} (${b.icon})`).join(', ')}`);
  const wide = Math.min(columns, Math.max(0, ...bars.map((b) => b.length)));
  const below = [...fixes, ...list];
  while (below[below.length - 1] === 'sep') below.pop();
  return [...bars.map((bar) => ({ bar, columns: wide })), ...(bars.length && below.length ? ['sep'] : []), ...below];
}

function panelHtml(items) {
  const lastBar = items.findLastIndex((item) => item.bar);
  return items.map((item, index) => {
    if (item === 'sep') return '<div class="menu-sep" role="separator"></div>';
    if (item.look) return lookHtml(item, index);
    if (item.bar) return `${barHtml(item, index)}${index === lastBar ? '<div class="menu-caption" aria-hidden="true"><span></span><span class="menu-key"></span></div>' : ''}`;
    const check = item.checked === undefined ? '' : item.checked ? icon('check') : '';
    const glyph = item.flag ?? (item.icon ? icon(item.icon) : '');
    return `<button type="button" class="menu-item ${item.danger ? 'danger' : ''} ${item.items ? 'has-sub' : ''}" role="menuitem${item.checked !== undefined ? 'checkbox' : ''}" ${item.checked !== undefined ? `aria-checked="${Boolean(item.checked)}"` : ''} data-index="${index}" ${item.disabled ? 'disabled' : ''} ${item.items ? 'aria-haspopup="true"' : ''} title="${escapeHtml(item.tip ?? '')}">
      <span class="menu-check">${check}</span><span class="menu-icon">${glyph}</span><span class="menu-label" ${item.face ? `style="font-family:'${escapeHtml(item.face)}'"` : ''}>${escapeHtml(item.label)}</span><span class="menu-key">${item.items ? icon('caretRight', 'icon tiny') : escapeHtml(item.key ? keyLabel(item.key) : '')}</span>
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
  // The name (and key) of the button under the pointer or with the keyboard.
  const caption = panel.querySelector('.menu-caption');
  if (caption) {
    const name = (event) => {
      const button = event.target.closest('.menu-tool');
      const item = button && itemAt(items, button.dataset.index);
      caption.firstElementChild.textContent = item?.label ?? '';
      caption.lastElementChild.textContent = item?.key ? keyLabel(item.key) : '';
    };
    // (Both: no focus event comes while the window itself has no focus.)
    panel.addEventListener('focusin', name);
    panel.addEventListener('pointerover', name);
  }
  let hoverTimer = 0;
  panel.addEventListener('pointerover', (event) => {
    const button = event.target.closest('.menu-item');
    if (!button || !panel.contains(button)) return;
    clearTimeout(hoverTimer);
    // (A size being typed is not left because the pointer moved.)
    if (!document.activeElement?.matches?.('.menu-size-value')) button.focus({ preventScroll: true });
    const item = itemAt(items, button.dataset.index);
    hoverTimer = setTimeout(() => {
      if (!current?.panels.includes(panel)) return; // (something was chosen meanwhile)
      closeDeeper(depth);
      if (item?.items && !button.disabled && !button.matches('.menu-tool, .menu-combo')) openSub(button, item, depth);
    }, item?.items ? 90 : 120);
  });
  panel.addEventListener('click', (event) => {
    const step = event.target.closest('.menu-step');
    if (step) { closeDeeper(depth); stepSize(panel, itemAt(items, step.dataset.index), Number(step.dataset.step)); return; }
    const button = event.target.closest('.menu-item');
    if (!button || button.disabled) return;
    const item = itemAt(items, button.dataset.index);
    if (item.items) { const again = button.classList.contains('open') && button.matches('.menu-combo'); closeDeeper(depth); if (!again) openSub(button, item, depth); return; }
    activate(item, panel);
  });
  const size = panel.querySelector('.menu-size-value');
  size?.addEventListener('focus', () => size.select());
  size?.addEventListener('change', () => { if (current?.panels.includes(panel)) setSize(panel, itemAt(items, size.dataset.index), size.value); });
  current.panels.push(panel);
  return panel;
}

function openSub(button, item, depth) {
  button.classList.add('open');
  const combo = button.matches('.menu-combo');
  const panel = openPanel(item.items, (combo && button.closest('.menu-size') || button).getBoundingClientRect(), depth + 1, !button.matches('.menu-tool, .menu-combo'));
  panel.owner = button;
  // A drop-down list: as wide as its field at least, scrolled to the current entry.
  if (combo) {
    const field = (button.closest('.menu-size') ?? button).getBoundingClientRect();
    panel.classList.add('menu-drop');
    panel.style.minWidth = `${Math.round(field.width)}px`;
    // Below its field, or above where there is more room: never over it.
    const below = window.innerHeight - field.bottom - 6; const above = field.top - 6;
    const up = below < Math.min(340, panel.scrollHeight + 2) && above > below;
    panel.style.maxHeight = `${Math.min(340, up ? above : below)}px`;
    panel.style.left = `${Math.max(4, Math.min(field.left, window.innerWidth - panel.offsetWidth - 4))}px`;
    panel.style.top = `${up ? field.top - 2 - panel.offsetHeight : field.bottom + 2}px`;
    const now = panel.querySelector('[aria-checked="true"]');
    if (now) panel.scrollTop = now.offsetTop - panel.clientHeight / 2;
  }
  return panel;
}

function closeDeeper(depth) {
  while (current && current.panels.length > depth + 1) {
    const panel = current.panels.pop();
    panel.owner?.classList.remove('open');
    panel.remove();
  }
}

/** `panel`: the one the item is in. A choice of a drop-down of the look rows shows in its field, and the menu stays. */
function activate(item, panel = null) {
  const owner = item.keep ? panel?.owner : null;
  if (owner) {
    const top = owner.closest('.popup-menu'); const field = itemAt(top.items, owner.dataset.index);
    closeDeeper(Number(top.dataset.depth));
    owner.focus({ preventScroll: true });
    if (field.kind === 'size') { setSize(top, field, item.label); return; }
    field.value = item.label;
    for (const x of field.items) if (x !== 'sep') x.checked = x === item;
    const shown = owner.querySelector('.menu-value'); shown.textContent = item.label;
    if (field.kind === 'font') shown.style.fontFamily = `"${item.label}"`;
    item.run?.();
    return;
  }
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
    if (item.look) return { look: serialize(item.look, `${path}.`, map) };
    map.set(path, item);
    return { path, label: item.label, icon: item.icon, flag: item.flag, key: item.key, checked: item.checked, disabled: item.disabled, danger: item.danger, first: item.first, tip: item.tip, kind: item.kind, value: item.value, less: item.less, more: item.more, pick: item.pick, face: item.face, keep: item.keep, items: item.items ? serialize(item.items, `${path}.`, map) : undefined };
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
    // The look rows: applied with the menu still open.
    if (type === 'keep') { remoteItems.get(seq)?.get(event.path)?.run?.(); return; }
    if (type === 'set') { remoteItems.get(seq)?.get(event.path)?.set?.(event.value); return; }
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
  const z = uiZoom();
  const screen = (r) => ({ left: r.left * z + origin.x, top: r.top * z + origin.y, right: r.right * z + origin.x, bottom: r.bottom * z + origin.y, width: r.width * z, height: r.height * z });
  // The menu-bar menus under the pointer switch the open menu (the menu window covers them).
  const bar = options.key ? [...document.querySelectorAll('[data-menu]')].map((el) => ({ key: el.dataset.menu, rect: screen(el.getBoundingClientRect()) })) : [];
  if (remote?.seq !== seq) return;
  const payload = { seq, owner: origin.label, items: serial, anchor: screen(rect), key: options.key ?? null, header: options.header ?? null, focus: options.focus !== false, side: Boolean(options.onSide), bar };
  native.openMenuWindow(origin.label, JSON.stringify(payload)).catch(() => finishRemote());
}

/** Whether menus here open in the menu window (the desktop app on Windows, not inside the menu window). */
export const menusInWindow = () => native.menuWindows && !globalThis.window?.__MYOMNIDOCS_VIEW__ && !globalThis.__MYOMNIDOCS_IN_PAGE__;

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
  // The size field: ↑ ↓ step, Enter sets the size and closes; the rest is typing.
  const typed = document.activeElement;
  if (typed?.matches?.('.menu-size-value') && event.key !== 'Escape' && event.key !== 'Tab') {
    const sized = itemAt(panel.items, typed.dataset.index);
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { stop(); stepSize(panel, sized, event.key === 'ArrowUp' ? 1 : -1); typed.select(); } else if (event.key === 'Enter') { stop(); setSize(panel, sized, typed.value); closeMenu(); } else event.stopPropagation();
    return;
  }
  if (event.key === 'Escape') { stop(); if (depth > 0) { const owner = panel.owner; closeDeeper(depth - 1); owner?.focus(); } else closeMenu(); return; }
  // In the strips ← → go along them, ↑ ↓ to the nearest button of the next row (and on into the list below).
  const strip = document.activeElement?.closest?.('.menu-tools, .menu-look');
  if (strip && panel.contains(strip) && event.key.startsWith('Arrow')) {
    stop();
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const all = buttons.filter((b) => b.matches('.menu-tool, .menu-combo'));
      all[(all.indexOf(document.activeElement) + (event.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length].focus();
      return;
    }
    const from = document.activeElement.getBoundingClientRect();
    const down = event.key === 'ArrowDown';
    const away = buttons.map((b) => ({ b, r: b.getBoundingClientRect() })).filter(({ r }) => (down ? r.top > from.top + 2 : r.top < from.top - 2))
      .sort((p, q) => (down ? 1 : -1) * (p.r.top - q.r.top) || Math.abs(p.r.left - from.left) - Math.abs(q.r.left - from.left));
    (away[0]?.b ?? (down ? buttons[0] : buttons[buttons.length - 1]))?.focus();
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
    if (item.items) { closeDeeper(depth); openSub(buttons[index], item, depth).querySelector('.menu-item:not(:disabled)')?.focus(); } else activate(item, panel);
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
export function showMenu(whole, anchor, options = {}) {
  // Long menus in submenus (the menu window gets them folded already).
  const items = globalThis.window?.__MYOMNIDOCS_VIEW__ === 'menu' ? whole : foldMenu(whole);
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
