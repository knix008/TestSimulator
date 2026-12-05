// Menu bar that never clips (package start; user rule: nothing in the menu / tool bars is cut).
// As the window narrows: 1. the document name shrinks (ellipsis, CSS), 2. the menus wrap onto
// more rows and the bar grows taller — every menu keeps its label (user rule 2026-12-03: labels
// always shown, several rows are fine). Brand, Home, panel toggles and window buttons always stay.
// Alt+letter opens any menu. (The older "»" overflow menu is kept for openMenuById but unused.)
import { t, getLang, onLang } from '../core/i18n.js';
import { STRINGS } from '../core/strings.js';
import { icon } from './uiIcons.js';

const $ = (id) => document.getElementById(id);
const MORE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7l5 5-5 5M13 7l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const TITLE_MIN = 24;   // px kept for the document name ("…")
let defsFn = null;
let allDefsFn = null;   // every menu, also those under menu bar › Advanced (Alt letters reach them too)
let mnemonics = new Map();   // letter → menu id

/** Alt letters: the first letter of each menu's English name that is still free. */
export function assignMnemonics(defs) {
  const used = new Map();
  for (const m of defs) {
    const en = (STRINGS[m.label]?.[1] || m.id).replace(/[^A-Za-z]/g, '').toUpperCase();
    const ch = [...en].find((c) => !used.has(c)) || [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((c) => !used.has(c));
    used.set(ch, m.id);
  }
  return used;
}

function menuButtons() { return [...$('menubar-menus').querySelectorAll(':scope > .menubar-btn:not(#menubar-more)')]; }

function moreButton() {
  let b = document.querySelector('#menubar-more');
  if (b) return b;
  b = document.createElement('button');
  b.type = 'button';
  b.id = 'menubar-more';
  b.className = 'menubar-btn menubar-more';
  b.setAttribute('aria-haspopup', 'menu');
  b.innerHTML = `<span class="mb-ico">${MORE_SVG}</span>`;
  b.addEventListener('mousedown', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (b.classList.contains('is-open')) { window.ContextMenu?.hide(); return; }
    openMore();
  });
  b.addEventListener('click', (e) => e.stopPropagation());
  $('menubar-menus').appendChild(b);
  return b;
}

function defsById() { return new Map((defsFn?.() || []).map((m) => [m.id, m])); }

function openMore(focusId = null) {
  const b = moreButton();
  const defs = defsById();
  const hidden = menuButtons().filter((x) => x.classList.contains('mb-overflow')).map((x) => x.id.replace(/^menubar-/, ''));
  const r = b.getBoundingClientRect();
  b.classList.add('is-open');
  const onHide = () => b.classList.remove('is-open');
  if (focusId && defs.get(focusId)) { window.ContextMenu?.show(r.left, r.bottom + 2, defs.get(focusId).items(), { onHide }); return; }
  const items = hidden.map((id) => defs.get(id)).filter(Boolean).map((m) => ({ label: t(m.label), icon: icon(m.icon), submenu: () => m.items() }));
  window.ContextMenu?.show(r.left, r.bottom + 2, items, { onHide });
}

const TITLE_KEEP = 100;   // px the document name keeps at the window minimum (ellipsis below; window as small as possible)
/** Width the menu bar needs on ONE row with every menu label and the full search box (for the window minimum:
 *  at the smallest window nothing in the menu bar changes — user rule 2026-12-05: tool bars two rows, menu bar one). */
export function menubarMinWidth() {
  const bar = $('menubar'), box = $('menubar-menus');
  if (!bar || !box) return 0;
  // measured as laid out at full width (the current window may have folded it)
  const search = $('cmd-search');
  const keep = { compact: search?.classList.contains('cs-compact'), hidden: search?.classList.contains('cs-hidden'), wrap: box.classList.contains('mb-wrap'), multi: bar.classList.contains('mb-multi'), w: box.style.width };
  search?.classList.remove('cs-compact', 'cs-hidden');
  box.classList.remove('mb-wrap'); bar.classList.remove('mb-multi'); box.style.width = '';
  let fixed = 0;
  for (const c of bar.children) {
    if (c === box || c.id === 'titlebar-file' || !c.getClientRects().length) continue;
    const s = getComputedStyle(c);
    fixed += c.getBoundingClientRect().width + parseFloat(s.marginLeft) + parseFloat(s.marginRight);
  }
  const bs = getComputedStyle(box);
  const menus = box.scrollWidth + parseFloat(bs.marginLeft) + parseFloat(bs.marginRight);
  const cs = getComputedStyle(bar);
  const gaps = (parseFloat(cs.columnGap) || 0) * Math.max(0, [...bar.children].filter((c) => c.getClientRects().length).length - 1);
  const need = fixed + menus + gaps + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) + TITLE_KEEP + 4;
  if (keep.compact) search.classList.add('cs-compact');
  if (keep.hidden) search.classList.add('cs-hidden');
  if (keep.wrap) box.classList.add('mb-wrap');
  if (keep.multi) bar.classList.add('mb-multi');
  box.style.width = keep.w;
  return Math.ceil(need);
}

/** Lays the menus out for the current width. */
export function fitMenubar() {
  const bar = $('menubar'), box = $('menubar-menus');
  if (!bar || !box) return;
  const btns = menuButtons();
  if (!btns.length) return;
  const more = moreButton();
  const defs = defsById();
  for (const b of btns) {
    b.classList.remove('mb-icon-only', 'mb-overflow');
    const id = b.id.replace(/^menubar-/, '');
    const m = defs.get(id);
    const key = [...mnemonics].find(([, v]) => v === id)?.[0];
    if (m) b.title = `${t(m.label)}${key ? ` (Alt+${key})` : ''}`;
  }
  more.hidden = true;
  more.title = getLang() === 'ko' ? '나머지 메뉴' : 'More menus';
  // room for the menus = bar − everything else − a little for the document name
  const cs = getComputedStyle(bar);
  const roomNow = () => {
    let other = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + TITLE_MIN;
    for (const c of bar.children) if (c !== box && c.id !== 'titlebar-file' && c.getClientRects().length) other += c.getBoundingClientRect().width + 1;
    return bar.clientWidth - other;
  };
  // the command search box gives way first: only its magnifier stays when the menus need the room
  const search = $('cmd-search');
  search?.classList.remove('cs-compact', 'cs-hidden');
  box.classList.remove('mb-wrap');
  box.style.width = '';
  let room = roomNow();
  if (search && box.scrollWidth > room - 2) { search.classList.add('cs-compact'); room = roomNow(); }
  // still short: the box goes (Alt+Q and Edit › Search Commands still open it)
  if (search && box.scrollWidth > room - 2) { search.classList.add('cs-hidden'); room = roomNow(); }
  const fits = () => box.scrollWidth <= room - 2;   // sub-pixel widths: keep 2 px spare
  // one row when it fits; otherwise the menus wrap inside the room they have (labels stay)
  box.classList.remove('mb-wrap');
  bar.classList.remove('mb-multi');
  box.style.width = '';
  if (!fits()) {
    box.classList.add('mb-wrap');
    bar.classList.add('mb-multi');
    box.style.width = `${Math.max(0, Math.floor(room - 2))}px`;
  }
  box.dataset.rows = String(new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top))).size);
  box.dataset.fit = `${btns.filter((b) => !b.classList.contains('mb-icon-only')).length}/${btns.filter((b) => !b.classList.contains('mb-overflow')).length}/${btns.length}`;
}

let wired = false;
/** Starts the fitting (after buildMenubar) and the Alt+letter keys. */
export function initMenubarFit(menubarDefs, allMenuDefs = menubarDefs) {
  defsFn = menubarDefs;
  allDefsFn = allMenuDefs;
  mnemonics = assignMnemonics([...allMenuDefs(), ...menubarDefs().filter((m) => !allMenuDefs().some((x) => x.id === m.id))]);
  fitMenubar();
  if (wired) return;
  wired = true;
  let queued = false;
  const run = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; fitMenubar(); }); };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(run).observe($('menubar'));
  new MutationObserver(run).observe($('menubar'), { childList: true, subtree: false });
  new MutationObserver(run).observe($('menubar-menus'), { childList: true });
  window.addEventListener('resize', run);
  // the window minimum follows the toolbar when packages add or remove toolbar items
  let minQ = null;
  const tb = document.getElementById('toolbar');
  const refitMin = () => { clearTimeout(minQ); minQ = setTimeout(() => import('./ui.js').then(({ ui }) => ui.fitWindowMin()), 150); };
  if (tb) new MutationObserver(refitMin).observe(tb, { childList: true, subtree: true });
  new MutationObserver(refitMin).observe($('menubar-menus'), { childList: true });   // menus added or taken away
  onLang(() => setTimeout(refitMin, 50));   // the labels of another language have other widths
  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !/^Key[A-Z]$/.test(e.code)) return;
    const id = mnemonics.get(e.code.slice(3));
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    openMenuById(id);
  }, true);
}

/** Opens a menu bar menu, wherever it is (on the bar or inside "»"). */
export function openMenuById(id) {
  const btn = $(`menubar-${id}`);
  if (!btn) {
    // a menu gathered under Advanced: opens right below the Advanced button
    const m = (allDefsFn?.() || []).find((x) => x.id === id);
    const adv = $('menubar-advanced');
    if (!m || !adv) return false;
    const r = adv.getBoundingClientRect();
    adv.classList.add('is-open');
    window.ContextMenu?.show(r.left, r.bottom + 2, m.items(), { onHide: () => adv.classList.remove('is-open') });
    return true;
  }
  if (btn.classList.contains('mb-overflow')) { openMore(id); return true; }
  btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  return true;
}
export const menuMnemonics = () => new Map(mnemonics);
