// Selection Pane (left panel tab): the objects of the slide in z-order (front first), as a
// tree for groups. Click selects (Ctrl / Shift add), double-click renames, the eye shows /
// hides, the lock locks; drag rows to change the stacking order; Show All / Hide All.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { findElement, walkElements, plainText } from '../core/model.js';
import { SHAPES } from '../render/shapes.js';
import { L } from '../core/i18n.js';
import { icon } from './uiIcons.js';
import * as ops from './ops.js';

const collapsed = new Set();
const host = () => document.getElementById('selection-pane');
let dragId = null;

const TYPE_ICON = { shape: 'shape', text: 'text', line: 'line', image: 'image', table: 'table', chart: 'chart', media: 'video', freeform: 'pen', icon: 'icons', group: 'group', equation: 'equation', camera: 'camera', model3d: 'model3d' };
/** The name shown for an element (its name, else a type name with a number). */
export function displayName(e, i = 0) {
  if (e.name) return e.name;
  if (e.type === 'shape') return `${L(SHAPES.find((s) => s.id === e.shape)) || e.shape} ${i + 1}`;
  if (e.text) { const s = plainText(e.text).trim().split('\n')[0]; if (s) return s.slice(0, 40); }
  return `${t(`tx.type_${e.type}`) || e.type} ${i + 1}`;
}

let inkOnly = false;   // package show: list only ink objects
export function renderSelectionPane() {
  const el = host();
  if (!el || el.hidden) return;
  const s = store.slide;
  el.innerHTML = '';
  if (!s) return;
  const bar = document.createElement('div');
  bar.className = 'sp-bar';
  const btn = (ic, label, fn, id) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ibtn'; if (id) b.id = id; b.title = label; b.innerHTML = `${icon(ic)}<span>${escapeHtml(label)}</span>`; b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', fn); return b; };
  bar.append(
    btn('eye', t('tx.showAll'), () => setAllHidden(false), 'selpane-showall'),
    btn('eyeOff', t('tx.hideAll'), () => setAllHidden(true), 'selpane-hideall'),
    btn('forward', '', () => ops.zOrder('forward')), btn('backward', '', () => ops.zOrder('backward')),
    btn('drawTab', t('ink.filter'), () => { inkOnly = !inkOnly; renderSelectionPane(); }, 'selpane-ink'),   // package show: find ink objects
  );
  bar.querySelector('#selpane-ink').classList.toggle('on', inkOnly);
  bar.lastChild.title = t('cmd.backward'); bar.lastChild.previousSibling.title = t('cmd.forward');
  el.appendChild(bar);
  const list = document.createElement('div');
  list.className = 'sp-list';
  list.setAttribute('role', 'tree');
  const hasInkIn = (e) => e.type === 'ink' || (e.type === 'group' && (e.children || []).some(hasInkIn));
  const addRows = (els, depth, parent) => {
    // front first: the reverse of the array order
    [...els].filter((e) => !inkOnly || hasInkIn(e)).reverse().forEach((e, ri) => {
      const idxInList = els.length - 1 - ri;
      const row = document.createElement('div');
      row.className = `sp-row${store.selection.includes(e.id) ? ' on' : ''}${e.hidden ? ' is-hidden' : ''}${e.locked ? ' is-locked' : ''}`;
      row.dataset.id = e.id;
      row.dataset.parent = parent?.id || '';
      row.setAttribute('role', 'treeitem');
      row.draggable = true;
      row.style.paddingLeft = `${6 + depth * 16}px`;
      const isGroup = e.type === 'group';
      const caret = isGroup ? `<button type="button" class="sp-caret" title="${escapeHtml(t('tx.expand'))}">${icon(collapsed.has(e.id) ? 'chevronRight' : 'caret')}</button>` : '<span class="sp-caret-sp"></span>';
      row.innerHTML = `${caret}<span class="sp-ico">${icon(TYPE_ICON[e.type] || 'shape')}</span><span class="sp-name" title="${escapeHtml(displayName(e, idxInList))}">${escapeHtml(displayName(e, idxInList))}</span>`
        + `<button type="button" class="sp-lock" title="${escapeHtml(t(e.locked ? 'cmd.unlock' : 'cmd.lock'))}">${icon(e.locked ? 'lock' : 'unlock')}</button>`
        + `<button type="button" class="sp-eye" title="${escapeHtml(t(e.hidden ? 'tx.show' : 'tx.hide'))}">${icon(e.hidden ? 'eyeOff' : 'eye')}</button>`;
      row.querySelector('.sp-caret')?.addEventListener('click', (ev) => { ev.stopPropagation(); if (collapsed.has(e.id)) collapsed.delete(e.id); else collapsed.add(e.id); renderSelectionPane(); });
      row.querySelector('.sp-eye').addEventListener('click', (ev) => { ev.stopPropagation(); ops.updateEl(e.id, t(e.hidden ? 'tx.show' : 'tx.hide'), (x) => { x.hidden = !x.hidden; }); });
      row.querySelector('.sp-lock').addEventListener('click', (ev) => { ev.stopPropagation(); ops.updateEl(e.id, t(e.locked ? 'cmd.unlock' : 'cmd.lock'), (x) => { x.locked = !x.locked; }); });
      row.addEventListener('click', (ev) => {
        if (ev.ctrlKey || ev.metaKey || ev.shiftKey) store.select([e.id], { toggle: true });
        else store.select([e.id]);
      });
      row.addEventListener('dblclick', (ev) => { ev.stopPropagation(); rename(row, e); });
      row.addEventListener('keydown', (ev) => { if (ev.key === 'F2') rename(row, e); });
      row.addEventListener('dragstart', (ev) => { dragId = e.id; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/x-msm-el', e.id); row.classList.add('dragging'); });
      row.addEventListener('dragend', () => { dragId = null; row.classList.remove('dragging'); });
      row.addEventListener('dragover', (ev) => {
        if (!dragId || dragId === e.id) return;
        const from = findElement(store.slide, dragId);
        if (!from || (from.parent?.id || '') !== (parent?.id || '')) return;
        ev.preventDefault();
        const r = row.getBoundingClientRect();
        const above = ev.clientY < r.top + r.height / 2;
        row.classList.toggle('drop-above', above); row.classList.toggle('drop-below', !above);
      });
      row.addEventListener('dragleave', () => row.classList.remove('drop-above', 'drop-below'));
      row.addEventListener('drop', (ev) => {
        ev.preventDefault();
        const above = row.classList.contains('drop-above');
        row.classList.remove('drop-above', 'drop-below');
        const id = ev.dataTransfer.getData('text/x-msm-el') || dragId;
        if (id && id !== e.id) moveInList(id, e.id, above);
      });
      list.appendChild(row);
      if (isGroup && !collapsed.has(e.id)) addRows(e.children || [], depth + 1, e);
    });
  };
  addRows(s.elements, 0, null);
  if (!s.elements.length) list.appendChild(Object.assign(document.createElement('div'), { className: 'dlg-hint', textContent: t('tx.noObjects') }));
  el.appendChild(list);
}

function rename(row, e) {
  const name = row.querySelector('.sp-name');
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.className = 'sp-rename';
  inp.value = e.name || name.textContent;
  name.replaceWith(inp);
  inp.focus(); inp.select();
  let done = false;
  const finish = (ok) => {
    if (done) return; done = true;
    const v = inp.value.trim();
    if (ok && v !== (e.name || '')) ops.updateEl(e.id, t('tx.rename'), (x) => { x.name = v; });
    else renderSelectionPane();
  };
  inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
  inp.addEventListener('blur', () => finish(true));
}

/** Drop `id` above / below `targetId` in the pane (the pane is front-first, the array back-first). */
export function moveInList(id, targetId, above) {
  store.change(t('i.order'), () => {
    const f = findElement(store.slide, id), g = findElement(store.slide, targetId);
    if (!f || !g || f.list !== g.list) return;
    const list = f.list;
    list.splice(list.indexOf(f.el), 1);
    const ti = list.indexOf(g.el);
    // above in the pane = in front = after in the array
    list.splice(above ? ti + 1 : ti, 0, f.el);
  });
}
export function setAllHidden(v) {
  store.change(t(v ? 'tx.hideAll' : 'tx.showAll'), () => walkElements(store.slide.elements, (e) => { e.hidden = v; }));
}

export function initSelectionPane() {
  const re = () => { if (!host()?.hidden) renderSelectionPane(); };
  store.on('selection', re); store.on('slide', re); store.on('change', re); store.on('doc', re);
}
