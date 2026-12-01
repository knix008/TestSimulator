// Review › Compare (PowerPoint "Compare" / "Revisions" pane): open a revised .myspeech / .pptx (or
// a saved version), list every difference, accept or reject each one (or all), end the review.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import * as P from '../io/platform.js';
import { bundleToDoc } from '../io/document.js';
import { confirmBox, alertBox, toast, progressBox } from '../editor/dialogs.js';
import { icon } from '../editor/uiIcons.js';
import { comparePresentations, applyChange, revertChange, changeMedia } from './diff.js';

export const review = { active: false, label: '', changes: [], status: new Map(), recs: new Map(), media: new Map(), cursor: -1 };

const KIND_ICON = {
  slideAdded: 'newSlide', slideRemoved: 'trash', slideMoved: 'sorter', notes: 'notes', layout: 'layout', background: 'background', transition: 'transition',
  animations: 'animate', hidden: 'hide', elementAdded: 'plus', elementRemoved: 'minus', elementMoved: 'mover', textChanged: 'text', formatChanged: 'format',
  theme: 'theme', size: 'sizeSlide', title: 'document', master: 'master',
};

/** Review › Compare…: pick the revised presentation. */
export async function compareWithFile() {
  if (!store.doc) return;
  const [f] = await P.pickFiles({ filters: P.FILTERS.presentation });
  if (!f) return;
  // the password question first: the progress popup stays above every dialog
  let bytes;
  try { bytes = await (await import('./protect.js')).decryptIfNeeded(f.bytes, f.name); } catch (e) { alertBox(t('msg.openFailed', { msg: e.message || e }), { kind: 'error', detail: f.name }); return; }
  if (!bytes) return;
  const pg = progressBox(t('dlg.opening'), { cancellable: false });
  try {
    const bundle = await P.openDocumentBytes(bytes, f.name);
    const { doc, media } = bundleToDoc(bundle);
    pg.close();
    startReview(doc, media, f.name);
  } catch (e) { alertBox(t('msg.openFailed', { msg: e.message || e }), { kind: 'error', detail: f.name }); } finally { pg.close(); }
}

/** Starts reviewing the differences between the open presentation and `other`. */
export async function startReview(other, media, label) {
  review.active = true;
  review.label = label || '';
  review.changes = comparePresentations(store.doc, other);
  review.status = new Map(review.changes.map((c) => [c.id, 'pending']));
  review.recs = new Map();
  review.media = media || new Map();
  review.cursor = -1;
  const tab = document.querySelector('#bottom-tabs .panel-tab[data-tab="revisions"]');
  if (tab) tab.hidden = false;
  (await import('../editor/ui.js')).ui.setBottomTab('revisions');
  if (!review.changes.length) toast(t('rev.identical'), { kind: 'ok' });
  redraw();
}

function bringMedia(c, doc) {
  for (const id of changeMedia(c)) {
    const m = review.media.get(id);
    if (!m) continue;
    if (!store.media.has(id)) store.media.set(id, { ...m, url: m.url || URL.createObjectURL(new Blob([m.data], { type: m.mime })) });
    doc.media[id] = { mime: m.mime, name: m.name || '' };
  }
}

export function accept(id) {
  const c = review.changes.find((x) => x.id === id);
  if (!c || review.status.get(id) === 'accepted') return false;
  let rec = null;
  store.change(t('rev.accept'), (d) => { rec = applyChange(d, c); if (rec) bringMedia(c, d); });
  if (!rec) { toast(t('rev.cantApply')); review.status.set(id, 'rejected'); redraw(); return false; }
  review.recs.set(id, rec);
  review.status.set(id, 'accepted');
  afterApply(c);
  return true;
}
export function reject(id) {
  const c = review.changes.find((x) => x.id === id);
  if (!c) return;
  if (review.status.get(id) === 'accepted') {
    const rec = review.recs.get(id);
    store.change(t('rev.reject'), (d) => revertChange(d, c, rec));
    review.recs.delete(id);
    afterApply(c);
  }
  review.status.set(id, 'rejected');
  redraw();
}
export function acceptAll() {
  const pending = review.changes.filter((c) => review.status.get(c.id) === 'pending');
  if (!pending.length) return 0;
  let n = 0;
  store.change(t('rev.acceptAll'), (d) => {
    for (const c of pending) {
      const rec = applyChange(d, c);
      if (rec) { bringMedia(c, d); review.recs.set(c.id, rec); review.status.set(c.id, 'accepted'); n++; } else review.status.set(c.id, 'rejected');
    }
  });
  afterApply(null);
  return n;
}
export function rejectAll() {
  const accepted = review.changes.filter((c) => review.status.get(c.id) === 'accepted').reverse();
  if (accepted.length) store.change(t('rev.rejectAll'), (d) => { for (const c of accepted) { revertChange(d, c, review.recs.get(c.id)); review.recs.delete(c.id); } });
  for (const c of review.changes) review.status.set(c.id, 'rejected');
  afterApply(null);
}
function afterApply(c) {
  store._master = null;
  if (!store.doc.slides.some((s) => s.id === store.slideId)) store.slideId = store.doc.slides[0]?.id;
  if (c?.slideId && store.doc.slides.some((s) => s.id === c.slideId)) store.goto(c.slideId);
  store.emit('slide');
  redraw();
}

export async function endReview({ ask = true } = {}) {
  const pending = review.changes.filter((c) => review.status.get(c.id) === 'pending').length;
  if (ask && pending && !(await confirmBox(t('rev.endConfirm', { n: pending })))) return false;
  review.active = false;
  review.changes = [];
  review.status.clear();
  review.recs.clear();
  for (const m of review.media.values()) if (m.url) setTimeout(() => URL.revokeObjectURL(m.url), 1000);
  review.media = new Map();
  const { ui } = await import('../editor/ui.js');
  const tab = document.querySelector('#bottom-tabs .panel-tab[data-tab="revisions"]');
  if (tab) tab.hidden = true;
  const pane = document.querySelector('#revisions-pane');
  if (pane) pane.innerHTML = '';
  if (ui.bottomTab === 'revisions') ui.setBottomTab('notes');
  store.emit('slide');
  return true;
}

export function goTo(dir) {
  const list = review.changes.filter((c) => review.status.get(c.id) === 'pending');
  if (!list.length) return null;
  const i = list.findIndex((c) => c.id === review.changes[review.cursor]?.id);
  const c = list[((i < 0 ? (dir > 0 ? -1 : 0) : i) + dir + list.length) % list.length];
  focus(c);
  return c;
}
function focus(c) {
  review.cursor = review.changes.indexOf(c);
  if (c.slideId && store.doc.slides.some((s) => s.id === c.slideId)) {
    store.goto(c.slideId);
    if (c.elId && store.slide.elements.some((e) => e.id === c.elId)) store.select([c.elId]);
  }
  redraw();
}

export function describe(c) {
  const what = t(`rev.k.${c.kind}`);
  const parts = [];
  if (c.slideNo) parts.push(t('co.slideN', { n: c.slideNo }));
  if (c.name) parts.push(c.name);
  return { what, where: parts.join(' › '), detail: c.detail || '' };
}

/** Pending changes on a slide (for the markers on the canvas). */
export const pendingOn = (slideId) => (review.active ? review.changes.filter((c) => c.slideId === slideId && review.status.get(c.id) === 'pending') : []);

function redraw() {
  renderRevisionsPane();
  import('../editor/canvas.js').then((m) => m.canvas.drawOverlay());
}

export function renderRevisionsPane(pane = document.querySelector('#revisions-pane')) {
  if (!pane || pane.hidden) return;
  pane.innerHTML = '';
  if (!review.active) { pane.innerHTML = `<div class="dlg-hint" style="padding:10px">${icon('info')} ${escapeHtml(t('rev.noReview'))}</div>`; return; }
  const counts = { pending: 0, accepted: 0, rejected: 0 };
  for (const s of review.status.values()) counts[s]++;
  const bar = document.createElement('div');
  bar.className = 'rev-toolbar';
  const mk = (ic, label, fn, cls = '') => { const b = document.createElement('button'); b.type = 'button'; b.className = `ibtn ${cls}`; b.title = label; b.innerHTML = `${icon(ic)}<span>${escapeHtml(label)}</span>`; b.addEventListener('click', fn); return b; };
  const info = document.createElement('span');
  info.className = 'rev-info';
  info.innerHTML = `${icon('replaceAll')}<b>${escapeHtml(review.label)}</b><span>${escapeHtml(t('rev.counts', counts))}</span>`;
  const sp = document.createElement('span'); sp.style.flex = '1';
  bar.append(info, sp,
    mk('chevronLeft', t('rev.prev'), () => goTo(-1)), mk('chevronRight', t('rev.next'), () => goTo(1)),
    mk('check', t('rev.acceptAll'), () => acceptAll(), 'rev-accept-all'), mk('close', t('rev.rejectAll'), () => rejectAll(), 'rev-reject-all'),
    mk('stop', t('rev.end'), () => endReview(), 'danger rev-end'));
  pane.appendChild(bar);
  const list = document.createElement('div');
  list.className = 'rev-list';
  if (!review.changes.length) list.innerHTML = `<div class="dlg-hint">${icon('check')} ${escapeHtml(t('rev.identical'))}</div>`;
  review.changes.forEach((c, k) => {
    const st = review.status.get(c.id);
    const d = describe(c);
    const row = document.createElement('div');
    row.className = `rev-item ${st}${review.cursor === k ? ' on' : ''}`;
    row.dataset.id = c.id;
    row.dataset.kind = c.kind;
    row.innerHTML = `<span class="rev-ico">${icon(KIND_ICON[c.kind] || 'info')}</span><div class="rev-txt"><div><b>${escapeHtml(d.what)}</b> <span class="rev-where">${escapeHtml(d.where)}</span></div>${d.detail ? `<div class="rev-detail">${escapeHtml(d.detail)}</div>` : ''}</div><span class="badge ${st === 'accepted' ? 'green' : st === 'rejected' ? '' : 'amber'}">${escapeHtml(t(`rev.s.${st}`))}</span><div class="ibtn-row"></div>`;
    const acts = row.querySelector('.ibtn-row');
    const a = mk('check', t('rev.accept'), (e) => { e.stopPropagation(); accept(c.id); }, 'rev-accept');
    const r = mk('close', t('rev.reject'), (e) => { e.stopPropagation(); reject(c.id); }, 'rev-reject');
    a.disabled = st === 'accepted';
    r.disabled = st === 'rejected';
    acts.append(a, r);
    row.addEventListener('click', () => focus(c));
    list.appendChild(row);
  });
  pane.appendChild(list);
}

export function initCompare() {
  document.addEventListener('msm-bottom-tab', (e) => { if (e.detail === 'revisions') renderRevisionsPane(); });
}
