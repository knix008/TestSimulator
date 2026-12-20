// Search: operators by name, and rows of the menus at hand by the way to them.
import { allOps } from '../core/ops.js';
import { openDialog } from './dialogs.js';
import { h } from './dom.js';
import { nameOf, t } from './i18n.js';
import { icon } from './icons.js';

const MAX_ROWS = 12;
/** Every row of the given menu titles: [{ path: 'View ▸ Frame All', item }]. Menus that cannot be opened now are left out. */
export function menuRows(titles) {
  const out = [];
  const walk = (items, path, depth) => {
    let list = [];
    try { list = typeof items === 'function' ? items() : items ?? []; } catch { return; }
    for (const item of list) {
      if (!item || item.heading || item.disabled) continue;
      const here = [...path, item.label];
      if (item.items) { if (depth < 4) walk(item.items, here, depth + 1); } else if (item.onClick) out.push({ path: here.join(' ▸ '), item });
    }
  };
  for (const m of titles) walk(m.items, [m.label], 0);
  return out;
}
/** The menu titles in sight: the area under the pointer first, then the top bar. */
export function menusAtHand(app) {
  const seen = (root) => [...(root?.querySelectorAll('.menu-title') ?? [])].filter((x) => x._menu && !x.classList.contains('hdr-short')).map((x) => x._menu);
  const area = app.screens.holderOf(app.screens.active)?.root;
  return [...seen(area?.querySelector('.area-header')), ...seen(document.querySelector('.topbar'))];
}
export const findMenu = (app, name) => {
  const key = String(name).replace(/^[A-Z0-9]+_[MPT]+_/, '').replace(/_menu$/, '').toLowerCase();
  const area = app.screens.holderOf(app.screens.active)?.root;
  const all = [...(area?.querySelectorAll('.area-header .menu-title') ?? []), ...document.querySelectorAll('.topbar .menu-title')].filter((x) => x._menu);
  return all.find((x) => x.dataset.testid === name) ?? all.find((x) => x.dataset.testid?.split('-').at(-1) === key) ?? all.find((x) => x._menu.label.toLowerCase() === key) ?? null;
};

/** `what`: 'ALL', 'MENU' (what the menus hold) or 'OPERATOR'; `menu` searches that one only; `query` is there from the start. */
export function searchDialog(app, { what = 'ALL', menu = null, query = '' } = {}) {
  const input = h('input', { className: 'search-input', value: query, placeholder: what === 'MENU' ? t('Search the menus', '메뉴 검색') : t('Search for an operator', '연산자 이름으로 검색'), dataset: { testid: 'search-input' }, spellcheck: false });
  const list = h('div', { className: 'search-list', dataset: { testid: 'search-list' } });
  const rowsOfMenus = what === 'OPERATOR' ? [] : menuRows(menu ? [menu] : menusAtHand(app));
  const operators = what === 'MENU' || menu ? [] : allOps().filter((op) => !op.props.some((p) => p.hidden && p.def === '') && app.canRun(op.id));
  let selectedIndex = 0;
  let rows = [];
  const refill = () => {
    const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const fits = (s) => { const low = s.toLowerCase(); return words.every((w) => low.includes(w)); };
    const ops = operators.filter((op) => fits(`${op.en} ${op.ko} ${op.id}`)).map((op) => ({ name: nameOf(op), icon: op.icon ?? 'tool', small: op.key ?? op.id, testid: `search-${op.id}`, run: () => app.startOp?.(op.id) || app.op(op.id) }));
    // Rows that only run an operator are in the list of operators already.
    const fromMenus = words.length || what === 'MENU' || menu ? rowsOfMenus.filter((r) => (what !== 'ALL' || !r.item.op) && fits(r.path)).map((r) => ({ name: r.path, icon: r.item.icon ?? 'right', small: r.item.shortcut ?? '', testid: `search-menu-${r.item.testid ?? r.item.op ?? r.item.label}`, run: r.item.onClick })) : [];
    const some = what === 'ALL' && fromMenus.length ? Math.max(MAX_ROWS - fromMenus.length, 8) : MAX_ROWS;
    rows = [...ops.slice(0, some), ...fromMenus].slice(0, MAX_ROWS);
    selectedIndex = Math.min(selectedIndex, Math.max(0, rows.length - 1));
    list.replaceChildren(...rows.map((r, i) => h('button', { type: 'button', className: `search-row${i === selectedIndex ? ' on' : ''}`, dataset: { testid: r.testid }, onClick: () => runIt(r) }, icon(r.icon, 14), h('span', { className: 'search-name' }, r.name), h('small', null, r.small))));
  };
  const runIt = (r) => { opened.then((d) => d?.close()); r.run(); };
  input.addEventListener('input', () => { selectedIndex = 0; refill(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown') { selectedIndex = Math.min(rows.length - 1, selectedIndex + 1); refill(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { selectedIndex = Math.max(0, selectedIndex - 1); refill(); e.preventDefault(); }
    if (e.key === 'Enter' && rows[selectedIndex]) runIt(rows[selectedIndex]);
    if (e.key === 'Escape') opened.then((d) => d?.close());
  });
  refill();
  const opened = openDialog({ id: 'search', title: menu ? menu.label : what === 'MENU' ? t('Search the Menus', '메뉴 검색') : t('Search', '검색'), icon: 'search', width: 480, height: 420, body: [input, list] });
  opened.then(() => input.focus());
  return opened;
}
