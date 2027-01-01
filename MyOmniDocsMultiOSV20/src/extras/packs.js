// Packs: large files the app works with but does not carry — the speech models of
// dictation. A pack is downloaded when the user agrees, after its size,
// licence and source were shown; it is checked against its SHA-256, kept on this computer (the app's
// folder on the desktop, src-tauri/src/packs.rs; this browser's database on the web) and can be
// checked again and deleted in Settings.
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, formatBytes } from '../i18n.js';
import { confirmDialog } from '../ui/dialog.js';
import * as native from '../platform/native.js';
import { tauriApi } from '../platform/tauriapi.js';

const MODELS = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/';

/** What can be downloaded: the address names an exact version, the checksum its exact content. */
export const PACKS = [
  { id: 'speech-base.bin', kind: 'speech', icon: 'packSpeechBase', name: 'pack.speechBase', tip: 'pack.speechBaseTip', url: `${MODELS}ggml-base-q5_1.bin`, size: 59707625, sha256: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898', licence: 'MIT', source: 'huggingface.co' },
  { id: 'speech-small.bin', kind: 'speech', icon: 'packSpeechSmall', name: 'pack.speechSmall', tip: 'pack.speechSmallTip', url: `${MODELS}ggml-small-q5_1.bin`, size: 190085487, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb', licence: 'MIT', source: 'huggingface.co' },
  { id: 'speech-turbo.bin', kind: 'speech', icon: 'packSpeechLarge', name: 'pack.speechTurbo', tip: 'pack.speechTurboTip', url: `${MODELS}ggml-large-v3-turbo-q5_0.bin`, size: 574041195, sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2', licence: 'MIT', source: 'huggingface.co', desktopOnly: true },
];
export const packsOf = (kind) => PACKS.filter((p) => p.kind === kind && (native.desktop || !p.desktopOnly));
export const packOf = (id) => PACKS.find((p) => p.id === id);

/** Downloads under way here: id → { done, stop() }. */
const busy = new Map();
export const progressOf = (id) => busy.get(id) ?? null;
const watchers = new Set();
/** fn() after every step of a download and when a pack came or went; returns a function that stops it. */
export function onPacks(fn) { watchers.add(fn); return () => watchers.delete(fn); }
const changed = () => {
  for (const fn of watchers) fn();
  // Lists on the screen follow.
  for (const el of document.querySelectorAll('[data-packs]')) el.outerHTML = packsHtml(el.dataset.packs);
};

// ───────────────────────── this browser's store

function database() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('myomnidocs-packs', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('packs');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}
async function store(mode, work) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('packs', mode);
      const request = work(tx.objectStore('packs'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('storage'));
    });
  } finally { db.close(); }
}

/** A pack's content as a Blob (web; the desktop reads its file itself). */
export const packBlob = (id) => store('readonly', (s) => s.get(id));

async function sha256(buffer) {
  if (!globalThis.crypto?.subtle) throw new Error(t('pack.insecure'));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function keepInBrowser(pack, blob) {
  if (blob.size !== pack.size || (await sha256(await blob.arrayBuffer())) !== pack.sha256) throw new Error(t('pack.badFile'));
  // Ask the browser not to clear it when space runs low; it may say no.
  await navigator.storage?.persist?.().catch(() => false);
  await store('readwrite', (s) => s.put(blob, pack.id));
}

// ───────────────────────── what can be done with a pack

/** The ids of the packs that are here: Set. */
export async function installed() {
  if (native.desktop) {
    const list = await native.invokeCommand('pack_list');
    return new Set(list.filter((f) => (packOf(f.id)?.size ?? f.size) === f.size).map((f) => f.id));
  }
  try { return new Set(await store('readonly', (s) => s.getAllKeys())); } catch { return new Set(); }
}

function problem(error) {
  const text = String(error?.message ?? error);
  if (/^cancelled|AbortError|aborted/.test(text) || error?.name === 'AbortError') return Object.assign(new Error(t('pack.cancelled')), { cancelled: true });
  if (/^checksum/.test(text)) return new Error(t('pack.badFile'));
  if (/^network|Failed to fetch|NetworkError/.test(text)) return new Error(t('pack.noNetwork', { detail: text.replace(/^network: /, '') }));
  return error instanceof Error ? error : new Error(text);
}

/** Downloads `pack` (the user has agreed). Rejects with { cancelled: true } when it was stopped. */
export async function download(pack) {
  if (busy.has(pack.id)) return;
  const state = { done: 0, stop: () => {} };
  busy.set(pack.id, state);
  changed();
  try {
    if (native.desktop) {
      const { Channel } = await tauriApi('core');
      const progress = new Channel();
      progress.onmessage = (done) => { state.done = done; changed(); };
      state.stop = () => native.invokeCommand('pack_cancel', { id: pack.id });
      await native.invokeCommand('pack_download', { id: pack.id, url: pack.url, size: pack.size, sha256: pack.sha256, progress });
    } else {
      const abort = new AbortController();
      state.stop = () => abort.abort();
      const response = await fetch(pack.url, { signal: abort.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!response.ok) throw new Error(`network: ${response.status}`);
      const parts = [];
      const reader = response.body.getReader();
      let told = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        state.done += value.length;
        if (state.done > pack.size) throw new Error('checksum');
        if (state.done - told > pack.size / 200) { told = state.done; changed(); }
      }
      await keepInBrowser(pack, new Blob(parts));
    }
  } catch (error) {
    throw problem(error);
  } finally {
    busy.delete(pack.id);
    changed();
  }
}

/** Takes a pack from a file the user has: { path } on the desktop, { file } in the browser. */
export async function importPack(pack, file) {
  try {
    if (native.desktop && file.path && !file.file) await native.invokeCommand('pack_import', { id: pack.id, path: file.path, size: pack.size, sha256: pack.sha256 });
    else if (native.desktop) throw new Error('no path');
    else await keepInBrowser(pack, file.file);
  } catch (error) { throw problem(error); }
  changed();
}

/** Is the pack still what it was? */
export async function verify(pack) {
  if (native.desktop) return native.invokeCommand('pack_verify', { id: pack.id, sha256: pack.sha256 });
  const blob = await packBlob(pack.id);
  return Boolean(blob) && (await sha256(await blob.arrayBuffer())) === pack.sha256;
}

export async function remove(pack) {
  if (native.desktop) await native.invokeCommand('pack_delete', { id: pack.id });
  else await store('readwrite', (s) => s.delete(pack.id));
  changed();
}

/** Says how large it is, under which licence and from where; true when the user agrees. */
export async function agree(pack, why = t('pack.ask', { name: t(pack.name) })) {
  return (await confirmDialog({ title: t('pack.download'), icon: pack.icon, message: why, detail: t('pack.askDetail', { size: formatBytes(pack.size), licence: pack.licence, source: pack.source }), yes: t('pack.download'), no: t('action.cancel') })) === 'yes';
}

// ───────────────────────── the list in Settings

const list = { here: null, note: new Map() };
const button = (act, id, glyph, label, extra = '') => `<button type="button" class="small-button" data-pack-act="${act}" data-pack-id="${escapeHtml(id)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${extra}>${icon(glyph)}<span>${escapeHtml(label)}</span></button>`;

/** The packs of a kind as rows of one grid: name and size, licence, state, buttons. */
export function packsHtml(kind) {
  if (!list.here) { installed().then((here) => { list.here = here; changed(); }).catch(() => { list.here = new Set(); }); }
  return `<div class="pack-list" data-packs="${kind}">${packsOf(kind).map((p) => {
    const now = busy.get(p.id);
    const here = list.here?.has(p.id);
    const note = list.note.get(p.id) ?? t(now ? 'pack.state.loading' : here ? 'pack.state.here' : 'pack.state.none', { percent: now ? Math.floor(now.done * 100 / p.size) : 0 });
    const buttons = now ? button('stop', p.id, 'close', t('action.cancel')) + '<span></span>'
      : here ? button('verify', p.id, 'packVerify', t('pack.verify')) + button('delete', p.id, 'trash', t('pack.delete'))
        : button('get', p.id, 'packDownload', t('pack.download')) + button('import', p.id, 'folderOpen', t('pack.import'));
    return `<div class="pack-row" data-pack="${p.id}" title="${escapeHtml(t(p.tip))}">${icon(p.icon)}<span class="pack-name"><b>${escapeHtml(t(p.name))}</b><small>${escapeHtml(t('pack.line', { size: formatBytes(p.size), licence: p.licence, source: p.source }))}</small></span><span class="pack-state ${now ? 'busy' : here ? 'here' : ''}">${now ? `<progress max="${p.size}" value="${now.done}"></progress>` : ''}<span>${escapeHtml(note)}</span></span>${buttons}</div>`;
  }).join('')}</div>`;
}

/** A click in the list: true when it was one of its buttons. */
export async function packsClick(event, notify) {
  const el = event.target.closest('[data-pack-act]');
  if (!el) return false;
  const pack = packOf(el.dataset.packId);
  const act = el.dataset.packAct;
  list.note.delete(pack.id);
  try {
    if (act === 'stop') busy.get(pack.id)?.stop();
    if (act === 'get' && await agree(pack)) await download(pack);
    if (act === 'import') {
      const [file] = await native.chooseFiles([{ name: t(pack.name), extensions: ['bin', 'otf', 'ttf'] }], { multiple: false });
      if (file) { list.note.set(pack.id, t('pack.state.checking')); changed(); await importPack(pack, file); list.note.delete(pack.id); }
    }
    if (act === 'verify') {
      list.note.set(pack.id, t('pack.state.checking')); changed();
      list.note.set(pack.id, t(await verify(pack) ? 'pack.state.good' : 'pack.state.bad'));
    }
    if (act === 'delete') await remove(pack);
  } catch (error) {
    list.note.delete(pack.id);
    if (!error.cancelled) notify?.('error', String(error?.message ?? error));
  }
  list.here = await installed();
  changed();
  return true;
}
