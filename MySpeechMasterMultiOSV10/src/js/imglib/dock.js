// Image library dock (package cliplib): the lower section of the left panel. Category drop-down
// with counts, search (Korean / English names and keywords), favourites and recently used, a
// lazily drawn tile grid whose rows are always full (see catalog.layoutRow), hover tooltips,
// click to insert, HTML5 drag & drop onto the slide (custom MIME), and an app context menu.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang, onLang } from '../core/i18n.js';
import { makeElement } from '../core/model.js';
import { icon } from '../editor/uiIcons.js';
import * as ops from '../editor/ops.js';
import { canvas } from '../editor/canvas.js';
import { toast } from '../editor/dialogs.js';
import { initPanelStack } from '../editor/panelStack.js';
import { categories, allItems, itemById, catName, itemName, search, columnsFor, layoutRow, svgUrl } from './catalog.js';
import { scalePath } from './kit.js';

export const DRAG_MIME = 'application/x-msm-cliplib';
const KEY = 'imgLib';
const RECENT_MAX = 24;
const GAP = 4;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function prefs() { const v = settings.get(KEY) || {}; return { cat: 'all', favs: [], recent: [], ...v }; }
function setPrefs(p) { settings.set(KEY, { ...prefs(), ...p }); }

let dock, scroll, catBtn, input, io, cols = 0, query = '';
export let stack = null;

// ── insertion ──
function mediaFor(it) {
  return store.addMedia(new TextEncoder().encode(it.svg), 'image/svg+xml', `${it.id}.svg`);
}
function noteRecent(it) {
  const recent = [it.id, ...prefs().recent.filter((x) => x !== it.id)].slice(0, RECENT_MAX);
  setPrefs({ recent });
  if (prefs().cat === 'recent') render();
}
/** Size and place for an item: centred on `at` (slide px) or on the slide. */
export function placeFor(it, at = null) {
  const { w: SW, h: SH } = store.doc.size;
  const ar = it.w / it.h;
  let w, h;
  if (it.kind === 'bg') { w = SW; h = SH; }
  else if (it.kind === 'frame') { const k = Math.min((SW * 0.8) / it.w, (SH * 0.8) / it.h); w = it.w * k; h = it.h * k; }
  else if (it.kind === 'divider') { w = SW * 0.5; h = w / ar; }
  else {
    // emoticons go in about the size of a large letter, small symbols a little bigger,
    // illustrations at about a fifth of the slide (user: emoticons were far too big)
    const k = it.cat === 'emoticons' ? 0.09 : ['hands', 'stickers', 'icons', 'badges'].includes(it.cat) ? 0.12 : 0.22;
    const base = Math.min(SW, SH) * k; w = base * Math.sqrt(ar); h = base / Math.sqrt(ar);
  }
  w = Math.round(w); h = Math.round(h);
  let x, y;
  if (it.kind === 'bg' && !at) { x = 0; y = 0; }
  else if (at) { x = Math.round(at.x - w / 2); y = Math.round(at.y - h / 2); }
  else {
    x = Math.round((SW - w) / 2); y = Math.round((SH - h) / 2);
    // a second click on the same picture does not hide the first one
    const els = store.slide?.elements || [];
    for (let i = 0; i < 12 && els.some((e) => e.x === x && e.y === y); i++) { x += 20; y += 20; }
  }
  x = Math.max(-w / 2, Math.min(SW - w / 2, x)); y = Math.max(-h / 2, Math.min(SH - h / 2, y));
  return { x, y, w, h };
}
/** Inserts the item as an `image` element with SVG media. */
export function insertItem(it, at = null) {
  if (!store.doc || !it) return null;
  const media = mediaFor(it);
  const p = placeFor(it, at);
  let crop = { l: 0, t: 0, r: 0, b: 0 };
  if (it.kind === 'bg') {   // cover the box
    const ar = it.w / it.h, br = p.w / p.h;
    if (ar > br) { const k = (1 - br / ar) / 2; crop = { l: k, r: k, t: 0, b: 0 }; } else if (ar < br) { const k = (1 - ar / br) / 2; crop = { t: k, b: k, l: 0, r: 0 }; }
  }
  const name = itemName(it, getLang());
  const el = makeElement('image', { ...p, media, crop, name, natW: Math.round(it.w * 2.4), natH: Math.round(it.h * 2.4), alt: { text: name, decorative: it.kind !== 'clip' } });
  ops.insertElement(el, { label: t('cl.insert') });
  noteRecent(it);
  return el;
}
/** One-colour icons become an editable (recolourable) freeform shape. */
export function insertAsShape(it, at = null) {
  if (!store.doc || !it?.mono) return null;
  const p = placeFor(it, at);
  const el = makeElement('freeform', { ...p, path: scalePath(it.mono.d, 10), closed: true, fillRule: 'evenodd', name: itemName(it, getLang()),
    fill: { type: 'solid', color: 'theme:accent1' }, line: { color: 'theme:accent1', width: 0, dash: 'solid', head: 'none', tail: 'none' } });
  ops.insertElement(el, { label: t('cl.insertShape') });
  noteRecent(it);
  return el;
}
/** Uses the item as the background of the current slide (or of the master while editing it). */
export function setAsBackground(it) {
  if (!store.doc || !it) return;
  const media = mediaFor(it);
  const fill = { type: 'image', media, mode: it.kind === 'frame' ? 'stretch' : 'cover' };
  if (store.editingMaster) store.change(t('cl.setBg'), () => { store.slide.background = fill; });   // package master: the master / layout shown
  else ops.setSlideProp((s) => { s.background = fill; }, t('cl.setBg'), [store.slideId]);
  noteRecent(it);
  toast(t('cl.bgDone'));
}
export function toggleFavorite(it) {
  const favs = prefs().favs;
  const on = !favs.includes(it.id);
  setPrefs({ favs: on ? [...favs, it.id] : favs.filter((x) => x !== it.id) });
  render();
  toast(t(on ? 'cl.favAdded' : 'cl.favRemoved'));
  return on;
}
/** Puts the picture on the app clipboard (Paste inserts it) and the SVG text on the system clipboard. */
export function copyItem(it) {
  if (!store.doc) return;
  const media = mediaFor(it);
  const p = placeFor(it);
  const el = makeElement('image', { ...p, media, name: itemName(it, getLang()), natW: Math.round(it.w * 2.4), natH: Math.round(it.h * 2.4) });
  ops.setElementClip([el], { [media]: store.media.get(media) });
  toast(t('cl.copied'));
}
/** Click on a tile: backgrounds become the slide background, everything else is inserted. */
export function activate(it) {
  if (!store.doc) { toast(t('cl.noDoc')); return; }
  if (it.kind === 'bg') setAsBackground(it); else insertItem(it);
}

// ── menu ──
function itemMenu(it) {
  const fav = prefs().favs.includes(it.id);
  const items = [
    { label: t('cl.insert'), icon: icon('clInsert'), action: () => insertItem(it) },
  ];
  if (it.mono) items.push({ label: t('cl.insertShape'), icon: icon('clShape'), action: () => insertAsShape(it) });
  items.push({ label: t('cl.setBg'), icon: icon('clBackground'), action: () => setAsBackground(it) });
  items.push({ separator: true });
  items.push({ label: t(fav ? 'cl.unfav' : 'cl.fav'), icon: icon(fav ? 'clUnfav' : 'clFav'), action: () => toggleFavorite(it) });
  items.push({ label: t('cl.copy'), icon: icon('clCopy'), action: () => copyItem(it) });
  if (!store.doc) for (const x of items) if (!x.separator && x.label !== t(fav ? 'cl.unfav' : 'cl.fav')) x.disabled = true;
  return items;
}
const thumb = (it, size = 18) => `<img src="${svgUrl(it)}" width="${size}" height="${size}" style="width:${size}px;height:${size}px;object-fit:contain" alt="">`;
function catMenu() {
  const p = prefs();
  const L = getLang();
  // one line per category: the count goes at the right like a shortcut, not as a second line under the name
  const row = (id, label, ic, count) => ({ label, icon: ic, shortcut: String(count), checked: p.cat === id, action: () => setCategory(id) });
  return [
    row('all', t('cl.all'), icon('clAll'), allItems().length),
    row('favorites', t('cl.favorites'), icon('clFav'), p.favs.filter(itemById).length),
    row('recent', t('cl.recent'), icon('clRecent'), p.recent.filter(itemById).length),
    { separator: true },
    ...categories().map((c) => row(c.id, L === 'en' ? c.en : c.ko, thumb(itemById(c.icon)), c.count)),
  ];
}
export function setCategory(cat) {
  setPrefs({ cat });
  render();
  scroll.scrollTop = 0;
}

// ── grid ──
function baseItems(cat, p) {
  if (cat === 'favorites') return p.favs.map(itemById).filter(Boolean);
  if (cat === 'recent') return p.recent.map(itemById).filter(Boolean);
  if (cat === 'all') return allItems();
  return allItems().filter((x) => x.cat === cat);
}
function sectionsFor() {
  const p = prefs();
  const L = getLang();
  const base = baseItems(p.cat, p);
  if (query.trim()) { const r = search(query, base); return [{ id: 'results', title: t('cl.results', { n: r.length }), items: r }]; }
  if (p.cat === 'all') return categories().map((c) => ({ id: c.id, title: L === 'en' ? c.en : c.ko, icon: c.icon, items: base.filter((x) => x.cat === c.id) }));
  return [{ id: p.cat, title: null, items: base }];
}
function catLabel() {
  const p = prefs();
  if (p.cat === 'all') return { name: t('cl.all'), ic: icon('clAll'), n: allItems().length };
  if (p.cat === 'favorites') return { name: t('cl.favorites'), ic: icon('clFav'), n: p.favs.filter(itemById).length };
  if (p.cat === 'recent') return { name: t('cl.recent'), ic: icon('clRecent'), n: p.recent.filter(itemById).length };
  const c = categories().find((x) => x.id === p.cat);
  return c ? { name: catName(c.id, getLang()), ic: thumb(itemById(c.icon), 16), n: c.count } : { name: t('cl.all'), ic: icon('clAll'), n: allItems().length };
}
function gridWidth() { return Math.max(60, scroll.clientWidth - 12); }
export function render() {
  if (!dock) return;
  const c = catLabel();
  catBtn.innerHTML = `<span class="cl-cat-ico">${c.ic}</span><span class="cl-cat-name">${esc(c.name)}</span><span class="cl-cat-count">${c.n}</span><span class="cl-cat-chev">${icon('clChevron')}</span>`;
  catBtn.title = t('cl.category');
  input.placeholder = t('cl.searchPh');
  cols = columnsFor(gridWidth(), GAP);
  const favs = new Set(prefs().favs);
  const secs = sectionsFor();
  let html = '';
  for (const s of secs) {
    if (s.title) html += `<div class="cl-sec-h" data-sec="${s.id}">${s.icon ? `<span class="cl-sec-ico">${thumb(itemById(s.icon), 16)}</span>` : ''}<span class="cl-sec-t">${esc(s.title)}</span>${s.id !== 'results' ? `<span class="cl-sec-n">${s.items.length}</span>` : ''}</div>`;
    if (!s.items.length) { html += `<div class="cl-empty">${esc(t(prefs().cat === 'favorites' && !query ? 'cl.emptyFav' : prefs().cat === 'recent' && !query ? 'cl.emptyRecent' : 'cl.emptySearch'))}</div>`; continue; }
    const { sub, spans } = layoutRow(s.items.length, cols);
    html += `<div class="cl-grid" data-sec="${s.id}" data-sub="${sub}" style="grid-template-columns:repeat(${sub},minmax(0,1fr))">`;
    s.items.forEach((it, i) => {
      html += `<button type="button" class="cl-tile${favs.has(it.id) ? ' fav' : ''}${it.kind === 'bg' ? ' bg' : ''}" draggable="true" data-id="${it.id}" aria-label="${esc(itemName(it, getLang()))}" style="grid-column:span ${spans[i]}"><img alt="" draggable="false"></button>`;
    });
    html += '</div>';
  }
  scroll.querySelector('.cl-list').innerHTML = html;
  sizeTiles();
  lazy();
}
function sizeTiles() {
  const w = gridWidth();
  const tile = Math.floor((w - GAP * (cols - 1)) / cols);
  dock.style.setProperty('--cl-tile', `${tile}px`);
  dock.dataset.cols = String(cols);
}
function lazy() {
  io?.disconnect();
  const load = (b) => { const it = itemById(b.dataset.id); const img = b.firstElementChild; if (it && img && !img.getAttribute('src')) img.src = svgUrl(it); };
  if (typeof IntersectionObserver === 'undefined') { scroll.querySelectorAll('.cl-tile').forEach(load); return; }
  io = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { load(e.target); io.unobserve(e.target); } }, { root: scroll, rootMargin: '240px 0px' });
  scroll.querySelectorAll('.cl-tile').forEach((b) => io.observe(b));
}

// ── setup ──
function buildDock() {
  dock = $('imglib-dock');
  if (!dock) return false;
  dock.innerHTML = `<div class="cl-bar">
      <button type="button" class="cl-cat" id="cl-cat"></button>
      <label class="cl-search"><span class="cl-search-ico">${icon('clSearch')}</span><input type="search" id="cl-search" autocomplete="off" spellcheck="false"><button type="button" class="cl-clear" id="cl-clear" hidden>${icon('clClear')}</button></label>
    </div>
    <div class="cl-scroll" id="cl-scroll" tabindex="-1"><div class="cl-list"></div></div>`;
  scroll = $('cl-scroll'); catBtn = $('cl-cat'); input = $('cl-search');
  const clear = $('cl-clear');
  clear.title = t('cl.clearSearch');
  catBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const r = catBtn.getBoundingClientRect();
    window.ContextMenu?.show(r.left, r.bottom + 2, catMenu());
  });
  let timer = 0;
  input.addEventListener('input', () => { clear.hidden = !input.value; clearTimeout(timer); timer = setTimeout(() => { query = input.value; render(); scroll.scrollTop = 0; }, 120); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; input.dispatchEvent(new Event('input')); } });
  clear.addEventListener('click', (e) => { e.preventDefault(); input.value = ''; query = ''; clear.hidden = true; render(); input.focus(); });

  // tiles: click, context menu, drag, tooltip
  scroll.addEventListener('click', (e) => { const b = e.target.closest('.cl-tile'); if (b) activate(itemById(b.dataset.id)); });
  scroll.addEventListener('contextmenu', (e) => {
    const b = e.target.closest('.cl-tile');
    e.preventDefault();
    if (!b) return;
    e.stopPropagation();
    window.Tooltip?.hide();
    window.ContextMenu?.show(e.clientX, e.clientY, itemMenu(itemById(b.dataset.id)));
  });
  scroll.addEventListener('dragstart', (e) => {
    const b = e.target.closest('.cl-tile');
    if (!b) return;
    window.Tooltip?.hide();
    e.dataTransfer.setData(DRAG_MIME, b.dataset.id);
    e.dataTransfer.effectAllowed = 'copy';
    const img = b.firstElementChild;
    if (img?.complete && img.naturalWidth) e.dataTransfer.setDragImage(img, img.offsetWidth / 2, img.offsetHeight / 2);
  });
  let tipTimer = 0;
  scroll.addEventListener('pointerover', (e) => {
    const b = e.target.closest('.cl-tile');
    clearTimeout(tipTimer);
    if (!b) return;
    const it = itemById(b.dataset.id);
    const x = e.clientX, y = e.clientY;
    tipTimer = setTimeout(() => {
      const L = getLang();
      const other = L === 'en' ? it.ko : it.en;
      const hint = it.kind === 'bg' ? t('cl.tipBg') : t('cl.tipClip');
      window.Tooltip?.show(`${itemName(it, L)} (${other}) · ${catName(it.cat, L)} — ${hint}`, x, y);
    }, 380);
  });
  scroll.addEventListener('pointerout', (e) => { if (!e.relatedTarget?.closest?.('.cl-tile')) { clearTimeout(tipTimer); window.Tooltip?.hide(); } });

  new ResizeObserver(() => { const c = columnsFor(gridWidth(), GAP); if (c !== cols) render(); else sizeTiles(); }).observe(scroll);
  return true;
}

export function initImageLibrary() {
  // the shape tools section sits between the two (editor/shapeDock.js); a layout saved before it
  // existed gets it at about a quarter of the height
  const old = settings.get('leftStack');
  if (old?.weights && old.weights.shapes == null && old.weights.nav && old.weights.imglib) {
    const sum = old.weights.nav + old.weights.imglib;
    settings.set('leftStack', { ...old, weights: { nav: Math.round(old.weights.nav * 0.75), shapes: Math.round(sum * 0.25), imglib: Math.round(old.weights.imglib * 0.75) } });
  }
  // one section at a time, chosen on the panel's activity bar (editor/panelRails.js)
  stack = initPanelStack($('left-stack'), { key: 'leftStack', single: true, defaults: { weights: { nav: 45, shapes: 25, imglib: 30 }, folded: { nav: false, shapes: false, imglib: false }, active: 'nav' } });
  import('../editor/panelRails.js').then((m) => m.renderPanelRails()).catch(() => {});   // the activity bar marks the shown section
  if (!buildDock()) return;
  render();
  onLang(() => { render(); stack?.apply(); });
  settings.on('change', (k) => { if (k === '*') { stack?.reload(); render(); } });
  // drop onto the slide (canvas.js emits slide coordinates)
  canvas.on('drop', (e, at) => {
    const id = e.dataTransfer?.getData(DRAG_MIME);
    if (!id) return;
    const it = itemById(id);
    if (!it || !store.doc) return;
    if (e.shiftKey && it.mono) insertAsShape(it, at); else insertItem(it, at);
  });
  window.__cliplib = { prefs, render, insertItem, insertAsShape, setAsBackground, toggleFavorite, setCategory, activate, stack: () => stack, itemById };
}

/** Insert ▸ Image Library…: shows the left panel and the dock, focuses the search box. */
export async function focusImageLibrary() {
  const { ui } = await import('../editor/ui.js');
  if (!ui.panelOpen('left')) ui.togglePanel('left', true);
  if (stack?.isFolded('imglib')) stack.setFolded('imglib', false);
  requestAnimationFrame(() => { input?.focus(); input?.select(); });
}
