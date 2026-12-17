// Main window of the meeting server: title row (icon · name · version, Home and the menus, the server's
// name, panel toggles, window buttons), toolbar, Navigation (left), the page (centre: Dashboard,
// Meetings, Connections, Scheduled, History, Recordings, the settings pages), Details (right),
// Log · Connections (bottom), status bar; and the start page. The same page runs in the desktop app
// (Tauri, the server inside the program) and as the browser admin console the server serves (/admin).
import { getCurrentWindow, listen as listenEvent } from './platform/tauriapi.js';
import { ApiError, call, hasToken, host, isDesktop, login, logout, logoutAndReload } from './platform/api.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { bindSteppers } from './stepper.js';
import { applyFont, applyTheme, CUSTOM, customTheme, DARK_THEMES, LIGHT_THEMES, randomThemeId, resolveTheme, SYSTEM, themeName } from './themes.js';
import { ANIMATIONS, BOTTOM_TABS, defaultSettings, keepSettingsWith, loadSettings, motionFactor, normalizeSettings, PANEL_MAX, PANEL_MIN, storeSettings, BOTTOM_MAX_SHARE } from './settings.js';
import { escapeHtml, isMac, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { paintImage, pickImage, storedImage } from './ui/bgimage.js';
import { startBoard } from './ui/startboard.js';
import { dashPointerDown, defaultDashLayout, fitDashboard } from './ui/dashlayout.js';
import { captureScreen, dropCapture, playScreen, popupOptions, screenOptions } from './ui/transition.js';
import { areaItems } from './areamenus.js';
import { buttonItems, setContextItems } from './ui/contextmenu.js';
import { closeMenu, closeTop, confirmPopup, findPopup, setPopupEffect, showMenu } from './ui/popups.js';
import { checks, connectionsTable, DEFAULTS, draftProblem, isSettingsPage, PAGE_KEYS, pageHtml, PAGES, roomButtons, setPath, uptime } from './pages.js';
import { refreshStartCards, startPageHtml } from './startpage.js';
import * as D from './dialogs.js';
import { groupPopup, shownOncePopup, totpPopup } from './dialogs-plus.js';
import { RoomWatch } from './roomwatch.js';
import { RULES, dueWords, holdPopup } from './pages-keep.js';

const root = document.querySelector('#app');
const desktop = isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
// What the user arranged (dashboard cards, panels, theme …) is also written to a file at once.
if (desktop) keepSettingsWith((settings) => { void host('data_set', { key: 'windowSettings', value: settings }).catch(() => {}); });
const VERSION = globalThis.__MYMEET_BUILD__?.version ?? '1.0.0';
const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
const h = escapeHtml;
const clone = (value) => JSON.parse(JSON.stringify(value));
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);

const state = {
  settings: loadSettings(),
  status: null,
  config: null,
  draft: null,
  dirty: false,
  /** The desktop program's own settings (start with the computer, start the server): lib.rs program_info. */
  program: null,
  meetings: [],
  clients: [],
  scheduled: [],
  history: [],
  recordings: [],
  /** The accounts (Users page) and the console's sign-in ID. */
  users: [],
  groups: [],
  surveys: [],
  /** The clips and documents on the server (the page content), and the rules' preview, holds and log (retention). */
  clips: [],
  docs: [],
  retention: null,
  /** The survey whose answers are open on the Surveys page. */
  openSurvey: '',
  database: null,
  cluster: null,
  adminUser: '',
  logs: [],
  /** What the right panel shows: { kind: 'meeting' | 'client', id } or null (the server). */
  selected: null,
  historyFilter: '',
  aiTesting: false,
  aiResult: '',
  showStart: false,
  maximized: false,
  minWidth: 0,
  online: true,
  logFilter: { level: 'all', text: '' },
  notice: null,
};
state.showStart = state.settings.showStartPage;
globalThis.__closeLabel = t('window.close');
setPopupEffect((kind) => popupOptions(state.settings, kind));

// ───────────────────────── small helpers

let noticeTimer = 0;
function notify(kind, text) {
  state.notice = { kind, text };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, 6000);
  renderStatus();
}

/** An error's words: "server.bind: the detail" → the words of server.bind, then the detail. */
function errorText(error) {
  const code = String(error?.code ?? error?.message ?? error);
  const [head, ...rest] = code.split(': ');
  const known = t(`error.${head}`, null, '');
  if (known) return rest.length ? `${known} (${rest.map((r) => t(`error.${r}`, null, r)).join(': ')})` : known;
  return t(`error.${code}`, null, code);
}

/** The address others reach this server at: the first one of this computer that is not loopback. */
function primaryAddress() {
  const list = state.status?.addresses ?? [];
  if (state.status?.public === false) return '127.0.0.1';
  const v4 = list.find((a) => !a.includes(':') && !a.startsWith('127.')) ?? list.find((a) => !a.startsWith('127.') && a !== '::1');
  if (!v4) return 'localhost';
  return v4.includes(':') ? `[${v4}]` : v4;
}

/** A full address on this server for one of its paths (the join page, a recording). */
function serverUrl(path = '/') {
  if (!desktop) return `${location.origin}${path}`;
  return `https://${primaryAddress()}:${state.status?.port ?? state.config?.port ?? 47800}${path}`;
}

/** The link that joins a meeting in a browser (the server's join page with the code after #). */
const joinLink = (code) => `${serverUrl('/')}#${code}`;

/** What the dialogs and pages need of the window. */
const app = {
  state,
  desktop,
  version: VERSION,
  call,
  notify,
  errorText,
  primaryAddress,
  serverUrl,
  joinLink,
  watching: () => watching(),
  updateSettings,
  resetSettings,
  copyText: (text) => copyText(text),
  saveText: (text, name) => saveText(text, name),
  readTextFile: (extensions) => host('read_text_file', { extensions }),
  setAutostart: (enabled) => setProgram({ autostart: enabled }).then(() => Boolean(state.program?.autostart)),
};

// ───────────────────────── settings of this window

function updateSettings(patch) {
  const before = state.settings;
  state.settings = normalizeSettings({ ...state.settings, ...patch });
  storeSettings(state.settings);
  if (patch.language && patch.language !== before.language) {
    setLanguage(state.settings.language);
    globalThis.__closeLabel = t('window.close');
    host('set_language', { language: state.settings.language }).catch(() => {});
    renderAll(true);
    D.refreshWindowContents(app, shortcutList());
    return;
  }
  if ('theme' in patch || 'customTheme' in patch) applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
  if (['theme', 'customTheme', 'fontSize'].some((k) => k in patch)) D.refreshWindowContents(app, shortcutList());
  if ('fontSize' in patch) applyFont({ fontWeight: 400, fontStyle: 'normal', ...state.settings });
  if ('refreshSeconds' in patch) schedulePoll();
  updateBackgroundState();
  if (['animation', 'backgroundKind', 'screenTransition', 'animationRandom', 'animationInterval', 'startCardOpacity', 'screenTransitionBack', 'showStartPage'].some((k) => k in patch) && state.showStart) renderStartPage();
  renderShellClasses();
  // A side panel folds to its rail of icons and back, the bottom panel to its tab strip: drawn again.
  if ('showLeftPanel' in patch) renderLeft();
  if ('showRightPanel' in patch) renderRight();
  if ('showBottomPanel' in patch) renderBottom();
  renderStatus();
  renderToolbarState();
}

function resetSettings() {
  const keep = { language: state.settings.language, startLayout: null };
  state.settings = normalizeSettings({ ...defaultSettings(keep.language), ...keep });
  storeSettings(state.settings);
  applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
  applyFont({ fontWeight: 400, fontStyle: 'normal', ...state.settings });
  renderAll(true);
}

// ───────────────────────── server data

async function refreshStatus() {
  try {
    state.status = await call('status');
    state.online = true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { needLogin(); return; }
    state.online = false;
  }
}

async function refreshConfig() {
  state.config = await call('config');
  if (!state.dirty) state.draft = clone(state.config);
}

async function refreshProgram() {
  if (desktop) state.program = await host('program_info').catch(() => state.program);
}

async function refreshLogs() {
  try {
    const after = state.logs.length ? state.logs[state.logs.length - 1].id : 0;
    const more = await call('logs', { after });
    for (const e of more) { state.logs.push(e); appendLog(e); }
    if (state.logs.length > 2000) state.logs.splice(0, state.logs.length - 2000);
  } catch { /* offline */ }
}

/** The live lists: what the pages and panels show. */
async function refreshLists() {
  const [meetings, clients, scheduled] = await Promise.all([call('meetings'), call('clients'), call('scheduled')].map((p) => p.catch(() => null)));
  if (meetings) state.meetings = meetings;
  if (clients) state.clients = clients;
  if (scheduled) state.scheduled = scheduled;
  if (state.selected?.kind === 'meeting' && !state.meetings.some((m) => m.code === state.selected.id)) state.selected = null;
  if (state.selected?.kind === 'client' && !state.clients.some((c) => c.id === state.selected.id)) state.selected = null;
}

async function refreshCluster() { state.cluster = await call('cluster').catch(() => state.cluster); }

/** A test mail to an address the admin gives (the settings as applied). */
async function sendTestMail() {
  const got = await D.askPopup(app, { title: t('mail.test'), glyph: 'mail', hint: t('mail.testTip'), ok: 'mail.send', okGlyph: 'mail', fields: [{ name: 'to', glyph: 'mail', label: 'mail.to', type: 'email', required: true }] });
  if (!got) return;
  try {
    await call('testEmail', { to: got.to });
    notify('success', t('mail.sent', { to: got.to }));
  } catch (e) { notify('error', t('mail.failed', { error: errorText(e) })); }
}

async function testWebhook(id) {
  try {
    const r = await call('testWebhook', { id });
    notify('success', t('webhooks.tested', { status: r.status ?? '' }));
  } catch (e) { notify('error', t('webhooks.testFailed', { error: errorText(e) })); }
}

async function addApiKey() {
  const got = await D.askPopup(app, { title: t('apiKeys.add'), glyph: 'key', hint: t('apiKeys.addHint'), ok: 'apiKeys.make', okGlyph: 'key', fields: [
    { name: 'name', glyph: 'tag', label: 'apiKeys.name', required: true },
    { name: 'scope', glyph: 'shield', label: 'apiKeys.scope', type: 'select', value: 'read', options: [['read', 'apiKeys.scope.read'], ['write', 'apiKeys.scope.write']] },
  ] });
  if (!got) return;
  try {
    const r = await call('createApiKey', got);
    await refreshConfig();
    if (!state.dirty) state.draft = clone(state.config);
    renderAll();
    D.apiKeyShownPopup(app, r.key);
  } catch (e) { notify('error', errorText(e)); }
}

async function deleteApiKey(id) {
  const k = (state.config?.apiKeys ?? []).find((x) => x.id === id);
  if (!k || !(await confirmed('apiKeys.delete', 'confirm.deleteApiKey', { name: k.name }))) return;
  try {
    await call('deleteApiKey', { id });
    await refreshConfig();
    if (!state.dirty) state.draft = clone(state.config);
  } catch (e) { notify('error', errorText(e)); }
  renderAll();
}

async function refreshDatabase() { state.database = await call('database').catch(() => state.database); }

/** Tries the database settings on the page (the draft) without using them. */
async function testDatabase() {
  const d = state.draft ?? {};
  try {
    const r = await call('testDatabase', { dbKind: d.dbKind, dbConnections: d.dbConnections });
    notify('success', t('db.testOk', { engine: t(`db.kind.${r.kind}`), version: r.version }));
  } catch (e) {
    notify('error', t('db.testFailed', { error: errorText(e) }));
  }
}

async function refreshUsers() { state.users = await call('users').catch(() => state.users); }

async function refreshGroups() { state.groups = await call('groups').catch(() => state.groups); }
async function refreshSurveys() { state.surveys = await call('surveys').catch(() => state.surveys); }

async function refreshContent() {
  [state.clips, state.docs] = await Promise.all([call('clips').catch(() => state.clips), call('docs').catch(() => state.docs)]);
}
/** The rules as they stand on the page (applied or not): what they would delete now, the holds, the log. */
async function refreshRetention() {
  const rules = Object.fromEntries(RULES.map(([key]) => [key, state.draft?.[key] ?? state.config?.[key] ?? 0]));
  state.retention = await call('retention', rules).catch(() => state.retention);
}
let dueTimer = 0;
/** A rule was changed: its row says what it would delete (in place: the caret stays). */
function followRules() {
  clearTimeout(dueTimer);
  dueTimer = setTimeout(async () => {
    await refreshRetention();
    for (const [key, what] of RULES) {
      const el = root.querySelector(`[data-due="${what}"]`);
      if (el) { const [text, kind] = dueWords(app, state.draft, key, what); el.textContent = text; el.className = `badge ${kind}`; }
    }
  }, 250);
}

async function refreshHistory() { state.history = await call('history').catch(() => state.history); }
async function refreshRecordings() { state.recordings = await call('recordings').catch(() => state.recordings); }

/** Asks the server how it stands every few seconds (it sends no events): the page follows. */
let pollTimer = 0;
let polling = false;
function schedulePoll() {
  clearInterval(pollTimer);
  pollTimer = setInterval(poll, state.settings.refreshSeconds * 1000);
}
async function poll() {
  if (polling || !started) return;
  polling = true;
  try {
    const seen = () => JSON.stringify([state.status, state.meetings, state.clients, state.scheduled, state.users, state.cluster, state.groups, state.surveys, state.clips, state.docs, state.retention]);
    const before = seen();
    await refreshStatus();
    if (state.online) {
      await Promise.all([refreshLists(), refreshLogs()]);
      const page = state.settings.page;
      if (page === 'history') await refreshHistory();
      if (page === 'recordings' || page === 'storage') await refreshRecordings();
      // People sign up by themselves, and the other servers of the cluster come and go.
      if (page === 'users') await refreshUsers();
      if (page === 'groups') await Promise.all([refreshUsers(), refreshGroups()]);
      if (page === 'surveys') await refreshSurveys();
      if (page === 'content') await refreshContent();
      if (page === 'retention') await refreshRetention();
      if (page === 'integrations') await refreshCluster();
    }
    if (seen() !== before || ['history', 'recordings'].includes(state.settings.page)) renderLive();
    else renderStatus();
  } finally {
    polling = false;
  }
}

// ───────────────────────── commands

const openUrl = (url) => (desktop ? host('open_url', { url }) : Promise.resolve(window.open(url, '_blank', 'noopener')));
const copyText = async (text) => {
  try { await navigator.clipboard.writeText(text); notify('success', t('notice.copied', { text: text.length > 60 ? `${text.slice(0, 60)}…` : text })); } catch { notify('error', t('notice.copyFailed')); }
};

/** A text into a file: the save dialog (desktop) or a download (browser). */
async function saveText(text, name) {
  if (desktop) {
    const path = await host('save_text_file', { text, name }).catch((e) => { notify('error', errorText(e)); return null; });
    if (path) notify('success', t('notice.saved', { path }));
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function startServer() {
  try { await call('start'); notify('success', t('notice.started')); } catch (e) { notify('error', t('notice.startFailed', { error: errorText(e) })); }
  await refreshStatus();
  await refreshLists();
  renderLive();
}

const peopleCount = () => state.meetings.reduce((n, m) => n + m.people.length, 0);

async function stopServer() {
  if (!desktop) {
    // The console runs on the server it would stop: it could not start it again.
    await confirmPopup({ title: t('action.stop'), message: t('confirm.stopWeb'), ok: t('action.ok'), glyph: 'info' });
    return;
  }
  if (peopleCount() && state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('confirm.stopTitle'), message: t('confirm.stop', { n: peopleCount() }), ok: t('action.stop'), cancel: t('action.cancel'), danger: true, glyph: 'serverStop' });
    if (!ok) return;
  }
  await call('stop').catch((e) => notify('error', errorText(e)));
  notify('info', t('notice.stopped'));
  await refreshStatus();
  await refreshLists();
  renderLive();
}

async function restartServer() {
  if (peopleCount() && state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('action.restart'), message: t('confirm.restart', { n: peopleCount() }), ok: t('action.restart'), cancel: t('action.cancel'), danger: true, glyph: 'serverRestart' });
    if (!ok) return;
  }
  try { await call('restart'); notify('success', t('notice.restarted')); } catch (e) { notify('error', errorText(e)); }
  await refreshStatus();
  renderLive();
}

/** The draft as the server takes it: ICE addresses split into a list, empty rows left out. */
function draftForServer() {
  const d = clone(state.draft);
  d.iceServers = (d.iceServers ?? []).map((x) => {
    const urls = String(Array.isArray(x.urls) ? x.urls.join(' ') : x.urls ?? '').split(/[\s,]+/).filter(Boolean);
    const out = { urls: urls.length === 1 ? urls[0] : urls };
    if (x.username) out.username = x.username;
    if (x.credential) out.credential = x.credential;
    return out;
  }).filter((x) => x.urls.length);
  for (const k of ['aiKeySet', 'ssoSecretSet', 'createPasswordSet', 'adminPasswordSet', 'adminDefault']) delete d[k];
  // Webhook events typed as "a, b": a list (empty: every event).
  d.webhooks = (d.webhooks ?? []).map((w) => ({ ...w, events: (Array.isArray(w.events) ? w.events : String(w.events ?? '').split(/[\s,]+/)).filter(Boolean) })).filter((w) => String(w.url ?? '').trim());
  d.clusterPeers = (d.clusterPeers ?? []).filter((p) => String(p.url ?? '').trim());
  for (const k of ['smtpPasswordSet', 'clusterSecretSet', 'apiKeys', 'adminTwoFactorOn', 'ldapPasswordSet', 'scimOn']) delete d[k];
  // Database passwords: sent only when one was typed (the server keeps the one it has otherwise).
  for (const c of Object.values(d.dbConnections ?? {})) {
    delete c.passwordSet;
    if (!c.password) delete c.password;
  }
  return d;
}

async function applyDraft() {
  if (!state.dirty || !state.draft) return;
  const problem = draftProblem(state.draft);
  if (problem) { notify('error', t(problem)); return; }
  const before = state.config;
  try {
    state.config = await call('setConfig', draftForServer());
    state.draft = clone(state.config);
    state.dirty = false;
    notify('success', t('notice.applied'));
    await Promise.all([refreshDatabase(), refreshCluster()]);
    // The console moves with the server when its port changed (the browser is at the old one).
    if (!desktop && before && state.config.port !== before.port) {
      setTimeout(() => { location.href = `${location.protocol}//${location.hostname}:${state.config.port}${location.pathname}`; }, 600);
    }
    await refreshStatus();
  } catch (e) {
    notify('error', t('notice.applyFailed', { error: errorText(e) }));
    await refreshConfig().catch(() => {});
    state.dirty = JSON.stringify(state.draft) !== JSON.stringify(state.config);
  }
  renderAll();
}

function revertDraft() {
  state.draft = clone(state.config);
  state.dirty = false;
  renderAll();
  notify('info', t('notice.reverted'));
}

async function defaultsForPage() {
  const page = state.settings.page;
  if (!isSettingsPage(page) || !PAGE_KEYS[page]?.length) return;
  const ok = await confirmPopup({ title: t('action.defaultsPage'), message: t('confirm.defaults', { page: t(`page.${page}`) }), ok: t('action.defaultsPage'), cancel: t('action.cancel'), glyph: 'refresh' });
  if (!ok) return;
  for (const key of PAGE_KEYS[page]) state.draft[key] = clone(DEFAULTS[key]);
  markDirty();
  renderCenter();
}

async function endMeeting(code) {
  const m = state.meetings.find((x) => x.code === code);
  if (state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('action.endMeeting'), message: t('confirm.endMeeting', { title: m?.title || code, n: m?.people.length ?? 0 }), ok: t('action.endMeeting'), cancel: t('action.cancel'), danger: true, glyph: 'endCall' });
    if (!ok) return;
  }
  try { await call('end', { code }); notify('success', t('notice.ended', { title: m?.title || code })); } catch (e) { notify('error', errorText(e)); }
  await refreshLists();
  renderLive();
}

async function endAll() {
  if (!state.meetings.length) return;
  const ok = await confirmPopup({ title: t('action.endAll'), message: t('confirm.endAll', { n: state.meetings.length }), ok: t('action.endAll'), cancel: t('action.cancel'), danger: true, glyph: 'endCall' });
  if (!ok) return;
  for (const m of state.meetings) await call('end', { code: m.code }).catch(() => {});
  notify('success', t('notice.endedAll'));
  await refreshLists();
  renderLive();
}

async function kick(id) {
  const c = state.clients.find((x) => x.id === id);
  const p = state.meetings.flatMap((m) => m.people).find((x) => x.id === id);
  const name = c?.name || p?.name || c?.address || String(id);
  if (state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('action.disconnect'), message: t('confirm.kick', { name }), ok: t('action.disconnect'), cancel: t('action.cancel'), danger: true, glyph: 'disconnect' });
    if (!ok) return;
  }
  try { await call('kick', { id }); notify('success', t('notice.kicked', { name })); } catch (e) { notify('error', errorText(e)); }
  setTimeout(() => refreshLists().then(renderLive), 300);
}

// ───────────────────────── the console's sign-in, the accounts

/** The desktop window signs in once a run (kept for this window in sessionStorage). */
const SIGNED_KEY = 'mynetmeetingserver.signedIn';
const desktopSignedIn = () => { try { return Boolean(sessionStorage.getItem(SIGNED_KEY)); } catch { return false; } };

async function refreshAdmin() {
  const a = await call('adminAccount').catch(() => null);
  if (a) { state.adminUser = a.user; state.adminDefault = a.default; }
}

/** Log out: the console asks for the ID and password again. */
async function signOut() {
  closeRoom();
  if (state.dirty && !await confirmPopup({ title: t('action.signOut'), message: t('confirm.signOutDirty'), ok: t('action.signOut'), cancel: t('action.cancel'), danger: true, glyph: 'logOff' })) return;
  try { sessionStorage.removeItem(SIGNED_KEY); } catch { /* private mode */ }
  logoutAndReload();
}

/** A new ID and/or password for the console. */
async function changeAdminAccount() {
  const r = await D.adminAccountPopup(app, state.adminUser || 'admin');
  if (!r) return;
  try {
    const a = await call('setAdminAccount', r);
    state.adminUser = a.user;
    state.adminDefault = a.default;
    notify('success', t('notice.adminAccountSaved', { user: a.user }));
  } catch (e) { notify('error', errorText(e)); }
  renderAll();
}

async function addUser() {
  const r = await D.userPopup(app);
  if (!r) return;
  try { await call('addUser', r); notify('success', t('notice.userAdded', { user: r.login || r.email })); } catch (e) { notify('error', errorText(e)); }
  await refreshUsers();
  renderAll();
}

async function editUser(id) {
  const a = state.users.find((u) => u.id === id);
  if (!a) return;
  const r = await D.userPopup(app, a);
  if (!r) return;
  try { await call('setUser', { id, ...r }); notify('success', t('notice.userSaved', { user: r.login || r.email })); } catch (e) { notify('error', errorText(e)); }
  await refreshUsers();
  renderAll();
}

async function deleteUser(id) {
  const a = state.users.find((u) => u.id === id);
  if (!a) return;
  const ok = await confirmPopup({ title: t('users.delete'), message: t('confirm.deleteUser', { user: a.login || a.email }), ok: t('users.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' });
  if (!ok) return;
  try { await call('deleteUser', { id }); } catch (e) { notify('error', errorText(e)); }
  await refreshUsers();
  renderAll();
}

/** A user who lost the phone and the recovery codes: the second step is turned off. */
async function resetUserTwoFactor(id) {
  const a = state.users.find((u) => u.id === id);
  if (!a) return;
  const user = a.login || a.email;
  if (!(await confirmed('users.resetTwoFactor', 'confirm.resetTwoFactor', { user }, 'lockOpen'))) return;
  try { await call('resetTwoFactor', { id }); notify('success', t('notice.twoFactorReset', { user })); } catch (e) { notify('error', errorText(e)); }
  await refreshUsers();
  renderAll();
}

// ───────────────────────── groups, surveys

async function editGroup(id = '') {
  await Promise.all([refreshUsers(), refreshGroups()]);
  const r = await groupPopup(app, id ? state.groups.find((g) => g.id === id) : null);
  if (!r) return;
  try { const g = await call('saveGroup', r); notify('success', t('notice.groupSaved', { name: g.name })); } catch (e) { notify('error', errorText(e)); }
  await refreshGroups();
  renderAll();
}

async function deleteGroup(id) {
  const g = state.groups.find((x) => x.id === id);
  if (!g || !(await confirmed('groups.delete', 'confirm.deleteGroup', { name: g.name }))) return;
  await call('deleteGroup', { id }).catch((e) => notify('error', errorText(e)));
  await refreshGroups();
  renderAll();
}

async function deleteContent(list, command, id) {
  const x = state[list].find((c) => c.id === id);
  if (!x || !(await confirmed('action.delete', `confirm.${command}`, { title: x.title || t('content.untitled'), name: x.by }))) return;
  await call(command, { id }).catch((e) => notify('error', errorText(e)));
  await refreshContent();
  renderCenter();
}

async function addHold() {
  const r = await holdPopup(app, await call('holdTargets'));
  if (!r) return;
  try { await call('addHold', r); notify('success', t('notice.holdAdded')); } catch (e) { notify('error', errorText(e)); }
  await refreshRetention();
  renderCenter();
}

async function liftHold(id) {
  const x = state.retention?.holds.find((k) => k.id === id);
  if (!x || !(await confirmed('holds.lift', 'confirm.liftHold', { name: x.name || t('holds.kind.all') }, 'lockOpen'))) return;
  await call('liftHold', { id }).catch((e) => notify('error', errorText(e)));
  await refreshRetention();
  renderCenter();
}

const fileName = (text) => String(text || 'meeting').replace(/[\\/:*?"<>|]/g, '_');

async function saveSurvey(id) {
  const s = state.surveys.find((x) => x.id === id);
  if (s) await saveText(`\ufeff${s.csv}`, `survey-${fileName(s.title || s.code)}.csv`);
}

async function deleteSurvey(id) {
  const s = state.surveys.find((x) => x.id === id);
  if (!s || !(await confirmed('action.delete', 'confirm.deleteSurvey', { title: s.form.title || s.title }))) return;
  await call('deleteSurvey', { id }).catch((e) => notify('error', errorText(e)));
  await refreshSurveys();
  renderCenter();
}

async function savePolls(value) {
  const [code, startedAt] = splitValue(value);
  try {
    const csv = await call('polls', { code, startedAt });
    await saveText(`\ufeff${csv}`, `polls-${code}-${new Date(startedAt).toISOString().slice(0, 10)}.csv`);
  } catch (e) { notify('error', errorText(e)); }
}

// ───────────────────────── the console's second step, the directory, provisioning

async function afterSecurityChange() {
  await refreshConfig().catch(() => {});
  renderAll();
}

async function turnTotpOn() {
  try {
    const start = await call('adminTotpStart');
    const done = await totpPopup(app, start, (code) => call('adminTotpOn', { code }));
    if (done) await shownOncePopup(app, { title: t('twoFactor.recovery'), hint: t('twoFactor.recoveryHint'), lines: done.recovery, name: 'mynetmeetingserver-recovery-codes.txt' });
  } catch (e) { notify('error', errorText(e)); }
  await afterSecurityChange();
}

async function turnTotpOff() {
  const got = await D.askPopup(app, { title: t('twoFactor.turnOff'), glyph: 'lockOpen', hint: t('twoFactor.offHint'), ok: 'twoFactor.turnOff', okGlyph: 'lockOpen', fields: [{ name: 'code', glyph: 'key', label: 'twoFactor.codeOrRecovery', required: true }] });
  if (!got) return;
  try { await call('adminTotpOff', got); notify('info', t('notice.twoFactorOff')); } catch (e) { notify('error', errorText(e)); }
  await afterSecurityChange();
}

/** Looks someone up in the directory with the settings on the page (the draft), without using them. */
async function testDirectory() {
  const got = await D.askPopup(app, { title: t('directory.test'), glyph: 'network', hint: t('directory.testHint'), ok: 'directory.test', okGlyph: 'search', fields: [{ name: 'login', glyph: 'user', label: 'directory.login', required: true }] });
  if (!got) return;
  const settings = Object.fromEntries(Object.entries(state.draft).filter(([k]) => k.startsWith('ldap') && k !== 'ldapPasswordSet'));
  try {
    const { found } = await call('testLdap', { ...settings, login: got.login });
    if (found) notify('success', t('directory.found', { name: found.name || found.login, email: found.email || '—', groups: (found.groups ?? []).join(', ') || '—' }));
    else notify('error', t('directory.notFound', { login: got.login }));
  } catch (e) { notify('error', t('directory.failed', { error: errorText(e) })); }
}

async function makeScimToken() {
  if (state.config?.scimOn && !(await confirmed('scim.replace', 'confirm.scimReplace', {}, 'key'))) return;
  try {
    const r = await call('createScimToken');
    await afterSecurityChange();
    await shownOncePopup(app, { title: t('scim.shownTitle'), hint: t('scim.shownHint'), lines: [r.url, r.token], name: 'scim.txt' });
  } catch (e) { notify('error', errorText(e)); }
}

async function deleteScimToken() {
  if (!(await confirmed('scim.delete', 'confirm.scimDelete', {}, 'close'))) return;
  await call('deleteScimToken').catch((e) => notify('error', errorText(e)));
  await afterSecurityChange();
}

/** The caption and chapter files of a recording, in a menu. */
function recordingFiles(target, id) {
  const r = state.recordings.find((x) => x.id === id);
  if (!r) return;
  const items = [['files.srt', 'captions', r.srtUrl, 'srt'], ['files.vtt', 'captions', r.vttUrl, 'vtt'], ['files.chapters', 'list', r.chaptersUrl, 'chapters.txt'], ['files.chaptersVtt', 'list', r.chaptersVttUrl, 'chapters.vtt']].filter(([, , url]) => url)
    .map(([label, glyph, url, ext]) => ({ label: t(label), glyph, run: () => saveFromServer(url, `${fileName(r.title || r.code)}.${ext}`) }));
  showMenu(items, target);
}

/** A text file of this server: a download (browser) or the save dialog (desktop). */
async function saveFromServer(path, name) {
  if (!desktop) return download(path, name);
  try {
    const response = await fetch(serverUrl(path));
    return await saveText(await response.text(), name);
  } catch {
    return copyText(serverUrl(path));
  }
}

/** Sets a secret (or clears it): admin password, meeting-creation password, AI key. */
async function setSecret(kind) {
  const value = await D.secretPopup(app, kind);
  if (value == null) return;
  const args = { admin: { adminPassword: value }, create: { createPassword: value }, aiKey: { aiKey: value }, ssoSecret: { ssoClientSecret: value }, smtp: { smtpPassword: value }, cluster: { clusterSecret: value }, ldap: { ldapBindPassword: value } }[kind];
  try {
    state.config = await call('setConfig', args);
    if (!state.dirty) state.draft = clone(state.config);
    notify('success', t('notice.secretSaved'));
  } catch (e) { notify('error', errorText(e)); }
  renderAll();
}

async function clearSecret(kind) {
  const ok = await confirmPopup({ title: t('secret.clear'), message: t(`confirm.clear.${kind}`), ok: t('secret.clear'), cancel: t('action.cancel'), danger: true, glyph: 'trash' });
  if (!ok) return;
  const args = { admin: { clearAdminPassword: true }, create: { createPassword: '' }, aiKey: { aiKey: '' }, ssoSecret: { ssoClientSecret: '' }, smtp: { smtpPassword: '' }, cluster: { clusterSecret: '' }, ldap: { ldapBindPassword: '' } }[kind];
  try {
    state.config = await call('setConfig', args);
    if (!state.dirty) state.draft = clone(state.config);
  } catch (e) { notify('error', errorText(e)); }
  renderAll();
}

/** The desktop program's own settings: { autostart } or { startServer }. */
async function setProgram(patch) {
  if (!desktop) return;
  try {
    if ('autostart' in patch) await host('set_autostart', { on: Boolean(patch.autostart) });
    if ('startServer' in patch) await host('data_set', { key: 'startServer', value: Boolean(patch.startServer) });
  } catch (e) { notify('error', errorText(e)); }
  await refreshProgram();
  D.refreshPreferences(app);
  if (state.settings.page === 'startup' && !state.showStart) renderCenter();
}

async function newCertificate() {
  const ok = await confirmPopup({ title: t('cert.new'), message: t('confirm.newCertificate'), ok: t('cert.new'), cancel: t('action.cancel'), danger: true, glyph: 'certificate' });
  if (!ok) return;
  try { await call('newCertificate'); notify('success', t('notice.newCertificate')); } catch (e) { notify('error', errorText(e)); }
  await refreshStatus();
  renderAll();
}

async function importCertificate() {
  const pem = await D.certificatePopup(app);
  if (!pem) return;
  try { await call('importCertificate', pem); notify('success', t('notice.certificateImported')); } catch (e) { notify('error', errorText(e)); }
  await refreshStatus();
  renderAll();
}

async function testAi() {
  state.aiTesting = true;
  state.aiResult = t('ai.testing');
  renderCenter();
  const d = state.draft ?? {};
  try {
    const r = await call('testAi', { aiUrl: d.aiUrl ?? '', aiModel: d.aiModel ?? '' });
    state.aiResult = t('ai.testOk', { text: r.text, ms: r.ms });
    notify('success', state.aiResult);
  } catch (e) {
    state.aiResult = t('ai.testFailed', { error: errorText(e) });
    notify('error', state.aiResult);
  }
  state.aiTesting = false;
  renderCenter();
}

const splitValue = (value) => { const i = value.lastIndexOf('|'); return [value.slice(0, i), Number(value.slice(i + 1))]; };

async function showSummary(value) {
  const [code, startedAt] = splitValue(value);
  try {
    const text = await call('summary', { code, startedAt });
    const f = state.history.find((x) => x.code === code && x.startedAt === startedAt);
    D.textPopup(app, { title: t('summary.title', { title: f?.title || code }), text, name: `summary-${code}.md` });
  } catch (e) { notify('error', errorText(e)); }
}

async function saveAttendance(value) {
  const [code, startedAt] = splitValue(value);
  try {
    const csv = await call('attendance', { code, startedAt });
    await saveText(`\ufeff${csv}`, `attendance-${code}-${new Date(startedAt).toISOString().slice(0, 10)}.csv`);
  } catch (e) { notify('error', errorText(e)); }
}

/** A recording (or its transcript) from this server: the browser downloads it with the link's key. */
function download(path, name) {
  const a = Object.assign(document.createElement('a'), { href: path, download: name });
  document.body.append(a);
  a.click();
  a.remove();
}

function goPage(id) {
  closeMenu();
  if (state.showStart) showStartPage(false);
  updateSettings({ page: id });
  renderAll();
  if (id === 'history') refreshHistory().then(renderCenter);
  if (id === 'recordings' || id === 'storage') refreshRecordings().then(renderCenter);
  if (id === 'users') refreshUsers().then(renderCenter);
  if (id === 'groups') Promise.all([refreshUsers(), refreshGroups()]).then(renderCenter);
  if (id === 'surveys') refreshSurveys().then(renderCenter);
  if (id === 'content') refreshContent().then(renderCenter);
  if (id === 'retention') refreshRetention().then(renderCenter);
  if (id === 'integrations') refreshCluster().then(renderLive);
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

/** `people`: from the tray, which knows the number also before the sign-in. */
async function exitApp({ people = peopleCount() } = {}) {
  if (desktop) {
    if (people && state.settings.confirmDisconnect) {
      const ok = await confirmPopup({ title: t('confirm.exitTitle'), message: t('confirm.exit', { n: people }), ok: t('action.exit'), cancel: t('action.cancel'), danger: true, glyph: 'exit' });
      if (!ok) return;
    }
    host('app_exit').catch(() => {});
  } else {
    logoutAndReload();
  }
}

/** The settings (without passwords and the AI key) as a JSON file. */
async function exportSettings() {
  await saveText(JSON.stringify(draftForServer(), null, 2), 'mynetmeetingserver-settings.json');
}

/** Reads a settings file into the draft (Apply sends it; passwords and the AI key stay as they are). */
function importSettings() {
  const take = (text, name) => {
    try {
      const data = JSON.parse(text);
      if (!data || typeof data !== 'object' || !('port' in data)) throw new Error('format');
      const keys = Object.values(PAGE_KEYS).flat().concat(['name']);
      for (const k of keys) if (k in data) state.draft[k] = clone(data[k]);
      markDirty();
      if (state.showStart) showStartPage(false);
      renderAll();
      notify('success', t('notice.imported', { name }));
    } catch {
      notify('error', t('notice.importFailed', { name }));
    }
  };
  if (desktop) {
    host('read_text_file', { extensions: ['json'] }).then((text) => { if (text != null) take(text, 'json'); }).catch((e) => notify('error', errorText(e)));
    return;
  }
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (file) take(await file.text(), file.name);
  });
  input.click();
}

const running = () => Boolean(state.status?.listening);
const commands = {
  home: { glyph: 'home', label: 'menu.home', run: () => showStartPage(!state.showStart) },
  start: { glyph: 'serverStart', label: 'action.start', key: 'F5', enabled: () => desktop && state.status && !running(), run: startServer },
  stop: { glyph: 'serverStop', label: 'action.stop', key: 'Shift+F5', enabled: () => running(), run: stopServer },
  restart: { glyph: 'serverRestart', label: 'action.restart', key: 'Ctrl+Shift+F5', enabled: () => running(), run: restartServer },
  apply: { glyph: 'save', label: 'action.apply', key: 'Ctrl+S', enabled: () => state.dirty, run: applyDraft },
  revert: { glyph: 'undo', label: 'action.revert', key: 'Ctrl+Z', enabled: () => state.dirty, run: revertDraft },
  defaultsPage: { glyph: 'refresh', label: 'action.defaultsPage', enabled: () => isSettingsPage(state.settings.page) && !state.showStart && Boolean(PAGE_KEYS[state.settings.page]?.length), run: defaultsForPage },
  exportSettings: { glyph: 'exportFile', label: 'action.exportSettings', enabled: () => Boolean(state.draft), run: exportSettings },
  importSettings: { glyph: 'importFile', label: 'action.importSettings', enabled: () => Boolean(state.draft), run: importSettings },
  endAll: { glyph: 'endCall', label: 'action.endAll', enabled: () => state.meetings.length > 0, run: endAll },
  clearHistory: { glyph: 'clearHistory', label: 'action.clearHistory', enabled: () => state.history.length > 0 || state.settings.page !== 'history', run: () => onPageAction({ dataset: { pageAction: 'clear-history' } }) },
  adminPassword: { glyph: 'admin', label: 'action.adminAccount', run: changeAdminAccount },
  signOut: { glyph: 'logOff', label: 'action.signOut', run: signOut },
  addUser: { glyph: 'userAdd', label: 'users.add', run: addUser },
  createPassword: { glyph: 'password', label: 'action.createPassword', run: () => setSecret('create') },
  newCertificate: { glyph: 'certificate', label: 'cert.new', run: newCertificate },
  importCertificate: { glyph: 'importFile', label: 'cert.import', run: importCertificate },
  testAi: { glyph: 'aiSummary', label: 'ai.testNow', enabled: () => !state.aiTesting, run: () => { goPage('ai'); return testAi(); } },
  copyAddress: { glyph: 'copyAddress', label: 'action.copyAddress', run: () => copyText(serverUrl('/')) },
  openJoinPage: { glyph: 'webViewer', label: 'action.openJoinPage', enabled: () => running(), run: () => openUrl(desktop ? `https://localhost:${state.status.port}/` : `${location.origin}/`) },
  webConsole: { glyph: 'webAdmin', label: 'action.webConsole', enabled: () => desktop && running(), run: () => openUrl(`https://localhost:${state.status.port}/admin/`) },
  openFolder: { glyph: 'folderOpen', label: 'action.openDataFolder', enabled: () => desktop && Boolean(state.status?.dataDir), run: () => host('open_path', { path: state.status.dataDir, reveal: false }) },
  refresh: { glyph: 'refresh', label: 'action.refresh', key: 'Ctrl+R', run: async () => { await reloadAll(); notify('info', t('notice.refreshed')); } },
  leftPanel: { glyph: 'panelLeft', label: 'action.leftPanel', key: 'Ctrl+1', checked: () => state.settings.showLeftPanel, enabled: () => !state.showStart, run: () => updateSettings({ showLeftPanel: !state.settings.showLeftPanel }) },
  bottomPanel: { glyph: 'panelBottom', label: 'action.bottomPanel', key: 'Ctrl+J', checked: () => state.settings.showBottomPanel, enabled: () => !state.showStart, run: () => updateSettings({ showBottomPanel: !state.settings.showBottomPanel }) },
  rightPanel: { glyph: 'panelRight', label: 'action.rightPanel', key: 'Ctrl+2', checked: () => state.settings.showRightPanel, enabled: () => !state.showStart, run: () => updateSettings({ showRightPanel: !state.settings.showRightPanel }) },
  statusBar: { glyph: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => updateSettings({ showStatusBar: !state.settings.showStatusBar }) },
  arrange: { glyph: 'autoArrange', label: 'action.arrange', key: 'Ctrl+Shift+A', run: arrangePanels },
  foldAll: { glyph: 'chevronUp', label: 'action.foldAll', enabled: () => !state.showStart, run: () => foldAll(true) },
  unfoldAll: { glyph: 'chevronDown', label: 'action.unfoldAll', enabled: () => !state.showStart, run: () => foldAll(false) },
  theme: { glyph: 'palette', label: 'action.themeRandom', run: () => { const id = randomThemeId(state.settings.theme); updateSettings({ theme: id }); notify('info', t('notice.theme', { name: themeName(id, getLanguage()) })); } },
  themeMenu: { glyph: 'chevronDown', label: 'action.themeChoose', run: (ctx) => themeMenu(ctx?.anchor ?? root.querySelector('[data-command="themeMenu"]')) },
  language: { glyph: 'globe', label: 'action.language', key: 'Ctrl+L', run: () => updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }) },
  preferences: { glyph: 'gear', label: 'action.preferences', key: 'Ctrl+,', run: () => D.preferencesPopup(app) },
  about: { glyph: 'info', label: 'action.about', run: () => D.aboutPopup(app) },
  guide: { glyph: 'userGuide', label: 'action.userGuide', key: 'F1', run: () => D.docPopup(app, 'UsersGuide') },
  tutorial: { glyph: 'tutorialDoc', label: 'action.tutorialDoc', run: () => D.docPopup(app, 'Tutorial') },
  welcome: { glyph: 'bulb', label: 'welcome.title', enabled: () => state.showStart, run: openWelcome },
  shortcuts: { glyph: 'keyboard', label: 'action.shortcuts', run: () => D.shortcutsPopup(app, shortcutList()) },
  exit: { glyph: 'exit', label: () => (desktop ? 'action.exit' : 'action.logout'), run: () => exitApp() },
  hide: { glyph: 'tray', label: 'action.hideToTray', enabled: () => desktop, run: () => { closeRoom(); return host('hide_window'); } },
};
for (const page of PAGES) commands[`page:${page.id}`] = { glyph: page.glyph, label: `page.${page.id}`, key: page.key ? `Alt+${page.key}` : '', checked: () => !state.showStart && state.settings.page === page.id, run: () => goPage(page.id) };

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

function shortcutList() {
  return Object.entries(commands).filter(([, c]) => c.key).map(([id, c]) => [keyLabel(c.key), typeof c.label === 'function' ? c.label() : c.label, c.glyph]).concat([['Esc', 'shortcut.escape', 'close']]);
}

/** 정렬: the panels at their usual sizes, every part open, the start page's cards in order. */
function arrangePanels() {
  updateSettings({ sideWidth: 300, bottomHeight: 200, folded: {}, showLeftPanel: true, showRightPanel: true, showBottomPanel: true, showStatusBar: true });
  if (state.showStart) startCards?.arrange();
  renderAll();
  notify('info', t('notice.arranged'));
}

function foldAll(fold) {
  const ids = [...root.querySelectorAll('[data-section]')].map((el) => el.dataset.section);
  updateSettings({ folded: fold ? Object.fromEntries(ids.map((id) => [id, true])) : {} });
  renderLeft();
  renderRight();
}

// ───────────────────────── menus and toolbar

const MENUS = {
  server: ['start', 'stop', 'restart', '-', 'apply', 'revert', 'defaultsPage', '-', 'exportSettings', 'importSettings', '-', 'openFolder', 'refresh', '-', 'signOut', ...(desktop ? ['hide'] : [])],
  meetings: ['page:meetings', 'page:connections', 'page:scheduled', 'page:history', 'page:recordings', 'page:surveys', 'page:content', '-', 'endAll'],
  view: [...PAGES.map((p) => `page:${p.id}`), '-', 'leftPanel', 'bottomPanel', 'rightPanel', 'statusBar', '-', 'arrange', 'foldAll', 'unfoldAll'],
  tools: ['adminPassword', 'createPassword', '-', 'newCertificate', 'importCertificate', 'testAi', '-', 'copyAddress', 'openJoinPage', 'webConsole', '-', 'preferences'],
  help: ['guide', 'tutorial', 'welcome', 'shortcuts', '-', 'about'],
};
const MENU_ICONS = { server: 'server', meetings: 'meetingInfo', view: 'eye', tools: 'key', help: 'question' };

const TOOLBAR = [
  ['signOut'],
  ['start', 'stop', 'restart'],
  ['apply', 'revert'],
  ['page:dashboard', 'page:meetings', 'page:connections', 'page:history', 'page:recordings'],
  ['endAll', 'adminPassword', 'copyAddress', 'openJoinPage'],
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
    danger: id === 'exit' || id === 'endAll',
    run: () => run(id),
  }));
}

function openMenu(name, anchor) {
  const button = anchor ?? root.querySelector(`[data-menu="${name}"]`);
  button?.classList.add('open');
  showMenu(menuItems(MENUS[name]), button, { onClose: () => button?.classList.remove('open') });
}

function themeMenu(anchor) {
  const L = getLanguage();
  const swatch = (th) => `<span class="theme-swatch">${th.swatch.map((c) => `<i style="background:${c}"></i>`).join('')}</span>`;
  const item = (th) => ({ label: themeName(th.id, L), html: swatch(th), checked: state.settings.theme === th.id, run: () => updateSettings({ theme: th.id }) });
  showMenu([
    { label: themeName(SYSTEM, L), glyph: 'sun', checked: state.settings.theme === SYSTEM, run: () => updateSettings({ theme: SYSTEM }) },
    { label: themeName(CUSTOM, L), html: swatch(customTheme(state.settings.customTheme)), checked: state.settings.theme === CUSTOM, run: () => updateSettings({ theme: CUSTOM }) },
    { label: t('action.themeSettings'), glyph: 'gear', run: () => D.preferencesPopup(app, 'appearance') },
    '-',
    { grid: true, title: t('pref.darkThemes'), glyph: 'moon', columns: 2, items: DARK_THEMES.map(item) },
    { grid: true, title: t('pref.lightThemes'), glyph: 'sun', columns: 2, items: LIGHT_THEMES.map(item) },
    '-',
    { label: t('action.themeRandom'), glyph: 'dice', run: () => run('theme') },
  ], anchor, { className: 'theme-menu' });
}

function renderShell() {
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel" aria-label="${h(t('panel.navigation'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" title="${h(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="center-body">
          <div id="view-host" class="view-host"></div>
          <div id="start-page" hidden></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" title="${h(t('tip.bottomSplitter'))}" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel" aria-label="${h(t('panel.bottom'))}"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" title="${h(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${h(t('panel.details'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${gripMark()}`;
}

/** The program's icon, name and version: the left end of the title row (also on the sign-in screen). */
const brandHtml = () => `<div class="app-brand" data-window-drag title="${h(`MyNetMeetingServer v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyNetMeetingServer</span><span class="app-brand-version" data-window-drag>v${h(VERSION)}</span></div>`;

/** Minimize, maximize (or restore) and close: the right end of the title row; a browser has its own. */
function windowControlsHtml() {
  if (!desktop) return '';
  const button = (id, glyph, key) => `<button type="button" class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${h(t(key))}" aria-label="${h(t(key))}">${icon(glyph)}</button>`;
  return `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>`;
}

/** The mark in the bottom right corner that sizes the window: a triangle of dots. */
const gripMark = () => (desktop ? `<div class="resize-grip" data-resize-grip title="${h(t('tip.resize'))}" aria-label="${h(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" aria-hidden="true">${icon('grip')}</div>`);

/** The sign-in's status bar: how the server stands (what anyone may know), the language, the clock, the sizing mark. */
function loginStatusHtml() {
  const s = loginServer;
  const on = Boolean(s?.listening);
  const state1 = !s ? '' : `<span class="status-item ${on ? 'saved' : 'warn'}">${icon(on ? 'serverStart' : 'serverStop')}<span>${h(t(on ? 'status.running' : 'status.stopped'))}</span></span>
    ${on ? `<span class="status-item" title="${h(t('dash.port'))}">${icon('port')}<span>${h(`${t('status.port')} ${s.port ?? ''}`)}</span></span>` : ''}
    ${s.name ? `<span class="status-item">${icon('server')}<span>${h(s.name)}</span></span>` : ''}`;
  return `${state1}<span class="status-notice"></span>
    <button class="status-item" type="button" data-login-language title="${h(commandTip('language'))}">${switchFlag(getLanguage())}<span>${getLanguage() === 'ko' ? 'English' : '한국어'}</span></button>
    <span class="status-item clock">${icon('clock')}<span data-login-clock>${h(new Date().toLocaleTimeString(getLanguage()))}</span></span>${gripMark()}`;
}

let loginServer = null;
let loginTimer = 0;
/** Keeps the sign-in's status bar true while it is shown (the server may be started or stopped from the tray). */
function watchLogin() {
  clearInterval(loginTimer);
  const refresh = async () => {
    try {
      if (desktop) { const s = await call('status'); loginServer = { listening: s.listening, port: s.port, name: s.name }; } else {
        const r = await fetch(new URL('/api/info', location.href));
        const s = await r.json();
        loginServer = { listening: r.ok, port: s.port, name: s.name };
      }
    } catch { loginServer = { listening: false }; }
    const bar = root.querySelector('[data-login-status]');
    if (bar) bar.innerHTML = loginStatusHtml();
  };
  void refresh();
  let ticks = 0;
  loginTimer = setInterval(() => {
    const clock = root.querySelector('[data-login-clock]');
    if (!clock) { clearInterval(loginTimer); return; }
    clock.textContent = new Date().toLocaleTimeString(getLanguage());
    ticks += 1;
    if (ticks % 5 === 0) void refresh();
  }, 1000);
}

/** Another language on the sign-in: drawn again, with what was typed kept. */
function loginLanguage(language) {
  state.settings = normalizeSettings({ ...state.settings, language });
  storeSettings(state.settings);
  setLanguage(state.settings.language);
  const typed = [...root.querySelectorAll('.login-card input')].map((i) => i.value);
  needLogin();
  root.querySelectorAll('.login-card input').forEach((input, i) => { input.value = typed[i] ?? ''; });
}

const loginTitleHtml = () => `${brandHtml()}<div class="menubar-drag" data-window-drag></div>${windowControlsHtml()}`;

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  if (!menubar) return;
  const home = `<button class="menubar-item menubar-home ${state.showStart ? 'current' : ''}" data-command="home" title="${h(t('tip.home'))}" aria-label="${h(t('menu.home'))}" aria-pressed="${state.showStart}">${icon('home')}<span>${h(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const s = state.status;
  const project = `<span class="app-brand-project ${s ? '' : 'empty'} ${state.dirty ? 'dirty' : ''}" data-window-drag title="${h(s ? `${s.name} · ${t(s.listening ? 'status.running' : 'status.stopped')}${state.dirty ? ` (${t('settings.unsaved')})` : ''}` : '')}"><i class="run-dot ${s?.listening ? 'on' : 'off'}" data-window-drag></i><span class="app-brand-project-name" data-window-drag>${h(s?.name ?? '')}</span><span class="app-brand-dirty" data-window-drag>●</span></span>`;
  const panels = `<div class="title-panel-toggles" role="group" aria-label="${h(t('menu.view'))}">${TITLE_PANEL_TOGGLES.map((id) => `<button class="tool-button title-toggle" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(commands[id].glyph)}</button>`).join('')}</div>`;
  menubar.innerHTML = brandHtml() + home + Object.keys(MENUS).map((name) => `<button class="menubar-item" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${h(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${h(t(`menu.${name}`))}</span></button>`).join('')
    + `${project}<div class="menubar-drag" data-window-drag></div>${panels}${windowControlsHtml()}`;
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
    if (id === 'signOut' || id === 'start' || id === 'stop') return `<button class="tool-button tool-labeled" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(commands[id].glyph)}<span>${h(labelOf(id))}</span></button>`;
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
  for (const element of root.querySelectorAll('#toolbar [data-command], #menubar [data-command]')) {
    const id = element.dataset.command;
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

// ───────────────────────── left: navigation

function panelHeader(glyph, title, tools = '') {
  return `<div class="panel-header">${icon(glyph)}<span>${h(title)}</span><span class="grow"></span>${tools}</div>`;
}

/** A part of a side panel that folds: its head opens and closes it (settings.folded). */
function section(id, glyph, title, body, { count = null } = {}) {
  const folded = Boolean(state.settings.folded?.[id]);
  return `<div class="panel-section fold-section ${folded ? 'folded' : ''}" data-section="${id}">
    <h3><button class="fold-head" data-fold="${id}" aria-expanded="${!folded}" title="${h(t(folded ? 'panel.unfold' : 'panel.fold'))}">${icon(folded ? 'caretRight' : 'caretDown', 'icon caret')}${icon(glyph)}<span>${h(title)}</span>${count !== null ? `<span class="nav-count">${count}</span>` : ''}</button></h3>
    ${folded ? '' : `<div class="section-body">${body}</div>`}</div>`;
}

const NAV_COUNTS = {
  meetings: () => state.meetings.length,
  connections: () => state.clients.length,
  scheduled: () => state.scheduled.length,
  recordings: () => state.status?.recordings ?? 0,
};

/** The left panel's rail: always there; its first button opens and folds the panel beside it. */
function leftRail() {
  const open = state.settings.showLeftPanel;
  return `<div class="panel-rail"><button class="rail-button panel-fold expand" data-command="leftPanel" aria-expanded="${open}" title="${h(commandTip('leftPanel'))}" aria-label="${h(labelOf('leftPanel'))}">${icon('panelLeft')}</button>
    ${PAGES.map((p) => `<button class="rail-button ${!state.showStart && state.settings.page === p.id ? 'active' : ''}" data-command="page:${p.id}" title="${h(t(`page.${p.id}`))}" aria-label="${h(t(`page.${p.id}`))}">${icon(p.glyph)}</button>`).join('')}</div>`;
}

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!state.settings.showLeftPanel) { panel.innerHTML = leftRail(); return; }
  const scroll = panel.querySelector('.panel-scroll')?.scrollTop ?? 0;
  const group = (name) => section(`nav-${name}`, name === 'overview' ? 'dashboard' : 'gear', t(`nav.${name}`), `<div class="view-list">
    ${PAGES.filter((p) => p.group === name).map((p) => {
      const n = NAV_COUNTS[p.id]?.();
      const warn = p.id === 'security' && !state.config?.adminPasswordSet;
      return `<button class="view-button ${!state.showStart && state.settings.page === p.id ? 'active' : ''}" data-command="page:${p.id}" title="${h(t(`page.${p.id}.desc`))}">${icon(p.glyph)}<span>${h(t(`page.${p.id}`))}</span>${n !== undefined ? `<span class="nav-count">${n}</span>` : ''}${warn ? `<span class="nav-count warn">!</span>` : ''}</button>`;
    }).join('')}</div>`);
  const tools = `<button class="icon-button" data-command="foldAll" title="${h(commandTip('foldAll'))}" aria-label="${h(labelOf('foldAll'))}">${icon('chevronUp')}</button><button class="icon-button" data-command="unfoldAll" title="${h(commandTip('unfoldAll'))}" aria-label="${h(labelOf('unfoldAll'))}">${icon('chevronDown')}</button>`;
  panel.innerHTML = `${leftRail()}<div class="side-body">${panelHeader('menu', t('panel.navigation'), tools)}<div class="panel-scroll">${group('overview')}${group('settings')}
    <div class="panel-hint">${icon('info')}<span>${h(t(state.dirty ? 'nav.hintDirty' : 'nav.hint'))}</span></div></div></div>`;
  panel.querySelector('.panel-scroll').scrollTop = scroll;
}

// ───────────────────────── centre: the page

// Replacing the page removes a focused field, whose blur can fire a change that asks for the page
// again while it is being replaced: that one waits for the current drawing to finish.
let drawingCenter = false;
// While a dashboard card is moved or sized the page is not drawn again (that would drop the card); once after.
let holdCenter = false;
let heldCenter = false;
function renderCenter() {
  if (holdCenter) { heldCenter = true; return; }
  if (drawingCenter) { queueMicrotask(renderCenter); return; }
  drawingCenter = true;
  try { drawCenter(); } finally { drawingCenter = false; }
}

/** The meeting shown in this window, if any (roomwatch.js): only on the meetings page, only after its button. */
let room = null;
const watching = () => room?.code ?? '';

/** The window goes to the tray or signs out: nobody looks any more. */
function closeRoom() {
  if (!watching()) return;
  room.stop();
  if (!state.showStart) renderCenter();
  renderRight();
}

async function toggleRoom(code) {
  if (!room) {
    room = new RoomWatch({ call, t, onEnd: (reason) => { if (reason !== 'watch.gone') notify('error', errorText(reason)); if (!state.showStart) renderCenter(); renderRight(); } });
  }
  if (watching() === code) await room.stop();
  else {
    state.selected = { kind: 'meeting', id: code };
    const started = room.start(code);
    if (state.settings.page !== 'meetings') goPage('meetings'); else renderCenter();
    renderRight();
    try { await started; } catch (e) { notify('error', errorText(e)); }
  }
  renderCenter();
  renderRight();
}

async function toggleRoomRecording(code) {
  const on = !state.meetings.find((m) => m.code === code)?.serverRecording;
  try {
    await call('recordMeeting', { code, on });
    notify('success', t(on ? 'record.started' : 'record.stopped'));
  } catch (e) { notify('error', errorText(e)); }
  await refreshLists();
  renderLive();
}

function drawCenter() {
  const hostEl = root.querySelector('#view-host');
  if (watching() && document.fullscreenElement === room.el) return;
  if (watching() && (state.showStart || state.settings.page !== 'meetings')) room.stop();
  if (state.showStart) { hostEl.innerHTML = ''; return; }
  const scroll = hostEl.querySelector('.page-scroll')?.scrollTop ?? 0;
  const samePage = hostEl.querySelector('.page')?.dataset.page === state.settings.page;
  const focused = document.activeElement?.matches?.('[data-history-search]');
  hostEl.innerHTML = pageHtml(app, state.settings.page);
  if (state.settings.page === 'meetings') room?.mount(hostEl.querySelector('[data-room-screen]'));
  if (samePage) hostEl.querySelector('.page-scroll').scrollTop = scroll;
  if (focused) { const input = hostEl.querySelector('[data-history-search]'); input?.focus(); input?.setSelectionRange(input.value.length, input.value.length); }
  bindSteppers(hostEl, (key, value) => setDraft(key, value));
  if (state.settings.page === 'dashboard') fitDashboard(hostEl);
}

function markDirty() {
  state.dirty = JSON.stringify(state.draft) !== JSON.stringify(state.config);
  renderLeft();
  renderMenubar();
  renderToolbarState();
  renderStatus();
  const foot = root.querySelector('.page-foot');
  if (foot) {
    foot.classList.toggle('dirty', state.dirty);
    foot.querySelector('.page-foot-text').innerHTML = `${icon(state.dirty ? 'edit' : 'check')}<span>${h(t(state.dirty ? 'settings.unsaved' : 'settings.saved'))}</span>`;
    for (const b of foot.querySelectorAll('[data-command="apply"], [data-command="revert"]')) b.disabled = !state.dirty;
  }
}

/** A change on a settings page: into the draft; rows that depend on it are drawn again. */
function setDraft(path, value, { redraw = true } = {}) {
  if (!state.draft) return;
  setPath(state.draft, path, value);
  markDirty();
  if (RULES.some(([key]) => key === path)) followRules();
  if (redraw) renderCenter(); else followDraft();
}

/** While one types, the page is not drawn again (the caret would go): the rows and buttons that depend on what is typed open and close in place. */
function followDraft() {
  const hostEl = root.querySelector('#view-host');
  const next = document.createElement('template');
  next.innerHTML = pageHtml(app, state.settings.page);
  const parts = '[data-field], [data-page-action]';
  const keyOf = (el) => `${el.dataset.field ?? ''}|${el.dataset.pageAction ?? ''}|${el.dataset.value ?? ''}`;
  const after = new Map([...next.content.querySelectorAll(parts)].map((el) => [keyOf(el), el]));
  for (const el of hostEl.querySelectorAll(parts)) {
    const to = after.get(keyOf(el));
    if (!to || el === document.activeElement || el.disabled === to.disabled) continue;
    el.disabled = to.disabled;
    const row = el.closest('.row');
    if (row && to.closest('.row')) row.className = to.closest('.row').className;
  }
}

function onFieldChange(target) {
  const path = target.dataset.field;
  if (!path) return;
  let value;
  if (target.dataset.kind === 'bool') value = target.checked;
  else if (target.dataset.kind === 'number') value = Number(target.value) || 0;
  else value = target.value;
  // An emptied password box: no change (the server keeps the password it has).
  if (value === '' && path.endsWith('.password')) {
    const keys = path.split('.');
    const parent = keys.slice(0, -1).reduce((o, k) => o?.[k], state.draft);
    if (parent) delete parent[keys[keys.length - 1]];
    markDirty();
    return;
  }
  setDraft(path, value, { redraw: target.tagName === 'SELECT' || target.type === 'checkbox' });
}

async function confirmed(titleKey, messageKey, args = {}, glyph = 'trash') {
  return confirmPopup({ title: t(titleKey), message: t(messageKey, args), ok: t(titleKey), cancel: t('action.cancel'), danger: true, glyph });
}

async function onPageAction(target) {
  const action = target.dataset.pageAction;
  const value = target.dataset.value ?? '';
  const d = state.draft;
  switch (action) {
    case 'secret': return setSecret(value);
    case 'secret-clear': return clearSecret(value);
    case 'user-add': return addUser();
    case 'user-edit': return editUser(value);
    case 'user-delete': return deleteUser(value);
    case 'user-reset-2fa': return resetUserTwoFactor(value);
    case 'group-add': return editGroup();
    case 'group-edit': return editGroup(value);
    case 'group-delete': return deleteGroup(value);
    case 'survey-open': state.openSurvey = state.openSurvey === value ? '' : value; return renderCenter();
    case 'survey-save': return saveSurvey(value);
    case 'survey-delete': return deleteSurvey(value);
    case 'clip-delete': return deleteContent('clips', 'deleteClip', value);
    case 'doc-delete': return deleteContent('docs', 'deleteDoc', value);
    case 'hold-add': return addHold();
    case 'hold-lift': return liftHold(value);
    case 'go-storage': return goPage('storage');
    case 'go-retention': return goPage('retention');
    case 'go-content': return goPage('content');
    case 'polls': return savePolls(value);
    case 'recording-files': return recordingFiles(target, value);
    case 'totp-on': return turnTotpOn();
    case 'totp-off': return turnTotpOff();
    case 'ldap-test': return testDirectory();
    case 'scim-make': return makeScimToken();
    case 'scim-delete': return deleteScimToken();
    case 'admin-account': return changeAdminAccount();
    case 'db-test': return testDatabase();
    case 'mail-test': return sendTestMail();
    case 'add-webhook': d.webhooks = [...(d.webhooks ?? []), { url: '', events: [], on: true }]; return setDraft('webhooks', d.webhooks);
    case 'remove-webhook': d.webhooks.splice(Number(value), 1); return setDraft('webhooks', d.webhooks);
    case 'test-webhook': return testWebhook(value);
    case 'api-key-add': return addApiKey();
    case 'api-key-delete': return deleteApiKey(value);
    case 'add-peer': d.clusterPeers = [...(d.clusterPeers ?? []), { url: '', fingerprint: '' }]; return setDraft('clusterPeers', d.clusterPeers);
    case 'remove-peer': d.clusterPeers.splice(Number(value), 1); return setDraft('clusterPeers', d.clusterPeers);
    case 'dash-reset': state.settings.dashLayout = defaultDashLayout(); storeSettings(state.settings); return renderCenter();
    case 'copy': return copyText(value);
    case 'open-url': return openUrl(value);
    case 'open-path': return host('open_path', { path: value, reveal: false }).catch((e) => notify('error', errorText(e)));
    case 'open-folder': return host('open_path', { path: value, reveal: false }).catch((e) => notify('error', errorText(e)));
    case 'pick-web-root': {
      const folder = await host('pick_folder').catch(() => null);
      if (folder) setDraft('webRoot', folder);
      return undefined;
    }
    case 'add-ice': d.iceServers = [...(d.iceServers ?? []), { urls: '', username: '', credential: '' }]; return setDraft('iceServers', d.iceServers);
    case 'remove-ice': d.iceServers.splice(Number(value), 1); return setDraft('iceServers', d.iceServers);
    case 'cert-new': return newCertificate();
    case 'cert-import': return importCertificate();
    case 'test-ai': return testAi();
    case 'go-recordings': return goPage('recordings');
    case 'room-watch': return toggleRoom(value);
    case 'room-record': return toggleRoomRecording(value);
    case 'end-meeting': return endMeeting(value);
    case 'kick': return kick(Number(value));
    case 'attendance': return saveAttendance(value);
    case 'summary': return showSummary(value);
    case 'unschedule': {
      const m = state.scheduled.find((x) => x.code === value);
      if (!(await confirmed('action.unschedule', 'confirm.unschedule', { title: m?.title || value }))) return undefined;
      await call('unschedule', { code: value }).then(() => notify('success', t('notice.unscheduled'))).catch((e) => notify('error', errorText(e)));
      await refreshLists();
      return renderLive();
    }
    case 'delete-history': {
      const [code, startedAt] = splitValue(value);
      if (!(await confirmed('action.delete', 'confirm.deleteHistory', { title: state.history.find((f) => f.code === code && f.startedAt === startedAt)?.title || code }))) return undefined;
      await call('deleteHistory', { code, startedAt }).catch((e) => notify('error', errorText(e)));
      await refreshHistory();
      return renderCenter();
    }
    case 'clear-history': {
      if (!(await confirmed('action.clearHistory', 'confirm.clearHistory', { n: state.history.length }))) return undefined;
      await call('clearHistory').then(() => notify('success', t('notice.historyCleared'))).catch((e) => notify('error', errorText(e)));
      await refreshHistory();
      return renderCenter();
    }
    case 'download': return download(value, '');
    case 'download-text': {
      if (!desktop) return download(value, '');
      const r = state.recordings.find((x) => x.textUrl === value);
      try {
        const response = await fetch(serverUrl(value));
        return saveText(await response.text(), `${(r?.title || r?.code || 'recording').replace(/[\\/:*?"<>|]/g, '_')}.txt`);
      } catch {
        return copyText(serverUrl(value));
      }
    }
    case 'delete-recording': {
      const r = state.recordings.find((x) => x.id === value);
      if (!(await confirmed('action.delete', 'confirm.deleteRecording', { title: r?.title || r?.code || value }))) return undefined;
      await call('deleteRecording', { id: value }).then(() => notify('success', t('notice.recordingDeleted'))).catch((e) => notify('error', errorText(e)));
      await refreshRecordings();
      await refreshStatus();
      return renderLive();
    }
    default: return undefined;
  }
}

// ───────────────────────── right: details

const ROLE_GLYPH = { host: 'crown', cohost: 'cohost', participant: 'user', viewer: 'viewer' };

/** The parts of the details now: the meeting's or the connection's when one is chosen, then always the server's. */
function detailParts() {
  const chosen = { meeting: ['details-meeting', 'details-people'], client: ['details-client'] }[state.selected?.kind] ?? [];
  return [...chosen, 'details-server', 'details-join', 'details-checks'];
}
const DETAIL_PARTS = {
  'details-meeting': ['meetingInfo', 'details.meeting'],
  'details-people': ['users', 'details.people'],
  'details-client': ['link', 'details.client'],
  'details-server': ['server', 'panel.server'],
  'details-join': ['webViewer', 'details.join'],
  'details-checks': ['accept', 'card.checks'],
};

/** The right panel's rail, the left one mirrored: always there, the fold button on top, then the parts of the details. */
function rightRail() {
  const open = state.settings.showRightPanel;
  const parts = detailParts();
  const now = parts.includes(state.detailPart) ? state.detailPart : parts[0];
  const warnings = checks(app).length;
  return `<div class="panel-rail"><button class="rail-button panel-fold expand" data-command="rightPanel" aria-expanded="${open}" title="${h(commandTip('rightPanel'))}" aria-label="${h(labelOf('rightPanel'))}">${icon('panelRight')}</button>
    ${parts.map((id) => {
      const [glyph, label] = DETAIL_PARTS[id];
      const warn = id === 'details-checks' && warnings;
      return `<button class="rail-button ${open && id === now ? 'active' : ''}" data-detail-part="${id}" title="${h(t(label))}" aria-label="${h(t(label))}">${icon(warn ? 'warning' : glyph)}${warn ? `<span class="rail-badge">${warnings}</span>` : ''}</button>`;
    }).join('')}</div>`;
}

/** Opens the right panel on one part of the details; a part of the server's leaves the meeting or connection chosen. */
function showDetailPart(id) {
  const ofServer = ['details-server', 'details-join', 'details-checks'].includes(id);
  if (ofServer && state.selected) { state.selected = null; if (!state.showStart) renderCenter(); }
  state.detailPart = id;
  updateSettings({ showRightPanel: true, folded: { ...state.settings.folded, [id]: false } });
  root.querySelector(`#right-panel [data-section="${id}"]`)?.scrollIntoView({ block: 'start' });
}

function renderRight() {
  const panel = root.querySelector('#right-panel');
  if (!state.settings.showRightPanel) {
    panel.innerHTML = rightRail();
    return;
  }
  const scroll = panel.querySelector('.panel-scroll')?.scrollTop ?? 0;
  const sel = state.selected;
  const m = sel?.kind === 'meeting' ? state.meetings.find((x) => x.code === sel.id) : null;
  const c = sel?.kind === 'client' ? state.clients.find((x) => x.id === sel.id) : null;
  const s = state.status ?? {};
  let body;
  if (m) {
    body = section('details-meeting', 'meetingInfo', t('details.meeting'), `<dl class="about-table details">
        <dt>${icon('tag')}<span>${h(t('col.meeting'))}</span></dt><dd title="${h(m.title)}">${h(m.title || '—')}</dd>
        <dt>${icon('meetingCode')}<span>${h(t('col.code'))}</span></dt><dd class="mono">${h(m.code)}</dd>
        <dt>${icon('clock')}<span>${h(t('col.time'))}</span></dt><dd data-since="${m.startedAt}">${uptime(m.startedAt)}</dd>
        <dt>${icon('lock')}<span>${h(t('meeting.locked'))}</span></dt><dd>${h(t(m.locked ? 'answer.yes' : 'answer.no'))}</dd>
        <dt>${icon('password')}<span>${h(t('meeting.passcode'))}</span></dt><dd>${h(t(m.hasPasscode ? 'answer.yes' : 'answer.no'))}</dd>
        <dt>${icon('record')}<span>${h(t('meeting.recording'))}</span></dt><dd>${h(t(m.recording ? 'answer.yes' : 'answer.no'))}</dd>
        <dt>${icon('liveStream')}<span>${h(t('meeting.live'))}</span></dt><dd>${h(t(m.live ? 'answer.yes' : 'answer.no'))}</dd>
      </dl>`)
      + section('details-people', 'users', t('details.people'), `<div class="people-list">${m.people.map((p) => `<div class="person-row ${p.waiting ? 'waiting' : ''}">${icon(ROLE_GLYPH[p.role] ?? 'user')}<span class="person-name" title="${h(p.name)}">${h(p.name)}</span>${p.waiting ? `<small class="badge warn">${h(t('meeting.waiting'))}</small>` : ''}<span class="person-media">${icon(p.audio ? 'mic' : 'micOff', `icon ${p.audio ? '' : 'off'}`)}${icon(p.video ? 'camera' : 'cameraOff', `icon ${p.video ? '' : 'off'}`)}</span><button class="icon-button danger" data-page-action="kick" data-value="${p.id}" title="${h(t('action.remove'))}" aria-label="${h(t('action.remove'))}">${icon('disconnect')}</button></div>`).join('') || `<div class="row empty">${h(t('meeting.nobody'))}</div>`}</div>`, { count: m.people.length })
      + `<div class="panel-section details-actions">${roomButtons(app, m)}
        <button class="button" data-page-action="copy" data-value="${h(joinLink(m.code))}">${icon('copyLink')}<span>${h(t('action.copyLink'))}</span></button>
        <button class="button" data-page-action="attendance" data-value="${h(`${m.code}|${m.startedAt}`)}">${icon('attendance')}<span>${h(t('action.attendance'))}</span></button>
        <button class="button danger" data-page-action="end-meeting" data-value="${h(m.code)}">${icon('endCall')}<span>${h(t('action.endMeeting'))}</span></button>
      </div>`;
  } else if (c) {
    body = section('details-client', 'link', t('details.client'), `<dl class="about-table details">
        <dt>${icon('user')}<span>${h(t('col.name'))}</span></dt><dd title="${h(c.name)}">${h(c.name || '—')}</dd>
        <dt>${icon('ipAddress')}<span>${h(t('col.address'))}</span></dt><dd class="mono" title="${h(c.address)}">${h(c.address)}</dd>
        <dt>${icon('monitor')}<span>${h(t('col.device'))}</span></dt><dd>${h(t(`device.${c.device || 'desktop'}`, null, c.device || '—'))}</dd>
        <dt>${icon('meetingInfo')}<span>${h(t('col.meeting'))}</span></dt><dd>${h(c.meeting ? (state.meetings.find((x) => x.code === c.meeting)?.title || c.meeting) : '—')}</dd>
        <dt>${icon('clock')}<span>${h(t('col.time'))}</span></dt><dd data-since="${c.connectedAt}">${uptime(c.connectedAt)}</dd>
      </dl>`)
      + `<div class="panel-section details-actions"><button class="button danger" data-page-action="kick" data-value="${c.id}">${icon('disconnect')}<span>${h(t('action.disconnect'))}</span></button></div>`;
  } else {
    const warnings = checks(app);
    body = section('details-server', 'server', t('panel.server'), `<dl class="about-table details">
        <dt>${icon(s.listening ? 'serverStart' : 'serverStop')}<span>${h(t('col.state'))}</span></dt><dd><span class="badge ${s.listening ? 'ok' : 'warn'}">${h(t(s.listening ? 'status.running' : 'status.stopped'))}</span></dd>
        <dt>${icon('hostName')}<span>${h(t('dash.name'))}</span></dt><dd title="${h(s.name ?? '')}">${h(s.name ?? '—')}</dd>
        <dt>${icon('port')}<span>${h(t('dash.port'))}</span></dt><dd>${s.listening ? h(String(s.port ?? '')) : '—'}</dd>
        <dt>${icon('phone')}<span>${h(t('dash.sip'))}</span></dt><dd>${s.listening && s.sipPort ? h(String(s.sipPort)) : '—'}</dd>
        <dt>${icon('camera')}<span>${h(t('dash.h323'))}</span></dt><dd>${s.listening && s.h323Port ? h(String(s.h323Port)) : '—'}</dd>
        <dt>${icon('meetingInfo')}<span>${h(t('dash.meetings'))}</span></dt><dd>${state.meetings.length}</dd>
        <dt>${icon('users')}<span>${h(t('dash.people'))}</span></dt><dd>${s.people ?? 0}</dd>
        <dt>${icon('link')}<span>${h(t('dash.clients'))}</span></dt><dd>${state.clients.length}</dd>
      </dl>`)
      + section('details-join', 'webViewer', t('details.join'), `<div class="join-box"><code class="link" title="${h(serverUrl('/'))}">${h(serverUrl('/'))}</code><button class="icon-button" data-page-action="copy" data-value="${h(serverUrl('/'))}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copyAddress')}</button></div>
        <dl class="about-table identity"><dt>${icon('fingerprint')}<span>${h(t('cert.fingerprint'))}</span></dt><dd class="mono small" title="${h(s.fingerprint ?? '')}">${h(s.fingerprint ?? '—')}</dd></dl>`)
      + section('details-checks', warnings.length ? 'warning' : 'accept', t('card.checks'), warnings.length ? warnings.map(([key, page, glyph]) => `<div class="check-item warn">${icon(glyph)}<span>${h(t(`check.${key}`))}</span><span class="grow"></span><button class="icon-button" data-page-go="${page}" title="${h(t('action.fix'))}" aria-label="${h(t('action.fix'))}">${icon('chevronRight')}</button></div>`).join('') : `<div class="check-item ok">${icon('accept')}<span>${h(t('check.allGood'))}</span></div>`, { count: warnings.length })
      + `<div class="panel-hint">${icon('info')}<span>${h(t('details.hint'))}</span></div>`;
  }
  panel.innerHTML = `<div class="side-body">${panelHeader(m ? 'meetingInfo' : c ? 'link' : 'info', t('panel.details'))}<div class="panel-scroll">${body}</div></div>${rightRail()}`;
  panel.querySelector('.panel-scroll').scrollTop = scroll;
}

// ───────────────────────── bottom: the server's log, the connections

const BOTTOM_ICONS = { log: 'log', connections: 'users' };
const LEVEL_ICON = { error: 'error', warn: 'warning', info: 'info' };

const logText = (entry) => entry.text;

function logRow(e) {
  const time = new Date(e.at).toLocaleTimeString(getLanguage());
  return `<div class="log-row level-${e.level}" data-level="${e.level}"><span class="log-time">${h(time)}</span><span class="log-level">${icon(LEVEL_ICON[e.level] ?? 'dot')}</span><span class="log-text" title="${h(e.text)}">${h(logText(e))}</span></div>`;
}

const logVisible = (e) => (state.logFilter.level === 'all' || e.level === state.logFilter.level) && (!state.logFilter.text || logText(e).toLowerCase().includes(state.logFilter.text.toLowerCase()));

function renderBottom() {
  const panel = root.querySelector('#bottom-panel');
  const tab = BOTTOM_TABS.includes(state.settings.bottomTab) ? state.settings.bottomTab : 'log';
  const open = state.settings.showBottomPanel;
  const counts = { log: state.logs.length, connections: state.clients.length };
  const tabs = `<div class="bottom-tabbar">${BOTTOM_TABS.map((id) => `<button class="bottom-tab ${tab === id && open ? 'active' : ''}" data-bottom-tab="${id}" title="${h(t(`bottom.${id}`))}">${icon(BOTTOM_ICONS[id])}<span>${h(t(`bottom.${id}`))}</span><span class="problem-count">${counts[id]}</span></button>`).join('')}
    <span class="grow"></span>
    ${open && tab === 'log' ? `<select data-log-level data-icon="filter" aria-label="${h(t('log.level'))}">${['all', 'error', 'warn', 'info'].map((l) => `<option value="${l}" ${state.logFilter.level === l ? 'selected' : ''} data-icon="${LEVEL_ICON[l] ?? 'list'}">${h(t(`level.${l}`))}</option>`).join('')}</select>
      <span class="search-box compact">${icon('search')}<input type="search" data-log-search value="${h(state.logFilter.text)}" placeholder="${h(t('log.search'))}" aria-label="${h(t('log.search'))}" /></span>
      <button class="icon-button" data-bottom-action="copy-log" title="${h(t('log.copy'))}" aria-label="${h(t('log.copy'))}">${icon('copy')}</button>
      <button class="icon-button" data-bottom-action="save-log" title="${h(t('log.save'))}" aria-label="${h(t('log.save'))}">${icon('save')}</button>
      <button class="icon-button danger" data-bottom-action="clear-log" title="${h(t('log.clear'))}" aria-label="${h(t('log.clear'))}">${icon('logClear')}</button>` : ''}
    <button class="icon-button panel-fold" data-command="bottomPanel" title="${h(commandTip('bottomPanel'))}" aria-label="${h(labelOf('bottomPanel'))}">${icon('panelBottom')}</button></div>`;
  if (!open) { panel.innerHTML = tabs; return; }
  let body;
  if (tab === 'log') {
    const rows = state.logs.filter(logVisible).slice(-600);
    body = `<div class="log-list" data-log-list>${rows.map(logRow).join('') || `<div class="row empty">${h(t('log.empty'))}</div>`}</div>`;
  } else {
    body = `<div class="log-list">${connectionsTable(app, true)}</div>`;
  }
  const keep = panel.querySelector('.log-list');
  const atEnd = !keep || keep.scrollHeight - keep.scrollTop - keep.clientHeight < 30;
  const scroll = keep?.scrollTop ?? 0;
  panel.innerHTML = tabs + body;
  const list = panel.querySelector('.log-list');
  if (list) list.scrollTop = tab === 'log' && atEnd ? list.scrollHeight : scroll;
}

function appendLog(entry) {
  const count = root.querySelector('[data-bottom-tab="log"] .problem-count');
  if (count) count.textContent = String(state.logs.length);
  if (!state.settings.showBottomPanel || state.settings.bottomTab !== 'log') return;
  const list = root.querySelector('[data-log-list]');
  if (!list) return;
  list.querySelector('.row.empty')?.remove();
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
  if (logVisible(entry)) list.insertAdjacentHTML('beforeend', logRow(entry));
  while (list.children.length > 600) list.firstElementChild.remove();
  if (atEnd) list.scrollTop = list.scrollHeight;
}

// ───────────────────────── status bar

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const s = state.status ?? {};
  const notice = state.notice;
  const on = Boolean(s.listening);
  bar.innerHTML = `
    <button class="status-item ${on ? 'saved' : 'warn'}" data-command="${on ? 'stop' : 'start'}" title="${h(t(on ? 'tip.statusRunning' : 'tip.statusStopped'))}">${icon(on ? 'serverStart' : 'serverStop')}<span>${h(t(on ? 'status.running' : 'status.stopped'))}</span></button>
    <span class="status-item" title="${h(t('dash.port'))}">${icon('port')}<span>${h(on ? `${t('status.port')} ${s.port ?? ''}` : '—')}</span></span>
    <button class="status-item" data-command="page:meetings" title="${h(t('card.meetings'))}">${icon('meetingInfo')}<span>${h(t('status.meetings', { n: state.meetings.length, people: s.people ?? 0 }))}</span></button>
    <button class="status-item" data-command="page:connections" title="${h(t('card.connections'))}">${icon('users')}<span>${h(t('status.clients', { n: state.clients.length }))}</span></button>
    ${state.dirty ? `<button class="status-item modified" data-command="apply" title="${h(commandTip('apply'))}">${icon('edit')}<span>${h(t('settings.unsaved'))}</span></button>` : ''}
    ${state.online ? '' : `<span class="status-item warn">${icon('unlink')}<span>${h(t('status.offline'))}</span></span>`}
    <span class="status-notice ${notice?.kind ?? ''}" title="${h(notice?.text ?? '')}">${notice ? icon(notice.kind === 'error' ? 'error' : notice.kind === 'success' ? 'check' : 'info') : ''}<span>${h(notice?.text ?? '')}</span></span>
    <button class="status-item" data-command="language" title="${h(commandTip('language'))}">${switchFlag(getLanguage())}<span>${getLanguage() === 'ko' ? 'English' : '한국어'}</span></button>
    ${state.settings.statusClock ? `<span class="status-item clock">${icon('clock')}<span data-clock>${h(new Date().toLocaleTimeString(getLanguage()))}</span></span>` : ''}`;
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
  if (state.settings.animationInterval > 0 && state.settings.backgroundKind === 'animated') bgTimer = setInterval(() => { if (!document.hidden && state.showStart) shuffleBackground(); }, state.settings.animationInterval * 1000);
}

function showStartPage(show = true) {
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
    case 'start': return startServer().then(() => refreshStartCards(app, root));
    case 'stop': return stopServer().then(() => refreshStartCards(app, root));
    case 'restart': return restartServer().then(() => refreshStartCards(app, root));
    case 'open-main': return showStartPage(false);
    case 'copy': return copyText(value);
    case 'page': return goPage(value);
    case 'meeting': state.selected = { kind: 'meeting', id: value }; return goPage('meetings');
    case 'admin-password': return changeAdminAccount();
    case 'sign-out': return signOut();
    case 'join-page': return run('openJoinPage');
    case 'web-console': return run('webConsole');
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
  renderToolbarState();
  updateBackgroundState();
  updateMinimumWidth();
  finishScreenChange(screen);
}

/** The parts that follow the server (status, clients) without disturbing what is being edited. */
function renderLive() {
  renderMenubar();
  renderToolbarState();
  if (state.showStart) { refreshStartCards(app, root); } else {
    const page = state.settings.page;
    const editing = root.querySelector('#view-host input:focus, #view-host textarea:focus, #view-host select:focus');
    if (!isSettingsPage(page) || !editing) renderCenter();
  }
  renderLeft();
  renderRight();
  if (state.settings.bottomTab === 'connections') renderBottom();
  else { const count = root.querySelector('[data-bottom-tab="connections"] .problem-count'); if (count) count.textContent = String(state.clients.length); }
  renderStatus();
}

async function reloadAll() {
  await refreshStatus();
  await Promise.all([refreshConfig().catch(() => {}), refreshProgram(), refreshLists(), refreshLogs(), refreshHistory(), refreshRecordings(), refreshUsers(), refreshGroups(), refreshSurveys(), refreshContent(), refreshRetention(), refreshAdmin(), refreshDatabase(), refreshCluster()]);
  renderAll();
}

// ───────────────────────── input

/** The right-click menus of this window (areamenus.js), also on the sign-in screen. */
setContextItems((target) => areaItems({
  state,
  items: (ids) => menuItems(ids.filter((id) => id === '-' || commandEnabled(id))),
  win: () => buttonItems(root.querySelector('#menubar .window-controls')),
  bottomTabs: BOTTOM_TABS.map((id) => [id, BOTTOM_ICONS[id]]),
  showBottom: (id) => { updateSettings({ bottomTab: id, showBottomPanel: true }); renderBottom(); },
  settingsPage: () => !state.showStart && isSettingsPage(state.settings.page),
  joinLink,
  select: (kind, id) => selectRow(kind, id),
}, target), { openUrl: (url) => openUrl(url), notify: (kind, text) => notify(kind, text) });

let titleBound = false;
/** The title row of every screen, the sign-in too: drag to move, double-click to maximize, its buttons. */
function bindTitle() {
  if (titleBound || !appWindow) return;
  titleBound = true;
  root.addEventListener('click', (event) => {
    const win = event.target.closest('[data-window]');
    if (!win) return;
    if (win.dataset.window === 'minimize') appWindow.minimize().catch(() => {});
    else if (win.dataset.window === 'maximize') appWindow.toggleMaximize().catch(() => {});
    // The close button keeps the server running in the tray; the tray's Exit ends it.
    else closeRequested();
  });
  root.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || !event.target.closest('[data-window-drag]')) return;
    if (event.detail === 2) appWindow.toggleMaximize().catch(() => {}); else host('window_drag', {}).catch(() => {});
  });
  root.addEventListener('pointerdown', (event) => {
    if (event.target.closest('[data-resize-grip]')) host('window_drag', { edge: 'SouthEast' }).catch(() => {});
  });
  trackMaximized();
}

/** A meeting or a connection chosen in a list: its details on the right. */
function selectRow(kind, id) {
  state.selected = { kind, id: kind === 'client' ? Number(id) : id };
  state.detailPart = '';
  if (!state.settings.showRightPanel) updateSettings({ showRightPanel: true });
  if (!state.showStart) renderCenter();
  renderRight();
  if (state.settings.bottomTab === 'connections') renderBottom();
}

let eventsBound = false;
function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;
  root.addEventListener('click', (event) => {
    const command = event.target.closest('[data-command]');
    if (command && !command.disabled) { run(command.dataset.command, { anchor: command }); return; }
    const menu = event.target.closest('[data-menu]');
    if (menu) { openMenu(menu.dataset.menu, menu); return; }
    if (event.target.closest('[data-window]')) return; // bindTitle
    const start = event.target.closest('[data-start]');
    if (start) { onStartAction(start); return; }
    const pageAction = event.target.closest('[data-page-action]');
    if (pageAction && !pageAction.disabled) { onPageAction(pageAction); return; }
    const go = event.target.closest('[data-page-go]');
    if (go) { goPage(go.dataset.pageGo); return; }
    const fold = event.target.closest('[data-fold]');
    if (fold) { updateSettings({ folded: { ...state.settings.folded, [fold.dataset.fold]: !state.settings.folded?.[fold.dataset.fold] } }); renderLeft(); renderRight(); return; }
    const part = event.target.closest('[data-detail-part]');
    if (part) { showDetailPart(part.dataset.detailPart); return; }
    const pick = event.target.closest('[data-select]');
    if (pick) {
      selectRow(pick.dataset.select, pick.dataset.value);
      return;
    }
    const bottomTab = event.target.closest('[data-bottom-tab]');
    if (bottomTab) {
      const same = state.settings.bottomTab === bottomTab.dataset.bottomTab && state.settings.showBottomPanel;
      updateSettings({ bottomTab: bottomTab.dataset.bottomTab, showBottomPanel: same ? state.settings.showBottomPanel : true });
      renderBottom();
      return;
    }
    const bottomAction = event.target.closest('[data-bottom-action]');
    const logLines = () => state.logs.filter(logVisible).map((e) => `${new Date(e.at).toISOString()} ${e.level.toUpperCase()} ${logText(e)}`).join('\n');
    if (bottomAction?.dataset.bottomAction === 'clear-log') { call('clearLogs').then(() => { state.logs = []; renderBottom(); }).catch((e) => notify('error', errorText(e))); return; }
    if (bottomAction?.dataset.bottomAction === 'copy-log') { copyText(logLines()); return; }
    if (bottomAction?.dataset.bottomAction === 'save-log') saveText(logLines(), 'mynetmeetingserver-log.txt');
  });
  root.addEventListener('change', (event) => {
    if (event.target.matches('[data-field]')) { onFieldChange(event.target); return; }
    if (event.target.matches('[data-program]')) { setProgram({ [event.target.dataset.program]: event.target.checked }); return; }
    if (event.target.matches('[data-pref]')) { updateSettings({ [event.target.dataset.pref]: event.target.checked }); return; }
    if (event.target.matches('[data-log-level]')) { state.logFilter.level = event.target.value; renderBottom(); return; }
    if (event.target.matches('[data-start-toggle]')) { updateSettings({ showStartPage: event.target.checked }); return; }
    if (event.target.matches('[data-start-random]')) { updateSettings({ animationRandom: event.target.checked }); return; }
    if (event.target.matches('[data-start-interval]')) { updateSettings({ animationInterval: Number(event.target.value) }); return; }
    if (event.target.matches('[data-start-fx]')) { updateSettings({ [event.target.dataset.startFx]: Number(event.target.value) || event.target.value }); return; }
    if (event.target.matches('[data-start-fx-back]')) updateSettings({ screenTransitionBack: event.target.checked });
  });
  root.addEventListener('input', (event) => {
    if (event.target.matches('[data-field]') && event.target.type === 'text') onFieldChange(event.target);
    if (event.target.matches('[data-field]') && event.target.type === 'number') onFieldChange(event.target);
    if (event.target.matches('[data-history-search]')) { state.historyFilter = event.target.value; renderCenter(); return; }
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
    if (event.key === 'Enter' && event.target.matches('[data-select]')) event.target.click();
  });
  root.addEventListener('pointerdown', (event) => {
    if (dashPointerDown(event, {
      layout: state.settings.dashLayout,
      pointerDrag,
      hold: (on) => { holdCenter = on; if (!on && heldCenter) { heldCenter = false; renderCenter(); } },
      save: (layout) => { state.settings.dashLayout = layout; storeSettings(state.settings); },
    })) return;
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
          // One width for both side panels, whichever border is dragged.
          state.settings.sideWidth = Math.max(PANEL_MIN.left, Math.min(PANEL_MAX, start + (which === 'left' ? dx : -dx)));
        }
        renderShellClasses();
      },
      end: () => storeSettings(state.settings),
    });
  });
  document.addEventListener('keydown', onKey, true);
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.settings.theme === SYSTEM) applyTheme(resolveTheme(SYSTEM, prefersDark())); });
  addEventListener('resize', () => closeMenu());
  setInterval(() => {
    const clock = root.querySelector('[data-clock]');
    if (clock) clock.textContent = new Date().toLocaleTimeString(getLanguage());
    for (const el of root.querySelectorAll('[data-since]')) { const ms = Number(el.dataset.since); if (ms) el.textContent = uptime(ms); }
    const up = root.querySelector('[data-uptime]');
    if (up && state.status?.startedAt) up.textContent = uptime(state.status.startedAt);
    const startUp = root.querySelector('[data-start-uptime]');
    if (startUp && state.status?.listening && state.status?.startedAt) startUp.textContent = t('start.uptime', { time: uptime(state.status.startedAt) });
  }, 1000);
}

function onKey(event) {
  const ctrl = isMac ? event.metaKey : event.ctrlKey;
  const typing = event.target.closest?.('input, textarea, select');
  if (event.key === 'Escape') { if (closeTop()) event.preventDefault(); return; }
  if (document.querySelector('.popup-shield.modal') && !event.target.closest('.web-popup')) return;
  const combo = `${ctrl ? 'Ctrl+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.altKey ? 'Alt+' : ''}${event.key.length === 1 ? event.key.toUpperCase() : event.key}`;
  if (typing && !ctrl && !/^F\d+$/.test(event.key)) return;
  for (const [id, c] of Object.entries(commands)) {
    if (!c.key) continue;
    const key = c.key.replace(',', ',');
    if (key.toUpperCase() === combo.toUpperCase() || (key === 'Ctrl+,' && ctrl && event.key === ',')) {
      if (id === 'revert' && typing) return;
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
    if (maximized !== state.maximized) { state.maximized = maximized;
      const title = root.querySelector('[data-login-title]');
      if (title) title.innerHTML = loginTitleHtml(); else { renderMenubar(); renderToolbarState(); }
    }
  };
  await update();
  appWindow.onResized(() => update()).catch(() => {});
}

let started = false;

function needLogin(message = '') {
  clearInterval(pollTimer);
  started = false;
  logout();
  bindTitle();
  listenTray();
  D.loginScreen(root, {
    message,
    title: loginTitleHtml(),
    status: loginStatusHtml(),
    onLanguage: () => loginLanguage(getLanguage() === 'ko' ? 'en' : 'ko'),
    onLogin: async (user, password, code) => {
      if (desktop) {
        try { await call('checkAdmin', { user, password, code }); } catch (e) { throw new ApiError(e.code); }
        try { sessionStorage.setItem(SIGNED_KEY, user); } catch { /* private mode */ }
      } else {
        await login(user, password, code);
      }
      await boot();
    },
  });
  const canvas = root.querySelector('.login-screen canvas');
  if (canvas) new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => motionFactor(state.settings.motionSpeed), kind: state.settings.animation, vivid: true }).start();
  watchLogin();
  // The window is shown as soon as the sign-in is drawn.
  if (desktop) host('frontend_ready').catch(() => {});
}

/** The window's close button (and Alt+F4): always to the tray, the server goes on; only the tray's Exit ends the program. */
function closeRequested() {
  closeRoom();
  if (desktop) host('hide_window').catch(() => {});
}

// The tray menu: the window's own commands, the language, and a refresh after a server command from the tray.
let trayBound = false;
function listenTray() {
  // Once, whatever the number of sign-ins; on the sign-in screen only the language and the close count.
  if (trayBound || !desktop) return;
  trayBound = true;
  listenEvent('tray-command', ({ payload }) => {
    if (payload?.language && !started) {
      loginLanguage(payload.language);
      return;
    }
    if (payload?.language) { if (payload.language !== state.settings.language) updateSettings({ language: payload.language }); return; }
    if (payload?.error) { notify('error', errorText(payload.error)); return; }
    const command = payload?.command;
    if (command === 'closeWindow') { closeRequested(); return; }
    // Also at the sign-in: the tray's Exit is the only way out of the program.
    if (command === 'exit') { exitApp({ people: payload.people }); return; }
    if (!started) return;
    if (command === 'refresh') { poll(); return; }
    if (command === 'settings') { goPage('server'); return; }
    if (command && commands[command]) run(command);
  }).catch(() => {});
}

/** The preferences window (ui/prefswin.js) sends its changes here; this window applies and stores them. */
let prefsBound = false;
function listenPreferences() {
  if (prefsBound) return;
  prefsBound = true;
  listenEvent('prefs-change', ({ payload }) => {
    if (payload?.op === 'update') updateSettings(payload.patch ?? {});
    else if (payload?.op === 'reset') { resetSettings(); D.refreshWindowContents(app, shortcutList()); }
    else if (payload?.op === 'autostart') setProgram({ autostart: Boolean(payload.enabled) });
  }).catch(() => {});
}

export async function boot() {
  randomStartBackground();
  if (!desktop && !hasToken()) { needLogin(); return; }
  if (desktop && !desktopSignedIn()) { needLogin(); return; }
  if (!desktop) {
    try { await call('status'); } catch (e) {
      needLogin(e.status === 403 || e.code === 'offline' ? t(`login.error.${e.code}`, null, e.code) : '');
      return;
    }
  }
  if (started) return;
  started = true;
  renderShell();
  bindTitle();
  bindEvents();
  await reloadAll();
  schedulePoll();
  host('set_language', { language: state.settings.language }).catch(() => {});
  host('frontend_ready').catch(() => {});
  // For the tests and the documents' pictures: run a command, read the state.
  globalThis.__mymeetserver = { run, state, call, poll, onPageAction, goPage, app, room: () => room };
  if (desktop) { listenPreferences(); listenTray(); }
  document.documentElement.classList.add('ready');
  // The tutorial offer, over the start page only. Runs with their own settings (the tests, the document
  // pictures) are told not to show it (lib.rs welcome_script).
  if (desktop && state.showStart && state.settings.showWelcome && !globalThis.__MYMEET_NO_WELCOME__) openWelcome();
}

/** The start page's tutorial offer (dialogs.js welcomePopup): the tutorial or the guide, in their windows. */
async function openWelcome() {
  if (!state.showStart) return;
  const choice = await D.welcomePopup(app);
  if (choice === 'tutorial') run('tutorial');
  else if (choice === 'guide') run('guide');
}
