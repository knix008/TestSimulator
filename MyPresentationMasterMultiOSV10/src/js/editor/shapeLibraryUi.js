// Shape Library (Keynote) and My Shapes (package fillline): a categorised, searchable gallery of
// 300+ shapes that insert as editable freeforms, and the user's own saved shapes ("Save to My
// Shapes", kept in the settings and inserted again from the same gallery).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, L } from '../core/i18n.js';
import { uid, deepClone, escapeHtml } from '../core/util.js';
import { makeElement, walkElements } from '../core/model.js';
import { LIBRARY, LIBRARY_CATS, searchLibrary, libraryThumb, libraryPath, libraryShape } from '../render/shapeLibrary.js';
import { renderSlide } from '../render/render.js';
import { openDialog, promptBox, toast } from './dialogs.js';
import { icon } from './uiIcons.js';
import { flStyleNode } from './flStyles.js';
import * as ops from './ops.js';

const CAT_ICON = { objects: 'flShapeLibrary', animals: 'flShapeLibrary', nature: 'flShapeLibrary' };

/** Inserts a library shape as an editable freeform (evenodd outline), centred, 200 px on its long side. */
export function insertLibraryShape(id, { x = null, y = null, size = 200 } = {}) {
  const item = libraryShape(id);
  if (!item || !store.doc) return null;
  const { d, box } = libraryPath(item);
  const k = size / Math.max(box.w, box.h, 1);
  const w = Math.max(4, Math.round(box.w * k)), h = Math.max(4, Math.round(box.h * k));
  const el = makeElement('freeform', {
    name: L(item), path: d, closed: true, fillRule: 'evenodd',
    x: x ?? Math.round((store.doc.size.w - w) / 2), y: y ?? Math.round((store.doc.size.h - h) / 2), w, h,
    fill: { type: 'solid', color: 'theme:accent1' }, line: { color: 'theme:accent1', width: 0, dash: 'solid', head: 'none', tail: 'none' },
    libraryShape: id,
  });
  return ops.insertElement(el, { label: t('fl.shapeLibrary') });
}

// ── My Shapes ──
export const myShapes = () => (settings.get('myShapes') || []).filter((s) => s && Array.isArray(s.els));
/** Saves the selection (any shapes, freeforms, lines, groups, text boxes) to My Shapes. */
export async function saveToMyShapes(name) {
  const els = store.selected();
  if (!els.length) return null;
  const x0 = Math.min(...els.map((e) => e.x)), y0 = Math.min(...els.map((e) => e.y));
  const x1 = Math.max(...els.map((e) => e.x + e.w)), y1 = Math.max(...els.map((e) => e.y + e.h));
  if (name === undefined) name = await promptBox(t('fl.shapeName'), els.length === 1 ? (els[0].name || t('fl.myShape')) : t('fl.myShape'), { title: t('cmd.saveToMyShapes'), icon: 'flSaveShape' });
  if (name === null || name === undefined) return null;
  const copy = deepClone(els);
  walkElements(copy, (e) => { e.x -= x0; e.y -= y0; });
  const entry = { id: uid('ms'), name: String(name).trim() || t('fl.myShape'), w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0), els: copy, created: new Date().toISOString() };
  settings.set('myShapes', [...myShapes(), entry]);
  toast(t('fl.savedToMyShapes', { name: entry.name }), { kind: 'ok' });
  return entry;
}
export function removeMyShape(id) { settings.set('myShapes', myShapes().filter((s) => s.id !== id)); }
/** Inserts a saved shape (new ids, centred on the slide). */
export function insertMyShape(id) {
  const entry = myShapes().find((s) => s.id === id);
  if (!entry || !store.doc) return [];
  const dx = Math.round((store.doc.size.w - entry.w) / 2), dy = Math.round((store.doc.size.h - entry.h) / 2);
  const els = deepClone(entry.els);
  walkElements(els, (e) => { e.id = uid('e'); e.x += dx; e.y += dy; });
  store.change(t('fl.myShapes'), () => { store.slide.elements.push(...els); });
  store.select(els.map((e) => e.id));
  return els;
}
/** A My Shapes thumbnail (the slide renderer on a canvas the size of the saved shapes). */
function myShapeThumb(entry, size = 56) {
  const doc = { ...store.doc, size: { w: entry.w, h: entry.h } };
  const node = renderSlide({ id: `ms-${entry.id}`, elements: entry.els, background: { type: 'none' }, hideMaster: true }, doc, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id) });
  node.style.background = 'transparent';
  const k = size / Math.max(entry.w, entry.h);
  const box = document.createElement('div');
  box.style.cssText = `position:relative;width:${size}px;height:${size}px;overflow:hidden;pointer-events:none`;
  node.style.transformOrigin = '0 0';
  node.style.transform = `translate(${(size - entry.w * k) / 2}px,${(size - entry.h * k) / 2}px) scale(${k})`;
  node.style.position = 'absolute';
  box.appendChild(node);
  return box;
}

/** The Shape Library dialog (tab: a category id, 'my' or 'all'). */
export function shapeLibraryDialog(tab = 'all') {
  const st = { cat: tab, q: '' };
  const body = document.createElement('div');
  body.appendChild(flStyleNode());
  const search = document.createElement('input');
  search.type = 'search'; search.className = 'fl-lib-search'; search.placeholder = t('fl.searchShapes'); search.dataset.testid = 'fl-lib-search';
  search.addEventListener('keydown', (e) => e.stopPropagation());
  const wrap = document.createElement('div'); wrap.className = 'fl-lib';
  const cats = document.createElement('div'); cats.className = 'fl-lib-cats';
  const grid = document.createElement('div'); grid.className = 'fl-lib-grid'; grid.dataset.testid = 'fl-lib-grid';
  const catBtn = (id, label, ic) => {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.cat = id; b.title = label;
    b.innerHTML = `${icon(ic)}<span>${escapeHtml(label)}</span>`;
    b.addEventListener('click', () => { st.cat = id; draw(); });
    cats.appendChild(b);
  };
  catBtn('all', t('fl.allShapes'), 'flShapeLibrary');
  catBtn('my', t('fl.myShapes'), 'flMyShapes');
  for (const c of LIBRARY_CATS) catBtn(c.id, L(c), CAT_ICON[c.id] || 'flShapeLibrary');
  const draw = () => {
    cats.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.cat === st.cat));
    grid.innerHTML = '';
    if (st.cat === 'my') {
      const list = myShapes().filter((s) => !st.q || s.name.toLowerCase().includes(st.q.toLowerCase()));
      if (!list.length) grid.innerHTML = `<div class="fl-lib-empty">${escapeHtml(t('fl.noMyShapes'))}</div>`;
      for (const s of list) {
        const b = document.createElement('button');
        b.type = 'button'; b.title = s.name; b.dataset.myShape = s.id; b.style.width = '100%';
        const cell = document.createElement('div');   // the remove mark is a sibling: a click inside a <button> belongs to the button
        cell.style.cssText = 'position:relative;min-width:0';
        b.appendChild(myShapeThumb(s));
        b.addEventListener('click', () => { insertMyShape(s.id); ctx.close(); });
        const x = document.createElement('span');
        x.className = 'fl-lib-del'; x.title = t('fl.removeFromMyShapes'); x.innerHTML = icon('flRemoveShape');
        x.style.cssText = 'position:absolute;right:2px;top:2px;width:16px;height:16px;display:flex;cursor:pointer;z-index:1';
        x.dataset.testid = 'fl-my-remove';
        x.addEventListener('click', (e) => { e.stopPropagation(); removeMyShape(s.id); draw(); });
        cell.append(b, x);
        grid.appendChild(cell);
      }
      return;
    }
    const list = searchLibrary(st.q, st.cat === 'all' ? null : st.cat);
    if (!list.length) grid.innerHTML = `<div class="fl-lib-empty">${escapeHtml(t('fl.noShapesFound'))}</div>`;
    for (const s of list) {
      const b = document.createElement('button');
      b.type = 'button'; b.title = L(s); b.dataset.shape = s.id;
      b.innerHTML = libraryThumb(s, 48, 'fll');
      b.addEventListener('click', () => { insertLibraryShape(s.id); ctx.close(); });
      grid.appendChild(b);
    }
  };
  search.addEventListener('input', () => { st.q = search.value; if (st.q && st.cat === 'my') { /* keep */ } else if (st.q) st.cat = 'all'; draw(); });
  wrap.append(cats, h2(grid));
  body.append(search, wrap);
  draw();
  const ctx = openDialog({ id: 'fl-shape-library', title: t('fl.shapeLibrary'), icon: 'flShapeLibrary', size: 'l', body, buttons: [{ label: t('btn.close'), value: null, icon: 'close' }] });
  return ctx;
}
const h2 = (x) => x;
void LIBRARY;
