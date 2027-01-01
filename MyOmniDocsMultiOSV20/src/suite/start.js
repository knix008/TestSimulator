// The start page's own things: recent files that stay (pinned), folders at hand, the user's own
// templates (and the one new documents start from), a field that filters the cards, and the banner of
// documents that were not saved.
import { H, desktop, invoke, docBytes, extOf, typeOf } from '../extras/host.js';
import { kv } from './store.js';
import * as native from '../platform/native.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { fileIcon } from '../ui/startpage.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';

const same = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();
const set = (patch) => { H.updateSettings(patch, { quiet: true }); if (H.state.showStart) H.renderStartPage(); };

// ───────────────────────── pinned files

export const isPinned = (path) => (H.settings().pinned ?? []).some((p) => same(p, path));
export function pin(path) {
  const pinned = H.settings().pinned ?? [];
  set({ pinned: isPinned(path) ? pinned.filter((p) => !same(p, path)) : [path, ...pinned].slice(0, 30) });
}
/** The recent list with the pinned files first (a pinned one stays when the list moves on). */
export function recentOrder(recent, most) {
  const pinned = (H.settings().pinned ?? []).map((path) => recent.find((r) => same(r.path, path)) ?? { path, web: path.startsWith('web:') });
  const rest = recent.filter((r) => !isPinned(r.path));
  return [...pinned, ...rest].slice(0, Math.max(most, pinned.length));
}
export const pinButton = (path) => { const on = isPinned(path); const name = t(on ? 'recent.unpin' : 'recent.pin'); return `<button class="icon-button pin-button ${on ? 'on' : ''}" data-start="pin" data-value="${escapeHtml(path)}" title="${escapeHtml(name)}" aria-label="${escapeHtml(name)}" aria-pressed="${on}">${icon('pin')}</button>`; };

// ───────────────────────── folders

const webFolders = kv('web-folders');
const shown = { folder: null, items: null, error: '' };
const canFolders = desktop || typeof globalThis.showDirectoryPicker === 'function';

export async function addFolder(values = null) {
  let path = values?.path ?? null;
  if (!path && desktop) path = await native.chooseFolder();
  if (!path && !desktop) {
    if (!canFolders) { H.notify('warning', t('folders.notHere')); return null; }
    let handle;
    try { handle = await showDirectoryPicker(); } catch { return null; }
    path = `web:${handle.name}`;
    await webFolders.set(path, handle);
  }
  if (!path) return null;
  set({ folders: [path, ...(H.settings().folders ?? []).filter((p) => !same(p, path))].slice(0, 20) });
  await showFolder(path);
  return path;
}

/** The documents and folders in a folder, read when it is opened. */
export async function showFolder(path) {
  shown.folder = path;
  shown.items = null;
  shown.error = '';
  try {
    if (path.startsWith('web:')) {
      const [top, ...rest] = path.slice(4).split('/');
      let handle = await webFolders.get(`web:${top}`);
      if ((await handle.queryPermission?.()) !== 'granted') await handle.requestPermission?.();
      for (const part of rest) handle = await handle.getDirectoryHandle(part);
      const items = [];
      for await (const entry of handle.values()) items.push({ name: entry.name, dir: entry.kind === 'directory', path: `${path}/${entry.name}`, handle: entry });
      shown.items = items;
    } else shown.items = await invoke('cloud_local_list', { path });
    shown.items = shown.items.filter((i) => i.dir || native.OPEN_EXTENSIONS.includes(native.extOf(i.name)))
      .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)).slice(0, 400);
  } catch (error) { shown.items = []; shown.error = String(error?.message ?? error); }
  if (H.state.showStart) H.renderStartPage();
  return shown.items;
}

const row = (action, value, glyph, name, side, buttons = '') => `<div class="start-row" title="${escapeHtml(value)}"><button class="start-link" data-start="${action}" data-value="${escapeHtml(value)}">${icon(glyph)}<span class="name">${escapeHtml(name)}</span><span class="path">${escapeHtml(side)}</span></button>${buttons}</div>`;

function foldersBody() {
  const folders = H.settings().folders ?? [];
  const bare = (p) => String(p).replace(/^web:/, '');
  if (shown.folder) {
    const up = shown.folder.replace(/[\\/][^\\/]+$/, '');
    const root = folders.some((f) => same(f, shown.folder));
    const head = `<h3 class="start-sub">${icon('folderOpen')}<span class="folder-path" title="${escapeHtml(bare(shown.folder))}">${escapeHtml(bare(shown.folder))}</span><span class="grow"></span>${root ? '' : `<button class="small-button" data-start="folder-open" data-value="${escapeHtml(up)}" title="${escapeHtml(t('folders.up'))}">${icon('moveUp')}<span>${escapeHtml(t('folders.up'))}</span></button>`}<button class="small-button" data-start="folder-list" title="${escapeHtml(t('folders.back'))}">${icon('list')}<span>${escapeHtml(t('folders.back'))}</span></button></h3>`;
    const items = shown.items;
    const body = items === null ? `<div class="start-empty">${icon('hourglass')}<span>${escapeHtml(t('versions.loading'))}</span></div>`
      : items.length ? items.map((i) => row(i.dir ? 'folder-open' : 'folder-file', i.path, i.dir ? 'folder' : fileIcon(i.name), i.name, '')).join('')
        : `<div class="start-empty">${icon('info')}<span>${escapeHtml(shown.error ? t('folders.failed', { error: shown.error.slice(0, 160) }) : t('folders.empty'))}</span></div>`;
    return `${head}<div class="start-list">${body}</div>`;
  }
  return `<h3 class="start-sub">${icon('folder')}<span>${escapeHtml(t('folders.mine'))}</span><span class="grow"></span><button class="small-button" data-start="folder-add" title="${escapeHtml(t('cmd.app.openFolder'))}">${icon('folderAdd')}<span>${escapeHtml(t('folders.add'))}</span></button></h3><div class="start-list">${folders.length ? folders.map((f) => row('folder-open', f, 'folder', bare(f).split(/[\\/]/).filter(Boolean).pop() ?? f, bare(f), `<button class="icon-button" data-start="folder-remove" data-value="${escapeHtml(f)}" title="${escapeHtml(t('folders.remove'))}" aria-label="${escapeHtml(t('folders.remove'))}">${icon('close')}</button>`)).join('') : `<div class="start-empty">${icon('info')}<span>${escapeHtml(t('folders.none'))}</span></div>`}</div>`;
}

// ───────────────────────── own templates

const templates = kv('templates');
let mine = []; // [{ id, name, type, ext, data, at }]
export const ownTemplates = () => mine;
export async function loadTemplates() {
  try { mine = (await templates.entries()).map(([id, v]) => ({ id, ...v })).sort((a, b) => a.name.localeCompare(b.name)); } catch { mine = []; }
  return mine;
}

const KEEP_AS = { word: 'odocx', sheet: 'xlsx', slide: 'pptx', pdf: 'pdf', diagram: 'mdg', markdown: 'md', latex: 'tex' };
/** File → Save as a template: values { name, usual } for the checks. */
export async function saveTemplate(values = null) {
  const doc = H.activeDoc();
  if (!doc) return null;
  const type = typeOf(doc);
  const v = values ?? await formDialog({ title: t('cmd.app.saveTemplate'), icon: 'templateSave', width: 520, labelWidth: 190, note: t('templates.note'), fields: [
    { id: 'name', label: t('templates.name'), icon: 'tag', value: String(doc.name).replace(/\.[^.]+$/, ''), autofocus: true },
    ...(type === 'pdf' ? [] : [{ id: 'usual', label: t(`templates.usual.${type}`), icon: 'star', type: 'checkbox', value: false }]),
  ] });
  if (!v?.name?.trim()) return null;
  H.flushTyping();
  const entry = { name: v.name.trim(), type, ext: KEEP_AS[type], data: type === 'latex' ? JSON.stringify(await H.latexDesk().pack(doc.editor.doc)) : await docBytes(doc, KEEP_AS[type]), at: Date.now() };
  const id = mine.find((m) => m.type === type && m.name === entry.name)?.id ?? `t${Date.now().toString(36)}`;
  await templates.set(id, entry);
  await loadTemplates();
  if (v.usual) H.updateSettings({ usualTemplates: { ...(H.settings().usualTemplates ?? {}), [type]: id } }, { quiet: true });
  H.notify('success', t('templates.saved', { name: entry.name }));
  return id;
}

export async function useTemplate(id) {
  const found = mine.find((m) => m.id === id) ?? (await loadTemplates()).find((m) => m.id === id);
  if (!found) return null;
  if (found.type === 'word') { const model = await H.core('import', { name: `t.${found.ext}`, data: found.data }); if (model.meta) model.meta.author = H.settings().author; return H.newDocument(model, found.name); }
  if (found.type === 'latex') return H.latexDesk().openModel(await H.latexDesk().unpack(JSON.parse(found.data)), found.name);
  const doc = await H.openOfficeBytes(`${found.name}.${found.ext}`, found.data);
  if (doc) { doc.name = found.name; doc.format = found.ext; H.renderAll(); }
  return doc;
}

/** The template a new document of this kind starts from, when the user chose one. */
export async function usual(type) {
  const id = H.settings().usualTemplates?.[type];
  if (!id) return null;
  const doc = await useTemplate(id);
  if (!doc) { H.updateSettings({ usualTemplates: { ...H.settings().usualTemplates, [type]: '' } }, { quiet: true }); return null; }
  doc.name = H.untitledOf(type);
  H.renderAll();
  return doc;
}

async function removeTemplate(id) {
  const found = mine.find((m) => m.id === id);
  if (!found || (await confirmDialog({ title: t('templates.remove'), message: t('templates.removeAsk', { name: found.name }), yes: t('templates.remove'), danger: true, icon: 'trash' })) !== 'yes') return;
  await templates.remove(id);
  await loadTemplates();
  const usualOnes = Object.fromEntries(Object.entries(H.settings().usualTemplates ?? {}).filter(([, v]) => v !== id));
  set({ usualTemplates: usualOnes });
}

const GLYPH = { word: 'wordFile', sheet: 'sheetFile', slide: 'slideFile', pdf: 'pdfFile', diagram: 'diagramFile', markdown: 'mdFile', latex: 'texFile' };
function templatesBody() {
  const usualOnes = H.settings().usualTemplates ?? {};
  return `<div class="start-list">${mine.map((m) => {
    const on = usualOnes[m.type] === m.id;
    const star = m.type === 'pdf' ? '' : `<button class="icon-button pin-button ${on ? 'on' : ''}" data-start="template-usual" data-value="${escapeHtml(m.id)}" aria-pressed="${on}" title="${escapeHtml(t(`templates.usual.${m.type}`))}" aria-label="${escapeHtml(t(`templates.usual.${m.type}`))}">${icon('star')}</button>`;
    return row('template-own', m.id, GLYPH[m.type], m.name, on ? t(`templates.usual.${m.type}`) : t(`kind.${m.type}`), `${star}<button class="icon-button" data-start="template-remove" data-value="${escapeHtml(m.id)}" title="${escapeHtml(t('templates.remove'))}" aria-label="${escapeHtml(t('templates.remove'))}">${icon('trash')}</button>`);
  }).join('')}</div>`;
}

// ───────────────────────── the cards, the field and the banner

export const cards = (card) => [
  card('folders', 'folder', t('folders.card'), foldersBody()),
  ...(mine.length ? [card('ownTemplates', 'templateOwn', t('templates.card'), templatesBody())] : []),
];

let query = '';
export const searchHtml = () => `<label class="start-btn start-search" title="${escapeHtml(t('start.searchTip'))}">${icon('search')}<input type="search" data-start-search value="${escapeHtml(query)}" placeholder="${escapeHtml(t('start.search'))}" aria-label="${escapeHtml(t('start.search'))}" /></label>`;

let left = 0;
export function setRecoverable(n) { left = n; if (H.state.showStart) H.renderStartPage(); }
export const bannerHtml = () => (left ? `<div class="start-banner recover-banner">${icon('recoverDocs')}<span>${escapeHtml(t('recover.found', { n: left }))}</span><button class="small-button" data-start="recover" title="${escapeHtml(t('cmd.recoverDocs'))}">${icon('recoverDocs')}<span>${escapeHtml(t('recover.open'))}</span></button></div>` : '');

/** Only the tiles and rows whose name holds what is typed. */
export function filter(value = query) {
  query = value;
  const host = H.root.querySelector('#start-page');
  if (!host) return 0;
  const words = value.toLowerCase().split(/\s+/).filter(Boolean);
  let n = 0;
  for (const el of host.querySelectorAll('.template-tile, .start-row')) {
    const text = `${el.textContent} ${el.title}`.toLowerCase();
    const hit = words.every((w) => text.includes(w));
    el.classList.toggle('filtered', !hit);
    if (hit && words.length) n += 1;
  }
  for (const card of host.querySelectorAll('.start-card')) {
    const things = card.querySelectorAll('.template-tile, .start-row');
    card.classList.toggle('filtered', words.length > 0 && !card.classList.contains('start-hero') && (!things.length || [...things].every((el) => el.classList.contains('filtered'))));
  }
  host.querySelector('.start-board')?.classList.toggle('searching', words.length > 0);
  return n;
}

/** The start page was drawn: the filter stays. */
export function drawn() { if (query) filter(query); }

/** A click on something of these cards. → true when it was one */
export async function action(name, value) {
  switch (name) {
    case 'pin': pin(value); return true;
    case 'folder-add': await addFolder(); return true;
    case 'folder-open': await showFolder(value); return true;
    case 'folder-list': shown.folder = null; H.renderStartPage(); return true;
    case 'folder-remove': set({ folders: (H.settings().folders ?? []).filter((f) => !same(f, value)) }); return true;
    case 'folder-file': {
      const item = shown.items?.find((i) => i.path === value);
      if (item?.handle) { await H.openFile({ file: await item.handle.getFile(), handle: item.handle, path: item.name, web: true }); return true; }
      await H.openFile({ path: value });
      return true;
    }
    case 'template-own': await useTemplate(value); return true;
    case 'template-remove': await removeTemplate(value); return true;
    case 'template-usual': {
      const m = mine.find((x) => x.id === value);
      const now = H.settings().usualTemplates ?? {};
      set({ usualTemplates: { ...now, [m.type]: now[m.type] === value ? '' : value } });
      return true;
    }
    case 'recover': H.run('recoverDocs'); return true;
    default: return false;
  }
}
export { extOf };
