// Library: presentations stored in a database (desktop: SQLite by default, or MySQL /
// MariaDB / PostgreSQL / SQL Server through Rust; web: IndexedDB). Decks are shared with the
// people who use the same server database: private / view / edit.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml, uid, bytesToBase64 } from '../core/util.js';
import * as P from '../io/platform.js';
import { docToBundle, bundleToDoc } from '../io/document.js';
import { slideToPng } from '../io/rasterize.js';
import { openDialog, confirmBox, alertBox, toast, progressBox } from '../editor/dialogs.js';
import { h, select, seg } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { confirmClose } from '../io/files.js';
import * as CS from './collabStore.js';
import { dbConfigured, dbSavePlan } from './savePolicy.js';

const config = () => ({ ...settings.get('db'), port: settings.get('db').port ? Number(settings.get('db').port) : null });
const owner = () => settings.get('db').owner || settings.get('author') || 'me';
/** The name this window works under (library owner name, else the author name). */
export const currentUser = owner;
/** Is a database set up (desktop: SQLite, or a server with host + database; web: IndexedDB)? */
export const isDbConfigured = () => dbConfigured(settings.get('db'), P.isDesktop);
/** What a file save also does with the library now: 'none' | 'create' | 'update' (savePolicy.js). */
export const dbSavePlanNow = () => dbSavePlan({ alsoToDb: !!settings.get('saveAlsoToDb'), configured: isDbConfigured(), dbRef: store.dbRef });
/** A library deck as a bundle (encrypted decks: `password`, else asked); null = cancelled. */
export const loadDeck = (id, opts) => backend.load(id, opts);
export const listDecks = () => backend.list();   // package textmore: Reuse Slides from a library deck

// ── backend ──
const backend = {
  async list() {
    if (P.isDesktop) return P.invoke('db_list', { config: config(), owner: owner() });
    return (await P.idbAll('library')).filter((r) => !r.deleted && (r.owner === owner() || r.shared > 0)).map(({ data, ...r }) => r).sort((a, b) => b.updated - a.updated);
  },
  async load(id, { password = null, title = '', remember = true } = {}) {
    let raw;
    if (P.isDesktop) { const r = await P.invoke('db_load', { config: config(), id }); raw = r instanceof Uint8Array ? r : new Uint8Array(r); } else {
      const r = await P.idbGet('library', id);
      if (!r || !r.data) throw new Error('not found');
      raw = r.data;
      title ||= r.title;
    }
    return CS.openStored(raw, { password, title, remember });
  },
  /** `bundle` = a bundle, or (meta.encrypted) the encrypted .myspeech bytes. */
  async save(bundle, meta) {
    if (P.isDesktop) return P.invokeRaw('db_save', bundle, { meta: JSON.stringify({ ...meta, config: config() }) });
    const cur = await P.idbGet('library', meta.id);
    if (cur && !cur.deleted && !meta.force && cur.revision !== meta.baseRevision) throw new Error(`conflict:${cur.revision}`);
    const revision = (cur?.revision || 0) + 1;
    const packed = meta.encrypted ? bundle : await P.packBundle(bundle);
    const keepOwner = cur && !cur.deleted ? cur.owner : meta.owner;
    await P.idbPut('library', { id: meta.id, title: meta.title, owner: keepOwner || meta.owner, shared: cur && !cur.deleted && cur.owner !== meta.owner ? cur.shared : meta.shared, slides: meta.slides, thumb: meta.thumb, updated: Date.now() / 1000, revision, deleted: false, editor: meta.author, data: packed });
    // Version History: every library save is kept (the desktop does this in db.rs)
    await CS.dbAddVersion(meta.id, revision, { author: meta.author, title: meta.title, packed });
    await CS.touchUser(meta.author);
    CS.announce({ type: 'saved', deck: meta.id, revision, editor: meta.author });
    return { revision };
  },
  async remove(id) {
    if (P.isDesktop) return P.invoke('db_delete', { config: config(), id });
    const r = await P.idbGet('library', id);
    if (r) await P.idbPut('library', { ...r, deleted: true, data: null, revision: (r.revision || 0) + 1 });
    await CS.dbDropVersions(id);
  },
  async share(id, shared) {
    if (P.isDesktop) return P.invoke('db_set_shared', { config: config(), id, shared });
    const r = await P.idbGet('library', id);
    if (r) await P.idbPut('library', { ...r, shared });
  },
};

export function describeDb() {
  const c = settings.get('db');
  if (!P.isDesktop) return 'IndexedDB (browser)';
  return c.kind === 'sqlite' ? `SQLite · ${c.file || t('set.dbFileDefault')}` : `${c.kind} · ${c.user || ''}@${c.host}:${c.port || ''}/${c.database}`;
}

/** A small, strongly blurred thumbnail for encrypted decks (shows the colours, not the content). */
async function blurredThumb() {
  try {
    const png = await slideToPng(store.doc.slides[0], store.doc, (id) => store.media.get(id), 160);
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 160; c.height = Math.max(1, Math.round((160 * img.naturalHeight) / img.naturalWidth));
    const g = c.getContext('2d');
    g.filter = 'blur(10px)';
    g.drawImage(img, -20, -20, c.width + 40, c.height + 40);
    URL.revokeObjectURL(img.src);
    return c.toDataURL('image/jpeg', 0.6);
  } catch { return ''; }
}

async function thumbDataUrl() {
  try { return `data:image/png;base64,${bytesToBase64(await slideToPng(store.doc.slides[0], store.doc, (id) => store.media.get(id), 320))}`; } catch { return ''; }
}

export async function saveToLibrary({ quiet = false, asCopy = false, force = false, silent = false, afterFile = false } = {}) {
  if (!store.doc) return false;
  const ref = store.dbRef;
  const readOnly = ref && ref.owner !== owner() && ref.shared < 2;
  if (readOnly && !asCopy) { toast(t('lib.readOnly')); return saveToLibrary({ quiet, asCopy: true, afterFile }); }
  const id = !ref || asCopy ? uid('d') : ref.id;
  const title = (store.doc.title || t('untitled')) + (asCopy && ref ? t('lib.copySuffix') : '');
  const pg = quiet || silent ? null : progressBox(t('dlg.saving'), { cancellable: false });
  pg?.set(null, describeDb());
  try {
    // desktop: the thumbnail travels inside the bundle (__thumb), not in the request header
    let thumbPng = null;
    if (P.isDesktop) { try { thumbPng = await slideToPng(store.doc.slides[0], store.doc, (mid) => store.media.get(mid), 320); } catch { /* none */ } }
    let bundle = docToBundle(store.doc, store.media, thumbPng);
    const meta = { id, title, owner: asCopy || !ref ? owner() : ref.owner, shared: asCopy || !ref ? 0 : ref.shared, slides: store.doc.slides.length, thumb: P.isDesktop ? '' : await thumbDataUrl(), baseRevision: asCopy || !ref ? 0 : ref.revision, force, author: owner() };
    // package collab: Encrypt with Password also covers library decks — the packed deck is encrypted
    // in the page and stored as is; the list keeps only a blurred thumbnail
    if (store.encryptPassword) {
      const { encryptBytes } = await import('./crypto.js');
      bundle = await encryptBytes(await P.packBundle(docToBundle(store.doc, store.media)), store.encryptPassword);
      meta.encrypted = true;
      meta.thumb = await blurredThumb();
    }
    const res = await backend.save(bundle, meta);
    store.dbRef = { id, revision: res.revision, shared: meta.shared, owner: meta.owner };
    if (asCopy) store.doc.title = title;
    store.setDirty(false);
    store.libStale = false;
    store.emit('libStale', false);
    store.emit('dirty', false);
    (await import('./coauthor.js')).synced(res.revision);
    if (!silent) toast(afterFile ? t('save.alsoDb', { rev: res.revision }) : t('lib.saved'), { kind: 'ok' });
    return true;
  } catch (e) {
    const m = /conflict:(\d+)/.exec(String(e.message || e));
    pg?.close();
    if (m && silent) return 'conflict';
    if (m) {
      // co-authoring: bring the other person's changes in and save again (a real conflict asks)
      if (!asCopy && !force && store.dbRef) {
        const merged = await (await import('./coauthor.js')).pull({ interactive: true });
        if (merged === 'merged') return saveToLibrary({ quiet, silent });
      }
      const r = await confirmBox(t('lib.conflict', { rev: m[1] }), { buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.saveCopy'), value: 'copy', icon: 'duplicate' }, { label: t('btn.overwrite'), value: 'force', primary: true, icon: 'save' }] });
      if (r === 'copy') return saveToLibrary({ asCopy: true });
      if (r === 'force') return saveToLibrary({ force: true });
      return false;
    }
    if (silent) { console.warn('library autosave', e); return false; }
    // after a file save: the file is written, the library part only warns
    if (afterFile) { toast(t('save.dbFailed', { msg: e.message || e }), { kind: 'error', ms: 6000 }); return false; }
    alertBox(t('msg.saveFailed', { msg: e.message || e }), { kind: 'error', detail: describeDb() });
    return false;
  } finally { pg?.close(); }
}

export async function openLibrary() {
  let rows = [];
  let filter = 'all';
  let selected = null;
  const list = h('div', { class: 'lib-list' });
  const info = h('div', { class: 'dlg-hint', html: `${icon('db')} ${escapeHtml(describeDb())}` });
  const search = h('input', { type: 'search', placeholder: t('dlg.search'), style: 'flex:1' });
  search.addEventListener('keydown', (e) => e.stopPropagation());
  search.addEventListener('input', () => draw());
  const tabs = seg([{ value: 'all', label: t('lib.all') }, { value: 'mine', label: t('lib.mine') }, { value: 'shared', label: t('lib.shared') }], 'all', (v) => { filter = v; draw(); });
  const sharedLabel = (s) => (s === 2 ? t('lib.sharedEdit') : s === 1 ? t('lib.sharedRead') : t('lib.private'));
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const shown = rows.filter((r) => (filter === 'all' || (filter === 'mine' ? r.owner === owner() : r.owner !== owner())) && (!q || r.title.toLowerCase().includes(q) || (r.owner || '').toLowerCase().includes(q)));
    list.innerHTML = '';
    if (!shown.length) { list.appendChild(h('div', { class: 'sp-empty', html: `${icon('info')}${escapeHtml(t('lib.empty'))}` })); return; }
    for (const r of shown) {
      const it = h('div', { class: `lib-item${selected === r.id ? ' on' : ''}`, html: `<img src="${escapeHtml(r.thumb || './assets/icon.png')}" alt=""><div><div class="li-title">${escapeHtml(r.title)}</div><div class="li-meta">${escapeHtml(r.owner || '')} · ${escapeHtml(t('lib.slides', { n: r.slides }))} · ${escapeHtml(new Date(r.updated * 1000).toLocaleString(getLang()))} · rev ${r.revision}</div><div style="margin-top:4px"><span class="badge ${r.shared ? 'green' : ''}">${escapeHtml(sharedLabel(r.shared))}</span></div></div><div class="ibtn-row"></div>` });
      const btns = it.querySelector('.ibtn-row');
      const open = h('button', { type: 'button', class: 'ibtn primary', html: `${icon('open')}${escapeHtml(t('btn.open'))}` });
      open.addEventListener('click', (e) => { e.stopPropagation(); openRow(r); });
      btns.appendChild(open);
      if (r.owner === owner()) {
        const del = h('button', { type: 'button', class: 'ibtn danger', title: t('btn.delete'), html: icon('trash') });
        del.addEventListener('click', async (e) => { e.stopPropagation(); if (await confirmBox(t('lib.deleteConfirm', { name: r.title }))) { await backend.remove(r.id); refresh(); } });
        const sh = h('button', { type: 'button', class: 'ibtn', title: t('lib.sharing'), html: icon('share') });
        sh.addEventListener('click', (e) => { e.stopPropagation(); const rect = sh.getBoundingClientRect(); ContextMenu.show(rect.left, rect.bottom, [0, 1, 2].map((v) => ({ label: sharedLabel(v), checked: r.shared === v, icon: icon(v ? 'share' : 'lock'), action: async () => { await backend.share(r.id, v); refresh(); } }))); });
        btns.append(sh, del);
      }
      it.addEventListener('click', () => { selected = r.id; draw(); });
      it.addEventListener('dblclick', () => openRow(r));
      list.appendChild(it);
    }
  };
  const refresh = async () => {
    list.innerHTML = `<div class="sp-empty">${icon('refresh')}…</div>`;
    try { rows = await backend.list(); draw(); } catch (e) { list.innerHTML = ''; list.appendChild(h('div', { class: 'dlg-msg', style: 'color:var(--danger)', text: String(e.message || e) })); }
  };
  const openRow = async (r) => {
    if (!(await confirmClose())) return;
    const pg = progressBox(t('dlg.opening'), { cancellable: false });
    try {
      await openLibraryRow(r);
      ctx.close();
    } catch (e) { alertBox(t('msg.openFailed', { msg: e.message || e }), { kind: 'error' }); } finally { pg.close(); }
  };
  const body = h('div', {}, h('div', { style: 'display:flex;gap:8px;align-items:center;margin-bottom:8px' }, tabs, search), list, h('div', { style: 'margin-top:8px' }, info));
  const ctx = openDialog({ id: 'library', title: t('lib.title'), icon: 'db', size: 'xl', body, buttons: [
    { label: t('cmd.dbSettings'), icon: 'settings', left: true, action: () => { import('../editor/settingsDialog.js').then((m) => m.openSettings('db')); return undefined; } },
    { label: t('btn.refresh'), icon: 'refresh', action: () => { refresh(); return false; } },
    ...(store.doc ? [{ label: t('cmd.saveToDb'), icon: 'save', action: async () => { await saveToLibrary(); refresh(); return false; } }] : []),
    { label: t('btn.close'), primary: true, value: null },
  ] });
  refresh();
}

export async function shareDialog() {
  if (!store.doc) return;
  if (!store.dbRef) { const ok = await saveToLibrary(); if (!ok) return; }
  const ref = store.dbRef;
  let level = ref.shared || 0;
  const body = h('div', { class: 'dlg-form' },
    h('div', { class: 'dlg-hint', text: t('set.dbHint') }),
    h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('lib.sharing') }), h('div', { class: 'dlg-ctl' }, select([{ value: '0', label: t('lib.private') }, { value: '1', label: t('lib.sharedRead') }, { value: '2', label: t('lib.sharedEdit') }], String(level), (v) => { level = Number(v); }))),
    h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('lib.where') }), h('div', { class: 'dlg-ctl', html: `${icon('db')}<span>${escapeHtml(describeDb())}</span>` })),
  );
  openDialog({ id: 'share', title: t('cmd.share'), icon: 'share', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.apply'), primary: true, action: async () => {
    try { await backend.share(ref.id, level); store.dbRef = { ...ref, shared: level }; toast(t('lib.saved'), { kind: 'ok' }); } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return false; }
  } }] });
}

export async function testDb(cfg) {
  if (!P.isDesktop) return { ok: true, info: 'IndexedDB' };
  try { return { ok: true, info: await P.invoke('db_test', { config: { ...cfg, port: cfg.port ? Number(cfg.port) : null } }) }; } catch (e) { return { ok: false, info: String(e.message || e) }; }
}
export async function createDb(cfg) {
  return P.invoke('db_create_database', { config: { ...cfg, port: cfg.port ? Number(cfg.port) : null } });
}

// ── tabs (package tabs): a library deck opens in its own tab; an open one is switched to ──
/** Open a library row ({ id, revision, shared, owner }) in a tab. */
export async function openLibraryRow(r) {
  const { sessions } = await import('../core/sessions.js');
  const files = await import('../io/files.js');
  const open = sessions.findByDb(r.id);
  if (open) { sessions.activate(open); (await import('../editor/ui.js')).ui.showHome(false); return open; }
  const bundle = await backend.load(r.id, { title: r.title });
  if (!bundle) return null;   // an encrypted deck whose password question was cancelled
  const { doc, media } = bundleToDoc(bundle);
  for (const m of media.values()) m.url = URL.createObjectURL(new Blob([m.data], { type: m.mime }));
  return files.loadIntoTab(doc, { origin: 'library', media, dbRef: { id: r.id, revision: r.revision, shared: r.shared, owner: r.owner } });
}
/** Open a library deck by id (session restore); null when it is gone. */
export async function openLibraryById(id) {
  const row = (await backend.list()).find((x) => x.id === id);
  return row ? openLibraryRow(row) : null;
}
