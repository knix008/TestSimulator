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
import { masterOf, layoutName } from '../core/masters.js';   // package master
import { getLang } from '../core/i18n.js';   // package master

/** Types the inspector shows with its own sections. */
export const KNOWN_TYPES = new Set(['shape', 'text', 'line', 'image', 'table', 'chart', 'media', 'freeform', 'icon', 'group', 'worksheet']);   // worksheet: package tables
/** Fields every element has (shown in Arrange / Effects / Link), never in the generic section. */
const COMMON = new Set(['id', 'type', 'name', 'x', 'y', 'w', 'h', 'rot', 'flipH', 'flipV', 'opacity', 'locked', 'hidden', 'placeholder', 'link', 'shadow', 'reflection', 'fill', 'line', 'text', 'keepRatio', 'children', 'media']);

/** Shows the Format tab (and the panel) when something gets selected. */
export function autoShowProperties(ui, currentTab) {
  if (!store.doc || !store.selection.length) return;
  if (ui.homeOpen) return;
  const keep = currentTab === 'format' || currentTab === 'animate' || currentTab === 'review'   // review: package proof panes select objects themselves
    || ['saText', 'styles', 'reuse'].includes(currentTab);   // package textmore panes work on the selection themselves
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
      row(t('ip.layout'), store.doc.masters ? select(masterOf(store.doc, s).layouts.map((l) => ({ value: l.id, label: layoutName(l, getLang()) })), s.layout, (v) => ops.setLayout(v, [s.id], s.master))   // package master
        : select(LAYOUTS.map((l) => ({ value: l.id, label: L(l) })), s.layout, (v) => ops.setLayout(v, [s.id]))),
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
  // a row label that only repeats its section heading (Fill › Fill, Line › Line): not shown — the
  // control stays in the control column, so the rows still line up
  for (const sec of root.querySelectorAll('.insp-sec')) {
    const head = sec.querySelector(':scope > h4')?.textContent.trim();
    for (const row of sec.querySelectorAll(':scope > .insp-row')) {
      const lab = row.querySelector(':scope > label');
      row.classList.toggle('same-as-head', !!head && lab?.textContent.trim() === head);
    }
  }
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
  // Buttons: icon + label left-aligned on ONE line (pane.css). A row of buttons drops columns,
  // down to one per row, until every label fits; a label that still can't fit a full-width
  // button ends in … with the whole text as tooltip (last resort — listed in window.__paneCut).
  const cut = (el) => el && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 0.5;
  const label = (b) => b.querySelector(':scope > span:not(.tab-ico):not(:empty)') || b;
  const isCut = (b) => cut(label(b)) || cut(b);
  // the label = text outside icons; a button's natural width = icon + label + padding
  const labelText = (b) => [...b.querySelectorAll('*'), b].flatMap((e) => [...e.childNodes]).filter((n) => n.nodeType === 3 && !n.parentElement.closest('svg')).map((n) => n.textContent).join('').trim();
  const natural = (b) => { const txt = labelText(b); const sp = label(b); const tw = txt ? (sp !== b ? sp.scrollWidth : txt.length * 8) : 0; return txt ? Math.max(26, tw + (b.querySelector('svg') ? 20 : 0) + 16) : 28; };
  // buttons with a real label (not − / +, not a lone B / I glyph) are laid out icon + label, left
  for (const b of root.querySelectorAll('button, .ibtn')) {
    if (b.closest('.num-field') || b.matches('.color-btn, .tabstrip-btn')) continue;
    b.classList.toggle('has-label', labelText(b).length >= 2);
  }
  const groups = new Set(root.querySelectorAll('.ibtn-row'));
  for (const g of root.querySelectorAll('*')) {
    if (groups.has(g) || g.matches('.seg, .effect-grid, .trans-grid, .layout-grid, .style-swatches, .theme-cards') || !g.getClientRects().length) continue;
    const kids = [...g.children].filter((k) => k.getClientRects().length);
    if (kids.length >= 2 && getComputedStyle(g).display.includes('grid') && kids.every((k) => k.matches('button, .ibtn')) && kids.some((k) => k.textContent.trim())) groups.add(g);
  }
  for (const rowEl of groups) {
    const kids = [...rowEl.children].filter((k) => k.getClientRects().length);
    const n = kids.length;
    if (!n) continue;
    const isRow = rowEl.classList.contains('ibtn-row');
    const setCols = (c) => { if (isRow) rowEl.style.setProperty('--cols', String(c)); else rowEl.style.gridTemplateColumns = `repeat(${c}, minmax(0, 1fr))`; };
    const W = rowEl.clientWidth || root.clientWidth;
    const min = Math.max(28, ...kids.map(natural));
    const even = (c) => Math.ceil(n / Math.ceil(n / c));
    let cols = isRow ? even(Math.max(1, Math.min(n, Math.floor((W + 4) / (min + 4))))) : Math.max(1, getComputedStyle(rowEl).gridTemplateColumns.split(' ').length);
    for (;;) {
      setCols(cols);
      if (!kids.some((b) => b.matches('button, .ibtn') && isCut(b)) || cols === 1) break;
      cols = even(cols - 1);
    }
  }
  // galleries (layouts, effects, transitions, 3D views): fewer, wider cells until the names fit — at least 2 a row
  for (const g of root.querySelectorAll('*')) {
    const kids = [...g.children].filter((k) => k.getClientRects().length && k.matches('.effect-item, .layout-item'));
    if (kids.length < 3 || !getComputedStyle(g).display.includes('grid')) continue;
    // animation / transition tiles stay four a row (user rule, 2026-12-03): the full name is the tooltip
    if (g.matches('.fx-grid, .trans-grid')) { g.style.removeProperty('grid-template-columns'); continue; }
    let cols = getComputedStyle(g).gridTemplateColumns.split(' ').length;
    while (cols > 2 && kids.some((k) => [...k.querySelectorAll('span')].some((sp) => !sp.querySelector('span, svg') && sp.textContent.trim() && cut(sp)))) {
      cols--;
      g.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    }
  }
  // segmented buttons: one row if every label fits, else a balanced grid (2×2 …), labels on one line
  for (const seg of root.querySelectorAll('.seg')) {
    seg.classList.remove('seg-wrap', 'wrap-text');
    seg.style.removeProperty('--cols');
    const btns = [...seg.children].filter((b) => b.getClientRects().length);
    const n = btns.length;
    if (n < 2 || !btns.some(isCut)) continue;
    seg.classList.add('seg-wrap');
    for (let r = 2; r <= n; r++) {
      seg.style.setProperty('--cols', String(Math.ceil(n / r)));
      if (!btns.some(isCut)) break;
    }
  }
  // colour wells: the value as tooltip (the name may be hidden or cut)
  for (const cb of root.querySelectorAll('.color-btn')) { const v = cb.querySelector('.cname')?.textContent.trim(); if (v && cb.title !== v) cb.title = v; }
  // last resort: what is still cut gets its full text as tooltip, and is listed for the report
  const still = [];
  for (const b of root.querySelectorAll('button, .ibtn, .effect-item, .layout-item')) {
    if (!b.getClientRects().length || b.matches('.color-btn')) continue;
    const txt = b.textContent.trim();
    if (txt && isCut(b)) { if (!b.title) b.title = txt; still.push(txt); }
  }
  window.__paneCut = still;
}

/** Task Pane tab strip: if the tabs don't all fit, the tabs that are not selected show just their
 *  icon (full name in the tooltip), so no tab is ever shown cut off. */
export function tidyTabs(list = document.getElementById('right-tabs')) {
  if (!list || !list.clientWidth) return;
  const tabs = [...list.querySelectorAll('.panel-tab')];
  // the tooltip is the tab's name (not the text drawn inside its icon: the Review icon says ABC)
  for (const tb of tabs) { const name = [...tb.children].find((c) => c.tagName === 'SPAN' && !c.classList.contains('tab-ico'))?.textContent.trim(); if (name && tb.title !== name) tb.title = name; else if (!tb.title) tb.title = tb.textContent.trim(); }
  for (const tb of tabs) tb.classList.remove('ts-off');
  list.classList.remove('compact', 'icons');
  const over = () => list.scrollWidth > list.clientWidth + 1;
  // 1. the others icon-only, 2. every tab icon-only (a long selected name no longer pushes tabs out)
  if (over()) list.classList.add('compact');
  if (over()) { list.classList.remove('compact'); list.classList.add('icons'); }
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
  const left = document.getElementById('left-tabs');   // the left panel's tabs fit the same way
  let queued = false;
  let mo, to;
  const run = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      tidyPane(root); tidyTabs(tabs); tidyTabs(left);
      mo?.takeRecords(); to?.takeRecords();   // our own changes must not start another round
    });
  };
  mo = new MutationObserver(run);
  mo.observe(root, { childList: true, subtree: true });
  if (tabs || left) { to = new MutationObserver(run); for (const l of [tabs, left].filter(Boolean)) to.observe(l, { attributes: true, subtree: true, attributeFilter: ['class'], childList: true }); }
  if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(run); ro.observe(root); for (const l of [tabs, left].filter(Boolean)) ro.observe(l); }
  run();
}
