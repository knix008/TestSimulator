// Co-authoring and comments on screen: avatars of the people in the deck (menu bar, slide
// thumbnails), their coloured frames "X is editing" on the canvas, and the comment markers.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { icon } from '../editor/uiIcons.js';
import { findElement } from '../core/model.js';
import { drawCommentPins } from './comments.js';
import { state, onPresence, initials, othersOn } from './coauthor.js';
import { pendingOn, describe as describeChange } from './compare.js';

/** canvas.drawOverlay calls this after the selection: comment pins + co-authors' frames. */
export function drawCollabOverlay(ov, P, slide, canvas) {
  if (!slide) return;
  drawCommentPins(ov, P, slide, canvas);
  if (slide.isMaster) return;
  const z = canvas.zoom || 1;
  // Compare: a marker on each object (or the slide) with pending revisions
  const marks = new Map();
  for (const c of pendingOn(slide.id)) { const k = c.kind === 'elementAdded' ? '' : c.elId || ''; marks.set(k, [...(marks.get(k) || []), c]); }
  for (const [elId, list] of marks) {
    const f = elId ? findElement(slide, elId) : null;
    const p = f ? P(f.el.x, f.el.y) : P(0, 0);
    const m = document.createElement('div');
    m.className = 'rev-marker';
    m.style.left = `${p.x}px`; m.style.top = `${p.y}px`;
    m.textContent = String(list.length);
    m.title = list.map((c) => describeChange(c).what).join(', ');
    ov.appendChild(m);
  }
  for (const o of othersOn(slide.id)) {
    if (!o.el) continue;
    const f = findElement(slide, o.el);
    if (!f) continue;
    const e = f.el;
    const p = P(e.x, e.y);
    const box = document.createElement('div');
    box.className = 'co-frame';
    box.style.cssText = `left:${p.x - 3}px;top:${p.y - 3}px;width:${e.w * z + 6}px;height:${e.h * z + 6}px;transform:rotate(${e.rot || 0}deg);--co:${o.color};`;
    box.innerHTML = `<span class="co-frame-tag">${escapeHtml(t('co.editingBy', { name: o.name }))}</span>`;
    ov.appendChild(box);
  }
}

function avatarHtml(o, small = false) {
  return `<span class="co-avatar${small ? ' small' : ''}" style="background:${escapeHtml(o.color)}" title="${escapeHtml(o.name)}">${escapeHtml(initials(o.name))}</span>`;
}

function slideNo(id) { return (store.doc?.slides.findIndex((s) => s.id === id) ?? -1) + 1; }

/** The avatars in the menu bar (left of the panel buttons). */
function renderMenubar() {
  let box = document.querySelector('#collab-avatars');
  const bar = document.querySelector('#menubar');
  if (!bar) return;
  if (!box) {
    box = document.createElement('div');
    box.id = 'collab-avatars';
    box.className = 'co-avatars';
    bar.insertBefore(box, bar.querySelector('.menubar-panels'));
  }
  const others = state.others;
  box.hidden = !others.length;
  box.innerHTML = '';
  if (!others.length) return;
  const seen = new Set();
  for (const o of others) {
    if (seen.has(o.session)) continue;
    seen.add(o.session);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'co-avatar-btn';
    b.dataset.session = o.session;
    b.innerHTML = avatarHtml(o);
    const n = slideNo(o.slide);
    b.title = n ? t('co.onSlide', { name: o.name, n }) : o.name;
    b.addEventListener('click', () => { if (o.slide && store.doc?.slides.some((s) => s.id === o.slide)) store.goto(o.slide); });
    box.appendChild(b);
  }
  const label = document.createElement('span');
  label.className = 'co-count';
  label.textContent = t('co.count', { n: seen.size });
  box.appendChild(label);
}

/** Small avatars on the thumbnails of the slides someone else is on. */
function decorateThumbs() {
  const list = document.querySelector('#slides-list');
  if (!list) return;
  for (const row of list.querySelectorAll('.thumb-row[data-id]')) {
    const who = othersOn(row.dataset.id);
    let dots = row.querySelector('.thumb-avatars');
    if (!who.length) { dots?.remove(); row.classList.remove('co-busy'); continue; }
    if (!dots) { dots = document.createElement('div'); dots.className = 'thumb-avatars'; (row.querySelector('.thumb-box') || row).appendChild(dots); }
    dots.innerHTML = who.map((o) => avatarHtml(o, true)).join('');
    dots.title = who.map((o) => o.name).join(', ');
    row.classList.add('co-busy');
    row.style.setProperty('--co', who[0].color);
  }
}

/** "X is editing this slide" over the canvas. */
function renderSlideBadge() {
  const area = document.querySelector('#editor-area');
  if (!area) return;
  let badge = document.querySelector('#co-slide-badge');
  const who = store.slide ? othersOn(store.slide.id) : [];
  if (!who.length || store.view !== 'normal') { badge?.remove(); return; }
  if (!badge) { badge = document.createElement('div'); badge.id = 'co-slide-badge'; badge.className = 'co-slide-badge'; area.appendChild(badge); }
  badge.innerHTML = `${who.map((o) => avatarHtml(o, true)).join('')}<span>${escapeHtml(t('co.slideEditedBy', { names: who.map((o) => o.name).join(', ') }))}</span>`;
  badge.style.setProperty('--co', who[0].color);
}

/** Status bar: a library-bound deck saved to its file while "also save to the database" is off —
 *  its library copy is older than the file. Icon + tooltip; a click runs Save to Library. */
function renderLibStale() {
  const bar = document.querySelector('#status-bar');
  if (!bar) return;
  let el = document.querySelector('#st-libstale');
  const show = !!(store.doc && store.dbRef && store.libStale);
  if (!show) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('span');
    el.id = 'st-libstale';
    el.className = 'status-item status-btn lib-stale';
    el.addEventListener('click', () => import('./library.js').then((m) => m.saveToLibrary({ quiet: true })));
    const anchor = document.querySelector('#st-saved');
    if (anchor) bar.insertBefore(el, anchor); else bar.appendChild(el);
  }
  el.innerHTML = `${icon('db')}<span class="lib-stale-dot">!</span>`;
  el.title = t('lib.staleTip');
}

export function initCollabUi() {
  for (const ev of ['libStale', 'doc', 'dirty']) store.on(ev, () => renderLibStale());
  const refresh = () => { renderMenubar(); decorateThumbs(); renderSlideBadge(); };
  onPresence(async () => { refresh(); (await import('../editor/canvas.js')).canvas.drawOverlay(); });
  store.on('slide', () => requestAnimationFrame(refresh));
  store.on('doc', () => requestAnimationFrame(refresh));
  const list = document.querySelector('#slides-list');
  if (list) new MutationObserver(() => { if (state.others.length) decorateThumbs(); }).observe(list, { childList: true });
}
