// Left panel: slide thumbnails (sections, drag to reorder, multi-select, hidden slides,
// animation / transition marks) and the outline view; also the slide sorter (light table).
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml, debounce } from '../core/util.js';
import { renderScaled } from '../render/render.js';
import { plainText, textFromPlain, slideIndex, titleElement, isTextEmpty } from '../core/model.js';
import * as ops from './ops.js';
import { slideThumbMenu } from './menus.js';
import { promptBox } from './dialogs.js';

const $ = (id) => document.getElementById(id);
const thumbCache = new Map();   // slide id → { json, node }
const collapsed = new Set();

function thumb(slide, width) {
  const key = `${width}|${store.doc.theme.id}|${JSON.stringify(slide)}|${JSON.stringify(store.doc.master)}|${store.doc.size.w}x${store.doc.size.h}`;
  const hit = thumbCache.get(`${slide.id}@${width}`);
  if (hit && hit.key === key) return hit.node;
  const node = renderScaled(slide, store.doc, width, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id), lang: getLang() });
  thumbCache.set(`${slide.id}@${width}`, { key, node });
  return node;
}

function sectionStarts() {
  const map = new Map();
  for (const s of store.doc.sections) map.set(s.start, s);
  return map;
}

export function renderSlidesList() {
  const box = $('slides-list');
  if (!store.doc || !box) return;
  const width = Math.max(80, box.clientWidth - 40);
  const frag = document.createDocumentFragment();
  const starts = sectionStarts();
  let curSec = null;
  store.doc.slides.forEach((s, i) => {
    const sec = starts.get(s.id);
    if (sec) {
      curSec = sec;
      const count = countInSection(sec);
      const row = document.createElement('div');
      row.className = `section-row${collapsed.has(sec.id) ? ' collapsed' : ''}`;
      row.innerHTML = `<span class="chev"><svg viewBox="0 0 24 24" width="14" height="14"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2"/></svg></span><span>${escapeHtml(sec.name)}</span><span class="count">${count}</span>`;
      row.addEventListener('click', () => { if (collapsed.has(sec.id)) collapsed.delete(sec.id); else collapsed.add(sec.id); renderSlidesList(); });
      row.addEventListener('dblclick', async () => { const n = await promptBox(t('msg.sectionName'), sec.name, { title: t('cmd.renameSection') }); if (n) store.change(t('cmd.renameSection'), (d) => { d.sections.find((x) => x.id === sec.id).name = n; }); });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        ContextMenu.show(e.clientX, e.clientY, [
          { label: t('cmd.renameSection'), icon: '', action: () => row.dispatchEvent(new MouseEvent('dblclick')) },
          { label: t('cmd.removeSection'), icon: '', action: () => store.change(t('cmd.removeSection'), (d) => { d.sections = d.sections.filter((x) => x.id !== sec.id); }) },
        ]);
      });
      frag.appendChild(row);
    }
    if (curSec && collapsed.has(curSec.id)) return;
    const row = document.createElement('div');
    row.className = `thumb-row${s.id === store.slideId && !store.editingMaster ? ' current' : ''}${store.slideSelection.includes(s.id) ? ' selected' : ''}${s.hidden ? ' hidden-slide' : ''}`;
    row.dataset.id = s.id;
    row.draggable = true;
    const num = document.createElement('div');
    num.className = 'thumb-num';
    num.innerHTML = `${i + 1}${s.animations?.length ? '<span class="anim-star" title="animations">★</span>' : ''}`;
    const box2 = document.createElement('div');
    box2.className = 'thumb-box';
    box2.appendChild(thumb(s, width));
    if (s.transition?.effect && s.transition.effect !== 'none') {
      const tr = document.createElement('span');
      tr.className = 'thumb-trans';
      tr.textContent = t(`fx.${s.transition.effect}`);
      box2.appendChild(tr);
    }
    row.append(num, box2);
    frag.appendChild(row);
  });
  if (store.editingMaster) {
    const row = document.createElement('div');
    row.className = 'thumb-row current';
    row.innerHTML = `<div class="thumb-num">M</div>`;
    const b = document.createElement('div');
    b.className = 'thumb-box';
    b.appendChild(renderScaled(store.masterSlide(), store.doc, width, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id) }));
    row.appendChild(b);
    frag.prepend(row);
  }
  box.replaceChildren(frag);
  box.querySelector('.thumb-row.current')?.scrollIntoView({ block: 'nearest' });
}

function countInSection(sec) {
  const d = store.doc;
  const start = slideIndex(d, sec.start);
  const nexts = d.sections.map((s) => slideIndex(d, s.start)).filter((i) => i > start);
  const end = nexts.length ? Math.min(...nexts) : d.slides.length;
  return end - start;
}

let anchorId = null;
export function initSlidesPanel() {
  const box = $('slides-list');
  box.addEventListener('click', (e) => {
    const row = e.target.closest('.thumb-row[data-id]');
    if (!row) return;
    const id = row.dataset.id;
    if (e.shiftKey && anchorId) {
      const ids = store.doc.slides.map((s) => s.id);
      const [a, b] = [ids.indexOf(anchorId), ids.indexOf(id)].sort((x, y) => x - y);
      store.slideSelection = ids.slice(a, b + 1);
      store.goto(id, { keepSlideSelection: true });
      store.emit('slideSelection');
    } else if (e.ctrlKey || e.metaKey) {
      const set = new Set(store.slideSelection);
      if (set.has(id) && set.size > 1) set.delete(id); else set.add(id);
      store.slideSelection = store.doc.slides.map((s) => s.id).filter((x) => set.has(x));
      store.goto(id, { keepSlideSelection: true });
      store.emit('slideSelection');
    } else { anchorId = id; store.goto(id); }
    box.focus();
  });
  box.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const row = e.target.closest('.thumb-row[data-id]');
    if (row && !store.slideSelection.includes(row.dataset.id)) store.goto(row.dataset.id);
    ContextMenu.show(e.clientX, e.clientY, slideThumbMenu());
  });
  box.addEventListener('keydown', (e) => {
    const i = store.slideIndex;
    if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); const s = store.doc.slides[i + 1]; if (s) store.goto(s.id); }
    else if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); const s = store.doc.slides[i - 1]; if (s) store.goto(s.id); }
    else if (e.key === 'Home') { e.preventDefault(); store.goto(store.doc.slides[0].id); }
    else if (e.key === 'End') { e.preventDefault(); store.goto(store.doc.slides.at(-1).id); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); import('./ui.js').then((m) => m.ui.deleteSlidesConfirm()); }
    else if (e.key === 'Enter') { e.preventDefault(); ops.addSlide(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); e.stopPropagation(); ops.copySlides(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); e.stopPropagation(); store.slideSelection = store.doc.slides.map((s) => s.id); store.emit('slideSelection'); }
  });
  // drag to reorder
  let dragIds = null;
  box.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.thumb-row[data-id]');
    if (!row) return;
    if (!store.slideSelection.includes(row.dataset.id)) store.goto(row.dataset.id);
    dragIds = [...store.slideSelection];
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-myspeech-slides', dragIds.join(','));
  });
  box.addEventListener('dragover', (e) => {
    if (!dragIds) return;
    e.preventDefault();
    box.querySelectorAll('.drop-before, .drop-after').forEach((r) => r.classList.remove('drop-before', 'drop-after'));
    const row = e.target.closest('.thumb-row[data-id]');
    if (!row) return;
    const r = row.getBoundingClientRect();
    row.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
  });
  box.addEventListener('drop', (e) => {
    if (!dragIds) return;
    e.preventDefault();
    const row = box.querySelector('.drop-before, .drop-after');
    if (row) {
      let idx = slideIndex(store.doc, row.dataset.id);
      if (row.classList.contains('drop-after')) idx++;
      ops.moveSlides(dragIds, idx);
    }
    dragIds = null;
    box.querySelectorAll('.drop-before, .drop-after').forEach((r) => r.classList.remove('drop-before', 'drop-after'));
  });
  box.addEventListener('dragend', () => { dragIds = null; box.querySelectorAll('.drop-before, .drop-after').forEach((r) => r.classList.remove('drop-before', 'drop-after')); });
  new ResizeObserver(debounce(() => renderSlidesList(), 120)).observe(box);
  const re = debounce(() => { renderSlidesList(); if (!$('outline-view').hidden) renderOutline(); if (!$('sorter-view').hidden) renderSorter(); }, 60);
  store.on('change', re); store.on('slide', re); store.on('slideSelection', re); store.on('doc', () => { thumbCache.clear(); re(); }); store.on('refit', re);
}

// ── outline ──
export function renderOutline() {
  const box = $('outline-view');
  if (!store.doc || box.hidden) return;
  if (box.contains(document.activeElement)) return;   // do not re-render under the caret
  box.innerHTML = '';
  store.doc.slides.forEach((s, i) => {
    const title = titleElement(s);
    const body = s.elements.find((e) => (e.placeholder === 'body' || e.placeholder === 'subtitle') && e.text) || s.elements.find((e) => e.text && e !== title && !isTextEmpty(e.text));
    const wrap = document.createElement('div');
    wrap.className = `ol-slide${s.id === store.slideId ? ' current' : ''}`;
    wrap.innerHTML = `<div class="ol-num">${i + 1}</div><div><div class="ol-title" contenteditable="${title ? 'true' : 'false'}"></div><div class="ol-body" contenteditable="${body ? 'true' : 'false'}"></div></div>`;
    const tEl = wrap.querySelector('.ol-title'), bEl = wrap.querySelector('.ol-body');
    tEl.textContent = title ? plainText(title.text) : t('untitled');
    bEl.textContent = body ? body.text.paragraphs.map((p) => '  '.repeat(p.level || 0) + p.runs.map((r) => r.text).join('')).join('\n') : '';
    tEl.addEventListener('focus', () => store.goto(s.id));
    bEl.addEventListener('focus', () => store.goto(s.id));
    tEl.addEventListener('blur', () => {
      if (!title) return;
      const v = tEl.textContent;
      if (v === plainText(title.text)) return;
      store.change(t('i.text'), () => { const p0 = title.text.paragraphs[0]; title.text.paragraphs = [{ ...p0, runs: [{ ...p0.runs[0], text: v }] }]; });
    });
    bEl.addEventListener('blur', () => {
      if (!body) return;
      const lines = bEl.innerText.replace(/\n$/, '').split('\n');
      const proto = body.text.paragraphs[0];
      store.change(t('i.text'), () => {
        body.text.paragraphs = lines.map((l) => ({ ...proto, level: Math.floor(/^\s*/.exec(l)[0].length / 2), runs: [{ ...proto.runs[0], text: l.trim() }] }));
      });
    });
    tEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); bEl.focus(); } });
    box.appendChild(wrap);
  });
}

// ── sorter (light table) ──
export function renderSorter() {
  const host = $('sorter-view');
  if (!store.doc || host.hidden) return;
  const grid = document.createElement('div');
  grid.className = 'sorter-grid';
  const w = 220;
  store.doc.slides.forEach((s, i) => {
    const it = document.createElement('div');
    it.className = `sorter-item${store.slideSelection.includes(s.id) ? ' selected' : ''}${s.hidden ? ' hidden-slide' : ''}`;
    it.dataset.id = s.id;
    it.draggable = true;
    const b = document.createElement('div');
    b.className = 'thumb-box';
    b.appendChild(thumb(s, w));
    const sec = store.doc.sections.find((x) => x.start === s.id);
    const cap = document.createElement('div');
    cap.className = 'cap';
    cap.innerHTML = `<b>${i + 1}</b>${sec ? `<span>§ ${escapeHtml(sec.name)}</span>` : ''}${s.transition.effect !== 'none' ? `<span>⇄ ${escapeHtml(t(`fx.${s.transition.effect}`))}</span>` : ''}${s.transition.advance.after ? `<span>⏱ ${s.transition.advance.after}s</span>` : ''}`;
    it.append(b, cap);
    it.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey) { const set = new Set(store.slideSelection); if (set.has(s.id)) set.delete(s.id); else set.add(s.id); store.slideSelection = [...set]; store.goto(s.id, { keepSlideSelection: true }); store.emit('slideSelection'); }
      else store.goto(s.id);
    });
    it.addEventListener('dblclick', () => import('./ui.js').then((m) => m.ui.setView('normal')));
    it.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!store.slideSelection.includes(s.id)) store.goto(s.id); ContextMenu.show(e.clientX, e.clientY, slideThumbMenu()); });
    grid.appendChild(it);
  });
  let drag = null;
  grid.addEventListener('dragstart', (e) => { const it = e.target.closest('.sorter-item'); if (!it) return; if (!store.slideSelection.includes(it.dataset.id)) store.goto(it.dataset.id); drag = [...store.slideSelection]; e.dataTransfer.setData('text/plain', 'slides'); });
  grid.addEventListener('dragover', (e) => { if (!drag) return; e.preventDefault(); grid.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before')); e.target.closest('.sorter-item')?.classList.add('drop-before'); });
  grid.addEventListener('drop', (e) => { if (!drag) return; e.preventDefault(); const it = grid.querySelector('.drop-before'); ops.moveSlides(drag, it ? slideIndex(store.doc, it.dataset.id) : store.doc.slides.length); drag = null; });
  host.replaceChildren(grid);
}
