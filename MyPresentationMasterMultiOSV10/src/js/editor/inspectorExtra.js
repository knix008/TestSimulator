// Task pane additions (package start): whatever is selected shows its properties at once.
// * Selecting anything switches the task pane to Format and opens it if it was collapsed.
// * Nothing selected: the slide's properties (layout, background, transition, hidden,
//   speaker notes summary).
// * Every object: flip, lock and hidden as check boxes; several selected = all change.
// * Types the inspector has no own section for (new types from other packages): fill / line
//   when the object has them, plus a generic section of its simple fields (numbers, text,
//   switches, colours, choices), so every property can be changed — undoable, like the rest.
import { store } from '../core/store.js';
import { t, L } from '../core/i18n.js';
import { LAYOUTS } from '../core/model.js';
import { TRANSITIONS } from '../show/effects.js';
import { h, section, row, numField, select, check, ibtn, colorButton } from './controls.js';
import * as ops from './ops.js';
import { hintsToTips } from './paneTips.js';

/** Types the inspector shows with its own sections. */
export const KNOWN_TYPES = new Set(['shape', 'text', 'line', 'image', 'table', 'chart', 'media', 'freeform', 'icon', 'group']);
/** Fields every element has (shown in Arrange / Effects / Link), never in the generic section. */
const COMMON = new Set(['id', 'type', 'name', 'x', 'y', 'w', 'h', 'rot', 'flipH', 'flipV', 'opacity', 'locked', 'hidden', 'placeholder', 'link', 'shadow', 'reflection', 'fill', 'line', 'text', 'keepRatio', 'children', 'media']);

/** Shows the Format tab (and the panel) when something gets selected. */
export function autoShowProperties(ui, currentTab) {
  if (!store.doc || !store.selection.length) return;
  if (ui.homeOpen) return;
  const keep = currentTab === 'format' || currentTab === 'animate' || currentTab === 'review';   // review: package proof panes select objects themselves
  if (keep && ui.panelOpen('right')) return;
  ui.showInspector(keep ? currentTab : 'format');
}

/** With nothing selected: the current slide's properties. */
export function slidePropsPart(backgroundSection) {
  const s = store.slide;
  if (!s) return [];
  const out = [];
  if (!s.isMaster) {
    const sec = section(t('ip.slideProps'), 'slide',
      row(t('ip.layout'), select(LAYOUTS.map((l) => ({ value: l.id, label: L(l) })), s.layout, (v) => ops.setLayout(v, [s.id]))),
      row(t('ip.transition'), select(TRANSITIONS.map((fx) => ({ value: fx, label: t(`fx.${fx}`) })), s.transition?.effect || 'none', (v) => ops.setSlideProp((x) => { x.transition.effect = v; }, t('i.transition'), [s.id]))),
      row(t('i.duration'), numField(s.transition?.duration ?? 0.7, { min: 0.1, max: 10, step: 0.1, decimals: 1, unit: 's', onChange: (v) => ops.setSlideProp((x) => { x.transition.duration = v; }, t('i.duration'), [s.id]) })),
      row('', check(t('i.hiddenSlide'), !!s.hidden, () => ops.toggleHidden([s.id]))),
      row('', check(t('i.hideMaster'), !!s.hideMaster, (v) => ops.setSlideProp((x) => { x.hideMaster = v; }, t('i.hideMaster'), [s.id]))),
    );
    out.push(sec);
  }
  if (backgroundSection) out.push(backgroundSection(s));
  if (!s.isMaster) {
    const notes = (s.notes || '').trim();
    const words = notes ? notes.split(/\s+/).length : 0;
    out.push(section(t('ip.notes'), 'notes',
      h('div', { class: 'ip-notes', style: 'font-size:12px;color:var(--text-secondary);white-space:pre-wrap;max-height:84px;overflow:hidden;margin-bottom:6px', text: notes.length > 220 ? `${notes.slice(0, 220)}…` : notes, hidden: !notes }),
      h('div', { class: 'ibtn-row' }, ibtn('notes', t('ip.editNotes'), () => import('./ui.js').then(({ ui }) => { ui.setBottomTab('notes'); setTimeout(() => document.getElementById('notes-editor')?.focus(), 30); })),
        h('span', { class: 'dlg-hint ip-count', style: 'margin-left:auto', text: t('ip.words', { n: words }) })),
    ));
  }
  return out;
}

/** Above the sections when several objects are selected. */
export function multiHint(els) {
  if (els.length < 2) return null;
  return h('div', { class: 'dlg-hint ip-multi', style: 'padding:6px 10px', text: t('ip.selectedShort', { n: els.length }), title: t('ip.selected', { n: els.length }) });
}

/** Flip, lock and hidden for every object (all selected ones change). */
export function objectStateSection(els) {
  const all = (k) => els.every((x) => !!x[k]);
  const set = (k, label) => (v) => ops.updateSel(label, (x) => { x[k] = v; });
  return section(t('ip.object'), 'lock',
    h('div', { class: 'insp-grid2' },
      check(t('ip.flipH'), all('flipH'), set('flipH', t('ip.flipH'))),
      check(t('ip.flipV'), all('flipV'), set('flipV', t('ip.flipV'))),
      check(t('ip.locked'), all('locked'), set('locked', t('ip.locked'))),
      check(t('ip.hidden'), all('hidden'), set('hidden', t('ip.hidden')))),
  );
}

/** Sections for types the inspector has no own section for. `fns` = the inspector's fill / line builders. */
export function typeParts(els, { fillSection, lineSection, shown = [] } = {}) {
  const unknown = els.filter((x) => !KNOWN_TYPES.has(x.type));
  if (!unknown.length) return [];
  // another package already gave this type its own sections (more than the Name box): leave it to them
  if (shown.filter(Boolean).length > (els.length === 1 ? 1 : 0)) return [];
  const e = unknown[0];
  const out = [];
  if (fillSection && e.fill && typeof e.fill === 'object') out.push(fillSection(e));
  if (lineSection && e.line && typeof e.line === 'object') out.push(lineSection(e));
  const g = genericSection(e, unknown);
  if (g) out.push(g);
  return out;
}

const COLOR_RE = /^(#[0-9a-f]{3,8}|theme:\w+)$/i;
const label = (k) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

/** Every simple field of `e` (and nested one-level objects) as an editable row. */
export function genericSection(e, same = [e]) {
  const ids = new Set(same.filter((x) => x.type === e.type).map((x) => x.id));
  const U = (lab, fn) => ops.updateSel(lab, (x) => { if (ids.has(x.id)) fn(x); });
  const rows = [];
  const add = (path, v) => {
    const key = path.join('.');
    const get = (x) => path.slice(0, -1).reduce((o, k) => (o ? o[k] : undefined), x);
    const put = (val) => (x) => { const o = get(x); if (o) o[path.at(-1)] = val; };
    const name = label(path.at(-1));
    if (typeof v === 'boolean') rows.push(row('', check(name, v, (val) => U(name, put(val)))));
    else if (typeof v === 'number') rows.push(row(name, numField(v, { step: Number.isInteger(v) ? 1 : 0.1, decimals: Number.isInteger(v) ? 0 : 2, onChange: (val) => U(name, put(val)) })));
    else if (typeof v === 'string' && COLOR_RE.test(v)) rows.push(row(name, colorButton(v, (val) => U(name, put(val || v)), { allowNone: false })));
    else if (typeof v === 'string') {
      const inp = h('input', { type: 'text', value: v, 'data-field': key });
      inp.addEventListener('change', () => U(name, put(inp.value)));
      inp.addEventListener('keydown', (ev) => ev.stopPropagation());
      rows.push(row(name, inp));
    }
  };
  for (const [k, v] of Object.entries(e)) {
    if (COMMON.has(k) || v == null) continue;
    if (typeof v === 'object' && !Array.isArray(v)) { for (const [k2, v2] of Object.entries(v)) if (v2 != null && typeof v2 !== 'object') add([k, k2], v2); }
    else if (typeof v !== 'object') add([k], v);
  }
  if (!rows.length) return null;
  return section(t('ip.props', { type: label(e.type) }), 'settings', ...rows);
}


// ── Task Pane alignment: button rows become even grids (pane.css) ──
/** Picks each button row's column count so its rows come out even (no lone last button). */
export function tidyPane(root = document.getElementById('inspector')) {
  if (!root) return;
  hintsToTips(root);
  // check boxes whose text is a bare text node: put it in a span so it can end in … (tooltip = full text)
  for (const lab of root.querySelectorAll('label.dlg-check, .dlg-check')) {
    for (const n of [...lab.childNodes]) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const sp = document.createElement('span');
      sp.className = 'dlg-check-text';
      sp.textContent = n.textContent;
      n.replaceWith(sp);
    }
    if (!lab.title) lab.title = lab.textContent.trim();
  }
  const cut = (el) => el && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 0.5;
  const label = (b) => b.querySelector(':scope > span') || b;
  // button rows: even rows, and never so many columns that a label is cut
  for (const rowEl of root.querySelectorAll('.ibtn-row')) {
    rowEl.classList.remove('wrap-text');
    const kids = [...rowEl.children].filter((k) => k.getClientRects().length);
    const n = kids.length;
    if (!n) continue;
    const W = rowEl.clientWidth || root.clientWidth;
    const min = Math.max(28, ...kids.map((k) => { const txt = k.querySelector('span')?.textContent.trim() || (k.matches('.ibtn') ? '' : k.textContent.trim()); return txt ? Math.min(150, 30 + txt.length * 8) : 28; }));
    const maxCols = Math.max(1, Math.min(n, Math.floor((W + 4) / (min + 4))));
    const even = (c) => Math.ceil(n / Math.ceil(n / c));
    let cols = even(maxCols);
    for (;;) {
      rowEl.style.setProperty('--cols', String(cols));
      const buttons = kids.filter((k) => k.matches('button, .ibtn'));
      if (!buttons.some((b) => cut(label(b))) || cols === 1) break;
      cols = even(cols - 1);
    }
    if (kids.some((b) => cut(label(b)))) rowEl.classList.add('wrap-text');   // one per row and still too long: wrap the words
  }
  // segmented buttons: one row if every label fits, else a balanced grid of equal cells
  for (const seg of root.querySelectorAll('.seg')) {
    seg.classList.remove('seg-wrap', 'wrap-text');
    seg.style.removeProperty('--cols');
    const btns = [...seg.children].filter((b) => b.getClientRects().length);
    const n = btns.length;
    if (n < 2 || !btns.some(cut)) continue;
    const need = Math.max(...btns.map((b) => b.scrollWidth));
    const W = seg.clientWidth;
    let cols = 1;
    for (let r = 2; r <= n; r++) { const c = Math.ceil(n / r); if ((W - (c - 1)) / c >= need) { cols = c; break; } }
    seg.classList.add('seg-wrap');
    seg.style.setProperty('--cols', String(cols));
    if (btns.some(cut)) seg.classList.add('wrap-text');
  }
  // colour wells: the value as tooltip (the name may be hidden or cut)
  for (const cb of root.querySelectorAll('.color-btn')) { const v = cb.querySelector('.cname')?.textContent.trim(); if (v && cb.title !== v) cb.title = v; }
  // single buttons (not in a row) whose label is cut: let the words wrap
  for (const b of root.querySelectorAll('.ibtn')) {
    b.classList.remove('wrap-text');
    if (!b.closest('.ibtn-row') && cut(label(b))) b.classList.add('wrap-text');
  }
}

/** Task Pane tab strip: if the tabs don't all fit, the tabs that are not selected show just their
 *  icon (full name in the tooltip), so no tab is ever shown cut off. */
export function tidyTabs(list = document.getElementById('right-tabs')) {
  if (!list) return;
  const tabs = [...list.querySelectorAll('.panel-tab')];
  for (const tb of tabs) if (!tb.title) tb.title = tb.textContent.trim();
  list.classList.remove('compact');
  const over = list.scrollWidth > list.clientWidth + 1;
  list.classList.toggle('compact', over);
  fitWholeTabs(list, tabs);
}
/** Still too many: show only the whole tabs that fit around the selected one; the others step
 *  out of the row (still reachable with < >, which select the next tab and move the window). */
function fitWholeTabs(list, tabs) {
  for (const tb of tabs) tb.classList.remove('ts-off');
  if (list.scrollWidth <= list.clientWidth + 1) return;
  const avail = list.clientWidth;
  const w = tabs.map((tb) => tb.offsetWidth);
  const act = Math.max(0, tabs.findIndex((tb) => tb.classList.contains('active')));
  let start = act, end = act + 1, sum = w[act];
  while (end < tabs.length && sum + w[end] <= avail) sum += w[end++];
  while (start > 0 && sum + w[start - 1] <= avail) sum += w[--start];
  const apply = () => { tabs.forEach((tb, i) => tb.classList.toggle('ts-off', i < start || i >= end)); list.scrollLeft = 0; };
  apply();
  // gaps and borders between tabs: check the real edges and drop a tab away from the selected one if needed
  const right = () => list.getBoundingClientRect().right;
  for (let guard = 0; guard < tabs.length && end - start > 1 && tabs[end - 1].getBoundingClientRect().right > right() + 0.5; guard++) {
    if (end - 1 > act) end--; else start++;
    apply();
  }
}
let tidyWired = false;
/** Keeps the pane tidy whatever rebuilds it (any package) and whenever it changes width. */
export function initPaneTidy() {
  const root = document.getElementById('inspector');
  if (!root || tidyWired) return;
  tidyWired = true;
  const tabs = document.getElementById('right-tabs');
  let queued = false;
  let mo, to;
  const run = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      tidyPane(root); tidyTabs(tabs);
      mo?.takeRecords(); to?.takeRecords();   // our own changes must not start another round
    });
  };
  mo = new MutationObserver(run);
  mo.observe(root, { childList: true, subtree: true });
  if (tabs) { to = new MutationObserver(run); to.observe(tabs, { attributes: true, subtree: true, attributeFilter: ['class'], childList: true }); }
  if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(run); ro.observe(root); if (tabs) ro.observe(tabs); }
  run();
}
