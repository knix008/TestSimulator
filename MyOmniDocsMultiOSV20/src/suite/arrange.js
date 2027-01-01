// The document windows: the open documents (tabs) arranged in panes of the app's window — tiled, one above
// the other, side by side or in a cascade —, two of them side by side scrolling together, a window hidden and
// shown again, and a list to switch between them. On the desktop the program's other windows (each a
// process of its own) are listed and put on the screen too, through the host (src-tauri/src/arrange.rs).
import { H, desktop, invoke, typeOf } from '../extras/host.js';
import { formDialog } from '../ui/dialog.js';
import { showMenu } from '../ui/menu.js';
import { fileIcon } from '../ui/startpage.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { sheetScroll, setSheetScroll } from '../sheet/arrange.js';

const HEAD = 26;
const MODES = ['tiled', 'horizontal', 'vertical', 'cascade'];

/** mode: null (one document) | tiled | horizontal | vertical | cascade | side; ids: the documents in the panes. */
const arr = { mode: null, ids: [], ratio: 0.5, osMode: null };
let programWindows = [];

const docEl = (doc) => doc.view?.el ?? doc.editor?.el;
const visibleDocs = () => H.state.docs.filter((d) => !d.windowHidden);
const has = () => Boolean(H.activeDoc()) && !H.state.showStart;
export const mode = () => arr.mode;
export const paneIds = () => (arr.mode ? [...arr.ids] : []);
export const isHidden = (doc) => Boolean(doc?.windowHidden);

/** Where `n` panes go in a box of w × h (the same rule as the host's `tiles`). */
export function tiles(n, how, w, h) {
  if (!n) return [];
  const idx = [...Array(n).keys()];
  if (how === 'horizontal') return idx.map((i) => ({ x: 0, y: Math.floor((h * i) / n), w, h: Math.floor((h * (i + 1)) / n) - Math.floor((h * i) / n) }));
  if (how === 'vertical') return idx.map((i) => ({ x: Math.floor((w * i) / n), y: 0, w: Math.floor((w * (i + 1)) / n) - Math.floor((w * i) / n), h }));
  if (how === 'cascade') {
    const step = HEAD + 4;
    const cw = Math.min(w, Math.max(320, Math.floor(w * 0.75))); const ch = Math.min(h, Math.max(200, Math.floor(h * 0.75)));
    const rx = Math.max(1, Math.floor((w - cw) / step)); const ry = Math.max(1, Math.floor((h - ch) / step));
    return idx.map((i) => ({ x: (i % rx) * step, y: (i % ry) * step, w: cw, h: ch }));
  }
  const cols = Math.ceil(Math.sqrt(n)); const rows = Math.ceil(n / cols);
  const out = []; let left = n;
  for (let r = 0; r < rows; r += 1) {
    const inRow = Math.floor(left / (rows - r)); left -= inRow;
    const y = Math.floor((h * r) / rows); const rh = Math.floor((h * (r + 1)) / rows) - y;
    for (let c = 0; c < inRow; c += 1) out.push({ x: Math.floor((w * c) / inRow), y, w: Math.floor((w * (c + 1)) / inRow) - Math.floor((w * c) / inRow), h: rh });
  }
  return out;
}

// ───────────────────────── the panes

function clear(host) {
  host.querySelectorAll(':scope > .arrange-head, :scope > .arrange-split').forEach((el) => el.remove());
  host.classList.remove('arranged');
  for (const doc of H.state.docs) {
    const el = docEl(doc);
    if (!el?.dataset.arranged) continue;
    delete el.dataset.arranged;
    for (const k of ['position', 'left', 'top', 'width', 'height', 'zIndex']) el.style[k] = '';
    el.classList.remove('arranged-pane', 'arranged-active');
  }
}

/** The documents of the arrangement that are still there (it ends when fewer than two are left or another is in front). */
function paneDocs() {
  const docs = arr.ids.map((id) => H.state.docs.find((d) => d.id === id)).filter((d) => d && !d.windowHidden);
  if (docs.length < 2 || !docs.includes(H.activeDoc())) return null;
  return docs;
}

/** Puts the panes in place (called after the app draws its chrome). */
export function apply() {
  const host = H.root.querySelector('#doc-host');
  if (!host) return;
  // A hidden document brought to the front some other way is shown again.
  const front = H.activeDoc();
  if (front?.windowHidden && !H.state.showStart) { front.windowHidden = false; H.renderTabs(); }
  const docs = arr.mode && !H.state.showStart ? paneDocs() : null;
  const before = new Map(H.state.docs.map((d) => [d.id, docEl(d)?.getBoundingClientRect()]));
  clear(host);
  if (!docs) {
    if (arr.mode) { arr.mode = null; arr.ids = []; unsync(); relayout(H.state.docs, before); }
    return;
  }
  arr.ids = docs.map((d) => d.id);
  host.classList.add('arranged');
  const W = host.clientWidth; const Hh = host.clientHeight;
  let boxes;
  if (arr.mode === 'side') {
    const vertical = arr.sideWay !== 'horizontal';
    const cut = Math.round((vertical ? W : Hh) * arr.ratio);
    boxes = vertical ? [{ x: 0, y: 0, w: cut - 2, h: Hh }, { x: cut + 2, y: 0, w: W - cut - 2, h: Hh }] : [{ x: 0, y: 0, w: W, h: cut - 2 }, { x: 0, y: cut + 2, w: W, h: Hh - cut - 2 }];
    const bar = document.createElement('div');
    bar.className = `arrange-split ${vertical ? 'vertical' : 'horizontal'}`;
    bar.title = t('win.splitTip');
    bar.style.cssText = vertical ? `left:${cut - 2}px;top:0;width:4px;height:${Hh}px` : `left:0;top:${cut - 2}px;width:${W}px;height:4px`;
    bar.addEventListener('pointerdown', (event) => dragSplit(event, host, vertical));
    host.append(bar);
  } else boxes = tiles(docs.length, arr.mode, W, Hh);
  const active = H.activeDoc();
  docs.forEach((doc, i) => {
    const b = boxes[i];
    const el = docEl(doc);
    el.hidden = false;
    el.dataset.arranged = '1';
    el.classList.add('arranged-pane');
    el.classList.toggle('arranged-active', doc === active);
    const z = arr.mode === 'cascade' ? (doc === active ? docs.length + 1 : i + 1) : 1;
    Object.assign(el.style, { position: 'absolute', left: `${b.x}px`, top: `${b.y + HEAD}px`, width: `${b.w}px`, height: `${Math.max(40, b.h - HEAD)}px`, zIndex: String(z) });
    const head = document.createElement('div');
    head.className = `arrange-head ${doc === active ? 'active' : ''}`;
    head.dataset.paneDoc = String(doc.id);
    head.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${HEAD}px;z-index:${z}`;
    head.title = doc.path ?? doc.name;
    head.innerHTML = `${icon(fileIcon(doc.path ?? `${doc.name}.${{ sheet: 'xlsx', slide: 'pptx', pdf: 'pdf', diagram: 'mdg' }[doc.type] ?? 'odocx'}`), 'icon tiny')}<span class="arrange-name">${escapeHtml(doc.name)}</span>`;
    host.append(head);
  });
  relayout(docs, before);
  if (arr.mode === 'side' && H.state.syncScroll !== false) sync(docs); else unsync();
}

/** The editors whose size changed draw themselves again. */
function relayout(docs, before) {
  requestAnimationFrame(() => {
    for (const doc of docs) {
      const el = docEl(doc);
      if (!el || el.hidden) continue;
      const r = el.getBoundingClientRect(); const b = before.get(doc.id);
      if (b && Math.abs(b.width - r.width) < 1 && Math.abs(b.height - r.height) < 1) continue;
      try { if (doc.view) doc.view.layout(); else { doc.editor.refreshSize?.(); doc.editor.layout?.(); doc.editor.draw?.(); } } catch { /* an editor without a size of its own */ }
    }
  });
}

function dragSplit(event, host, vertical) {
  event.preventDefault();
  const box = host.getBoundingClientRect();
  const move = (e) => {
    const at = vertical ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height;
    arr.ratio = Math.max(0.15, Math.min(0.85, at));
    apply();
  };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}

/** A press in a pane brings its document to the front. */
function watch() {
  H.root.addEventListener('pointerdown', (event) => {
    if (!arr.mode) return;
    const host = H.root.querySelector('#doc-host');
    if (!host?.contains(event.target)) return;
    const head = event.target.closest('.arrange-head');
    const doc = head ? H.state.docs.find((d) => d.id === Number(head.dataset.paneDoc))
      : H.state.docs.find((d) => docEl(d)?.dataset.arranged && docEl(d).contains(event.target));
    if (doc && doc !== H.activeDoc()) H.activate(doc);
  }, true);
  addEventListener('resize', () => { if (arr.mode) apply(); });
  if (desktop) addEventListener('focus', () => { refreshProgramWindows(); });
}

// ───────────────────────── scrolling together

let links = [];
const last = new Map();

function scrollBox(doc) {
  if (doc.view) return doc.view.el;
  const e = doc.editor;
  return e.scroller ?? e.stage ?? e.scroll ?? null;
}
/** Where a document is scrolled to: rows and columns of a sheet, the slide and its place, pixels of a page. */
function where(doc) {
  const box = scrollBox(doc);
  const type = typeOf(doc);
  if (type === 'sheet') return sheetScroll(doc.editor);
  const p = { top: box?.scrollTop ?? 0, left: box?.scrollLeft ?? 0 };
  if (type === 'slide') p.index = doc.editor.index ?? 0;
  return p;
}
function moveBy(doc, d) {
  const type = typeOf(doc);
  if (type === 'sheet') { const p = sheetScroll(doc.editor); setSheetScroll(doc.editor, { row: Math.max(0, p.row + d.row), col: Math.max(0, p.col + d.col) }); return; }
  if (type === 'slide' && d.index) { const e = doc.editor; const n = e.pres?.slides?.length ?? 1; e.go?.(Math.max(0, Math.min(n - 1, (e.index ?? 0) + d.index))); }
  const box = scrollBox(doc);
  if (box) { box.scrollTop += d.top ?? 0; box.scrollLeft += d.left ?? 0; }
}
function delta(a, b) {
  const out = {};
  for (const k of Object.keys(b)) if (typeof b[k] === 'number' && typeof a?.[k] === 'number') out[k] = b[k] - a[k];
  return out;
}
const moved = (d) => Object.values(d).some((v) => v);

function follow(from, docs) {
  const now = where(from);
  const d = delta(last.get(from.id), now);
  last.set(from.id, now);
  if (!moved(d)) return;
  for (const other of docs) {
    if (other === from) continue;
    // A sheet follows a sheet by rows and columns; between kinds by pixels.
    const same = typeOf(other) === typeOf(from);
    const step = same ? d : { top: typeOf(from) === 'sheet' ? (d.row ?? 0) * 22 : d.top ?? 0, left: typeOf(from) === 'sheet' ? (d.col ?? 0) * 72 : d.left ?? 0 };
    if (!same && typeOf(other) === 'sheet') { step.row = Math.round((step.top ?? 0) / 22); step.col = Math.round((step.left ?? 0) / 72); }
    moveBy(other, step);
    last.set(other.id, where(other));
  }
}

function sync(docs) {
  const key = docs.map((d) => d.id).join(',');
  if (links.key === key) return;
  unsync();
  links = [];
  links.key = key;
  for (const doc of docs) {
    last.set(doc.id, where(doc));
    const box = scrollBox(doc);
    if (!box) continue;
    const on = () => follow(doc, docs);
    box.addEventListener('scroll', on, { passive: true });
    links.push(() => box.removeEventListener('scroll', on));
  }
  // A slide's place is not a scroll: the slide shown is watched.
  if (docs.some((d) => typeOf(d) === 'slide')) {
    const timer = setInterval(() => { for (const doc of docs) if (typeOf(doc) === 'slide' && (doc.editor.index ?? 0) !== last.get(doc.id)?.index) follow(doc, docs); }, 200);
    links.push(() => clearInterval(timer));
  }
}
function unsync() {
  for (const off of links) off();
  links = [];
  last.clear();
}

/** For the checks: makes `doc` follow `from` now (scroll events come later). */
export const followNow = (doc) => { const docs = paneDocs(); if (docs && arr.mode === 'side' && H.state.syncScroll !== false) follow(doc, docs); };

// ───────────────────────── the program's other windows (desktop)

export async function refreshProgramWindows() {
  if (!desktop) return [];
  programWindows = await invoke('program_windows').catch(() => []);
  return programWindows;
}
const otherWindows = () => programWindows.filter((w) => !w.own);

async function arrangeScreen(how, ids = null) {
  if (!desktop) return 0;
  await refreshProgramWindows();
  if (otherWindows().length === 0 && !ids) return 0;
  arr.osMode = how;
  arr.osIds = ids;
  return invoke('arrange_program_windows', { mode: how, ids }).catch(() => 0);
}

// ───────────────────────── the commands

/** Arranges every shown document (and the program's windows) in `how`; the same again goes back to one. */
export async function arrangeAll(how) {
  if (arr.mode === how) { arr.mode = null; H.renderAll(); return false; }
  const docs = visibleDocs();
  const screen = await arrangeScreen(how);
  if (docs.length < 2) {
    if (!screen) H.notify('info', t('win.onlyOne'));
    return Boolean(screen);
  }
  const active = H.activeDoc();
  arr.mode = how;
  arr.ids = [active, ...docs.filter((d) => d !== active)].map((d) => d.id);
  H.renderAll();
  return true;
}

/** Two documents side by side (`values`: { doc: id | "w:<window>" }); again: back to one. */
export async function sideBySide(values = null) {
  if (arr.mode === 'side') { arr.mode = null; H.renderAll(); return false; }
  const active = H.activeDoc();
  const others = visibleDocs().filter((d) => d !== active);
  await refreshProgramWindows();
  const windows = otherWindows();
  if (!others.length && !windows.length) { H.notify('info', t('win.noOther')); return false; }
  if (!values) {
    if (others.length + windows.length === 1) values = { doc: others[0] ? String(others[0].id) : `w:${windows[0].id}` };
    else {
      values = await formDialog({ title: t('cmd.app.sideBySide'), icon: 'sideBySide', fields: [
        { id: 'doc', label: t('win.with'), icon: 'file', type: 'select', value: others[0] ? String(others[0].id) : `w:${windows[0].id}`, options: [...others.map((d) => [String(d.id), d.name]), ...windows.map((w) => [`w:${w.id}`, `${w.title} (${t('win.otherWindow')})`])] },
      ] });
      if (!values) return false;
    }
  }
  const pick = String(values.doc);
  if (pick.startsWith('w:')) {
    const own = programWindows.find((w) => w.own);
    return Boolean(await arrangeScreen('vertical', [own?.id, pick.slice(2)].filter(Boolean)));
  }
  const other = others.find((d) => String(d.id) === pick) ?? others[0];
  arr.mode = 'side';
  arr.ids = [active.id, other.id];
  arr.ratio = 0.5;
  arr.sideWay = 'vertical';
  if (H.state.syncScroll === undefined) H.state.syncScroll = true;
  H.renderAll();
  return true;
}

export function toggleSync() {
  H.state.syncScroll = H.state.syncScroll === false;
  unsync();
  H.renderAll();
  return H.state.syncScroll;
}
export const syncing = () => H.state.syncScroll !== false;

/** The panes (and the program's windows) back in their first places, of equal size. */
export async function resetPositions() {
  if (arr.mode === 'side') { arr.ratio = 0.5; const active = H.activeDoc(); arr.ids = [active.id, ...arr.ids.filter((id) => id !== active.id)]; }
  if (arr.mode && arr.mode !== 'side') { const active = H.activeDoc(); arr.ids = [active.id, ...arr.ids.filter((id) => id !== active.id)]; }
  if (arr.osMode) await invoke('arrange_program_windows', { mode: arr.osMode, ids: arr.osIds ?? null }).catch(() => 0);
  unsync();
  H.renderAll();
}

/** Hides the document in front (it stays open; Unhide brings it back). */
export async function hideWindow(doc = H.activeDoc()) {
  if (!doc) return;
  doc.windowHidden = true;
  const next = visibleDocs()[0];
  if (next) await H.activate(next);
  else H.run('home');
}

/** Shows a hidden document again (`values`: { doc: id }; asks when there are several). */
export async function unhideWindow(values = null) {
  const hidden = H.state.docs.filter((d) => d.windowHidden);
  if (!hidden.length) { H.notify('info', t('win.noneHidden')); return null; }
  if (!values) {
    values = hidden.length === 1 ? { doc: hidden[0].id } : await formDialog({ title: t('cmd.app.unhideWindow'), icon: 'winUnhide', fields: [
      { id: 'doc', label: t('win.unhideWhich'), icon: 'file', type: 'select', value: String(hidden[0].id), options: hidden.map((d) => [String(d.id), d.name]) },
    ] });
    if (!values) return null;
  }
  const doc = hidden.find((d) => String(d.id) === String(values.doc)) ?? hidden[0];
  doc.windowHidden = false;
  H.state.showStart = false;
  await H.activate(doc);
  return doc;
}

/** The open windows as menu items: the documents, then the program's other windows. */
export function windowItems() {
  const active = H.activeDoc();
  const items = visibleDocs().map((d, i) => ({ label: `${i + 1}. ${d.name}`, icon: fileIcon(d.path ?? `${d.name}.${{ sheet: 'xlsx', slide: 'pptx', pdf: 'pdf', diagram: 'mdg' }[d.type] ?? 'odocx'}`), checked: d === active, run: () => H.activate(d) }));
  const windows = otherWindows();
  if (windows.length) items.push('sep', ...windows.map((w) => ({ label: w.title || t('win.otherWindow'), icon: 'windowNew', checked: false, run: () => invoke('focus_program_window', { id: w.id }) })));
  return items;
}

export async function switchWindows(anchor) {
  await refreshProgramWindows();
  const at = anchor instanceof Element ? anchor : H.root.querySelector('#tabs') ?? H.root;
  showMenu(windowItems(), at, { header: { icon: 'winSwitch', title: t('cmd.app.switchWindows') } });
}

// ───────────────────────── commands and menus

export function commandTable(C) {
  const many = () => has() && (visibleDocs().length > 1 || otherWindows().length > 0);
  const table = {
    'app.sideBySide': C('cmd.app.sideBySide', 'sideBySide', (values) => sideBySide(values && !(values instanceof Element) && values.doc ? values : null), { enabled: many, checked: () => arr.mode === 'side' }),
    'app.syncScroll': C('cmd.app.syncScroll', 'winSyncScroll', () => toggleSync(), { enabled: has, checked: () => has() && syncing() }),
    'app.resetWindows': C('cmd.app.resetWindows', 'winReset', () => resetPositions(), { enabled: () => has() && Boolean(arr.mode || arr.osMode) }),
    'app.hideWindow': C('cmd.app.hideWindow', 'winHide', () => hideWindow(), { enabled: has }),
    'app.unhideWindow': C('cmd.app.unhideWindow', 'winUnhide', (values) => unhideWindow(values && !(values instanceof Element) && values.doc ? values : null), { enabled: () => H.state.docs.some((d) => d.windowHidden) }),
    'app.switchWindows': C('cmd.app.switchWindows', 'winSwitch', (anchor) => switchWindows(anchor), { enabled: () => H.state.docs.length > 0 }),
  };
  for (const how of MODES) {
    const id = `app.arrange${how[0].toUpperCase()}${how.slice(1)}`;
    table[id] = C(`cmd.${id}`, `win${how[0].toUpperCase()}${how.slice(1)}`, () => arrangeAll(how), { enabled: many, checked: () => arr.mode === how });
  }
  return table;
}

/** The Window submenu's items (the word processor keeps its own side by side and split). */
export function windowMenuItems(m, type) {
  const arrange = { label: t('submenu.arrangeAll'), icon: 'winTiled', items: m(['app.arrangeTiled', 'app.arrangeHorizontal', 'app.arrangeVertical', 'app.arrangeCascade']) };
  const switcher = { label: t('cmd.app.switchWindows'), icon: 'winSwitch', items: windowItems() };
  return [
    ...m(type === 'word' ? ['app.syncScroll', 'app.resetWindows'] : ['app.sideBySide', 'app.syncScroll', 'app.resetWindows']),
    'sep', arrange, 'sep', ...m(['app.hideWindow', 'app.unhideWindow']), switcher,
  ];
}

/** Puts the Window items into the View menu of the editor in front (the spreadsheet places its own). */
export function addToMenus(all) {
  const type = typeOf(H.activeDoc());
  if (!all.view || type === 'sheet') return;
  const items = windowMenuItems(H.menuItems, type);
  const own = all.view.find((i) => i?.icon === 'splitWindow' && i.items);
  if (own) { own.items.push('sep', ...items); return; }
  const at = all.view.findIndex((i) => i?.id === 'leftPanel');
  const sub = { label: t('submenu.window'), icon: 'winSwitch', items };
  if (at < 0) all.view.push('sep', sub); else all.view.splice(at, 0, sub, 'sep');
}

export function init() {
  watch();
  refreshProgramWindows();
}
