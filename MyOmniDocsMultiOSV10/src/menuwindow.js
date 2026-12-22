// The menu window (Windows desktop): a transparent window over the work area of the owner's
// monitor, so a menu and its submenus can reach past the app's window. The owner sends the menu as
// data (ui/menu.js showRemote → open_menu_window); this page draws it with the same in-page menu
// code, shows the window, and answers the owner with menu-event: choose (the item's path), close,
// side (← → at the top level) or switch (the pointer went onto another menu-bar menu).
// A click anywhere outside the panels closes the menu; so does the window losing the keyboard.
import { showMenu, closeMenu } from './ui/menu.js';
import { applyFont, applyTheme, themeNow } from './themes.js';
import { applyUiZoom, uiZoom } from './uizoom.js';
import { loadSettings } from './domain/settings.js';
import * as native from './platform/native.js';

document.documentElement.classList.add('is-menu');
let menu = null; // the menu shown: { data, x, y }
let replacing = false;
let switched = '';

const send = (type, extra = {}) => (menu ? native.emitTo(menu.data.owner, 'menu-event', { seq: menu.data.seq, type, ...extra }).catch(() => {}) : null);
// Screen pixels → this page's (they differ by the interface size).
const local = (r) => { const z = uiZoom(); return { left: (r.left - menu.x) / z, right: (r.right - menu.x) / z, top: (r.top - menu.y) / z, bottom: (r.bottom - menu.y) / z, width: r.width / z, height: r.height / z }; };
const inside = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

function build(items) {
  return items.map((item) => (item === 'sep' ? 'sep' : item.bar ? { ...item, bar: build(item.bar) } : item.look ? { ...item, look: build(item.look) } : { ...item, items: item.items ? build(item.items) : undefined, set: (value) => send('set', { path: item.path, value }), run: item.items ? undefined : () => send(item.keep ? 'keep' : 'choose', { path: item.path }) }));
}

async function load() {
  const payload = await native.takeMenuPayload().catch(() => null);
  if (!payload) return;
  const settings = loadSettings(globalThis.localStorage);
  applyTheme(themeNow(settings));
  applyFont(settings);
  await applyUiZoom(settings.uiZoom);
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
