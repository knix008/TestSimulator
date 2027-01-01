// What is kept without being asked for: changed documents of every kind for the next start after a
// crash, a version at each save, and the saving every few minutes.
import { H, docBytes, extOf, typeOf, openBytes } from '../extras/host.js';
import * as versions from '../extras/versions.js';
import { kv, when } from './store.js';
import { SESSION } from '../wordtools.js';
import { t, getLanguage } from '../i18n.js';
import { alertDialog, formDialog } from '../ui/dialog.js';

const office = kv('recovery-office');
const words = kv('recovery'); // written by wordtools.js
const KEEP_AUTO = 20;
const LARGEST = 40 * 1024 * 1024; // base64 characters: larger files keep no automatic version

/** The sessions that still run (other windows, other tabs): what they keep is theirs. */
export async function liveSessions() {
  try {
    const { held } = await navigator.locks.query();
    return new Set((held ?? []).map((l) => l.name).filter((n) => n.startsWith('myomnidocs-session-')).map((n) => n.slice(19)));
  } catch { return new Set(); }
}
const sessionOf = (key) => String(key).split(':')[0];

/** A change in a spreadsheet, a presentation or a PDF. */
export function touched(doc) { if (doc) doc.touched = (doc.touched ?? 0) + 1; }

/** Runs `work` for a save nobody asked for: the editor's bytes() then leaves what is being typed as it is. */
export async function quietly(doc, work) {
  const e = doc.editor;
  if (!e) return work();
  e.quiet = (e.quiet ?? 0) + 1;
  try { return await work(); } finally { e.quiet -= 1; }
}

/** Every changed office document, kept aside (the word processor keeps its own). */
export async function keepOffice() {
  let n = 0;
  for (const doc of H.state.docs.filter((d) => d.editor)) {
    const key = `${SESSION}:${doc.id}`;
    try {
      if (!doc.editor.dirty) { if (doc.keptAt !== undefined) { await office.remove(key); delete doc.keptAt; } continue; }
      n += 1;
      if (doc.keptAt === (doc.touched ?? 0) && !doc.editor.editing) continue;
      const at = doc.touched ?? 0;
      const ext = { sheet: 'xlsx', slide: 'pptx', pdf: 'pdf', diagram: 'mdg', markdown: 'md', latex: 'tex' }[doc.type];
      const data = doc.type === 'latex' ? JSON.stringify(await H.latexDesk().pack(doc.editor.doc)) : await quietly(doc, () => docBytes(doc, ext));
      if (data.length > LARGEST * 2) continue;
      await office.set(key, { at: Date.now(), name: doc.name, path: doc.path ?? '', type: doc.type, ext, data });
      doc.keptAt = at;
    } catch { /* no storage, or an editor in the middle of something: the next time */ }
  }
  return n;
}

export function forget(doc) { if (doc?.editor) office.remove(`${SESSION}:${doc.id}`).catch(() => {}); }

/** What earlier runs left unsaved: [{ key, store, at, name, type }], newest first. */
export async function recoverable() {
  const live = await liveSessions();
  const out = [];
  for (const [store, type] of [[words, 'word'], [office, null]]) {
    let entries = [];
    try { entries = await store.entries(); } catch { continue; }
    for (const [key, v] of entries) if (sessionOf(key) !== SESSION && !live.has(sessionOf(key))) out.push({ key, store, at: v.at, name: v.name, path: v.path, type: type ?? v.type, value: v });
  }
  return out.sort((a, b) => b.at - a.at);
}

export const recoverCount = async () => (await recoverable()).length;

/** Opens what was left (asks which; values { keys: [...] | 'all' } answer for the checks). */
export async function recover(values = null) {
  const items = await recoverable();
  if (!items.length) { if (!values) await alertDialog({ title: t('cmd.recoverDocs'), message: t('recover.none'), icon: 'recoverDocs' }); return []; }
  if (!values) {
    const glyph = { word: 'wordFile', sheet: 'sheetFile', slide: 'slideFile', pdf: 'pdfFile', diagram: 'diagramFile', markdown: 'mdFile', latex: 'texFile' };
    const answer = await formDialog({ title: t('cmd.recoverDocs'), icon: 'recoverDocs', width: 600, labelWidth: 420, maxHeight: 380, ok: t('recover.open'), note: t('recover.note'), fields: items.map((item, i) => ({ id: `d${i}`, label: `${item.name} — ${when(item.at, getLanguage())}`, icon: glyph[item.type] ?? 'file', type: 'checkbox', value: true })) });
    if (!answer) return [];
    values = { keys: items.filter((_, i) => answer[`d${i}`]).map((item) => item.key) };
  }
  const wanted = values.keys === 'all' ? items.map((i) => i.key) : values.keys ?? [];
  const opened = [];
  for (const item of items) {
    if (wanted.includes(item.key)) {
      const stem = String(item.name).replace(/\.[^.]+$/, '');
      const name = t('recover.name', { name: stem });
      if (item.type === 'word') opened.push(await H.newDocument(JSON.parse(item.value.model), name));
      else {
        // (A LaTeX document comes back with the files it needs.)
        const doc = item.type === 'latex' ? await H.latexDesk().openModel(await H.latexDesk().unpack(JSON.parse(item.value.data)), name) : await openBytes(`${name}.${item.value.ext}`, item.value.data, { name, format: item.value.ext });
        if (doc?.editor) { doc.editor.dirty = true; touched(doc); opened.push(doc); }
      }
    }
    await item.store.remove(item.key).catch(() => {});
  }
  H.renderAll();
  return opened;
}

/** A spreadsheet, presentation or PDF was saved: the version list gets it; the oldest automatic ones go. */
export async function keepVersion(doc) {
  if (!doc?.editor || H.settings().keepVersions === false) return;
  try {
    const name = t('versions.saved');
    const data = await quietly(doc, () => docBytes(doc, extOf(doc)));
    if (data.length > LARGEST) return;
    await quietly(doc, () => versions.saveVersion(doc, name));
    const autos = (await versions.listVersions(doc)).filter((v) => ['저장', 'Saved', name].includes(v.name)).sort((a, b) => b.at - a.at);
    for (const old of autos.slice(KEEP_AUTO)) await versions.deleteVersion(doc, old.id);
  } catch { /* no storage: nothing is kept */ }
}

let last = Date.now();
/** The saving every few minutes (Settings → Files): documents that have a place to go to. */
export async function autoSave(dirty, force = false) {
  const minutes = H.settings().autosaveMinutes;
  if (!force && (!minutes || Date.now() - last < minutes * 60000)) return 0;
  last = Date.now();
  let n = 0;
  for (const doc of H.state.docs) {
    H.flushTyping();
    const place = doc.web ? doc.handle : doc.path;
    if (!place || !(doc.format) || !dirty(doc) || typeOf(doc) === null) continue;
    if (await quietly(doc, () => H.saveDocument(doc)).catch(() => false)) n += 1;
  }
  return n;
}

export function startKeeping() {
  setInterval(() => { keepOffice().catch(() => {}); }, 60000);
  globalThis.addEventListener?.('pagehide', () => { keepOffice().catch(() => {}); });
}
