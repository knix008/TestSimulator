// Comments (PowerPoint modern comments / Keynote comments): threads with replies, resolve /
// reopen, @mentions, anchored to an object or to a point on the slide, the Comments pane (bottom
// panel tab) with filter, previous / next, delete (this / all on the slide / all in the
// document) and show / hide of the comment markers on the canvas.
//
// Model (Architecture.md § Extension: collab):
//   slide.comments[] = { id, author, text, time, x, y, target: elementId|null, resolved,
//                        mentions: [name], replies: [{ id, author, text, time, mentions }] }
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { uid, escapeHtml } from '../core/util.js';
import { findElement } from '../core/model.js';
import { icon } from '../editor/uiIcons.js';
import { confirmBox, toast } from '../editor/dialogs.js';
import { colorOf, initials } from './coauthor.js';
import * as CS from './collabStore.js';

export const view = { filter: 'all', scope: 'slide', objectId: null, activeId: null, drafts: new Map(), editing: null, history: new Set() };
const me = () => { const d = settings.get('db') || {}; return d.owner || settings.get('author') || 'Me'; };
export const markersShown = () => (settings.get('collab') || {}).showMarkers !== false;
export function setMarkers(on) { settings.patch('collab', { showMarkers: on }); store.emit('slide'); }

// ── people for @mentions: library users + everyone in the document's comments + me ──
let _users = [];
export async function refreshUsers() {
  try { _users = (await CS.users()).map((u) => u.name); } catch { _users = []; }
  return _users;
}
export function knownPeople() {
  const set = new Set(_users);
  set.add(me());
  if (store.doc?.author) set.add(store.doc.author);
  for (const s of store.doc?.slides || []) for (const c of s.comments || []) { set.add(c.author); for (const r of c.replies || []) set.add(r.author); }
  set.delete(''); set.delete(undefined);
  return [...set].sort((a, b) => a.localeCompare(b));
}

/** @mentions in a text: known names first (they may contain spaces), then any other @word. */
export function parseMentions(text, people = knownPeople()) {
  const out = [];
  let rest = String(text || '');
  for (const p of [...people].sort((a, b) => b.length - a.length)) {
    if (!p) continue;
    const re = new RegExp(`@${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u');
    if (re.test(rest)) { out.push(p); rest = rest.replace(new RegExp(re.source, 'gu'), ' '); }
  }
  for (const m of rest.matchAll(/@([\p{L}\p{N}_.-]+)/gu)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}
function markup(text, mentions) {
  let html = escapeHtml(text);
  for (const m of [...(mentions || [])].sort((a, b) => b.length - a.length)) html = html.split(escapeHtml(`@${m}`)).join(`<span class="cm-mention">@${escapeHtml(m)}</span>`);
  return html;
}

// ── model operations (all undoable) ──
function anchorPoint(slide, c) {
  if (c.target) { const f = findElement(slide, c.target); if (f) return { x: f.el.x + f.el.w, y: f.el.y }; }
  return { x: c.x, y: c.y };
}
export function addComment(text, { slideId = store.slideId, target = undefined, x, y } = {}) {
  const s = store.doc.slides.find((q) => q.id === slideId);
  if (!s || !String(text).trim()) return null;
  if (target === undefined) target = store.selection[0] || null;
  const el = target ? findElement(s, target)?.el : null;
  const n = s.comments.filter((c) => !c.target).length;
  const c = { id: uid('c'), author: me(), text: String(text).trim(), time: new Date().toISOString(), x: x ?? (el ? el.x + el.w : 40 + n * 28), y: y ?? (el ? el.y : 40), target: el ? el.id : null, resolved: false, mentions: parseMentions(text), replies: [] };
  store.change(t('cmd.comment'), () => { s.comments.push(c); });
  view.activeId = c.id;
  notifyMentions(c.mentions);
  return c;
}
export function findComment(id) {
  for (const s of store.doc?.slides || []) { const c = (s.comments || []).find((x) => x.id === id); if (c) return { slide: s, c }; }
  return null;
}
export function reply(id, text) {
  const f = findComment(id);
  if (!f || !String(text).trim()) return null;
  const r = { id: uid('r'), author: me(), text: String(text).trim(), time: new Date().toISOString(), mentions: parseMentions(text) };
  store.change(t('cm.reply'), () => { f.c.replies.push(r); if (f.c.resolved) f.c.resolved = false; });
  notifyMentions(r.mentions);
  return r;
}
export function setResolved(id, resolved) {
  const f = findComment(id);
  if (f) store.change(resolved ? t('cm.resolve') : t('cm.reopen'), () => { f.c.resolved = resolved; });
}
/** Anyone may edit a memo or reply; each edit is recorded as { by, time, prev } in it.edits
 *  (oldest first), so the pane can show who changed it and what it said before. */
export function editText(id, replyId, text) {
  const f = findComment(id);
  if (!f) return;
  const next = String(text).trim();
  const cur = replyId ? f.c.replies.find((r) => r.id === replyId) : f.c;
  if (!cur || !next || next === cur.text) return;
  store.change(t('cm.edit'), () => {
    const it = replyId ? f.c.replies.find((r) => r.id === replyId) : f.c;
    if (!it) return;
    (it.edits ||= []).push({ by: me(), time: new Date().toISOString(), prev: it.text });
    it.text = next; it.mentions = parseMentions(next);
  });
}

export function deleteComment(id, replyId = null) {
  const f = findComment(id);
  if (!f) return;
  store.change(t('cm.delete'), () => {
    if (replyId) f.c.replies = f.c.replies.filter((r) => r.id !== replyId);
    else f.slide.comments = f.slide.comments.filter((c) => c.id !== id);
  });
  if (!replyId && view.activeId === id) view.activeId = null;
}
export function deleteAllOnSlide(slideId = store.slideId) {
  const s = store.doc.slides.find((q) => q.id === slideId);
  if (s?.comments.length) store.change(t('cm.deleteSlide'), () => { s.comments = []; });
}
export function deleteAllInDoc() {
  store.change(t('cm.deleteAll'), (d) => { for (const s of d.slides) s.comments = []; });
  view.activeId = null;
}
export function moveComment(id, x, y) {
  const f = findComment(id);
  if (f) store.change(t('cm.move'), () => { f.c.x = Math.round(x); f.c.y = Math.round(y); f.c.target = null; });
}
function notifyMentions(names) {
  if (!names?.length) return;
  toast(t('cm.mentioned', { names: names.map((n) => `@${n}`).join(', ') }), { kind: 'ok' });
}

/** Every comment in document order: [{ slide, slideNo, c }]. */
export function allComments(filter = view.filter) {
  const out = [];
  (store.doc?.slides || []).forEach((s, i) => { for (const c of s.comments || []) if (matches(c, filter)) out.push({ slide: s, slideNo: i + 1, c }); });
  return out;
}
function matches(c, filter) {
  if (filter === 'open') return !c.resolved;
  if (filter === 'resolved') return !!c.resolved;
  if (filter === 'mine') return c.author === me() || (c.replies || []).some((r) => r.author === me());
  if (filter === 'mentions') return (c.mentions || []).includes(me()) || (c.replies || []).some((r) => (r.mentions || []).includes(me()));
  return true;
}
/** Previous / next comment (dir -1 / 1) across slides; goes there and returns it. */
export function navigate(dir) {
  const list = allComments();
  if (!list.length) { toast(t('cm.none')); return null; }
  let i = list.findIndex((x) => x.c.id === view.activeId);
  if (i < 0) {
    const cur = store.slideIndex;
    i = dir > 0 ? list.findIndex((x) => x.slideNo - 1 >= cur) - 1 : list.findIndex((x) => x.slideNo - 1 >= cur);
    if (i < -1) i = dir > 0 ? -1 : list.length;
  }
  const next = list[(i + dir + list.length) % list.length];
  activate(next.c.id);
  return next.c;
}
export function activate(id) {
  const f = findComment(id);
  if (!f) return;
  view.activeId = id;
  if (store.slideId !== f.slide.id) store.goto(f.slide.id);
  if (f.c.target && findElement(f.slide, f.c.target)) store.select([f.c.target]);
  store.emit('commentActive', id);
  renderCommentsPane();
  requestAnimationFrame(() => document.querySelector(`.cm-thread[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }));
}

// ── canvas markers (called from canvas.drawOverlay) ──
export function drawCommentPins(ov, P, slide, canvas) {
  if (!markersShown() || !slide || slide.isMaster) return;
  (slide.comments || []).forEach((cm, i) => {
    const pin = document.createElement('div');
    pin.className = `comment-pin${cm.resolved ? ' resolved' : ''}${view.activeId === cm.id ? ' active' : ''}${cm.target ? ' anchored' : ''}`;
    pin.dataset.id = cm.id;
    pin.textContent = cm.replies?.length ? `${i + 1}·${cm.replies.length}` : String(i + 1);
    pin.style.setProperty('--pin', colorOf(cm.author));
    pin.title = `${cm.author}: ${cm.text}${cm.replies?.length ? `\n+${cm.replies.length} ${t('cm.replies')}` : ''}`;
    const a = anchorPoint(slide, cm);
    const p = P(a.x, a.y);
    pin.style.left = `${p.x}px`; pin.style.top = `${p.y}px`;
    pin.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      const x0 = ev.clientX, y0 = ev.clientY;
      let moved = false;
      pin.setPointerCapture?.(ev.pointerId);
      const mv = (e2) => {
        if (!moved && Math.hypot(e2.clientX - x0, e2.clientY - y0) < 4) return;
        moved = true;
        pin.style.left = `${p.x + e2.clientX - x0}px`; pin.style.top = `${p.y + e2.clientY - y0}px`;
      };
      const up = (e2) => {
        pin.removeEventListener('pointermove', mv); pin.removeEventListener('pointerup', up);
        if (moved && !store.readOnly) { const z = canvas.zoom || 1; moveComment(cm.id, a.x + (e2.clientX - x0) / z, a.y + (e2.clientY - y0) / z); }
        else { view.activeId = cm.id; canvas.emit('comment', cm); activate(cm.id); }
      };
      pin.addEventListener('pointermove', mv);
      pin.addEventListener('pointerup', up);
    });
    ov.appendChild(pin);
  });
}

// ── the Comments pane ──
function avatar(name) {
  return `<span class="cm-avatar" style="background:${colorOf(name)}" title="${escapeHtml(name)}">${escapeHtml(initials(name))}</span>`;
}
const when = (iso) => { try { return new Date(iso).toLocaleString(getLang()); } catch { return ''; } };

/** A textarea with @mention suggestions. */
function mentionBox(placeholder, key) {
  const wrap = document.createElement('div');
  wrap.className = 'cm-input';
  const ta = document.createElement('textarea');
  ta.placeholder = placeholder;
  ta.dataset.draft = key;
  ta.value = view.drafts.get(key) || '';
  const pop = document.createElement('div');
  pop.className = 'cm-suggest';
  pop.hidden = true;
  let items = [], sel = 0;
  const close = () => { pop.hidden = true; items = []; };
  const pick = (name) => {
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, pos).replace(/@([^\s@]*)$/, `@${name} `);
    ta.value = before + ta.value.slice(pos);
    ta.selectionStart = ta.selectionEnd = before.length;
    view.drafts.set(key, ta.value);
    close();
    ta.focus();
  };
  const update = () => {
    view.drafts.set(key, ta.value);
    const m = /@([^\s@]*)$/.exec(ta.value.slice(0, ta.selectionStart));
    if (!m) { close(); return; }
    const q = m[1].toLowerCase();
    items = knownPeople().filter((n) => n.toLowerCase().includes(q)).slice(0, 8);
    if (!items.length) { close(); return; }
    sel = 0;
    pop.innerHTML = items.map((n, i) => `<div class="cm-sug${i === sel ? ' on' : ''}" data-i="${i}">${avatar(n)}<span>${escapeHtml(n)}</span></div>`).join('');
    pop.hidden = false;
  };
  pop.addEventListener('mousedown', (e) => { const it = e.target.closest('.cm-sug'); if (it) { e.preventDefault(); pick(items[Number(it.dataset.i)]); } });
  ta.addEventListener('input', update);
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (!pop.hidden && items.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; pop.querySelectorAll('.cm-sug').forEach((x, i) => x.classList.toggle('on', i === sel)); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(items[sel]); return; }
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); wrap.dispatchEvent(new CustomEvent('submit')); }
  });
  ta.addEventListener('blur', () => setTimeout(close, 150));
  wrap.append(ta, pop);
  wrap.textarea = ta;
  wrap.clear = () => { ta.value = ''; view.drafts.delete(key); };
  return wrap;
}

function btn(ic, label, onClick, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `ibtn ${cls}`;
  b.title = label;
  b.innerHTML = `${icon(ic)}<span>${escapeHtml(label)}</span>`;
  b.addEventListener('click', onClick);
  return b;
}
function iconBtn(ic, title, onClick, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `ibtn ${cls}`;
  b.title = title;
  b.innerHTML = icon(ic);
  b.addEventListener('click', onClick);
  return b;
}

function threadCard(entry, showSlide) {
  const { c, slideNo } = entry;
  const card = document.createElement('div');
  card.className = `cm-thread${c.resolved ? ' resolved' : ''}${view.activeId === c.id ? ' active' : ''}`;
  card.dataset.id = c.id;
  const tgt = c.target ? findElement(entry.slide, c.target)?.el : null;
  const anchorLabel = c.target ? (tgt?.name || tgt?.type || t('cm.object')) : t('cm.slideMemo');
  const histKey = (it) => `${c.id}:${it.id}`;
  const editedHtml = (it) => {
    const ed = it.edits || [];
    if (!ed.length) return '';
    const last = ed[ed.length - 1];
    const open = view.history.has(histKey(it));
    const rows = open ? `<div class="cm-history">${[...ed].reverse().map((e) => `<div class="cm-hist-row"><div class="cm-hist-head">${avatar(e.by)}<span class="cm-author">${escapeHtml(e.by)}</span><span class="cm-time">${escapeHtml(when(e.time))}</span></div><div class="cm-hist-prev" title="${escapeHtml(t('cm.histBefore'))}">${escapeHtml(e.prev)}</div></div>`).join('')}<div class="cm-hist-row origin"><div class="cm-hist-head">${avatar(it.author)}<span class="cm-author">${escapeHtml(it.author)}</span><span class="cm-time">${escapeHtml(when(it.time))}</span><span class="cm-hist-tag">${escapeHtml(t('cm.histCreated'))}</span></div></div></div>` : '';
    return `<button type="button" class="cm-edited${open ? ' on' : ''}" data-hist="${escapeHtml(histKey(it))}" title="${escapeHtml(t('cm.histShow'))}">${icon('history')}<span>${escapeHtml(t('cm.editedBy', { name: last.by, time: when(last.time), n: ed.length }))}</span></button>${rows}`;
  };
  const entryHtml = (it, isReply) => `<div class="cm-entry${isReply ? ' reply' : ''}" data-reply="${isReply ? escapeHtml(it.id) : ''}">${avatar(it.author)}<div class="cm-body"><div class="cm-head"><span class="cm-author">${escapeHtml(it.author)}</span><span class="cm-time">${escapeHtml(when(it.time))}</span><span class="cm-acts"></span></div><div class="cm-text">${markup(it.text, it.mentions)}</div>${editedHtml(it)}</div></div>`;
  card.innerHTML = `<div class="cm-meta">${showSlide ? `<span class="badge">${escapeHtml(t('co.slideN', { n: slideNo }))}</span>` : ''}<span class="badge ${c.target ? 'amber' : ''}">${icon(c.target ? 'shape' : 'comment')}${escapeHtml(anchorLabel)}</span>${c.resolved ? `<span class="badge green">${icon('check')}${escapeHtml(t('cm.resolved'))}</span>` : ''}</div>`
    + entryHtml(c, false) + (c.replies || []).map((r) => entryHtml(r, true)).join('');
  // per-entry actions: edit (anyone; the edit is recorded with the editor's name), delete
  card.querySelectorAll('.cm-edited').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const k = b.dataset.hist;
    if (view.history.has(k)) view.history.delete(k); else view.history.add(k);
    renderCommentsPane();
  }));
  card.querySelectorAll('.cm-entry').forEach((row) => {
    const rid = row.dataset.reply || null;
    const it = rid ? c.replies.find((r) => r.id === rid) : c;
    const acts = row.querySelector('.cm-acts');
    if (!store.readOnly) acts.appendChild(iconBtn('pen', t('cm.edit'), (e) => { e.stopPropagation(); view.editing = { id: c.id, reply: rid }; renderCommentsPane(); }));
    acts.appendChild(iconBtn('trash', t('cm.delete'), (e) => { e.stopPropagation(); deleteComment(c.id, rid); }, 'danger'));
    if (view.editing && view.editing.id === c.id && view.editing.reply === rid) {
      const box = mentionBox('', `edit:${c.id}:${rid || ''}`);
      if (!view.drafts.has(`edit:${c.id}:${rid || ''}`)) box.textarea.value = it.text;
      const save = btn('check', t('btn.ok'), () => { editText(c.id, rid, box.textarea.value); box.clear(); view.editing = null; }, 'primary');
      const cancel = btn('close', t('btn.cancel'), () => { box.clear(); view.editing = null; renderCommentsPane(); });
      box.addEventListener('submit', () => save.click());
      const bar = document.createElement('div'); bar.className = 'cm-reply-row'; bar.append(box, save, cancel);
      row.querySelector('.cm-text').replaceWith(bar);
    }
  });
  // reply + resolve
  const foot = document.createElement('div');
  foot.className = 'cm-reply-row';
  const box = mentionBox(t('cm.replyPh'), `reply:${c.id}`);
  const send = btn('comment', t('cm.reply'), () => { if (reply(c.id, box.textarea.value)) box.clear(); }, 'primary');
  box.addEventListener('submit', () => send.click());
  const res = c.resolved ? btn('refresh', t('cm.reopen'), () => setResolved(c.id, false)) : btn('check', t('cm.resolve'), () => setResolved(c.id, true));
  res.classList.add('cm-resolve');
  foot.append(box, send, res);
  card.appendChild(foot);
  card.addEventListener('click', (e) => { if (e.target.closest('button, textarea, .cm-suggest')) return; activate(c.id); });
  return card;
}

/** Draws the Comments pane (#comments-pane). Keeps drafts and the focused box across redraws. */
export function renderCommentsPane(pane = document.querySelector('#comments-pane')) {
  if (!pane || pane.hidden || !store.doc) return;
  // "this object" follows the slide: another slide shows that slide's memos again
  if (view.scope === 'object' && view.objectId && !findElement(store.slide, view.objectId)) { view.scope = 'slide'; view.objectId = null; }
  const focused = document.activeElement?.dataset?.draft;
  const caret = focused ? document.activeElement.selectionStart : 0;
  pane.innerHTML = '';
  pane.classList.add('cm-pane');
  // toolbar
  const bar = document.createElement('div');
  bar.className = 'cm-toolbar';
  const sel = (opts, value, on, title) => {
    const s = document.createElement('select');
    s.title = title;
    for (const [v, l] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = l; s.appendChild(o); }
    s.value = value;
    s.addEventListener('change', () => on(s.value));
    s.addEventListener('keydown', (e) => e.stopPropagation());
    return s;
  };
  bar.append(
    btn('comment', t('cm.new'), () => { const ta = pane.querySelector('.cm-new textarea'); ta?.focus(); }),
    iconBtn('chevronLeft', t('cm.prev'), () => navigate(-1)),
    iconBtn('chevronRight', t('cm.next'), () => navigate(1)),
    sel([['slide', t('cm.scopeSlide')], ['all', t('cm.scopeAll')], ['object', t('cm.scopeObject')]], view.scope, (v) => { view.scope = v; if (v === 'object') view.objectId = store.selection[0] || view.objectId; renderCommentsPane(); }, t('cm.scope')),
    sel([['all', t('cm.fAll')], ['open', t('cm.fOpen')], ['resolved', t('cm.fResolved')], ['mine', t('cm.fMine')], ['mentions', t('cm.fMentions')]], view.filter, (v) => { view.filter = v; renderCommentsPane(); }, t('cm.filter')),
  );
  const markers = btn(markersShown() ? 'eye' : 'eyeOff', t('cm.markers'), () => setMarkers(!markersShown()));
  markers.classList.toggle('on', markersShown());
  markers.classList.add('cm-markers');
  const del = btn('trash', t('cm.deleteMenu'), () => {
    const r = del.getBoundingClientRect();
    window.ContextMenu.show(r.left, r.bottom + 2, [
      { label: t('cm.deleteThis'), icon: icon('comment'), disabled: !view.activeId, action: () => deleteComment(view.activeId) },
      { label: t('cm.deleteObject'), icon: icon('shape'), disabled: !objectForDelete(), action: () => confirmDeleteObject(objectForDelete()) },
      { label: t('cm.deleteSlide'), icon: icon('slide'), action: () => confirmDeleteSlide() },
      { label: t('cm.deleteAll'), icon: icon('trash'), action: () => confirmDeleteAll() },
    ]);
  }, 'danger');
  del.classList.add('cm-delete');
  const spacer = document.createElement('span');
  spacer.style.flex = '1';
  bar.append(spacer, markers, del);
  pane.appendChild(bar);
  // threads
  const list = document.createElement('div');
  list.className = 'cm-list';
  const objId = view.scope === 'object' ? (view.objectId || store.selection[0] || null) : null;
  const entries = allComments().filter((x) => (view.scope === 'all' ? true : view.scope === 'object' ? !!objId && x.c.target === objId : x.slide.id === store.slideId));
  if (!entries.length) list.innerHTML = `<div class="dlg-hint cm-empty">${icon('info')} ${escapeHtml(view.scope === 'object' && !objId ? t('cm.noObject') : view.scope === 'slide' ? t('msg.noComments') : t('cm.none'))}</div>`;
  for (const e of entries) list.appendChild(threadCard(e, true));
  // new comment
  const add = document.createElement('div');
  add.className = 'cm-add cm-new';
  const target = (objId || store.selection[0]) ? findElement(store.slide, objId || store.selection[0])?.el : null;
  const box = mentionBox(target ? t('cm.newOnObject', { name: target.name || target.type }) : t('msg.commentPh'), 'new');
  const post = btn('comment', t('btn.send'), () => { if (addComment(box.textarea.value, objId ? { target: objId } : {})) box.clear(); }, 'primary');
  post.classList.add('cm-post');
  box.addEventListener('submit', () => post.click());
  add.append(box, post);
  pane.append(list, add);
  if (focused) {
    const ta = pane.querySelector(`textarea[data-draft="${CSS.escape(focused)}"]`);
    if (ta) { ta.focus(); try { ta.selectionStart = ta.selectionEnd = Math.min(caret, ta.value.length); } catch { /* */ } }
  }
}

// ── memos of one object (the element context menu: Add / View / Delete Memos) ──
/** The memos attached to an element (on the current slide). */
export function memosOf(elId) {
  const s = store.slide;
  return elId && s ? (s.comments || []).filter((c) => c.target === elId) : [];
}
function objectForDelete() {
  const id = view.scope === 'object' ? (view.objectId || store.selection[0]) : (findComment(view.activeId)?.c.target || store.selection[0]);
  return id && memosOf(id).length ? id : null;
}
/** Review › New Memo (Ctrl+Alt+M), context menu › Add Memo: a memo on the selected object (or the slide). */
export async function newMemo() {
  const { ui } = await import('../editor/ui.js');
  view.scope = store.selection[0] ? 'object' : 'slide';
  view.objectId = store.selection[0] || null;
  ui.setBottomTab('comments');
  setTimeout(() => document.querySelector('#comments-pane .cm-new textarea')?.focus(), 40);
}
/** Context menu › View Memos: the list narrowed to that object, its first memo opened. */
export async function viewMemos(elId) {
  const { ui } = await import('../editor/ui.js');
  view.scope = 'object';
  view.objectId = elId;
  ui.setBottomTab('comments');
  const first = memosOf(elId)[0];
  if (first) activate(first.id); else renderCommentsPane();
}
export async function confirmDeleteObject(elId) {
  const list = memosOf(elId);
  if (!list.length) return false;
  const el = findElement(store.slide, elId)?.el;
  if (!(await confirmBox(t('cm.deleteObjectConfirm', { n: list.length, name: el?.name || el?.type || '' })))) return false;
  store.change(t('cm.deleteObject'), () => { store.slide.comments = store.slide.comments.filter((c) => c.target !== elId); });
  view.activeId = null;
  return true;
}
export async function confirmDeleteSlide() {
  const n = (store.slide?.comments || []).length;
  if (!n || !(await confirmBox(t('cm.deleteSlideConfirm', { n })))) return false;
  deleteAllOnSlide();
  return true;
}
export async function confirmDeleteAll() {
  if (!(await confirmBox(t('cm.deleteAllConfirm')))) return false;
  deleteAllInDoc();
  return true;
}

/** Insert › Comment: opens the pane and focuses the new-comment box (anchored to the selection). */
export async function newComment() { return newMemo(); }
