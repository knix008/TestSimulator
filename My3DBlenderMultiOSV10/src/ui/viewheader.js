// The 3D view's header where there is little room: first its menus go into one, then the buttons that a menu can stand for.
import { h } from './dom.js';
import { fitHeader } from './headerfit.js';
import { t } from './i18n.js';
import { menuTitle } from './menus.js';

const ICONS = { 'menu-view': 'eye', 'menu-select': 'tool-select', 'menu-add': 'add', 'menu-object': 'object' };
const EXTRA = ['orientation', 'pivot-button', 'snap-target', 'knife-tool', 'proportional-toggle', 'falloff-menu', 'xray'];
const widths = new WeakMap();

/** Puts the menus of a freshly built row together and fits them. `more()`: rows that stand for the EXTRA buttons once those are gone. */
export function foldHeader(hdr, row, more) {
  const titles = [...row.querySelectorAll('.menu-title')];
  if (titles.length) {
    const short = menuTitle(t('Menu', '메뉴'), () => [...titles.map((x) => ({ label: x._menu.label, icon: ICONS[x.dataset.testid] ?? 'object', testid: `short-${x.dataset.testid}`, items: typeof x._menu.items === 'function' ? x._menu.items() : x._menu.items })), ...(hdr.classList.contains('tighter') ? [null, ...more()] : [])], 'menu-view-all');
    short.classList.add('hdr-short');
    const group = h('span', { className: 'hdr-menus' });
    titles[0].before(short, group);
    group.append(...titles);
  }
  for (const id of EXTRA) { const b = row.querySelector(`[data-testid="${id}"]`); if (b) b.dataset.extra = ''; }
  // The snap switch and the grid's go last of all: both are rows of the menus too.
  for (const b of row.querySelectorAll(':scope > .hdr-btn:not([data-extra])')) b.dataset.last = '';
  const fit = () => fitHeader(hdr);
  fit();
  if (widths.get(hdr)?.row === row) { widths.get(hdr).fit = fit; return; }
  const held = { row, fit };
  widths.set(hdr, held);
  const w = new ResizeObserver(() => { if (!row.isConnected) { w.disconnect(); return; } held.fit(); });
  w.observe(hdr);
}
