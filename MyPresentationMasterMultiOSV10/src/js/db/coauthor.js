// Co-authoring through the library database (PowerPoint co-authoring / Keynote collaboration):
//  * presence: every open library deck sends a heartbeat (who, colour, slide / object being
//    edited); the others are shown as avatars in the menu bar, on slide thumbnails and as a
//    coloured frame "X is editing" around the object on the canvas;
//  * sync: the newest revision is polled (web: also BroadcastChannel between tabs); a newer one is
//    merged into this window with a three-way merge (merge.js; base = the last revision this
//    window synced with) — real conflicts open the conflict dialog;
//  * AutoSave: a deck others can edit is saved a few seconds after each change (a conflict on save
//    pulls, merges and saves again).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { uid, escapeHtml, debounce } from '../core/util.js';
import { normalizeDoc } from '../core/model.js';
import { bundleToDoc } from '../io/document.js';
import * as CS from './collabStore.js';
import { merge3 } from './merge.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { icon } from '../editor/uiIcons.js';
import { currentUser, loadDeck, saveToLibrary, isDbConfigured } from './library.js';
import { coauthorEnabled } from './savePolicy.js';
import { sessions } from '../core/sessions.js';

const PALETTE = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6', '#84cc16'];
export const opts = () => ({ autoSync: true, pollSec: 3, ...(settings.get('collab') || {}) });

export function colorOf(name) {
  let h = 0;
  for (const ch of String(name || '?')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = [...parts[0]];
  if (parts.length === 1) return (/[가-힣]/.test(first[0]) ? first.slice(-2) : first.slice(0, 2)).join('').toUpperCase();
  return ([...parts[0]][0] + [...parts.at(-1)][0]).toUpperCase();
}

export const state = {
  session: uid('w'),
  others: [],          // [{ session, name, color, slide, el, beat }]
  pulling: null,
  timer: null,
  tick: 0,
  lastError: '',
};
const listeners = new Set();
export const onPresence = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const notify = () => { for (const fn of listeners) try { fn(state.others); } catch (e) { console.error(e); } };

const myColor = () => opts().color || colorOf(currentUser());
/** Co-authoring runs only when the user lets saves use the database (Settings › Database › "Also save
 *  to the database", and a database is configured). Otherwise it is idle: no heartbeats, no polling,
 *  no automatic saves — the library is written only by the explicit Save to Library / Share. */
export const enabled = () => coauthorEnabled({ alsoToDb: !!settings.get('saveAlsoToDb'), configured: isDbConfigured() });
const active = () => enabled() && !!(store.doc && store.dbRef && store.dbRef.id);
const writable = () => active() && (store.dbRef.owner === currentUser() || store.dbRef.shared >= 2 || !store.dbRef.owner);

/** Called by library.js after a save: the saved document is the new base. */
export function synced() {
  if (!active()) return;
  store.coBase = JSON.stringify(store.doc);
  // a document saved to the library for the first time starts co-authoring now
  if (!state.timer || lastDeck !== store.dbRef.id) { lastDeck = store.dbRef.id; restart(); }
}

/** People editing the given slide (and which object). */
export const othersOn = (slideId) => state.others.filter((o) => o.slide === slideId);

// ── presence: one heartbeat per open library tab (inactive tabs too, so switching tabs is not
// "leaving"); the key is this window's session id + the tab id ──
const tabKey = (s) => `${state.session}-${s ? s.id : 'main'}`;
/** Every open tab bound to a library deck: [{ key, deck, slide, sel, active }]. */
function boundTabs() {
  if (!enabled()) return [];
  const list = sessions.list.length ? sessions.list : [null];
  const out = [];
  for (const s of list) {
    const on = !s || s.active;
    const ref = on ? store.dbRef : s.get('dbRef');
    const doc = on ? store.doc : s.get('doc');
    if (!ref?.id || !doc) continue;
    out.push({ key: tabKey(s), deck: ref.id, slide: (on ? store.slideId : s.get('slideId')) || '', sel: ((on ? store.selection : s.get('selection')) || [])[0] || '', active: on });
  }
  return out;
}
const beating = new Map(); // key → deck we sent heartbeats for
export const presenceKeys = () => [...beating.keys()];

async function beat() {
  const tabs = boundTabs();
  // tabs that closed or now hold another deck: say goodbye
  for (const [key, deck] of [...beating]) {
    if (!tabs.some((x) => x.key === key && x.deck === deck)) { beating.delete(key); CS.presence({ deck, session: key, name: currentUser(), leave: true }).catch(() => {}); }
  }
  let seen = false;
  for (const tab of tabs) {
    try {
      const rows = await CS.presence({ deck: tab.deck, session: tab.key, name: currentUser(), color: myColor(), slide: tab.sel ? `${tab.slide}/${tab.sel}` : tab.slide, leave: false });
      beating.set(tab.key, tab.deck);
      if (!tab.active) continue;
      seen = true;
      state.others = rows.filter((r) => !String(r.session).startsWith(`${state.session}-`)).map((r) => { const [sl, el] = String(r.slide || '').split('/'); return { ...r, slide: sl, el: el || null, color: r.color || colorOf(r.name) }; });
      state.lastError = '';
    } catch (e) { state.lastError = String(e.message || e); }
  }
  if (!seen) state.others = [];
  notify();
}
function leaveAll() {
  for (const [key, deck] of beating) CS.presence({ deck, session: key, name: currentUser(), leave: true }).catch(() => {});
  beating.clear();
}
const beatSoon = debounce(() => { if (active()) { beat(); CS.announce({ type: 'presence', deck: store.dbRef.id }); } }, 400);

/**
 * Brings a newer revision in. Returns 'none' (up to date), 'updated' (no local changes: replaced),
 * 'merged', 'cancelled' (conflict dialog closed) or 'deleted'.
 */
export function pull({ interactive = true } = {}) {
  if (!active()) return Promise.resolve('none');
  if (!state.pulling) state.pulling = doPull(interactive).finally(() => { state.pulling = null; });
  return state.pulling;
}

async function doPull(interactive) {
  const ref = store.dbRef;
  let h;
  try { h = await CS.head(ref.id); } catch (e) { state.lastError = String(e.message || e); return 'none'; }
  if (h.deleted) { toast(t('co.deleted'), { kind: 'error' }); return 'deleted'; }
  if (h.revision <= ref.revision) return 'none';
  // an encrypted deck is opened with this window's password (asked only if it was changed)
  const bundle = await loadDeck(ref.id, { password: store.encryptPassword, remember: false });
  if (!bundle) return 'cancelled';
  if (store.dbRef?.id !== ref.id) return 'none'; // another deck (tab) is active now
  const { doc: theirs, media } = bundleToDoc(bundle);
  for (const [id, m] of media) if (!store.media.has(id)) store.media.set(id, { ...m, url: URL.createObjectURL(new Blob([m.data], { type: m.mime })) });
  const by = h.editor || '?';
  if (!store.dirty || !store.coBase) {
    apply(theirs, t('co.updatedBy', { name: by }));
    store.dbRef = { ...store.dbRef, revision: h.revision };
    store.coBase = JSON.stringify(store.doc);
    store.setDirty(false);
    toast(t('co.updatedBy', { name: by }));
    return 'updated';
  }
  const base = JSON.parse(store.coBase);
  const theirsJson = JSON.parse(JSON.stringify(theirs));
  let r = merge3(base, JSON.parse(JSON.stringify(store.doc)), theirsJson);
  if (r.conflicts.length) {
    const resolutions = interactive ? await conflictDialog(r.conflicts, theirsJson, by) : null;
    if (!resolutions) return 'cancelled';
    if (store.dbRef?.id !== ref.id) return 'none';
    // the document may have changed while the dialog was open: merge again with the answers
    r = merge3(base, JSON.parse(JSON.stringify(store.doc)), theirsJson, resolutions);
  }
  apply(r.doc, t('co.mergedWith', { name: by }));
  store.dbRef = { ...store.dbRef, revision: h.revision };
  store.coBase = JSON.stringify(normalizeDoc(theirsJson));
  store.setDirty(true);
  toast(t('co.mergedWith', { name: by }), { kind: 'ok' });
  return 'merged';
}

/** Replaces the document's content as one undoable step, keeping the current slide when it still exists. */
function apply(next, label) {
  const keepSlide = store.slideId;
  store.change(label, (d) => {
    const n = normalizeDoc(JSON.parse(JSON.stringify(next)));
    for (const k of Object.keys(d)) delete d[k];
    Object.assign(d, n);
  }, { force: true });
  store._master = null;
  if (!store.doc.slides.some((s) => s.id === keepSlide)) store.slideId = store.doc.slides[0]?.id;
  store.selection = store.selection.filter((id) => store.slide?.elements.some((e) => e.id === id));
  store.emit('slide');
  store.emit('selection');
}

function preview(v) {
  if (v == null) return `<i>${escapeHtml(t('co.deletedValue'))}</i>`;
  if (typeof v === 'string') return escapeHtml(v.slice(0, 120));
  if (v.paragraphs) return escapeHtml(v.paragraphs.map((p) => (p.runs || []).map((r) => r.text).join('')).join(' / ').slice(0, 120));
  if (typeof v === 'object' && v.type && v.id) return escapeHtml(`${v.name || v.type}`);
  const s = JSON.stringify(v);
  return `<code>${escapeHtml(s.length > 120 ? `${s.slice(0, 117)}…` : s)}</code>`;
}

function describe(c, doc) {
  const n = c.slideId && c.slideId !== '__master' ? (doc.slides.findIndex((s) => s.id === c.slideId) + 1) : 0;
  const where = [];
  if (c.slideId === '__master') where.push(t('cmd.viewMaster'));
  else if (n) where.push(t('co.slideN', { n }));
  if (c.scope === 'element') where.push(c.name || '');
  if (c.scope === 'comment') where.push(t('bottom.comments'));
  const what = c.kind === 'deletedTheirs' ? t('co.kDeletedTheirs') : c.kind === 'deletedMine' ? t('co.kDeletedMine') : t('co.kEdit', { key: c.key || '' });
  return `${where.filter(Boolean).join(' › ')} — ${what}`;
}

/** The conflict dialog: per conflict keep mine / use theirs. Resolves to { [id]: 'mine'|'theirs' } or null. */
export function conflictDialog(conflicts, theirs, by) {
  const choice = Object.fromEntries(conflicts.map((c) => [c.id, 'mine']));
  const wrap = document.createElement('div');
  wrap.className = 'co-conflicts';
  wrap.innerHTML = `<div class="dlg-msg-row"><span class="dlg-msg-icon">${icon('warning')}</span><div class="dlg-msg">${escapeHtml(t('co.conflictMsg', { name: by, n: conflicts.length }))}</div></div>`;
  const list = document.createElement('div');
  list.className = 'co-conflict-list';
  conflicts.forEach((c, i) => {
    const row = document.createElement('div');
    row.className = 'co-conflict';
    row.dataset.id = c.id;
    row.innerHTML = `<div class="co-c-head">${icon('warning')}<b>${escapeHtml(describe(c, theirs))}</b></div>`
      + `<label class="co-c-opt"><input type="radio" name="co${i}" value="mine" checked><span class="co-c-lbl">${icon('user')}${escapeHtml(t('co.keepMine'))}</span><span class="co-c-val">${preview(c.mine)}</span></label>`
      + `<label class="co-c-opt"><input type="radio" name="co${i}" value="theirs"><span class="co-c-lbl">${icon('share')}${escapeHtml(t('co.useTheirs', { name: by }))}</span><span class="co-c-val">${preview(c.theirs)}</span></label>`;
    row.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', () => { choice[c.id] = inp.value; }));
    list.appendChild(row);
  });
  wrap.appendChild(list);
  const setAll = (v) => { for (const c of conflicts) choice[c.id] = v; list.querySelectorAll(`input[value="${v}"]`).forEach((x) => { x.checked = true; }); return false; };
  const ctx = openDialog({ id: 'co-conflict', title: t('co.conflictTitle'), icon: 'warning', size: 'l', body: wrap, closeValue: null, buttons: [
    { label: t('co.allMine'), icon: 'user', left: true, action: () => setAll('mine') },
    { label: t('co.allTheirs'), icon: 'share', left: true, action: () => setAll('theirs') },
    { label: t('btn.cancel'), value: null },
    { label: t('co.applyMerge'), icon: 'check', primary: true, action: () => ({ ...choice }) },
  ] });
  return ctx.result;
}

// ── AutoSave of shared decks ──
let saving = false;
const autoSave = debounce(async () => {
  if (!active() || !store.dirty || !writable() || !opts().autoSync || saving || store.readOnly) return;   // active() includes the DB setting
  if ((await import('../editor/canvas.js')).canvas.editing) { autoSave(); return; }
  if (store.dbRef.shared < 2 && !state.others.length) return; // a private deck nobody else has open: normal saving
  saving = true;
  try {
    let r = await saveToLibrary({ silent: true });
    if (r === 'conflict') {
      const p = await pull({ interactive: true });
      if (p === 'merged' || p === 'updated') r = await saveToLibrary({ silent: true });
    }
  } finally { saving = false; }
}, 2500);

async function tickNow() {
  state.tick++;
  if (state.tick % 2 === 1) await beat();
  if (active() && !saving) await pull({ interactive: true });
}

export function restart() {
  clearInterval(state.timer);
  state.timer = null;
  state.others = [];
  notify();
  if (!boundTabs().length) { if (beating.size) beat(); return; }
  state.tick = 0;
  beat();
  state.timer = setInterval(tickNow, Math.max(1, Number(opts().pollSec) || 3) * 1000);
}

let lastDeck = null;
export function initCoauthor() {
  // the DB setting decides whether co-authoring runs at all
  settings.on('change', (k) => { if (k === 'saveAlsoToDb' || k === 'db' || k === '*') { if (!enabled()) beating.clear(); restart(); } });
  store.on('doc', () => {
    lastDeck = store.dbRef?.id || null;
    // store.coBase (JSON of the document at store.dbRef.revision) is a per-document store field, so
    // it follows tab switches; it is set when a document is loaded, not when its tab comes back
    if (store.coKey !== store.recoveryId) { store.coKey = store.recoveryId; store.coBase = active() ? JSON.stringify(store.doc) : null; }
    else if (active() && !store.coBase) store.coBase = JSON.stringify(store.doc);
    restart();
  });
  store.on('slide', beatSoon);
  store.on('selection', beatSoon);
  store.on('change', () => autoSave());
  CS.onAnnounce((msg) => {
    if (!active() || msg?.deck !== store.dbRef.id) return;
    if (msg.type === 'saved' && msg.revision > store.dbRef.revision) pull({ interactive: true });
    if (msg.type === 'presence') beat();
  });
  sessions.on('closed', () => restart());
  window.addEventListener('pagehide', leaveAll);
}

/** For tests and the status line. */
export function status() { return { active: active(), session: state.session, others: state.others, base: !!store.coBase, error: state.lastError }; }
