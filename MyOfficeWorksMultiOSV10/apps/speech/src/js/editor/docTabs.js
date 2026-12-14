// Document tab strip (package tabs): one tab per open document between the toolbar and the
// work area, MyImageViewer style — icon, name, ● unsaved, × close (red), middle click closes,
// drag to reorder, app context menu; "+" (new / open …) and "<" ">" at the right end
// (shared/tabStrip.js). The documents themselves are core/sessions.js.
import { store } from '../core/store.js';
import { sessions } from '../core/sessions.js';
import { t, onLang } from '../core/i18n.js';
import { escapeHtml, debounce } from '../core/util.js';
import { icon } from './uiIcons.js';
import { canvas } from './canvas.js';
import { ui } from './ui.js';
import { item, run } from './commands.js';
import { toast } from './dialogs.js';
import * as files from '../io/files.js';
import * as P from '../io/platform.js';

const $ = (id) => document.getElementById(id);
const SEP = { separator: true };
const X = '<svg viewBox="0 0 12 12"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
let list = null, strip = null, addBtn = null;
let suppressClick = false;

/** Commands that also work on the start page and while typing (tab switching / closing). */
export const isTabCommand = (id) => /^tab(New|Next|Prev|Go\d|GoLast|Close\w*)$/.test(id || '') || id === 'close';

const homeOpen = () => document.body.classList.contains('home-open');
const pathOf = (s) => s.filePath || s.get('pptxSource') || null;

function tabIcon(s) {
  if (s.dbRef) return icon('db');
  if (/\.pptx$/i.test(pathOf(s) || '')) return icon('pptx');
  if (s.origin === 'recovery') return icon('refresh');
  if (!pathOf(s)) return icon(s.origin === 'blank' ? 'new' : 'slide');
  return icon('document');
}

export function initDocTabs() {
  list = $('doc-tabs');
  if (!list) return;
  strip = window.TabStrip?.enhance(list, { tabSelector: '[role="tab"]' }) || null;
  const wrap = list.closest('.tabstrip') || list.parentNode;
  addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.id = 'doc-tab-add';
  addBtn.className = 'doc-tab-add';
  addBtn.innerHTML = icon('tabNew');
  addBtn.title = t('tabs.newMenu');
  addBtn.addEventListener('click', (e) => { e.stopPropagation(); showNewMenu(); });
  const spacer = document.createElement('div');
  spacer.className = 'doc-tabs-spacer';
  const nav = wrap.querySelector(':scope > .tabstrip-nav');
  wrap.insertBefore(addBtn, nav);
  wrap.insertBefore(spacer, nav);

  list.addEventListener('click', onClick);
  list.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });   // no auto-scroll
  list.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    const s = sessionAt(e.target);
    if (s) { e.preventDefault(); files.closeTab(s); }
  });
  list.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const s = sessionAt(e.target);
    if (s) window.ContextMenu?.show(e.clientX, e.clientY, tabMenu(s));
    else if (e.target === list) window.ContextMenu?.show(e.clientX, e.clientY, newItems());
  });
  list.addEventListener('pointerdown', onPointerDown);
  list.addEventListener('dblclick', (e) => { if (e.target === list) run('new'); });   // empty strip: new document

  const re = debounce(render, 40);
  sessions.on('tabs', render);
  store.on('dirty', re);
  store.on('change', re);          // title edits (Properties)
  store.on('doc', () => { if (store.doc && !sessions.active) sessions.adopt(); re(); });
  onLang(() => { addBtn.title = t('tabs.newMenu'); render(); });
  sessions.on('beforeSwitch', saveView);
  sessions.on('switch', restoreView);
  sessions.on('tabs', () => files.saveOpenTabsSoon());
  store.on('dirty', () => files.saveOpenTabsSoon());
  let wasHome = homeOpen();
  // Where the strip sits: in the editor it is the top of the centre column, between the side
  // panels (user rule); on the start page there are no side panels, so it runs the full width
  // above the start page and "+" / the open documents stay reachable from there.
  const place = () => {
    const bar = document.getElementById('doc-tabs-bar');
    const center = document.getElementById('center');
    const start = document.getElementById('start-page');
    if (!bar || !center || !start) return;
    if (homeOpen()) { if (bar.nextElementSibling !== start) start.before(bar); }
    else if (center.firstElementChild !== bar) center.prepend(bar);
  };
  new MutationObserver(() => { if (homeOpen() !== wasHome) { wasHome = homeOpen(); place(); render(); } })
    .observe(document.body, { attributes: true, attributeFilter: ['class'] });   // home on / off
  place();
  render();
}

function sessionAt(target) {
  const el = target?.closest?.('.doc-tab[data-sid]');
  return el ? sessions.byId(el.dataset.sid) : null;
}

export function render() {
  if (!list || document.body.classList.contains('doc-tab-dragging')) return;
  // no Home tab (user rule): the start page is reached with the Home button of the menu bar
  const home = homeOpen();
  let html = '';
  for (const s of sessions.list) {
    const on = !home && s.active;
    const name = sessions.titleOf(s, t('untitled'));
    const where = pathOf(s) || (s.dbRef ? t('tabs.inLibrary') : t('tabs.notSaved'));
    const tip = `${name}\n${where}${s.dirty ? `\n● ${t('tabs.unsaved')}` : ''}`;
    html += `<div class="doc-tab${on ? ' active' : ''}${s.dirty ? ' dirty' : ''}" role="tab" aria-selected="${on}" data-sid="${s.id}" title="${escapeHtml(tip)}">`
      + `<span class="doc-tab-ico">${tabIcon(s)}</span><span class="doc-tab-name">${escapeHtml(name)}</span>`
      + `<span class="doc-tab-dirty" aria-label="${escapeHtml(t('tabs.unsaved'))}">●</span>`
      + `<button type="button" class="doc-tab-close" tabindex="-1" title="${escapeHtml(t('tabs.close'))}">${X}</button></div>`;
  }
  // keep the strip where it was scrolled to (the tab strip scrolls the active tab into view)
  const left = list.scrollLeft;
  list.innerHTML = html;
  list.scrollLeft = left;
  document.body.classList.toggle('has-doc-tabs', sessions.count > 0);
  strip?.sync?.();
}

async function onClick(e) {
  if (suppressClick) { suppressClick = false; return; }
  const close = e.target.closest('.doc-tab-close');
  const s = sessionAt(e.target);
  if (close && s) { e.stopPropagation(); await files.closeTab(s); return; }
  if (s) await selectTab(s);
}

/** Show a tab's document (and leave the start page). */
export async function selectTab(s) {
  if (!s) return;
  if (canvas.editing) canvas.endEdit();
  sessions.activate(s);
  if (homeOpen()) await ui.showHome(false);
  render();
}
export function cycleTab(d) {
  if (!sessions.count) return;
  if (homeOpen()) { selectTab(sessions.active || sessions.list[0]); return; }
  if (canvas.editing) canvas.endEdit();
  sessions.cycle(d);
}
export function goTab(i) { const s = i < 0 ? sessions.list.at(-1) : sessions.list[i]; if (s) selectTab(s); }

// ── per-tab view (zoom, scroll, view mode) ──
function saveView(prev) {
  if (canvas.editing) canvas.endEdit();
  if (canvas.tool) canvas.setTool(null);
  canvas.cropping = null;
  const sc = $('canvas-scroll');
  prev.view = { zoom: canvas.zoom, fitMode: canvas.fitMode, left: sc?.scrollLeft || 0, top: sc?.scrollTop || 0 };
}
function restoreView(s) {
  // view mode came with the document (store.view / store.editingMaster): show the matching pane
  const v = store.view || 'normal';
  $('sorter-view').hidden = store.editingMaster || v !== 'sorter';
  $('notes-page-view').hidden = store.editingMaster || v !== 'notes';
  if (!store.editingMaster && v !== 'normal') ui.setView(v);
  ui.refreshChrome?.();
  if (ui.bottomTab === 'checker') ui.runChecker(false);
  if (ui.bottomTab === 'comments') ui.renderComments();
  const view = s.view;
  if (view && !view.fitMode && store.doc) {
    canvas.setZoom(view.zoom);
    requestAnimationFrame(() => { const sc = $('canvas-scroll'); if (sc) { sc.scrollLeft = view.left; sc.scrollTop = view.top; } });
  }
  ui.updateStatus();
}

// ── drag to reorder (real mouse: pointer events) ──
function onPointerDown(e) {
  if (e.button !== 0 || e.target.closest('.doc-tab-close')) return;
  const tab = e.target.closest('.doc-tab[data-sid]');
  if (!tab) return;
  const s = sessions.byId(tab.dataset.sid);
  const x0 = e.clientX;
  let dragging = false, target = -1;
  const tabs = () => [...list.querySelectorAll('.doc-tab[data-sid]')];
  const move = (ev) => {
    const dx = ev.clientX - x0;
    if (!dragging) {
      if (Math.abs(dx) < 6) return;
      dragging = true;
      try { list.setPointerCapture(e.pointerId); } catch { /* */ }
      tab.classList.add('dragging');
      document.body.classList.add('doc-tab-dragging');
    }
    tab.style.transform = `translateX(${dx}px)`;
    // where it would land: before the first other tab whose middle is right of the pointer
    const others = tabs().filter((x) => x !== tab);
    let idx = others.findIndex((x) => { const r = x.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2; });
    if (idx < 0) idx = others.length;
    target = idx;
    for (const x of others) x.classList.remove('drop-before', 'drop-after');
    if (others[idx]) others[idx].classList.add('drop-before'); else others.at(-1)?.classList.add('drop-after');
    // near an edge: scroll the strip
    const r = list.getBoundingClientRect();
    if (ev.clientX < r.left + 24) list.scrollLeft -= 12; else if (ev.clientX > r.right - 24) list.scrollLeft += 12;
  };
  const up = () => {
    list.removeEventListener('pointermove', move);
    list.removeEventListener('pointerup', up);
    list.removeEventListener('pointercancel', up);
    if (!dragging) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    document.body.classList.remove('doc-tab-dragging');
    if (target >= 0 && s) sessions.move(s, target);
    else render();
  };
  list.addEventListener('pointermove', move);
  list.addEventListener('pointerup', up);
  list.addEventListener('pointercancel', up);
}

// ── menus ──
export function newItems() {
  return [
    item('new', { label: t('tabs.newBlank') }),
    item('newFromTemplate', { label: t('tabs.newTemplate') }),
    item('open', { label: t('tabs.openFile') }),
    item('library', { label: t('tabs.openLibrary') }),
    item('samples', { label: t('tabs.samples') }),
    SEP,
    { label: t('tabs.startPage'), icon: icon('home'), action: () => run('home') },   // inside MyOfficeWorks: its start screen
  ].filter(Boolean);
}
/** The "+" button's menu (also Ctrl+T). */
export function showNewMenu() {
  const r = (addBtn || document.querySelector('.doc-tab-add'))?.getBoundingClientRect();
  window.ContextMenu?.show(r ? r.left : 200, r ? r.bottom + 2 : 120, newItems());
}

function tabMenu(s) {
  const i = sessions.indexOf(s);
  const path = pathOf(s);
  const on = (fn) => async () => { await selectTab(s); return fn(); };
  return [
    { label: t('tabs.close'), icon: icon('tabClose'), shortcut: 'Ctrl+W', action: () => files.closeTab(s) },
    { label: t('tabs.closeOthers'), icon: icon('tabCloseOthers'), disabled: sessions.count < 2, action: () => files.closeTabs(sessions.list.filter((x) => x !== s)) },
    { label: t('tabs.closeRight'), icon: icon('tabCloseRight'), disabled: i >= sessions.count - 1, action: () => files.closeTabs(sessions.list.slice(i + 1)) },
    { label: t('tabs.closeAll'), icon: icon('tabCloseAll'), action: () => files.closeTabs(sessions.list) },
    SEP,
    { label: t('cmd.save'), icon: icon('save'), action: on(() => files.save()) },
    { label: t('cmd.saveAs'), icon: icon('saveAs'), action: on(() => files.saveAs()) },
    { label: t('tabs.duplicate'), icon: icon('tabDuplicate'), action: () => duplicateTab(s) },
    SEP,
    { label: t('tabs.copyPath'), icon: icon('copyPath'), disabled: !path, action: () => copyPath(s) },
    { label: t('tabs.reveal'), icon: icon('reveal'), disabled: !path || !P.isDesktop, action: () => revealTab(s) },
    SEP,
    { label: t('tabs.newMenu'), icon: icon('tabNew'), submenu: newItems() },
  ];
}

/** A new tab with a copy of the document (not saved, no file). */
export async function duplicateTab(s) {
  if (!s?.doc) return null;
  const doc = structuredClone(s.doc);
  doc.title = `${sessions.titleOf(s, t('untitled'))}${t('tabs.copySuffix')}`;
  const media = new Map();
  for (const [id, m] of s.media || []) media.set(id, { mime: m.mime, name: m.name, data: m.data });
  if (canvas.editing) canvas.endEdit();
  sessions.create({ at: sessions.indexOf(s) + 1 });
  store.load(doc, { media });
  sessions.active.origin = 'copy';
  store.setDirty(true);
  sessions.emit('tabs');
  if (homeOpen()) await ui.showHome(false);
  return sessions.active;
}

export async function copyPath(s) {
  const p = pathOf(s);
  if (!p) return;
  try { await navigator.clipboard.writeText(p); toast(t('tabs.pathCopied'), { kind: 'ok' }); } catch (e) { toast(String(e.message || e), { kind: 'error' }); }
}

export async function revealTab(s) {
  const p = pathOf(s);
  if (!p || !P.isDesktop) return;
  try { await P.invoke('plugin:opener|reveal_item_in_dir', { paths: [p] }); } catch (e) { toast(String(e.message || e), { kind: 'error' }); }
}
