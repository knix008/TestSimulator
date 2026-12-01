// Version History (PowerPoint File › Info › Version History, Keynote "Browse All Versions"):
//  * library decks: every save is a version in the database (db.rs myspeech_versions; web: IndexedDB);
//  * local documents: autosaved versions per document — desktop in the app data folder
//    (collab.rs), web in IndexedDB — written on every save and every autosave interval;
// The Version History pane (bottom panel tab) lists them with Preview (a read-only viewer
// window), Restore, Save a Copy and Compare with the current presentation.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml, uid } from '../core/util.js';
import { normalizeDoc } from '../core/model.js';
import * as P from '../io/platform.js';
import { docToBundle, bundleToDoc } from '../io/document.js';
import { renderScaled } from '../render/render.js';
import { openDialog, confirmBox, alertBox, toast, progressBox } from '../editor/dialogs.js';
import { icon } from '../editor/uiIcons.js';
import * as CS from './collabStore.js';
import { formatBytes } from './inspect.js';

const me = () => { const d = settings.get('db') || {}; return d.owner || settings.get('author') || ''; };
const when = (ms) => { try { return new Date(ms).toLocaleString(getLang()); } catch { return ''; } };
let lastSnap = { doc: null, modified: null };

/** Writes a local version of the open document (reason: 'save' | 'autosave' | 'restore' | 'manual'). */
export async function snapshot(reason = 'autosave', { force = false } = {}) {
  const d = store.doc;
  if (!d) return null;
  if (!force && lastSnap.doc === d.id && lastSnap.modified === d.modified) return null;
  try {
    const v = await CS.localVersionSave(d.id, docToBundle(d, store.media), { title: d.title || t('untitled'), author: me(), reason });
    lastSnap = { doc: d.id, modified: d.modified };
    refreshPane();
    return v;
  } catch (e) { console.warn('version snapshot', e); return null; }
}

/** All versions of the open document, newest first: [{ kind: 'db'|'local', key, time, author, size, label, reason, revision?, id? }]. */
export async function listVersions() {
  const d = store.doc;
  if (!d) return [];
  const out = [];
  if (store.dbRef) {
    try {
      for (const v of await CS.dbVersions(store.dbRef.id)) out.push({ kind: 'db', key: `db:${v.revision}`, revision: v.revision, time: v.saved * 1000, author: v.author, size: v.size, title: v.title, current: v.revision === store.dbRef.revision });
    } catch (e) { out.push({ kind: 'error', key: 'err', error: String(e.message || e) }); }
  }
  try {
    for (const v of await CS.localVersions(d.id)) out.push({ kind: 'local', key: `local:${v.id}`, id: v.id, time: v.time, author: v.author, size: v.size, title: v.title, reason: v.reason });
  } catch (e) { out.push({ kind: 'error', key: 'err2', error: String(e.message || e) }); }
  return out.sort((a, b) => (b.time || 0) - (a.time || 0));
}

/** { doc, media } of a version. */
export async function loadVersion(v) {
  const bundle = v.kind === 'db' ? await CS.dbVersionLoad(store.dbRef.id, v.revision, { password: store.encryptPassword, title: store.doc.title }) : await CS.localVersionLoad(store.doc.id, v.id);
  const r = bundleToDoc(bundle);
  for (const m of r.media.values()) m.url = URL.createObjectURL(new Blob([m.data], { type: m.mime }));
  return r;
}
const vLabel = (v) => (v.kind === 'db' ? t('ver.revision', { n: v.revision }) : t(`ver.reason.${v.reason || 'autosave'}`));

/** A read-only viewer window for a version. */
export async function previewVersion(v) {
  const pg = progressBox(t('dlg.opening'), { cancellable: false });
  let r;
  try { r = await loadVersion(v); } catch (e) { pg.close(); alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
  const { doc, media } = r;
  let i = 0;
  const body = document.createElement('div');
  body.className = 'ver-viewer';
  body.innerHTML = `<div class="ver-ro">${icon('lock')}<span>${escapeHtml(t('ver.readOnly'))}</span><b>${escapeHtml(doc.title || '')}</b><span>${escapeHtml(`${vLabel(v)} · ${when(v.time)} · ${v.author || ''}`)}</span></div><div class="ver-stage"></div><div class="ver-nav"></div><div class="ver-strip"></div>`;
  const stage = body.querySelector('.ver-stage'), nav = body.querySelector('.ver-nav'), strip = body.querySelector('.ver-strip');
  const mediaUrl = (id) => media.get(id)?.url || '';
  const show = () => {
    stage.replaceChildren(renderScaled(doc.slides[i], doc, 640, { mode: 'thumb', mediaUrl }));
    nav.innerHTML = '';
    const mk = (ic, title, fn, dis) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ibtn'; b.title = title; b.innerHTML = icon(ic); b.disabled = dis; b.addEventListener('click', fn); return b; };
    const lbl = document.createElement('span');
    lbl.className = 'ver-count';
    lbl.textContent = `${i + 1} / ${doc.slides.length}`;
    nav.append(mk('chevronLeft', t('ver.prevSlide'), () => { i--; show(); }, i === 0), lbl, mk('chevronRight', t('ver.nextSlide'), () => { i++; show(); }, i >= doc.slides.length - 1));
    strip.querySelectorAll('.ver-thumb').forEach((x, k) => x.classList.toggle('on', k === i));
  };
  doc.slides.forEach((s, k) => {
    const th = document.createElement('button');
    th.type = 'button';
    th.className = 'ver-thumb';
    th.appendChild(renderScaled(s, doc, 120, { mode: 'thumb', mediaUrl }));
    th.addEventListener('click', () => { i = k; show(); });
    strip.appendChild(th);
  });
  show();
  const ctx = openDialog({ id: 'version-view', title: t('ver.viewerTitle', { name: vLabel(v) }), icon: 'recent', size: 'xl', body, buttons: [
    { label: t('ver.compare'), icon: 'replaceAll', left: true, action: () => { compareVersion(v, r); return undefined; } },
    { label: t('ver.saveCopy'), icon: 'saveAs', left: true, action: () => { saveCopy(v, r); return false; } },
    { label: t('ver.restore'), icon: 'refresh', action: async () => { await restoreVersion(v, r); } },
    { label: t('btn.close'), primary: true, value: null },
  ] });
  ctx.result.then(() => { for (const m of media.values()) if (m.url) setTimeout(() => URL.revokeObjectURL(m.url), 2000); });
  return ctx;
}

/** Makes a version the current presentation (one undoable step); the current one is kept as a version first. */
export async function restoreVersion(v, loaded = null) {
  if (store.readOnly) { toast(t('prot.blocked')); return false; }
  if (!(await confirmBox(t('ver.restoreConfirm', { name: vLabel(v) }), { kind: 'warn' }))) return false;
  const { doc, media } = loaded || await loadVersion(v);
  await snapshot('restore', { force: true });
  for (const [id, m] of media) if (!store.media.has(id)) store.media.set(id, { ...m, url: m.url || URL.createObjectURL(new Blob([m.data], { type: m.mime })) });
  const keepId = store.doc.id;
  store.change(t('ver.restore'), (d) => {
    const n = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    n.id = keepId;
    for (const k of Object.keys(d)) delete d[k];
    Object.assign(d, n);
  });
  store._master = null;
  if (!store.doc.slides.some((s) => s.id === store.slideId)) store.slideId = store.doc.slides[0]?.id;
  store.selection = [];
  store.emit('slide'); store.emit('selection');
  if (store.dbRef) {
    const lib = await import('./library.js');
    await lib.saveToLibrary({ quiet: true });
  }
  toast(t('ver.restored', { name: vLabel(v) }), { kind: 'ok' });
  refreshPane();
  return true;
}

/** Saves a version as a separate presentation (library: a new deck; else a file). */
export async function saveCopy(v, loaded = null) {
  const { doc, media } = loaded || await loadVersion(v);
  const copy = normalizeDoc(JSON.parse(JSON.stringify(doc)));
  copy.id = uid('d');
  copy.title = `${doc.title || t('untitled')} (${vLabel(v)})`;
  const bundle = docToBundle(copy, media);
  try {
    if (store.dbRef) {
      const lib = await import('./library.js');
      const { currentUser } = lib;
      // a copy of an encrypted deck stays encrypted with the same password
      const enc = store.encryptPassword ? await (await import('./crypto.js')).encryptBytes(await P.packBundle(bundle), store.encryptPassword) : null;
      if (P.isDesktop) await P.invokeRaw('db_save', enc || bundle, { meta: JSON.stringify({ config: CS.dbConfig(), id: copy.id, title: copy.title, owner: currentUser(), shared: 0, slides: copy.slides.length, thumb: '', baseRevision: 0, author: currentUser(), encrypted: !!enc }) });
      else {
        const packed = enc || await P.packBundle(bundle);
        await P.idbPut('library', { id: copy.id, title: copy.title, owner: currentUser(), shared: 0, slides: copy.slides.length, thumb: '', updated: Date.now() / 1000, revision: 1, deleted: false, editor: currentUser(), data: packed });
        await CS.dbAddVersion(copy.id, 1, { author: currentUser(), title: copy.title, packed });
      }
      toast(t('ver.copySaved', { name: copy.title }), { kind: 'ok' });
      return true;
    }
    const name = `${copy.title.replace(/[\\/:*?"<>|]+/g, '_')}.spch`;
    const target = await P.pickSavePath(name, P.FILTERS.myspeech);
    if (!target) return false;
    await P.saveDocument(target, 'myspeech', bundle);
    toast(t('ver.copySaved', { name }), { kind: 'ok' });
    return true;
  } catch (e) { alertBox(t('msg.saveFailed', { msg: e.message || e }), { kind: 'error' }); return false; }
}

export async function compareVersion(v, loaded = null) {
  const r = loaded || await loadVersion(v);
  (await import('./compare.js')).startReview(r.doc, r.media, `${vLabel(v)} · ${when(v.time)}`);
}

export async function deleteLocal(v) {
  await CS.localVersionDelete(store.doc.id, v.id);
  refreshPane();
}

// ── the pane ──
let rendering = 0;
export async function renderVersionsPane(pane = document.querySelector('#versions-pane')) {
  if (!pane || pane.hidden) return;
  const my = ++rendering;
  if (!store.doc) { pane.innerHTML = ''; return; }
  const list = await listVersions();
  if (my !== rendering) return;
  pane.innerHTML = '';
  const bar = document.createElement('div');
  bar.className = 'ver-toolbar';
  const src = store.dbRef ? `${icon('db')}${escapeHtml(t('ver.srcLibrary', { rev: store.dbRef.revision }))}` : `${icon('document')}${escapeHtml(store.filePath ? store.filePath.split(/[\\/]/).pop() : t('ver.srcLocal'))}`;
  bar.innerHTML = `<span class="ver-src">${src}</span><span style="flex:1"></span>`;
  const mk = (ic, label, fn, cls = '') => { const b = document.createElement('button'); b.type = 'button'; b.className = `ibtn ${cls}`; b.title = label; b.innerHTML = `${icon(ic)}<span>${escapeHtml(label)}</span>`; b.addEventListener('click', fn); return b; };
  bar.append(mk('save', t('ver.saveNow'), async () => { await snapshot('manual', { force: true }); toast(t('ver.saved'), { kind: 'ok' }); }, 'ver-save-now'), mk('refresh', t('btn.refresh'), () => renderVersionsPane()));
  pane.appendChild(bar);
  const box = document.createElement('div');
  box.className = 'ver-list';
  if (!list.length) box.innerHTML = `<div class="dlg-hint">${icon('info')} ${escapeHtml(t('ver.none'))}</div>`;
  for (const v of list) {
    if (v.kind === 'error') { const e = document.createElement('div'); e.className = 'dlg-hint'; e.style.color = 'var(--danger)'; e.textContent = v.error; box.appendChild(e); continue; }
    const row = document.createElement('div');
    row.className = `ver-item ${v.kind}${v.current ? ' current' : ''}`;
    row.dataset.key = v.key;
    row.innerHTML = `<span class="ver-ico">${icon(v.kind === 'db' ? 'db' : v.reason === 'save' ? 'save' : 'clock')}</span><div class="ver-info"><div class="ver-title">${escapeHtml(vLabel(v))}${v.current ? ` <span class="badge green">${escapeHtml(t('ver.current'))}</span>` : ''}</div><div class="ver-meta">${escapeHtml(when(v.time))} · ${escapeHtml(v.author || '—')} · ${escapeHtml(formatBytes(v.size || 0))}</div></div><div class="ibtn-row"></div>`;
    const acts = row.querySelector('.ibtn-row');
    acts.append(
      mk('eye', t('ver.preview'), () => previewVersion(v), 'ver-preview'),
      mk('refresh', t('ver.restore'), () => restoreVersion(v), 'ver-restore'),
      mk('saveAs', t('ver.saveCopy'), () => saveCopy(v), 'ver-copy'),
      mk('replaceAll', t('ver.compare'), () => compareVersion(v), 'ver-compare'),
    );
    if (v.kind === 'local') acts.append(mk('trash', t('btn.delete'), () => deleteLocal(v), 'danger ver-delete'));
    row.addEventListener('dblclick', () => previewVersion(v));
    box.appendChild(row);
  }
  pane.appendChild(box);
}
export const refreshPane = () => renderVersionsPane();

export async function openVersionHistory() {
  const { ui } = await import('../editor/ui.js');
  ui.setBottomTab('versions');
}

// ── automatic local versions ──
let timer = null;
export function initVersions() {
  store.on('doc', () => { lastSnap = { doc: store.doc?.id, modified: store.doc?.modified }; refreshPane(); });
  // a save (file or library) writes a version
  // (library decks: the database keeps a version of every save already)
  store.on('dirty', (dirty) => { if (!dirty && store.doc && !store.dbRef && lastSnap.modified !== store.doc.modified) snapshot('save'); });
  store.on('dirty', () => { if (store.dbRef) refreshPane(); });
  document.addEventListener('msm-bottom-tab', (e) => { if (e.detail === 'versions') renderVersionsPane(); });
  const restart = () => {
    clearInterval(timer);
    const min = Math.max(1, Number(settings.get('autosaveMin')) || 2);
    timer = setInterval(() => { if (store.doc && store.dirty) snapshot('autosave'); }, min * 60000);
  };
  restart();
  settings.on('change', (k) => { if (k === 'autosaveMin') restart(); });
}
