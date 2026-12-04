// Open / save / import / recovery. The desktop converts in Rust (doc_open / doc_save); the web
// build uses the wasm core and downloads.
import { store } from '../core/store.js';
import { sessions } from '../core/sessions.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { mimeOfName, debounce } from '../core/util.js';
import { newDoc, makeSlide, makeElement } from '../core/model.js';
import * as P from './platform.js';
import { docToBundle, bundleToDoc } from './document.js';
import { slideToPng } from './rasterize.js';
import { openDialog, confirmBox, alertBox, progressBox, toast } from '../editor/dialogs.js';
import { escapeHtml } from '../core/util.js';
import { icon } from '../editor/uiIcons.js';
import * as ops from '../editor/ops.js';
import * as F from './formats.js';

const baseName = (p) => String(p || '').split(/[\\/]/).pop();
const stem = (p) => baseName(p).replace(/\.[^.]+$/, '');
let ui = null;
async function UI() { if (!ui) ui = (await import('../editor/ui.js')).ui; return ui; }

// Several documents are open at once (core/sessions.js, one tab each): opening never replaces
// another document, except an untouched blank one.
export async function newDocument(opts = {}) {
  sessions.forOpen({ replaceUntouched: false });   // "New" always gives another tab
  store.load(newDoc({ theme: settings.get('defaultTheme'), preset: settings.get('defaultSize'), author: settings.get('author'), ...opts }));
  sessions.active.origin = 'blank';
  sessions.emit('tabs');
  (await UI()).showHome(false);
  return true;
}

/** Put a loaded document into a tab (an untouched blank tab is reused) and show it. */
export async function loadIntoTab(doc, { origin = 'built', ...opts } = {}) {
  sessions.forOpen();
  store.load(doc, opts);
  sessions.active.origin = origin;
  sessions.emit('tabs');
  (await UI()).showHome(false);
  return sessions.active;
}

/** Load a document object built in code (templates, samples, AI). */
export async function openBuilt(doc, { title } = {}) {
  if (title) doc.title = title;
  await loadIntoTab(doc, { origin: 'built' });
  return true;
}

/** Before replacing the active document. With tabs nothing is replaced, so nothing to ask. */
export async function confirmClose() { return true; }

/** Ask whether to save one document's unsaved changes. false = cancelled. */
export async function confirmCloseSession(sess = sessions.active) {
  if (!sess || !sess.doc || !sess.dirty) return true;
  if (!sess.active) { sessions.activate(sess); (await UI()).showHome(false); }
  const name = sessions.titleOf(sess, t('untitled'));
  const r = await confirmBox(t('dlg.unsavedMsg', { name }), { title: t('dlg.unsavedTitle'), buttons: [
    { label: t('btn.dontSave'), value: 'discard', left: true, icon: 'trash', id: 'unsaved-discard' }, { label: t('btn.cancel'), value: null, icon: 'close', id: 'unsaved-cancel' }, { label: t('btn.save'), value: 'save', primary: true, icon: 'save', id: 'unsaved-save' }] });
  if (r === 'save') return save();
  if (r === 'discard') { P.recoveryDelete(sess.recoveryId).catch(() => {}); return true; }
  return false;
}

/** Closing the window: one question for every document with unsaved changes. */
export async function confirmCloseAll() {
  const dirty = sessions.dirtyList();
  if (!dirty.length) return true;
  if (dirty.length === 1) return confirmCloseSession(dirty[0]);
  const names = dirty.map((s) => `• ${sessions.titleOf(s, t('untitled'))}`).join('\n');
  const r = await confirmBox(t('tabs.unsavedMany', { n: dirty.length }), { title: t('dlg.unsavedTitle'), detail: names, buttons: [
    { label: t('tabs.discardAll'), value: 'discard', left: true, icon: 'trash', id: 'unsaved-discard' }, { label: t('btn.cancel'), value: null, icon: 'close', id: 'unsaved-cancel' }, { label: t('tabs.saveAll'), value: 'save', primary: true, icon: 'save', id: 'unsaved-save' }] });
  if (r === 'discard') { for (const s of dirty) P.recoveryDelete(s.recoveryId).catch(() => {}); return true; }
  if (r !== 'save') return false;
  for (const s of dirty) {
    sessions.activate(s);
    (await UI()).showHome(false);
    if (!(await save())) return false;
  }
  return true;
}

export async function openWithDialog({ pptxOnly = false } = {}) {
  if (P.isDesktop) {
    const picked = await P.nativeDialog.open({ filters: pptxOnly ? P.FILTERS.pptx : P.FILTERS.presentation, multiple: true });
    const list = (Array.isArray(picked) ? picked : picked ? [picked] : []).map((p) => (typeof p === 'string' ? p : p.path));
    for (const path of list) await openPath(path);
    return;
  }
  const picked = await P.pickFiles({ filters: pptxOnly ? P.FILTERS.pptx : P.FILTERS.presentation, multiple: true });
  for (const f of picked) await openBytes(f.bytes, f.name);
}

/** Switch to the tab that already shows this file. */
async function showOpen(sess) {
  sessions.activate(sess);
  (await UI()).showHome(false);
  return true;
}

export async function openPath(path, { quiet = false } = {}) {
  const open = sessions.findByPath(path);
  if (open) return showOpen(open);
  const pg = progressBox(t('dlg.opening'), { cancellable: false });
  pg.set(null, baseName(path));
  try {
    // package pptx: any format; protected PPTX files ask for their password
    const bundle = await F.withPassword((pw) => P.openDocumentPath(path, pw), baseName(path));
    if (!bundle) return false;
    const { doc, media } = bundleToDoc(bundle);
    await convertPictures(doc, media);   // package dnd: EMF / WMF / TIFF … pictures get a display copy
    const src = F.takeSource(doc);
    const isPptx = !!src && src.format !== 'myspeech' || !F.isNative(path);
    if (!doc.title || (src && src.template)) doc.title = (src && src.template) ? '' : stem(path);
    sessions.forOpen();
    store.load(doc, { path: isPptx ? null : path, format: 'myspeech', media: mapMedia(media) });
    if (isPptx && !(src && src.template)) store.pptxSource = path;
    sessions.active.origin = 'file';
    sessions.emit('tabs');
    settings.addRecent({ path, name: baseName(path) });
    (await UI()).showHome(false);
    F.afterOpen(src, path);
    return true;
  } catch (e) {
    // package collab: a password-protected .myspeech (decrypted in the page)
    pg.close();
    try { if (await (await import('../db/protect.js')).openEncryptedPath(path)) return !!store.doc; } catch (e2) { e = e2; }
    if (!quiet) alertBox(t('msg.openFailed', { msg: e.message || e }), { kind: 'error', detail: path });
    return false;
  } finally { pg.close(); }
}

export async function openBytes(bytes, name) {
  // package collab: a password-protected .myspeech asks for its password first
  try { bytes = await (await import('../db/protect.js')).decryptIfNeeded(bytes, name); } catch (e) { alertBox(t('msg.openFailed', { msg: e.message || e }), { kind: 'error', detail: name }); return false; }
  if (!bytes) return false;
  const pg = progressBox(t('dlg.opening'), { cancellable: false });
  pg.set(null, name);
  try {
    const bundle = await F.withPassword((pw) => P.openDocumentBytes(bytes, name, pw), name); // package pptx
    if (!bundle) return false;
    const { doc, media } = bundleToDoc(bundle);
    await convertPictures(doc, media);   // package dnd: EMF / WMF / TIFF … pictures get a display copy
    const src = F.takeSource(doc);
    if (!doc.title || (src && src.template)) doc.title = (src && src.template) ? '' : stem(name);
    sessions.forOpen();
    store.load(doc, { media: mapMedia(media) });
    sessions.active.origin = 'file';
    sessions.emit('tabs');
    (await UI()).showHome(false);
    F.afterOpen(src, name);
    return true;
  } catch (e) {
    alertBox(t('msg.openFailed', { msg: e.message || e }), { kind: 'error', detail: name });
    return false;
  } finally { pg.close(); }
}

function mapMedia(media) {
  for (const m of media.values()) m.url = URL.createObjectURL(new Blob([m.data], { type: m.mime }));
  return media;
}

export async function openRecent(r) {
  if (!P.isDesktop) return;
  await openPath(r.path);
}

/** A PPTX-family / PPT file gets the first slide as its preview picture (shown by Explorer and on the desktop). */
export async function previewEntries(format) {
  if (!/^(pptx|ppsx|potx|pptm|ppsm|potm|ppt|pps|pot)$/.test(format) || !store.doc?.slides.length) return [];
  try {
    const { previewPictures } = await import('./rasterize.js');
    const r = await previewPictures(store.doc.slides[0], store.doc, (id) => store.media.get(id));
    return /^(ppt|pps|pot)$/.test(format) ? [{ id: '__thumbdib', mime: 'image/bmp', data: r.dib }]
      : r.jpg ? [{ id: '__thumbjpg', mime: 'image/jpeg', data: r.jpg }] : [];
  } catch { return []; }   // no picture is better than no file
}

async function thumbBytes() {
  try { return await slideToPng(store.doc.slides[0], store.doc, (id) => store.media.get(id), 480); } catch { return null; }
}

export async function save() {
  if (!store.doc) return false;
  // package collab: Save always writes the file (Save As without a path); the library (DB) is also
  // written only when Settings › Database › "Also save to the database" is on and a DB is configured
  // (db/savePolicy.js). A DB failure never undoes the file.
  // saved in another format (Save As PPTX / PPT …): Save writes that file again, in that format
  const again = !store.filePath && P.isDesktop && store.savedFormat && typeof store.pptxSource === 'string' ? store.savedFormat : null;
  const ok = again ? await writeTo(store.pptxSource, again)
    : !store.filePath || !P.isDesktop ? await saveAs('myspeech') : await writeTo(store.filePath, 'myspeech');
  if (!ok) return false;
  const lib = await import('../db/library.js');
  if (lib.dbSavePlanNow() !== 'none') await lib.saveToLibrary({ quiet: true, afterFile: true });
  else if (store.dbRef) { store.libStale = true; store.emit('libStale', true); }   // the library copy is now older than the file
  return true;
}

export async function saveAs(format = 'myspeech', { password = '' } = {}) {
  if (!store.doc) return false;
  format = await (await import('../macros/macroUi.js')).macroSaveCheck(format);   // package macros: "VB project" warning for macro-free formats
  if (!format) return false;
  // Save As on the desktop: the file dialog's type list holds every format (user rule 2026-12-05: save as PPTX / PPT
  // from Save As too); a document that came from a PPTX / PPT file starts on that format. The chosen extension decides.
  let pick = format;
  if (format === 'myspeech' && P.isDesktop) {
    const src = String(store.pptxSource || '').match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
    if (src && F.formatInfo(src)) pick = src;
  }
  const info = F.formatInfo(pick);   // package pptx: pptx / ppsx / potx / odp / ppt …
  const ext = info ? info.ext : F.NATIVE_EXT;   // .spch (older files: .myspeech, still opened)
  const name = `${(store.doc.title || stem(store.filePath) || t('untitled')).replace(/[\\/:*?"<>|]+/g, '_')}.${ext}`;
  const filters = format === 'myspeech' && P.isDesktop ? P.saveAsFilters(pick)
    : info ? (format === 'pptx' ? P.FILTERS.pptxSave : P.FILTERS[format] || [{ name: info.ext.toUpperCase(), extensions: [info.ext] }]) : P.FILTERS.myspeech;
  const target = await P.pickSavePath(name, filters);
  if (!target) return false;
  if (format === 'myspeech' && typeof target === 'string') {
    const chosen = target.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
    const fmt = chosen && chosen !== 'spch' && chosen !== 'myspeech' ? F.formatInfo(chosen) : null;
    if (fmt) {
      const ok = await (await import('../macros/macroUi.js')).macroSaveCheck(fmt.id);   // macros: a macro-free format warns
      if (!ok) return false;
      return writeTo(target, ok, password);
    }
  }
  return writeTo(target, info && format !== 'myspeech' ? format : 'myspeech', password);
}

/** package pptx: "Save As Other Format" — PPTX / Show / Template / OpenDocument, with a password. */
export async function saveAsFormat(initial = 'pptx') {
  if (!store.doc) return false;
  const r = await F.saveFormatDialog(initial);
  if (!r) return false;
  return saveAs(r.format, { password: r.password });
}

async function writeTo(target, format, password = '', { quiet = false } = {}) {
  const pg = quiet ? { set() {}, close() {} } : progressBox(t('dlg.saving'), { cancellable: false });
  pg.set(null, typeof target === 'string' ? baseName(target) : target.download);
  // the tab being saved (the user may switch tabs while the file is written)
  const sess = sessions.active || sessions.adopt();
  try {
    const dfx = store.doc.settings?.embedFonts ? await import('../designfile/exportsMore.js') : null;   // package designfile: Embed fonts in the file
    if (dfx && format === 'myspeech') await dfx.prepareEmbeddedFonts();
    const bundle = docToBundle(format === 'myspeech' ? store.doc : (await import('../macros/macroModel.js')).macrosForFormat(await F.forExport(store.doc), format), store.media, format === 'myspeech' ? await thumbBytes() : null, await previewEntries(format));   // macrosForFormat: package macros
    // package collab: Encrypt with Password → the .myspeech is encrypted in the page
    const pw = F.passwordFor(format, password);
    const written = format === 'myspeech' && store.encryptPassword ? await (await import('../db/protect.js')).saveEncrypted(target, bundle)
      : dfx && ['pptx', 'ppsx', 'potx'].includes(format) && !pw ? await P.writeFile(target, await dfx.pptxWithFonts(await P.packBundle(bundle, format)), 'application/vnd.openxmlformats-officedocument.presentationml.presentation')   // package designfile: fonts in the PPTX
        : await P.saveDocument(target, format, bundle, pw);
    if (format === 'myspeech') {
      if (typeof target === 'string') { sess.patch({ filePath: target }); settings.addRecent({ path: target, name: baseName(target) }); }
      if (sess.active) store.setDirty(false); else sess.patch({ dirty: false });
      P.recoveryDelete(sess.recoveryId).catch(() => {});
    } else if (typeof target === 'string' && !F.isNative(target)) {
      // saved as PPTX / PPT / ODP … to a file: the document is saved (no question on exit, user report 2026-12-05)
      // and Save writes that file again
      sess.patch({ pptxSource: target, savedFormat: format, dirty: false });
      settings.addRecent({ path: target, name: baseName(target) });
      P.recoveryDelete(sess.recoveryId).catch(() => {});
    }
    if (!quiet) toast(t('msg.saved', { name: baseName(written) }), { kind: 'ok' });
    store.emit('dirty', store.dirty);
    return true;
  } catch (e) {
    alertBox(t('msg.saveFailed', { msg: e.message || e }), { kind: 'error' });
    return false;
  } finally { pg.close(); }
}

/** Close the active document's tab (Ctrl+W). */
export async function closeDocument() { return closeTab(sessions.active); }

/** Close one tab, asking to save first. false = cancelled. */
export async function closeTab(sess) {
  if (!sess) return false;
  const { canvas } = await import('../editor/canvas.js');
  if (sess.active && canvas.editing) canvas.endEdit();   // typed text belongs to the document
  if (!(await confirmCloseSession(sess))) return false;
  const ui = await UI();
  sessions.close(sess);
  if (!sessions.count) await ui.showHome(true);
  return true;
}

/** Close several tabs one after another (stops at the first cancelled question). */
export async function closeTabs(list) {
  for (const s of [...list]) if (sessions.list.includes(s) && !(await closeTab(s))) return false;
  return true;
}

export async function exitApp() {
  if (!(await confirmCloseAll())) return;
  for (const s of sessions.list) s.patch({ dirty: false });
  store.setDirty(false);
  if (P.isDesktop) window.__TAURI__.window.getCurrentWindow().destroy();
  else window.close();
}

// ── media ──
function imageSize(url) {
  return new Promise((res) => { const im = new Image(); im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => res({ w: 640, h: 480 }); im.src = url; });
}
export async function addImageBytes(bytes, name, opts = {}) {
  // package dnd: every picture format (converted when the webview cannot draw it), one undo step
  return (await import('../dnd/dnd.js')).insertPictureBytes(bytes, name, opts);
}
export async function insertImageDialog({ replace = null } = {}) {
  const files = await P.pickFiles({ filters: P.FILTERS.image, multiple: !replace });
  if (!files.length) return;
  if (replace) { await addImageBytes(files[0].bytes, files[0].name, { replace }); return; }
  for (const f of files) await addImageBytes(f.bytes, f.name);
}
export async function insertMediaDialog(kind) {
  const [f] = await P.pickFiles({ filters: kind === 'audio' ? P.FILTERS.audio : P.FILTERS.video });
  if (!f) return;
  const id = store.addMedia(f.bytes, mimeOfName(f.name), f.name);
  ops.insertMedia(id, kind);
}
export async function pickImageForFill() {
  const [f] = await P.pickFiles({ filters: P.FILTERS.image });
  if (!f) return;
  const id = await pictureId(f);
  if (!id) return;
  ops.updateSel(t('i.fill'), (x) => { if (x.fill !== undefined) x.fill = { type: 'image', media: id, mode: 'cover' }; });
}
export async function pickImageForBackground(slide) {
  const [f] = await P.pickFiles({ filters: P.FILTERS.image });
  if (!f) return;
  const id = await pictureId(f);
  if (!id) return;
  if (slide.isMaster) store.change(t('i.background'), () => { slide.background = { type: 'image', media: id, mode: 'cover' }; });   // package master: the master / layout shown
  else ops.setSlideProp((s) => { s.background = { type: 'image', media: id, mode: 'cover' }; }, t('i.background'), [slide.id]);
}

/** package dnd: a picked picture file stored as a picture the webview draws → media id (null on error). */
async function pictureId(f) {
  try { const p = await (await import('../dnd/dnd.js')).storePicture(f.bytes, f.name, { page: 0 }); return (Array.isArray(p) ? p[0] : p)?.media || null; }
  catch (e) { alertBox(e.message || String(e), { kind: 'error', detail: f.name }); return null; }
}

export async function importImagesAsSlides() {
  const files = await P.pickFiles({ filters: P.FILTERS.image, multiple: true });
  if (!files.length) return;
  const ids = [];
  for (const f of files) {
    // package dnd: every picture format (a display copy when the webview cannot draw it)
    try { const p = await (await import('../dnd/dnd.js')).storePicture(f.bytes, f.name, { page: 0 }); const one = Array.isArray(p) ? p[0] : p; if (one) ids.push({ id: one.media, w: one.w, h: one.h, name: f.name, original: one.original }); }
    catch (e) { alertBox(e.message || String(e), { kind: 'error', detail: f.name }); }
  }
  if (!ids.length) return;
  let last;
  store.change(t('cmd.importImages'), (doc) => {
    const at = doc.slides.findIndex((s) => s.id === store.slideId);
    const made = ids.map((m) => {
      const s = makeSlide(doc, 'blank');
      const k = Math.min(doc.size.w / m.w, doc.size.h / m.h);
      const w = m.w * k, h = m.h * k;
      s.elements.push(makeElement('image', { media: m.id, original: m.original || null, name: m.name, x: (doc.size.w - w) / 2, y: (doc.size.h - h) / 2, w, h, natW: m.w, natH: m.h }));
      return s;
    });
    doc.slides.splice(at + 1, 0, ...made);
    last = made.at(-1).id;
  });
  store.goto(last);
  toast(t('msg.imported', { n: ids.length }), { kind: 'ok' });
}

export async function importOutline() {
  const [f] = await P.pickFiles({ filters: P.FILTERS.text });
  if (!f) return;
  const items = ops.parseOutline(new TextDecoder().decode(f.bytes));
  if (!items.length) return;
  ops.insertOutlineSlides(items);
  toast(t('msg.imported', { n: items.length }), { kind: 'ok' });
}

/** Files dropped on the window / canvas — package dnd handles every kind (src/js/dnd/dnd.js). */
export async function handleDrop(fileList, at) {
  return (await import('../dnd/dnd.js')).dropFiles(fileList, at);
}

/** package dnd: pictures the webview cannot draw (EMF, WMF, TIFF, HEIC …) in an opened file. */
async function convertPictures(doc, media) {
  try { await (await import('../dnd/importFix.js')).convertImportedPictures(doc, media); } catch (e) { console.warn('picture conversion', e); }
}

// ── autosave / recovery ──
let timer = null;
let saveTimer = null;
export function startAutosave() {
  clearInterval(timer);
  clearInterval(saveTimer);
  const min = Number(settings.get('autosaveMin')) || 0;
  if (min) timer = setInterval(() => autosaveAll(), min * 60000);
  // AutoSave (user rule: on by default, every 10 minutes, set in Settings › General)
  const smin = Math.max(1, Math.min(120, Number(settings.get('autoSaveMin')) || 10));
  if (settings.get('autoSave') !== false) saveTimer = setInterval(() => autoSaveFiles(), smin * 60000);
}

/**
 * AutoSave: every changed document that already has its own .spch file on disk is written to
 * that file (desktop). Documents without a file — new ones, PPTX/ODP files, the web build,
 * read-only or encrypted ones — get a recovery copy instead, so nothing is lost and no file is
 * converted behind the user's back. The DB is written only under the save policy (active tab).
 */
export async function autoSaveFiles() {
  let saved = 0, recovered = 0;
  for (const s of sessions.list.length ? sessions.list : []) {
    if (!s.doc || !s.dirty) continue;
    const path = s.filePath;
    const canFile = P.isDesktop && typeof path === 'string' && F.isNative(path) && !s.get('readOnly') && !s.get('encryptPassword') && !s.get('pptxSource');
    try {
      if (canFile) {
        if (s.active) {
          if (await writeTo(path, 'myspeech', '', { quiet: true })) saved++;
          const lib = await import('../db/library.js');
          if (lib.dbSavePlanNow() !== 'none') await lib.saveToLibrary({ quiet: true, afterFile: true });
        } else {
          await P.saveDocument(path, 'myspeech', docToBundle(s.doc, s.media, null), '');
          s.patch({ dirty: false });
          P.recoveryDelete(s.recoveryId).catch(() => {});
          saved++;
        }
      } else {
        await P.recoverySave(s.recoveryId, sessions.titleOf(s, t('untitled')), docToBundle(s.doc, s.media));
        recovered++;
      }
    } catch (e) { console.warn('autosave', e); }
  }
  if (saved || recovered) {
    const el = document.getElementById('st-saved');
    if (el) el.textContent = t(saved ? 'st.autoSavedFile' : 'st.autosaved', { time: new Date().toLocaleTimeString() });
  }
  return { saved, recovered };
}

/** Recovery copies of every open document with unsaved changes (each tab has its own id). */
export async function autosaveAll() {
  let n = 0;
  for (const s of sessions.list.length ? sessions.list : []) {
    if (!s.doc || !s.dirty) continue;
    try {
      await P.recoverySave(s.recoveryId, sessions.titleOf(s, t('untitled')), docToBundle(s.doc, s.media));
      n++;
    } catch (e) { console.warn('autosave', e); }
  }
  if (n) {
    const el = document.getElementById('st-saved');
    if (el) el.textContent = t('st.autosaved', { time: new Date().toLocaleTimeString() });
  }
  return n;
}

async function openRecovered(r) {
  const open = sessions.list.find((s) => s.recoveryId === r.id);
  if (open) { await showOpen(open); return; }
  const bundle = await P.recoveryLoad(r.id);
  const { doc, media } = bundleToDoc(bundle);
  await loadIntoTab(doc, { origin: 'recovery', media: mapMedia(media) });
  store.recoveryId = r.id;
  store.setDirty(true);
}

export async function recoverDialog(auto = false) {
  let list = [];
  try { list = await P.recoveryList(); } catch { list = []; }
  // (documents already open again in a tab — session restore — are not offered twice)
  if (auto) list = list.filter((r) => !sessions.list.some((s) => s.recoveryId === r.id));
  if (auto && !list.length) return;
  const body = document.createElement('div');
  if (auto) body.innerHTML = `<div class="dlg-msg" style="margin-bottom:10px">${escapeHtml(t('dlg.recoverFound'))}</div>`;
  const box = document.createElement('div');
  box.className = 'lib-list';
  if (!list.length) box.innerHTML = `<div class="dlg-hint">${escapeHtml(t('dlg.recoverEmpty'))}</div>`;
  for (const r of list) {
    const it = document.createElement('div');
    it.className = 'lib-item';
    it.style.gridTemplateColumns = '1fr auto';
    it.innerHTML = `<div><div class="li-title">${escapeHtml(r.title)}</div><div class="li-meta">${escapeHtml(new Date(r.time).toLocaleString())} · ${(r.size / 1024).toFixed(0)} KB</div></div><div class="ibtn-row"><button class="ibtn primary">${icon('refresh')}${escapeHtml(t('btn.open'))}</button><button class="ibtn danger">${icon('trash')}</button></div>`;
    const [openB, delB] = it.querySelectorAll('button');
    openB.addEventListener('click', async () => {
      await openRecovered(r);
      ctx.close();
      toast(t('msg.recovered'), { kind: 'ok' });
    });
    delB.addEventListener('click', async () => { await P.recoveryDelete(r.id); it.remove(); });
    box.appendChild(it);
  }
  body.appendChild(box);
  // several documents were open: bring them all back, each in its own tab
  const all = list.length > 1 ? [{ label: t('tabs.recoverAll'), icon: 'refresh', id: 'recover-all', left: true, action: async () => {
    for (const r of list) { try { await openRecovered(r); } catch (e) { console.warn('recover', e); } }
    toast(t('msg.recovered'), { kind: 'ok' });
    return null;
  } }] : [];
  const ctx = openDialog({ id: 'recover', title: t('dlg.recoverTitle'), icon: 'refresh', size: 'l', body, buttons: [...all, { label: t('btn.close'), value: null }] });
}

// ── open tabs: kept in the settings and opened again on the next start ──
let restoring = false;
/** Remember the open tabs (file path / library id / recovery id) for the next start. */
export function saveOpenTabs() {
  if (restoring) return;
  const list = sessions.list.filter((s) => s.doc).map((s) => ({
    title: sessions.titleOf(s, t('untitled')),
    path: s.filePath || s.get('pptxSource') || null,
    db: s.dbRef ? { ...s.dbRef } : null,
    recoveryId: s.recoveryId || null,
    dirty: s.dirty,
    active: s.active,
  })).filter((e) => e.path || e.db || e.dirty);
  const cur = JSON.stringify(settings.get('openTabs') || []);
  if (cur !== JSON.stringify(list)) settings.set('openTabs', list);
}
export const saveOpenTabsSoon = debounce(saveOpenTabs, 400);

/** Open the tabs of the last session (Settings › General › Restore open documents). Returns the count. */
export async function restoreOpenTabs() {
  if (settings.get('restoreTabs') === false) return 0;
  const saved = settings.get('openTabs') || [];
  if (!saved.length) return 0;
  let recIds = new Set();
  try { recIds = new Set((await P.recoveryList()).map((r) => r.id)); } catch { /* none */ }
  let n = 0, activeSess = null;
  restoring = true;
  try {
    for (const e of saved) {
      try {
        let ok = false;
        if (e.recoveryId && recIds.has(e.recoveryId)) {
          // unsaved changes of the last session: the recovery copy, still bound to its file / library deck
          const { doc, media } = bundleToDoc(await P.recoveryLoad(e.recoveryId));
          const pptx = !!e.path && !F.isNative(e.path);   // package pptx: any imported format
          await loadIntoTab(doc, { origin: e.path || e.db ? 'file' : 'recovery', media: mapMedia(media), path: e.path && !pptx ? e.path : null, dbRef: e.db || null });
          if (pptx) store.pptxSource = e.path;
          store.recoveryId = e.recoveryId;
          store.setDirty(true);
          ok = true;
        } else if (e.path && P.isDesktop) ok = await openPath(e.path, { quiet: true });
        else if (e.db) ok = !!(await (await import('../db/library.js')).openLibraryById(e.db.id));
        if (ok) { n++; if (e.active) activeSess = sessions.active; }
      } catch (err) { console.warn('restore tab', err); }
    }
  } finally { restoring = false; }
  if (activeSess) sessions.activate(activeSess);
  saveOpenTabs();
  return n;
}

export const debouncedNothing = debounce(() => {}, 0);
