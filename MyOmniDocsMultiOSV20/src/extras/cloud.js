// Cloud drives: WebDAV servers (URL, user, password), drive services with a sign-in in the browser
// (graph.microsoft.com, googleapis.com, dropboxapi.com; an app the user registered there), S3 storage,
// and local folders kept in step by a sync program, shown as drives. Open, Save and Save as work on them from the File menu and the start page's Cloud
// card. A file saved back sends the ETag it was opened with: when someone else saved it in between,
// the server refuses and the user picks overwrite, save a copy or cancel.
//
// On the desktop the program makes the requests (src-tauri/src/cloud.rs) and keeps the passwords in
// the system's credential store; in the browser the page makes them (the server must allow it) and
// keeps the password in this browser's storage.
import { H, desktop, invoke, docBytes, extOf, uid, typeOf, MACRO_ENABLED } from './host.js';
import * as native from '../platform/native.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { openDialog, confirmDialog, alertDialog } from '../ui/dialog.js';
import { runInWindow, useWindows } from '../ui/winbridge.js';
import { loadSettings } from '../domain/settings.js';
import { fileIcon } from '../ui/startpage.js';

/** The services with a sign-in, named by their address (the user's guide says where an app is registered). */
export const SERVICES = {
  graph: { address: 'graph.microsoft.com' },
  googleapis: { address: 'googleapis.com', secret: true },
  dropboxapi: { address: 'dropboxapi.com' },
};
/** The port of this computer the sign-in comes back to, as it is registered: http://localhost:47831/ */
export const SIGN_IN_PORT = 47831;
/** Where a drive is, for lists and tips. */
export const addressOf = (d) => (d.kind === 'local' ? d.path : d.kind === 's3' ? `${String(d.url).replace(/\/+$/, '')}/${d.bucket}` : SERVICES[d.kind]?.address ?? d.url);

const PASS = (id) => `myomnidocs.cloudPass.${id}`;
export const CONFLICT = 'conflict';

export const drives = (settings = H.settings?.() ?? loadSettings(globalThis.localStorage)) => (settings.cloudDrives ?? []).filter((d) => d && d.id);

export async function setPassword(id, password) {
  if (desktop) await invoke('secret_set', { name: `cloud/${id}`, secret: password ?? '' });
  else try { if (password) globalThis.localStorage?.setItem(PASS(id), password); else globalThis.localStorage?.removeItem(PASS(id)); } catch { /* private mode */ }
}
export async function hasPassword(id) {
  if (desktop) return invoke('secret_has', { name: `cloud/${id}` }).catch(() => false);
  return Boolean(globalThis.localStorage?.getItem(PASS(id)));
}

export const driveIcon = (d) => (d.kind === 'local' ? 'cloudLocal' : d.kind === 's3' ? 'cloudStorage' : SERVICES[d.kind] ? 'cloudService' : 'cloudDrive');

const joinPath = (folder, name) => `${String(folder).replace(/\/+$/, '')}/${name}`.replace(/^\/*/, '/');
const sep = (path) => (String(path).includes('\\') ? '\\' : '/');
const localJoin = (folder, name) => `${String(folder).replace(/[\\/]+$/, '')}${sep(folder)}${name}`;

// ───────────────────────── WebDAV from the page (browser)

function davUrl(drive, path) {
  const base = String(drive.url).trim().replace(/\/+$/, '');
  const parts = String(path).split('/').filter(Boolean).map(encodeURIComponent);
  return `${base}/${parts.join('/')}${String(path).endsWith('/') && parts.length ? '/' : ''}`;
}
function davHeaders(drive, extra = {}) {
  const password = drive.password ?? globalThis.localStorage?.getItem(PASS(drive.id)) ?? '';
  const auth = drive.user || password ? { Authorization: `Basic ${btoa(unescape(encodeURIComponent(`${drive.user ?? ''}:${password}`)))}` } : {};
  // Asks the server not to answer a wrong password with a sign-in challenge (the browser would show its own sign-in window).
  return { ...auth, 'X-Requested-With': 'XMLHttpRequest', ...extra };
}
function davError(status) {
  if (status === 412) return new Error(CONFLICT);
  if (status === 401 || status === 403) return new Error(t('cloud.err.auth', { status }));
  if (status === 404) return new Error(t('cloud.err.missing'));
  return new Error(t('cloud.err.server', { status }));
}
async function davFetch(drive, method, path, { headers = {}, body } = {}) {
  try { return await fetch(davUrl(drive, path), { method, headers: davHeaders(drive, headers), body, cache: 'no-store' }); } catch (error) { throw new Error(t('cloud.err.unreachable', { message: String(error?.message ?? error) })); }
}
const PROPFIND = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:getetag/></d:prop></d:propfind>';

export function parseMultistatus(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const byName = (el, name) => [...el.getElementsByTagNameNS('*', name)];
  return byName(doc, 'response').map((r) => ({
    href: byName(r, 'href')[0]?.textContent ?? '',
    dir: byName(r, 'collection').length > 0,
    size: Number(byName(r, 'getcontentlength')[0]?.textContent ?? 0),
    modified: byName(r, 'getlastmodified')[0]?.textContent ?? '',
    etag: byName(r, 'getetag')[0]?.textContent ?? '',
  }));
}

async function webList(drive, path) {
  const folder = `${String(path).replace(/\/+$/, '')}/`;
  const response = await davFetch(drive, 'PROPFIND', folder, { headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' }, body: PROPFIND });
  if (response.status !== 207 && !response.ok) throw davError(response.status);
  const self = decodeURIComponent(new URL(davUrl(drive, folder), location.href).pathname).replace(/\/+$/, '');
  return parseMultistatus(await response.text())
    .map((e) => ({ ...e, path: decodeURIComponent(new URL(e.href, location.href).pathname).replace(/\/+$/, '') }))
    .filter((e) => e.path !== self && e.path)
    .map((e) => { const name = e.path.split('/').pop(); return { name, path: joinPath(folder, name), dir: e.dir, size: e.size, modified: e.modified, etag: e.etag }; })
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}

// ───────────────────────── one interface for every drive

export async function list(drive, path = '/') {
  if (drive.kind === 'local') return invoke('cloud_local_list', { path: path === '/' ? drive.path : path });
  if (desktop) return invoke('cloud_list', { drive: wire(drive), path });
  onPage(drive);
  return webList(drive, path);
}

export async function read(drive, path) {
  if (drive.kind === 'local') return { data: await native.readBase64({ path }), etag: '' };
  if (desktop) return invoke('cloud_read', { drive: wire(drive), path });
  onPage(drive);
  const response = await davFetch(drive, 'GET', path);
  if (!response.ok) throw davError(response.status);
  return { data: native.toBase64(new Uint8Array(await response.arrayBuffer())), etag: response.headers.get('ETag') ?? '' };
}

export async function write(drive, path, data, etag = '') {
  if (drive.kind === 'local') { await native.writeBase64({ path }, data, native.extOf(path)); return ''; }
  if (desktop) {
    try { return await invoke('cloud_write', { drive: wire(drive), path, data, etag: etag || null }); } catch (error) { throw new Error(String(error?.message ?? error)); }
  }
  onPage(drive);
  const response = await davFetch(drive, 'PUT', path, { headers: { 'Content-Type': 'application/octet-stream', ...(etag ? { 'If-Match': etag } : {}) }, body: native.fromBase64(data) });
  if (!response.ok) throw davError(response.status);
  const tag = response.headers.get('ETag');
  if (tag) return tag;
  const again = await davFetch(drive, 'PROPFIND', path, { headers: { Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' }, body: PROPFIND });
  return again.status === 207 ? parseMultistatus(await again.text())[0]?.etag ?? '' : '';
}

export async function mkdir(drive, path) {
  if (drive.kind === 'local') throw new Error(t('cloud.err.localFolder'));
  if (desktop) return invoke('cloud_mkdir', { drive: wire(drive), path });
  onPage(drive);
  const response = await davFetch(drive, 'MKCOL', `${String(path).replace(/\/+$/, '')}/`);
  if (!response.ok && response.status !== 405) throw davError(response.status);
  return null;
}

export async function test(drive) {
  if (drive.kind === 'local') return (await invoke('cloud_local_list', { path: drive.path })).length;
  if (desktop) return invoke('cloud_test', { drive: wire(drive) });
  onPage(drive);
  return (await webList(drive, '/')).length;
}

const wire = (drive) => ({ id: drive.id, kind: drive.kind ?? '', url: drive.url ?? '', user: drive.user ?? '', password: drive.password ?? null, client: drive.client ?? '', port: drive.port ?? 0, bucket: drive.bucket ?? '', region: drive.region ?? '', inHost: Boolean(drive.inHost) });
/** Services and storage are asked by the program, never by the page. */
const onPage = (drive) => { if (drive.kind !== 'webdav') throw new Error(t('cloud.err.desktopOnly')); };

// ───────────────────────── the cloud browser (open / save on a drive)

/** Picks a file (open) or a place and name (save): { driveId, path, name } or null. */
export function chooseCloud(params) {
  if (useWindows()) return runInWindow('cloud', params, { title: t(params.mode === 'save' ? 'cmd.cloud.save' : 'cmd.cloud.open'), width: 820, height: 560, fixed: true });
  return renderCloudBrowser(params);
}

export async function renderCloudBrowser({ mode = 'open', name = '', driveId = '', extensions = [] } = {}) {
  const all = drives();
  let drive = all.find((d) => d.id === driveId) ?? all[0] ?? null;
  let folder = drive ? (drive.kind === 'local' ? drive.path : '/') : '/';
  let items = [];
  let error = '';
  let picked = null;
  const crumbs = () => {
    if (!drive) return '';
    if (drive.kind === 'local') return `<span class="cloud-crumb">${escapeHtml(folder)}</span>`;
    const parts = folder.split('/').filter(Boolean);
    return [`<button type="button" class="link-button" data-cloud-go="/">${escapeHtml(drive.name)}</button>`, ...parts.map((p, i) => `<button type="button" class="link-button" data-cloud-go="/${escapeHtml(parts.slice(0, i + 1).join('/'))}">${escapeHtml(p)}</button>`)].join('<span class="muted">/</span>');
  };
  const shown = () => items.filter((i) => i.dir || !extensions.length || extensions.includes(native.extOf(i.name)));
  const body = `<div class="cloud-browser">
    <ul class="cloud-drives"></ul>
    <div class="cloud-files">
      <div class="cloud-path"><button type="button" class="small-button" data-cloud="up" title="${escapeHtml(t('cloud.up'))}">${icon('cloudUp')}<span>${escapeHtml(t('cloud.up'))}</span></button><span class="cloud-crumbs"></span><span class="grow"></span>
        <button type="button" class="small-button" data-cloud="refresh" title="${escapeHtml(t('cloud.refresh'))}">${icon('refresh')}<span>${escapeHtml(t('cloud.refresh'))}</span></button>
        ${mode === 'save' ? `<button type="button" class="small-button" data-cloud="mkdir" title="${escapeHtml(t('cloud.newFolder'))}">${icon('cloudFolderNew')}<span>${escapeHtml(t('cloud.newFolder'))}</span></button>` : ''}</div>
      <ul class="cloud-list" role="listbox" aria-label="${escapeHtml(t('cloud.files'))}"></ul>
      ${mode === 'save' ? `<label class="cloud-name">${icon('tag')}<span>${escapeHtml(t('cloud.fileName'))}</span><input type="text" data-cloud-name value="${escapeHtml(name)}"/></label>` : ''}
    </div>
  </div>`;
  const result = await openDialog({
    id: 'cloud', title: t(mode === 'save' ? 'cmd.cloud.save' : 'cmd.cloud.open'), icon: mode === 'save' ? 'cloudSave' : 'cloudOpen', width: 820, height: 560, className: 'cloud-dialog', body,
    buttons: [{ id: 'settings', label: t('cloud.drives'), icon: 'cloudSettings' }, { id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t(mode === 'save' ? 'cmd.save' : 'cmd.open'), icon: mode === 'save' ? 'save' : 'folderOpen', primary: true }],
    onMount: (box) => {
      const draw = () => {
        box.querySelector('.cloud-drives').innerHTML = all.length
          ? all.map((d) => `<li><button type="button" class="cloud-drive ${d === drive ? 'active' : ''}" data-cloud-drive="${escapeHtml(d.id)}" title="${escapeHtml(addressOf(d))}">${icon(driveIcon(d))}<span>${escapeHtml(d.name)}</span></button></li>`).join('')
          : `<li class="muted cloud-none">${escapeHtml(t('cloud.noDrives'))}</li>`;
        box.querySelector('.cloud-crumbs').innerHTML = crumbs();
        box.querySelector('.cloud-list').innerHTML = error
          ? `<li class="cloud-error">${icon('warning')}<span>${escapeHtml(error)}</span></li>`
          : shown().length ? shown().map((i) => `<li><button type="button" class="cloud-item ${picked === i ? 'active' : ''}" data-cloud-item="${escapeHtml(i.path)}" role="option" aria-selected="${picked === i}">${icon(i.dir ? 'folderOpen' : fileIcon(i.name))}<span class="grow">${escapeHtml(i.name)}</span><span class="muted">${i.dir ? '' : sizeText(i.size)}</span></button></li>`).join('')
            : `<li class="muted cloud-none">${escapeHtml(t('cloud.empty'))}</li>`;
      };
      const load = async () => {
        error = ''; items = []; picked = null;
        draw();
        if (!drive) return;
        try { items = await list(drive, folder); } catch (e) { error = String(e?.message ?? e); }
        draw();
      };
      box.addEventListener('click', async (event) => {
        const d = event.target.closest('[data-cloud-drive]');
        if (d) { drive = all.find((x) => x.id === d.dataset.cloudDrive); folder = drive.kind === 'local' ? drive.path : '/'; load(); return; }
        const go = event.target.closest('[data-cloud-go]');
        if (go) { folder = go.dataset.cloudGo; load(); return; }
        const item = event.target.closest('[data-cloud-item]');
        if (item) {
          const it = items.find((x) => x.path === item.dataset.cloudItem);
          if (it?.dir) { folder = it.path; load(); return; }
          picked = it;
          const input = box.querySelector('[data-cloud-name]');
          if (input && it) input.value = it.name;
          draw();
          if (event.detail === 2 && mode === 'open') box.querySelector('[data-dialog-button="ok"]').click();
          return;
        }
        const act = event.target.closest('[data-cloud]')?.dataset.cloud;
        if (act === 'refresh') load();
        if (act === 'up' && drive) {
          if (drive.kind === 'local') { if (folder.replace(/[\\/]+$/, '') !== drive.path.replace(/[\\/]+$/, '')) folder = folder.replace(/[\\/][^\\/]*[\\/]?$/, '') || drive.path; } else folder = folder.replace(/\/[^/]*\/?$/, '') || '/';
          load();
        }
        if (act === 'mkdir' && drive) {
          const nameInput = box.querySelector('[data-cloud-name]');
          const v = await (await import('../ui/dialog.js')).renderForm({ title: t('cloud.newFolder'), icon: 'cloudFolderNew', fields: [{ id: 'name', label: t('cloud.folderName'), icon: 'tag', value: '', autofocus: true }] });
          if (v?.name) { try { await mkdir(drive, joinPath(folder, v.name)); folder = joinPath(folder, v.name); } catch (e) { error = String(e?.message ?? e); } load(); }
          nameInput?.focus();
        }
      });
      load();
    },
    onButton: (id, box) => {
      if (id === 'settings') { picked = { settings: true }; return true; }
      if (id !== 'ok') return true;
      if (!drive) return false;
      if (mode === 'open') return Boolean(picked && !picked.dir);
      const fileName = box.querySelector('[data-cloud-name]').value.trim();
      if (!fileName) return false;
      picked = { name: fileName, path: drive.kind === 'local' ? localJoin(folder, fileName) : joinPath(folder, fileName) };
      return true;
    },
  });
  if (result === 'settings') return { settings: true };
  if (result !== 'ok' || !picked || !drive) return null;
  return { driveId: drive.id, path: picked.path, name: picked.name ?? String(picked.path).split(/[\\/]/).pop(), etag: picked.etag ?? '' };
}

const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

// ───────────────────────── open and save

function remember(drive, path, name) {
  const recent = (H.settings().cloudRecent ?? []).filter((r) => !(r.driveId === drive.id && r.path === path));
  H.updateSettings({ cloudRecent: [{ driveId: drive.id, path, name, at: Date.now() }, ...recent].slice(0, 12) }, { quiet: true });
}

/** Opens a file of a drive in a new tab (the tab remembers where it came from). */
export async function openFromCloud(choice) {
  const pick = choice ?? await chooseCloud({ mode: 'open', extensions: native.OPEN_EXTENSIONS });
  if (pick?.settings) { H.openSettings('cloud'); return null; }
  if (!pick) return null;
  const drive = drives().find((d) => d.id === pick.driveId);
  if (!drive) throw new Error(t('cloud.err.noDrive'));
  if (drive.kind === 'local') { const doc = await H.openFile({ path: pick.path }); remember(drive, pick.path, pick.name); return doc; }
  const { data, etag } = await H.busy(t('notice.opening', { name: pick.name }), () => read(drive, pick.path));
  const doc = await H.openBytesAs(pick.name, data);
  if (!doc) return null;
  doc.cloud = { driveId: drive.id, path: pick.path, etag };
  doc.path = null;
  remember(drive, pick.path, pick.name);
  H.notify('success', t('cloud.opened', { name: pick.name, drive: drive.name }));
  H.renderAll();
  return doc;
}

/** Saves to the drive the document came from (Save) or to one the user picks (Save to cloud…). */
export async function saveToCloud(doc = H.activeDoc(), { as = false } = {}) {
  if (!doc) return false;
  let target = !as && doc.cloud ? { ...doc.cloud } : null;
  const ext = extOf(doc);
  if (!target) {
    const stem = String(doc.name).replace(/\.[^.]+$/, '');
    const pick = await chooseCloud({ mode: 'save', name: `${stem}.${ext}`, driveId: doc.cloud?.driveId ?? '' });
    if (pick?.settings) { H.openSettings('cloud'); return false; }
    if (!pick) return false;
    target = { driveId: pick.driveId, path: pick.path, etag: '' };
  }
  const drive = drives().find((d) => d.id === target.driveId);
  if (!drive) throw new Error(t('cloud.err.noDrive'));
  const name = String(target.path).split(/[\\/]/).pop();
  const saveExt = native.extOf(name) || ext;
  const data = await docBytes(doc, saveExt);
  let etag;
  try {
    etag = await H.busy(t('notice.saving', { name }), () => write(drive, target.path, data, target.etag));
  } catch (error) {
    if (String(error?.message ?? error) !== CONFLICT) throw error;
    const answer = await confirmDialog({ title: t('cloud.conflictTitle'), message: t('cloud.conflict', { name }), detail: t('cloud.conflictDetail'), yes: t('cloud.overwrite'), extra: { label: t('cloud.saveCopy'), icon: 'copy' }, no: t('action.cancel'), icon: 'cloudConflict', danger: true });
    if (answer === 'yes') etag = await write(drive, target.path, data, '');
    else if (answer === 'extra') {
      const copyName = name.replace(/(\.[^.]+)?$/, (m) => ` (${t('cloud.copySuffix')})${m}`);
      target.path = String(target.path).replace(/[^\\/]+$/, copyName);
      etag = await write(drive, target.path, data, '');
    } else return false;
  }
  const finalName = String(target.path).split(/[\\/]/).pop();
  if (drive.kind === 'local') H.markSaved(doc, { path: target.path, name: finalName, ext: saveExt, cloud: null });
  else H.markSaved(doc, { path: null, name: finalName, ext: saveExt, cloud: { driveId: drive.id, path: target.path, etag } });
  remember(drive, target.path, finalName);
  H.notify('success', t('cloud.saved', { name: finalName, drive: drive.name }));
  return true;
}

// ───────────────────────── the start page's Cloud card

export function cloudCardHtml() {
  const list = drives();
  const recent = (H.settings().cloudRecent ?? []).filter((r) => list.some((d) => d.id === r.driveId)).slice(0, 6);
  return `<div class="cloud-card">
    <div class="cloud-card-drives">${list.map((d) => `<button type="button" class="small-button" data-cloud-open="${escapeHtml(d.id)}" title="${escapeHtml(addressOf(d))}">${icon(driveIcon(d))}<span>${escapeHtml(d.name)}</span></button>`).join('')}
      <button type="button" class="small-button" data-cloud-add title="${escapeHtml(t('cloud.addTip'))}">${icon('cloudAdd')}<span>${escapeHtml(t('cloud.add'))}</span></button></div>
    ${recent.length ? `<ul class="cloud-card-recent">${recent.map((r, i) => `<li><button type="button" class="cloud-recent" data-cloud-recent="${i}" title="${escapeHtml(r.path)}">${icon(fileIcon(r.name))}<span class="grow">${escapeHtml(r.name)}</span><span class="muted">${escapeHtml(list.find((d) => d.id === r.driveId)?.name ?? '')}</span></button></li>`).join('')}</ul>` : `<p class="muted cloud-card-note">${escapeHtml(t(list.length ? 'cloud.noRecent' : 'cloud.noDrivesYet'))}</p>`}
  </div>`;
}

export async function cloudCardClick(event) {
  const open = event.target.closest('[data-cloud-open]');
  if (open) { const pick = await chooseCloud({ mode: 'open', driveId: open.dataset.cloudOpen, extensions: native.OPEN_EXTENSIONS }); if (pick?.settings) H.openSettings('cloud'); else if (pick) await openFromCloud(pick); return true; }
  if (event.target.closest('[data-cloud-add]')) { H.openSettings('cloud'); return true; }
  const recent = event.target.closest('[data-cloud-recent]');
  if (recent) {
    const list = drives();
    const item = (H.settings().cloudRecent ?? []).filter((r) => list.some((d) => d.id === r.driveId))[Number(recent.dataset.cloudRecent)];
    if (item) await openFromCloud({ driveId: item.driveId, path: item.path, name: item.name });
    return true;
  }
  return false;
}

// ───────────────────────── Settings → Cloud: adding, testing and removing drives

export async function addDrive(kind, app = H) {
  const { formDialog } = await import('../ui/dialog.js');
  if (kind === 'local') {
    const folder = await native.chooseFolder?.();
    if (!folder) return null;
    const drive = { id: uid(), kind: 'local', name: folder.split(/[\\/]/).filter(Boolean).pop() || folder, path: folder };
    app.updateSettings({ cloudDrives: [...drives(app.settings()), drive] }, { quiet: true });
    return drive;
  }
  const keep = async (drive, password) => {
    await setPassword(drive.id, password);
    app.updateSettings({ cloudDrives: [...drives(app.settings()), drive] }, { quiet: true });
    return drive;
  };
  if (SERVICES[kind]) {
    const { address, secret } = SERVICES[kind];
    const form = await formDialog({ title: t('cloud.addService', { address }), icon: 'cloudService', width: 600, labelWidth: 190, note: t('cloud.serviceNote', { redirect: `http://localhost:${SIGN_IN_PORT}/` }), fields: [
      { id: 'name', label: t('cloud.driveName'), icon: 'tag', value: address },
      { id: 'client', label: t('cloud.clientId'), icon: 'key', value: '', autofocus: true },
      ...(secret ? [{ id: 'secret', label: t('cloud.clientSecret'), icon: 'lock', type: 'password', value: '' }] : []),
      { id: 'port', label: t('cloud.port'), icon: 'collabNetwork', type: 'number', min: 1024, max: 65535, value: SIGN_IN_PORT },
    ] });
    if (!form || !form.client.trim()) return null;
    const drive = { id: uid(), kind, name: form.name.trim() || address, url: '', user: '', client: form.client.trim(), port: Number(form.port) || SIGN_IN_PORT };
    if (form.secret) await invoke('secret_set', { name: `cloudsecret/${drive.id}`, secret: form.secret.trim() });
    return keep(drive, '');
  }
  if (kind === 's3') {
    const form = await formDialog({ title: t('cloud.addS3'), icon: 'cloudStorage', width: 560, labelWidth: 190, note: t('cloud.s3Note'), fields: [
      { id: 'name', label: t('cloud.driveName'), icon: 'tag', value: t('cloud.defaultName') },
      { id: 'url', label: t('cloud.s3Address'), icon: 'link', value: 'https://', autofocus: true, placeholder: 'https://s3.example.com' },
      { id: 'bucket', label: t('cloud.bucket'), icon: 'folder', value: '' },
      { id: 'region', label: t('cloud.region'), icon: 'globe', value: 'us-east-1' },
      { id: 'user', label: t('cloud.accessKey'), icon: 'key', value: '' },
      { id: 'password', label: t('cloud.secretKey'), icon: 'lock', type: 'password', value: '' },
      { id: 'inHost', label: t('cloud.inHost'), icon: 'link', type: 'checkbox', value: false },
    ] });
    if (!form || !/^https?:\/\/\S+/.test(form.url.trim()) || !form.bucket.trim()) return null;
    return keep({ id: uid(), kind, name: form.name.trim() || form.bucket.trim(), url: form.url.trim(), user: form.user.trim(), bucket: form.bucket.trim(), region: form.region.trim() || 'us-east-1', inHost: form.inHost }, form.password.trim());
  }
  const v = await formDialog({ title: t('cloud.addWebdav'), icon: 'cloudAdd', width: 540, labelWidth: 170, fields: [
    { id: 'name', label: t('cloud.driveName'), icon: 'tag', value: t('cloud.defaultName'), autofocus: true },
    { id: 'url', label: t('cloud.url'), icon: 'link', value: 'https://', placeholder: 'https://server/remote.php/dav/files/me' },
    { id: 'user', label: t('cloud.user'), icon: 'user', value: '' },
    { id: 'password', label: t('cloud.password'), icon: 'lock', type: 'password', value: '' },
  ] });
  if (!v || !/^https?:\/\/\S+/.test(v.url.trim())) return null;
  return keep({ id: uid(), kind: 'webdav', name: v.name.trim() || t('cloud.defaultName'), url: v.url.trim(), user: v.user.trim() }, v.password);
}

/** Which of the drives with a sign-in are signed in: { id: true }. */
export const signedIn = (list) => (desktop && list.some((d) => SERVICES[d.kind]) ? invoke('cloud_signed_in', { ids: list.filter((d) => SERVICES[d.kind]).map((d) => d.id) }) : Promise.resolve({}));
/** Opens the service's sign-in page in the user's browser; resolves when the service answered. */
export const signIn = (drive) => invoke('cloud_sign_in', { drive: wire(drive) });
export const cancelSignIn = () => invoke('cloud_sign_in_cancel');
export const signOut = (drive) => invoke('cloud_sign_out', { drive: wire(drive) });

export async function removeDrive(id, app = H) {
  const drive = drives(app.settings()).find((d) => d.id === id);
  if (!drive) return false;
  if ((await confirmDialog({ title: t('cloud.remove'), message: t('cloud.removeConfirm', { name: drive.name }), yes: t('cloud.remove'), danger: true, icon: 'cloudRemove' })) !== 'yes') return false;
  if (SERVICES[drive.kind] && desktop) await signOut(drive).catch(() => {});
  if (SERVICES[drive.kind] && desktop) await invoke('secret_set', { name: `cloudsecret/${id}`, secret: '' });
  await setPassword(id, '');
  app.updateSettings({ cloudDrives: drives(app.settings()).filter((d) => d.id !== id), cloudRecent: (app.settings().cloudRecent ?? []).filter((r) => r.driveId !== id) }, { quiet: true });
  return true;
}

export async function testDrive(id, app = H) {
  const drive = drives(app.settings()).find((d) => d.id === id);
  if (!drive) return false;
  try {
    const n = await test(drive);
    app.notify('success', t('cloud.testOk', { name: drive.name, n }));
    return true;
  } catch (error) {
    await alertDialog({ title: t('cloud.test'), message: t('cloud.testFailed', { name: drive.name }), detail: String(error?.message ?? error), error: true });
    return false;
  }
}

export const isMacroExt = (ext) => MACRO_ENABLED.has(ext);
export const kindOf = typeOf;
