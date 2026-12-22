// The menu window (Windows desktop): a transparent window over the work area of the owner's
// monitor, so a menu and its submenus can reach past the app's window. The owner sends the menu as
// data (ui/menu.js showRemote → open_menu_window); this page draws it with the same in-page menu
// code, shows the window, and answers the owner with menu-event: choose (the item's path), close,
// side (← → at the top level) or switch (the pointer went onto another menu-bar menu).
// A click anywhere outside the panels closes the menu; so does the window losing the keyboard.
import { showMenu, closeMenu } from './ui/menu.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';
import { loadSettings } from './domain/settings.js';
import * as native from './platform/native.js';

document.documentElement.classList.add('is-menu');
let menu = null; // the menu shown: { data, x, y }
let replacing = false;
let switched = '';

const send = (type, extra = {}) => (menu ? native.emitTo(menu.data.owner, 'menu-event', { seq: menu.data.seq, type, ...extra }).catch(() => {}) : null);
const local = (r) => ({ left: r.left - menu.x, right: r.right - menu.x, top: r.top - menu.y, bottom: r.bottom - menu.y, width: r.width, height: r.height });
const inside = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

function build(items) {
  const choose = (path) => () => send('choose', { path });
  const tool = (one) => (one === 'sep' ? 'sep' : { ...one, run: choose(one.path) });
  return items.map((item) => (item === 'sep' ? 'sep' : item.tools ? { tools: item.tools.map(tool) } : { ...item, items: item.items ? build(item.items) : undefined, run: item.items ? undefined : choose(item.path) }));
}

async function load() {
  const payload = await native.takeMenuPayload().catch(() => null);
  if (!payload) return;
  const settings = loadSettings(globalThis.localStorage);
  applyTheme(resolveTheme(settings.theme, Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches), settings.customTheme));
  applyFont(settings);
  menu = { data: JSON.parse(payload.json), x: payload.x, y: payload.y };
  switched = '';
  const { data } = menu;
  replacing = true;
  const panel = showMenu(build(data.items), local(data.anchor), {
    key: data.key,
    header: data.header,
    focus: data.focus,
    onSide: data.side ? (dir) => send('side', { dir }) : undefined,
    onClose: () => {
      if (replacing) return;
      native.hideMenuWindow();
      send('close');
    },
  });
  replacing = false;
  await native.showMenuWindow();
  // Shown and focused now: the keyboard goes to the first item.
  if (data.focus) panel?.querySelector('.menu-item:not(:disabled)')?.focus({ preventScroll: true });
}

// The menu-bar menus lie under this window while it is open: the pointer on another one switches
// to it, a press on the open one closes the menu.
const barAt = (event) => menu?.data.bar.find((b) => inside(local(b.rect), event.clientX, event.clientY)) ?? null;
globalThis.addEventListener('pointermove', (event) => {
  const bar = barAt(event);
  if (bar && bar.key !== menu.data.key && bar.key !== switched) { switched = bar.key; send('switch', { key: bar.key }); }
}, true);
globalThis.addEventListener('pointerdown', (event) => {
  const bar = barAt(event);
  if (!bar) return;
  event.preventDefault();
  event.stopPropagation();
  if (bar.key === menu.data.key) closeMenu();
  else send('switch', { key: bar.key });
}, true);
// The right button outside a panel: close, as a left click does.
globalThis.addEventListener('contextmenu', (event) => { event.preventDefault(); if (!event.target.closest?.('.menu-layer')) closeMenu(); });

native.listenHere('menu-open', () => load());
load();
