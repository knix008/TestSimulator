// Main window: title row (icon · name · version, Home and the menus, the screen being shown, panel
// toggles, window buttons), toolbar (connect, the address box, scaling, keys, files, chat), the
// address book (left), the remote screens in tabs (centre), the session's details and options
// (right), Log · Chat · Transfers (bottom), status bar; the start page; full screen with a bar.
// The same page runs in the desktop app (Rust engine) and in a browser (WebSocket engine).
import { getCurrentWindow, listen as listenEvent } from './platform/tauriapi.js';
import { call, host, isDesktop, on } from './platform/api.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage, t, formatBytes } from './i18n.js';
import { icon, badgeIcon } from './icons.js';
import { applyFont, applyTheme, CUSTOM, DARK_THEMES, LIGHT_THEMES, randomThemeId, resolveTheme, SYSTEM, themeName } from './themes.js';
import { ANIMATIONS, defaultSettings, formatAddress, loadSettings, motionFactor, normalizeOptions, normalizeSettings, normalizeView, parseAddress, PANEL_MAX, PANEL_MIN, storeSettings, BOTTOM_MAX_SHARE, ZOOM_STEPS, DEFAULT_PORT } from './settings.js';
import { escapeHtml, isMac, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { paintImage, pickImage, storedImage } from './ui/bgimage.js';
import { startBoard } from './ui/startboard.js';
import { captureScreen, dropCapture, playScreen, popupOptions, screenOptions } from './ui/transition.js';
import { closeMenu, closeTop, confirmPopup, findPopup, setPopupEffect, showMenu } from './ui/popups.js';
import { refreshStartCards, startPageHtml } from './startpage.js';
import { SessionView } from './viewer.js';
import { MODIFIERS, SPECIAL_KEYS } from './keys.js';
import * as D from './dialogs.js';
import { canRecord, clock as formatClock, SessionRecorder, warmUpRecorder } from './recorder.js';

const root = document.querySelector('#app');
const desktop = isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const VERSION = globalThis.__MYVNC_BUILD__?.version ?? '1.0.0';
const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
const h = escapeHtml;
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);

const state = {
  settings: loadSettings(),
  book: [],
  selectedEntry: null,
  bookFilter: '',
  sessions: [],
  active: null,
  logs: [],
  transfers: [],
  listening: { listening: false },
  showStart: false,
  fullscreen: false,
  maximized: false,
  minWidth: 0,
  notice: null,
  logFilter: { level: 'all', text: '' },
};
state.showStart = state.settings.showStartPage;
globalThis.__closeLabel = t('window.close');
setPopupEffect((kind) => popupOptions(state.settings, kind));
let logId = 0;

// ───────────────────────── small helpers

let noticeTimer = 0;
function notify(kind, text) {
  state.notice = { kind, text };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, 6000);
  renderStatus();
}

function errorText(error) {
  const code = String(error?.code ?? error?.message ?? error);
  return t(`error.${code}`, null, code);
}

function log(level, key, args = null, text = '') {
  const entry = { id: ++logId, at: Date.now(), level, key, args, text: text || t(key, args, key) };
  state.logs.push(entry);
  if (state.logs.length > 2000) state.logs.shift();
  appendLog(entry);
}

/** A log line in the current language (lines keep their key, so switching the language rewrites them). */
const sessionAddress = (s) => (s.info?.host ? formatAddress(s.info.host, s.info.port) : s.options?.host ? formatAddress(s.options.host, s.options.port || DEFAULT_PORT) : s.title);
const logText = (e) => (e.key ? t(e.key, e.args, e.text) : e.text);

const activeSession = () => state.sessions.find((s) => s.id === state.active) ?? null;
const connected = (s = activeSession()) => Boolean(s && s.status === 'connected');
const sessionTitle = (s) => s.info?.name && s.title === s.info.host ? `${s.title} · ${s.info.name}` : s.title;
const chatListeners = new Set();

/** What the dialogs and the start page need of the window. */
const app = {
  state,
  desktop,
  version: VERSION,
  call,
  notify,
  errorText,
  updateSettings,
  resetSettings,
  connect,
  connectEntry,
  refreshBook,
  activeSession,
  log,
  onChat(fn) { chatListeners.add(fn); return () => chatListeners.delete(fn); },
  sendChat(session, text) {
    call('vnc_chat', { id: session.id, text }).catch((e) => notify('error', errorText(e)));
    session.chat.push({ text, incoming: false, at: Date.now() });
    chatChanged(session);
  },
  withLanguage(lang, fn) { updateSettings({ language: lang }); fn(); },
  setView(session, patch) { setSessionView(session, patch); },
  setOptions(session, patch) { return setSessionOptions(session, patch); },
  listen: { start: startListening, stop: stopListening },
};

// ───────────────────────── settings of this window

function updateSettings(patch) {
  const before = state.settings;
  state.settings = normalizeSettings({ ...state.settings, ...patch });
  storeSettings(state.settings);
  if (patch.language && patch.language !== before.language) {
    setLanguage(state.settings.language);
    globalThis.__closeLabel = t('window.close');
    renderAll(true);
    D.refreshWindowContents(app, shortcutList());
    return;
  }
  if ('theme' in patch || 'customTheme' in patch) applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
  if (['theme', 'customTheme', 'fontSize'].some((k) => k in patch)) D.refreshWindowContents(app, shortcutList());
  if ('fontSize' in patch) applyFont({ fontWeight: 400, fontStyle: 'normal', ...state.settings });
  updateBackgroundState();
  if (['animation', 'backgroundKind', 'screenTransition', 'animationRandom', 'animationInterval', 'startCardOpacity', 'screenTransitionBack', 'showStartPage'].some((k) => k in patch) && state.showStart) renderStartPage();
  if ('bookView' in patch || 'bookSort' in patch) renderLeft();
  renderShellClasses();
  renderStatus();
  renderToolbarState();
  for (const s of state.sessions) s.viewer?.layout();
}

function resetSettings() {
  const keep = { language: state.settings.language, startLayout: null, recent: state.settings.recent };
  state.settings = normalizeSettings({ ...defaultSettings(keep.language), ...keep });
  storeSettings(state.settings);
  applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
  applyFont({ fontWeight: 400, fontStyle: 'normal', ...state.settings });
  renderAll(true);
}

// ───────────────────────── address book

async function refreshBook() {
  try { state.book = await call('book_list'); } catch { state.book = []; }
  if (state.selectedEntry && !state.book.some((e) => e.id === state.selectedEntry)) state.selectedEntry = null;
  renderLeft();
  if (!activeSession()) renderRight();
  if (state.showStart) refreshStartCards(app, root);
}

const entryById = (id) => state.book.find((e) => e.id === id) ?? null;
const entryAddress = (e) => formatAddress(e.options?.host ?? '', e.options?.port ?? DEFAULT_PORT);

function sortedBook() {
  const q = state.bookFilter.trim().toLowerCase();
  const list = state.book.filter((e) => !q || [e.name, e.group, e.notes, entryAddress(e), e.options?.username].some((x) => String(x ?? '').toLowerCase().includes(q)));
  const by = state.settings.bookSort;
  list.sort((a, b) => (Number(b.favorite) - Number(a.favorite))
    || (by === 'recent' ? (b.lastConnected ?? 0) - (a.lastConnected ?? 0) : 0)
    || (by === 'group' ? String(a.group ?? '').localeCompare(String(b.group ?? '')) : 0)
    || String(a.name).localeCompare(String(b.name)));
  return list;
}

async function addEntry(prefill = null) {
  const result = await D.connectionPopup(app, { options: prefill });
  if (!result) return;
  if (result.save) await saveEntry(result);
  if (result.connect) {
    if (result.entryId) connectEntry(result.entryId, result.password);
    else connect(result.options, { password: result.password, title: result.name });
  }
}

async function editEntry(id) {
  const entry = entryById(id);
  if (!entry) return;
  const result = await D.connectionPopup(app, { entry });
  if (!result) return;
  await saveEntry(result);
  if (result.connect) connectEntry(result.entryId ?? id, result.password);
}

async function saveEntry(result) {
  const entry = { ...(result.entry ?? {}), name: result.name, group: result.group, notes: result.notes, favorite: result.favorite, options: { ...result.options, password: '' }, view: result.view ?? result.entry?.view ?? null };
  const password = result.rememberPassword ? result.password : (result.forgetPassword ? '' : null);
  try {
    const saved = await call('book_save', { entry, password: result.rememberPassword && !result.password && result.entry ? null : password });
    result.entryId = saved.id;
    state.selectedEntry = saved.id;
    await refreshBook();
    notify('success', t('notice.saved', { name: result.name }));
  } catch (e) { notify('error', errorText(e)); }
}

async function removeEntry(id) {
  const entry = entryById(id);
  if (!entry) return;
  const ok = await confirmPopup({ title: t('book.remove'), message: t('confirm.removeEntry', { name: entry.name }), ok: t('book.remove'), cancel: t('action.cancel'), danger: true, glyph: 'trash' });
  if (!ok) return;
  await call('book_remove', { id }).catch((e) => notify('error', errorText(e)));
  await refreshBook();
}

async function duplicateEntry(id) {
  const entry = entryById(id);
  if (!entry) return;
  await call('book_save', { entry: { ...entry, id: '', name: t('book.copyOf', { name: entry.name }), lastConnected: 0, connections: 0, thumbnail: '' }, password: null }).catch((e) => notify('error', errorText(e)));
  await refreshBook();
}

async function toggleFavorite(id) {
  const entry = entryById(id);
  if (!entry) return;
  await call('book_save', { entry: { ...entry, favorite: !entry.favorite }, password: null }).catch(() => {});
  await refreshBook();
}

async function importBook() {
  if (!desktop) return notify('info', t('notice.desktopOnly'));
  try {
    const n = await call('book_import');
    if (n) { await refreshBook(); notify('success', t('notice.imported', { n })); }
  } catch (e) { notify('error', t('notice.importFailed', { error: errorText(e) })); }
  return undefined;
}

async function exportEntry(id) {
  const entry = entryById(id);
  if (!entry) return;
  if (!desktop) { notify('info', t('notice.desktopOnly')); return; }
  const withPassword = entry.hasPassword ? await D.exportChoicePopup(app, entry) : false;
  if (withPassword == null) return;
  try {
    const path = await call('book_export', { id, withPassword: Boolean(withPassword) });
    if (path) notify('success', t('notice.exported', { path }));
  } catch (e) { notify('error', errorText(e)); }
}

function rememberRecent(address) {
  const recent = [address, ...state.settings.recent.filter((r) => r !== address)].slice(0, 12);
  updateSettings({ recent });
}

// ───────────────────────── sessions

function makeSession(result, extra = {}) {
  const s = {
    id: result.id,
    title: extra.title || result.title,
    entry: result.entry ?? null,
    options: normalizeOptions({ ...result.options }),
    view: normalizeView(result.view ?? state.settings.view),
    secret: extra.password ?? '',
    status: 'connecting',
    stage: 'connecting',
    info: null,
    stats: null,
    closed: null,
    chat: [],
    chatOpen: false,
    unread: 0,
    everConnected: false,
    reverse: Boolean(extra.reverse),
    reconnectAt: 0,
    reconnectTimer: 0,
    viewer: null,
  };
  s.viewer = new SessionView(s, {
    settings: () => state.settings,
    view: () => s.view,
    viewOnly: () => s.options.viewOnly,
    onLocalKey: (event) => localHotkey(event, s),
    onSize: (w, hgt) => maybeRemoteResize(s, w, hgt),
  });
  state.sessions.push(s);
  // What the engine said before this page knew the session: after the caller has set it up.
  queueMicrotask(() => replayEarly(s));
  return s;
}

/**
 * Events of a session the page does not know yet. The engine starts connecting before vnc_connect
 * answers, so a near server's first events (connected, closed …) can come before the session exists.
 */
const earlyEvents = new Map();
const EARLY_SESSIONS = 32;

function keepEarly(e) {
  const list = earlyEvents.get(e.session) ?? [];
  if (!earlyEvents.has(e.session)) {
    earlyEvents.set(e.session, list);
    if (earlyEvents.size > EARLY_SESSIONS) earlyEvents.delete(earlyEvents.keys().next().value);
  }
  if (list.length < 256) list.push(e);
}

function replayEarly(s) {
  const list = earlyEvents.get(s.id);
  if (!list) return;
  earlyEvents.delete(s.id);
  if (state.sessions.includes(s)) for (const e of list) onSessionEvent(e);
}

/** Connects to an address with options (not saved). */
async function connect(options, { password = '', title = '' } = {}) {
  const opts = normalizeOptions({ ...state.settings.defaults, ...options });
  if (!opts.host) { notify('error', t('error.noAddress')); return null; }
  if (password) opts.password = password;
  try {
    const result = await call('vnc_connect', { options: opts });
    const s = makeSession(result, { password: opts.password, title });
    rememberRecent(formatAddress(opts.host, opts.port));
    log('info', 'log.connecting', { address: formatAddress(opts.host, opts.port) });
    showSession(s.id);
    return s;
  } catch (e) {
    notify('error', t('notice.connectFailed', { error: errorText(e) }));
    return null;
  }
}

/** Connects to an address book entry (its saved options and password). */
async function connectEntry(id, password = '') {
  if (!entryById(id)) await refreshBook();
  const entry = entryById(id);
  if (!entry) return null;
  const already = state.sessions.find((s) => s.entry === id && s.status !== 'closed');
  if (already) { showSession(already.id); return already; }
  try {
    const result = await call('vnc_connect', { entry: id, password: password || null });
    const s = makeSession(result, { password });
    log('info', 'log.connecting', { address: `${entry.name} (${entryAddress(entry)})` });
    showSession(s.id);
    return s;
  } catch (e) {
    notify('error', t('notice.connectFailed', { error: errorText(e) }));
    return null;
  }
}

/** The address typed in the toolbar box or on the start page. */
async function quickConnect(text) {
  const address = String(text ?? '').trim();
  if (!address) { D.connectionPopup(app, {}).then((r) => r && finishPopup(r)); return; }
  const parsed = desktop ? await call('parse_server', { text: address }).catch(() => null) ?? parseAddress(address) : parseAddress(address);
  if (!parsed) { notify('error', t('error.badAddress', { address })); return; }
  const match = state.book.find((e) => e.options?.host === parsed.host && e.options?.port === parsed.port);
  if (match) { connectEntry(match.id); return; }
  connect({ host: parsed.host, port: parsed.port || DEFAULT_PORT });
}

async function finishPopup(result) {
  if (result.save) await saveEntry(result);
  if (!result.connect) return;
  if (result.entryId) connectEntry(result.entryId, result.password);
  else connect(result.options, { password: result.password, title: result.name });
}

function showSession(id) {
  closeMenu();
  if (state.showStart) { beginScreenChange('main'); state.showStart = false; }
  state.active = id;
  const s = activeSession();
  if (s) s.unread = 0;
  renderAll();
  requestAnimationFrame(() => activeSession()?.viewer?.focus());
}

async function closeSession(id, { ask = true } = {}) {
  const s = state.sessions.find((x) => x.id === id);
  if (!s) return;
  if (ask && s.status === 'connected' && state.settings.confirmClose) {
    const ok = await confirmPopup({ title: t('action.disconnect'), message: t('confirm.disconnect', { name: s.title }), ok: t('action.disconnect'), cancel: t('action.cancel'), danger: true, glyph: 'disconnect' });
    if (!ok) return;
  }
  clearTimeout(s.reconnectTimer);
  if (!desktop && s.entry && s.everConnected) {
    const jpeg = s.viewer.thumbnail();
    if (jpeg) call('book_set_thumbnail', { id: s.entry, jpeg }).catch(() => {});
  }
  await stopRecording(s);
  if (s.status !== 'closed') await call('vnc_close', { id }).catch(() => {});
  forgetSession(s);
  if (state.fullscreen && !state.sessions.length) setFullscreen(false);
  renderAll();
  if (s.entry) setTimeout(refreshBook, 400);
}

function forgetSession(s) {
  if (s.recorder) stopRecording(s);
  s.viewer.destroy();
  state.sessions = state.sessions.filter((x) => x !== s);
  call('vnc_forget', { id: s.id }).catch(() => {});
  if (state.active === s.id) state.active = state.sessions[state.sessions.length - 1]?.id ?? null;
}

async function reconnect(s, { afterPrompt = false } = {}) {
  clearTimeout(s.reconnectTimer);
  s.reconnectAt = 0;
  const index = state.sessions.indexOf(s);
  let result;
  try {
    result = s.entry ? await call('vnc_connect', { entry: s.entry, password: s.secret || null }) : await call('vnc_connect', { options: { ...s.options, password: s.secret } });
  } catch (e) { notify('error', t('notice.connectFailed', { error: errorText(e) })); return; }
  const wasActive = state.active === s.id;
  forgetSession(s);
  const next = makeSession(result, { password: s.secret, title: s.title, reverse: false });
  next.view = s.view;
  next.chat = s.chat;
  next.retriedAfterPrompt = afterPrompt;
  state.sessions.splice(state.sessions.length - 1, 1);
  state.sessions.splice(Math.min(index, state.sessions.length), 0, next);
  if (wasActive || !state.active) state.active = next.id;
  log('info', 'log.reconnecting', { name: s.title });
  renderAll();
}

function setSessionView(s, patch) {
  s.view = normalizeView({ ...s.view, ...patch });
  s.viewer.layout();
  if (s.entry) {
    const entry = entryById(s.entry);
    if (entry) {
      entry.view = s.view;
      call('book_save', { entry, password: null }).catch(() => {});
    }
  }
  renderToolbarState();
  renderRight();
  renderFullscreenBar();
}

async function setSessionOptions(s, patch) {
  s.options = normalizeOptions({ ...s.options, ...patch });
  try {
    await call('vnc_set_options', { id: s.id, options: { ...s.options, password: '' } });
  } catch (e) { notify('error', errorText(e)); }
  if (s.entry && ['viewOnly', 'quality', 'compress', 'color', 'jpeg', 'cursorShape', 'clipboard', 'encodings', 'continuous', 'rawKeyboard', 'remoteResize'].some((k) => k in patch)) {
    const entry = entryById(s.entry);
    if (entry) {
      entry.options = { ...entry.options, ...patch };
      call('book_save', { entry, password: null }).catch(() => {});
    }
  }
  s.viewer.applyCursor();
  renderToolbarState();
  renderRight();
  renderFullscreenBar();
}

let resizeTimer = 0;
function maybeRemoteResize(s, w, hgt) {
  if (!s.options.remoteResize || !connected(s) || s.view.scale !== 'fit' || !s.info?.extDesktopSize) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const width = Math.max(320, Math.floor(w / 2) * 2);
    const height = Math.max(240, Math.floor(hgt / 2) * 2);
    if (s.info && (Math.abs(s.info.width - width) > 4 || Math.abs(s.info.height - height) > 4)) call('vnc_resize', { id: s.id, width, height }).catch(() => {});
  }, 500);
}

// ───────────────────────── engine events

const QUIET_CLOSE = new Set(['closedByUser', 'cancelled', 'authFailed', 'tooManyAttempts', 'identityRejected', 'noSecurity', 'noEncryption', 'refused']);

function onSessionEvent(e) {
  const s = state.sessions.find((x) => x.id === e.session);
  if (e.type === 'transfer') { onTransfer(e, s); return; }
  if (!s) { if (e.session != null) keepEarly(e); return; }
  switch (e.type) {
    case 'stage':
      s.stage = e.stage;
      renderSessionOverlay(s);
      renderTabs();
      break;
    case 'connected': {
      const first = s.status !== 'connected';
      s.status = 'connected';
      s.info = e.info;
      s.closed = null;
      if (first) {
        s.everConnected = true;
        s.viewer.resize(e.info.width, e.info.height);
        log('info', 'log.connectedTo', { name: s.title, security: e.info.security, protocol: e.info.protocol });
      }
      renderSessionOverlay(s);
      renderTabs();
      renderMenubar();
      renderToolbarState();
      renderRight();
      renderStatus();
      renderFullscreenBar();
      if (state.active === s.id) s.viewer.focus();
      break;
    }
    case 'resize':
      if (s.info) { s.info.width = e.width; s.info.height = e.height; }
      s.viewer.resize(e.width, e.height);
      renderStatus();
      if (state.active === s.id) renderRight();
      break;
    case 'update':
      s.viewer.update();
      break;
    case 'cursor':
      if (s.options.cursorShape) s.viewer.setCursor(e);
      break;
    case 'bell':
      bell();
      break;
    case 'clipboard':
      s.viewer.clipboardIn(e.text);
      s.remoteClip = e.text;
      log('debug', 'log.clipboardIn', { n: [...e.text].length });
      break;
    case 'name':
      if (s.info) s.info.name = e.name;
      renderTabs();
      renderRight();
      break;
    case 'chat':
      s.chat.push({ text: e.text, incoming: e.incoming, at: e.at || Date.now() });
      if (e.incoming) {
        if (!findPopup(`chat-${s.id}`)) { s.unread += 1; notify('info', t('notice.chat', { name: s.title, text: e.text })); }
        if (!findPopup(`chat-${s.id}`)) D.chatPopup(app, s);
      }
      chatChanged(s);
      break;
    case 'chatState':
      s.chatOpen = e.open;
      if (e.open && !findPopup(`chat-${s.id}`)) D.chatPopup(app, s);
      log('info', e.open ? 'log.chatOpened' : 'log.chatClosed', { name: s.title });
      break;
    case 'resizeResult':
      if (!e.ok) notify('info', t('notice.resizeRefused', { status: e.status }));
      break;
    case 'pointerPos':
      break;
    case 'log':
      log(e.level, e.key, { text: e.text }, e.key && e.key.startsWith('log.') ? t(e.key, { text: e.text }) : e.text);
      break;
    case 'closed':
      onClosed(s, e);
      break;
    default:
      break;
  }
}

const RETRY_AFTER_PROMPT = new Set(['closedByServer', 'timeout', 'protocol']);

function onClosed(s, e) {
  const was = s.status;
  s.status = 'closed';
  s.closed = { code: e.code, detail: e.detail };
  s.viewer.releaseAll();
  stopRecording(s);
  findPopup(`files-${s.id}`)?.close();
  const reason = t(`error.${e.code}`, null, e.code);
  log(e.code === 'closedByUser' ? 'info' : 'warn', 'log.closed', { name: s.title, reason: e.detail ? `${reason} (${e.detail})` : reason });
  if (was === 'connected' && s.everConnected && !QUIET_CLOSE.has(e.code) && state.settings.reconnectSeconds > 0) {
    s.reconnectAt = Date.now() + state.settings.reconnectSeconds * 1000;
    s.reconnectTimer = setTimeout(() => { if (state.sessions.includes(s) && s.status === 'closed') reconnect(s); }, state.settings.reconnectSeconds * 1000);
  }
  if (e.code === 'closedByUser' && !state.sessions.includes(s)) return;
  // A server waits only so long for the handshake: when the person took their time over a password
  // or a new identity (now trusted), it may have hung up meanwhile. Try once more right away.
  if (!s.everConnected && s.promptAnswered && !s.retriedAfterPrompt && RETRY_AFTER_PROMPT.has(e.code) && !s.reverse) {
    setTimeout(() => { if (state.sessions.includes(s) && s.status === 'closed') reconnect(s, { afterPrompt: true }); }, 200);
  }
  renderSessionOverlay(s);
  renderTabs();
  renderToolbarState();
  renderRight();
  renderStatus();
  renderFullscreenBar();
  if (s.entry) setTimeout(refreshBook, 400);
}

function onTransfer(e, s) {
  const key = `${e.session}:${e.id}`;
  const index = state.transfers.findIndex((x) => x.key === key);
  const item = { ...e, key, title: s?.title ?? '', at: Date.now() };
  if (index >= 0) state.transfers[index] = item; else state.transfers.unshift(item);
  state.transfers.splice(300);
  if (e.finished) log(e.error ? 'warn' : 'info', e.error ? 'log.transferFailed' : 'log.transferDone', { name: e.name, error: t(`error.${e.error}`, null, e.error) });
  if (state.settings.bottomTab === 'transfers') renderBottom(); else updateBottomCounts();
  for (const fn of chatListeners) fn({ transfer: item });
}

async function onPrompt(p) {
  const s = state.sessions.find((x) => x.id === p.session);
  if (s && state.active !== s.id && !state.fullscreen) showSession(s.id);
  if (desktop) host('show_window').catch(() => {});
  let answer = null;
  if (p.kind === 'credentials') answer = await D.credentialsPopup(app, s, p);
  else if (p.kind === 'identity') answer = await D.identityPopup(app, s, p);
  if (p.kind === 'credentials' && answer && answer.remember && s?.entry) {
    const entry = entryById(s.entry);
    if (entry) call('book_save', { entry: { ...entry, options: { ...entry.options, username: answer.username || entry.options.username } }, password: answer.password }).then(refreshBook).catch(() => {});
  }
  if (p.kind === 'credentials' && answer && s) {
    s.secret = answer.password;
    if (answer.username) s.options = { ...s.options, username: answer.username };
  }
  if (answer && s) s.promptAnswered = true;
  await call('answer_prompt', { prompt: p.prompt, answer: p.kind === 'identity' ? Boolean(answer) : answer ? { username: answer.username ?? '', password: answer.password ?? '' } : null }).catch(() => {});
}

function onIncoming(p) {
  const s = makeSession({ id: p.id, title: p.title, entry: null, view: null, options: p.options }, { reverse: true });
  log('info', 'log.incoming', { address: p.title });
  notify('info', t('notice.incoming', { address: p.title }));
  showSession(s.id);
}

async function onOpenRequest() {
  const items = await host('take_pending_open').catch(() => []) ?? [];
  for (const item of items) {
    if (/\.vnc$/i.test(item)) {
      try {
        const file = await call('vnc_file_read', { path: item });
        connect(file.options, { password: file.options.password, title: file.name });
      } catch (e) { notify('error', t('notice.fileFailed', { name: item, error: errorText(e) })); }
    } else {
      quickConnect(item);
    }
  }
}

function chatChanged(s) {
  for (const fn of chatListeners) fn({ session: s });
  if (state.settings.bottomTab === 'chat') renderBottom(); else updateBottomCounts();
  renderTabs();
}

let audio = null;
function bell() {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = 880;
    g.gain.value = 0.06;
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.12);
  } catch { /* no sound */ }
  root.querySelector('#center')?.classList.add('bell');
  setTimeout(() => root.querySelector('#center')?.classList.remove('bell'), 200);
}

// ───────────────────────── listening for servers

async function startListening() {
  try {
    state.listening = await call('listen_start', { port: state.settings.listenPort, options: { ...state.settings.defaults } });
    log('info', 'log.listening', { port: state.listening.port });
    notify('success', t('notice.listening', { port: state.listening.port }));
  } catch (e) { notify('error', t('notice.listenFailed', { error: errorText(e) })); }
  renderAll();
}

async function stopListening() {
  state.listening = await call('listen_stop').catch(() => ({ listening: false }));
  log('info', 'log.listenStopped');
  renderAll();
}

// ───────────────────────── commands

const openUrl = (url) => (desktop ? host('open_url', { url }) : Promise.resolve(window.open(url, '_blank', 'noopener')));
const copyText = async (text) => {
  try { await navigator.clipboard.writeText(text); notify('success', t('notice.copied', { text })); } catch { notify('error', t('notice.copyFailed')); }
};

function zoomBy(direction) {
  const s = activeSession();
  if (!s) return;
  const current = s.view.scale === 'zoom' ? s.view.zoom : Math.round((s.viewer.scale ?? 1) * 100);
  const next = direction > 0 ? ZOOM_STEPS.find((z) => z > current) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1] : [...ZOOM_STEPS].reverse().find((z) => z < current) ?? ZOOM_STEPS[0];
  setSessionView(s, { scale: 'zoom', zoom: next });
}

async function setFullscreen(on) {
  if (on && !activeSession()) return;
  state.fullscreen = on;
  if (desktop) await host('set_fullscreen', { on }).catch(() => {});
  else if (on) await document.documentElement.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) await document.exitFullscreen?.().catch(() => {});
  renderShellClasses();
  renderFullscreenBar();
  updateMinimumWidth();
  requestAnimationFrame(() => { activeSession()?.viewer.layout(); activeSession()?.viewer.focus(); });
}

async function screenshot() {
  const s = activeSession();
  if (!connected(s)) return;
  try {
    const path = await call('vnc_screenshot', { id: s.id, name: fileStamp(s) });
    if (path) notify('success', t('notice.screenshot', { path }));
  } catch (e) { notify('error', errorText(e)); }
}

const fileStamp = (s) => `${s.title.replace(/[\\/:*?"<>|]+/g, '_')}_${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}`;

/** Starts or stops saving the active session's screen as a video (WebM). */
async function toggleRecording({ path = null } = {}) {
  const s = activeSession();
  if (!s) return;
  if (s.recorder) { await stopRecording(s); return; }
  if (!connected(s)) return;
  try {
    s.recorder = 'starting';
    const recorder = await SessionRecorder.start(s.viewer.canvas, fileStamp(s), { desktop, path });
    if (!recorder || s.status !== 'connected') { s.recorder = null; await recorder?.stop().catch(() => {}); renderAll(); return; }
    s.recorder = recorder;
    log('info', 'log.recordStart', { name: s.title, path: recorder.path ?? `${recorder.name}.webm` });
    notify('info', t('notice.recordStart'));
  } catch (e) {
    s.recorder = null;
    notify('error', e?.message === 'recordUnavailable' ? t('error.recordUnavailable') : errorText(e));
  }
  renderAll();
}

async function stopRecording(s) {
  const recorder = s?.recorder;
  if (!recorder || typeof recorder === 'string') return;
  s.recorder = null;
  renderAll();
  try {
    const done = await recorder.stop();
    log('info', 'log.recordStop', { name: s.title, path: done.path, size: formatBytes(done.bytes), time: formatClock(done.seconds) });
    notify('success', t('notice.recordSaved', { path: done.path }));
  } catch (e) { notify('error', errorText(e)); }
}

function sendSpecial(id) {
  const s = activeSession();
  const key = SPECIAL_KEYS.find((k) => k.id === id);
  if (!connected(s) || !key || s.options.viewOnly) return;
  call('vnc_send_keys', { id: s.id, keys: key.keys }).catch((e) => notify('error', errorText(e)));
  log('info', 'log.keysSent', { keys: t(`keys.${id}`) });
  s.viewer.focus();
}

async function disconnectAll() {
  const open = state.sessions.filter((s) => s.status !== 'closed');
  if (open.length && state.settings.confirmClose) {
    const ok = await confirmPopup({ title: t('action.disconnectAll'), message: t('confirm.disconnectAll', { n: open.length }), ok: t('action.disconnectAll'), cancel: t('action.cancel'), danger: true, glyph: 'disconnectAll' });
    if (!ok) return;
  }
  for (const s of [...state.sessions]) await closeSession(s.id, { ask: false });
}

async function exitApp() {
  const open = state.sessions.filter((s) => s.status === 'connected');
  if (open.length && state.settings.confirmClose) {
    const ok = await confirmPopup({ title: t('confirm.exitTitle'), message: t('confirm.exit', { n: open.length }), ok: t('action.exit'), cancel: t('action.cancel'), danger: true, glyph: 'exit' });
    if (!ok) return;
  }
  for (const s of [...state.sessions]) {
    if (s.status !== 'closed') await call('vnc_close', { id: s.id }).catch(() => {});
  }
  if (desktop) host('app_exit').catch(() => {}); else window.close();
}

function shuffleBackground() {
  const kinds = ANIMATIONS.filter((k) => k !== state.settings.animation);
  updateSettings({ animation: kinds[Math.floor(Math.random() * kinds.length)], backgroundKind: 'animated' });
}

/** A picture of one's own behind the start page (ui/bgimage.js); a moving background tile takes it away. */
async function chooseStartImage() {
  try {
    const picked = await pickImage();
    if (!picked) return;
    if (state.settings.backgroundKind === 'image') renderStartPage();
    else updateSettings({ backgroundKind: 'image' });
    notify('success', t('notice.background', { name: picked.name }));
  } catch {
    notify('error', t('error.background'));
  }
}

/** "Random at start": each start of the program shows another moving background. */
function randomStartBackground() {
  if (!state.settings.animationRandom || state.settings.backgroundKind !== 'animated') return;
  const kinds = ANIMATIONS.filter((k) => k !== state.settings.animation);
  state.settings.animation = kinds[Math.floor(Math.random() * kinds.length)];
  storeSettings(state.settings);
}

const hasSession = () => Boolean(activeSession());
const live = () => connected();
const canControl = () => connected() && !activeSession().options.viewOnly;

const commands = {
  home: { glyph: 'home', label: 'menu.home', run: () => showStartPage(!state.showStart) },
  newConnection: { glyph: 'plug', label: 'action.newConnection', key: 'Ctrl+N', run: () => addEntry() },
  quickConnect: { glyph: 'play', label: 'action.quickConnect', key: 'Ctrl+K', run: () => { if (state.showStart) showStartPage(false); requestAnimationFrame(() => root.querySelector('[data-quick-address]')?.focus()); } },
  disconnect: { glyph: 'stopSquare', label: 'action.disconnect', key: 'Ctrl+W', enabled: live, run: () => closeSession(state.active) },
  disconnectAll: { glyph: 'disconnectAll', label: 'action.disconnectAll', enabled: () => state.sessions.length > 0, run: disconnectAll },
  reconnect: { glyph: 'serverRestart', label: 'action.reconnect', enabled: () => activeSession()?.status === 'closed', run: () => reconnect(activeSession()) },
  saveToBook: { glyph: 'save', label: 'action.saveToBook', enabled: () => hasSession() && !activeSession().entry && !activeSession().reverse, run: () => addEntry({ ...activeSession().options }) },
  importBook: { glyph: 'importFile', label: 'action.importBook', enabled: () => desktop, run: importBook },
  exportEntry: { glyph: 'exportFile', label: 'action.exportEntry', enabled: () => desktop && Boolean(state.selectedEntry ?? activeSession()?.entry), run: () => exportEntry(state.selectedEntry ?? activeSession()?.entry) },
  listen: { glyph: 'reverseConnect', label: () => (state.listening.listening ? 'action.listenStop' : 'action.listen'), enabled: () => desktop, checked: () => Boolean(state.listening.listening), run: () => (state.listening.listening ? stopListening() : D.listenPopup(app)) },
  knownServers: { glyph: 'fingerprint', label: 'action.knownServers', enabled: () => desktop, run: () => D.knownServersPopup(app) },
  fit: { glyph: 'fitPage', label: 'action.scaleFit', key: 'Ctrl+0', enabled: hasSession, checked: () => activeSession()?.view.scale === 'fit', run: () => setSessionView(activeSession(), { scale: 'fit' }) },
  actual: { glyph: 'zoomReset', label: 'action.scaleActual', key: 'Ctrl+1', enabled: hasSession, checked: () => activeSession()?.view.scale === 'actual', run: () => setSessionView(activeSession(), { scale: 'actual' }) },
  zoomIn: { glyph: 'zoomIn', label: 'action.zoomIn', key: 'Ctrl+=', enabled: hasSession, run: () => zoomBy(1) },
  zoomOut: { glyph: 'zoomOut', label: 'action.zoomOut', key: 'Ctrl+-', enabled: hasSession, run: () => zoomBy(-1) },
  fullscreen: { glyph: 'fullscreen', label: 'action.fullscreen', key: 'F11', enabled: hasSession, checked: () => state.fullscreen, run: () => setFullscreen(!state.fullscreen) },
  viewOnly: { glyph: 'viewOnly', label: 'action.viewOnly', enabled: hasSession, checked: () => Boolean(activeSession()?.options.viewOnly), run: () => setSessionOptions(activeSession(), { viewOnly: !activeSession().options.viewOnly }) },
  ctrlAltDel: { glyph: 'ctrlAltDel', label: 'keys.ctrlAltDel', enabled: canControl, run: () => sendSpecial('ctrlAltDel') },
  sendKeys: { glyph: 'keyboardSend', label: 'action.sendKeys', enabled: canControl, run: () => D.sendKeysPopup(app, activeSession()) },
  clipboard: { glyph: 'clipboardSync', label: 'action.clipboard', enabled: canControl, run: () => D.clipboardPopup(app, activeSession()) },
  files: { glyph: 'fileTransfer', label: 'action.files', key: 'Ctrl+Shift+F', enabled: () => live() && Boolean(activeSession().info?.files), run: () => D.filesPopup(app, activeSession()) },
  chat: { glyph: 'chat', label: 'action.chat', key: 'Ctrl+Shift+C', enabled: () => live() && Boolean(activeSession().info?.chat), run: () => { activeSession().unread = 0; D.chatPopup(app, activeSession()); renderTabs(); } },
  screenshot: { glyph: 'exportImage', label: 'action.screenshot', key: 'Ctrl+Shift+S', enabled: live, run: screenshot },
  recordStart: { glyph: 'recordStart', label: 'action.recordStart', enabled: () => live() && canRecord() && !activeSession().recorder, run: () => toggleRecording() },
  recordStop: { glyph: 'recordStop', label: 'action.recordStop', enabled: () => { const r = activeSession()?.recorder; return Boolean(r) && typeof r !== 'string'; }, run: () => stopRecording(activeSession()) },
  record: { glyph: 'record', label: () => (activeSession()?.recorder ? 'action.recordStop' : 'action.record'), key: 'Ctrl+Shift+R', enabled: () => Boolean(activeSession()?.recorder) || (live() && canRecord()), checked: () => Boolean(activeSession()?.recorder), run: () => toggleRecording() },
  refresh: { glyph: 'refresh', label: 'action.refreshScreen', key: 'F5', enabled: live, run: () => call('vnc_refresh', { id: state.active }).catch(() => {}) },
  sessionOptions: { glyph: 'sessionOptions', label: 'action.sessionOptions', enabled: hasSession, run: () => D.sessionOptionsPopup(app, activeSession()) },
  sessionInfo: { glyph: 'info', label: 'action.sessionInfo', enabled: live, run: () => D.sessionInfoPopup(app, activeSession()) },
  nextTab: { glyph: 'chevronRight', label: 'action.nextTab', key: 'Ctrl+Tab', enabled: () => state.sessions.length > 1, run: () => cycleTab(1) },
  prevTab: { glyph: 'chevronLeft', label: 'action.prevTab', key: 'Ctrl+Shift+Tab', enabled: () => state.sessions.length > 1, run: () => cycleTab(-1) },
  leftPanel: { glyph: 'panelLeft', label: 'action.leftPanel', key: 'Ctrl+Shift+1', checked: () => state.settings.showLeftPanel, enabled: () => !state.showStart, run: () => updateSettings({ showLeftPanel: !state.settings.showLeftPanel }) },
  bottomPanel: { glyph: 'panelBottom', label: 'action.bottomPanel', key: 'Ctrl+J', checked: () => state.settings.showBottomPanel, enabled: () => !state.showStart, run: () => updateSettings({ showBottomPanel: !state.settings.showBottomPanel }) },
  rightPanel: { glyph: 'panelRight', label: 'action.rightPanel', key: 'Ctrl+Shift+2', checked: () => state.settings.showRightPanel, enabled: () => !state.showStart, run: () => updateSettings({ showRightPanel: !state.settings.showRightPanel }) },
  statusBar: { glyph: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => updateSettings({ showStatusBar: !state.settings.showStatusBar }) },
  theme: { glyph: 'palette', label: 'action.themeRandom', run: () => { const id = randomThemeId(state.settings.theme); updateSettings({ theme: id }); notify('info', t('notice.theme', { name: themeName(id, getLanguage()) })); } },
  themeMenu: { glyph: 'chevronDown', label: 'action.themeChoose', run: (ctx) => themeMenu(ctx?.anchor ?? root.querySelector('[data-command="themeMenu"]')) },
  language: { glyph: 'globe', label: 'action.language', key: 'Ctrl+L', run: () => updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }) },
  preferences: { glyph: 'gear', label: 'action.preferences', key: 'Ctrl+,', run: () => D.preferencesPopup(app) },
  about: { glyph: 'info', label: 'action.about', run: () => D.aboutPopup(app) },
  guide: { glyph: 'userGuide', label: 'action.userGuide', key: 'F1', run: () => D.docPopup(app, 'UsersGuide') },
  tutorial: { glyph: 'tutorialDoc', label: 'action.tutorialDoc', run: () => D.docPopup(app, 'Tutorial') },
  welcome: { glyph: 'bulb', label: 'welcome.title', enabled: () => state.showStart, run: openWelcome },
  shortcuts: { glyph: 'keyboard', label: 'action.shortcuts', run: () => D.shortcutsPopup(app, shortcutList()) },
  exit: { glyph: 'exit', label: 'action.exit', key: 'Ctrl+Q', run: exitApp },
};

const labelOf = (id) => { const l = commands[id]?.label; return t(typeof l === 'function' ? l() : l); };
const commandEnabled = (id) => (commands[id]?.enabled ? commands[id].enabled() : true);
function commandTip(id) {
  const c = commands[id];
  if (!c) return '';
  const key = c.key ? ` (${keyLabel(c.key)})` : '';
  return `${labelOf(id)}${key}`;
}

async function run(id, context) {
  const c = commands[id];
  if (!c || !commandEnabled(id)) return;
  closeMenu();
  try { await c.run(context); } catch (e) { notify('error', errorText(e)); }
  renderToolbarState();
}

function cycleTab(step) {
  if (state.sessions.length < 2) return;
  const i = state.sessions.findIndex((s) => s.id === state.active);
  showSession(state.sessions[(i + step + state.sessions.length) % state.sessions.length].id);
}

function shortcutList() {
  return Object.entries(commands).filter(([, c]) => c.key).map(([, c]) => [keyLabel(c.key), typeof c.label === 'function' ? c.label() : c.label, c.glyph])
    .concat([['F8', 'shortcut.sessionMenu', 'menu'], ['Ctrl+Alt+Shift+F', 'shortcut.fullscreenRemote', 'fullscreen'], ['Esc', 'shortcut.escape', 'close']]);
}

/** Keys the window keeps while a remote screen has the keyboard: the session menu and full screen. */
function localHotkey(event, s) {
  if (event.key === 'F8' && !event.ctrlKey && !event.altKey && !event.shiftKey) { sessionMenu(null, s); return true; }
  if (event.ctrlKey && event.altKey && event.shiftKey && event.code === 'KeyF') { run('fullscreen'); return true; }
  if (event.ctrlKey && event.altKey && event.shiftKey && event.code === 'KeyQ') { closeSession(s.id); return true; }
  if (!state.settings.grabKeys) {
    // Window shortcuts win over the remote screen when keys are not grabbed.
    const combo = comboOf(event);
    return Object.values(commands).some((c) => c.key && c.key.toUpperCase() === combo.toUpperCase()) && (onKey(event), true);
  }
  return false;
}

// ───────────────────────── menus and toolbar

const MENUS = {
  connection: ['newConnection', 'quickConnect', '-', 'saveToBook', 'importBook', 'exportEntry', '-', 'reconnect', 'disconnect', 'disconnectAll', '-', 'listen', 'knownServers', '-', 'exit'],
  view: ['fit', 'actual', 'zoomIn', 'zoomOut', 'fullscreen', '-', 'nextTab', 'prevTab', '-', 'leftPanel', 'bottomPanel', 'rightPanel', 'statusBar'],
  session: ['viewOnly', '-', 'ctrlAltDel', 'sendKeys', 'clipboard', '-', 'files', 'chat', 'screenshot', 'record', 'refresh', '-', 'sessionOptions', 'sessionInfo'],
  tools: ['preferences', 'knownServers', '-', 'theme', 'language'],
  help: ['guide', 'tutorial', 'welcome', 'shortcuts', '-', 'about'],
};
const MENU_ICONS = { connection: 'plug', view: 'eye', session: 'monitor', tools: 'key', help: 'question' };

const TOOLBAR = [
  ['newConnection', 'quickBox', 'disconnect'],
  ['fit', 'actual', 'zoomOut', 'zoomIn', 'fullscreen'],
  ['viewOnly', 'ctrlAltDel', 'sendKeys', 'clipboard'],
  ['files', 'chat', 'screenshot', 'refresh'],
  ['recordStart', 'recordStop'],
  ['listen'],
];
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'preferences', 'about'];
const TITLE_PANEL_TOGGLES = ['leftPanel', 'bottomPanel', 'rightPanel'];

function menuItems(ids) {
  return ids.filter((id, i) => id !== '-' || (i > 0 && ids[i - 1] !== '-')).map((id) => (id === '-' ? '-' : {
    label: labelOf(id),
    glyph: commands[id].glyph,
    key: commands[id].key ? keyLabel(commands[id].key) : '',
    disabled: !commandEnabled(id),
    checked: commands[id].checked ? commands[id].checked() : undefined,
    danger: id === 'exit' || id === 'disconnectAll' || id === 'disconnect',
    run: () => run(id),
  }));
}

function openMenu(name, anchor) {
  const button = anchor ?? root.querySelector(`[data-menu="${name}"]`);
  button?.classList.add('open');
  showMenu(menuItems(MENUS[name]), button, { onClose: () => button?.classList.remove('open') });
}

/** F8, the tab's ▾ and the screen's right edge: everything a session offers, in one menu. */
function sessionMenu(anchor, s = activeSession()) {
  if (!s) return;
  if (state.active !== s.id) showSession(s.id);
  const point = anchor ?? root.querySelector(`.session-tab[data-tab="${s.id}"]`) ?? root.querySelector('#center');
  showMenu([
    ...menuItems(['viewOnly', 'fullscreen', '-', 'fit', 'actual', 'zoomIn', 'zoomOut', '-']),
    { title: t('menu.keys'), glyph: 'keyboard', grid: true, columns: 2, items: SPECIAL_KEYS.slice(0, 8).map((k) => ({ label: t(`keys.${k.id}`), glyph: k.glyph, disabled: !canControl(), run: () => sendSpecial(k.id) })) },
    { title: t('action.modifiers'), glyph: 'keyboard', grid: true, columns: 4, items: MODIFIERS.map((m) => ({ label: t(`keys.hold.${m.id}`), glyph: MODIFIER_GLYPHS[m.id], checked: s.viewer.sticky.has(m.keysym), disabled: !canControl(), run: () => { s.viewer.toggleSticky(m.keysym); s.viewer.focus(); } })) },
    '-',
    ...menuItems(['sendKeys', 'clipboard', 'files', 'chat', 'screenshot', 'record', 'refresh', '-', 'sessionOptions', 'sessionInfo', '-', 'reconnect', 'disconnect']),
  ], point, { className: 'session-menu' });
}

/** The pictures of the address book's sort menu and of the held modifier keys: no menu item is without one. */
const SORT_GLYPHS = { name: 'font', recent: 'recent', group: 'group' };
const MODIFIER_GLYPHS = { ctrl: badgeIcon('Ctrl'), alt: badgeIcon('Alt'), shift: badgeIcon('Shft'), win: badgeIcon('Win') };

function themeMenu(anchor) {
  const L = getLanguage();
  const swatch = (th) => `<span class="theme-swatch">${th.swatch.map((c) => `<i style="background:${c}"></i>`).join('')}</span>`;
  const item = (th) => ({ label: themeName(th.id, L), html: swatch(th), checked: state.settings.theme === th.id, run: () => updateSettings({ theme: th.id }) });
  showMenu([
    { label: themeName(SYSTEM, L), glyph: 'sun', checked: state.settings.theme === SYSTEM, run: () => updateSettings({ theme: SYSTEM }) },
    { label: themeName(CUSTOM, L), glyph: 'palette', checked: state.settings.theme === CUSTOM, run: () => updateSettings({ theme: CUSTOM }) },
    '-',
    { grid: true, title: t('pref.darkThemes'), glyph: 'moon', columns: 2, items: DARK_THEMES.map(item) },
    { grid: true, title: t('pref.lightThemes'), glyph: 'sun', columns: 2, items: LIGHT_THEMES.map(item) },
    '-',
    { label: t('action.themeRandom'), glyph: 'dice', run: () => run('theme') },
    { label: t('action.themeSettings'), glyph: 'gear', run: () => D.preferencesPopup(app, 'appearance') },
  ], anchor, { className: 'theme-menu' });
}

function renderShell() {
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel" aria-label="${h(t('panel.book'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" title="${h(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="center-body">
          <div id="view-host" class="view-host">
            <div class="session-tabs" role="tablist"></div>
            <div class="session-host"></div>
          </div>
          <div id="start-page" hidden></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" title="${h(t('tip.bottomSplitter'))}" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel" aria-label="${h(t('panel.bottom'))}"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" title="${h(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${h(t('panel.details'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    <div class="fullscreen-bar" hidden></div>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${h(t('tip.resize'))}" aria-label="${h(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" aria-hidden="true">${icon('grip')}</div>`}`;
  // The views of open sessions survive a full redraw (a language change).
  const hostEl = root.querySelector('.session-host');
  for (const s of state.sessions) hostEl.append(s.viewer.element);
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const home = `<button class="menubar-item menubar-home ${state.showStart ? 'current' : ''}" data-command="home" title="${h(t('tip.home'))}" aria-label="${h(t('menu.home'))}" aria-pressed="${state.showStart}">${icon('home')}<span>${h(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${h(`MyVNCClient v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyVNCClient</span><span class="app-brand-version" data-window-drag>v${h(VERSION)}</span></div>`;
  const s = activeSession();
  const dot = s ? (s.status === 'connected' ? 'on' : s.status === 'closed' ? 'off' : 'wait') : 'off';
  const project = `<span class="app-brand-project ${s ? '' : 'empty'}" data-window-drag title="${h(s ? `${s.title} · ${t(`state.${s.status}`)}` : '')}"><i class="run-dot ${dot}" data-window-drag></i><span class="app-brand-project-name" data-window-drag>${h(s ? sessionTitle(s) : '')}</span></span>`;
  const panels = `<div class="title-panel-toggles" role="group" aria-label="${h(t('menu.view'))}">${TITLE_PANEL_TOGGLES.map((id) => `<button class="tool-button title-toggle" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(commands[id].glyph)}</button>`).join('')}</div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${h(t(key))}" aria-label="${h(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  menubar.innerHTML = brand + home + Object.keys(MENUS).map((name) => `<button class="menubar-item" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${h(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${h(t(`menu.${name}`))}</span></button>`).join('')
    + `${project}<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
}

let toolbarLanguage = null;
function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  toolbarLanguage = getLanguage();
  const plain = (id) => {
    const glyph = id === 'language' ? switchFlag(getLanguage()) : icon(commands[id].glyph);
    return `<button class="tool-button" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${glyph}</button>`;
  };
  const button = (id) => {
    if (id === 'themeSplit') return `<span class="split-button">${plain('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${h(commandTip('themeMenu'))}" aria-label="${h(t('action.themeChoose'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'quickBox') {
      return `<form class="quick-connect" data-quick-form autocomplete="off"><span class="search-box address-box">${icon('hostName')}<input type="text" data-quick-address list="quick-recent" placeholder="${h(t(desktop ? 'quick.placeholder' : 'quick.placeholderWeb'))}" spellcheck="false" aria-label="${h(t('quick.label'))}" title="${h(t('quick.tip'))}" /></span>
        <datalist id="quick-recent">${state.settings.recent.map((r) => `<option value="${h(r)}"></option>`).join('')}</datalist>
        <button class="tool-button tool-labeled" type="submit" data-quick-go title="${h(t('quick.go'))}" aria-label="${h(t('quick.go'))}">${icon('play')}<span>${h(t('quick.go'))}</span></button></form>`;
    }
    if (id === 'disconnect') return `<button class="tool-button tool-labeled danger" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(commands[id].glyph)}<span>${h(labelOf(id))}</span></button>`;
    if (id === 'newConnection') return `<button class="tool-button tool-labeled" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(commands[id].glyph)}<span>${h(t('action.new'))}</span></button>`;
    return plain(id);
  };
  toolbar.innerHTML = `<div class="toolbar-inner">
    <div class="toolbar-left">${TOOLBAR.map((group) => `<div class="tool-group">${group.map(button).join('')}</div>`).join('<span class="tool-sep" aria-hidden="true"></span>')}</div>
    <span class="grow"></span>
    <div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map(button).join('')}</div>
  </div>`;
  renderToolbarState();
  updateMinimumWidth();
}

function renderToolbarState() {
  for (const element of root.querySelectorAll('#toolbar [data-command], #menubar [data-command], .fullscreen-bar [data-command], #right-panel [data-command]')) {
    const id = element.dataset.command;
    if (!commands[id]) continue;
    element.disabled = !commandEnabled(id);
    element.title = id === 'home' ? t('tip.home') : commandTip(id);
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
}

function rowNeed(row) {
  if (!row) return 0;
  const style = getComputedStyle(row);
  const kids = [...row.children].filter((el) => getComputedStyle(el).display !== 'none' && !el.hidden);
  const sum = kids.reduce((total, el) => {
    const s = getComputedStyle(el);
    const grows = parseFloat(s.flexGrow) > 0;
    const width = grows ? parseFloat(s.minWidth) || 0 : Math.max(el.offsetWidth, el.scrollWidth);
    return total + width + (parseFloat(s.marginLeft) || 0) + (parseFloat(s.marginRight) || 0);
  }, 0);
  const gap = parseFloat(style.columnGap) || 0;
  return sum + gap * Math.max(0, kids.length - 1) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
}

/** The window is never narrower than the title row or the toolbar (measured as laid out). */
function updateMinimumWidth() {
  requestAnimationFrame(() => {
    if (state.fullscreen) return;
    const toolbar = root.querySelector('#toolbar');
    if (!toolbar) return;
    const style = getComputedStyle(toolbar);
    const tools = rowNeed(root.querySelector('.toolbar-inner')) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const width = Math.ceil(Math.max(rowNeed(root.querySelector('#menubar')), tools, 960));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    host('set_min_size', { width, height: 640 }).catch(() => {});
  });
}

// ───────────────────────── left: the address book

function panelHeader(glyph, title, fold, extra = '') {
  return `<div class="panel-header">${icon(glyph)}<span>${h(title)}</span>${extra}<button class="icon-button panel-fold" data-command="${fold}" title="${h(commandTip(fold))}" aria-label="${h(labelOf(fold))}">${icon(commands[fold].glyph)}</button></div>`;
}

/** "5 minutes ago" for a time in milliseconds (the address book keeps them so). */
function relativeTime(ms) {
  if (!ms) return t('book.never');
  const seconds = Math.max(0, (Date.now() - ms) / 1000);
  if (seconds < 60) return t('time.justNow');
  if (seconds < 3600) return t('time.minutes', { n: Math.floor(seconds / 60) });
  if (seconds < 86400) return t('time.hours', { n: Math.floor(seconds / 3600) });
  if (seconds < 86400 * 30) return t('time.days', { n: Math.floor(seconds / 86400) });
  return new Date(ms).toLocaleDateString(getLanguage());
}

function entryState(e) {
  const s = state.sessions.find((x) => x.entry === e.id && x.status !== 'closed');
  return s ? s.status : '';
}

function entryRow(e) {
  const st = entryState(e);
  const selected = state.selectedEntry === e.id;
  return `<div class="book-row ${selected ? 'selected' : ''}" data-entry="${h(e.id)}" tabindex="0" role="option" aria-selected="${selected}" title="${h(`${e.name}\n${entryAddress(e)}${e.notes ? `\n${e.notes}` : ''}`)}">
    <span class="book-icon">${icon(st === 'connected' ? 'control' : 'monitor')}${st ? `<i class="run-dot ${st === 'connected' ? 'on' : 'wait'}"></i>` : ''}</span>
    <span class="book-text"><b>${h(e.name)}</b><small class="mono">${h(entryAddress(e))}${e.options?.username ? ` · ${h(e.options.username)}` : ''}</small></span>
    <span class="book-meta"><small class="muted">${h(relativeTime(e.lastConnected))}</small></span>
    <button class="icon-button book-star ${e.favorite ? 'on' : ''}" data-book-action="favorite" data-value="${h(e.id)}" title="${h(t(e.favorite ? 'book.unfavorite' : 'book.favorite'))}" aria-label="${h(t(e.favorite ? 'book.unfavorite' : 'book.favorite'))}" aria-pressed="${Boolean(e.favorite)}">${icon('star')}</button>
    <button class="icon-button" data-book-action="connect" data-value="${h(e.id)}" title="${h(t('book.connect'))}" aria-label="${h(t('book.connect'))}">${icon('play')}</button>
    <button class="icon-button" data-book-action="more" data-value="${h(e.id)}" title="${h(t('book.more'))}" aria-label="${h(t('book.more'))}" aria-haspopup="true">${icon('menu')}</button>
  </div>`;
}

function entryTile(e) {
  const st = entryState(e);
  return `<div class="book-tile ${state.selectedEntry === e.id ? 'selected' : ''}" data-entry="${h(e.id)}" tabindex="0" title="${h(`${e.name}\n${entryAddress(e)}`)}">
    <div class="book-thumb">${e.thumbnail ? `<img src="data:image/jpeg;base64,${e.thumbnail}" alt="" />` : icon('monitor', 'icon big')}${st ? `<i class="run-dot ${st === 'connected' ? 'on' : 'wait'}"></i>` : ''}${e.favorite ? `<span class="tile-star">${icon('star')}</span>` : ''}</div>
    <div class="book-tile-text"><b>${h(e.name)}</b><small class="mono">${h(entryAddress(e))}</small></div>
    <div class="book-tile-actions"><button class="icon-button" data-book-action="connect" data-value="${h(e.id)}" title="${h(t('book.connect'))}" aria-label="${h(t('book.connect'))}">${icon('play')}</button><button class="icon-button" data-book-action="more" data-value="${h(e.id)}" title="${h(t('book.more'))}" aria-label="${h(t('book.more'))}">${icon('menu')}</button></div>
  </div>`;
}

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!panel) return;
  if (!state.settings.showLeftPanel) {
    panel.innerHTML = `<div class="panel-rail"><button class="rail-button panel-fold expand" data-command="leftPanel" title="${h(commandTip('leftPanel'))}" aria-label="${h(labelOf('leftPanel'))}">${icon('panelLeft')}</button>
      <button class="rail-button" data-command="newConnection" title="${h(commandTip('newConnection'))}" aria-label="${h(labelOf('newConnection'))}">${icon('plug')}</button>
      ${state.book.filter((e) => e.favorite).slice(0, 8).map((e) => `<button class="rail-button" data-book-action="connect" data-value="${h(e.id)}" title="${h(`${e.name} (${entryAddress(e)})`)}" aria-label="${h(e.name)}">${icon('star')}<span class="rail-label">${h(e.name.slice(0, 6))}</span></button>`).join('')}</div>`;
    return;
  }
  const focusSearch = document.activeElement?.matches?.('[data-book-search]');
  const caret = focusSearch ? document.activeElement.selectionStart : 0;
  const list = sortedBook();
  const groups = new Map();
  for (const e of list) {
    const g = e.favorite ? '★' : (e.group || '');
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(e);
  }
  // Favourites first, then the groups by name, the computers without a group last.
  const rank = (g) => (g === '★' ? 0 : g ? 1 : 2);
  const ordered = new Map([...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, getLanguage(), { sensitivity: 'base', numeric: true })));
  groups.clear();
  for (const [g, items] of ordered) groups.set(g, items);
  const tiles = state.settings.bookView === 'tiles';
  const body = list.length
    ? [...groups.entries()].map(([g, items]) => `<div class="book-group"><h3>${icon(g === '★' ? 'star' : g ? 'folder' : 'list')}<span>${h(g === '★' ? t('book.favorites') : g || t('book.ungrouped'))}</span><span class="nav-count">${items.length}</span></h3>
        <div class="${tiles ? 'book-tiles' : 'book-list'}" role="listbox">${items.map(tiles ? entryTile : entryRow).join('')}</div></div>`).join('')
    : `<div class="panel-empty">${icon('info')}<span>${h(t(state.book.length ? 'book.noMatch' : 'book.empty'))}</span>${state.book.length ? '' : `<button class="button primary" data-command="newConnection">${icon('plug')}<span>${h(t('action.newConnection'))}</span></button>`}</div>`;
  const listening = state.listening.listening;
  panel.innerHTML = `${panelHeader('addressBook', t('panel.book'), 'leftPanel')}
    <div class="book-tools">
      <span class="search-box compact">${icon('search')}<input type="search" data-book-search value="${h(state.bookFilter)}" placeholder="${h(t('book.search'))}" aria-label="${h(t('book.search'))}" /></span>
      <button class="icon-button" data-command="newConnection" title="${h(commandTip('newConnection'))}" aria-label="${h(labelOf('newConnection'))}">${icon('plug')}</button>
      <button class="icon-button ${tiles ? '' : 'active'}" data-book-view="list" title="${h(t('book.viewList'))}" aria-label="${h(t('book.viewList'))}" aria-pressed="${!tiles}">${icon('list')}</button>
      <button class="icon-button ${tiles ? 'active' : ''}" data-book-view="tiles" title="${h(t('book.viewTiles'))}" aria-label="${h(t('book.viewTiles'))}" aria-pressed="${tiles}">${icon('launcher')}</button>
      <button class="icon-button" data-book-sort title="${h(t('book.sortBy', { by: t(`book.sort.${state.settings.bookSort}`) }))}" aria-label="${h(t('book.sort'))}" aria-haspopup="true">${icon('sort')}</button>
    </div>
    <div class="book-scroll">${body}</div>
    ${desktop ? `<div class="panel-section listen-box ${listening ? 'on' : ''}"><h3>${icon('reverseConnect')}<span>${h(t('listen.title'))}</span><span class="grow"></span><span class="badge ${listening ? 'ok' : 'off'}">${h(listening ? t('listen.on', { port: state.listening.port }) : t('listen.off'))}</span></h3>
      <div class="listen-actions"><button class="button ${listening ? '' : 'primary'}" data-command="listen">${icon(listening ? 'serverStop' : 'reverseConnect')}<span>${h(t(listening ? 'listen.stopShort' : 'listen.startShort'))}</span></button>
      <button class="button" data-command="knownServers">${icon('fingerprint')}<span>${h(t('listen.knownShort'))}</span></button></div></div>` : `<div class="panel-hint">${icon('info')}<span>${h(t('book.webHint'))}</span></div>`}`;
  if (focusSearch) {
    const input = panel.querySelector('[data-book-search]');
    input.focus();
    input.setSelectionRange(caret, caret);
  }
}

function entryMenu(id, anchor) {
  const e = entryById(id);
  if (!e) return;
  state.selectedEntry = id;
  renderLeft();
  if (!activeSession()) renderRight();
  showMenu([
    { label: t('book.connect'), glyph: 'play', run: () => connectEntry(id) },
    { label: t('book.connectViewOnly'), glyph: 'viewOnly', run: async () => { const s = await connectEntry(id); if (s) setSessionOptions(s, { viewOnly: true }); } },
    '-',
    { label: t('book.edit'), glyph: 'edit', run: () => editEntry(id) },
    { label: t('book.duplicate'), glyph: 'duplicate', run: () => duplicateEntry(id) },
    { label: t(e.favorite ? 'book.unfavorite' : 'book.favorite'), glyph: 'star', run: () => toggleFavorite(id) },
    { label: t('book.copyAddress'), glyph: 'copyAddress', run: () => copyText(entryAddress(e)) },
    ...(desktop ? [{ label: t('action.exportEntry'), glyph: 'exportFile', run: () => exportEntry(id) }] : []),
    '-',
    { label: t('book.remove'), glyph: 'trash', danger: true, run: () => removeEntry(id) },
  ], anchor);
}

// ───────────────────────── centre: the sessions

function tabHtml(s) {
  const dot = s.status === 'connected' ? 'on' : s.status === 'closed' ? 'off' : 'wait';
  return `<div class="session-tab ${state.active === s.id ? 'active' : ''}" data-tab="${s.id}" role="tab" aria-selected="${state.active === s.id}" title="${h(`${sessionTitle(s)} · ${t(`state.${s.status}`)}`)}">
    <i class="run-dot ${dot}"></i>${icon(s.reverse ? 'reverseConnect' : s.options.viewOnly ? 'viewOnly' : 'monitor')}<span class="tab-title">${h(s.title)}</span>${s.unread ? `<span class="nav-count warn">${s.unread}</span>` : ''}
    <button class="icon-button tab-menu" data-tab-menu="${s.id}" title="${h(t('tab.menu'))}" aria-label="${h(t('tab.menu'))}" aria-haspopup="true">${icon('chevronDown')}</button>
    ${s.status !== 'connected'
    ? `<button class="icon-button tab-close" data-tab-close="${s.id}" title="${h(t('tab.close'))}" aria-label="${h(t('tab.close'))}">${icon('close')}</button>`
    : `<button class="icon-button tab-close danger" data-tab-close="${s.id}" title="${h(`${t('action.disconnect')} (${keyLabel('Ctrl+W')})`)}" aria-label="${h(t('action.disconnect'))}">${icon('stopSquare')}</button>`}</div>`;
}

function renderTabs() {
  const bar = root.querySelector('.session-tabs');
  if (!bar) return;
  const one = state.sessions.length < 2;
  const nav = (id) => `<button class="icon-button tab-step" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}"${one ? ' disabled' : ''}>${icon(commands[id].glyph)}</button>`;
  bar.innerHTML = state.sessions.map(tabHtml).join('') + `<span class="tab-nav">${nav('prevTab')}${nav('nextTab')}<button class="icon-button tab-add" data-command="newConnection" title="${h(commandTip('newConnection'))}" aria-label="${h(labelOf('newConnection'))}">${icon('plus')}</button></span>`;
  bar.hidden = !state.sessions.length;
  const tab = bar.querySelector('.session-tab.active');
  if (tab) {
    const navWidth = bar.querySelector('.tab-nav')?.offsetWidth ?? 0;
    const left = tab.offsetLeft, right = left + tab.offsetWidth;
    if (left < bar.scrollLeft) bar.scrollLeft = left - 8;
    else if (right > bar.scrollLeft + bar.clientWidth - navWidth) bar.scrollLeft = right - bar.clientWidth + navWidth + 8;
  }
}

function emptyHtml() {
  const recent = state.book.filter((e) => e.lastConnected).sort((a, b) => b.lastConnected - a.lastConnected).slice(0, 6);
  return `<div class="no-session">
    <img src="${APP_ICON}" alt="" class="no-session-icon" />
    <h2>${h(t('empty.title'))}</h2><p class="muted">${h(t(desktop ? 'empty.hint' : 'empty.hintWeb'))}</p>
    <form class="quick-connect big" data-quick-form autocomplete="off"><span class="search-box address-box">${icon('hostName')}<input type="text" data-quick-address list="quick-recent" placeholder="${h(t(desktop ? 'quick.placeholder' : 'quick.placeholderWeb'))}" spellcheck="false" aria-label="${h(t('quick.label'))}" /></span>
      <button class="button primary" type="submit">${icon('play')}<span>${h(t('quick.go'))}</span></button>
      <button class="button" type="button" data-command="newConnection">${icon('plug')}<span>${h(t('action.newConnection'))}</span></button></form>
    ${recent.length ? `<div class="no-session-recent"><h3>${icon('recent')}<span>${h(t('empty.recent'))}</span></h3><div class="recent-cards">${recent.map((e) => `<button class="recent-card" data-book-action="connect" data-value="${h(e.id)}" title="${h(`${e.name} (${entryAddress(e)})`)}"><span class="recent-thumb">${e.thumbnail ? `<img src="data:image/jpeg;base64,${e.thumbnail}" alt="" />` : icon('monitor', 'icon big')}</span><b>${h(e.name)}</b><small class="mono">${h(entryAddress(e))}</small></button>`).join('')}</div></div>` : ''}
  </div>`;
}

function renderCenter() {
  const hostEl = root.querySelector('.session-host');
  if (!hostEl) return;
  renderTabs();
  for (const s of state.sessions) {
    if (s.viewer.element.parentElement !== hostEl) hostEl.append(s.viewer.element);
    s.viewer.element.hidden = s.id !== state.active;
  }
  let empty = hostEl.querySelector('.no-session');
  if (!state.sessions.length) {
    if (!empty) { hostEl.insertAdjacentHTML('beforeend', emptyHtml()); empty = hostEl.querySelector('.no-session'); }
    else empty.outerHTML = emptyHtml();
  } else empty?.remove();
  const s = activeSession();
  if (s) { renderSessionOverlay(s); requestAnimationFrame(() => s.viewer.layout()); }
}

function renderSessionOverlay(s) {
  if (s.status === 'connected') { s.viewer.setOverlay(''); return; }
  if (s.status === 'closed') {
    const c = s.closed ?? {};
    const reason = t(`error.${c.code}`, null, c.code ?? '');
    const left = s.reconnectAt ? Math.max(0, Math.ceil((s.reconnectAt - Date.now()) / 1000)) : 0;
    s.viewer.setOverlay(`<div class="overlay-card closed">${icon(c.code === 'closedByUser' ? 'disconnect' : 'warning', 'icon big')}
      <h3>${h(t('overlay.closed', { name: s.title }))}</h3><p>${h(reason)}</p>${c.detail ? `<p class="muted mono">${h(c.detail)}</p>` : ''}
      ${s.reconnectAt ? `<p class="muted" data-reconnect-left="${s.id}">${h(t('overlay.reconnectIn', { n: left }))}</p>` : ''}
      <div class="overlay-actions">${s.reverse ? '' : `<button class="button primary" data-session-action="reconnect" data-value="${s.id}">${icon('serverRestart')}<span>${h(t('action.reconnect'))}</span></button>`}
        ${s.entry ? `<button class="button" data-book-action="edit" data-value="${h(s.entry)}">${icon('edit')}<span>${h(t('book.edit'))}</span></button>` : ''}
        <button class="button" data-session-action="close" data-value="${s.id}">${icon('close')}<span>${h(t('tab.close'))}</span></button></div></div>`);
    return;
  }
  const stages = ['connecting', 'securing', 'authenticating'];
  const i = Math.max(0, stages.indexOf(s.stage));
  s.viewer.setOverlay(`<div class="overlay-card"><span class="spinner" aria-hidden="true"></span>
    <h3>${h(t('overlay.connecting', { name: s.title }))}</h3>
    <ol class="stage-steps">${stages.map((st, k) => `<li class="${k < i ? 'done' : k === i ? 'now' : ''}">${icon(k < i ? 'check' : k === i ? 'hourglass' : 'dot')}<span>${h(t(`stage.${st}`))}</span></li>`).join('')}</ol>
    <div class="overlay-actions"><button class="button" data-session-action="close" data-value="${s.id}">${icon('close')}<span>${h(t('action.cancel'))}</span></button></div></div>`);
}

// ───────────────────────── right: details

const yes = (v) => t(v ? 'answer.yes' : 'answer.no');

function renderRight() {
  const panel = root.querySelector('#right-panel');
  if (!panel) return;
  const s = activeSession();
  if (!state.settings.showRightPanel) {
    panel.innerHTML = `<div class="panel-rail"><button class="rail-button panel-fold expand" data-command="rightPanel" title="${h(commandTip('rightPanel'))}" aria-label="${h(labelOf('rightPanel'))}">${icon('panelRight')}</button>
      <button class="rail-button" data-command="sessionInfo" title="${h(labelOf('sessionInfo'))}" aria-label="${h(labelOf('sessionInfo'))}">${icon('info')}</button>
      <button class="rail-button" data-command="sessionOptions" title="${h(labelOf('sessionOptions'))}" aria-label="${h(labelOf('sessionOptions'))}">${icon('sessionOptions')}</button></div>`;
    return;
  }
  let body;
  if (s) {
    const i = s.info ?? {};
    const st = s.stats ?? {};
    const v = s.view;
    const o = s.options;
    body = `<div class="panel-section"><h3>${icon('monitor')}<span>${h(t('details.session'))}</span><span class="grow"></span><span class="badge ${s.status === 'connected' ? 'ok' : s.status === 'closed' ? 'bad' : 'info'}">${h(t(`state.${s.status}`))}</span></h3>
      <dl class="about-table details">
        <dt>${icon('hostName')}<span>${h(t('details.address'))}</span></dt><dd class="mono" title="${h(sessionAddress(s))}">${h(sessionAddress(s))}</dd>
        <dt>${icon('tag')}<span>${h(t('details.name'))}</span></dt><dd title="${h(i.name ?? '')}">${h(i.name || '—')}</dd>
        <dt>${icon('monitor')}<span>${h(t('details.size'))}</span></dt><dd>${i.width ? `${i.width}×${i.height}` : '—'}</dd>
        <dt>${icon('shieldLock')}<span>${h(t('details.security'))}</span></dt><dd title="${h(i.security ?? '')}">${h(i.security || '—')}${i.encrypted ? ` <span class="badge ok">${h(t('details.encrypted'))}</span>` : i.security ? ` <span class="badge warn">${h(t('details.plain'))}</span>` : ''}</dd>
        <dt>${icon('encodings')}<span>${h(t('details.protocol'))}</span></dt><dd>${h(i.protocol ? `RFB ${i.protocol}` : '—')}</dd>
        <dt>${icon('encodings')}<span>${h(t('details.encoding'))}</span></dt><dd data-live="encoding">${h(st.encoding || '—')}</dd>
        <dt>${icon('frameRate')}<span>${h(t('details.fps'))}</span></dt><dd data-live="fps">${st.fps != null ? st.fps.toFixed(1) : '—'}</dd>
        <dt>${icon('download')}<span>${h(t('details.in'))}</span></dt><dd data-live="in">${h(formatBytes(st.bytesIn ?? 0))}</dd>
        <dt>${icon('upload')}<span>${h(t('details.out'))}</span></dt><dd data-live="out">${h(formatBytes(st.bytesOut ?? 0))}</dd>
        <dt>${icon('clock')}<span>${h(t('details.time'))}</span></dt><dd data-since="${i.connectedAt ?? 0}">${i.connectedAt ? uptime(i.connectedAt) : '—'}</dd>
      </dl></div>
      <div class="panel-section"><h3>${icon('eye')}<span>${h(t('details.view'))}</span></h3>
        <div class="segmented wide" role="radiogroup" aria-label="${h(t('details.scale'))}">
          <button class="segment" data-command="fit">${icon('fitPage')}<span>${h(t('scale.fit'))}</span></button>
          <button class="segment" data-command="actual">${icon('zoomReset')}<span>${h(t('scale.actual'))}</span></button>
          <button class="segment ${v.scale === 'zoom' ? 'active' : ''}" data-session-action="zoom-menu" data-value="${s.id}">${icon('zoomMenu')}<span>${h(v.scale === 'zoom' ? `${v.zoom}%` : t('scale.zoom'))}</span></button>
        </div>
        <div class="details-toggles">
          <label class="check-row"><input type="checkbox" data-session-opt="viewOnly" ${o.viewOnly ? 'checked' : ''} /><span>${icon('viewOnly')}${h(t('opt.viewOnly'))}</span></label>
          <label class="check-row"><input type="checkbox" data-session-view="smooth" ${v.smooth ? 'checked' : ''} /><span>${icon('quality')}${h(t('view.smooth'))}</span></label>
          <label class="check-row"><input type="checkbox" data-session-opt="clipboard" ${o.clipboard ? 'checked' : ''} /><span>${icon('clipboardSync')}${h(t('opt.clipboard'))}</span></label>
          <label class="check-row"><input type="checkbox" data-session-opt="cursorShape" ${o.cursorShape ? 'checked' : ''} /><span>${icon('cursor')}${h(t('opt.cursorShape'))}</span></label>
        </div>
        <div class="row stack"><span class="row-label">${icon('quality')}<span>${h(t('opt.quality'))}</span></span><span class="row-control"><select data-session-quality data-icon="quality" aria-label="${h(t('opt.quality'))}">${[['low', 2], ['medium', 5], ['high', 8], ['best', 9]].map(([k, q]) => `<option value="${q}" ${o.quality === q ? 'selected' : ''}>${h(t(`quality.${k}`))}</option>`).join('')}${[2, 5, 8, 9].includes(o.quality) ? '' : `<option value="${o.quality}" selected>${o.quality}</option>`}</select></span></div>
        <div class="row stack"><span class="row-label">${icon('palette')}<span>${h(t('opt.color'))}</span></span><span class="row-control"><select data-session-opt-select="color" data-icon="palette" aria-label="${h(t('opt.color'))}">${['full', 'medium', 'low', 'palette'].map((c) => `<option value="${c}" ${o.color === c ? 'selected' : ''}>${h(t(`color.${c}`))}</option>`).join('')}</select></span></div>
      </div>
      <div class="panel-section"><h3>${icon('shield')}<span>${h(t('details.features'))}</span></h3><div class="chips">
        ${[['files', i.files], ['chat', i.chat], ['extClipboard', i.extClipboard], ['qemuKeys', i.qemuKeys], ['extDesktopSize', i.extDesktopSize], ['continuous', i.continuous]].map(([k, on]) => `<span class="chip ${on ? 'on' : 'off'}" title="${h(t(`feature.${k}.tip`))}">${h(t(`feature.${k}`))}</span>`).join('')}</div></div>
      <div class="panel-section details-actions">
        <button class="button" data-command="ctrlAltDel">${icon('ctrlAltDel')}<span>${h(t('keys.ctrlAltDel'))}</span></button>
        <button class="button" data-command="files">${icon('fileTransfer')}<span>${h(t('action.files'))}</span></button>
        <button class="button" data-command="chat">${icon('chat')}<span>${h(t('action.chat'))}</span></button>
        <button class="button" data-command="screenshot">${icon('exportImage')}<span>${h(t('action.screenshot'))}</span></button>
        <button class="button" data-command="sessionOptions">${icon('sessionOptions')}<span>${h(t('action.sessionOptions'))}</span></button>
        <button class="button danger" data-command="disconnect">${icon('stopSquare')}<span>${h(t('action.disconnect'))}</span></button>
      </div>`;
  } else {
    const e = entryById(state.selectedEntry);
    body = e ? `<div class="panel-section"><h3>${icon('monitor')}<span>${h(e.name)}</span></h3>
        <div class="entry-thumb">${e.thumbnail ? `<img src="data:image/jpeg;base64,${e.thumbnail}" alt="" />` : `<span class="muted">${h(t('book.noThumbnail'))}</span>`}</div>
        <dl class="about-table details">
          <dt>${icon('hostName')}<span>${h(t('details.address'))}</span></dt><dd class="mono">${h(entryAddress(e))}</dd>
          <dt>${icon('user')}<span>${h(t('conn.username'))}</span></dt><dd>${h(e.options?.username || '—')}</dd>
          <dt>${icon('password')}<span>${h(t('conn.password'))}</span></dt><dd>${h(t(e.hasPassword ? 'book.passwordSaved' : 'book.passwordNotSaved'))}</dd>
          <dt>${icon('folder')}<span>${h(t('conn.group'))}</span></dt><dd>${h(e.group || '—')}</dd>
          <dt>${icon('shieldLock')}<span>${h(t('conn.encryption'))}</span></dt><dd>${h(t(`encryption.${e.options?.encryption ?? 'prefer'}`))}</dd>
          <dt>${icon('recent')}<span>${h(t('book.lastConnected'))}</span></dt><dd>${h(relativeTime(e.lastConnected))}</dd>
          <dt>${icon('stats')}<span>${h(t('book.connections'))}</span></dt><dd>${e.connections ?? 0}</dd>
        </dl>${e.notes ? `<p class="entry-notes">${h(e.notes)}</p>` : ''}</div>
        <div class="panel-section details-actions">
          <button class="button primary" data-book-action="connect" data-value="${h(e.id)}">${icon('play')}<span>${h(t('book.connect'))}</span></button>
          <button class="button" data-book-action="edit" data-value="${h(e.id)}">${icon('edit')}<span>${h(t('book.edit'))}</span></button>
          <button class="button danger" data-book-action="remove" data-value="${h(e.id)}">${icon('trash')}<span>${h(t('book.remove'))}</span></button>
        </div>`
      : `<div class="panel-empty">${icon('info')}<span>${h(t('details.none'))}</span></div>`;
  }
  panel.innerHTML = `${panelHeader(s ? 'monitor' : 'info', t('panel.details'), 'rightPanel')}<div class="panel-scroll">${body}</div>`;
  renderToolbarState();
}

function uptime(ms) {
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  const hh = Math.floor(sec / 3600);
  const mm = Math.floor((sec % 3600) / 60);
  const ss = sec % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
}

async function refreshStats() {
  const s = activeSession();
  if (!connected(s) || document.hidden) return;
  try {
    const info = await call('vnc_info', { id: s.id });
    s.stats = info.stats ?? s.stats;
    if (info.width) s.info = { ...s.info, ...info, stats: undefined };
  } catch { return; }
  const panel = root.querySelector('#right-panel');
  const put = (k, v) => { const el = panel?.querySelector(`[data-live="${k}"]`); if (el) el.textContent = v; };
  put('encoding', s.stats.encoding || '—');
  put('fps', (s.stats.fps ?? 0).toFixed(1));
  put('in', formatBytes(s.stats.bytesIn ?? 0));
  put('out', formatBytes(s.stats.bytesOut ?? 0));
  renderStatus();
}

// ───────────────────────── bottom: log, chat, transfers

const BOTTOM_TABS = [['log', 'log'], ['chat', 'chat'], ['transfers', 'fileTransfer']];
const LEVEL_ICON = { error: 'error', warn: 'warning', info: 'info', debug: 'bug' };

function logRow(e) {
  const time = new Date(e.at).toLocaleTimeString(getLanguage());
  return `<div class="log-row level-${e.level}" data-level="${e.level}"><span class="log-time">${h(time)}</span><span class="log-level">${icon(LEVEL_ICON[e.level] ?? 'dot')}</span><span class="log-text" title="${h(logText(e))}">${h(logText(e))}</span></div>`;
}

const logVisible = (e) => (state.logFilter.level === 'all' || e.level === state.logFilter.level) && (!state.logFilter.text || logText(e).toLowerCase().includes(state.logFilter.text.toLowerCase()));
const allChat = () => state.sessions.flatMap((s) => s.chat.map((m) => ({ ...m, title: s.title }))).sort((a, b) => a.at - b.at);

function updateBottomCounts() {
  const counts = { log: state.logs.length, chat: allChat().length, transfers: state.transfers.length };
  for (const [id] of BOTTOM_TABS) {
    const el = root.querySelector(`[data-bottom-tab="${id}"] .problem-count`);
    if (el) el.textContent = String(counts[id]);
  }
}

function renderBottom() {
  const panel = root.querySelector('#bottom-panel');
  if (!panel) return;
  const tab = state.settings.bottomTab;
  const counts = { log: state.logs.length, chat: allChat().length, transfers: state.transfers.length };
  const open = state.settings.showBottomPanel;
  const tabs = `<div class="bottom-tabbar">${BOTTOM_TABS.map(([id, glyph]) => `<button class="bottom-tab ${tab === id && open ? 'problems-title' : ''}" data-bottom-tab="${id}" title="${h(t(`bottom.${id}`))}">${icon(glyph)}<span>${h(t(`bottom.${id}`))}</span><span class="problem-count">${counts[id]}</span></button>`).join('')}
    <span class="grow"></span>
    ${open && tab === 'log' ? `<select data-log-level data-icon="filter" aria-label="${h(t('log.level'))}">${['all', 'error', 'warn', 'info', 'debug'].map((l) => `<option value="${l}" ${state.logFilter.level === l ? 'selected' : ''} data-icon="${LEVEL_ICON[l] ?? 'list'}">${h(t(`level.${l}`))}</option>`).join('')}</select>
      <span class="search-box compact">${icon('search')}<input type="search" data-log-search value="${h(state.logFilter.text)}" placeholder="${h(t('log.search'))}" aria-label="${h(t('log.search'))}" /></span>
      <button class="icon-button" data-bottom-action="copy-log" title="${h(t('log.copy'))}" aria-label="${h(t('log.copy'))}">${icon('copy')}</button>
      <button class="icon-button danger" data-bottom-action="clear-log" title="${h(t('log.clear'))}" aria-label="${h(t('log.clear'))}">${icon('logClear')}</button>` : ''}
    ${open && tab === 'chat' ? `<button class="icon-button" data-command="chat" title="${h(labelOf('chat'))}" aria-label="${h(labelOf('chat'))}">${icon('send')}</button>` : ''}
    ${open && tab === 'transfers' ? `<button class="icon-button" data-bottom-action="clear-transfers" title="${h(t('transfer.clear'))}" aria-label="${h(t('transfer.clear'))}">${icon('logClear')}</button>` : ''}
    <button class="icon-button panel-fold" data-command="bottomPanel" title="${h(commandTip('bottomPanel'))}" aria-label="${h(labelOf('bottomPanel'))}">${icon('panelBottom')}</button></div>`;
  if (!open) { panel.innerHTML = tabs; return; }
  let body = '';
  if (tab === 'log') {
    const rows = state.logs.filter(logVisible).slice(-600);
    body = `<div class="log-list" data-log-list>${rows.map(logRow).join('') || `<div class="row empty">${h(t('log.empty'))}</div>`}</div>`;
  } else if (tab === 'chat') {
    body = `<div class="log-list chat-list">${allChat().map((m) => `<div class="log-row ${m.incoming ? 'in' : 'out'}"><span class="log-time">${h(new Date(m.at).toLocaleTimeString(getLanguage()))}</span><span class="log-level">${icon(m.incoming ? 'chat' : 'send')}</span><span class="log-text"><b>${h(m.incoming ? m.title : `${t('chat.me')} → ${m.title}`)}</b> ${h(m.text)}</span></div>`).join('') || `<div class="row empty">${h(t('chat.empty'))}</div>`}</div>`;
  } else {
    body = `<div class="log-list">${state.transfers.map((x) => `<div class="log-row ${x.error ? 'level-error' : ''}"><span class="log-time">${h(new Date(x.at).toLocaleTimeString(getLanguage()))}</span><span class="log-level">${icon(x.upload ? 'upload' : 'download')}</span><span class="log-text" title="${h(`${x.title} · ${x.name}`)}">${h(x.name)}</span><span class="transfer-bar"><i style="width:${x.total ? Math.min(100, (x.done / x.total) * 100) : x.finished ? 100 : 0}%"></i></span><span class="muted transfer-size">${h(formatBytes(x.done))}${x.total ? ` / ${h(formatBytes(x.total))}` : ''}${x.error ? ` · ${h(t(`error.${x.error}`, null, x.error))}` : x.finished ? ` · ${h(t('transfer.done'))}` : ''}</span>${!x.finished ? `<button class="icon-button" data-bottom-action="cancel-transfer" data-session="${x.session}" data-value="${x.id}" title="${h(t('transfer.cancel'))}" aria-label="${h(t('transfer.cancel'))}">${icon('close')}</button>` : ''}</div>`).join('') || `<div class="row empty">${h(t('transfer.empty'))}</div>`}</div>`;
  }
  panel.innerHTML = tabs + body;
  const list = panel.querySelector('.log-list');
  if (list) list.scrollTop = list.scrollHeight;
}

function appendLog(entry) {
  if (!state.settings.showBottomPanel || state.settings.bottomTab !== 'log' || state.showStart) { updateBottomCounts(); return; }
  const list = root.querySelector('[data-log-list]');
  if (!list) return;
  list.querySelector('.row.empty')?.remove();
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
  if (logVisible(entry)) list.insertAdjacentHTML('beforeend', logRow(entry));
  while (list.children.length > 600) list.firstElementChild.remove();
  if (atEnd) list.scrollTop = list.scrollHeight;
  updateBottomCounts();
}

// ───────────────────────── status bar and the full-screen bar

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const s = activeSession();
  const notice = state.notice;
  const i = s?.info ?? {};
  const st = s?.stats ?? {};
  const open = state.sessions.filter((x) => x.status === 'connected').length;
  bar.innerHTML = `
    <span class="status-item ${s?.status === 'connected' ? 'saved' : s?.status === 'closed' ? 'warn' : ''}" title="${h(s ? t(`state.${s.status}`) : t('status.noSession'))}">${icon(s?.status === 'connected' ? 'control' : s ? 'hourglass' : 'monitor')}<span>${h(s ? `${s.title} · ${t(`state.${s.status}`)}` : t('status.noSession'))}</span></span>
    <span class="status-item" title="${h(t('details.size'))}">${icon('monitor')}<span>${h(i.width ? `${i.width}×${i.height}` : '—')}</span></span>
    <span class="status-item" title="${h(t('details.scale'))}">${icon('fitPage')}<span>${h(s ? (s.view.scale === 'fit' ? `${t('scale.fit')} ${Math.round((s.viewer.scale ?? 1) * 100)}%` : s.view.scale === 'actual' ? '100%' : `${s.view.zoom}%`) : '—')}</span></span>
    <span class="status-item" title="${h(t('details.encoding'))}">${icon('encodings')}<span>${h(st.encoding || '—')}</span></span>
    <span class="status-item" title="${h(t('details.fps'))}">${icon('frameRate')}<span>${h(st.fps != null ? `${st.fps.toFixed(1)} fps` : '—')}</span></span>
    <span class="status-item" title="${h(t('details.security'))}">${icon(i.encrypted ? 'shieldLock' : 'shield')}<span>${h(i.security ? `${i.security}${i.encrypted ? '' : ` (${t('details.plain')})`}` : '—')}</span></span>
    ${s?.options.viewOnly ? `<button class="status-item warn" data-command="viewOnly" title="${h(commandTip('viewOnly'))}">${icon('viewOnly')}<span>${h(t('opt.viewOnly'))}</span></button>` : ''}
    ${s?.recorder && typeof s.recorder !== 'string' ? `<button class="status-item rec" data-command="record" title="${h(t('action.recordStop'))}">${icon('record')}<span data-rec>${h(t('status.recording', { time: formatClock(s.recorder.seconds) }))}</span></button>` : ''}
    <span class="status-item" title="${h(t('status.sessions'))}">${icon('monitors')}<span>${h(t('status.open', { n: open }))}</span></span>
    ${state.listening.listening ? `<button class="status-item saved" data-command="listen" title="${h(t('listen.title'))}">${icon('reverseConnect')}<span>${h(t('listen.on', { port: state.listening.port }))}</span></button>` : ''}
    <span class="status-notice ${notice?.kind ?? ''}" title="${h(notice?.text ?? '')}">${notice ? icon(notice.kind === 'error' ? 'error' : notice.kind === 'success' ? 'check' : 'info') : ''}<span>${h(notice?.text ?? '')}</span></span>
    <button class="status-item" data-command="language" title="${h(commandTip('language'))}">${switchFlag(getLanguage())}<span>${getLanguage() === 'ko' ? 'English' : '한국어'}</span></button>
    ${state.settings.statusClock ? `<span class="status-item clock">${icon('clock')}<span data-clock>${h(new Date().toLocaleTimeString(getLanguage()))}</span></span>` : ''}`;
}

const FS_BAR = ['viewOnly', 'ctrlAltDel', 'sendKeys', 'clipboard', 'files', 'chat', 'screenshot', 'recordStart', 'recordStop', 'fit', 'actual'];
function renderFullscreenBar() {
  const bar = root.querySelector('.fullscreen-bar');
  if (!bar) return;
  const s = activeSession();
  bar.hidden = !state.fullscreen || !s || !state.settings.fullscreenBar;
  if (bar.hidden) return;
  bar.innerHTML = `<div class="fs-inner"><i class="run-dot ${s.status === 'connected' ? 'on' : 'off'}"></i><span class="fs-title" title="${h(sessionTitle(s))}">${h(s.title)}</span>
    ${state.sessions.length > 1 ? `<button class="tool-button" data-command="prevTab" title="${h(commandTip('prevTab'))}" aria-label="${h(labelOf('prevTab'))}">${icon('chevronLeft')}</button><button class="tool-button" data-command="nextTab" title="${h(commandTip('nextTab'))}" aria-label="${h(labelOf('nextTab'))}">${icon('chevronRight')}</button>` : ''}
    <span class="tool-sep"></span>${FS_BAR.map((id) => `<button class="tool-button" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(commands[id].glyph)}</button>`).join('')}
    <span class="tool-sep"></span><button class="tool-button" data-command="fullscreen" title="${h(t('action.exitFullscreen'))}" aria-label="${h(t('action.exitFullscreen'))}">${icon('fitPage')}</button>
    <button class="tool-button danger" data-command="disconnect" title="${h(commandTip('disconnect'))}" aria-label="${h(labelOf('disconnect'))}">${icon('stopSquare')}</button>
    <button class="tool-button fs-pin" data-fs-pin title="${h(t('fs.pin'))}" aria-label="${h(t('fs.pin'))}" aria-pressed="${bar.classList.contains('pinned')}">${icon('pin')}</button></div>`;
  renderToolbarState();
}

// ───────────────────────── start page and the screen change

let startCards = null;
let startBackground = null;
let shownScreen = null;
let screenCapture = null;
let bgTimer = 0;

function backgroundColors() {
  const theme = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' };
}

function renderStartPage() {
  const hostEl = root.querySelector('#start-page');
  const scrollTop = hostEl.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  hostEl.innerHTML = startPageHtml(app);
  startCards = startBoard(hostEl.querySelector('.start-board'), {
    saved: state.settings.startLayout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.settings.startLayout = layout; storeSettings(state.settings); },
  });
  hostEl.querySelector('.start-scroll').scrollTop = scrollTop;
  const canvas = hostEl.querySelector('.start-bg');
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => motionFactor(state.settings.motionSpeed), kind: state.settings.animation, vivid: true });
  // A picture of one's own when there is one (and it is chosen); the moving background otherwise.
  const picture = state.settings.backgroundKind === 'image' && Boolean(storedImage());
  paintImage(canvas, picture);
  if (picture) startBackground.stop();
  else if (state.settings.backgroundKind !== 'none') startBackground.start();
  else startBackground.draw();
}

function updateBackgroundState() {
  // The moving background is the start page's only (the main window has none); its strength is a setting.
  root.style.setProperty('--start-bg-opacity', String(state.settings.startBgOpacity / 100));
  if (startBackground) {
    startBackground.setKind(state.settings.animation);
    if (state.showStart && state.settings.backgroundKind === 'animated') startBackground.start(); else startBackground.stop();
  }
  clearInterval(bgTimer);
  // "Auto change": another moving background every so often while the start page shows.
  if (state.settings.animationInterval > 0 && state.settings.backgroundKind === 'animated') bgTimer = setInterval(() => { if (!document.hidden && (state.showStart || !state.sessions.length)) shuffleBackground(); }, state.settings.animationInterval * 1000);
}

function showStartPage(show = true) {
  if (show && state.fullscreen) setFullscreen(false);
  beginScreenChange(show ? 'start' : 'main');
  state.showStart = show;
  renderAll();
}

function beginScreenChange(target) {
  if (screenCapture || shownScreen === null || target === shownScreen || document.hidden) return;
  const options = screenOptions(state.settings, target === 'start');
  if (options.kind === 'none' || (target === 'start' && !state.settings.screenTransitionBack)) return;
  screenCapture = captureScreen(root.querySelector('#workspace'), root);
}

function finishScreenChange(screen) {
  const capture = screenCapture;
  screenCapture = null;
  const from = shownScreen;
  shownScreen = screen;
  if (!capture) return;
  if (screen === from) { dropCapture(capture); return; }
  playScreen(capture.layer, root.querySelector('#workspace'), screenOptions(state.settings, screen === 'start')).catch(() => {}).finally(() => dropCapture(capture));
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'open-main': return showStartPage(false);
    case 'quick': return quickConnect(value);
    case 'connect-entry': return connectEntry(value);
    case 'edit-entry': return editEntry(value);
    case 'session': return showSession(Number(value));
    case 'new': return run('newConnection');
    case 'listen': return run('listen');
    case 'known': return run('knownServers');
    case 'import': return run('importBook');
    case 'guide': return run('guide');
    case 'tutorial': return run('tutorial');
    case 'preferences': return run('preferences');
    case 'effects': return D.preferencesPopup(app, 'effects');
    case 'language': return run('language');
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'arrange': return startCards?.arrange();
    case 'screen-fx': updateSettings({ screenTransition: value }); return notify('info', t('notice.screenFx', { name: t(`fx.kind.${value}`) }));
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': return shuffleBackground();
    case 'background-image': return chooseStartImage();
    default: return undefined;
  }
}

// ───────────────────────── everything

function renderShellClasses() {
  root.classList.toggle('no-status', !state.settings.showStatusBar);
  root.classList.toggle('no-left', !state.settings.showLeftPanel);
  root.classList.toggle('no-right', !state.settings.showRightPanel);
  root.classList.toggle('no-bottom', !state.settings.showBottomPanel);
  root.classList.toggle('on-start', state.showStart);
  root.classList.toggle('fullscreen', state.fullscreen);
  root.classList.toggle('has-sessions', state.sessions.length > 0);
  root.style.setProperty('--bottom-height', `${state.settings.bottomHeight}px`);
  root.style.setProperty('--left-width', `${state.settings.sideWidth}px`);
  root.style.setProperty('--right-width', `${state.settings.sideWidth}px`);
}

function renderAll(full = false) {
  const screen = state.showStart ? 'start' : 'main';
  beginScreenChange(screen);
  if (full) renderShell();
  renderShellClasses();
  renderMenubar();
  if (full || toolbarLanguage !== getLanguage()) renderToolbar(); else renderToolbarState();
  const start = root.querySelector('#start-page');
  const view = root.querySelector('#view-host');
  start.hidden = !state.showStart;
  view.hidden = state.showStart;
  // The tutorial offer belongs to the start page: leaving it closes the offer.
  if (!state.showStart) findPopup('welcome')?.close(null);
  if (state.showStart) renderStartPage(); else { startCards?.destroy(); startCards = null; startBackground?.destroy(); startBackground = null; start.innerHTML = ''; }
  renderLeft();
  renderCenter();
  renderRight();
  renderBottom();
  renderStatus();
  renderFullscreenBar();
  renderToolbarState();
  updateBackgroundState();
  updateMinimumWidth();
  finishScreenChange(screen);
}

// ───────────────────────── input

const comboOf = (event) => {
  const ctrl = isMac ? event.metaKey : event.ctrlKey;
  return `${ctrl ? 'Ctrl+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.altKey ? 'Alt+' : ''}${event.key.length === 1 ? event.key.toUpperCase() : event.key}`;
};

let eventsBound = false;
function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;
  root.addEventListener('click', (event) => {
    const command = event.target.closest('[data-command]');
    if (command && !command.disabled) { event.preventDefault(); run(command.dataset.command, { anchor: command }); return; }
    const menu = event.target.closest('[data-menu]');
    if (menu) { openMenu(menu.dataset.menu, menu); return; }
    const win = event.target.closest('[data-window]');
    if (win && appWindow) {
      if (win.dataset.window === 'minimize') appWindow.minimize().catch(() => {});
      else if (win.dataset.window === 'maximize') appWindow.toggleMaximize().catch(() => {});
      else exitApp();
      return;
    }
    const start = event.target.closest('[data-start]');
    if (start) { onStartAction(start); return; }
    const bookAction = event.target.closest('[data-book-action]');
    if (bookAction) {
      const id = bookAction.dataset.value;
      const act = bookAction.dataset.bookAction;
      if (act === 'connect') connectEntry(id);
      else if (act === 'edit') editEntry(id);
      else if (act === 'remove') removeEntry(id);
      else if (act === 'favorite') toggleFavorite(id);
      else if (act === 'more') entryMenu(id, bookAction);
      return;
    }
    const bookView = event.target.closest('[data-book-view]');
    if (bookView) { updateSettings({ bookView: bookView.dataset.bookView }); return; }
    const sort = event.target.closest('[data-book-sort]');
    if (sort) { showMenu(['name', 'recent', 'group'].map((by) => ({ label: t(`book.sort.${by}`), glyph: SORT_GLYPHS[by], checked: state.settings.bookSort === by, run: () => updateSettings({ bookSort: by }) })), sort); return; }
    const row = event.target.closest('[data-entry]');
    if (row) { state.selectedEntry = row.dataset.entry; renderLeft(); if (!activeSession()) renderRight(); return; }
    const tabClose = event.target.closest('[data-tab-close]');
    if (tabClose) { closeSession(Number(tabClose.dataset.tabClose)); return; }
    const tabMenu = event.target.closest('[data-tab-menu]');
    if (tabMenu) { sessionMenu(tabMenu, state.sessions.find((s) => s.id === Number(tabMenu.dataset.tabMenu))); return; }
    const tab = event.target.closest('[data-tab]');
    if (tab) { showSession(Number(tab.dataset.tab)); return; }
    const sessionAction = event.target.closest('[data-session-action]');
    if (sessionAction) {
      const s = state.sessions.find((x) => x.id === Number(sessionAction.dataset.value));
      const act = sessionAction.dataset.sessionAction;
      if (act === 'reconnect' && s) reconnect(s);
      else if (act === 'close' && s) closeSession(s.id, { ask: false });
      else if (act === 'zoom-menu' && s) showMenu(ZOOM_STEPS.map((z) => ({ label: `${z}%`, glyph: badgeIcon(`${z}%`), checked: s.view.scale === 'zoom' && s.view.zoom === z, run: () => setSessionView(s, { scale: 'zoom', zoom: z }) })), sessionAction, { className: 'zoom-menu' });
      return;
    }
    const pin = event.target.closest('[data-fs-pin]');
    if (pin) { const bar = root.querySelector('.fullscreen-bar'); bar.classList.toggle('pinned'); pin.setAttribute('aria-pressed', String(bar.classList.contains('pinned'))); return; }
    const bottomTab = event.target.closest('[data-bottom-tab]');
    if (bottomTab) {
      const same = state.settings.bottomTab === bottomTab.dataset.bottomTab && state.settings.showBottomPanel;
      updateSettings({ bottomTab: bottomTab.dataset.bottomTab, showBottomPanel: same ? state.settings.showBottomPanel : true });
      renderBottom();
      return;
    }
    const bottomAction = event.target.closest('[data-bottom-action]');
    if (bottomAction) {
      const act = bottomAction.dataset.bottomAction;
      if (act === 'clear-log') { state.logs = []; renderBottom(); }
      else if (act === 'copy-log') copyText(state.logs.filter(logVisible).map((e) => `${new Date(e.at).toISOString()} ${e.level.toUpperCase()} ${logText(e)}`).join('\n'));
      else if (act === 'clear-transfers') { state.transfers = state.transfers.filter((x) => !x.finished); renderBottom(); }
      else if (act === 'cancel-transfer') call('files_cancel', { id: Number(bottomAction.dataset.session), transfer: Number(bottomAction.dataset.value) }).catch(() => {});
    }
  });
  root.addEventListener('dblclick', (event) => {
    const row = event.target.closest('[data-entry]');
    if (row && !event.target.closest('button')) connectEntry(row.dataset.entry);
  });
  root.addEventListener('contextmenu', (event) => {
    const row = event.target.closest('[data-entry]');
    if (row) { event.preventDefault(); entryMenu(row.dataset.entry, { x: event.clientX, y: event.clientY }); return; }
    const tab = event.target.closest('[data-tab]');
    if (tab) { event.preventDefault(); sessionMenu({ x: event.clientX, y: event.clientY }, state.sessions.find((s) => s.id === Number(tab.dataset.tab))); }
  });
  root.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-quick-form]');
    if (!form) return;
    event.preventDefault();
    const input = form.querySelector('[data-quick-address]');
    quickConnect(input.value);
    input.value = '';
  });
  root.addEventListener('change', (event) => {
    const t2 = event.target;
    const s = activeSession();
    if (t2.matches('[data-session-opt]') && s) { setSessionOptions(s, { [t2.dataset.sessionOpt]: t2.checked }); return; }
    if (t2.matches('[data-session-opt-select]') && s) { setSessionOptions(s, { [t2.dataset.sessionOptSelect]: t2.value }); return; }
    if (t2.matches('[data-session-quality]') && s) { setSessionOptions(s, { quality: Number(t2.value), jpeg: true }); return; }
    if (t2.matches('[data-session-view]') && s) { setSessionView(s, { [t2.dataset.sessionView]: t2.checked }); return; }
    if (t2.matches('[data-log-level]')) { state.logFilter.level = t2.value; renderBottom(); return; }
    if (t2.matches('[data-start-toggle]')) { updateSettings({ showStartPage: t2.checked }); return; }
    if (t2.matches('[data-start-random]')) { updateSettings({ animationRandom: t2.checked }); return; }
    if (t2.matches('[data-start-interval]')) { updateSettings({ animationInterval: Number(t2.value) }); return; }
    if (t2.matches('[data-start-fx]')) { updateSettings({ [t2.dataset.startFx]: Number(t2.value) || t2.value }); return; }
    if (t2.matches('[data-start-fx-back]')) updateSettings({ screenTransitionBack: t2.checked });
  });
  root.addEventListener('input', (event) => {
    if (event.target.matches('[data-book-search]')) { state.bookFilter = event.target.value; renderLeft(); return; }
    if (event.target.matches('[data-log-search]')) {
      state.logFilter.text = event.target.value;
      const list = root.querySelector('[data-log-list]');
      if (list) list.innerHTML = state.logs.filter(logVisible).slice(-600).map(logRow).join('');
    }
    if (event.target.matches('[data-start-speed]')) {
      event.target.nextElementSibling.textContent = `${event.target.value}%`;
      state.settings.motionSpeed = Number(event.target.value);
      storeSettings(state.settings);
    }
    if (event.target.matches('[data-start-bg-clear]')) {
      // The start page's background transparency: what the slider shows is 100 − the background's opacity.
      event.target.nextElementSibling.textContent = `${event.target.value}%`;
      state.settings.startBgOpacity = 100 - Number(event.target.value);
      root.style.setProperty('--start-bg-opacity', String(state.settings.startBgOpacity / 100));
      storeSettings(state.settings);
    }
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('[data-entry]')) connectEntry(event.target.dataset.entry);
    if (event.key === 'Delete' && event.target.matches('[data-entry]')) removeEntry(event.target.dataset.entry);
    if (event.key === 'Enter' && event.target.matches('[data-tab]')) showSession(Number(event.target.dataset.tab));
  });
  // Title row: drag to move, double-click to maximize.
  root.addEventListener('mousedown', (event) => {
    if (!appWindow || event.button !== 0 || !event.target.closest('[data-window-drag]')) return;
    if (event.detail === 2) appWindow.toggleMaximize().catch(() => {}); else host('window_drag', {}).catch(() => {});
  });
  root.addEventListener('pointerdown', (event) => {
    if (event.target.closest('[data-resize-grip]') && appWindow) { host('window_drag', { edge: 'SouthEast' }).catch(() => {}); return; }
    const split = event.target.closest('.splitter');
    if (!split || event.button !== 0) return;
    const which = split.dataset.split;
    if ((which === 'left' && !state.settings.showLeftPanel) || (which === 'right' && !state.settings.showRightPanel)) return;
    event.preventDefault();
    const start = which === 'bottom' ? state.settings.bottomHeight : state.settings.sideWidth;
    pointerDrag(event, {
      cursor: which === 'bottom' ? 'row-resize' : 'col-resize',
      move: (dx, dy) => {
        if (which === 'bottom') {
          const max = Math.round(root.querySelector('#center').clientHeight * BOTTOM_MAX_SHARE);
          state.settings.bottomHeight = Math.max(PANEL_MIN.bottom, Math.min(max, start - dy));
        } else {
          state.settings.sideWidth = Math.max(PANEL_MIN.left, Math.min(PANEL_MAX, start + (which === 'left' ? dx : -dx)));
        }
        renderShellClasses();
      },
      end: () => storeSettings(state.settings),
    });
  });
  // The full-screen bar slides down when the pointer reaches the top edge.
  root.addEventListener('pointermove', (event) => {
    if (!state.fullscreen) return;
    const bar = root.querySelector('.fullscreen-bar');
    if (!bar || bar.hidden) return;
    const near = event.clientY < 6 || bar.contains(event.target);
    bar.classList.toggle('show', near || bar.classList.contains('pinned'));
  });
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('fullscreenchange', () => { if (!desktop && !document.fullscreenElement && state.fullscreen) { state.fullscreen = false; renderShellClasses(); renderFullscreenBar(); } });
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.settings.theme === SYSTEM) applyTheme(resolveTheme(SYSTEM, prefersDark())); });
  addEventListener('resize', () => closeMenu());
  setInterval(() => {
    const clock = root.querySelector('[data-clock]');
    if (clock) clock.textContent = new Date().toLocaleTimeString(getLanguage());
    const rec = root.querySelector('[data-rec]');
    const recording = activeSession()?.recorder;
    if (rec && recording?.seconds != null) rec.textContent = t('status.recording', { time: formatClock(recording.seconds) });
    for (const el of root.querySelectorAll('[data-since]')) { const ms = Number(el.dataset.since); if (ms) el.textContent = uptime(ms); }
    for (const el of root.querySelectorAll('[data-reconnect-left]')) {
      const s = state.sessions.find((x) => x.id === Number(el.dataset.reconnectLeft));
      if (s?.reconnectAt) el.textContent = t('overlay.reconnectIn', { n: Math.max(0, Math.ceil((s.reconnectAt - Date.now()) / 1000)) });
    }
  }, 1000);
  setInterval(refreshStats, 2000);
}

function onKey(event) {
  const typing = event.target.closest?.('input, textarea, select');
  const onScreen = event.target.closest?.('.remote-canvas');
  if (onScreen) return; // the screen's own handler sends keys (and keeps its few hotkeys)
  if (event.key === 'Escape') { if (closeTop()) event.preventDefault(); return; }
  if (document.querySelector('.popup-shield.modal') && !event.target.closest('.web-popup')) return;
  const ctrl = isMac ? event.metaKey : event.ctrlKey;
  const combo = comboOf(event);
  if (typing && !ctrl && !/^F\d+$/.test(event.key)) return;
  for (const [id, c] of Object.entries(commands)) {
    if (!c.key) continue;
    const key = c.key;
    if (key.toUpperCase() === combo.toUpperCase() || (key === 'Ctrl+,' && ctrl && event.key === ',') || (key === 'Ctrl+=' && ctrl && (event.key === '=' || event.key === '+'))) {
      event.preventDefault();
      run(id);
      return;
    }
  }
}

// ───────────────────────── start-up

async function trackMaximized() {
  if (!appWindow) return;
  const update = async () => {
    const maximized = await appWindow.isMaximized().catch(() => false);
    if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); renderToolbarState(); }
  };
  await update();
  appWindow.onResized(() => update()).catch(() => {});
}

/** The preferences window (ui/prefswin.js) sends its changes here; this window applies and stores them. */
function listenPreferences() {
  listenEvent('prefs-change', ({ payload }) => {
    if (payload?.op === 'update') updateSettings(payload.patch ?? {});
    else if (payload?.op === 'reset') { resetSettings(); D.refreshWindowContents(app, shortcutList()); }
  }).catch(() => {});
}

export async function boot() {
  randomStartBackground();
  renderShell();
  bindEvents();
  on('event', onSessionEvent);
  on('prompt', onPrompt);
  on('incoming', onIncoming);
  on('open', onOpenRequest);
  await refreshBook();
  state.listening = await call('listen_status').catch(() => ({ listening: false }));
  if (desktop && state.settings.listenAtStart && !state.listening.listening) await startListening();
  log('info', 'log.started', { version: VERSION });
  renderAll();
  trackMaximized();
  host('frontend_ready').catch(() => {});
  onOpenRequest();
  // For the tests and the documents' pictures: run a command, read the state.
  globalThis.__myvnc = { run, state, call, connect, connectEntry, showSession, closeSession, quickConnect, toggleRecording, setSessionView, setSessionOptions, showStartPage, setFullscreen };
  if (desktop) listenPreferences();
  document.documentElement.classList.add('ready');
  // The first video encoder of the process is slow to start: ready it now, not on the first recording.
  setTimeout(() => warmUpRecorder(), 1500);
  // The tutorial offer, over the start page only. Runs with their own settings (the tests, the document
  // pictures) are told not to show it (lib.rs welcome_script).
  if (desktop && state.showStart && state.settings.showWelcome && !globalThis.__MYVNC_NO_WELCOME__) openWelcome();
}

/** The start page's tutorial offer (dialogs.js welcomePopup): the tutorial or the guide, in their windows. */
async function openWelcome() {
  if (!state.showStart) return;
  const choice = await D.welcomePopup(app);
  if (choice === 'tutorial') run('tutorial');
  else if (choice === 'guide') run('guide');
}
