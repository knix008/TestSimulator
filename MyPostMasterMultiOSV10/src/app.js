// MyPostMaster main window. The shell is MySourceEditor's: the menu bar (also the title bar), the toolbar that folds
// into », side panels that collapse to rails, the bottom panel, the status bar, the start page of movable cards over
// a moving background, every popup an OS window of its own.
//
// Inside: tabs of requests (HTTP, GraphQL, WebSocket, Socket.IO, SSE, MQTT, gRPC), collections and folders,
// environments, the collection runner, mock servers, monitors, API definitions, flows, captures and generated
// documentation. The left panel is the sidebar (collections, environments, history, APIs, mocks, monitors, flows,
// captures), the right one documentation, code snippets, info and variables, the bottom one the console, messages and
// test results. Tools (import, export, code, cookies, certificates, vault, tokens, JWT, encoders, hashes …) are toolbar
// buttons that open windows of their own (tools/toolwin.js ↔ tools/host.js).
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import APP_ICON from '../assets/icon-256.png';
import { animationPace, ANIMATIONS, PANEL_MIN, STORAGE_KEY, loadSettings, storeSettings } from './domain/settings.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage, t, locale } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { PopupHost } from './platform/popups.js';
import { applyFont, applyTheme, customTheme, DARK_THEMES, LIGHT_THEMES, randomThemeId, resolveTheme, themeName } from './themes.js';
import { escapeHtml, frameThrottle, isMac, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { Tutorial } from './ui/tutorial.js';
import { DOC_KINDS, docLabel, docUrl, docWindowTitle, printableHelpPage } from './domain/helpdocs.js';
import { openSuggest, isOpen as paletteOpen, promptText, useWindows, fuzzy } from './ui/palette.js';
import { applyEditorFont, applyPalette } from './editor/palettes.js';
import { configurePlatform, printDirect, printDocument, printToPdfFile } from './lib/platform.js';
import { createStore } from './domain/store.js';
import { createWorkspace } from './workspace/workspace.js';
import { allRequests, chainOf, cloneFresh, contains, countItems, exampleFrom, findItem, insertItem, isFolder, isRequest, newCollection, newEnvironment, newFolder, newRequest, pathName, protocolOf, removeItem, sortItems } from './workspace/model.js';
import { createSidebar, methodBadge } from './panels/sidebar.js';
import { createRight, RIGHT_ICONS } from './panels/right.js';
import { createBottom, BOTTOM_ICONS } from './panels/bottom.js';
import { TAB_VIEWS, tabKindOf } from './views/index.js';
import { executeRequest, scopesFor } from './runner/execute.js';
import { cancel as cancelHttp, toBase64 } from './net/http.js';
import { storeWebFile, webFileName } from './net/webfiles.js';
import { lookupFor, namesFor, variablesInScope } from './app/variables.js';
import { scriptCompletions } from './views/snippets.js';
import { createToolHost } from './tools/host.js';
import { createSandboxHost } from './runtime/sandbox/host.js';
import { resolveRequest } from './runtime/variables.js';
import { applyAuth, resolveAuth } from './runtime/auth/index.js';
import { SAMPLE_COLLECTIONS } from './domain/samples.js';
import { createServices } from './app/services.js';
import './editor/editor.css';
import './app.css';
import './views/views.css';

const root = document.querySelector('#app');
const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const popups = new PopupHost();
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';
const APP_NAME = 'MyPostMaster';
const h = escapeHtml;

const state = {
  settings: loadSettings(globalThis.localStorage),
  notice: null,
  info: null,
  openMenu: null,
  lastMenuClose: { name: null, at: 0 },
  quitting: false,
  dropActive: false,
  minWidth: 0,
  maximized: false,
  showStart: true,
  log: [],
  console: [],
  toolbarHidden: [],
  backgroundUrl: null,
  tabs: [],
  activeId: null,
  lastResult: null,
  clipboard: null,
};
const settings = () => state.settings;
const onStart = () => Boolean(state.showStart);

// ───────────────────────── notices & errors

let noticeTimer = 0;
function notify(kind, message, detail = '') {
  state.notice = { kind, text: message, at: Date.now() };
  state.log.unshift({ kind, text: message, detail, at: new Date() });
  if (state.log.length > 500) state.log.length = 500;
  if (settings().bottomTab === 'messages') renderBottom();
  renderStatus();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, kind === 'error' ? 12000 : 6000);
}

function showError(titleKey, error, context = '') {
  const message = native.errorText(error);
  if (/^cancelled$|ECANCELLED/i.test(message)) { notify('info', t('notice.cancelled')); return undefined; }
  const detail = error?.stack && !String(error.stack).startsWith(message) ? error.stack : '';
  console.error(titleKey, error);
  notify('error', `${t(titleKey)}: ${message}`, [context, detail].filter(Boolean).join('\n'));
  const info = state.info;
  return popups.open('error', { title: t(titleKey), message, detail, context, time: new Date().toLocaleString(locale()), app: info ? `${info.name} ${info.version} (${info.web ? 'web' : `${info.os}/${info.arch}`}, ${info.commit})` : `${APP_NAME} ${VERSION}` });
}

window.addEventListener('error', (event) => { if (/^ResizeObserver loop/.test(String(event.message ?? ''))) return; if (event.error || event.message) showError('error.unexpected', event.error ?? event.message, event.filename ? `${event.filename}:${event.lineno}` : ''); });
window.addEventListener('unhandledrejection', (event) => { if (/cancel|abort/i.test(String(event.reason?.message ?? event.reason))) return; showError('error.unexpected', event.reason); });

// ───────────────────────── the workspace

const store = createStore();
const workspace = createWorkspace({ store, onError: (e) => showError('error.unexpected', e) });
const ws = () => workspace.state;
store.onEvent((e) => { if (e.type === 'error') notify('error', `${t('error.store')}: ${native.errorText(e.error)}`); });

workspace.on((part) => {
  if (part === 'workspace') { renderAll(); return; }
  if (['collections', 'environments', 'history', 'apis', 'mocks', 'monitors', 'flows', 'captures', 'globals', 'vault', 'workspaces', 'active-environment'].includes(part)) scheduleLeft();
  if (['environments', 'globals', 'current', 'active-environment', 'vault', 'collections'].includes(part)) scheduleVariables();
  if (part === 'active-environment' || part === 'environments' || part === 'workspaces') { renderTabsBar(); renderStatus(); }
  if (part === 'cookies' || part === 'mocks') renderStatus();
});

let leftTimer = 0;
function scheduleLeft() { cancelAnimationFrame(leftTimer); leftTimer = requestAnimationFrame(() => renderLeft()); }
let varTimer = 0;
function scheduleVariables() {
  clearTimeout(varTimer);
  varTimer = setTimeout(() => { lookupCache.clear(); for (const tab of state.tabs) tab.view?.refreshVariables?.(); if (['variables', 'code'].includes(settings().rightTab)) renderRight(); }, 120);
}

// ───────────────────────── tabs

const activeTab = () => state.tabs.find((x) => x.id === state.activeId) ?? null;
let tabSeq = 0;

function tabTitle(tab) {
  switch (tab.kind) {
    case 'request': case 'realtime': return tab.draft?.name ?? t('rq.untitled');
    case 'collection': return workspace.collection(tab.ref.collectionId)?.info.name ?? '?';
    case 'folder': return workspace.locate(tab.ref.itemId)?.item.name ?? '?';
    case 'environment': return tab.ref.envId === 'globals' ? t('env.globals') : workspace.environment(tab.ref.envId)?.name ?? '?';
    case 'example': return tab.draft?.name ?? t('example.title');
    case 'runner': return tab.title ?? t('runner.title');
    case 'text': return tab.title;
    default: return tab.title ?? ws()[`${tab.kind}s`]?.find?.((x) => x.id === tab.ref?.simpleId)?.name ?? t(`tabkind.${tab.kind}`);
  }
}
function tabIconHtml(tab) {
  if ((tab.kind === 'request' || tab.kind === 'realtime') && tab.draft) return methodBadge(tab.draft);
  return icon({ collection: 'collection', folder: 'folder', environment: tab.ref?.envId === 'globals' ? 'globals' : 'environment', example: 'example', runner: 'run', mock: 'mock', monitor: 'monitor', api: 'api', flow: 'flow', capture: 'capture', docs: 'docs', text: 'file', performance: 'performance' }[tab.kind] ?? 'file');
}
const refOf = (tab) => tab?.ref?.exampleId ?? tab?.ref?.itemId ?? tab?.ref?.collectionId ?? tab?.ref?.envId ?? tab?.ref?.simpleId ?? tab?.ref?.historyId ?? null;

function findTab(match) { return state.tabs.find(match) ?? null; }

/** Opens (or activates) a tab. `kind` + `ref` identify it; `init` fills a new one. */
function openTab(kind, ref = {}, init = {}) {
  const key = JSON.stringify([kind, ref]);
  let tab = init.always ? null : state.tabs.find((x) => x.key === key);
  if (!tab) {
    // a preview tab (single click, not edited) is replaced by the next one
    const preview = settings().previewTabs !== false && init.preview !== false ? state.tabs.find((x) => x.preview && !x.dirty) : null;
    tab = { id: `t${(tabSeq += 1)}`, key, kind, ref, dirty: false, preview: settings().previewTabs !== false && init.preview !== false, ...init };
    if (preview) { const i = state.tabs.indexOf(preview); unmountTab(preview); state.tabs.splice(i, 1, tab); } else state.tabs.push(tab);
  }
  activateTab(tab.id);
  return tab;
}

function activateTab(id) {
  const tab = state.tabs.find((x) => x.id === id);
  if (!tab) return;
  state.activeId = id;
  if (onStart()) { state.showStart = false; renderAll(); }
  mountTab(tab);
  for (const x of state.tabs) if (x.pane) x.pane.hidden = x.id !== id;
  renderTabsBar();
  renderLeftSoon();
  renderRightSoon();
  renderStatus();
  renderTitle();
  renderToolbarState();
  saveSession();
}

function mountTab(tab) {
  if (tab.pane) return;
  const stack = root.querySelector('#doc-stack');
  const pane = document.createElement('div');
  pane.className = `tab-pane tab-${tab.kind}`;
  pane.dataset.pane = tab.id;
  stack.append(pane);
  tab.pane = pane;
  const mount = TAB_VIEWS[tab.kind];
  try { tab.view = mount ? mount(pane, tab, appCtx) : null; } catch (error) { pane.innerHTML = `<div class="resp-error">${icon('error')}<span>${h(native.errorText(error))}</span></div>`; showError('error.view', error, tab.kind); }
}
function unmountTab(tab) { try { tab.view?.destroy?.(); } catch { /* already gone */ } tab.view = null; tab.pane?.remove(); tab.pane = null; }

function remountTab(tab) { unmountTab(tab); if (tab.id === state.activeId) { mountTab(tab); tab.pane.hidden = false; } }

async function closeTab(tab, { force = false } = {}) {
  if (!tab) return false;
  if (tab.dirty && !force) {
    const choice = await ask({ kind: 'close', icon: 'save', title: t('confirm.closeTitle'), message: t('confirm.closeUnsaved', { name: tabTitle(tab) }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'discard', label: t('confirm.discard'), icon: 'trash', danger: true }, { id: 'save', label: t('action.save'), icon: 'save', primary: true }] });
    if (choice === 'cancel') return false;
    if (choice === 'save' && !(await saveTab(tab))) return false;
  }
  if (tab.sending) cancelSend(tab);
  tab.view?.closing?.();
  const i = state.tabs.indexOf(tab);
  unmountTab(tab);
  state.tabs.splice(i, 1);
  if (state.activeId === tab.id) {
    const next = state.tabs[Math.min(i, state.tabs.length - 1)];
    state.activeId = next?.id ?? null;
    if (next) activateTab(next.id);
  }
  if (!state.tabs.length) { state.activeId = null; renderAll(); }
  renderTabsBar(); renderLeftSoon(); saveSession();
  return true;
}
async function closeAllTabs({ except = null } = {}) {
  for (const tab of [...state.tabs]) if (tab !== except && !(await closeTab(tab))) return false;
  return true;
}

function markDirty(tab) {
  tab.preview = false;
  if (tab.dirty) return;
  tab.dirty = true;
  renderTabsBar();
  tab.view?.drawHead?.();
  renderLeftSoon();
  renderTitle();
  renderToolbarState();
}
function markClean(tab) { tab.dirty = false; renderTabsBar(); tab.view?.drawHead?.(); renderLeftSoon(); renderTitle(); renderToolbarState(); }

function renameTab(tab) {
  const el = root.querySelector(`.ws-tab[data-tab="${tab.id}"] .ws-tab-title`);
  if (el) el.textContent = tabTitle(tab);
  renderTitle();
}

let sessionTimer = 0;
function saveSession() {
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => {
    if (!ws().loaded) return;
    const tabs = state.tabs.filter((x) => ['request', 'realtime', 'collection', 'folder', 'environment', 'example', 'mock', 'monitor', 'api', 'flow', 'capture', 'docs'].includes(x.kind)).map((x) => ({ kind: x.kind, ref: x.ref, draft: x.dirty || !x.ref?.itemId ? x.draft ?? null : null, dirty: x.dirty, active: x.id === state.activeId }));
    workspace.saveSession({ tabs, at: Date.now() });
  }, 500);
}

async function restoreSession() {
  const session = ws().session;
  if (!session?.tabs?.length || settings().restoreTabs === false) return;
  let active = null;
  for (const s of session.tabs) {
    let tab = null;
    if (s.kind === 'request' || s.kind === 'realtime') {
      const hit = s.ref?.itemId ? workspace.locate(s.ref.itemId) : null;
      if (s.ref?.itemId && !hit && !s.draft) continue;
      const draft = s.draft ?? structuredClone(hit.item);
      tab = openTab(s.kind, s.ref?.itemId ? s.ref : { draftId: s.ref?.draftId ?? `d${Date.now()}${tabSeq}` }, { draft, preview: false, always: !s.ref?.itemId });
      if (s.dirty) tab.dirty = true;
    } else if (s.kind === 'collection' && workspace.collection(s.ref.collectionId)) tab = openTab('collection', s.ref, { preview: false });
    else if (s.kind === 'folder' && workspace.locate(s.ref.itemId)) tab = openTab('folder', s.ref, { preview: false });
    else if (s.kind === 'environment' && (s.ref.envId === 'globals' || workspace.environment(s.ref.envId))) tab = openTab('environment', s.ref, { preview: false });
    else if (['mock', 'monitor', 'api', 'flow', 'capture'].includes(s.kind) && ws()[`${s.kind}s`].some((x) => x.id === s.ref.simpleId)) tab = openTab(s.kind, s.ref, { preview: false });
    if (tab && s.active) active = tab;
  }
  if (active) activateTab(active.id);
}

// ───────────────────────── opening things

function openItem(collectionId, itemId, { preview = true } = {}) {
  const hit = workspace.locate(itemId);
  if (!hit) return notify('warning', t('open.missing'));
  const kind = tabKindOf(hit.item);
  const existing = findTab((x) => x.ref?.itemId === itemId && (x.kind === 'request' || x.kind === 'realtime'));
  if (existing) { activateTab(existing.id); return existing; }
  return openTab(kind, { collectionId: hit.collection.info._postman_id, itemId }, { draft: structuredClone(hit.item), preview });
}
function openCollection(id) { return openTab('collection', { collectionId: id }); }
function openFolder(collectionId, itemId) { return openTab('folder', { collectionId, itemId }); }
function openEnvironment(id) { return openTab('environment', { envId: id }); }
function openSimple(kind, id) { return openTab(kind, { simpleId: id }); }
function openExample(collectionId, itemId, exampleId) {
  const hit = workspace.locate(itemId);
  const ex = hit?.item.response?.find((r) => r.id === exampleId);
  if (!ex) return null;
  return openTab('example', { collectionId, itemId, exampleId }, { draft: structuredClone(ex) });
}
function openHistory(id) {
  const entry = ws().history.find((x) => x.id === id);
  if (!entry?.item) return null;
  const draft = structuredClone(entry.item);
  draft.id = `h-${id}`;
  const tab = openTab(tabKindOf(draft), { historyId: id }, { draft });
  if (entry.response && !tab.result) tab.result = { ...entry.result, item: draft, response: { ...entry.response, bytes: new TextEncoder().encode(entry.response.text ?? '') }, tests: entry.tests ?? [], console: [] };
  tab.view?.response?.draw?.();
  return tab;
}
function openTextTab(title, text, language = 'text') { return openTab('text', { textId: `${Date.now()}` }, { title, text, language, always: true, preview: false }); }

/** A new request tab (not saved anywhere yet). */
function newRequestTab(protocol = 'http', init = {}) {
  const draft = init.draft ?? newRequest({ protocol, url: init.url ?? '', method: init.method ?? 'GET', name: init.name ?? t('rq.untitled') });
  const tab = openTab(tabKindOf(draft), { draftId: draft.id }, { draft, preview: false, always: true });
  if (init.dirty !== false) tab.dirty = Boolean(init.dirty);
  setTimeout(() => tab.view?.focusUrl?.(), 50);
  return tab;
}

// ───────────────────────── saving

async function saveTab(tab = activeTab(), { as = false } = {}) {
  if (!tab) return false;
  if (tab.view?.beforeSave) await tab.view.beforeSave();
  if (tab.kind === 'request' || tab.kind === 'realtime') return saveRequest(tab, { as });
  if (tab.kind === 'example') {
    const hit = workspace.locate(tab.ref.itemId);
    const list = hit?.item.response ?? [];
    const i = list.findIndex((x) => x.id === tab.ref.exampleId);
    if (i < 0) return false;
    list[i] = structuredClone(tab.draft);
    workspace.changed('collections', tab.ref.collectionId);
    markClean(tab);
    notify('success', t('notice.saved', { name: tab.draft.name }));
    return true;
  }
  if (tab.view?.save) { const ok = await tab.view.save(); if (ok !== false) markClean(tab); return ok !== false; }
  markClean(tab);
  return true;
}

async function saveRequest(tab, { as = false } = {}) {
  const draft = tab.draft;
  const hit = tab.ref?.itemId ? workspace.locate(tab.ref.itemId) : null;
  if (hit && !as) {
    const saved = hit.item;
    const copy = structuredClone(draft);
    copy.response = saved.response ?? [];
    Object.keys(saved).forEach((k) => delete saved[k]);
    Object.assign(saved, copy);
    workspace.changed('collections', hit.collection.info._postman_id);
    markClean(tab);
    notify('success', t('notice.saved', { name: draft.name }));
    return true;
  }
  // Save as: choose the collection / folder (a new collection when there is none)
  const targets = saveTargets();
  const values = await askForm({
    title: t(as ? 'save.asTitle' : 'save.title'), icon: 'save', message: t('save.message'),
    fields: [
      { key: 'name', type: 'text', label: t('save.name'), value: as ? `${draft.name} ${t('save.copySuffix')}` : draft.name, icon: 'edit' },
      { key: 'target', type: 'select', label: t('save.target'), value: tab.ref?.collectionId ? targets.find((x) => x[0].startsWith(tab.ref.collectionId))?.[0] ?? targets[0]?.[0] : targets[0]?.[0] ?? 'new', options: [...targets, ['new', t('save.newCollection'), 'plus']], icon: 'collection' },
      { key: 'collectionName', type: 'text', label: t('save.newCollectionName'), value: t('col.newName'), icon: 'collection', when: { target: ['new'] } },
    ],
    okLabel: t('action.save'), okIcon: 'save',
  });
  if (!values) return false;
  let [colId, folderId] = String(values.target).split('/');
  if (values.target === 'new') { const c = workspace.addCollection(newCollection(values.collectionName || t('col.newName'))); colId = c.info._postman_id; folderId = null; }
  const collection = workspace.collection(colId);
  const parent = folderId ? findItem(collection, folderId)?.item ?? collection : collection;
  const item = cloneFresh(draft);
  item.name = values.name || draft.name;
  item.response = as && hit ? structuredClone(hit.item.response ?? []) : [];
  insertItem(parent, item);
  workspace.changed('collections', colId);
  // the tab now shows the saved request
  tab.draft = structuredClone(item);
  tab.ref = { collectionId: colId, itemId: item.id };
  tab.key = JSON.stringify([tab.kind, tab.ref]);
  markClean(tab);
  remountTab(tab);
  renderTabsBar();
  notify('success', t('notice.savedTo', { name: item.name, where: pathName(collection, item.id) }));
  return true;
}

function saveTargets() {
  const out = [];
  for (const c of ws().collections) {
    out.push([c.info._postman_id, c.info.name, 'collection']);
    const visit = (node, prefix) => { for (const it of node.item ?? []) if (isFolder(it)) { out.push([`${c.info._postman_id}/${it.id}`, `${prefix}${it.name}`, 'folder']); visit(it, `${prefix}${it.name} / `); } };
    visit(c, `${c.info.name} / `);
  }
  return out;
}

async function saveAll() { for (const tab of state.tabs) if (tab.dirty && !(await saveTab(tab))) return false; return true; }

// ───────────────────────── sending

const sandbox = createSandboxHost({ sendRequest: (def) => services.scriptSendRequest(def) });
let lookupCache = new Map();
function tabCollection(tab) { const id = tab?.ref?.collectionId; return id ? workspace.collection(id) : null; }

function variableLookup(tab) {
  const key = tab?.ref?.collectionId ?? '-';
  if (!lookupCache.has(key)) lookupCache.set(key, lookupFor(workspace, tabCollection(tab)));
  return lookupCache.get(key);
}

async function send(tab = activeTab()) {
  if (!tab || !['request', 'realtime'].includes(tab.kind)) return null;
  if (tab.kind === 'realtime') return tab.view?.connect?.();
  if (tab.sending) return null;
  if (!(tab.draft.request.url?.raw ?? '').trim()) { notify('warning', t('rq.noUrl')); tab.view?.focusUrl?.(); return null; }
  tab.sending = true;
  tab.sendId = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  tab.view?.response?.draw();
  renderToolbarState();
  const collection = tabCollection(tab);
  try {
    const result = await executeRequest(tab.draft, {
      workspace, collection, settings: settings(), sandbox, id: tab.sendId, environmentId: ws().meta.activeEnvironment,
      network: services.networkOptions(tab.draft), console: (entry) => logConsole(entry),
    });
    tab.result = result;
    state.lastResult = result;
    recordResult(tab, result);
  } catch (error) { showError('error.send', error); } finally {
    tab.sending = false;
    tab.view?.response?.draw();
    renderToolbarState();
    if (settings().bottomTab === 'tests' || settings().bottomTab === 'console') renderBottom();
    scheduleVariables();
    renderStatus();
  }
  return tab.result;
}

function recordResult(tab, result) {
  const r = result.response;
  logConsole({ kind: 'network', method: result.resolved?.method ?? tab.draft.request.method, url: result.resolved?.url ?? tab.draft.request.url.raw, status: r?.status, time: r?.time, size: r?.size?.body, response: r, error: result.error, request: tab.draft.name });
  if (settings().saveHistory !== false && !tab.ref?.historyId) {
    const keepBody = settings().historyResponses !== false && r?.text != null && r.text.length < 256 * 1024;
    workspace.addHistory({
      method: result.resolved?.method ?? tab.draft.request.method, url: result.resolved?.url ?? tab.draft.request.url.raw, status: r?.status ?? null, time: r?.time ?? null, size: r?.size?.body ?? null, error: result.error, item: structuredClone(tab.draft), collectionId: tab.ref?.collectionId ?? null,
      response: r ? { status: r.status, statusText: r.statusText, httpVersion: r.httpVersion, headers: r.headers, text: keepBody ? r.text : null, size: r.size, time: r.time, timings: r.timings, setCookies: r.setCookies, url: r.url, request: r.request } : null,
      tests: result.tests,
    });
  }
  const failed = result.tests.filter((x) => !x.passed && !x.skipped).length;
  if (result.error) notify('error', `${t('rq.failed')}: ${result.error.message}`);
  else if (r) notify(failed ? 'warning' : 'success', t(failed ? 'rq.doneFailed' : 'rq.done', { status: r.status, time: Math.round(r.time ?? 0), n: result.tests.length, failed }));
}

function logConsole(entry) {
  bottomPanel.log(entry);
  if (settings().bottomTab === 'console' && settings().showBottomPanel) renderBottomSoon();
}

function cancelSend(tab = activeTab()) {
  if (!tab?.sending) return;
  cancelHttp(tab.sendId);
  notify('info', t('rq.cancelled'));
}

// ───────────────────────── collections, folders, requests

function addRequestTo(collectionId, folderId, protocol = 'http') {
  const collection = workspace.collection(collectionId);
  if (!collection) return null;
  const parent = folderId ? findItem(collection, folderId)?.item ?? collection : collection;
  const item = newRequest({ protocol, name: t('rq.untitled') });
  insertItem(parent, item);
  workspace.changed('collections', collectionId);
  expand(collectionId, folderId);
  const tab = openItem(collectionId, item.id, { preview: false });
  setTimeout(() => tab?.view?.focusUrl?.(), 60);
  return item;
}
function addFolderTo(collectionId, folderId) {
  const collection = workspace.collection(collectionId);
  if (!collection) return null;
  const parent = folderId ? findItem(collection, folderId)?.item ?? collection : collection;
  const folder = newFolder(t('folder.newName'));
  insertItem(parent, folder);
  workspace.changed('collections', collectionId);
  expand(collectionId, folderId);
  renameNode(collectionId, folder.id);
  return folder;
}
function expand(...ids) { const s = new Set(settings().sidebarOpen ?? []); for (const id of ids.filter(Boolean)) s.add(id); updateSettings({ sidebarOpen: [...s] }, { quiet: true }); }

async function newCollectionCmd(name) {
  const value = name ?? await promptText({ title: t('col.new'), value: t('col.newName'), glyph: 'collection', selectStem: true });
  if (value == null) return null;
  const c = workspace.addCollection(newCollection(value || t('col.newName')));
  if (settings().sidebarSection !== 'collections') updateSettings({ sidebarSection: 'collections', showLeftPanel: true });
  openCollection(c.info._postman_id);
  return c;
}

async function renameNode(collectionId, id) {
  if (collectionId === id) {
    const c = workspace.collection(id);
    const name = await promptText({ title: t('col.rename'), value: c.info.name, glyph: 'rename', selectStem: true });
    if (!name) return;
    c.info.name = name;
    workspace.changed('collections', id);
  } else {
    const hit = workspace.locate(id);
    if (!hit) return;
    const name = await promptText({ title: t(isFolder(hit.item) ? 'folder.rename' : 'rq.rename'), value: hit.item.name, glyph: 'rename', selectStem: true });
    if (!name) return;
    hit.item.name = name;
    workspace.changed('collections', collectionId);
    const tab = findTab((x) => x.ref?.itemId === id && x.draft);
    if (tab) { tab.draft.name = name; tab.view?.drawHead?.(); }
  }
  renderTabsBar();
}

async function deleteNode(collectionId, id) {
  const isCol = collectionId === id;
  const name = isCol ? workspace.collection(id)?.info.name : workspace.locate(id)?.item.name;
  const choice = await ask({ kind: 'delete', icon: 'trash', title: t('confirm.deleteTitle'), message: t(isCol ? 'confirm.deleteCollection' : 'confirm.deleteItem', { name }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'delete', label: t('common.delete'), icon: 'trash', danger: true, primary: true }] });
  if (choice !== 'delete') return;
  if (isCol) {
    const c = workspace.collection(id);
    state.trash = [{ kind: 'collection', value: structuredClone(c), at: Date.now() }, ...(state.trash ?? [])].slice(0, 20);
    for (const tab of state.tabs.filter((x) => x.ref?.collectionId === id)) await closeTab(tab, { force: true });
    await workspace.removeCollection(id);
  } else {
    const c = workspace.collection(collectionId);
    const removed = removeItem(c, id);
    state.trash = [{ kind: 'item', value: structuredClone(removed), collectionId, at: Date.now() }, ...(state.trash ?? [])].slice(0, 20);
    for (const tab of state.tabs.filter((x) => x.ref?.itemId && (x.ref.itemId === id || (removed && contains(removed, x.ref.itemId))))) await closeTab(tab, { force: true });
    workspace.changed('collections', collectionId);
  }
  notify('success', t('notice.deleted', { name }), '');
}

async function restoreTrash() {
  const last = state.trash?.shift();
  if (!last) return notify('info', t('trash.empty'));
  if (last.kind === 'collection') workspace.addCollection(last.value);
  else { const c = workspace.collection(last.collectionId) ?? workspace.addCollection(newCollection(t('trash.restored'))); insertItem(c, last.value); workspace.changed('collections', c.info._postman_id); }
  notify('success', t('trash.restoredOne'));
  return undefined;
}

function duplicateNode(collectionId, id) {
  if (collectionId === id) {
    const c = cloneFresh(workspace.collection(id));
    c.info.name = `${c.info.name} ${t('save.copySuffix')}`;
    const i = ws().collections.findIndex((x) => x.info._postman_id === id);
    workspace.addCollection(c, i + 1);
    return c;
  }
  const c = workspace.collection(collectionId);
  const hit = findItem(c, id);
  if (!hit) return null;
  const copy = cloneFresh(hit.item);
  copy.name = `${copy.name} ${t('save.copySuffix')}`;
  insertItem(hit.parent, copy, hit.parent.item.indexOf(hit.item) + 1);
  workspace.changed('collections', collectionId);
  return copy;
}

/** Drag and drop in the sidebar. */
function moveNode(from, to, where) {
  if (from.kind === 'collection') {
    if (to.kind !== 'collection') return;
    const index = ws().collections.findIndex((c) => c.info._postman_id === to.id);
    workspace.moveCollection(from.id, where === 'after' ? index + (ws().collections.findIndex((c) => c.info._postman_id === from.id) < index ? 0 : 1) : index);
    return;
  }
  const source = workspace.collection(from.col);
  const node = findItem(source, from.id)?.item;
  if (!node) return;
  const target = workspace.collection(to.col);
  if (to.kind === 'collection' && where !== 'into') return;
  let parent;
  let index = null;
  if (where === 'into') parent = to.kind === 'collection' ? target : findItem(target, to.id)?.item;
  else { const hit = findItem(target, to.id); parent = hit?.parent; index = hit ? hit.parent.item.indexOf(hit.item) + (where === 'after' ? 1 : 0) : null; }
  if (!parent || (isFolder(node) && contains(node, parent.id ?? '__'))) { notify('warning', t('move.intoItself')); return; }
  removeItem(source, from.id);
  if (index != null) index = Math.min(index, parent.item.length);
  insertItem(parent, node, index);
  workspace.changed('collections', from.col);
  if (to.col !== from.col) workspace.changed('collections', to.col);
  for (const tab of state.tabs) if (tab.ref?.itemId && contains(node, tab.ref.itemId)) { tab.ref = { ...tab.ref, collectionId: to.col }; tab.key = JSON.stringify([tab.kind, tab.ref]); tab.view?.drawHead?.(); }
  expand(to.col, where === 'into' ? to.id : null);
}

// ───────────────────────── environments

async function newEnvironmentCmd(name) {
  const value = name ?? await promptText({ title: t('env.new'), value: t('env.newName'), glyph: 'environment', selectStem: true });
  if (value == null) return null;
  const env = workspace.addEnvironment(newEnvironment(value || t('env.newName')));
  if (settings().sidebarSection !== 'environments') updateSettings({ sidebarSection: 'environments', showLeftPanel: true });
  openEnvironment(env.id);
  return env;
}

// ───────────────────────── services (tools, import/export, runner, mocks, monitors, realtime, oauth …)

const services = createServices({
  get app() { return appCtx; },
});

// ───────────────────────── panels

const sidebar = createSidebar({
  get workspace() { return workspace; }, settings, updateSettings: (p, o) => updateSettings(p, o), renderLeft: () => renderLeft(),
  activeRef: () => refOf(activeTab()), isDirtyRef: (id) => state.tabs.some((x) => x.dirty && x.ref?.itemId === id),
  openItem, openCollection, openFolder, openEnvironment, openExample, openHistory, openSimple, addRequestTo, renameNode,
  openRunner: (o) => services.openRunner(o), run: (id) => run(id), moveNode,
  sidebarMenu: (el, event) => sidebarMenu(el, event), sortCollectionsMenu: (el) => sortCollectionsMenu(el),
});

// ───────────────────────── commands

const toggle = (key) => updateSettings({ [key]: !settings()[key] });
const tool = (kind, params = {}) => () => openTool(kind, params);
const isReq = () => ['request'].includes(activeTab()?.kind);
const isAnyReq = () => ['request', 'realtime'].includes(activeTab()?.kind);
const hasResponse = () => Boolean(activeTab()?.result?.response);

const commands = {
  // new, open, save
  newRequest: { icon: 'newRequest', label: 'action.newRequest', key: 'Ctrl+T', run: () => newRequestTab('http') },
  newMenu: { icon: 'chevronDown', label: 'action.newMenu', run: (c) => newMenu(c?.anchor) },
  newGraphql: { icon: 'graphql', label: 'new.graphql', run: () => newRequestTab('graphql') },
  newWebsocket: { icon: 'websocket', label: 'new.websocket', run: () => newRequestTab('websocket') },
  newSocketio: { icon: 'socketio', label: 'new.socketio', run: () => newRequestTab('socketio') },
  newSse: { icon: 'sse', label: 'new.sse', run: () => newRequestTab('sse') },
  newMqtt: { icon: 'mqtt', label: 'new.mqtt', run: () => newRequestTab('mqtt') },
  newGrpc: { icon: 'grpc', label: 'new.grpc', run: () => newRequestTab('grpc') },
  newCollection: { icon: 'collectionNew', label: 'col.new', key: 'Ctrl+Shift+N', run: () => newCollectionCmd() },
  newEnvironment: { icon: 'environmentNew', label: 'env.new', run: () => newEnvironmentCmd() },
  newWorkspace: { icon: 'workspaceNew', label: 'ws.new', run: () => services.newWorkspace() },
  newApi: { icon: 'api', label: 'api.new', run: () => services.newApi() },
  newMock: { icon: 'mock', label: 'mock.new', run: () => services.newMock() },
  newMonitor: { icon: 'monitor', label: 'monitor.new', run: () => services.newMonitor() },
  newFlow: { icon: 'flow', label: 'flow.new', run: () => services.newFlow() },
  import: { icon: 'importFile', label: 'action.import', key: 'Ctrl+O', run: tool('import') },
  export: { icon: 'exportFile', label: 'action.export', run: tool('export') },
  save: { icon: 'save', label: 'action.save', key: 'Ctrl+S', enabled: () => Boolean(activeTab()) && activeTab().kind !== 'runner', run: () => saveTab() },
  saveAs: { icon: 'saveAs', label: 'action.saveAs', key: 'Ctrl+Shift+S', enabled: isAnyReq, run: () => saveTab(activeTab(), { as: true }) },
  saveAll: { icon: 'saveAll', label: 'action.saveAll', key: 'Ctrl+Alt+S', enabled: () => state.tabs.some((x) => x.dirty), run: () => saveAll() },
  close: { icon: 'closeTab', label: 'action.close', key: 'Ctrl+W', enabled: () => Boolean(activeTab()), run: () => closeTab(activeTab()) },
  closeAll: { icon: 'closeAll', label: 'action.closeAll', enabled: () => state.tabs.length > 0, run: () => closeAllTabs() },
  closeOthers: { icon: 'closeAll', label: 'tab.closeOthers', enabled: () => state.tabs.length > 1, run: () => closeAllTabs({ except: activeTab() }) },
  duplicateTab: { icon: 'duplicate', label: 'tab.duplicate', enabled: isAnyReq, run: () => { const tab = activeTab(); newRequestTab(protocolOf(tab.draft), { draft: cloneFresh(tab.draft), dirty: true }); } },
  print: { icon: 'print', label: 'action.print', key: 'Ctrl+P', enabled: () => Boolean(activeTab()), run: () => services.printTab(activeTab()) },
  startPage: { icon: 'home', label: 'action.startPage', checked: onStart, run: () => toggleStart() },
  exit: { icon: 'exit', label: 'action.exit', key: isMac ? 'Ctrl+Q' : 'Alt+F4', hidden: !desktop, run: () => requestExit() },
  restoreTrash: { icon: 'restore', label: 'trash.restore', enabled: () => Boolean(state.trash?.length), run: () => restoreTrash() },
  // edit
  rename: { icon: 'rename', label: 'action.rename', key: 'Ctrl+E', enabled: () => Boolean(activeTab()?.ref?.itemId || activeTab()?.ref?.collectionId), run: () => { const tb = activeTab(); renameNode(tb.ref.collectionId, tb.ref.itemId ?? tb.ref.collectionId); } },
  duplicate: { icon: 'duplicate', label: 'action.duplicate', key: 'Ctrl+D', enabled: () => Boolean(activeTab()?.ref?.itemId), run: () => { const tb = activeTab(); const copy = duplicateNode(tb.ref.collectionId, tb.ref.itemId); if (copy && isRequest(copy)) openItem(tb.ref.collectionId, copy.id); } },
  delete: { icon: 'trash', label: 'common.delete', enabled: () => Boolean(activeTab()?.ref?.itemId || activeTab()?.kind === 'collection'), run: () => { const tb = activeTab(); deleteNode(tb.ref.collectionId, tb.ref.itemId ?? tb.ref.collectionId); } },
  cut: { icon: 'cut', label: 'action.cut', key: 'Ctrl+X', run: () => document.execCommand('cut') },
  copy: { icon: 'copy', label: 'action.copy', key: 'Ctrl+C', run: () => document.execCommand('copy') },
  paste: { icon: 'paste', label: 'action.paste', key: 'Ctrl+V', run: async () => { const text = await native.clipboardRead().catch(() => ''); document.execCommand('insertText', false, text ?? ''); } },
  selectAll: { icon: 'selectAll', label: 'action.selectAll', key: 'Ctrl+A', run: () => document.execCommand('selectAll') },
  findWorkspace: { icon: 'search', label: 'tool.find', key: 'Ctrl+K', run: () => services.findInWorkspace() },
  findText: { icon: 'findText', label: 'action.findText', key: 'Ctrl+F', enabled: () => Boolean(activeTab()), run: () => services.findInTab() },
  // request
  send: { icon: 'send', label: 'rq.send', key: 'Ctrl+Enter', enabled: isAnyReq, run: () => send() },
  sendDownload: { icon: 'download', label: 'rq.sendDownload', key: 'Ctrl+Alt+Enter', enabled: isReq, run: async () => { const r = await send(); if (r?.response) services.saveResponse(activeTab()); } },
  cancelSend: { icon: 'stop', label: 'resp.cancel', enabled: () => Boolean(activeTab()?.sending), run: () => cancelSend() },
  saveExample: { icon: 'example', label: 'resp.saveExample', enabled: () => isReq() && hasResponse(), run: () => services.saveExample(activeTab()) },
  saveResponse: { icon: 'download', label: 'resp.saveFile', enabled: () => isReq() && hasResponse(), run: () => services.saveResponse(activeTab()) },
  clearResponse: { icon: 'clear', label: 'resp.clear', enabled: () => isReq() && Boolean(activeTab()?.result), run: () => { const tb = activeTab(); tb.result = null; tb.view?.response?.draw(); } },
  copyCurl: { icon: 'curl', label: 'rq.copyCurl', enabled: isReq, run: () => services.copyAs(activeTab(), 'curl') },
  responseLayout: { icon: 'layoutSide', label: 'view.responseSide', key: 'Ctrl+Alt+V', checked: () => settings().responseLayout === 'side', run: () => { updateSettings({ responseLayout: settings().responseLayout === 'side' ? 'bottom' : 'side' }); for (const tb of state.tabs) tb.view?.redraw?.(); } },
  // collection
  runner: { icon: 'run', label: 'col.run', key: 'Ctrl+R', run: () => services.openRunner({ collectionId: activeTab()?.ref?.collectionId ?? ws().collections[0]?.info._postman_id }) },
  performanceRequest: { icon: 'performance', label: 'perf.measureRequest', run: () => services.openRequestPerformance(activeTab()) },
  performance: { icon: 'performance', label: 'perf.title', run: () => services.openRunner({ collectionId: activeTab()?.ref?.collectionId ?? ws().collections[0]?.info._postman_id, performance: true }) },
  docs: { icon: 'docs', label: 'docs.view', enabled: () => ws().collections.length > 0, run: () => services.openDocs(activeTab()?.ref?.collectionId ?? ws().collections[0]?.info._postman_id) },
  forkCollection: { icon: 'fork', label: 'col.fork', enabled: () => Boolean(activeTab()?.ref?.collectionId), run: () => services.forkCollection(activeTab().ref.collectionId) },
  // tools (toolbar buttons; each opens its window)
  environments: { icon: 'environment', label: 'tool.environments', key: 'Ctrl+Alt+E', run: tool('environments') },
  globals: { icon: 'globals', label: 'env.globals', run: () => openEnvironment('globals') },
  cookies: { icon: 'cookie', label: 'tool.cookies', run: tool('cookies') },
  vault: { icon: 'vault', label: 'vault.title', run: tool('vault') },
  certificates: { icon: 'certificate', label: 'tool.certificates', run: tool('certificates') },
  proxy: { icon: 'proxy', label: 'tool.proxy', run: tool('proxy') },
  tokens: { icon: 'tokens', label: 'tool.tokens', run: tool('tokens') },
  workspaces: { icon: 'workspace', label: 'tool.workspaces', run: tool('workspaces') },
  codeWindow: { icon: 'codeSnippet', label: 'tool.code', key: 'Ctrl+Alt+K', enabled: isReq, run: () => openTool('code', {}) },
  console: { icon: 'console', label: 'bottom.console', key: 'Ctrl+Alt+C', checked: () => settings().showBottomPanel && settings().bottomTab === 'console', run: () => (settings().showBottomPanel && settings().bottomTab === 'console' ? updateSettings({ showBottomPanel: false }) : showBottomTab('console')) },
  mocks: { icon: 'mock', label: 'sidebar.mocks', run: () => updateSettings({ sidebarSection: 'mocks', showLeftPanel: true }) },
  monitors: { icon: 'monitor', label: 'sidebar.monitors', run: () => updateSettings({ sidebarSection: 'monitors', showLeftPanel: true }) },
  apis: { icon: 'api', label: 'sidebar.apis', run: () => updateSettings({ sidebarSection: 'apis', showLeftPanel: true }) },
  flows: { icon: 'flow', label: 'sidebar.flows', run: () => updateSettings({ sidebarSection: 'flows', showLeftPanel: true }) },
  capture: { icon: 'capture', label: 'tool.capture', run: tool('capture') },
  jwt: { icon: 'jwt', label: 'tool.jwt', run: tool('jwt') },
  encoder: { icon: 'encode', label: 'tool.encoder', run: tool('encoder') },
  hash: { icon: 'hash', label: 'tool.hash', run: tool('hash') },
  timestamp: { icon: 'timestamp', label: 'tool.timestamp', run: tool('timestamp') },
  jsonpath: { icon: 'jsonpath', label: 'tool.jsonpath', run: tool('jsonpath') },
  compare: { icon: 'compare', label: 'tool.compare', run: tool('compare') },
  dynamicVars: { icon: 'dice', label: 'tool.dynamic', run: tool('dynamic') },
  clearHistory: { icon: 'clearHistory', label: 'history.clear', enabled: () => ws().history.length > 0, run: async () => { if (await ask({ kind: 'history', icon: 'clearHistory', title: t('history.clear'), message: t('history.clearAsk', { n: ws().history.length }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'ok', label: t('history.clear'), icon: 'clearHistory', danger: true, primary: true }] }) === 'ok') workspace.clearHistory(); } },
  // view
  leftPanel: { icon: 'panelLeft', label: 'action.leftPanel', key: 'Ctrl+\\', checked: () => settings().showLeftPanel, run: () => toggle('showLeftPanel') },
  rightPanel: { icon: 'panelRight', label: 'action.rightPanel', key: 'Ctrl+Shift+2', checked: () => settings().showRightPanel, run: () => toggle('showRightPanel') },
  bottomPanel: { icon: 'panelBottom', label: 'action.bottomPanel', key: 'Ctrl+J', checked: () => settings().showBottomPanel, run: () => toggle('showBottomPanel') },
  statusBar: { icon: 'statusBar', label: 'action.statusBar', checked: () => settings().showStatusBar, run: () => toggle('showStatusBar') },
  ...Object.fromEntries(Object.entries(RIGHT_ICONS).map(([id, glyph]) => [`right:${id}`, { icon: glyph, label: `panel.${id}`, checked: () => settings().showRightPanel && settings().rightTab === id, run: () => showRightTab(id) }])),
  ...Object.fromEntries(Object.entries(BOTTOM_ICONS).map(([id, glyph]) => [`bottom:${id}`, { icon: glyph, label: `bottom.${id}`, checked: () => settings().showBottomPanel && settings().bottomTab === id, run: () => showBottomTab(id) }])),
  ...Object.fromEntries(['collections', 'environments', 'history', 'apis', 'mocks', 'monitors', 'flows', 'captures'].map((id) => [`side:${id}`, { icon: { collections: 'collection', environments: 'environment', history: 'history', apis: 'api', mocks: 'mock', monitors: 'monitor', flows: 'flow', captures: 'capture' }[id], label: `sidebar.${id}`, checked: () => settings().showLeftPanel && settings().sidebarSection === id, run: () => updateSettings({ sidebarSection: id, showLeftPanel: true }) }])),
  nextTab: { icon: 'chevronRight', label: 'tab.next', key: 'Ctrl+Tab', hidden: true, run: () => cycleTab(1) },
  prevTab: { icon: 'chevronLeft', label: 'tab.prev', key: 'Ctrl+Shift+Tab', hidden: true, run: () => cycleTab(-1) },
  zoomIn: { icon: 'zoomIn', label: 'action.zoomIn', key: 'Ctrl+=', run: () => updateSettings({ editorFontSize: Math.min(28, settings().editorFontSize + 1) }) },
  zoomOut: { icon: 'zoomOut', label: 'action.zoomOut', key: 'Ctrl+-', run: () => updateSettings({ editorFontSize: Math.max(9, settings().editorFontSize - 1) }) },
  zoomReset: { icon: 'zoomReset', label: 'action.zoomReset', key: 'Ctrl+0', run: () => updateSettings({ editorFontSize: 13 }) },
  editorWrap: { icon: 'wrapText', label: 'view.editorWrap', key: 'Alt+Z', checked: () => Boolean(settings().editorWrap), run: () => { toggle('editorWrap'); for (const tb of state.tabs) tb.view?.redraw?.(); } },
  fullscreen: { icon: 'fullscreen', label: 'view.fullscreen', key: 'F11', run: () => toggleFullscreen() },
  commandPalette: { icon: 'command', label: 'action.commandPalette', key: 'Ctrl+Shift+P', run: () => commandPalette() },
  // appearance, help
  theme: { icon: 'palette', label: 'action.themeRandom', run: () => updateSettings({ theme: randomThemeId(settings().theme) }) },
  themeMenu: { icon: 'chevronDown', label: 'action.themeChoose', run: (c) => openThemePicker(c?.anchor) },
  language: { get icon() { return getLanguage() === 'ko' ? 'flagUk' : 'flagKr'; }, label: 'action.language', key: 'Ctrl+Alt+L', run: () => updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }) },
  shuffleBackground: { icon: 'dice', label: 'action.shuffleBackground', run: () => shuffleBackground() },
  backgroundImage: { icon: 'imageBg', label: 'action.backgroundImage', run: () => chooseBackground() },
  clearBackground: { icon: 'imageClear', label: 'action.clearBackground', enabled: () => Boolean(settings().backgroundImage) || settings().backgroundKind !== 'none', run: () => removeBackground() },
  showMessages: { icon: 'info', label: 'action.showMessages', run: () => showBottomTab('messages') },
  clearMessages: { icon: 'clearHistory', label: 'action.clearMessages', enabled: () => state.log.length > 0, run: () => { state.log = []; renderBottom(); } },
  samples: { icon: 'samples', label: 'action.samples', run: () => services.addSamples() },
  welcome: { icon: 'bulb', label: 'action.welcome', run: () => openWelcome() },
  tutorial: { icon: 'tutorial', label: 'action.tutorial', key: 'Shift+F1', run: () => startTutorial() },
  userGuide: { icon: 'userGuide', label: 'action.userGuide', run: () => openDocWindow('guide') },
  tutorialDoc: { icon: 'tutorialDoc', label: 'action.tutorialDoc', run: () => openDocWindow('tutorial') },
  shortcuts: { icon: 'keyboard', label: 'action.shortcuts', run: () => popups.open('settings', { tab: 'shortcuts' }) },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+,', run: () => popups.open('settings', { tab: 'general' }) },
  dataFolder: { icon: 'folderOpen', label: 'action.dataFolder', hidden: !desktop, run: async () => native.openExternal(await native.invoke('store_folder')) },
  about: { icon: 'info', label: 'action.about', key: 'F1', run: () => popups.open('about') },
};

const labelOf = (id) => { const c = commands[id]; return c.plain ?? t(c.label, c.labelArgs ?? null); };
function commandEnabled(id) { const c = commands[id]; return Boolean(c) && (c.enabled ? Boolean(c.enabled()) : true); }
function commandTip(id) {
  const c = commands[id];
  if (!c) return id;
  const tip = t(`tip.${id.replace(':', '.')}`, null, '');
  const on = c.checked && !id.includes(':') && id !== 'startPage' ? ` — ${t(c.checked() ? 'opts.on' : 'opts.off')}` : '';
  return `${labelOf(id)}${c.key ? ` (${keyLabel(c.key)})` : ''}${on}${tip ? ` — ${tip}` : ''}`;
}
async function run(id, context) {
  const c = commands[id];
  if (!c || !commandEnabled(id)) return undefined;
  try { const result = await c.run(context); renderToolbarState(); return result; } catch (error) { return showError('error.command', error, labelOf(id)); }
}

function cycleTab(step) {
  const list = state.tabs;
  if (list.length < 2) return;
  const i = list.findIndex((x) => x.id === state.activeId);
  activateTab(list[(i + step + list.length) % list.length].id);
}

async function toggleFullscreen() {
  if (desktop) { const on = await appWindow.isFullscreen(); await appWindow.setFullscreen(!on); return; }
  if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen?.();
}

function openTool(kind, params = {}) {
  popups.hideMenu();
  return popups.open(kind, params);
}

async function commandPalette() {
  const items = Object.keys(commands).filter((id) => !commands[id].hidden && commandEnabled(id)).map((id) => ({ id, label: labelOf(id), icon: commands[id].icon, kbd: commands[id].key ? keyLabel(commands[id].key) : '' }));
  const item = await openSuggest({ placeholder: t('palette.commands'), icon: 'command', items: (q) => items.map((x) => ({ ...x, positions: fuzzy(q, x.label) })).filter((x) => x.positions) });
  if (item) run(item.id);
}

// ───────────────────────── menus

const SUBMENUS = {
  newMore: { icon: 'plus', items: ['newRequest', 'newGraphql', 'newWebsocket', 'newSocketio', 'newSse', 'newMqtt', 'newGrpc', '-', 'newCollection', 'newEnvironment', 'newWorkspace', '-', 'newApi', 'newMock', 'newMonitor', 'newFlow'] },
  rightTabs: { icon: 'panelRight', items: Object.keys(RIGHT_ICONS).map((id) => `right:${id}`) },
  bottomTabs: { icon: 'panelBottom', items: ['bottomPanel', '-', ...Object.keys(BOTTOM_ICONS).map((id) => `bottom:${id}`), '-', 'showMessages', 'clearMessages'] },
  sideSections: { icon: 'panelLeft', items: ['side:collections', 'side:environments', 'side:history', 'side:apis', 'side:mocks', 'side:monitors', 'side:flows', 'side:captures'] },
  zoom: { icon: 'zoomIn', items: ['zoomIn', 'zoomOut', 'zoomReset'] },
  appearance: { icon: 'palette', items: ['theme', 'themeMenu', 'language', '-', 'shuffleBackground', 'backgroundImage', 'clearBackground'] },
  utilities: { icon: 'utilities', items: ['jwt', 'encoder', 'hash', 'timestamp', 'jsonpath', 'compare', 'dynamicVars'] },
  security: { icon: 'lock', items: ['cookies', 'vault', 'certificates', 'proxy', 'tokens'] },
};
const sub = (key) => ({ sub: key });
const MENUS = {
  file: ['newRequest', sub('newMore'), '-', 'import', 'export', '-', 'save', 'saveAs', 'saveAll', '-', 'print', '-', 'close', 'closeOthers', 'closeAll', 'restoreTrash', 'clearHistory', '-', 'workspaces', 'dataFolder', '-', 'startPage', 'exit'],
  edit: ['cut', 'copy', 'paste', 'selectAll', '-', 'rename', 'duplicate', 'duplicateTab', 'delete', '-', 'findText', 'findWorkspace'],
  view: ['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', sub('sideSections'), sub('rightTabs'), sub('bottomTabs'), '-', 'responseLayout', 'editorWrap', 'console', '-', sub('zoom'), sub('appearance'), 'fullscreen'],
  request: ['send', 'sendDownload', 'cancelSend', '-', 'performanceRequest', '-', 'saveExample', 'saveResponse', 'clearResponse', '-', 'codeWindow', 'copyCurl'],
  collection: ['newCollection', 'runner', 'performance', 'docs', 'forkCollection', '-', 'newMock', 'newMonitor', 'newApi', 'newFlow', '-', 'samples'],
  tools: ['environments', 'globals', sub('security'), '-', 'capture', 'mocks', 'monitors', 'apis', 'flows', '-', sub('utilities'), '-', 'workspaces', 'commandPalette'],
  help: ['welcome', 'tutorial', 'tutorialDoc', 'userGuide', 'shortcuts', '-', 'settings', 'about'],
};
const MENU_ICONS = { file: 'file', edit: 'edit', view: 'eye', request: 'send', collection: 'collection', tools: 'tools', help: 'question' };

// Tools are toolbar buttons (the user's rule): every tool window has its button.
const TOOLBAR = [
  ['newSplit', 'import', 'export', 'save', 'saveAll'],
  ['send', 'cancelSend', 'runner', 'performance', 'codeWindow'],
  ['environments', 'globals', 'cookies', 'vault', 'certificates', 'proxy', 'tokens'],
  ['console', 'responseLayout', 'docs', 'capture', 'newMock', 'newMonitor', 'newApi', 'newFlow'],
  ['jwt', 'encoder', 'hash', 'timestamp', 'jsonpath', 'compare', 'dynamicVars', 'findWorkspace'],
  ['workspaces'],
];
const MENUBAR_PANELS = ['leftPanel', 'bottomPanel', 'rightPanel'];
const TOOLBAR_RIGHT = ['tutorial', 'themeSplit', 'language', 'settings', 'about'];
const TOOLBAR_MAIN = { themeSplit: 'theme', newSplit: 'newRequest' };

function newMenu(anchor) {
  return showMenu(menuItems(SUBMENUS.newMore.items), anchor ?? anchorBelow(root.querySelector('[data-command="newMenu"]') ?? root.querySelector('#toolbar')), 'context', { header: { icon: 'plus', title: t('action.newMenu') } });
}

// ───────────────────────── shell

function renderShell() {
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="shell">
      <aside id="left-panel" class="side-panel" aria-label="${h(t('panel.left'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="center-body">
          <div id="workspace" class="ws-root pm-workspace">
            <div class="ws-leaf is-active pm-leaf"><div class="ws-tabs"><div class="ws-tab-list" role="tablist"></div>
              <button class="icon-button" data-tab-step="-1" title="${h(t('tabs.left'))}" aria-label="${h(t('tabs.left'))}">${icon('chevronLeft')}</button>
              <button class="icon-button" data-tab-step="1" title="${h(t('tabs.right'))}" aria-label="${h(t('tabs.right'))}">${icon('chevronRight')}</button>
              <button class="icon-button" data-command="newRequest" data-tab-new title="${h(t('action.newRequest'))}">${icon('plus')}</button>
              <button class="icon-button" data-command="newMenu" title="${h(t('action.newMenu'))}">${icon('chevronDown')}</button>
              <div class="env-picker" data-env-picker></div></div>
              <div class="ws-leaf-body pm-body"><div id="doc-stack"></div><div class="pm-empty" hidden></div></div></div>
          </div>
          <div id="start-page" hidden></div>
          <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span>${h(t('drop.hint'))}</span></div></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" title="${h(t('bottom.splitter'))}" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel" aria-label="${h(t('bottom.title'))}"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${h(t('panel.right'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${h(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" aria-hidden="true">${icon('grip')}</div>`}
    <div id="tutorial-layer"></div>`;
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  if (!menubar) return;
  const start = onStart();
  const home = `<button class="menubar-item menubar-home ${start ? 'current' : ''}" data-home title="${h(t('tip.home'))}" aria-pressed="${start}">${icon('home')}<span>${h(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${h(`${APP_NAME} v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>${APP_NAME}</span><span class="app-brand-version" data-window-drag>v${h(VERSION)}</span></div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${h(t(key))}" aria-label="${h(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  const project = '<span class="menubar-project" data-window-drag><span class="app-brand-project-name" data-window-drag></span><span class="app-brand-dirty" data-window-drag>●</span></span>';
  const panels = `<div class="menubar-panels" role="group">${MENUBAR_PANELS.map((id) => `<button class="tool-button mini menubar-panel" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}" aria-pressed="${Boolean(commands[id].checked())}">${icon(commands[id].icon)}</button>`).join('')}</div>`;
  menubar.innerHTML = brand + home + Object.keys(MENUS).map((name) => `<button class="menubar-item ${state.openMenu === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${h(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${h(t(`menu.${name}`))}</span></button>`).join('') + project + `<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
  renderTitle();
}

function renderTitle() {
  const box = root.querySelector('.menubar-project');
  const tab = onStart() ? null : activeTab();
  const wsName = workspace.current()?.name ?? '';
  if (box) {
    box.classList.toggle('empty', !tab && !wsName);
    box.classList.toggle('dirty', Boolean(tab?.dirty));
    box.querySelector('.app-brand-project-name').textContent = [wsName ? `[${wsName}]` : '', tab ? tabTitle(tab) : ''].filter(Boolean).join(' ');
    box.title = wsName;
  }
  const title = `${tab ? `${tab.dirty ? '● ' : ''}${tabTitle(tab)} — ` : ''}${wsName ? `${wsName} — ` : ''}${APP_NAME} v${state.info?.version ?? VERSION}`;
  if (document.title !== title) { document.title = title; if (desktop) appWindow.setTitle(title).catch(() => {}); }
}

function windowButton(id) {
  if (!desktop) return;
  if (id === 'minimize') appWindow.minimize().catch(() => {});
  else if (id === 'maximize') appWindow.toggleMaximize().catch(() => {});
  else if (id === 'close') requestExit();
}

async function trackMaximized() {
  if (!desktop) return;
  const update = async () => { const maximized = await appWindow.isMaximized().catch(() => false); if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); } };
  await update();
  appWindow.onResized(() => update()).catch(() => {});
  const markTime = (key) => { try { globalThis.localStorage?.setItem(key, String(Date.now())); } catch { /* private mode */ } };
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => markTime('mypm.main.input'), { capture: true, passive: true });
  window.addEventListener('focus', () => markTime('mypm.main.focus'));
}

let toolbarLanguage = null;
function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  toolbarLanguage = getLanguage();
  const plain = (id, extra = '') => `<button class="tool-button ${extra}" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${id === 'language' ? switchFlag(getLanguage()) : icon(commands[id].icon)}</button>`;
  const split = (main, arrow, label) => `<span class="split-button">${plain(main)}<button class="tool-button split-arrow" data-command="${arrow}" title="${h(commandTip(arrow))}" aria-label="${h(t(label))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
  const button = (id) => (id === 'themeSplit' ? split('theme', 'themeMenu', 'action.themeChoose') : id === 'newSplit' ? split('newRequest', 'newMenu', 'action.newMenu') : plain(id));
  toolbar.innerHTML = `<div class="toolbar-inner">
    <div class="toolbar-left">${TOOLBAR.map((group, i) => `${i ? `<span class="tool-sep" data-group-sep="${i}" aria-hidden="true"></span>` : ''}<div class="tool-group" data-group="${i}">${group.map(button).join('')}</div>`).join('')}<button class="tool-button toolbar-more" data-toolbar-more hidden title="${h(t('toolbar.more'))}" aria-label="${h(t('toolbar.more'))}" aria-haspopup="true">${icon('toolbarMore')}</button></div>
    <span class="grow"></span>
    <div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map(button).join('')}</div>
  </div>`;
  renderToolbarState();
  updateMinimumWidth();
  fitToolbar();
}

function fitToolbar() {
  const inner = root.querySelector('.toolbar-inner');
  const left = root.querySelector('.toolbar-left');
  const right2 = root.querySelector('.toolbar-right');
  const more = root.querySelector('[data-toolbar-more]');
  if (!inner || !left || !right2 || !more) return;
  const groups = [...left.querySelectorAll('[data-group]')];
  for (const el of left.querySelectorAll('[data-group], [data-group-sep]')) el.hidden = false;
  more.hidden = true;
  const room = inner.clientWidth - right2.offsetWidth - 12;
  if (left.scrollWidth <= room) { state.toolbarHidden = []; return; }
  more.hidden = false;
  const limit = room - more.offsetWidth - 6;
  const start = left.getBoundingClientRect().left;
  let cut = groups.length;
  for (const [i, g] of groups.entries()) if (g.getBoundingClientRect().right - start > limit) { cut = Math.max(1, i); break; }
  for (const el of left.querySelectorAll('[data-group], [data-group-sep]')) el.hidden = Number(el.dataset.group ?? el.dataset.groupSep) >= cut;
  state.toolbarHidden = TOOLBAR.slice(cut);
}

function showToolbarMore(button) {
  const ids = state.toolbarHidden.flatMap((group, i) => [...(i ? ['-'] : []), ...group.map((id) => TOOLBAR_MAIN[id] ?? id)]).filter((id) => id === '-' || commands[id]);
  if (ids.length) showMenu(menuItems(ids), anchorBelow(button));
}

function renderToolbarState() {
  for (const el of root.querySelectorAll('#toolbar [data-command], #menubar [data-command]')) {
    const id = el.dataset.command;
    el.disabled = !commandEnabled(id);
    const checked = commands[id]?.checked?.();
    el.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) el.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  root.querySelector('#toolbar [data-command="save"]')?.classList.toggle('dirty', Boolean(activeTab()?.dirty));
  root.querySelector('#toolbar [data-command="send"]')?.classList.toggle('busy', Boolean(activeTab()?.sending));
  renderTitle();
}

function updateMinimumWidth() {
  const right2 = root.querySelector('.toolbar-right');
  if (!right2) return;
  requestAnimationFrame(() => {
    const menus = [...root.querySelectorAll('.app-brand, .menubar-item, .menubar-panels, .window-controls')].reduce((sum, el) => sum + el.offsetWidth + 2, 48);
    // Every toolbar button stays visible: the window is never narrower than the whole toolbar.
    const left = root.querySelector('.toolbar-left');
    const inner = root.querySelector('.toolbar-inner');
    let tools = right2.scrollWidth + 360;
    if (left && inner) {
      const hiddenEls = [...left.querySelectorAll('[data-group], [data-group-sep]')].filter((el) => el.hidden);
      for (const el of hiddenEls) el.hidden = false;
      const more = left.querySelector('[data-toolbar-more]'); const moreHidden = more?.hidden; if (more) more.hidden = true;
      const pad = inner.offsetWidth - inner.clientWidth + parseFloat(getComputedStyle(inner).paddingLeft) + parseFloat(getComputedStyle(inner).paddingRight);
      tools = left.scrollWidth + right2.offsetWidth + 24 + pad;
      for (const el of hiddenEls) el.hidden = true;
      if (more) more.hidden = moreHidden;
    }
    const min = Math.min(window.screen?.availWidth || Infinity, Math.max(Math.ceil(Math.max(menus, tools)), 900));
    if (Math.abs(min - state.minWidth) < 1) return;
    state.minWidth = min;
    document.documentElement.style.setProperty('--min-width', `${min}px`);
    native.setMinimumSize(min, 640).catch(() => {});
  });
}

// ───────────────────────── the centre: tabs

function renderTabsBar() {
  const list = root.querySelector('.ws-tab-list');
  if (!list) return;
  const scroll = list.scrollLeft;
  list.innerHTML = state.tabs.map((tab) => `<div class="ws-tab ${tab.id === state.activeId ? 'active' : ''} ${tab.preview ? 'preview' : ''}" data-tab="${tab.id}" role="tab" title="${h(tab.ref?.itemId ? pathName(workspace.collection(tab.ref.collectionId) ?? {}, tab.ref.itemId) : tabTitle(tab))}" draggable="true">${tabIconHtml(tab)}<span class="ws-tab-title ${tab.dirty ? 'dirty' : ''}">${h(tabTitle(tab))}</span>${tab.sending || tab.connected ? `<span class="tab-live ${tab.connected ? 'on' : ''}"></span>` : ''}<button class="ws-tab-close" data-tab-close="${tab.id}" title="${h(t('action.close'))}" aria-label="${h(t('action.close'))}">${icon(tab.dirty ? 'dot' : 'close')}</button></div>`).join('');
  list.scrollLeft = scroll;
  list.querySelector('.ws-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const [back, fwd] = root.querySelectorAll('[data-tab-step]');
  if (back) { back.disabled = list.scrollLeft <= 0; fwd.disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1; }
  const empty = root.querySelector('.pm-empty');
  if (empty) {
    empty.hidden = state.tabs.length > 0;
    if (!state.tabs.length) empty.innerHTML = `<div class="hint">${icon('rocket')}<b>${h(t('empty.title'))}</b><span>${h(t('empty.hint'))}</span>
      <div class="tw-line"><button class="button primary" data-command="newRequest">${icon('newRequest')}<span>${h(t('action.newRequest'))}</span></button><button class="button" data-command="newCollection">${icon('collectionNew')}<span>${h(t('col.new'))}</span></button><button class="button" data-command="import">${icon('importFile')}<span>${h(t('action.import'))}</span></button><button class="button" data-command="samples">${icon('samples')}<span>${h(t('action.samples'))}</span></button></div></div>`;
  }
  renderEnvPicker();
}

function renderEnvPicker() {
  const box = root.querySelector('[data-env-picker]');
  if (!box) return;
  const active = ws().meta.activeEnvironment ?? '';
  box.innerHTML = `<select data-env-select data-icon="environment" title="${h(t('env.choose'))}" aria-label="${h(t('env.choose'))}"><option value="">${h(t('env.noEnvironment'))}</option>${ws().environments.map((e) => `<option value="${h(e.id)}" ${e.id === active ? 'selected' : ''}>${h(e.name)}</option>`).join('')}</select>
    <button class="icon-button" data-env-quick title="${h(t('env.quickLook'))}">${icon('eye')}</button>`;
}

async function envQuickLook(anchorEl) {
  const env = workspace.activeEnvironment();
  const rows = (id) => workspace.scopeRows(id).filter((r) => r.enabled);
  const fmt = (r) => ({ id: `custom:noop:${r.key}`, label: `${r.key} = ${r.type === 'secret' ? '••••••' : String(r.value).slice(0, 60)}`, icon: 'variable', disabled: false });
  const items = [
    { id: 'custom:edit-env', label: env ? t('env.editName', { name: env.name }) : t('env.noEnvironment'), icon: 'environment', disabled: !env },
    ...(env ? rows(env.id).slice(0, 25).map(fmt) : []),
    { separator: true }, { id: 'custom:edit-globals', label: t('env.globals'), icon: 'globals' }, ...rows('globals').slice(0, 15).map(fmt),
  ];
  const handlers = { 'custom:edit-env': () => env && openEnvironment(env.id), 'custom:edit-globals': () => openEnvironment('globals') };
  for (const it of items) if (it.id?.startsWith('custom:noop:')) handlers[it.id] = () => copyText(it.label.split(' = ').slice(1).join(' = '));
  return showMenu(items, anchorBelow(anchorEl), 'context', { handlers, header: { icon: 'eye', title: t('env.quickLook') } });
}

// ───────────────────────── panels

function railHtml(side) {
  const key = side === 'left' ? 'leftPanel' : 'rightPanel';
  const tabs = side === 'left' ? [['collections', 'collection'], ['environments', 'environment'], ['history', 'history']] : Object.entries(RIGHT_ICONS);
  return `<div class="panel-rail"><button class="rail-button expand" data-command="${key}" title="${h(t(`panel.expand${side === 'left' ? 'Left' : 'Right'}`))}">${icon(side === 'left' ? 'panelLeftOpen' : 'panelRightOpen')}<span class="rail-label">${h(t('panel.expand'))}</span></button>
    ${tabs.map(([id, glyph]) => `<button class="rail-button" data-${side}-tab="${id}" title="${h(t(side === 'left' ? `sidebar.${id}` : `panel.${id}`))}">${icon(glyph)}</button>`).join('')}</div>`;
}

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!panel || onStart()) return;
  if (!settings().showLeftPanel) { panel.innerHTML = railHtml('left'); return; }
  const scroll = panel.querySelector('.side-list')?.scrollTop ?? 0;
  const focusFilter = document.activeElement?.matches?.('[data-side-filter]');
  const wsName = workspace.current()?.name ?? '';
  panel.innerHTML = `<div class="panel-header">${icon('workspace')}<button class="panel-vault link" data-command="workspaces" title="${h(t('tool.workspaces'))}">${h(wsName)}</button>
      <button class="icon-button" data-command="newMenu" title="${h(t('action.newMenu'))}">${icon('plus')}</button>
      <button class="icon-button" data-command="import" title="${h(t('action.import'))}">${icon('importFile')}</button>
      <button class="icon-button" data-command="leftPanel" title="${h(t('panel.collapseLeft'))}">${icon('panelLeftClose')}</button></div>
    <div class="panel-body left-sidebar">${sidebar.html(settings().sidebarSection ?? 'collections')}</div>`;
  const list = panel.querySelector('.side-list');
  if (list) list.scrollTop = scroll;
  if (focusFilter) { const f = panel.querySelector('[data-side-filter]'); f?.focus(); f?.setSelectionRange(f.value.length, f.value.length); }
}
let leftSoon = 0;
function renderLeftSoon() { clearTimeout(leftSoon); leftSoon = setTimeout(() => renderLeft(), 40); }

async function renderRight({ keepFocus = false } = {}) {
  const panel = root.querySelector('#right-panel');
  if (!panel || onStart()) return;
  if (!settings().showRightPanel) { panel.innerHTML = railHtml('right'); return; }
  const tab = settings().rightTab;
  const focused = document.activeElement;
  if (focused && panel.contains(focused) && focused.matches('input, textarea, select') && !keepFocus) { clearTimeout(renderRight.timer); renderRight.timer = setTimeout(() => { if (!panel.contains(document.activeElement)) renderRight(); }, 600); return; }
  const focusSel = keepFocus && focused && panel.contains(focused) ? [...Object.keys(focused.dataset)][0] : null;
  const caret = focused?.selectionStart;
  if (!panel.querySelector('.right-shell')) {
    panel.innerHTML = `<div class="right-shell"><div class="panel-header">${icon('panelRight')}<span data-right-title></span><button class="icon-button" data-command="rightPanel" title="${h(t('panel.collapseRight'))}">${icon('panelRightClose')}</button></div>
      <div class="editor-tabs icon-tabs" role="tablist" data-right-tabs></div><div class="panel-body right-body"></div></div>`;
  }
  panel.querySelector('[data-right-title]').textContent = t(`panel.${tab}`);
  panel.querySelector('[data-right-tabs]').innerHTML = Object.entries(RIGHT_ICONS).map(([id, glyph]) => `<button class="editor-tab ${tab === id ? 'active' : ''}" data-right-tab="${id}" role="tab" title="${h(t(`panel.${id}`))}">${icon(glyph)}<span>${h(t(`panel.${id}Short`))}</span></button>`).join('');
  const body = panel.querySelector('.right-body');
  const scroll = body.scrollTop;
  await rightPanel.render(body, tab, onStart() ? null : activeTab());
  body.scrollTop = scroll;
  if (focusSel) { const el = body.querySelector(`[data-${focusSel.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}]`); if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch { /* not text */ } } }
}
let rightTimer = 0;
function renderRightSoon() { clearTimeout(rightTimer); rightTimer = setTimeout(() => renderRight(), 120); }

function showRightTab(tab) { updateSettings({ rightTab: tab, showRightPanel: true }); }
function showBottomTab(tab) { updateSettings({ bottomTab: tab, showBottomPanel: true }); }

function infoTable() {
  const info = state.info;
  const c = countAll();
  return [[t('info.app'), `${APP_NAME} ${info?.version ?? VERSION}`], [t('info.platform'), info ? (info.web ? 'Web' : `${info.os} / ${info.arch}`) : desktop ? 'Desktop' : 'Web'], [t('info.engine'), desktop ? t('info.engineNative') : t('info.engineWeb')],
    [t('info.workspace'), workspace.current()?.name ?? '—'], [t('info.collections'), String(ws().collections.length)], [t('info.requests'), String(c.requests)], [t('info.environments'), String(ws().environments.length)], [t('info.history'), String(ws().history.length)], [t('info.cookies'), String(ws().cookies.length)], [t('info.store'), store.kind]];
}
function countAll() { let requests = 0; for (const c of ws().collections) requests += countItems(c).requests; return { requests }; }

function renderBottom({ keepFocus = false } = {}) {
  const host = root.querySelector('#bottom-panel');
  if (!host) return;
  const tab = settings().bottomTab;
  const focused = document.activeElement;
  const focusKey = keepFocus && focused && host.contains(focused) ? [...Object.keys(focused.dataset)][0] : null;
  const counts = { messages: state.log.length, console: state.console.length, tests: state.lastResult?.tests?.length ?? 0 };
  const tabs = Object.entries(BOTTOM_ICONS).map(([id, glyph]) => `<button class="editor-tab ${tab === id ? 'active' : ''}" data-bottom-tab="${id}">${icon(glyph)}<span>${h(t(`bottom.${id}`))}</span>${counts[id] ? `<span class="badge">${counts[id] > 9999 ? '9k+' : counts[id]}</span>` : ''}</button>`).join('');
  const open = settings().showBottomPanel;
  const tip = t(open ? 'bottom.fold' : 'bottom.unfold');
  const list = host.querySelector('.console-list');
  const atEnd = !list || list.scrollTop + list.clientHeight >= list.scrollHeight - 8;
  const scroll = host.querySelector('.problems-list')?.scrollTop ?? 0;
  host.innerHTML = `<div class="problems-header">${tabs}<span class="grow"></span><button class="icon-button bottom-fold" data-command="bottomPanel" title="${h(tip)}" aria-label="${h(tip)}" aria-expanded="${open}">${icon(open ? 'panelBottomClose' : 'panelBottomOpen')}</button></div><div class="problems-list bottom-${tab}">${bottomPanel.html(tab)}</div>`;
  if (tab === 'console') { const l = host.querySelector('.console-list'); if (l) l.scrollTop = atEnd ? l.scrollHeight : scroll; } else host.querySelector('.problems-list').scrollTop = scroll;
  if (focusKey) { const el = host.querySelector(`[data-${focusKey.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}]`); if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* not text */ } } }
}
let bottomTimer = 0;
function renderBottomSoon() { clearTimeout(bottomTimer); bottomTimer = setTimeout(() => renderBottom(), 100); }

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const s = settings();
  const notice = state.notice;
  const hint = notice?.text ?? t('status.ready');
  const items = [`<span class="status-notice ${notice?.kind ?? 'hint'}" title="${h(hint)}">${icon(notice?.kind === 'error' ? 'error' : notice?.kind === 'success' ? 'check' : 'info')}<span>${h(hint)}</span></span>`];
  const tab = onStart() ? null : activeTab();
  const r = tab?.result?.response;
  if (r) items.push(`<span class="status-item" title="${h(t('status.lastResponse'))}">${icon('globe')}<span>${h(`${r.status} · ${Math.round(r.time ?? 0)} ms`)}</span></span>`);
  const env = workspace.activeEnvironment();
  items.push(`<button class="status-item" data-command="environments" title="${h(t('env.choose'))}">${icon('environment')}<span>${h(env?.name ?? t('env.noEnvironment'))}</span></button>`);
  items.push(`<button class="status-item" data-command="workspaces" title="${h(t('tool.workspaces'))}">${icon('workspace')}<span>${h(workspace.current()?.name ?? '')}</span></button>`);
  items.push(`<button class="status-item" data-command="cookies" title="${h(t('tool.cookies'))}">${icon('cookie')}<span>${ws().cookies.length}</span></button>`);
  const runningMocks = ws().mocks.filter((m) => m.running).length;
  if (runningMocks) items.push(`<button class="status-item ok" data-command="mocks" title="${h(t('mock.running', { n: runningMocks }))}">${icon('mock')}<span>${runningMocks}</span></button>`);
  if (services.captureRunning?.()) items.push(`<button class="status-item warn" data-command="capture">${icon('capture')}<span>${h(t('capture.on'))}</span></button>`);
  if (ws().vaultOpen) items.push(`<button class="status-item" data-command="vault">${icon('vault')}<span>${h(t('vault.unlocked'))}</span></button>`);
  if (s.proxyMode && s.proxyMode !== 'none') items.push(`<button class="status-item" data-command="proxy">${icon('proxy')}<span>${h(t(`proxy.mode.${s.proxyMode}`))}</span></button>`);
  items.push(`<button class="status-item" data-command="console" title="${h(t('bottom.console'))}">${icon('console')}<span>${h(t('bottom.console'))}</span></button>`);
  items.push(`<span class="status-item">${icon('palette')}<span>${h(themeName(s.theme, getLanguage()))}</span></span>`);
  items.push(`<button class="status-item" data-command="language">${icon(getLanguage() === 'ko' ? 'flagKr' : 'flagUk')}<span>${h(t('status.uiLanguage'))}</span></button>`);
  if (s.statusClock) items.push(`<span class="status-item clock">${icon('clock')}<span id="status-clock">${h(new Date().toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }))}</span></span>`);
  bar.innerHTML = items.join('');
}

function renderAll() {
  const s = settings();
  root.classList.toggle('no-status', !s.showStatusBar);
  root.classList.toggle('no-left', !s.showLeftPanel);
  root.classList.toggle('no-right', !s.showRightPanel);
  root.classList.toggle('on-start', onStart());
  // the welcome window (offers the tutorial) belongs to the start page: it closes as soon as the start page goes
  if (!onStart() && popups.isOpen('welcome')) popups.close('welcome');
  root.classList.toggle('no-bottom', !s.showBottomPanel);
  root.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
  root.style.setProperty('--left-width', `${s.leftWidth}px`);
  root.style.setProperty('--right-width', `${s.rightWidth}px`);
  renderMenubar();
  if (toolbarLanguage !== getLanguage()) renderToolbar(); else renderToolbarState();
  const startHost = root.querySelector('#start-page');
  startHost.hidden = !onStart();
  root.querySelector('#workspace').hidden = onStart();
  if (!onStart()) { renderTabsBar(); renderLeft(); renderRight(); const a = activeTab(); if (a) { mountTab(a); for (const x of state.tabs) if (x.pane) x.pane.hidden = x.id !== a.id; } }
  renderBottom();
  renderStatus();
  if (onStart()) renderStartPage(); else { startCards?.destroy(); startCards = null; startBackground?.destroy(); startBackground = null; startHost.innerHTML = ''; }
  updateBackgroundState();
}

// ───────────────────────── start page and background

let startCards = null;
let startBackground = null;
function renderStartPage() {
  const host = root.querySelector('#start-page');
  if (!host || host.hidden) return;
  const scrollTop = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml({ state, settings, version: () => state.info?.version ?? VERSION, desktop, workspace, samples: SAMPLE_COLLECTIONS });
  startCards = startBoard(host.querySelector('.start-board'), { saved: settings().startLayout, reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches), onSave: (layout) => { state.settings.startLayout = layout; storeSettings(globalThis.localStorage, state.settings); } });
  host.querySelector('.start-scroll').scrollTop = scrollTop;
  for (const holder of host.querySelectorAll('.start-speed')) syncSliderSteps(holder);
  const canvas = host.querySelector('.start-bg');
  const carry = startBackground ? { time: startBackground.time, kind: startBackground.kind } : null;
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => animationPace(settings().animationSpeed), kind: settings().animation, vivid: true });
  if (carry && carry.kind === startBackground.kind) startBackground.time = carry.time;
  if (settings().backgroundKind === 'animated') startBackground.start(); else startBackground.draw();
  canvas.classList.toggle('static', settings().backgroundKind !== 'animated');
  host.querySelector('.start-scroll').style.setProperty('--start-image', state.backgroundUrl && settings().backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none');
  host.classList.toggle('with-image', Boolean(state.backgroundUrl) && settings().backgroundKind === 'image');
}

function syncSliderSteps(holder) {
  const input = holder?.querySelector('input[type="range"]');
  if (!input) return;
  for (const button of holder.querySelectorAll('[data-slider-step]')) button.disabled = Number(button.dataset.sliderStep) < 0 ? Number(input.value) <= Number(input.min) : Number(input.value) >= Number(input.max);
}

function showStartPage(show = true) { state.showStart = Boolean(show); renderAll(); }
function toggleStart() { return showStartPage(!onStart()); }

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'new-request': return newRequestTab('http');
    case 'new-kind': return run(value);
    case 'import': return openTool('import');
    case 'new-collection': return newCollectionCmd();
    case 'new-environment': return newEnvironmentCmd();
    case 'workspaces': return openTool('workspaces');
    case 'workspace-open': return services.switchWorkspace(value);
    case 'tool': return run(value);
    case 'sample': return services.addSample(value);
    case 'open-history': return openHistory(value);
    case 'open-collection': state.showStart = false; renderAll(); return openCollection(value);
    case 'clear-history': return run('clearHistory');
    case 'arrange': return startCards?.arrange();
    case 'start-settings': return popups.open('settings', { tab: 'start' });
    case 'settings': return run('settings');
    case 'continue': return state.tabs.length ? showStartPage(false) : newRequestTab('http');
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'help-menu': return showMenu(menuItems(MENUS.help), anchorBelow(target), 'help');
    case 'tutorial': return startTutorial();
    case 'guide': return openDocWindow('guide');
    case 'tutorial-doc': return openDocWindow('tutorial');
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': return shuffleBackground();
    case 'background-image': return chooseBackground();
    default: return undefined;
  }
}

function backgroundColors() { const theme = resolveTheme(settings().theme, prefersDark(), settings().customTheme); return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' }; }
function updateBackgroundState() {
  const s = settings();
  startBackground?.setKind(s.animation);
  if (onStart() && startBackground) { if (s.backgroundKind === 'animated') startBackground.start(); else { startBackground.stop(); startBackground.draw(); } } else startBackground?.stop();
}
let startBackgroundChangedAt = Date.now();
function randomAnimation(current) { const others = ANIMATIONS.filter((k) => k !== current); return others[Math.floor(Math.random() * others.length)]; }
function tickStartBackground() {
  const s = settings();
  const showing = onStart() && s.backgroundKind === 'animated' && s.animationInterval > 0 && !document.hidden && !tutorial?.state().active;
  if (!showing) { startBackgroundChangedAt = Date.now(); return; }
  if (Date.now() - startBackgroundChangedAt >= s.animationInterval * 1000) { startBackgroundChangedAt = Date.now(); updateSettings({ animation: randomAnimation(s.animation) }, { quiet: true }); startBackground?.setKind(settings().animation); }
}
function shuffleBackground() { const next = startBackground?.shuffle() ?? randomAnimation(settings().animation); updateSettings({ animation: next, backgroundKind: 'animated' }); notify('info', t('notice.animation', { name: t(`animation.${next}`) })); }
async function loadBackground() { try { state.backgroundUrl = await native.backgroundUrl(settings()); } catch (error) { state.backgroundUrl = null; showError('error.background', error); } if (onStart()) renderStartPage(); }
async function chooseBackground() {
  try {
    if (desktop) { const path = await native.chooseImage(settings().lastDirectory); if (path) { const stored = await withProgress('progress.background', path.split(/[\\/]/).pop(), (op) => native.importBackground(path, op)); updateSettings({ backgroundImage: stored, backgroundName: path.split(/[\\/]/).pop(), backgroundKind: 'image' }); await loadBackground(); } }
    else { const [file] = await native.pickWithInput('image/*'); if (file) { await native.storeWebBackground(file); updateSettings({ backgroundImage: `web:${file.name}:${Date.now()}`, backgroundName: file.name, backgroundKind: 'image' }); await loadBackground(); } }
  } catch (error) { showError('error.background', error); }
}
async function removeBackground() { await native.clearBackground(); state.backgroundUrl = null; updateSettings({ backgroundImage: null, backgroundName: '', backgroundKind: settings().backgroundKind === 'image' ? 'animated' : 'none' }); }

// ───────────────────────── settings, theme

function updateSettings(patch, { quiet = false } = {}) {
  const previous = state.settings;
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  if (quiet) return;
  applySettings(previous);
}

function applySettings(previous = {}) {
  const s = settings();
  const theme = resolveTheme(s.theme, prefersDark(), s.customTheme);
  applyTheme(theme);
  applyFont(s);
  applyEditorFont(s);
  applyPalette(s.syntaxPalette, theme.dark);
  native.setWindowTheme(theme.dark);
  const languageChanged = s.language !== getLanguage();
  if (languageChanged) {
    setLanguage(s.language);
    native.setBackendLanguage(s.language);
    if (previous.language) notify('info', t('notice.language'));
    toolbarLanguage = null;
    const r = root.querySelector('#right-panel');
    if (r) r.innerHTML = '';
    for (const tab of state.tabs) if (tab.view) remountTab(tab);
  }
  if (s.backgroundImage !== previous.backgroundImage) loadBackground();
  if (s.theme !== previous.theme && previous.theme) notify('info', t('notice.theme', { name: themeName(s.theme, getLanguage()) }));
  renderMenubar();
  if (toolbarLanguage !== getLanguage()) renderToolbar(); else renderToolbarState();
  root.classList.toggle('no-status', !s.showStatusBar);
  root.classList.toggle('no-left', !s.showLeftPanel);
  root.classList.toggle('no-right', !s.showRightPanel);
  root.classList.toggle('no-bottom', !s.showBottomPanel);
  root.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
  root.style.setProperty('--left-width', `${s.leftWidth}px`);
  root.style.setProperty('--right-width', `${s.rightWidth}px`);
  if (languageChanged || onStart() !== Boolean(root.classList.contains('on-start'))) renderAll();
  else { if (!onStart()) { renderLeft(); renderRight(); renderTabsBar(); } else renderStartPage(); renderBottom(); renderStatus(); updateBackgroundState(); }
  updateMinimumWidth();
  services.settingsChanged?.(previous);
}

async function openThemePicker(anchor) {
  const element = root.querySelector('.split-button [data-command="themeMenu"]')?.closest('.split-button') ?? root.querySelector('[data-command="themeMenu"]');
  const current = settings().theme;
  const handlers = {};
  const item = (theme, glyph = null) => { const id = `custom:theme:${theme.id ?? theme}`; handlers[id] = () => updateSettings({ theme: theme.id ?? theme }); return { id, label: themeName(theme.id ?? theme, getLanguage()), icon: glyph ?? 'palette', swatch: theme.swatch ?? null, checked: current === (theme.id ?? theme) }; };
  handlers['custom:theme-edit'] = () => popups.open('settings', { tab: 'appearance', themeGroup: 'custom' });
  handlers['custom:theme-random'] = () => updateSettings({ theme: randomThemeId(current) });
  const items = [
    { columns: [[item(customTheme(settings().customTheme), 'palette')], [{ id: 'custom:theme-edit', label: t('theme.customSettings'), icon: 'gear' }]], row: true }, { separator: true },
    { columns: [DARK_THEMES.map((x) => item(x)), LIGHT_THEMES.map((x) => item(x))], heads: [t('theme.darkGroup', { count: DARK_THEMES.length }), t('theme.lightGroup', { count: LIGHT_THEMES.length })], headIcons: ['moon', 'sun'] },
    { separator: true }, { id: 'custom:theme-random', label: t('action.themeRandom'), icon: 'dice' },
  ];
  await showMenu(items, anchor ?? anchorBelow(element), 'theme', { handlers, header: { icon: 'palette', title: t('action.themeChoose') } });
}

// ───────────────────────── progress, confirmation, clipboard, forms

const progressJobs = [];
let progressSeq = 0;
async function withProgress(titleKey, name, task, { delay = 250, cancellable = false } = {}) {
  const op = `op-${Date.now().toString(36)}-${(progressSeq += 1)}`;
  let shown = false;
  let last = null;
  const signal = { cancelled: false };
  const job = { op, reopen: null };
  const show = (wait = 0) => { shown = true; popups.open('progress', { title: t(titleKey), name, op, last, cancellable, delay: wait }, { delay: wait }).then((r) => { if (r?.cancel) signal.cancelled = true; }); };
  job.reopen = () => show(0);
  progressJobs.push(job);
  let timer = null;
  if (desktop && !popups.useFrames) show(delay); else timer = setTimeout(() => show(0), delay);
  popups.actions.set(`cancel:${op}`, () => { signal.cancelled = true; });
  const onProgress = (progress) => { if (progress.op !== op) return; last = progress; if (shown) popups.post('progress', { type: 'progress', ...progress }); };
  const unlisten = await native.listen('io-progress', onProgress);
  try {
    return await task(op, (progress) => { last = { op, done: Math.round((progress.fraction ?? 0) * 1000), total: 1000, text: progress.text ?? '' }; if (shown) popups.post('progress', { type: 'progress', ...last }); }, signal);
  } finally {
    clearTimeout(timer);
    unlisten();
    popups.actions.delete(`cancel:${op}`);
    progressJobs.splice(progressJobs.indexOf(job), 1);
    if (shown || (desktop && !popups.useFrames)) {
      popups.post('progress', { type: 'done' });
      const outer = progressJobs.at(-1);
      setTimeout(() => { if (progressJobs.at(-1) !== outer) return; if (outer) outer.reopen(); else popups.hide('progress'); }, shown ? 400 : 0);
    }
  }
}

async function ask(params) { const result = await popups.open('confirm', params); return result?.choice ?? 'cancel'; }
async function askForm(params) { const r = await popups.open('form', params); return r?.values ?? null; }
async function requestExit() { if (desktop) return appWindow.close(); return undefined; }
async function confirmExit() {
  const dirty = state.tabs.filter((x) => x.dirty);
  saveSession();
  if (!dirty.length) { await workspace.flush(); return true; }
  const choice = await ask({ kind: 'exit', icon: 'save', title: t('confirm.exitTitle'), message: t('confirm.exitUnsaved', { n: dirty.length, names: dirty.map((x) => tabTitle(x)).join(', ') }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'discard', label: t('confirm.exitKeep'), icon: 'exit' }, { id: 'save', label: t('action.saveAll'), icon: 'saveAll', primary: true }] });
  if (choice === 'save') { const ok = await saveAll(); await workspace.flush(); return ok; }
  if (choice === 'discard') { await workspace.flush(); return true; }
  return false;
}

async function copyText(value) {
  try { await native.clipboardWrite(String(value ?? '')); } catch { notify('warning', t('notice.clipboardRefused')); return; }
  notify('success', t('notice.copiedText'));
}

/** A file for a form-data part or a binary body: a path (desktop) or a stored browser file (web). */
async function chooseBodyFile({ multiple = false } = {}) {
  if (desktop) {
    const paths = await native.chooseAnyFiles(settings().lastDirectory, multiple);
    if (!paths?.length) return null;
    updateSettings({ lastDirectory: paths[0].replace(/[\\/][^\\/]*$/, '') }, { quiet: true });
    return multiple ? paths : paths[0];
  }
  const files = await native.pickWithInput('', multiple);
  if (!files?.length) return null;
  const srcs = [];
  for (const f of files) srcs.push(await storeWebFile(f));
  return multiple ? srcs : srcs[0];
}

// ───────────────────────── menus (popup windows)

const screenOffset = { x: 0, y: 0, measured: false };
function estimateOffset() { if (screenOffset.measured) return; const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2); screenOffset.x = window.screenX + border; screenOffset.y = window.screenY + Math.max(0, window.outerHeight - window.innerHeight - border); }
window.addEventListener('pointermove', (event) => { if (!event.isTrusted) return; screenOffset.x = event.screenX - event.clientX; screenOffset.y = event.screenY - event.clientY; screenOffset.measured = true; }, { passive: true });
function toScreen(x, y) { if (popups.useFrames) return { x: window.screenX + x, y: window.screenY + y }; estimateOffset(); return { x: screenOffset.x + x, y: screenOffset.y + y }; }
function anchorBelow(element) { const rect = element.getBoundingClientRect(); const point = toScreen(rect.left, rect.bottom + 2); return { ...point, flipY: toScreen(rect.left, rect.top - 2).y }; }
const anchorAt = (event) => { const point = toScreen(event.clientX, event.clientY); return { x: point.x + 1, y: point.y + 1, flipY: point.y }; };

function menuItems(ids) {
  return ids.filter((id) => id === '-' || typeof id === 'object' || (commands[id] && !commands[id].hidden)).map((id) => (id === '-' ? { separator: true } : typeof id === 'object' ? {
    id: `submenu:${id.sub}`, label: t(`submenu.${id.sub}`), icon: SUBMENUS[id.sub].icon, submenu: true,
    disabled: !SUBMENUS[id.sub].items.some((item) => item !== '-' && (typeof item === 'object' || commandEnabled(item))),
  } : { id, label: labelOf(id), icon: commands[id].icon, shortcut: commands[id].key ? keyLabel(commands[id].key) : '', disabled: !commandEnabled(id), checked: commands[id].checked?.() }));
}

function withChildren(items, depth = 0) {
  return items.map((item) => {
    if (!item.submenu || depth > 3) return item;
    if (item.children) return { ...item, children: withChildren(item.children, depth + 1) };
    const key = item.id.slice('submenu:'.length);
    return SUBMENUS[key] ? { ...item, children: withChildren(menuItems(SUBMENUS[key].items), depth + 1) } : item;
  });
}

async function showMenu(items, anchor, name = 'context', context = {}) {
  state.openMenu = name;
  renderMenubar();
  const header = context.header ?? (MENUS[name] ? { icon: MENU_ICONS[name], title: t(`menu.${name}`) } : { icon: 'send', title: APP_NAME });
  const result = await popups.open('menu', { items: withChildren(items), name, header }, { anchor });
  if (state.openMenu === name) { state.openMenu = null; state.lastMenuClose = { name, at: Date.now() }; renderMenubar(); }
  const id = result?.id;
  if (!id) return undefined;
  if (id.startsWith('submenu:')) {
    const key = id.slice('submenu:'.length);
    if (!SUBMENUS[key]) return undefined;
    const at = result.at ?? anchor;
    return showMenu(menuItems(SUBMENUS[key].items), { x: at.x, y: at.y, flipY: at.flipY ?? at.y }, name, { ...context, header: { icon: SUBMENUS[key].icon, title: t(`submenu.${key}`) } });
  }
  await popups.whenHidden('menu');
  if (id.startsWith('custom:')) return context.handlers?.[id]?.();
  return run(id, context);
}

function openMenubarMenu(name) { const el = root.querySelector(`[data-menu="${name}"]`); if (el) showMenu(menuItems(MENUS[name]), anchorBelow(el), name); }

function sidebarMenu(el, event) {
  const anchor = event ? anchorAt(event) : anchorBelow(el);
  const d = el.dataset;
  const handlers = {};
  const items = [];
  const add = (id, label, glyph, fn, opts = {}) => { handlers[`custom:${id}`] = fn; items.push({ id: `custom:${id}`, label, icon: glyph, ...opts }); };
  const sep = () => items.push({ separator: true });
  const colId = d.col;
  const nodeId = d.nodeMenu ?? d.node;
  if (d.exampleMenu || d.example) {
    const exId = d.exampleMenu ?? d.example;
    add('open', t('common.open'), 'example', () => openExample(colId, nodeId, exId));
    add('del', t('common.delete'), 'trash', () => { const hit = workspace.locate(nodeId); if (hit) { hit.item.response = hit.item.response.filter((x) => x.id !== exId); workspace.changed('collections', hit.collection.info._postman_id); } });
    return showMenu(items, anchor, 'context', { handlers, header: { icon: 'example', title: t('example.title') } });
  }
  if (nodeId && (d.kind || d.nodeMenu)) {
    const hit = colId === nodeId ? null : workspace.locate(nodeId);
    const realCol = hit?.collection.info._postman_id ?? nodeId;
    const kind = colId === nodeId || !hit ? 'collection' : isFolder(hit.item) ? 'folder' : 'request';
    const nodeName = kind === 'collection' ? workspace.collection(realCol)?.info.name : hit.item.name;
    if (kind !== 'request') {
      add('addRequest', t('col.addRequest'), 'newRequest', () => addRequestTo(realCol, kind === 'folder' ? nodeId : null));
      add('addFolder', t('col.addFolder'), 'folderNew', () => addFolderTo(realCol, kind === 'folder' ? nodeId : null));
      add('addOther', t('col.addOther'), 'plus', async () => { const p = await openSuggest({ placeholder: t('col.addOther'), icon: 'plus', items: () => ['graphql', 'websocket', 'socketio', 'sse', 'mqtt', 'grpc'].map((x) => ({ id: x, label: t(`new.${x}`), icon: x })) }); if (p) addRequestTo(realCol, kind === 'folder' ? nodeId : null, p.id); });
      sep();
      add('run', t('col.run'), 'run', () => services.openRunner({ collectionId: realCol, folderId: kind === 'folder' ? nodeId : null }));
      if (kind === 'collection') {
        add('docs', t('docs.view'), 'docs', () => services.openDocs(realCol));
        add('mock', t('mock.newFor'), 'mock', () => services.newMock(realCol));
        add('monitor', t('monitor.newFor'), 'monitor', () => services.newMonitor(realCol));
        add('export', t('action.export'), 'exportFile', () => openTool('export', { collectionId: realCol }));
        add('fork', t('col.fork'), 'fork', () => services.forkCollection(realCol));
        const fav = (settings().favoriteCollections ?? []).includes(realCol);
        add('fav', t(fav ? 'col.unfavorite' : 'col.favorite'), 'star', () => updateSettings({ favoriteCollections: fav ? settings().favoriteCollections.filter((x) => x !== realCol) : [...(settings().favoriteCollections ?? []), realCol] }));
        add('sort', t('col.sort'), 'sort', () => { sortItems(workspace.collection(realCol)); workspace.changed('collections', realCol); });
      }
      sep();
    } else {
      add('open', t('common.openTab'), 'newTab', () => { const tb = openItem(realCol, nodeId, { preview: false }); if (tb) tb.preview = false; });
      add('send', t('rq.send'), 'send', async () => { const tb = openItem(realCol, nodeId, { preview: false }); if (tb) { await new Promise((r) => setTimeout(r, 30)); send(tb); } });
      add('curl', t('rq.copyCurl'), 'curl', () => services.copyAs({ draft: hit.item, ref: { collectionId: realCol, itemId: nodeId } }, 'curl'));
      sep();
    }
    add('rename', t('action.rename'), 'rename', () => renameNode(realCol, nodeId), { shortcut: 'Ctrl+E' });
    add('dup', t('action.duplicate'), 'duplicate', () => duplicateNode(realCol, nodeId), { shortcut: 'Ctrl+D' });
    add('copy', t('action.copy'), 'copy', () => { state.clipboard = { kind, value: structuredClone(kind === 'collection' ? workspace.collection(realCol) : hit.item) }; notify('success', t('notice.copiedItem', { name: nodeName })); });
    if (kind !== 'request') add('paste', t('action.paste'), 'paste', () => services.pasteInto(realCol, kind === 'folder' ? nodeId : null), { disabled: !state.clipboard || state.clipboard.kind === 'collection' });
    add('del', t('common.delete'), 'trash', () => deleteNode(realCol, nodeId));
    return showMenu(items, anchor, 'context', { handlers, header: { icon: kind === 'collection' ? 'collection' : kind === 'folder' ? 'folder' : 'newRequest', title: nodeName } });
  }
  const envId = d.envMenu ?? d.openEnv;
  if (envId) {
    if (envId === 'globals') { add('open', t('common.open'), 'globals', () => openEnvironment('globals')); add('export', t('action.export'), 'exportFile', () => openTool('export', { environmentId: 'globals' })); return showMenu(items, anchor, 'context', { handlers, header: { icon: 'globals', title: t('env.globals') } }); }
    const env = workspace.environment(envId);
    add('activate', t(ws().meta.activeEnvironment === envId ? 'env.deactivate' : 'env.activate'), 'checkCircle', () => workspace.setActiveEnvironment(ws().meta.activeEnvironment === envId ? null : envId));
    add('open', t('common.open'), 'environment', () => openEnvironment(envId));
    add('rename', t('action.rename'), 'rename', async () => { const n = await promptText({ title: t('env.rename'), value: env.name, glyph: 'rename' }); if (n) { env.name = n; workspace.changed('environments'); renderTabsBar(); } });
    add('dup', t('action.duplicate'), 'duplicate', () => { const copy = structuredClone(env); copy.id = newEnvironment().id; copy.name = `${env.name} ${t('save.copySuffix')}`; workspace.addEnvironment(copy); });
    add('export', t('action.export'), 'exportFile', () => openTool('export', { environmentId: envId }));
    add('del', t('common.delete'), 'trash', async () => { if (await ask({ kind: 'delete', icon: 'trash', title: t('confirm.deleteTitle'), message: t('confirm.deleteItem', { name: env.name }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'delete', label: t('common.delete'), icon: 'trash', danger: true, primary: true }] }) === 'delete') { for (const tb of state.tabs.filter((x) => x.ref?.envId === envId)) closeTab(tb, { force: true }); workspace.removeEnvironment(envId); } });
    return showMenu(items, anchor, 'context', { handlers, header: { icon: 'environment', title: env?.name } });
  }
  const histId = d.historyMenu ?? d.history;
  if (histId) {
    const entry = ws().history.find((x) => x.id === histId);
    add('open', t('common.open'), 'history', () => openHistory(histId));
    add('save', t('history.saveTo'), 'save', () => { const tb = openHistory(histId); if (tb) saveTab(tb, { as: true }); });
    add('curl', t('rq.copyCurl'), 'curl', () => services.copyAs({ draft: entry.item, ref: {} }, 'curl'));
    add('del', t('common.delete'), 'trash', () => { ws().history = ws().history.filter((x) => x.id !== histId); workspace.changed('history'); });
    return showMenu(items, anchor, 'context', { handlers, header: { icon: 'history', title: entry?.url } });
  }
  for (const kind of ['api', 'mock', 'monitor', 'flow', 'capture']) {
    const id = d[`${kind}Menu`] ?? d[`open${kind[0].toUpperCase()}${kind.slice(1)}`];
    if (!id) continue;
    const list = ws()[`${kind}s`];
    const entry = list.find((x) => x.id === id);
    add('open', t('common.open'), kind, () => openSimple(kind, id));
    add('rename', t('action.rename'), 'rename', async () => { const n = await promptText({ title: t('action.rename'), value: entry.name, glyph: 'rename' }); if (n) { entry.name = n; workspace.changed(`${kind}s`); renderTabsBar(); } });
    add('del', t('common.delete'), 'trash', () => services.deleteSimple(kind, id));
    return showMenu(items, anchor, 'context', { handlers, header: { icon: kind, title: entry?.name } });
  }
  return undefined;
}

function sortCollectionsMenu(el) {
  const handlers = {
    'custom:name': () => { ws().collections.sort((a, b) => a.info.name.localeCompare(b.info.name)); workspace.changed('meta'); renderLeft(); },
    'custom:recent': () => { ws().collections.sort((a, b) => (b.mypm?.updatedAt ?? 0) - (a.mypm?.updatedAt ?? 0)); workspace.changed('meta'); renderLeft(); },
    'custom:collapse': () => { updateSettings({ sidebarOpen: [] }, { quiet: true }); renderLeft(); },
  };
  return showMenu([{ id: 'custom:name', label: t('sidebar.sortName'), icon: 'sort' }, { id: 'custom:recent', label: t('sidebar.sortRecent'), icon: 'recent' }, { separator: true }, { id: 'custom:collapse', label: t('sidebar.collapseAll'), icon: 'collapseAll' }], anchorBelow(el), 'context', { handlers, header: { icon: 'sort', title: t('sidebar.sort') } });
}

function tabMenu(event, tabId) {
  const tab = state.tabs.find((x) => x.id === tabId);
  if (!tab) return undefined;
  const handlers = {
    'custom:close': () => closeTab(tab),
    'custom:others': () => closeAllTabs({ except: tab }),
    'custom:right': async () => { const i = state.tabs.indexOf(tab); for (const x of state.tabs.slice(i + 1)) if (!(await closeTab(x))) break; },
    'custom:dup': () => newRequestTab(protocolOf(tab.draft), { draft: cloneFresh(tab.draft), dirty: true }),
    'custom:pin': () => { tab.preview = false; renderTabsBar(); },
    'custom:reveal': () => { if (tab.ref?.collectionId) { expand(tab.ref.collectionId, ...(chainOf(workspace.collection(tab.ref.collectionId), tab.ref.itemId) ?? []).slice(1).map((n) => n.id)); updateSettings({ sidebarSection: 'collections', showLeftPanel: true }); } },
  };
  return showMenu([
    { id: 'custom:close', label: t('action.close'), icon: 'closeTab' }, { id: 'custom:others', label: t('tab.closeOthers'), icon: 'closeAll' }, { id: 'custom:right', label: t('tab.closeRight'), icon: 'closeAll' }, { separator: true },
    ...menuItems(['save', 'saveAs']), { id: 'custom:dup', label: t('tab.duplicate'), icon: 'duplicate', disabled: !tab.draft },
    ...(tab.preview ? [{ id: 'custom:pin', label: t('tab.keep'), icon: 'pin' }] : []),
    { id: 'custom:reveal', label: t('tab.reveal'), icon: 'locate', disabled: !tab.ref?.collectionId },
  ], anchorAt(event), 'context', { handlers, header: { icon: 'file', title: tabTitle(tab) } });
}

function textContextMenu(element, event) {
  const handlers = {
    'custom:cut': () => { element.focus(); document.execCommand('cut'); }, 'custom:copy': () => { element.focus(); document.execCommand('copy'); },
    'custom:paste': async () => { element.focus(); const value = await native.clipboardRead().catch(() => ''); document.execCommand('insertText', false, value ?? ''); },
    'custom:selectAll': () => { element.focus(); element.select?.(); },
  };
  const hasSel = element.selectionStart !== element.selectionEnd;
  return showMenu([{ id: 'custom:cut', label: t('action.cut'), icon: 'cut', disabled: !hasSel }, { id: 'custom:copy', label: t('action.copy'), icon: 'copy', disabled: !hasSel }, { id: 'custom:paste', label: t('action.paste'), icon: 'paste' }, { separator: true }, { id: 'custom:selectAll', label: t('action.selectText'), icon: 'selectAll' }], anchorAt(event), 'context', { handlers, header: { icon: 'edit', title: t('menu.edit') } });
}

// ───────────────────────── documents (help windows)

async function openDocWindow(kind) {
  const info = DOC_KINDS[kind];
  if (!info) return undefined;
  popups.hideMenu();
  const url = `${location.pathname}?viewer=${kind}&lang=${getLanguage() === 'en' ? 'en' : 'ko'}`;
  if (popups.inline) {
    const key = docLabel(kind);
    let frame = popups.frames.get(key);
    if (!frame) { frame = document.createElement('div'); frame.className = `web-popup web-popup-doc web-popup-${key}`; frame.dataset.kind = key; frame.innerHTML = `<iframe title="${h(key)}" src="${h(url)}"></iframe>`; document.body.append(frame); popups.frames.set(key, frame); }
    return frame;
  }
  if (!desktop) { globalThis.open(url, `mypm-${docLabel(kind)}`)?.focus?.(); return undefined; }
  const dark = resolveTheme(settings().theme, prefersDark(), settings().customTheme).dark;
  try { await native.invoke('open_doc_window', { kind, title: docWindowTitle(t(info.title)), width: info.width, height: info.height, dark }); } catch (error) { showError('error.docWindow', error); }
  return undefined;
}
function closeDocFrames() { for (const kind of Object.keys(DOC_KINDS)) if (popups.frames.has(docLabel(kind))) popups.close(docLabel(kind)); }

let printJobHtml = null;
let printJobName = '';
let printing = false;
async function printHtml(html, name) { printJobHtml = html; printJobName = name; await popups.open('print', { title: name }); }
async function printHelpDoc({ doc, lang }) {
  try {
    const url = docUrl(DOC_KINDS[doc] ? doc : 'guide', lang === 'en' ? 'en' : 'ko');
    if (!url) return;
    const absolute = new URL(url, location.href).href;
    const page = await (await fetch(absolute)).text();
    await printHtml(printableHelpPage(page, absolute), (/<title>([^<]*)<\/title>/i.exec(page)?.[1] ?? docLabel?.(doc) ?? doc).trim());
  } catch (error) { showError('error.print', error); }
}
async function sendPrintContent() {
  const printers = await native.listPrinters().catch(() => ({ printers: [], defaultPrinter: '', filePrinters: [] }));
  popups.post('print', { type: 'print-content', html: printJobHtml ?? '<p></p>', printers });
}
/** The print window's buttons: "Print" goes straight to the chosen printer (no second dialog). */
async function runPrint(job) {
  if (printing) return;
  printing = true;
  try {
    const body = printJobHtml ?? '<p></p>';
    const html = body.includes('</head>') ? body.replace('</head>', `${job.css ?? ''}</head>`) : `${job.css ?? ''}${body}`;
    const printers = await native.listPrinters().catch(() => ({ printers: [], defaultPrinter: '', filePrinters: [] }));
    let mode = job.mode ?? 'direct';
    if (!desktop) mode = 'dialog';
    else if (mode === 'direct' && (!printers.printers.length || !job.printer)) mode = 'dialog';
    else if (mode === 'direct' && ((printers.filePrinters ?? []).includes(job.printer) || /pdf|xps/i.test(job.printer))) mode = 'pdf';
    if (mode === 'pdf') {
      const path = await native.chooseSavePath(`${String(printJobName || 'document').replace(/[\\/:*?"<>|]+/g, '_')}.pdf`, ['pdf']);
      if (!path) { popups.post('print', { type: 'print-done', ok: false, error: t('common.cancel'), keep: true }); return; }
      await printToPdfFile({ html, path, widthMm: job.widthMm, heightMm: job.heightMm });
      notify('success', t('notice.exported', { name: path.split(/[\\/]/).pop() }));
    } else if (mode === 'dialog') await printDocument({ html });
    else { await printDirect({ html, printer: job.printer, copies: job.copies, widthMm: job.widthMm, heightMm: job.heightMm, pageRanges: job.pageRanges }); notify('success', t('print.sent', { printer: job.printer })); }
    popups.post('print', { type: 'print-done', ok: true });
  } catch (error) {
    popups.post('print', { type: 'print-done', ok: false, error: native.errorText(error), keep: true });
    showError('error.print', error);
  } finally { printing = false; }
}

// ───────────────────────── drag & drop (files from the system: import)

function setDropActive(active) { if (state.dropActive === active) return; state.dropActive = active; root.classList.toggle('drop-active', active); }

// ───────────────────────── events

function bindShellEvents() {
  root.querySelectorAll('[data-split="left"], [data-split="right"]').forEach((splitter) => splitter.addEventListener('pointerdown', (event) => {
    const side = splitter.dataset.split;
    if ((side === 'left' && !settings().showLeftPanel) || (side === 'right' && !settings().showRightPanel)) return;
    event.preventDefault();
    const key = side === 'left' ? 'leftWidth' : 'rightWidth';
    const startWidth = settings()[key];
    pointerDrag(event, {
      cursor: 'col-resize',
      move: (dx) => { const width = Math.max(side === 'left' ? PANEL_MIN.left : PANEL_MIN.right, Math.min(900, startWidth + (side === 'left' ? dx : -dx))); root.style.setProperty(side === 'left' ? '--left-width' : '--right-width', `${width}px`); state.settings[key] = width; },
      end: (e, moved) => { if (moved) { updateSettings({ [key]: settings()[key] }, { quiet: true }); fitToolbar(); } },
    });
  }));
  root.querySelector('[data-split="bottom"]')?.addEventListener('pointerdown', (event) => {
    if (!settings().showBottomPanel) return;
    event.preventDefault();
    const startH = settings().bottomHeight;
    pointerDrag(event, { cursor: 'row-resize', move: (dx, dy) => { const hgt = Math.max(PANEL_MIN.bottom, Math.min(window.innerHeight * 0.6, startH - dy)); root.style.setProperty('--bottom-height', `${hgt}px`); state.settings.bottomHeight = Math.round(hgt); }, end: (e, moved) => { if (moved) updateSettings({ bottomHeight: settings().bottomHeight }, { quiet: true }); } });
  });
  root.querySelector('#menubar')?.addEventListener('mousedown', (event) => {
    if (!desktop || event.button !== 0 || !event.target.closest?.('[data-window-drag]')) return;
    event.preventDefault();
    if (event.detail === 2) appWindow?.toggleMaximize().catch(() => {}); else native.invoke('window_drag', {}).catch(() => {});
  });
  root.querySelector('[data-resize-grip]')?.addEventListener('pointerdown', (event) => { if (event.button !== 0) return; event.preventDefault(); native.invoke('window_drag', { edge: 'SouthEast' }).catch(() => appWindow?.startResizeDragging('SouthEast').catch(() => {})); });
  const list = root.querySelector('.ws-tab-list');
  let dragId = null;
  list.addEventListener('dragstart', (e) => { const el = e.target.closest('.ws-tab'); dragId = el?.dataset.tab ?? null; e.dataTransfer?.setData('text/x-mypm-tab', dragId ?? ''); });
  list.addEventListener('dragover', (e) => { if (dragId) e.preventDefault(); });
  list.addEventListener('drop', (e) => {
    const el = e.target.closest('.ws-tab');
    if (!dragId || !el || el.dataset.tab === dragId) return;
    e.preventDefault();
    const from = state.tabs.findIndex((x) => x.id === dragId);
    const to = state.tabs.findIndex((x) => x.id === el.dataset.tab);
    const [moved] = state.tabs.splice(from, 1);
    state.tabs.splice(to, 0, moved);
    dragId = null;
    renderTabsBar();
  });
  const left = root.querySelector('#left-panel');
  left.addEventListener('dragstart', (e) => sidebar.dragstart(e));
  left.addEventListener('dragover', (e) => sidebar.dragover(e));
  left.addEventListener('drop', (e) => sidebar.drop(e));
  left.addEventListener('dragend', () => sidebar.dragend());
}

function bindEvents() {
  root.addEventListener('click', async (event) => {
    const target = event.target;
    const menu = target.closest('[data-menu]');
    if (menu) { const name = menu.dataset.menu; if (state.lastMenuClose.name === name && Date.now() - state.lastMenuClose.at < 300) return undefined; return openMenubarMenu(name); }
    if (target.closest('[data-home]')) return toggleStart();
    const start = target.closest('[data-start]');
    if (start && !start.disabled) return onStartAction(start);
    if (target.closest('[data-toolbar-more]')) return showToolbarMore(target.closest('[data-toolbar-more]'));
    if (target.closest('[data-env-quick]')) return envQuickLook(target.closest('[data-env-quick]'));
    if (target.closest('#right-panel .right-body') && await rightPanel.click(target, activeTab())) return undefined;
    if (target.closest('#bottom-panel .problems-list') && bottomPanel.click(target)) return undefined;
    if (target.closest('#left-panel .left-sidebar') && !target.closest('[data-command]') && sidebar.click(target)) return undefined;
    const command = target.closest('[data-command]');
    if (command && !command.disabled) { const id = command.dataset.command; const anchored = ['themeMenu', 'newMenu'].includes(id); return run(id, { anchor: anchored ? anchorBelow(command.closest('.split-button') ?? command) : undefined }); }
    const windowControl = target.closest('[data-window]');
    if (windowControl) return windowButton(windowControl.dataset.window);
    const leftTab = target.closest('[data-left-tab]');
    if (leftTab) return updateSettings({ showLeftPanel: true, sidebarSection: leftTab.dataset.leftTab });
    const rightTab = target.closest('[data-right-tab]');
    if (rightTab) return showRightTab(rightTab.dataset.rightTab);
    const bottomTab = target.closest('[data-bottom-tab]');
    if (bottomTab) return showBottomTab(bottomTab.dataset.bottomTab);
    const tabStep = target.closest('[data-tab-step]');
    if (tabStep) { const l = root.querySelector('.ws-tab-list'); l.scrollBy({ left: Number(tabStep.dataset.tabStep) * Math.max(160, l.clientWidth * 0.6) }); setTimeout(() => renderTabsBar(), 350); return undefined; }
    const tabClose = target.closest('[data-tab-close]');
    if (tabClose) { event.stopPropagation(); const tab = state.tabs.find((x) => x.id === tabClose.dataset.tabClose); return tab ? closeTab(tab) : undefined; }
    const tabEl = target.closest('.ws-tab');
    if (tabEl) { if (tabEl.dataset.tab !== state.activeId) activateTab(tabEl.dataset.tab); return undefined; }
    const log = target.closest('[data-log]');
    if (log) { const e = state.log[Number(log.dataset.log)]; if (e?.detail) copyText(`${e.text}\n${e.detail}`); return undefined; }
    return undefined;
  });
  root.addEventListener('dblclick', (event) => {
    if (event.target.closest('#left-panel .left-sidebar') && sidebar.dblclick(event.target)) return;
    const tabEl = event.target.closest('.ws-tab');
    if (tabEl) { const tab = state.tabs.find((x) => x.id === tabEl.dataset.tab); if (tab) { tab.preview = false; renderTabsBar(); } return; }
    if (event.target.closest('.ws-tabs') && !event.target.closest('.ws-tab, button, select')) newRequestTab('http');
  });
  root.addEventListener('auxclick', (event) => { const tabEl = event.target.closest('.ws-tab'); if (event.button === 1 && tabEl) { event.preventDefault(); const tab = state.tabs.find((x) => x.id === tabEl.dataset.tab); if (tab) closeTab(tab); } });

  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.closest('#right-panel') && rightPanel.input(target, activeTab())) return;
    if (target.closest('#left-panel') && sidebar.input(target)) return;
    if (target.closest('#bottom-panel') && bottomPanel.input(target)) return;
    if ('startSpeed' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; state.settings.animationSpeed = Number(target.value); }
    if ('startOpacity' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; root.querySelector('.start-inner')?.style.setProperty('--start-card-alpha', `${target.value}%`); }
    if (target.matches?.('.start-speed input[type="range"]')) syncSliderSteps(target.parentElement);
  });
  root.addEventListener('change', (event) => {
    const target = event.target;
    if (target.matches('[data-env-select]')) return workspace.setActiveEnvironment(target.value || null);
    if (target.closest('#right-panel') && rightPanel.change(target)) return undefined;
    if (target.closest('#bottom-panel') && bottomPanel.change(target)) return undefined;
    if ('startToggle' in target.dataset) return updateSettings({ showStartPage: target.checked }, { quiet: true });
    if ('startSpeed' in target.dataset) return updateSettings({ animationSpeed: Number(target.value) }, { quiet: true });
    if ('startOpacity' in target.dataset) return updateSettings({ startCardOpacity: Number(target.value) }, { quiet: true });
    if ('startRandom' in target.dataset) return updateSettings({ animationRandom: target.checked }, { quiet: true });
    if ('startInterval' in target.dataset) { startBackgroundChangedAt = Date.now(); return updateSettings({ animationInterval: Number(target.value) }, { quiet: true }); }
    return undefined;
  });

  const sliderStep = (button) => {
    const input = button.parentElement.querySelector('input[type="range"]');
    if (!input) return false;
    const before = input.value;
    input.value = String(Math.max(Number(input.min), Math.min(Number(input.max), Number(input.value) + Number(button.dataset.sliderStep) * Number(input.step || 1))));
    if (input.value === before) return false;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  root.addEventListener('pointerdown', (event) => {
    const step = event.target.closest?.('[data-slider-step]');
    if (step && event.button === 0 && !step.disabled) {
      event.preventDefault();
      if (!sliderStep(step)) return;
      let timer = setTimeout(function again() { if (sliderStep(step)) timer = setTimeout(again, 90); }, 420);
      const stop = () => { clearTimeout(timer); window.removeEventListener('pointerup', stop, true); };
      window.addEventListener('pointerup', stop, true);
    }
  });

  root.addEventListener('contextmenu', (event) => {
    if (event.target.closest('.cm-editor')) return undefined;
    const editable = event.target.closest('input:not([type="range"]):not([type="checkbox"]):not([type="radio"]), textarea');
    if (editable) { event.preventDefault(); return textContextMenu(editable, event); }
    event.preventDefault();
    const sideTarget = event.target.closest('#left-panel') ? sidebar.contextTarget(event.target) : null;
    if (sideTarget) return sidebarMenu(sideTarget, event);
    const tabEl = event.target.closest('.ws-tab');
    if (tabEl) return tabMenu(event, tabEl.dataset.tab);
    if (event.target.closest('#bottom-panel')) return showMenu(menuItems(['bottom:console', 'bottom:messages', 'bottom:tests', 'clearMessages', '-', 'bottomPanel']), anchorAt(event), 'context', { header: { icon: 'panelBottom', title: t('bottom.title') } });
    if (event.target.closest('#start-page')) return showMenu(menuItems(['newRequest', 'newCollection', 'import', 'samples', '-', 'shuffleBackground', 'backgroundImage', '-', 'tutorial', 'about']), anchorAt(event), 'context', { header: { icon: 'home', title: t('action.startPage') } });
    if (event.target.closest('#statusbar')) return showMenu(menuItems(['statusBar', 'console', 'environments', 'cookies', '-', 'theme', 'language']), anchorAt(event), 'context', { header: { icon: 'statusBar', title: t('action.statusBar') } });
    if (event.target.closest('.tab-pane')) return activeTab()?.view?.contextMenu?.(event) ?? showMenu(menuItems(['send', 'save', 'saveAs', 'codeWindow', '-', 'saveExample', 'clearResponse', '-', 'responseLayout']), anchorAt(event), 'context', { header: { icon: 'send', title: tabTitle(activeTab() ?? {}) } });
    return showMenu(menuItems(['newRequest', 'import', 'commandPalette', '-', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', '-', 'settings', 'about']), anchorAt(event), 'context', { header: { icon: 'send', title: APP_NAME } });
  });

  window.addEventListener('resize', frameThrottle(() => { fitToolbar(); if (desktop && state.minWidth && window.innerWidth < state.minWidth - 1) native.setMinimumSize(state.minWidth, 640).catch(() => {}); }));
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) { const previous = state.settings; state.settings = loadSettings(globalThis.localStorage); applySettings(previous); }
  });
  window.addEventListener('beforeunload', (event) => { saveSession(); workspace.flush(); if (!desktop && state.tabs.some((x) => x.dirty)) { event.preventDefault(); event.returnValue = ''; } });
  if (!desktop) {
    let depth = 0;
    const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
    document.addEventListener('dragenter', (event) => { if (hasFiles(event)) { depth += 1; setDropActive(true); event.preventDefault(); } });
    document.addEventListener('dragover', (event) => { if (hasFiles(event)) event.preventDefault(); });
    document.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) setDropActive(false); });
    document.addEventListener('drop', async (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault(); depth = 0; setDropActive(false);
      for (const file of [...(event.dataTransfer?.files ?? [])]) await services.importFile({ name: file.name, text: await file.text() });
    });
  }
  setInterval(() => { const clock = root.querySelector('#status-clock'); if (clock) clock.textContent = new Date().toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }); }, 15000);
}

/** Ctrl+key: [key, shift, alt, command]. */
const SHORTCUTS = [
  ['t', false, false, 'newRequest'], ['n', true, false, 'newCollection'], ['o', false, false, 'import'], ['s', false, false, 'save'], ['s', true, false, 'saveAs'], ['s', false, true, 'saveAll'], ['w', false, false, 'close'],
  ['enter', false, false, 'send'], ['enter', false, true, 'sendDownload'], ['e', false, false, 'rename'], ['d', false, false, 'duplicate'], ['k', false, false, 'findWorkspace'], ['f', false, false, 'findText'], ['r', false, false, 'runner'],
  ['p', false, false, 'print'], ['p', true, false, 'commandPalette'], [',', false, false, 'settings'], ['l', false, true, 'language'], ['\\', false, false, 'leftPanel'], ['@', true, false, 'rightPanel'], ['2', true, false, 'rightPanel'], ['j', false, false, 'bottomPanel'],
  ['c', false, true, 'console'], ['e', false, true, 'environments'], ['k', false, true, 'codeWindow'], ['v', false, true, 'responseLayout'],
  ['=', false, false, 'zoomIn'], ['+', false, false, 'zoomIn'], ['-', false, false, 'zoomOut'], ['0', false, false, 'zoomReset'],
  ['tab', false, false, 'nextTab'], ['tab', true, false, 'prevTab'], ['q', false, false, 'exit'],
];
/** Keys a focused code editor / text field keeps. */
const EDITOR_OWN = new Set(['z', 'y', 'x', 'c', 'v', 'a', 'd', 'f', '/', '[', ']', 'arrowup', 'arrowdown', 'home', 'end', 'arrowleft', 'arrowright', 'backspace', 'delete', ' ', 'i']);

function onKeyDown(event) {
  const key = event.key.toLowerCase();
  if (tutorial?.active && key === 'escape') { event.preventDefault(); tutorial.stop(); return; }
  if (paletteOpen() || event.isComposing) return;
  const inEditor = Boolean(event.target.closest?.('.cm-editor'));
  const editing = !inEditor && event.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const mod = event.ctrlKey || event.metaKey;
  if (mod) {
    if (editing && ['x', 'c', 'v', 'z', 'y', 'a'].includes(key)) return;
    if (inEditor && EDITOR_OWN.has(key) && !event.altKey && !event.shiftKey && !(key === 'd' && false)) {
      if (key === 'f' || key === 'd') return;
      if (['z', 'y', 'x', 'c', 'v', 'a', '/', '[', ']', 'i'].includes(key)) return;
    }
    if (inEditor && key === 'enter' && !event.altKey) { event.preventDefault(); event.stopPropagation(); run('send'); return; }
    const k = event.code === 'Backslash' ? '\\' : key;
    const shortcut = SHORTCUTS.find(([kk, shift, alt]) => kk === k && shift === event.shiftKey && alt === event.altKey);
    if (shortcut) { event.preventDefault(); event.stopPropagation(); run(shortcut[3]); }
    return;
  }
  if (event.altKey && !event.shiftKey && event.code === 'KeyZ') { event.preventDefault(); run('editorWrap'); return; }
  const fkeys = { f1: event.shiftKey ? 'tutorial' : 'about', f11: 'fullscreen' };
  if (fkeys[key] && !event.altKey) { event.preventDefault(); run(fkeys[key]); return; }
  if (key === 'delete' && !editing && !inEditor && event.target.closest?.('#left-panel')) { const row = root.querySelector('#left-panel .tree-row.active[data-node]'); if (row) { event.preventDefault(); deleteNode(row.dataset.col, row.dataset.node); } return; }
  if (key === 'f2' && !editing && !inEditor) { run('rename'); return; }
  if (editing && key === 'escape') event.target.blur();
}

// ───────────────────────── popup actions

function bindPopupActions() {
  popups.on('error', (error) => showError('error.unexpected', error));
  popups.on('report-error', (data) => showError(data.titleKey ?? 'error.unexpected', Object.assign(new Error(data.message), { stack: data.detail ?? '' }), data.context ?? ''));
  popups.on('choose-background', () => chooseBackground());
  popups.on('clear-background', () => removeBackground());
  popups.on('shuffle-background', () => shuffleBackground());
  popups.on('notice', (data) => notify(data.kind ?? 'info', data.text));
  popups.on('open-settings', (data) => popups.open('settings', { tab: data.tab ?? 'general', themeGroup: data.themeGroup }));
  popups.on('start-tutorial', () => startTutorial());
  popups.on('show-start', () => showStartPage(true));
  popups.on('progress-cancel', (data) => { popups.actions.get(`cancel:${data.op}`)?.(); });
  popups.on('open-external', (data) => native.openExternal(data.url));
  popups.on('print-content', () => sendPrintContent());
  popups.on('print-run', (job) => runPrint(job));
  popups.on('doc-print', (data) => printHelpDoc(data));
  popups.on('tool', (data) => toolHost.handle(data));
  popups.on('open-recent', () => {});
  popups.on('open-tool', (data) => openTool(data.kind, {}));
  popups.on('data-folder', () => run('dataFolder'));
  popups.on('raise-test-panic', () => native.invoke('raise_test_panic').catch((error) => showError('error.unexpected', error)));
}

// ───────────────────────── tutorial, welcome

let tutorial = null;
async function startTutorial(options = {}) {
  tutorial ??= new Tutorial(appApi, root.querySelector('#tutorial-layer'));
  state.tutorial = tutorial;
  updateSettings({ tutorialOffered: true }, { quiet: true });
  await tutorial.start(options);
}

async function openWelcome() {
  // only over the start page (the Help menu command brings the start page back first)
  if (!onStart()) showStartPage(true);
  updateSettings({ tutorialOffered: true }, { quiet: true });
  const result = await popups.open('welcome', {});
  if (result?.choice === 'tutorial') startTutorial();
  else if (result?.choice === 'sample') services.addSamples();
}

// ───────────────────────── the context the views and services use

const appCtx = {
  state, desktop, popups, native, store, workspace, t, h,
  settings, updateSettings, notify, showError, ask, askForm, promptText, openSuggest, copyText, withProgress, run, commands,
  markDirty, markClean, renameTab, saveTab, send, cancelSend, openTab, activateTab, closeTab, findTab, remountTab, activeTab, tabTitle,
  openItem, openCollection, openFolder, openEnvironment, openSimple, openExample, openHistory, openTextTab, newRequestTab, addRequestTo, addFolderTo, renameNode, deleteNode, duplicateNode, moveNode, newCollectionCmd, newEnvironmentCmd,
  showMenu, menuItems, anchorBelow, anchorAt, showRightTab, showBottomTab, renderLeft, renderRight, renderBottom, renderStatus, renderTabsBar, renderAll, logConsole, openTool, printHtml,
  chooseBodyFile, fileName: (src) => webFileName(src), toBase64, tabCollection, sandbox, executeRequest, scopesFor,
  variableLookup, variableNames: (tab) => namesFor(workspace, tabCollection(tab)), variablesInScope: (tab) => variablesInScope(workspace, tabCollection(tab)),
  describeVariable: (name, info) => `<b>${h(name)}</b>${info ? `<code>${h(info.value)}</code><span>${h(t(`scope.${info.scope}`))}</span>` : `<span>${h(t('vars.unresolved', { name }))}</span>`}`,
  variablesChanged: () => scheduleVariables(), scriptCompletions,
  resolveText: (tab, text) => scopesFor(workspace, { collection: tabCollection(tab), environmentId: ws().meta.activeEnvironment }).resolve(String(text ?? '')),
  requestChanged: (tab) => { if (tab.id === state.activeId && settings().rightTab === 'code') renderRightSoon(); renderTabsBar(); },
  locationOf: (tab) => { const c = tabCollection(tab); if (!c || !tab.ref?.itemId) return []; return (chainOf(c, tab.ref.itemId) ?? []).slice(0, -1).map((n) => ({ name: n.info?.name ?? n.name, id: n.info?._postman_id ?? n.id })); },
  openLocation: (tab, index) => { const c = tabCollection(tab); const chain = chainOf(c, tab.ref.itemId) ?? []; const node = chain[index]; if (!node) return; if (node.info) openCollection(node.info._postman_id); else openFolder(c.info._postman_id, node.id); },
  inheritedAuth: (tab) => { const c = tabCollection(tab); if (!c) return null; const chain = (chainOf(c, tab.ref?.itemId) ?? [c]).slice(0, -1).reverse(); for (const n of chain) if (n.auth) return { auth: n.auth, from: n.info?.name ?? n.name }; return null; },
  sendMenu: (tab, el) => showMenu(menuItems(['send', 'sendDownload', '-', 'performanceRequest', '-', 'codeWindow', 'copyCurl']), anchorBelow(el), 'context', { header: { icon: 'send', title: t('rq.send') } }),
  requestMenu: (tab, el) => services.requestMenu(tab, el),
  responseMenu: (tab, el) => services.responseMenu(tab, el),
  examplesMenu: (tab, el) => services.examplesMenu(tab, el),
  showCode: () => showRightTab('code'),
  authAction: (tab, act, value, ctx) => services.authAction(tab, act, value, ctx),
  introspect: (tab) => services.introspect(tab),
  saveExample: (tab) => services.saveExample(tab),
  saveResponse: (tab) => services.saveResponse(tab),
  renderVisualizer: (v) => services.renderVisualizer(v),
  jsonPath: (path, json) => services.jsonPath(path, json),
  codeRequest: (tab, o) => services.codeRequest(tab, o),
  codeOptions: () => services.codeOptions(),
  docNode: (tab) => services.docNode(tab),
  setDocText: (tab, text) => services.setDocText(tab, text),
  infoRows: (tab) => services.infoRows(tab),
  infoTable, lastResult: () => state.lastResult,
  resolveRequest, applyAuth, resolveAuth, allRequests, findItem, exampleFrom, isFolder, isRequest, newRequest, newCollection, cloneFresh, insertItem, chainOf, pathName,
  services: null,
};
const rightPanel = createRight(appCtx);
const bottomPanel = createBottom(appCtx);
const toolHost = createToolHost(appCtx);
appCtx.toolHost = toolHost;
Object.defineProperty(appCtx, 'services', { get: () => services });

/** What the tutorial and the tests use. */
const appApi = {
  ...appCtx,
  version: () => state.info?.version ?? VERSION,
  setRightTab: showRightTab, setBottomTab: showBottomTab, showStartPage, openMenubarMenu, openDocWindow, closeDocFrames,
  takeDoc: () => state.tabs.map((x) => x.id),
  putDoc: async (saved) => { for (const tab of [...state.tabs]) if (!(saved ?? []).includes(tab.id)) await closeTab(tab, { force: true }); renderAll(); },
};

// ───────────────────────── start-up

async function start() {
  renderShell();
  bindShellEvents();
  bindEvents();
  bindPopupActions();
  useWindows(popups);
  configurePlatform({ defaultDir: () => settings().lastDirectory, dark: () => resolveTheme(settings().theme, prefersDark(), settings().customTheme).dark, title: () => `${tabTitle(activeTab() ?? { kind: 'text', title: 'document' })} — ${APP_NAME}` });
  await popups.init();
  const welcomeLikely = desktop && settings().showWelcome && settings().showStartPage !== false && !globalThis.__MYPM_NO_WELCOME && !new URLSearchParams(location.search).has('nowelcome');
  if (welcomeLikely) popups.prewarm('welcome');
  state.info = await native.appInfo().catch(() => null);
  state.instance = await native.instanceInfo().catch(() => ({ first: true, others: 0 }));
  if (settings().animationRandom) updateSettings({ animation: randomAnimation(settings().animation) }, { quiet: true });
  setInterval(tickStartBackground, 1000);
  native.setBackendLanguage(settings().language);
  state.showStart = true;
  applySettings({});
  await loadBackground();
  await workspace.loadWorkspaces();
  const wsId = settings().workspace && ws().workspaces.some((x) => x.id === settings().workspace) ? settings().workspace : ws().workspaces[0].id;
  await workspace.open(wsId);
  if (!ws().collections.length && !settings().samplesOffered) { await services.addSamples({ quiet: true }); updateSettings({ samplesOffered: true }, { quiet: true }); }
  await services.start();

  if (desktop) {
    appWindow.onCloseRequested(async (event) => {
      if (state.quitting) return;
      event.preventDefault();
      if (await confirmExit()) { state.quitting = true; await services.stop(); await native.quitApp(); }
    });
    getCurrentWebview().onDragDropEvent((event) => {
      const { type } = event.payload;
      if (type === 'enter' || type === 'over') setDropActive(true);
      else if (type === 'leave') setDropActive(false);
      else if (type === 'drop') { setDropActive(false); for (const p of event.payload.paths ?? []) services.importPath(p); }
    });
    native.listen('fatal-error', (fatal) => { const error = new Error(fatal.message); error.stack = [fatal.location, fatal.backtrace].join('\n'); showError('error.fatal', error, fatal.location); });
  }

  trackMaximized();
  if (desktop) await appWindow.show();
  const startup = await native.startupFiles().catch(() => []);
  for (const p of startup) await services.importPath(p);
  if (settings().restoreTabs !== false && (state.instance?.first ?? true)) await restoreSession();
  // "Show the start page at start" means it: restored tabs wait behind it (Continue or any tab brings them back);
  // only files the app was opened with go straight to their tabs
  state.showStart = settings().showStartPage !== false && !startup.length;
  if (!state.tabs.length && settings().showStartPage === false) newRequestTab('http');
  renderAll();
  const welcome = settings().showWelcome && onStart() && !globalThis.__MYPM_NO_WELCOME && !new URLSearchParams(location.search).has('nowelcome');
  if (welcome) openWelcome(); else if (welcomeLikely) popups.close('welcome');
  if (desktop) {
    if (!welcome) await appWindow.setFocus();
    const warm = () => { popups.prewarm('menu').then(() => popups.prewarm('progress', { warm: true })); };
    if (welcome) popups.whenDrawn('welcome', 1500).then(() => setTimeout(warm, 200)); else setTimeout(warm, 400);
  }
}

// Test hook: E2E suites and the smoke script drive the app through this.
window.__mypm = {
  state, t, commands, popups, run, workspace, store, services: () => services, toolHost, sandbox,
  menus: { MENUS, SUBMENUS, TOOLBAR, enabled: (id) => commandEnabled(id) },
  app: appApi,
  tutorial: () => tutorial,
  startBackground: () => startBackground,
};

start()
  .catch((error) => showError('error.unexpected', error, 'start'))
  .finally(() => { if (desktop) appWindow.show().then(() => appWindow.setFocus()).catch(() => {}); });
