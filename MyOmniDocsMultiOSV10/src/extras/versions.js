// Version history: named copies of a document, kept by the desktop program in the settings folder
// (src-tauri/src/versions.rs) or by the browser (IndexedDB). Restore puts a version's content in
// place of the document's as one undo step (in a shared session everyone gets it).
import { H, desktop, invoke, docBytes, extOf, replaceContent } from './host.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';

/** Which document the versions belong to: its file, its cloud place, or this tab. */
export function keyOf(doc) {
  if (!doc) return '';
  if (doc.cloud) return `cloud:${doc.cloud.driveId}:${doc.cloud.path}`;
  if (doc.path && !doc.web) return `file:${String(doc.path).toLowerCase()}`;
  doc.versionKey ??= `tab:${doc.name}:${Date.now()}`;
  return doc.versionKey;
}

// ───────────────────────── the browser's store

let dbPromise = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open('myomnidocs-named-versions', 1);
    open.onupgradeneeded = () => { const store = open.result.createObjectStore('v', { keyPath: 'id' }); store.createIndex('key', 'key'); };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const x = d.transaction('v', mode);
    const result = fn(x.objectStore('v'));
    x.oncomplete = () => resolve(result?.result ?? result);
    x.onerror = () => reject(x.error);
  });
}

export async function listVersions(doc) {
  const key = keyOf(doc);
  if (desktop) return invoke('versions_list', { key });
  const all = await tx('readonly', (s) => s.index('key').getAll(key));
  return (all ?? []).map(({ data, ...rest }) => rest).sort((a, b) => a.at - b.at);
}

export async function saveVersion(doc, name) {
  const ext = extOf(doc);
  const data = await docBytes(doc, ext);
  const at = Date.now();
  const author = H.settings().collabName || H.settings().author || '';
  if (desktop) return invoke('versions_add', { key: keyOf(doc), name, ext, data, author, at });
  const entry = { id: `v${at}`, key: keyOf(doc), name, ext, author, at, size: Math.round(data.length * 0.75), data };
  await tx('readwrite', (s) => s.put(entry));
  const { data: _omit, ...rest } = entry;
  return rest;
}

async function readVersion(doc, id) {
  if (desktop) return invoke('versions_read', { key: keyOf(doc), id });
  const entry = await tx('readonly', (s) => s.get(id));
  return entry?.data ?? null;
}

export async function deleteVersion(doc, id) {
  if (desktop) return invoke('versions_delete', { key: keyOf(doc), id });
  return tx('readwrite', (s) => s.delete(id));
}

export async function restoreVersion(doc, version) {
  const data = await readVersion(doc, version.id);
  if (!data) throw new Error(t('versions.missing'));
  await replaceContent(doc, `version.${version.ext}`, data);
  H.afterRemote(doc);
  H.notify('success', t('versions.restored', { name: version.name }));
}

/** Asks for a name and keeps the document as it is now. */
export async function saveVersionDialog(doc = H.activeDoc()) {
  if (!doc) return null;
  const v = await formDialog({ title: t('cmd.collab.saveVersion'), icon: 'versionSave', fields: [{ id: 'name', label: t('versions.versionName'), icon: 'tag', value: t('versions.defaultName', { date: new Date().toLocaleString() }), autofocus: true }] });
  if (!v) return null;
  const saved = await saveVersion(doc, v.name.trim() || t('versions.untitled'));
  H.notify('success', t('versions.savedNamed', { name: saved.name }));
  versionsCache = null;
  H.renderAssist();
  return saved;
}

let versionsCache = null;
/** The panel's Versions tab (the list is read when the tab is drawn). */
export function versionsTabHtml() {
  const doc = H.state.showStart ? null : H.activeDoc();
  if (!doc) return `<div class="assist-empty">${icon('versionList')}<p>${escapeHtml(t('versions.noDoc'))}</p></div>`;
  const key = keyOf(doc);
  if (!versionsCache || versionsCache.key !== key) {
    versionsCache = { key, list: null };
    listVersions(doc).then((list) => { if (versionsCache?.key === key) { versionsCache.list = list; H.renderAssist(); } }).catch(() => { versionsCache.list = []; H.renderAssist(); });
  }
  const list = versionsCache.list;
  const rows = list === null ? `<li class="muted">${escapeHtml(t('versions.loading'))}</li>` : list.length ? [...list].reverse().map((v) => `<li class="version-row"><span class="version-text">${icon('versionList')}<span><b>${escapeHtml(v.name)}</b><small class="muted">${escapeHtml(new Date(v.at).toLocaleString())}${v.author ? ` · ${escapeHtml(v.author)}` : ''}</small></span></span>
      <span class="version-buttons"><button type="button" class="small-button" data-version-restore="${escapeHtml(v.id)}" title="${escapeHtml(t('versions.restore'))}">${icon('versionRestore')}<span>${escapeHtml(t('versions.restore'))}</span></button><button type="button" class="small-button" data-version-delete="${escapeHtml(v.id)}" title="${escapeHtml(t('versions.delete'))}">${icon('trash')}<span>${escapeHtml(t('versions.delete'))}</span></button></span></li>`).join('') : `<li class="muted">${escapeHtml(t('versions.none'))}</li>`;
  return `<div class="assist-versions"><div class="assist-buttons"><button type="button" class="small-button" data-assist="version-save" title="${escapeHtml(t('cmd.collab.saveVersion'))}">${icon('versionSave')}<span>${escapeHtml(t('cmd.collab.saveVersion'))}</span></button></div><ul class="version-list">${rows}</ul></div>`;
}

export async function versionsClick(event) {
  const doc = H.activeDoc();
  const restore = event.target.closest('[data-version-restore]');
  if (restore) {
    const v = versionsCache?.list?.find((x) => x.id === restore.dataset.versionRestore);
    if (v && (await confirmDialog({ title: t('versions.restore'), message: t('versions.restoreConfirm', { name: v.name }), yes: t('versions.restore'), icon: 'versionRestore' })) === 'yes') await restoreVersion(doc, v);
    return true;
  }
  const del = event.target.closest('[data-version-delete]');
  if (del) {
    await deleteVersion(doc, del.dataset.versionDelete);
    versionsCache = null;
    H.renderAssist();
    return true;
  }
  return false;
}

export const forgetVersionsCache = () => { versionsCache = null; };
