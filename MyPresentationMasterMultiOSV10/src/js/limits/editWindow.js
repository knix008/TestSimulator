// package limits — View › Window › New Window: a second full editing window on the same document.
//
// The main window's store is the single source of truth. A second window is the whole editor
// (index.html?editwin=<n>&host=<id>&sid=<session>) with its own current slide, selection, zoom and
// view; every edit it makes is sent to the main window as an operation and applied there, in the
// main window's undo history (Undo / Redo in either window step through the same history), and the
// main window sends the result to every window of that document. Desktop: Tauri events; web: the
// BroadcastChannel of io/platform.js. Closing the main window closes its second windows (the main
// window asks about unsaved changes once); a second window closes without asking (it holds nothing
// the main window does not have).
//
// Operations are slide-granular diffs, so edits made at the same time in two windows on different
// slides both survive: { order: [slide ids], slides: { id: slideJson }, meta: docJsonWithoutSlides|null }.
// DOM-free parts (diffSnapshots, applyDiff) are unit-tested.
import { History } from '../core/history.js';

const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
/** This page is a second editing window: { n, host, sid } (else null). */
export const EDITWIN = Q.get('editwin') ? { n: Q.get('editwin'), host: Q.get('host') || '', sid: Q.get('sid') || '' } : null;

const EV = { hello: 'lim-ew-hello', load: 'lim-ew-load', op: 'lim-ew-op', sync: 'lim-ew-sync', close: 'lim-ew-close', bye: 'lim-ew-bye' };

/** The difference between two History snapshots ({ meta, slides: [{ id, json }] }). */
export function diffSnapshots(before, after) {
  const prev = new Map((before?.slides || []).map((s) => [s.id, s.json]));
  const slides = {};
  for (const s of after.slides) if (prev.get(s.id) !== s.json) slides[s.id] = s.json;
  const order = after.slides.map((s) => s.id);
  const sameOrder = before && before.slides.length === order.length && before.slides.every((s, i) => s.id === order[i]);
  return { order: sameOrder ? null : order, slides, meta: before && before.meta === after.meta ? null : after.meta };
}
export const emptyDiff = (d) => !d.order && !Object.keys(d.slides).length && !d.meta;

/** Apply a diff to a document (plain JSON) → a new document. Slides the diff does not carry are kept. */
export function applyDiff(doc, diff) {
  const byId = new Map(doc.slides.map((s) => [s.id, s]));
  const base = diff.meta ? JSON.parse(diff.meta) : { ...doc };
  const order = diff.order || doc.slides.map((s) => s.id);
  const slides = [];
  for (const id of order) {
    if (diff.slides[id] != null) slides.push(JSON.parse(diff.slides[id]));
    else if (byId.has(id)) slides.push(byId.get(id));
  }
  // slides added elsewhere meanwhile that this diff's order does not know stay (after their neighbour)
  if (diff.order) doc.slides.forEach((s, i) => { if (!order.includes(s.id) && !diff.removed?.includes(s.id)) { const prevId = doc.slides[i - 1]?.id; const at = prevId ? slides.findIndex((x) => x.id === prevId) + 1 : 0; slides.splice(at, 0, s); } });
  base.slides = slides;
  return base;
}
/** Slide ids a diff removes (in `before`, not in its order). */
const removedIds = (before, order) => (order ? before.slides.filter((s) => !order.includes(s.id)).map((s) => s.id) : []);

const b64 = async () => (await import('../core/util.js'));
async function mediaList(store, ids) {
  const { bytesToBase64 } = await b64();
  const out = [];
  for (const id of ids) { const m = store.media.get(id); if (m) out.push({ id, mime: m.mime, name: m.name || '', b64: bytesToBase64(m.data) }); }
  return out;
}
async function putMedia(media, list) {
  const { base64ToBytes } = await b64();
  for (const m of list || []) {
    if (media.has(m.id)) continue;
    const data = base64ToBytes(m.b64);
    media.set(m.id, { mime: m.mime, name: m.name, data, url: URL.createObjectURL(new Blob([data], { type: m.mime })) });
  }
}
const histInfo = (h) => ({ canUndo: !!h?.canUndo(), canRedo: !!h?.canRedo(), undoLabel: h?.undoLabel() || '', redoLabel: h?.redoLabel() || '' });

// ───────────────────────── main window (host)
let host = null;
/** The main window's side: answers second windows, applies their operations, sends every change. */
export async function initHost() {
  if (host || EDITWIN) return host;
  const [{ store }, { sessions }, P, { linkMasterAlias }, { usedMedia }] = await Promise.all([import('../core/store.js'), import('../core/sessions.js'), import('../io/platform.js'), import('../core/masters.js'), import('../io/document.js')]);
  const id = `h${Math.random().toString(36).slice(2, 10)}`;
  const wins = new Map();     // window n → session id
  const sent = new Map();     // session id → { snap, media: Set }
  host = { id, wins, P, count: () => wins.size };
  // the state of a session (the store when it is the active one)
  const slot = (sid) => { const s = sessions.byId(sid); if (!s) return null; return s.active ? store : s.state; };
  const snapOf = (st) => st.history.snapshot(st.doc, null);
  async function load(n, sid) {
    const st = slot(sid);
    if (!st?.doc) return;
    const snap = snapOf(st);
    const ids = [...usedMedia(st.doc)];
    sent.set(sid, { snap, media: new Set(ids) });
    P.emitEvent(EV.load, { host: id, win: n, sid, doc: st.doc, media: await mediaList(st, ids), hist: histInfo(st.history), dirty: !!st.dirty, filePath: st.filePath || null });
  }
  /** Send what changed in session `sid` since the last send. */
  async function push(sid, origin = null, seq = 0) {
    const st = slot(sid);
    const rec = sent.get(sid);
    if (!st?.doc || !rec) return;
    const snap = snapOf(st);
    const diff = diffSnapshots(rec.snap, snap);
    diff.removed = removedIds(rec.snap, diff.order);
    const fresh = [...usedMedia(st.doc)].filter((m) => !rec.media.has(m));
    fresh.forEach((m) => rec.media.add(m));
    rec.snap = snap;
    P.emitEvent(EV.sync, { host: id, sid, origin, seq, diff, media: await mediaList(st, fresh), hist: histInfo(st.history), dirty: !!st.dirty });
  }
  host.push = push;
  P.listenEvent(EV.hello, (p) => { if (p?.host === id) { wins.set(String(p.win), p.sid); load(String(p.win), p.sid); } });
  P.listenEvent(EV.bye, (p) => { if (p?.host === id) wins.delete(String(p.win)); });
  P.listenEvent(EV.op, async (p) => {
    if (p?.host !== id) return;
    const st = slot(p.sid);
    if (!st?.doc) return;
    if (p.media?.length) await putMedia(st.media, p.media);
    for (const m of p.media || []) st.doc.media[m.id] = { mime: m.mime, name: m.name };
    const sess = sessions.byId(p.sid);
    if (p.kind === 'change' && p.diff) {
      const next = applyDiff(st.doc, p.diff);
      if (sess?.active) {
        store.change(p.label || 'Edit', (d) => { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, next); linkMasterAlias(d); }, { mergeKey: p.mergeKey ? `${p.win}:${p.mergeKey}` : null, force: true });
      } else {
        st.doc = linkMasterAlias(next);
        if (st.history.record(st.doc, p.label || 'Edit', null, p.mergeKey ? `${p.win}:${p.mergeKey}` : null)) st.dirty = true;
        sessions.emit('tabs');
      }
    } else if (p.kind === 'undo' || p.kind === 'redo') {
      if (sess?.active) store[p.kind]();
      else { const r = st.history[p.kind](); if (r) { st.doc = linkMasterAlias(r.doc); st.dirty = true; sessions.emit('tabs'); } }
    } else if (p.kind === 'save' || p.kind === 'saveAs') {
      if (sess && !sess.active) sessions.activate(sess);
      const files = await import('../io/files.js');
      await (p.kind === 'save' ? files.save() : files.saveAs());
    }
    await push(p.sid, p.win, p.seq || 0);
  });
  // every change in the main window reaches the second windows of that document
  const { debounce } = await import('../core/util.js');
  const pushActive = debounce(() => { const sid = sessions.active?.id; if (sid && [...wins.values()].includes(sid)) push(sid); }, 40);
  store.on('change', pushActive);
  store.on('doc', pushActive);
  store.on('dirty', pushActive);
  // the main window closes → its second windows close (web; on the desktop the app ends with it)
  if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { if (wins.size) P.emitEvent(EV.close, { host: id }); });
  return host;
}

/** View › Window › New Window: a second editing window on the active document. */
export async function openEditWindow() {
  const h = await initHost();
  const [{ store }, { sessions }, P, { t }] = await Promise.all([import('../core/store.js'), import('../core/sessions.js'), import('../io/platform.js'), import('../core/i18n.js')]);
  if (!store.doc) return false;
  const sid = (sessions.active || sessions.adopt()).id;
  const q = `host=${h.id}&sid=${encodeURIComponent(sid)}`;
  const n = h.count() + 2;
  if (P.isDesktop) {
    try { await P.invoke('df_mirror_open', { title: `${store.doc.title || t('untitled')} : ${n}`, edit: q }); return true; } catch (e) { (await import('../editor/dialogs.js')).toast(String(e.message || e), { kind: 'error' }); return false; }
  }
  const w = window.open(`index.html?editwin=${n}&${q}`, `msm-edit-${h.id}-${n}`, 'width=1280,height=800');
  if (!w) { (await import('../editor/dialogs.js')).toast(t('df.popupBlocked'), { kind: 'warn' }); return false; }
  (h.webWindows ||= []).push(w);
  return true;
}
/** Second windows open in this main window (web: their handles for Arrange All). */
export const editWindows = () => (host?.webWindows || []).filter((w) => !w.closed);

// ───────────────────────── second window
/**
 * Boot of a second window (app.js calls it instead of restoring tabs / the start page): asks the
 * main window for the document, then routes every edit, undo, redo and save to it.
 */
export async function startSecondary() {
  const [{ store }, { sessions }, P, { linkMasterAlias }, { normalizeDoc, findElement }, { ui }, { canvas }, { COMMANDS }] = await Promise.all([
    import('../core/store.js'), import('../core/sessions.js'), import('../io/platform.js'), import('../core/masters.js'), import('../core/model.js'), import('../editor/ui.js'), import('../editor/canvas.js'), import('../editor/commands.js')]);
  const me = String(EDITWIN.n);
  document.body.classList.add('lim-editwin');
  let seq = 0, acked = 0, hist = histInfo(null), loaded = false;
  const pending = [];
  // Undo / Redo state is the main window's (one shared history)
  const H = store.history;
  const patchHistory = (h) => { h.canUndo = () => hist.canUndo; h.canRedo = () => hist.canRedo; h.undoLabel = () => hist.undoLabel; h.redoLabel = () => hist.redoLabel; };
  patchHistory(H);
  const send = async (o) => P.emitEvent(EV.op, { host: EDITWIN.host, sid: EDITWIN.sid, win: me, seq: ++seq, ...o });
  // every local edit → an operation for the main window
  const change = store.change.bind(store);
  store.change = (label, fn, opts = {}) => {
    if (!store.doc) return undefined;
    if (bound && sessions.active !== bound) return change(label, fn, opts);   // another document opened here: local
    const before = store.history.last;
    const mediaBefore = new Set(store.media.keys());
    const r = change(label, fn, opts);
    const after = store.history.last;
    if (after !== before && before) {
      const diff = diffSnapshots(before, after);
      diff.removed = removedIds(before, diff.order);
      const fresh = [...store.media.keys()].filter((k) => !mediaBefore.has(k) || !sentMedia.has(k));
      mediaList(store, fresh).then((media) => { fresh.forEach((k) => sentMedia.add(k)); send({ kind: 'change', label, mergeKey: opts.mergeKey || null, diff, media }); });
    }
    store.setDirty(false);   // the main window owns saving
    return r;
  };
  const sentMedia = new Set();
  let bound = null;
  const ownUndo = store.undo.bind(store), ownRedo = store.redo.bind(store);
  store.undo = () => (bound && sessions.active !== bound ? ownUndo() : send({ kind: 'undo' }));
  store.redo = () => (bound && sessions.active !== bound ? ownRedo() : send({ kind: 'redo' }));
  ui.savePlace = async () => {};   // the main window's place is the main window's
  COMMANDS.save.run = () => send({ kind: 'save' });
  COMMANDS.saveAs.run = () => send({ kind: 'saveAs' });
  COMMANDS.close.run = () => closeMe();
  // apply what the main window sends (deferred while text is being typed here)
  const apply = (p) => {
    if (canvas.editing) { pending.push(p); return; }
    if (p.origin === me && p.seq) acked = Math.max(acked, p.seq);
    if (bound && sessions.active !== bound) { pending.push(p); return; }
    hist = p.hist || hist;
    putMedia(store.media, p.media).then(() => {
      for (const m of p.media || []) store.doc.media[m.id] = { mime: m.mime, name: m.name };
      const cur = store.history.last;
      const mine = new Map(cur.slides.map((s) => [s.id, s.json]));
      // our own echo: nothing new for the slides we already have
      const d = p.diff;
      const real = { ...d, slides: Object.fromEntries(Object.entries(d.slides).filter(([k, v]) => mine.get(k) !== v)) };
      if (real.meta && real.meta === cur.meta) real.meta = null;
      const orderSame = !real.order || (real.order.length === cur.slides.length && real.order.every((x, i) => x === cur.slides[i].id));
      if (orderSame) real.order = null;
      if (emptyDiff(real)) { ui.refreshChrome?.(); return; }
      const next = applyDiff(store.doc, real);
      store.doc = linkMasterAlias(normalizeDoc(next));
      store._master = null;
      if (!store.doc.slides.some((s) => s.id === store.slideId)) store.slideId = store.doc.slides[0]?.id || null;
      store.selection = store.selection.filter((id) => store.slide && findElement(store.slide, id));
      H.reset(store.doc, null);
      patchHistory(H);
      store.emit('change', 'sync');
      store.emit('slide');
      store.emit('selection');
    });
  };
  setInterval(() => { if (!canvas.editing && pending.length) { const list = pending.splice(0); list.forEach(apply); } }, 250);
  P.listenEvent(EV.sync, (p) => { if (loaded && p?.host === EDITWIN.host && p.sid === EDITWIN.sid) apply(p); });
  P.listenEvent(EV.close, (p) => { if (p?.host === EDITWIN.host) closeMe(); });
  const closeMe = () => { try { if (P.isDesktop) window.__TAURI__.window.getCurrentWindow().destroy(); else window.close(); } catch { /* */ } };
  window.addEventListener('pagehide', () => P.emitEvent(EV.bye, { host: EDITWIN.host, win: me }));
  // the document
  const got = new Promise((res) => {
    P.listenEvent(EV.load, async (p) => {
      if (loaded || p?.host !== EDITWIN.host || String(p.win) !== me) return;
      loaded = true;
      const media = new Map();
      await putMedia(media, p.media);
      p.media.forEach((m) => sentMedia.add(m.id));
      sessions.forOpen();
      store.load(p.doc, { media, path: p.filePath || null });
      patchHistory(store.history);
      hist = p.hist || hist;
      sessions.active.origin = 'file';
      bound = sessions.active;
      sessions.emit('tabs');
      res(true);
    });
  });
  for (let i = 0; i < 20 && !loaded; i++) {
    P.emitEvent(EV.hello, { host: EDITWIN.host, sid: EDITWIN.sid, win: me });
    await Promise.race([got, new Promise((r) => setTimeout(r, 500))]);
  }
  if (!loaded) return false;
  await ui.showHome(false);
  // "Title : 2" in the title bar
  const upd = ui.updateStatus.bind(ui);
  ui.updateStatus = (...a) => { upd(...a); const tf = document.getElementById('titlebar-file'); if (tf && store.doc) { tf.textContent = `${tf.textContent.replace(/ : \d+$/, '')} : ${me}`; document.title = `${tf.textContent} — MySpeechMaster`; } };
  ui.updateStatus();
  void acked;
  return true;
}
