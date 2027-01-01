// Real-time co-editing on the local network. The desktop program hosts a session for the open document
// (src-tauri/src/collab_host.rs → crates/collab's server) and serves the web build, so another copy of
// the app or a browser on the same network joins with the address and the session code. The server
// keeps the authoritative copy and orders every change; each page applies the changes in that order:
//   · word processor — the shared text of crates/collab (blocks, characters with their formatting);
//   · spreadsheet — the core's own change lists (sheet.apply), applied by everyone in the server's order;
//   · presentation — slides and their elements, the later change to an element wins;
//   · PDF — the core's edit lists (annotations and the rest), in the server's order.
// Anything else that changes a document (undo, a whole new content) sends the whole document (reset).
import { H, desktop, invoke, core, typeOf, uid, docBytes, extOf, replaceContent, sleep } from './host.js';
import { localBlocks, blockElement, atomOffset, placeAt, blockOf } from './wordsync.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { formDialog, alertDialog } from '../ui/dialog.js';
import * as native from '../platform/native.js';
import { touchLines } from '../editor/linehints.js';

export const S = {
  session: null, // { ws, you, peers, chat, kind, doc, address, code, link, owner, seq }
  status: 'off', // off | connecting | on
};

const COLORS = ['#e5484d', '#2f81f7', '#30a46c', '#f5a524', '#8e4ec6', '#12a594', '#d6409f', '#c2410c'];
const randomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => (b % 36).toString(36)).join('').toUpperCase() + Array.from(crypto.getRandomValues(new Uint8Array(2)), (b) => (b % 10)).join('');
const myName = () => H.settings().collabName || H.settings().author || t('collab.defaultName');

export const active = () => Boolean(S.session && S.status === 'on');
export const sessionDoc = () => S.session?.doc ?? null;

// ───────────────────────── starting, joining, leaving

/** Desktop: starts a session for the active document and joins it as its owner. */
export async function startSession({ ask = true } = {}) {
  if (!desktop) { await alertDialog({ title: t('cmd.collab.start'), message: t('collab.hostDesktopOnly'), icon: 'collabStart' }); return null; }
  const doc = H.activeDoc();
  if (!doc) return null;
  if (S.session) { H.notify('info', t('collab.alreadyOn')); return S.session; }
  const interfaces = await invoke('collab_interfaces').catch(() => [{ id: 'local', address: '127.0.0.1' }]);
  const s = H.settings();
  let v = { name: myName(), iface: s.collabInterface === 'lan' && interfaces.some((i) => i.id === 'lan') ? 'lan' : 'local', code: randomCode(), port: Number(s.collabPort) || 0 };
  if (ask) {
    v = await formDialog({
      title: t('cmd.collab.start'), icon: 'collabStart', width: 520, labelWidth: 170, note: t('collab.startNote'),
      fields: [
        { id: 'name', label: t('collab.yourName'), icon: 'user', value: v.name, autofocus: true },
        { id: 'iface', label: t('collab.interface'), icon: 'collabNetwork', type: 'select', value: v.iface, options: interfaces.map((i) => [i.id, `${t(`collab.iface.${i.id}`)} (${i.address})`]) },
        { id: 'code', label: t('collab.code'), icon: 'lock', value: v.code },
        { id: 'port', label: t('collab.port'), icon: 'collabNetwork', type: 'number', value: v.port, min: 0, max: 65535 },
      ],
    });
    if (!v) return null;
  }
  if (String(v.code).trim().length < 4) { H.notify('warning', t('collab.codeShort')); return null; }
  H.updateSettings({ collabName: v.name, collabInterface: v.iface, collabPort: Number(v.port) || 0 }, { quiet: true });
  const snapshot = await makeSnapshot(doc);
  const started = await invoke('collab_start', { interface: v.iface, port: Number(v.port) || 0, code: String(v.code).trim(), kind: typeOf(doc), name: doc.name, snapshot });
  try {
    await connect({ address: started.address, token: started.token, name: v.name, owner: true, doc, link: started.link, code: String(v.code).trim() });
  } catch (error) {
    await invoke('collab_stop').catch(() => {});
    throw error;
  }
  H.notify('success', t('collab.started', { address: started.address }));
  return S.session;
}

/** Joins a session (another computer's, or this one's from a second window or a browser). */
export async function joinSession(prefill = {}) {
  if (S.session) { H.notify('info', t('collab.alreadyOn')); return S.session; }
  const params = new URLSearchParams(globalThis.location?.search ?? '');
  const v = prefill.code && prefill.address ? { name: myName(), ...prefill } : await formDialog({
    title: t('cmd.collab.join'), icon: 'collabJoin', width: 520, labelWidth: 170, note: t('collab.joinNote'),
    fields: [
      { id: 'address', label: t('collab.address'), icon: 'collabNetwork', value: prefill.address ?? params.get('host') ?? (!desktop && params.get('join') ? location.host : ''), placeholder: '192.168.0.10:47800', autofocus: true },
      { id: 'code', label: t('collab.code'), icon: 'lock', value: prefill.code ?? params.get('join') ?? '' },
      { id: 'name', label: t('collab.yourName'), icon: 'user', value: myName() },
    ],
  });
  if (!v) return null;
  H.updateSettings({ collabName: v.name }, { quiet: true });
  await connect({ address: String(v.address).trim().replace(/^\w+:\/\//, '').replace(/\/.*$/, ''), code: String(v.code).trim(), name: v.name, owner: false });
  return S.session;
}

/** Leaves (or, for the owner, ends) the session. */
export async function leaveSession() {
  const s = S.session;
  if (!s) return false;
  try { s.ws.send(JSON.stringify({ t: s.owner ? 'end' : 'bye' })); } catch { /* closed */ }
  await sleep(60);
  close(t(s.owner ? 'collab.ended' : 'collab.left'));
  if (s.owner) await invoke('collab_stop').catch(() => {});
  return true;
}

function close(message) {
  const s = S.session;
  if (!s) return;
  clearInterval(s.pinger);
  clearInterval(s.painter);
  try { s.ws.close(); } catch { /* closed */ }
  detach(s);
  S.session = null;
  S.status = 'off';
  document.querySelector('#presence-layer')?.remove();
  if (message) H.notify('info', message);
  H.renderAll();
}

// ───────────────────────── the connection

function connect({ address, code = '', token = '', name, owner, doc = null, link = '' }) {
  return new Promise((resolve, reject) => {
    const color = COLORS[Math.floor(Math.random() * COLORS.length)];
    let ws;
    try { ws = new WebSocket(`ws://${address}/collab`); } catch (error) { reject(new Error(t('collab.cannotConnect', { message: String(error?.message ?? error) }))); return; }
    S.status = 'connecting';
    const session = { ws, owner, doc, address, code, link: link || `http://${address}/?join=${encodeURIComponent(code)}`, peers: [], chat: [], you: null, seq: 0, queue: Promise.resolve(), pending: new Map(), presence: new Map(), next: 1, unread: 0 };
    let welcomed = false;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', code, token, name, color, web: !desktop }));
    ws.onerror = () => { if (!welcomed) { S.status = 'off'; reject(new Error(t('collab.cannotConnect', { message: address }))); } };
    ws.onclose = () => { if (welcomed && S.session === session) close(t('collab.lost')); };
    ws.onmessage = (event) => {
      let m;
      try { m = JSON.parse(event.data); } catch { return; }
      if (m.t === 'denied') { S.status = 'off'; reject(new Error(t(`collab.denied.${m.reason}`, null, t('collab.denied.code')))); return; }
      if (m.t === 'welcome') {
        welcomed = true;
        Object.assign(session, { you: m.you, peers: m.peers ?? [], chat: m.chat ?? [], kind: m.doc?.kind, name: m.doc?.name, seq: 0 });
        S.session = session;
        S.status = 'on';
        session.pinger = setInterval(() => { try { ws.send('{"t":"ping"}'); } catch { /* closed */ } }, 20000);
        session.painter = setInterval(paintPresence, 300);
        session.queue = session.queue.then(() => welcome(session, m)).then(() => { resolve(session); H.renderAll(); }, (error) => { reject(error); close(''); });
        return;
      }
      if (!welcomed) return;
      session.queue = session.queue.then(() => onMessage(session, m)).catch((error) => H.showError(error));
    };
  });
}

function send(message) {
  const s = S.session;
  if (!s) return;
  try { s.ws.send(JSON.stringify(message)); } catch { /* closed */ }
}

/** Sends a change; resolves when the server's copy of it came back and was applied here. */
function sendOp(op) {
  const s = S.session;
  const ref = `${s.you.id}:${s.next++}`;
  const done = new Promise((resolve) => s.pending.set(ref, resolve));
  send({ t: 'op', op, ref });
  return done;
}

async function welcome(session, m) {
  // The document is not typed in until it holds the shared text: what went in before would be lost.
  const host = document.getElementById('doc-host');
  const focused = document.activeElement;
  if (host) host.inert = true;
  try {
    if (session.owner) {
      // The owner's document becomes exactly the session's copy (the others start from the same bytes).
      await attach(session, session.doc, m.snapshot, true);
    } else {
      const doc = await openSnapshot(m.snapshot);
      session.doc = doc;
      await attach(session, doc, m.snapshot, false);
    }
    for (const op of m.ops ?? []) await onMessage(session, op);
    session.doc.collab = true;
  } finally {
    if (host) host.inert = false;
    // Being inert took the keyboard focus away.
    if (document.activeElement === document.body) {
      if (session.owner && focused?.isConnected && focused !== document.body) focused.focus();
      else (session.doc?.view?.body ?? session.doc?.editor)?.focus?.();
    }
  }
}

async function onMessage(session, m) {
  if (m.t === 'op') {
    session.seq = m.seq;
    const mine = m.from === session.you.id;
    const result = await applyOp(session, m.op, mine, m.ref);
    if (mine) { session.pending.get(m.ref)?.(result); session.pending.delete(m.ref); }
    if (session.owner && m.seq % 200 === 0) sendSnapshot(session);
    return;
  }
  if (m.t === 'reset') {
    session.seq = m.seq;
    if (m.from !== session.you.id) await applyReset(session, m.snapshot);
    return;
  }
  if (m.t === 'presence') { session.presence.set(m.from, m.sel); return; }
  if (m.t === 'peers') { session.peers = m.peers ?? []; for (const id of [...session.presence.keys()]) if (!session.peers.some((p) => p.id === id)) session.presence.delete(id); H.renderAssist(); return; }
  if (m.t === 'chat') {
    session.chat.push(m);
    if (session.chat.length > 200) session.chat.shift();
    if (m.from !== session.you.id && !(H.assistOpen() === 'people')) { session.unread += 1; H.notify('info', t('collab.chatFrom', { name: m.name, text: m.text.slice(0, 80) })); }
    H.renderAssist();
    return;
  }
  if (m.t === 'end') close(t('collab.endedByOwner'));
}

export function sendChat(text) {
  const clean = String(text ?? '').trim();
  if (!clean || !active()) return false;
  send({ t: 'chat', text: clean });
  return true;
}

// ───────────────────────── snapshots

async function makeSnapshot(doc) {
  const type = typeOf(doc);
  if (type === 'slide') {
    const e = doc.editor;
    if (e.editing) e.finishEditing();
    for (const slide of e.pres.slides) if (!slide.id) slide.id = uid();
    return { kind: 'slide', name: doc.name, pres: JSON.parse(JSON.stringify(e.pres)) };
  }
  if (type === 'word') {
    const v = doc.view;
    H.flushTyping();
    const made = await core('collab.wordNew', { site: siteOf(), blocks: localBlocks(v.body) });
    [...v.body.children].forEach((el, i) => { el.dataset.bid = made.ids[i]; });
    await core('collab.wordClose', { id: made.id });
    return { kind: 'word', name: doc.name, ext: 'odocx', data: await docBytes(doc, 'odocx'), crdt: made.state };
  }
  const ext = type === 'pdf' ? 'pdf' : type === 'sheet' ? 'xlsx' : extOf(doc);
  return { kind: type, name: doc.name, ext, data: await docBytes(doc, ext) };
}

async function sendSnapshot(session) {
  const doc = session.doc;
  const type = typeOf(doc);
  let snapshot;
  if (type === 'word') snapshot = { ...session.firstSnapshot, crdt: await core('collab.wordState', { id: session.word.id }) };
  else if (type === 'slide') snapshot = { kind: 'slide', name: doc.name, pres: JSON.parse(JSON.stringify(session.slide.confirmed)) };
  else snapshot = { kind: type, name: doc.name, ext: session.firstSnapshot.ext, data: await docBytes(doc, session.firstSnapshot.ext) };
  send({ t: 'snapshot', snapshot, seq: session.seq });
}

let siteCounter = 0;
const siteOf = () => ((Date.now() % 100000) * 100 + (siteCounter++ % 100) + Math.floor(Math.random() * 1000) * 10000000) % 4000000000;

async function openSnapshot(snapshot) {
  const name = snapshot.name || 'shared';
  if (snapshot.kind === 'slide') return H.addOfficeDocument('slide', snapshot.pres, { name });
  const fileName = /\.[a-z0-9]+$/i.test(name) && native.extOf(name) === snapshot.ext ? name : `${name.replace(/\.[^.]+$/, '')}.${snapshot.ext}`;
  return H.openBytesAs(fileName, snapshot.data);
}

async function applyReset(session, snapshot) {
  const doc = session.doc;
  const type = typeOf(doc);
  session.applying = true;
  try {
    if (type === 'slide') {
      const e = doc.editor;
      session.slide.confirmed = JSON.parse(JSON.stringify(snapshot.pres));
      session.slide.pending = [];
      setPres(e, JSON.parse(JSON.stringify(snapshot.pres)));
      session.slide.last = JSON.stringify(e.pres);
    } else if (type !== 'word') {
      await replaceContent(doc, `shared.${snapshot.ext}`, snapshot.data);
    }
  } finally { session.applying = false; }
  H.renderAll();
}

/** After a change that did not go through the shared changes (undo, a new content): everyone gets the whole document. */
function scheduleReset(session) {
  clearTimeout(session.resetTimer);
  session.resetTimer = setTimeout(async () => {
    if (S.session !== session) return;
    const doc = session.doc;
    const type = typeOf(doc);
    const snapshot = type === 'slide' ? { kind: 'slide', name: doc.name, pres: JSON.parse(JSON.stringify(doc.editor.pres)) } : { kind: type, name: doc.name, ext: session.firstSnapshot.ext, data: await docBytes(doc, session.firstSnapshot.ext) };
    if (type === 'slide') { session.slide.confirmed = JSON.parse(JSON.stringify(snapshot.pres)); session.slide.pending = []; session.slide.last = JSON.stringify(doc.editor.pres); }
    send({ t: 'reset', snapshot });
  }, 400);
}

// ───────────────────────── attaching an editor

async function attach(session, doc, snapshot, owner) {
  session.firstSnapshot = snapshot;
  session.type = typeOf(doc);
  const type = session.type;
  if (type === 'word') return attachWord(session, doc, snapshot);
  const e = doc.editor;
  if (owner && type !== 'slide') {
    session.applying = true;
    try { await replaceContent(doc, `shared.${snapshot.ext}`, snapshot.data); } finally { session.applying = false; }
  }
  // Changes that did not come through the shared list go to everyone as a whole document.
  const changed = e.ctx.changed;
  session.restore = [];
  e.ctx.changed = (editor) => {
    changed(editor);
    if (S.session !== session || session.applying) return;
    if (type === 'slide') slideChanged(session, editor);
    else scheduleReset(session);
  };
  session.restore.push(() => { e.ctx.changed = changed; });
  if (type === 'sheet') {
    const apply = e.apply;
    e.collabApply = apply;
    e.apply = async (label, ops) => {
      if (S.session !== session) return apply.call(e, label, ops);
      return sendOp({ k: 'sheet', label, ops });
    };
    session.restore.push(() => { e.apply = apply; });
  }
  if (type === 'pdf') {
    const edit = e.edit;
    e.edit = async (label, ops, opts) => {
      if (S.session !== session) return edit.call(e, label, ops, opts);
      return sendOp({ k: 'pdf', label, ops });
    };
    e.collabEdit = edit;
    session.restore.push(() => { e.edit = edit; });
  }
  if (type === 'slide') {
    if (owner) for (const slide of e.pres.slides) if (!slide.id) slide.id = uid();
    session.slide = { confirmed: JSON.parse(JSON.stringify(snapshot.pres)), pending: [], last: JSON.stringify(e.pres) };
  }
  watchPresence(session, doc);
}

async function applyOp(session, op, mine, ref) {
  const doc = session.doc;
  const e = doc.editor;
  session.applying = true;
  try {
    if (op.k === 'sheet') return await e.collabApply.call(e, op.label, op.ops);
    if (op.k === 'pdf') return await e.collabEdit.call(e, op.label, op.ops, { keepView: true });
    if (op.k === 'slide') return slideOp(session, op, mine, ref);
    if (op.k === 'word') { if (!mine) await wordRemote(session, op.ops); return true; }
  } finally { session.applying = false; }
  return false;
}

function detach(session) {
  for (const fn of session.restore ?? []) fn();
  session.word?.stop?.();
  if (session.word?.id) core('collab.wordClose', { id: session.word.id }).catch(() => {});
  if (session.doc) session.doc.collab = false;
}

// ───────────────────────── the presentation: slides and elements

const clone = (v) => JSON.parse(JSON.stringify(v));

/** What changed between two presentations, slide by slide and element by element. */
export function slideDiff(before, after) {
  const changes = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key === 'slides') continue;
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changes.push({ t: 'p', key, value: after[key] ?? null });
  }
  const old = new Map(before.slides.map((s) => [s.id, s]));
  for (const slide of after.slides) {
    const was = old.get(slide.id);
    if (!was) { changes.push({ t: 'sadd', slide: clone(slide) }); continue; }
    const { elements: ea, ...pa } = was;
    const { elements: eb, ...pb } = slide;
    if (JSON.stringify(pa) !== JSON.stringify(pb)) changes.push({ t: 's', id: slide.id, props: clone(pb) });
    const els = new Map(ea.map((el) => [el.id, el]));
    for (const el of eb) if (JSON.stringify(els.get(el.id)) !== JSON.stringify(el)) changes.push({ t: 'e', slide: slide.id, id: el.id, value: clone(el) });
    for (const el of ea) if (!eb.some((x) => x.id === el.id)) changes.push({ t: 'e', slide: slide.id, id: el.id, value: null });
    if (ea.map((x) => x.id).join() !== eb.map((x) => x.id).join()) changes.push({ t: 'eorder', slide: slide.id, ids: eb.map((x) => x.id) });
  }
  for (const s of before.slides) if (!after.slides.some((x) => x.id === s.id)) changes.push({ t: 'sdel', id: s.id });
  if (before.slides.map((s) => s.id).join() !== after.slides.map((s) => s.id).join()) changes.push({ t: 'order', ids: after.slides.map((s) => s.id) });
  return changes;
}

/** Applies changes to a presentation (in place); the later change to the same thing wins. */
export function slidePatch(pres, changes) {
  for (const c of changes) {
    if (c.t === 'p') { if (c.value === null) delete pres[c.key]; else pres[c.key] = clone(c.value); }
    if (c.t === 'sadd' && !pres.slides.some((s) => s.id === c.slide.id)) pres.slides.push(clone(c.slide));
    if (c.t === 'sdel') pres.slides = pres.slides.filter((s) => s.id !== c.id);
    if (c.t === 'order') {
      const by = new Map(pres.slides.map((s) => [s.id, s]));
      const ordered = c.ids.map((id) => by.get(id)).filter(Boolean);
      pres.slides = [...ordered, ...pres.slides.filter((s) => !c.ids.includes(s.id))];
    }
    const slide = pres.slides.find((s) => s.id === (c.slide ?? c.id));
    if (!slide) continue;
    if (c.t === 's') { const elements = slide.elements; for (const k of Object.keys(slide)) if (k !== 'elements' && k !== 'id') delete slide[k]; Object.assign(slide, clone(c.props), { elements }); }
    if (c.t === 'e') {
      const at = slide.elements.findIndex((el) => el.id === c.id);
      if (c.value === null) { if (at >= 0) slide.elements.splice(at, 1); } else if (at >= 0) slide.elements[at] = clone(c.value); else slide.elements.push(clone(c.value));
    }
    if (c.t === 'eorder') {
      const by = new Map(slide.elements.map((el) => [el.id, el]));
      slide.elements = [...c.ids.map((id) => by.get(id)).filter(Boolean), ...slide.elements.filter((el) => !c.ids.includes(el.id))];
    }
  }
  return pres;
}

function slideChanged(session, e) {
  const before = JSON.parse(session.slide.last);
  const changes = slideDiff(before, e.pres);
  session.slide.last = JSON.stringify(e.pres);
  if (!changes.length) return;
  const ref = `${session.you.id}:${session.next++}`;
  session.slide.pending.push({ ref, changes });
  send({ t: 'op', op: { k: 'slide', changes }, ref });
}

function setPres(e, pres) {
  const slideId = e.slide?.id;
  const selection = e.selection;
  e.pres = pres;
  const at = pres.slides.findIndex((s) => s.id === slideId);
  e.index = Math.max(0, Math.min(at >= 0 ? at : e.index, pres.slides.length - 1));
  e.selection = selection.filter((id) => e.slide?.elements.some((el) => el.id === id));
  e.render();
  e.ctx.refresh(e, 'slides');
}

function slideOp(session, op, mine, ref) {
  const st = session.slide;
  slidePatch(st.confirmed, op.changes);
  if (mine) { st.pending = st.pending.filter((p) => p.ref !== ref); return true; }
  const e = session.doc.editor;
  const rebuild = () => {
    if (S.session !== session) return;
    if (e.editing) { setTimeout(rebuild, 300); return; }
    // Changes made here since the last report go out first, then the shared copy and ours on top of it.
    slideChanged(session, e);
    const local = clone(st.confirmed);
    for (const p of st.pending) slidePatch(local, p.changes);
    if (JSON.stringify(local) !== JSON.stringify(e.pres)) setPres(e, local);
    st.last = JSON.stringify(e.pres);
  };
  rebuild();
  return true;
}

// ───────────────────────── the word processor: the shared text

async function attachWord(session, doc, snapshot) {
  const v = doc.view;
  const opened = await core('collab.wordOpen', { site: siteOf(), state: snapshot.crdt });
  session.word = { id: opened.id, aids: new Map(), timer: 0, composing: false, waiting: [] };
  remember(session, opened.blocks);
  // Everyone's body is the shared text's (with its block ids), so the pages agree from the start.
  v.body.replaceChildren(...opened.order.map((bid) => blockElement(opened.blocks.find((b) => b.bid === bid))));
  if (!v.body.children.length) v.body.innerHTML = '<p><br></p>';
  v.prepare(v.body);
  v.queueLayout();
  doc.history = new (doc.history.constructor)(v.snapshot(null));
  const onComposition = (event) => { session.word.composing = event.type === 'compositionstart'; if (!session.word.composing) flushRemote(session); };
  v.body.addEventListener('compositionstart', onComposition);
  v.body.addEventListener('compositionend', onComposition);
  session.word.stop = () => { v.body.removeEventListener('compositionstart', onComposition); v.body.removeEventListener('compositionend', onComposition); clearTimeout(session.word.timer); };
  watchPresence(session, doc);
}

function remember(session, blocks) { for (const b of blocks ?? []) session.word.aids.set(b.bid, b.aids ?? []); }

/** The page's text changed (typing, a command, undo): the difference goes out as shared-text changes. */
export function wordChanged(doc, now = false) {
  const session = S.session;
  if (!session || session.doc !== doc || session.type !== 'word') return;
  clearTimeout(session.word.timer);
  if (now) { session.queue = session.queue.then(() => syncWord(session)); return; }
  session.word.timer = setTimeout(() => { session.queue = session.queue.then(() => syncWord(session)); }, 250);
}

async function syncWord(session) {
  if (S.session !== session || session.word.composing) return;
  const v = session.doc.view;
  const result = await core('collab.wordLocal', { id: session.word.id, blocks: localBlocks(v.body) });
  [...v.body.children].forEach((el, i) => { if (result.ids[i] && el.dataset.bid !== result.ids[i]) el.dataset.bid = result.ids[i]; });
  remember(session, result.blocks);
  if (result.ops.length) {
    const ref = `${session.you.id}:${session.next++}`;
    send({ t: 'op', op: { k: 'word', ops: result.ops }, ref });
  }
}

async function wordRemote(session, ops) {
  session.word.waiting.push(...ops);
  if (session.word.composing) return;
  await flushRemote(session);
}

async function flushRemote(session) {
  if (S.session !== session || !session.word.waiting.length) return;
  // What was typed here and not yet sent goes first (the shared text then holds both).
  await syncWord(session);
  const ops = session.word.waiting.splice(0);
  const doc = session.doc;
  const v = doc.view;
  // Where the caret is, as an atom of the shared text, so it stays after the same character.
  const sel = getSelection();
  let caret = null;
  if (sel.rangeCount && v.body.contains(sel.anchorNode)) {
    const block = blockOf(v.body, sel.anchorNode);
    if (block?.dataset.bid) {
      const k = atomOffset(block, sel.anchorNode, sel.anchorOffset);
      const aids = session.word.aids.get(block.dataset.bid) ?? [];
      caret = { bid: block.dataset.bid, after: k > 0 ? aids[k - 1] ?? null : null, k };
    }
  }
  const result = await core('collab.wordApply', { id: session.word.id, ops });
  remember(session, result.blocks);
  const byBid = new Map([...v.body.children].map((el) => [el.dataset.bid, el]));
  const changedBlocks = new Map(result.blocks.map((b) => [b.bid, b]));
  const children = result.order.map((bid) => {
    const block = changedBlocks.get(bid);
    if (block) {
      const el = blockElement(block);
      const old = byBid.get(bid);
      if (old && old.outerHTML === el.outerHTML) return old;
      return el;
    }
    return byBid.get(bid) ?? null;
  }).filter(Boolean);
  const same = children.length === v.body.children.length && children.every((el, i) => el === v.body.children[i]);
  if (!same) {
    touchLines(v);
    v.body.replaceChildren(...children);
    if (!v.body.children.length) v.body.innerHTML = '<p><br></p>';
    v.prepare(v.body);
  }
  if (caret) {
    const block = [...v.body.children].find((el) => el.dataset.bid === caret.bid);
    if (block) {
      const aids = session.word.aids.get(caret.bid) ?? [];
      const k = caret.after === null ? 0 : aids.indexOf(caret.after) >= 0 ? aids.indexOf(caret.after) + 1 : Math.min(caret.k, aids.length);
      const place = placeAt(block, k);
      const range = document.createRange();
      try { range.setStart(place.node, place.offset); range.collapse(true); sel.removeAllRanges(); sel.addRange(range); } catch { /* the place went away */ }
    }
  }
  v.queueLayout();
  // The change of others is not an undo step of this person's: the current step takes it in.
  const h = doc.history;
  if (h?.steps?.[h.index]) h.steps[h.index] = { ...v.snapshot(null), label: h.steps[h.index].label };
  doc.typingDirty = true;
  H.afterRemote(doc);
}

// ───────────────────────── presence: where everyone is

function watchPresence(session, doc) {
  let last = '';
  const report = () => {
    if (S.session !== session) return;
    const sel = presenceOf(session, doc);
    const text = JSON.stringify(sel);
    if (text !== last) { last = text; send({ t: 'presence', sel }); }
  };
  const timer = setInterval(report, 250);
  session.restore = [...(session.restore ?? []), () => clearInterval(timer)];
}

function presenceOf(session, doc) {
  if (H.activeDoc() !== doc) return { away: true };
  const type = typeOf(doc);
  if (type === 'word') {
    const v = doc.view;
    const sel = getSelection();
    if (!sel.rangeCount || !v.body.contains(sel.anchorNode)) return { k: 'word' };
    const block = blockOf(v.body, sel.anchorNode);
    return { k: 'word', bid: block?.dataset.bid ?? null, at: block ? atomOffset(block, sel.anchorNode, sel.anchorOffset) : 0 };
  }
  const e = doc.editor;
  if (type === 'sheet') { const r = e.range ?? { r1: e.sel.active.r, c1: e.sel.active.c, r2: e.sel.active.r, c2: e.sel.active.c }; return { k: 'sheet', sheet: e.sheetIndex, ...r }; }
  if (type === 'slide') return { k: 'slide', slide: e.slide?.id ?? null, ids: [...e.selection] };
  if (type === 'pdf') return { k: 'pdf', page: e.page ?? 0 };
  if (type === 'markdown') return { k: 'line', n: e.lineAt(e.sel[0]) };
  if (type === 'latex') return { k: 'line', n: e.view.caret().line - 1 };
  if (type === 'diagram') return { k: 'pdf', page: Math.max(0, e.drawing.pages.indexOf(e.page())) };
  return {};
}

/** Where a peer is, in words (the participants list). */
export function whereText(session, peer) {
  const sel = session.presence.get(peer.id);
  if (!sel || sel.away) return '';
  if (sel.k === 'sheet') return `${String.fromCharCode(65 + (sel.c1 % 26))}${sel.r1 + 1}`;
  if (sel.k === 'slide') { const i = session.doc?.editor?.pres.slides.findIndex((s) => s.id === sel.slide); return i >= 0 ? t('collab.onSlide', { n: i + 1 }) : ''; }
  if (sel.k === 'line') return `${t('markdown.line')} ${(sel.n ?? 0) + 1}`;
  if (sel.k === 'pdf') return t('collab.onPage', { n: (sel.page ?? 0) + 1 });
  if (sel.k === 'word' && sel.bid) { const i = [...(session.doc?.view?.body.children ?? [])].findIndex((el) => el.dataset.bid === sel.bid); return i >= 0 ? t('collab.inParagraph', { n: i + 1 }) : ''; }
  return '';
}

function layer() {
  let el = document.querySelector('#presence-layer');
  if (!el) { el = document.createElement('div'); el.id = 'presence-layer'; el.setAttribute('aria-hidden', 'true'); document.body.append(el); }
  return el;
}

/** Draws the others' carets, cells, elements and pages over the document. */
export function paintPresence() {
  const session = S.session;
  if (!session || !session.doc) return;
  const doc = session.doc;
  const host = document.querySelector('#doc-host')?.getBoundingClientRect();
  const marks = [];
  if (host && H.activeDoc() === doc && !H.state.showStart) {
    for (const peer of session.peers) {
      if (peer.id === session.you?.id) continue;
      const sel = session.presence.get(peer.id);
      if (!sel || sel.away) continue;
      let rect = null;
      let caret = false;
      try {
        if (sel.k === 'word' && sel.bid) {
          const block = [...doc.view.body.children].find((el) => el.dataset.bid === sel.bid);
          if (block) {
            const place = placeAt(block, sel.at ?? 0);
            const range = document.createRange();
            range.setStart(place.node, place.offset);
            range.collapse(true);
            const r = range.getClientRects()[0] ?? block.getBoundingClientRect();
            rect = { left: r.left, top: r.top, width: 2, height: Math.max(14, r.height) };
            caret = true;
          }
        }
        if (sel.k === 'sheet' && sel.sheet === doc.editor.sheetIndex) {
          const e = doc.editor;
          const g = e.geo;
          const a = e.toView(g.x(sel.c1), g.y(sel.r1), sel.r1, sel.c1);
          const b = e.toView(g.x(sel.c2 + 1), g.y(sel.r2 + 1), sel.r2, sel.c2);
          const c = e.canvas.getBoundingClientRect();
          rect = { left: c.left + e.fromLeft(a.x, b.x - a.x), top: c.top + a.y, width: b.x - a.x, height: b.y - a.y };
        }
        if (sel.k === 'slide' && sel.slide === doc.editor.slide?.id) {
          for (const id of sel.ids ?? []) {
            const node = doc.editor.canvas.querySelector(`.sp-el[data-id="${CSS.escape(id)}"]`);
            if (node) { const r = node.getBoundingClientRect(); rect = { left: r.left, top: r.top, width: r.width, height: r.height }; }
          }
        }
        if (sel.k === 'pdf') {
          const node = doc.editor.el.querySelector(`.pdf-page[data-page="${sel.page}"]`);
          if (node) { const r = node.getBoundingClientRect(); rect = { left: r.left, top: r.top, width: r.width, height: r.height }; }
        }
      } catch { rect = null; }
      if (!rect || rect.top + rect.height < host.top || rect.top > host.bottom || rect.left > host.right || rect.left + rect.width < host.left) continue;
      marks.push(`<div class="presence-mark ${caret ? 'caret' : 'box'}" style="left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;--peer:${escapeHtml(peer.color)}"><span class="presence-name">${escapeHtml(peer.name)}</span></div>`);
    }
  }
  const el = layer();
  const html = marks.join('');
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}

// ───────────────────────── the panel's People tab

export function peopleTabHtml() {
  const session = S.session;
  if (!session) {
    return `<div class="assist-empty">${icon('collabPeople')}<p>${escapeHtml(t('collab.none'))}</p>
      <div class="assist-buttons">${desktop ? `<button type="button" class="small-button" data-assist="collab-start" title="${escapeHtml(t('cmd.collab.start'))}">${icon('collabStart')}<span>${escapeHtml(t('cmd.collab.start'))}</span></button>` : ''}
      <button type="button" class="small-button" data-assist="collab-join" title="${escapeHtml(t('cmd.collab.join'))}">${icon('collabJoin')}<span>${escapeHtml(t('cmd.collab.join'))}</span></button></div></div>`;
  }
  session.unread = 0;
  const peers = session.peers.map((p) => `<li class="peer"><span class="peer-dot" style="background:${escapeHtml(p.color)}"></span><span class="grow">${escapeHtml(p.name)}${p.id === session.you?.id ? ` <span class="muted">(${escapeHtml(t('collab.you'))})</span>` : ''}${p.owner ? ` <span class="muted">· ${escapeHtml(t('collab.host'))}</span>` : ''}</span><span class="muted">${escapeHtml(whereText(session, p))}</span></li>`).join('');
  const chat = session.chat.map((m) => `<li class="chat-line"><span class="chat-name" style="color:${escapeHtml(m.color)}">${escapeHtml(m.name)}</span><span class="chat-text">${escapeHtml(m.text)}</span></li>`).join('');
  return `<div class="assist-people">
    <div class="assist-row assist-session">${icon('collabNetwork')}<span class="grow" title="${escapeHtml(session.link)}">${escapeHtml(session.address)} · ${escapeHtml(t('collab.code'))} ${escapeHtml(session.code || '—')}</span>
      <button type="button" class="small-button" data-assist="collab-copy" title="${escapeHtml(t('collab.copyLink'))}">${icon('copy')}<span>${escapeHtml(t('collab.copyLink'))}</span></button>
      <button type="button" class="small-button" data-assist="collab-leave" title="${escapeHtml(t(session.owner ? 'collab.end' : 'collab.leave'))}">${icon('collabLeave')}<span>${escapeHtml(t(session.owner ? 'collab.end' : 'collab.leave'))}</span></button></div>
    <h3 class="assist-head">${icon('collabPeople')}<span>${escapeHtml(t('collab.participants', { n: session.peers.length }))}</span></h3>
    <ul class="peer-list">${peers}</ul>
    <h3 class="assist-head">${icon('collabChat')}<span>${escapeHtml(t('collab.chat'))}</span></h3>
    <ul class="chat-list" role="log">${chat || `<li class="muted">${escapeHtml(t('collab.noChat'))}</li>`}</ul>
    <form class="chat-form" data-chat-form><input type="text" data-chat-input maxlength="2000" placeholder="${escapeHtml(t('collab.chatPlaceholder'))}" aria-label="${escapeHtml(t('collab.chat'))}"/><button type="submit" class="small-button" title="${escapeHtml(t('collab.send'))}">${icon('collabChat')}<span>${escapeHtml(t('collab.send'))}</span></button></form>
  </div>`;
}

/** In the browser, a link with ?join=CODE asks to join at once. */
export function joinFromLink() {
  const params = new URLSearchParams(globalThis.location?.search ?? '');
  if (!params.get('join') || desktop) return;
  setTimeout(() => joinSession().catch((error) => H.showError(error)), 600);
}
