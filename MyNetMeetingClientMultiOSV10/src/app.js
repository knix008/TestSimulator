// Main window: title row (icon · name · version, Home and the menus, the meeting, panel toggles, window
// buttons), toolbar, the left panel (pages, people), the middle (the meeting's stage or a page), the
// right panel (chat, polls, questions, rooms, notes, information), the bottom panel (log, transcript,
// transfers, statistics), status bar; and the start page. The same page runs in the desktop app
// (Tauri) and, served by the meeting server, in a browser (guests join without installing anything).
import { getCurrentWindow, listen as listenEvent } from './platform/tauriapi.js';
import { host, isDesktop, isMobile } from './platform/api.js';
import { switchFlag } from './flags.js';
import { formatBytes, getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { applyFont, applyTheme, CUSTOM, customTheme, DARK_THEMES, LIGHT_THEMES, randomThemeId, resolveTheme, SYSTEM, themeName } from './themes.js';
import { ANIMATIONS, defaultSettings, keepSettingsWith, loadSettings, motionFactor, normalizeSettings, PANEL_MAX, PANEL_MIN, storeSettings, BOTTOM_MAX_SHARE, BOTTOM_TABS, LAYOUT_IDS } from './settings.js';
import { escapeHtml, isMac, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { paintImage, pickImage, storedImage } from './ui/bgimage.js';
import { startBoard } from './ui/startboard.js';
import { captureScreen, dropCapture, playScreen, popupOptions, screenOptions } from './ui/transition.js';
import { closeMenu, closeTop, confirmPopup, findPopup, setPopupEffect, showMenu } from './ui/popups.js';
import { refreshStartCards, startPageHtml } from './startpage.js';
import { pageHtml, waitingHtml } from './pages.js';
import { DocsPage } from './docspage.js';
import { ClipsPage } from './clipspage.js';
import { chatFilesAllowed } from './panels.js';
import { imagePopup, imageSrc, showLoaded } from './meet/chatimages.js';
import { bindChatDrop } from './meet/chatdrop.js';
import { CHAT_CHANNEL } from './ui/chatwin.js';
import { openWindow } from './helpwin.js';
import { BOTTOM_ICONS, bottomBody, leftHtml, logRow, logText, PAGE_ICONS, RIGHT_TAB_ICONS, rightCount, rightHtml, rightTab, rightTabs, STATUS_LIST, transcriptRow } from './panels.js';
import * as D from './dialogs.js';
import * as M from './meetdialogs.js';
import * as P from './dialogs-plus.js';
import { faceMenu, shareBarHtml, updateClock } from './sharebar.js';
import { Session, toHosts } from './meet/session.js';
import { Stage, LAYOUT_ICONS } from './meet/stage.js';
import { SCENES } from './meet/scenes.js';
import { Whiteboard } from './meet/whiteboard.js';
import { SignView } from './meet/signview.js';
import { chaptersOf, cuesOf, marksOf, srtOf, vttOf } from './meet/cues.js';
import { Camera, Microphone, listDevices, mediaError, screenSupported } from './meet/media.js';
import { parseCode, parseLink } from './meet/link.js';
import { setSoundSpeaker } from './meet/sounds.js';
import { saveBlob, saveText } from './meet/recorder.js';
import { addRecent, clearRecent, forgetServer, loadStore, nextStart, putRegistration, putScheduled, rememberServer, removeScheduled, save, store, teamSecret } from './meet/store.js';

const root = document.querySelector('#app');
const desktop = isDesktop();
/** A window of its own on a computer (a phone's program has one screen). */
const windowed = desktop && !isMobile();
const appWindow = windowed ? getCurrentWindow() : null;
// What the user arranged (dashboard cards, panels, theme …) is also written to a file at once.
if (desktop) keepSettingsWith((settings) => { void host('data_set', { key: 'windowSettings', value: settings }).catch(() => {}); });
const VERSION = globalThis.__MYMEET_BUILD__?.version ?? '1.0.0';
const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
const h = escapeHtml;
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const REACTIONS = ['👍', '👏', '😂', '😮', '❤️', '🎉', '🙌', '🤔'];
const MEDIA_KEYS = ['mic', 'noise', 'echoCancel', 'autoGain', 'micVolume', 'camera', 'quality', 'filter', 'background', 'backgroundImage', 'backgroundVideo', 'backgroundVideoToken', 'light', 'touchUp', 'avatar', 'originalSound', 'stereo', 'gestures', 'captionTranslate'];

const state = {
  settings: loadSettings(),
  showStart: false,
  maximized: false,
  fullscreen: false,
  mini: false,
  minWidth: 0,
  notice: null,
  logs: [],
  transfers: [],
  lan: [],
  discovering: false,
  recordings: null,
  /** The cloud recordings on the server (null: not asked yet). */
  cloud: null,
  peopleFilter: '',
  chatTo: '0',
  chatDraft: '',
  /** The chat message whose reaction picker is open, and the one being changed (0: none). */
  chatReactFor: 0,
  chatEditing: 0,
  chatEditText: '',
  /** Team chat: the message being changed, the one whose reactions are picked, what is written in the thread. */
  teamEditing: 0,
  teamEditText: '',
  teamReactFor: 0,
  threadDraft: '',
  /** The chat is in a window of its own (ui/chatwin.js). */
  chatOut: false,
  qaFilter: 'all',
  qaSort: 'top',
  logFilter: { level: 'all', text: '' },
  view: { pinned: '', page: 0, whiteboard: false, annotate: false, annotateMode: 'pen' },
  startCamera: false,
};
state.showStart = state.settings.showStartPage;
if (!state.settings.folded || typeof state.settings.folded !== 'object') state.settings.folded = {};
globalThis.__closeLabel = t('window.close');
setPopupEffect((kind) => popupOptions(state.settings, kind));

const listeners = new Map();
const session = new Session({ emit: (kind, detail) => onSession(kind, detail ?? {}), settings: () => state.settings, version: VERSION });

// ───────────────────────── small helpers

let noticeTimer = 0;
function notify(kind, text) {
  state.notice = { kind, text };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, 6000);
  renderStatus();
  addLog(kind === 'error' ? 'error' : kind === 'warn' ? 'warn' : 'info', { text });
}

function addLog(level, entry) {
  const e = { id: state.logs.length + 1, at: Date.now(), level, ...entry };
  state.logs.push(e);
  if (state.logs.length > 2000) state.logs.shift();
  appendLog(e);
}

const errorText = (error) => { const code = error?.code ?? error?.message ?? String(error); return t(`error.${code}`, null, t(code, null, code)); };
const openUrl = (url) => (desktop ? host('open_url', { url }) : Promise.resolve(window.open(url, '_blank', 'noopener')));
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); notify('success', t('notice.copied')); } catch { notify('error', t('notice.copyFailed')); }
}

function profileName() { return store().profile?.name || session.account?.name || t('profile.defaultName'); }
async function setProfileName(name) {
  await save('profile', { ...store().profile, name: name.trim().slice(0, 60) });
  if (session.inMeeting && name.trim()) session.rename(name.trim());
  // Team chat shows the new name too (also when it is only just being opened, with the old one).
  if (session.team && session.welcome && name.trim()) session.send({ t: 'team', op: 'open', secret: teamSecret(), name: name.trim() });
  renderLeft();
}

const defaultServer = () => (desktop ? store().lastServer || store().servers[0]?.address || '' : '');

const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i;

/** The link others open: the server's own page (the browser client) with the code after # and the
 *  passcode as ?pwd=, so the link alone lets a guest in (to the waiting room, when it is on). */
function meetingLink(code, server = session.conn.address, passcode = '') {
  let base;
  if (!desktop) base = location.origin;
  else {
    const address = server || defaultServer() || 'localhost';
    const hostPart = address.replace(/^(https?|wss?):\/\//, '').replace(/\/.*$/, '');
    base = `${/^(http|ws):\/\//.test(address) ? 'http' : 'https'}://${hostPart.includes(':') && !hostPart.startsWith('[') ? hostPart : `${hostPart}:47800`}`.replace(/:(\d+):47800/, ':$1');
  }
  if (code) base = reachableBase(base, server);
  return `${base}/#${code}${code && passcode ? `?pwd=${encodeURIComponent(passcode)}` : ''}`;
}

/** "localhost" reaches only this computer: an invitation names the server's address toward the network (welcome.addresses). */
function reachableBase(base, server) {
  try {
    const url = new URL(base);
    const lan = session.welcome?.addresses?.find((a) => !LOOPBACK.test(a) && a !== '::1');
    const sameServer = !desktop || !server || server === session.conn.address;
    if (!LOOPBACK.test(url.hostname) || !lan || !sameServer) return base;
    url.hostname = lan.includes(':') ? `[${lan}]` : lan;
    return url.origin;
  } catch { return base; }
}

/** A full address on the meeting server for one of its paths (a cloud recording, the live page). */
function serverUrl(path, server = session.conn.address) {
  return `${meetingLink('', server).replace(/\/#$/, '')}${path}`;
}

/** The address a SIP phone (or a SIP trunk) calls to join: sip:<code>*<passcode>@server:port. */
function sipAddress(code, passcode = '', server = session.conn.address) {
  const port = session.welcome?.sip?.port;
  if (!port || !code) return '';
  // The same reachable address as the invitation link (not localhost).
  const hostName = new URL(meetingLink(code, server)).hostname.replace(/^\[|\]$/g, '');
  return `sip:${code.replace(/\D/g, '')}${passcode ? `*${passcode}` : ''}@${hostName.includes(':') ? `[${hostName}]` : hostName}:${port}`;
}

/** The address an H.323 room system calls to join: h323:<code>*<passcode>@server[:port]. */
function h323Address(code, passcode = '', server = session.conn.address) {
  const port = session.welcome?.sip?.h323;
  if (!port || !code) return '';
  const hostName = new URL(meetingLink(code, server)).hostname.replace(/^\[|\]$/g, '');
  return `h323:${code.replace(/\D/g, '')}${passcode ? `*${passcode}` : ''}@${hostName.includes(':') ? `[${hostName}]` : hostName}${port === 1720 ? '' : `:${port}`}`;
}

/** Scheduled meetings still to come, soonest first, with `next` (their next time). */
function upcoming() {
  const now = Date.now();
  return store().scheduled.filter((m) => !desktop || true).map((m) => ({ ...m, next: nextStart(m, now) })).filter((m) => m.next).sort((a, b) => a.next - b.next);
}

function pages() {
  const list = ['home', 'team'];
  // (A server may have turned them off; with one open here, its page stays.)
  if (session.docsOn || docs.open) list.push('docs');
  if (session.clipsOn || clips.rec || clips.film) list.push('clips');
  if (session.phase !== 'idle') list.push('meeting');
  list.push('schedule', 'recordings', 'servers');
  return list;
}

/** What the dialogs and pages need of the window. */
const app = {
  state,
  session,
  /** A chat picture's address for its preview ('' while it loads; then it is put in). */
  chatImage: (file) => imageSrc(file, session.welcome?.token ?? '', (id, url) => showLoaded(document, id, url)),
  desktop,
  windowed,
  version: VERSION,
  notify,
  errorText,
  copyText,
  openUrl,
  meetingLink,
  serverUrl,
  sipAddress,
  h323Address,
  registerLink,
  personalLink,
  defaultServer,
  upcoming,
  pages,
  profileName,
  setProfileName,
  updateSettings,
  resetSettings,
  logVisible: (e) => (state.logFilter.level === 'all' || e.level === state.logFilter.level) && (!state.logFilter.text || logText(e).toLowerCase().includes(state.logFilter.text.toLowerCase())),
  mediaErrorKey: (e) => mediaError(e),
  run: (id, ctx) => run(id, ctx),
  onSession(kind, fn) {
    if (!listeners.has(kind)) listeners.set(kind, new Set());
    listeners.get(kind).add(fn);
    return () => listeners.get(kind)?.delete(fn);
  },
  /** The film being made moved on: its clock in the status bar (there it can be stopped from any page). */
  clipTick() {
    const el = root?.querySelector('[data-clip-clock]');
    if (Boolean(el) !== Boolean(clips.recording)) later('status');
    else if (el) el.textContent = fmtSeconds(Math.floor(clips.recording.ms / 1000));
  },
};
/** The pages that stay as they are while another one is shown: documents, clips. */
const docs = new DocsPage(app);
const clips = new ClipsPage(app);

// ───────────────────────── settings of this window

function updateSettings(patch) {
  const before = state.settings;
  state.settings = normalizeSettings({ ...state.settings, ...patch });
  state.settings.folded = patch.folded ?? before.folded ?? {};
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
  const media = MEDIA_KEYS.filter((k) => k in patch);
  if (media.length) session.mediaSettingsChanged(media).catch(() => {});
  if ('speaker' in patch) setSoundSpeaker(state.settings.speaker);
  if ('showCaptions' in patch) stage?.drawCaptions(state.settings.showCaptions);
  if ('showSign' in patch || 'signBox' in patch) signView?.update();
  if (['layout', 'pageSize', 'hideSelf', 'hideNoVideo', 'mirror', 'speaker'].some((k) => k in patch)) { state.view.page = 0; stage?.update(); renderMeetingBar(); }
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
  state.settings.folded = {};
  storeSettings(state.settings);
  applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
  applyFont({ fontWeight: 400, fontStyle: 'normal', ...state.settings });
  renderAll(true);
}

// ───────────────────────── meetings: starting, joining, leaving

/** Shows the meeting (leaves the start page, goes to the meeting page). */
function showMeeting() {
  if (state.showStart) showStartPage(false);
  if (state.settings.page !== 'meeting') { updateSettings({ page: 'meeting' }); renderAll(); }
}

let inviteAfterCreate = false;
const lastPending = new Map();

async function newMeeting() {
  if (session.phase !== 'idle' && !(await leaveFirst())) return;
  const opts = await M.newMeetingPopup(app);
  if (!opts) return;
  session.local.audio = opts.audio;
  session.local.video = opts.video;
  session.local.companion = false;
  session.local.viewer = false;
  // Once the server made it (phase: joined), its link and invitation open, ready to copy and send.
  // Set before asking: the answer can come while this function still awaits.
  inviteAfterCreate = state.settings.inviteOnCreate !== false;
  try {
    await session.create(opts);
    if (desktop && opts.address) await rememberServer(session.conn.address);
    showMeeting();
  } catch (e) { inviteAfterCreate = false; notify('error', errorText(e)); }
}

async function joinMeeting(prefill = {}) {
  if (session.phase !== 'idle' && !(await leaveFirst())) return;
  // A personal registration link: its key is kept, and the join uses it.
  if (prefill.token && prefill.code) await putRegistration({ server: prefill.address || defaultServer(), code: prefill.code, token: prefill.token });
  const opts = await M.joinPopup(app, prefill);
  if (!opts) return;
  await doJoin({ ...opts, regToken: prefill.token || '', panelistKey: prefill.panelistKey || '' });
}

/** The registration form of a meeting that asks for it; joins once approved. */
async function registerFor({ code, address = '' } = {}) {
  const result = await M.registerPopup(app, { code, address: address || (desktop ? defaultServer() : '') });
  if (result?.join) joinMeeting({ code: result.code, address: result.address, token: result.token });
}

/** The link to register for a meeting (its invitation names it instead of the join link). */
function registerLink(code, server = session.conn.address) {
  return meetingLink(code, server).replace(/#.*$/, `#register/${code}`);
}

/** Someone's own join link once approved. */
function personalLink(code, token, server = session.conn.address) {
  return meetingLink(code, server).replace(/#.*$/, `#${code}?tk=${encodeURIComponent(token)}`);
}

async function doJoin(opts) {
  lastJoin = opts;
  try {
    if (opts.name && !store().profile?.name) await setProfileName(opts.name);
    await session.join(opts);
    if (desktop && opts.address) await rememberServer(session.conn.address);
    showMeeting();
  } catch (e) { notify('error', errorText(e)); }
}

async function leaveFirst() {
  const ok = await confirmPopup({ title: t('leave.title'), message: t('leave.forNew'), ok: t('leave.leave'), cancel: t('action.cancel'), danger: true, glyph: 'leaveCall' });
  if (ok) session.leave();
  return ok;
}

async function leaveMeeting() {
  if (session.phase === 'idle') return;
  if (session.phase !== 'in' || !state.settings.confirmLeave) { session.leave(); return; }
  const choice = await M.leavePopup(app);
  if (choice === 'end') session.endForAll();
  else if (choice === 'leave') session.leave();
}

async function scheduleMeeting(existing = null) {
  const opts = await M.schedulePopup(app, existing);
  if (!opts) return;
  try {
    const done = await session.schedule(opts);
    const item = { code: done.code, hostKey: done.hostKey, panelistKey: done.panelistKey || '', title: done.title, start: done.start, minutes: done.minutes, repeat: done.repeat, passcode: opts.passcode, settings: opts.settings, server: opts.address || session.conn.address };
    await putScheduled(item);
    if (desktop && opts.address) await rememberServer(session.conn.address);
    notify('success', t(existing ? 'notice.scheduleSaved' : 'notice.scheduled', { title: done.title }));
    renderAll();
    if (!existing) M.invitePopup(app, item);
  } catch (e) { notify('error', errorText(e)); }
}

const scheduledOf = (value) => { const [server, code] = String(value).split('|'); return store().scheduled.find((m) => m.code === code && m.server === server); };

async function startScheduled(value) {
  const m = scheduledOf(value);
  if (!m) return;
  if (session.phase !== 'idle' && !(await leaveFirst())) return;
  session.local.audio = state.settings.joinAudio;
  session.local.video = state.settings.joinVideo;
  await doJoin({ address: m.server, code: m.code, passcode: m.passcode ?? '', audio: state.settings.joinAudio, video: state.settings.joinVideo });
}

async function deleteScheduled(value) {
  const m = scheduledOf(value);
  if (!m) return;
  const ok = await confirmPopup({ title: t('schedule.deleteTitle'), message: t('schedule.deleteMessage', { title: m.title }), ok: t('action.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' });
  if (!ok) return;
  await removeScheduled(m.code, m.server);
  session.unschedule({ address: m.server, code: m.code, hostKey: m.hostKey }).catch(() => {});
  renderAll();
}

/** Control is given once the system allows it (macOS and Wayland ask their own question). */
async function giveControl(to) {
  try {
    await host('rc_prepare');
    session.grantControl(to);
  } catch (error) {
    session.denyControl(to);
    const code = String(error?.message ?? error);
    notify('error', t(`error.${code}`, null, t('error.rc.blocked')));
  }
  later('bar');
}

/** A share without a camera: a new meeting where one shares the screen at once. */
async function shareOnly() {
  if (session.phase !== 'idle' && !(await leaveFirst())) return;
  const address = defaultServer();
  if (desktop && !address) { notify('warn', t('join.noServer')); goPage('servers'); return; }
  session.local.audio = false;
  session.local.video = false;
  try {
    await session.create({ address, title: t('home.shareOnlyTitle', { name: profileName() }), passcode: '', settings: {} });
    showMeeting();
    pendingShare = true;
  } catch (e) { notify('error', errorText(e)); }
}
let pendingShare = false;

// ───────────────────────── media and the meeting's controls

const toggleAudio = () => session.setAudio(!session.local.audio);
const toggleVideo = () => session.setVideo(!session.local.video);
async function toggleShare() {
  if (session.local.screen) { session.stopScreen(); return; }
  if (!screenSupported()) { notify('error', t('share.unsupported')); return; }
  await session.startScreen({ audio: state.settings.shareAudio });
}

/** A second camera as the shared screen (a document camera, a camera on a board): which one is asked. */
async function shareCamera() {
  if (session.local.screen) session.stopScreen();
  const cams = (await listDevices().catch(() => ({ videoinput: [] }))).videoinput;
  if (!cams.length) { notify('error', t('share.noCamera')); return; }
  const id = await D.choicePopup({ kind: 'share-camera', title: t('share.cameraTitle'), message: t('share.cameraMessage'), glyph: 'documentCamera', choices: [{ id: '', label: t('action.cancel'), glyph: 'close' }, ...cams.map((c, i) => ({ id: c.id || `#${i}`, label: c.label, glyph: 'camera', primary: i === cams.length - 1 }))] });
  if (id === null || id === '') return;
  await session.startScreen({ camera: id.startsWith('#') ? '' : id });
}

/** The screen is shared first when it is not yet: what follows is done to it. */
async function shareFirst() {
  if (session.local.screen) return true;
  if (!screenSupported()) { notify('error', t('share.unsupported')); return false; }
  await session.startScreen({ audio: state.settings.shareAudio });
  return session.local.screen;
}

async function shareRegion() {
  if (!(await shareFirst())) return;
  const r = await P.regionPopup(app);
  if (r) await session.shareRegion(r.region);
}

async function shareVideo(file = null) {
  const picked = file ?? await pickFile('video/*');
  if (picked) await session.shareVideo(picked);
}

/** Oneself over what is shared: on, off, or another shape, corner or size (kept for the next time). */
async function shareFace(patch = null) {
  if (!(await shareFirst())) return;
  const now = session.share.face;
  const next = { ...state.settings.shareFace, ...(patch ?? { on: !now.on }) };
  try { await session.shareFace(next); } catch (e) { notify('error', t(mediaError(e))); return; }
  updateSettings({ shareFace: { corner: next.corner, size: next.size, shape: next.shape } });
}

function shareMenu(anchor) {
  const on = session.local.screen;
  const item = (id) => ({ label: labelOf(id), glyph: glyphOf(id), disabled: !commandEnabled(id), checked: commands[id].checked?.(), run: () => run(id) });
  showMenu([item('share'), item('shareRegion'), item('shareVideo'), item('shareCamera'), '-', item('shareFace'),
    { label: t('slides.let'), glyph: 'presentation', disabled: !on, run: () => slidesMenu(anchor) },
    '-', { label: t('pref.shareAudio'), glyph: 'speaker', checked: state.settings.shareAudio, disabled: on, run: () => updateSettings({ shareAudio: !state.settings.shareAudio }) }], anchor);
}

/** Who may turn the presenter's slides: checked; chosen again, they may not any more. */
function slidesMenu(anchor) {
  const may = session.slideTurners;
  const others = [...session.people.values()].filter((p) => !p.waiting && p.id !== session.myId && p.device !== 'phone');
  showMenu(others.length ? others.map((p) => ({ label: p.name, glyph: 'user', checked: may.includes(p.id), run: () => session.slides(may.includes(p.id) ? 'revoke' : 'grant', p.id) })) : [{ label: t('slides.nobody'), glyph: 'info', disabled: true }], anchor);
}

const pickFile = (accept = '', multiple = false) => new Promise((resolve) => {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept, multiple });
  input.addEventListener('change', () => resolve(multiple ? [...(input.files ?? [])] : input.files?.[0] ?? null));
  input.addEventListener('cancel', () => resolve(multiple ? [] : null));
  input.click();
});

/** The bar over the stage while one shares, or may turn someone's slides. */
function renderShareBar() {
  const box = root.querySelector('[data-share-bar-host]');
  if (!box) return;
  const html = session.inMeeting ? shareBarHtml(session) : '';
  if (box.dataset.html === html) return;
  // The film's clock alone does not draw the bar again (its slider may be held).
  box.dataset.html = html;
  box.innerHTML = html;
  stage?.size();
}

// ───────────────────────── sign language, the survey, chapters, boards, notifications

async function signSetup() {
  const ids = await P.signPopup(app);
  if (ids) { session.hostAction('sign', { ids }); updateSettings({ showSign: true }); }
}

function signMenu(anchor) {
  const on = (session.m?.sign ?? []).length > 0;
  if (!on && session.isMod) return signSetup();
  return showMenu([
    { label: t(state.settings.showSign ? 'sign.hide' : 'sign.show'), glyph: state.settings.showSign ? 'hideSelf' : 'eye', run: () => updateSettings({ showSign: !state.settings.showSign }) },
    ...(session.isMod ? [{ label: t('sign.choose'), glyph: 'gear', run: signSetup }] : []),
  ], anchor);
}

async function surveySetup() {
  const form = await P.surveyEditPopup(app);
  if (!form) return;
  session.hostAction('set', { key: 'survey', value: form.questions.length ? form : null });
  notify('success', t(form.questions.length ? 'survey.saved' : 'survey.removed'));
}

async function markChapter() {
  const title = await D.promptPopup({ title: t('chapter.title'), label: t('chapter.name'), placeholder: t('chapter.hint'), max: 100, glyph: 'chapter' });
  if (!title) return;
  session.hostAction('chapter', { title });
  notify('success', t('chapter.marked', { title }));
}

async function pushSetup() {
  const now = await session.pushState();
  const on = now === 'on';
  const choices = [{ id: '', label: t('action.close'), glyph: 'close' }, ...(on ? [{ id: 'off', label: t('push.turnOff'), glyph: 'unlink', danger: true }, { id: 'test', label: t('push.test'), glyph: 'notify', primary: true }] : now === 'ask' ? [{ id: 'on', label: t('push.turnOn'), glyph: 'notify', primary: true }] : [])];
  const what = await D.choicePopup({ kind: 'push', title: t('push.title'), message: `${t('push.tip')}. ${t(`push.state.${now}`)}`, glyph: 'notify', choices });
  if (what === 'on') { await session.pushOn(getLanguage()); notify('success', t('push.on')); }
  if (what === 'off') { await session.pushOff(); notify('info', t('push.offNow')); }
  if (what === 'test') notify('success', t('push.tested', { n: await session.pushTest() }));
}

/** An anchor for a menu: the command's button, or the "more" button it went into. */
const anchorOf = (ctx, id) => [ctx?.anchor, root.querySelector(`.control-bar [data-command="${id}"]`), root.querySelector('[data-cb-more]'), root.querySelector('[data-menu="tools"]')].find((el) => el && el.getBoundingClientRect().width > 0);

function recordingSources() {
  const tiles = [];
  for (const el of stage?.root.querySelectorAll('.tile') ?? []) {
    const p = session.people.get(Number(el.dataset.id));
    if (!p) continue;
    tiles.push({ video: el.querySelector('video'), name: p.name, screen: el.dataset.kind === 'screen', speaking: session.speaking.has(p.id), muted: !p.audio, off: el.classList.contains('no-video'), color: el.querySelector('.tile-avatar span')?.style.background });
  }
  const audio = [];
  if (session.mic.track && session.local.audio) audio.push(session.mic.track);
  for (const peer of session.mesh.peers.values()) for (const s of peer.streams.values()) audio.push(...s.getAudioTracks());
  return { tiles, audio };
}

async function toggleRecord() {
  // The files are kept when the recording ends, however it ends (onSession 'record').
  if (session.rec) { await session.stopRecording(); return; }
  if (!session.isMod && !session.me?.mayRecord) {
    if (session.m?.settings?.allowRecordRequest === false) { notify('warn', t('record.notAllowed')); return; }
    askedRecord = true;
    notify('info', t('record.asked'));
  }
  await session.startRecording(recordingSources);
}

async function toggleCloudRecord() {
  if (session.cloud) { await session.stopCloud(); notify('info', t('cloud.stopped')); return; }
  if (!session.isMod && !session.me?.mayRecord) { notify('warn', t('error.record.notAllowed')); return; }
  await session.startCloud(recordingSources);
  notify('success', t('cloud.started'));
}

function openSummary() {
  M.summaryPopup(app);
  session.requestSummary(getLanguage());
}

async function togglePip() {
  try { await stage?.pictureInPicture(); } catch { notify('error', t('pip.unavailable')); }
}

async function toggleFullscreen() {
  state.fullscreen = !state.fullscreen;
  if (windowed) await host('set_fullscreen', { on: state.fullscreen }).catch(() => {});
  else if (state.fullscreen) await document.documentElement.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  root.classList.toggle('fullscreen', state.fullscreen);
  renderToolbarState();
  updateMinimumWidth();
}

/** A small window on top of the others with just the stage (desktop). */
async function toggleMini() {
  if (!windowed) return togglePip();
  state.mini = !state.mini;
  root.classList.toggle('mini', state.mini);
  await host('set_mini', { on: state.mini, width: 420, height: 300 }).catch(() => {});
  if (!state.mini) updateMinimumWidth();
  stage?.size();
  renderToolbarState();
  return undefined;
}

function toggleBoard(on = !state.view.whiteboard) {
  state.view.whiteboard = on;
  ensureBoard();
  stage?.update();
  renderMeetingBar();
  renderToolbarState();
}

function sendReaction(emoji) {
  if (!session.inMeeting) return;
  if (session.m?.settings?.allowReactions === false && !session.isMod) { notify('warn', t('react.off')); return; }
  session.react(emoji);
}

function reactionMenu(anchor) {
  const status = STATUS_LIST.map(([k, e]) => ({ label: `${e} ${t(`status.${k}`)}`, checked: session.me?.status === k, run: () => session.setStatus(session.me?.status === k ? '' : k) }));
  showMenu([
    { grid: true, title: t('react.title'), glyph: 'reaction', columns: 4, items: REACTIONS.map((e) => ({ label: e, html: `<span class="emoji-big">${e}</span>`, run: () => sendReaction(e) })) },
    '-',
    { label: t(session.local.hand ? 'action.lowerHand' : 'action.raiseHand'), glyph: 'hand', run: () => session.setHand(!session.local.hand) },
    '-',
    ...status,
    { label: t('status.clear'), glyph: 'close', run: () => session.setStatus('') },
  ], anchor, { className: 'reaction-menu' });
}

function layoutMenu(anchor) {
  showMenu([
    ...LAYOUT_IDS.map((id) => ({ label: t(`layout.${id}`), glyph: LAYOUT_ICONS[id], checked: state.settings.layout === id, run: () => updateSettings({ layout: id }) })),
    '-',
    ...[4, 9, 16, 25, 49].map((n) => ({ label: t('pref.tiles', { n }), glyph: `n:${n}`, checked: state.settings.pageSize === n, run: () => updateSettings({ pageSize: n }) })),
    '-',
    { label: t('pref.hideSelf'), glyph: 'hideSelf', checked: state.settings.hideSelf, run: () => updateSettings({ hideSelf: !state.settings.hideSelf }) },
    { label: t('pref.hideNoVideo'), glyph: 'cameraOff', checked: state.settings.hideNoVideo, run: () => updateSettings({ hideNoVideo: !state.settings.hideNoVideo }) },
    { label: t('pref.mirror'), glyph: 'mirror', checked: state.settings.mirror, run: () => updateSettings({ mirror: !state.settings.mirror }) },
    state.view.pinned ? { label: t('tile.unpin'), glyph: 'unpin', run: () => { state.view.pinned = ''; stage?.update(); } } : null,
  ].filter(Boolean), anchor);
}

// ───────────────────────── the server's user accounts

/** Asks for the ID and password of this server (once at a time). */
async function accountSignIn({ required = false } = {}) {
  if (findPopup('account-sign-in')) return;
  const me = await D.accountSignInPopup(app, { server: session.conn.server || session.conn.address, required, signIn: (login, password, code) => session.signInAccount(login, password, code), signUp: commandEnabled('accountSignUp'), forgot: Boolean(session.welcome?.mail) });
  if (me === 'signUp') return accountSignUp();
  if (me === 'forgot') return accountForgot();
  if (me) notify('success', t('account.signedIn', { name: me.name || me.login || me.email }));
  later('menubar', 'status', 'start');
}

const MIN_PASSWORD = () => session.accounts.minPassword ?? 8;

/** Makes an account on this server (its settings say who may). */
async function accountSignUp() {
  const me = await D.accountFormPopup(app, {
    kind: 'account-sign-up', title: t('account.signUp'), glyph: 'userAdd', ok: t('account.signUp'), min: MIN_PASSWORD(),
    hint: t('account.signUpHint', { server: session.conn.server || session.conn.address, n: MIN_PASSWORD() }),
    fields: [['name', 'identity', 'account.name', 'text'], ['email', 'emailInvite', 'account.email', 'email'], ['password', 'password', 'account.password', 'password'], ['again', 'password', 'account.again', 'password']],
    values: { name: store().profile?.name ?? '' }, send: (v) => session.signUpAccount(v),
  });
  if (me) notify('success', t('account.signedIn', { name: me.name || me.login || me.email }));
  later('menubar', 'status', 'start');
}

/** A forgotten password: the server mails a code, the code sets a new one. */
async function accountForgot() {
  const sent = await D.accountFormPopup(app, {
    kind: 'account-forgot', title: t('account.forgotTitle'), glyph: 'key', ok: t('account.sendCode'), hint: t('account.forgotHint'),
    fields: [['email', 'emailInvite', 'account.email', 'email']], send: async (v) => { await session.forgotPassword(v.email); return v; },
  });
  if (!sent) return;
  const me = await D.accountFormPopup(app, {
    kind: 'account-reset', title: t('account.resetTitle'), glyph: 'key', ok: t('account.setPassword'), min: MIN_PASSWORD(), hint: t('account.resetHint', { email: sent.email, n: MIN_PASSWORD() }),
    fields: [['code', 'key', 'account.code', 'text'], ['password', 'password', 'account.newPassword', 'password'], ['again', 'password', 'account.again', 'password']],
    send: (v) => session.resetPassword({ email: sent.email, code: v.code, password: v.password }),
  });
  // With the two-step sign-in the new password alone signs nobody in.
  if (me?.op === 'passwordReset') { notify('success', t('account.resetDone')); return accountSignIn(); }
  if (me) notify('success', t('account.signedIn', { name: me.name || me.login || me.email }));
  later('menubar', 'status', 'start');
}

async function accountPassword() {
  const done = await D.accountFormPopup(app, {
    kind: 'account-password', title: t('account.changePassword'), glyph: 'password', ok: t('account.setPassword'), min: MIN_PASSWORD(), hint: t('account.changeHint', { n: MIN_PASSWORD() }),
    fields: [['old', 'key', 'account.oldPassword', 'password'], ['password', 'password', 'account.newPassword', 'password'], ['again', 'password', 'account.again', 'password']],
    send: (v) => session.changePassword(v.old, v.password),
  });
  if (done) notify('success', t('account.passwordChanged'));
}

/** The account's personal room: a code of its own that is always there. */
async function accountRoom() {
  const me = session.account;
  if (!me?.pmi) return;
  addRecent({ code: me.pmi, title: t('account.room'), server: session.conn.address, hostKey: me.pmiHostKey, minutes: 0 });
  await joinMeeting({ code: me.pmi, address: session.conn.address });
}

function accountSignOut() {
  session.signOutAccount();
  notify('info', t('account.signedOut'));
  later('menubar', 'status', 'start');
}

/** Single sign-on: the server's identity provider in a browser; the app waits for the person. */
async function ssoSignIn() {
  notify('info', t('sso.opening'));
  try {
    const who = await session.signIn(openUrl);
    notify('success', t('sso.signedIn', { name: who.name, email: who.email }));
  } catch (e) {
    notify('error', t(`error.${e.message}`) === `error.${e.message}` ? e.message : t(`error.${e.message}`));
  }
  later('menubar', 'status', 'bar');
}

function ssoSignOut() {
  session.signOut();
  notify('info', t('sso.signedOut'));
  later('menubar', 'status');
}

/** The immersive view (hosts): a scene for everyone, or off. */
function immersiveMenu(anchor) {
  const now = session.m?.settings?.immersive ?? 'off';
  showMenu([
    ...SCENES.map((id) => ({ label: t(`scene.${id}`), glyph: 'immersive', checked: now === id, run: () => session.hostAction('set', { key: 'immersive', value: id }) })),
    '-',
    { label: t('scene.off'), glyph: 'gallery', checked: now === 'off', disabled: now === 'off', run: () => session.hostAction('set', { key: 'immersive', value: 'off' }) },
  ], anchor);
}

// ───────────────────────── team chat

function teamOpen(id) {
  if (!session.team?.channels.has(id)) return;
  if (state.teamOpen !== id) { Object.assign(state, { teamDraft: '', threadDraft: '', teamEditing: 0, teamReactFor: 0 }); session.team.thread = null; }
  state.teamOpen = id;
  if (!session.team.messages.has(id)) session.teamHistory(id);
  session.teamMarkRead(id);
  if (state.settings.page !== 'team' || state.showStart) goPage('team'); else later('center', 'left');
}

/** Files into the conversation, or into the thread that is open. */
async function teamFiles(files, thread = 0) {
  const channel = state.teamOpen;
  const max = (session.welcome?.maxFileMb ?? 100) * 1048576;
  for (const [i, file] of files.entries()) {
    if (file.size > max) { notify('error', t('chat.tooBig', { size: formatSize(max) })); continue; }
    const entry = { id: `up-${Date.now()}-${i}`, name: file.name, upload: true, done: 0, total: file.size, at: Date.now() };
    state.transfers.push(entry);
    renderTransfers();
    try {
      await session.teamUpload(channel, file, { thread, onProgress: (p) => { entry.done = p.done; entry.total = p.total || entry.total; renderTransfers(); } });
      entry.done = entry.total;
      entry.finished = true;
    } catch (e) { entry.error = errorText(e); notify('error', t('chat.uploadFailed', { error: entry.error })); }
    renderTransfers();
  }
}

const teamMsg = (id) => session.team?.messages.get(state.teamOpen)?.find((m) => m.id === id) ?? session.team?.thread?.messages.find((m) => m.id === id);

async function teamNewChannel() {
  const r = await M.teamChannelPopup(app);
  if (!r) return;
  const id = await session.teamCreate(r.name, r.public, r.members);
  if (id) teamOpen(id);
}

/** Starts a meeting at once and puts its link in the conversation. */
async function teamMeetNow(id) {
  const ch = session.team?.channels.get(id);
  if (!ch) return;
  if (session.phase !== 'idle' && !(await leaveFirst())) return;
  try {
    await session.create({ address: session.conn.address, title: t('team.meetTitle', { name: session.teamTitle(ch) }), settings: { waitingRoom: false } });
    // The server answers with the meeting's code; then the link goes out.
    for (let i = 0; i < 100 && session.phase !== 'in'; i += 1) await new Promise((r) => setTimeout(r, 100));
    if (session.phase !== 'in') return;
    session.teamSend(id, `${t('team.meetPosted')} ${meetingLink(session.code, session.conn.address, session.passcode)}`);
    showMeeting();
  } catch (e) { notify('error', errorText(e)); }
}

/** How the meeting's media goes: automatic, between the windows, or through the server's router. */
function mediaMenu(anchor) {
  const now = session.m?.settings?.media ?? 'auto';
  const e2ee = session.e2ee;
  showMenu(['auto', 'mesh', 'sfu'].map((id) => ({ label: t(`route.${id}`), glyph: id === 'sfu' ? 'serverList' : id === 'mesh' ? 'network' : 'sparkles', checked: now === id, disabled: e2ee && id !== 'mesh' && id !== now, run: () => session.hostAction('set', { key: 'media', value: id }) })), anchor);
}

/** Interpretation: the channel to listen to; an interpreter's own channel; the hosts' setup. */
function interpMenu(anchor) {
  const it = session.interpretation;
  const mine = session.myInterp;
  const items = [];
  if (mine) {
    const speak = session.me?.interpLang || mine.a;
    items.push({ label: t('interp.youInterpret', { a: t(`tlang.${mine.a}`), b: t(`tlang.${mine.b}`) }), glyph: 'interpretation', disabled: true });
    for (const l of [mine.a, mine.b]) items.push({ label: t('interp.speakIn', { lang: t(`tlang.${l}`) }), glyph: 'mic', checked: speak === l, run: () => session.setInterpLang(l) });
    items.push('-');
  } else if (it) {
    items.push({ label: t('interp.original'), glyph: 'speaker', checked: !session.listenLang, run: () => session.setListen('') });
    for (const l of it.languages) items.push({ label: t(`tlang.${l}`), glyph: 'interpretation', checked: session.listenLang === l, run: () => session.setListen(l) });
    items.push('-', { label: t('interp.muteOriginal'), glyph: 'muteAll', checked: session.muteOriginal, disabled: !session.listenLang, run: () => session.setListen(session.listenLang, !session.muteOriginal) });
  }
  if (session.isMod) items.push({ label: t('interp.setup'), glyph: 'gear', run: () => interpSetup() });
  showMenu(items.filter((x, i, a) => x !== '-' || (i > 0 && i < a.length - 1)), anchor);
}

async function interpSetup() {
  const result = await M.interpretationPopup(app);
  if (result) session.hostAction('interpretation', result);
}

function annotateMenu(anchor) {
  const sharing = [...session.people.values()].some((p) => p.screen);
  showMenu([
    { label: t('annotate.pen'), glyph: 'pencil', checked: state.view.annotate && state.view.annotateMode === 'pen', disabled: !sharing, run: () => { state.view.annotate = !(state.view.annotate && state.view.annotateMode === 'pen'); state.view.annotateMode = 'pen'; stage?.update(); renderToolbarState(); } },
    { label: t('annotate.laser'), glyph: 'laser', checked: state.view.annotate && state.view.annotateMode === 'laser', disabled: !sharing, run: () => { state.view.annotate = !(state.view.annotate && state.view.annotateMode === 'laser'); state.view.annotateMode = 'laser'; stage?.update(); renderToolbarState(); } },
    { label: t('annotate.clear'), glyph: 'eraser', disabled: !sharing, run: () => { const sharer = [...session.people.values()].find((p) => p.screen); if (sharer) stage?.clearAnnotations(sharer.id); } },
  ], anchor);
}

/** The menu of a person (their tile or their row): what one may do to them. */
function personMenu(p, anchor, kind = 'cam') {
  if (!p) return;
  const me = p.id === session.myId;
  const mod = session.isMod;
  const host = session.isHost;
  const key = `${p.id}:${kind}`;
  const items = [
    { label: t(state.view.pinned === key ? 'tile.unpin' : 'tile.pin'), glyph: state.view.pinned === key ? 'unpin' : 'pin', run: () => { state.view.pinned = state.view.pinned === key ? '' : key; stage?.update(); } },
  ];
  if (me) {
    items.push({ label: t('action.rename'), glyph: 'rename', run: renameSelf });
    if (kind === 'cam') items.push({ label: t('pref.mirror'), glyph: 'mirror', checked: state.settings.mirror, run: () => updateSettings({ mirror: !state.settings.mirror }) });
    if (session.local.hand) items.push({ label: t('action.lowerHand'), glyph: 'hand', run: () => session.setHand(false) });
  } else {
    if (session.m?.settings?.privateChat || mod) items.push({ label: t('people.chat'), glyph: 'chat', run: () => { state.chatTo = String(p.id); updateSettings({ rightTab: 'chat', showRightPanel: true }); renderRight(); root.querySelector('[data-chat-text]')?.focus(); } });
    items.push({ label: t('people.volume'), glyph: 'speaker', run: () => volumePopup(p) });
    if (!mod) items.push({ label: t('report.menu'), glyph: 'flag', run: async () => { const r = await M.reportPopup(p); if (r) session.report(p.id, r.reason, r.text); } });
    if (kind === 'screen' && desktop && session.rcOwner !== p.id) items.push({ label: t('rc.request'), glyph: 'remoteControl', run: () => { session.requestControl(p.id); notify('info', t('rc.requested', { name: p.name })); } });
    if (kind === 'screen' && session.slidesOf !== p.id) items.push({ label: t('slides.request'), glyph: 'presentation', run: () => { session.slides('request', p.id); notify('info', t('slides.requested', { name: p.name })); } });
    if (kind === 'screen' && session.slidesOf === p.id) items.push({ label: t('slides.end'), glyph: 'close', run: () => session.slides('stop', p.id) });
    if (kind === 'screen' && session.rcOwner === p.id) items.push({ label: t('rc.stop'), glyph: 'stopControl', run: () => session.stopControl() });
  }
  if (mod && !(p.role === 'host' && !host)) {
    items.push('-');
    items.push({ label: t((session.m?.spotlight ?? []).includes(p.id) ? 'host.unspotlight' : 'host.spotlight'), glyph: 'spotlight', run: () => session.hostAction('spotlight', { id: p.id }) });
    if ((session.m?.spotlight ?? []).length && !(session.m?.spotlight ?? []).includes(p.id)) items.push({ label: t('host.addSpotlight'), glyph: 'spotlight', run: () => session.hostAction('spotlight', { id: p.id, add: true }) });
    if (!me) {
      items.push(p.audio ? { label: t('host.mute'), glyph: 'micOff', run: () => session.hostAction('mute', { id: p.id }) } : { label: t('host.askUnmute'), glyph: 'mic', run: () => session.hostAction('askUnmute', { id: p.id }) });
      items.push(p.video ? { label: t('host.stopVideo'), glyph: 'cameraOff', run: () => session.hostAction('stopVideo', { id: p.id }) } : { label: t('host.askVideo'), glyph: 'camera', run: () => session.hostAction('askVideo', { id: p.id }) });
      if (p.screen) items.push({ label: t('host.stopShare'), glyph: 'screenShareOff', run: () => session.hostAction('stopShare', { id: p.id }) });
      if (p.handAt) items.push({ label: t('host.lowerHand'), glyph: 'hand', run: () => session.hostAction('lowerHands') });
      items.push({ label: t('host.rename'), glyph: 'rename', run: async () => { const name = await D.promptPopup({ title: t('host.rename'), label: t('join.name'), value: p.name, max: 60 }); if (name) session.hostAction('rename', { id: p.id, name }); } });
      if (host && p.role !== 'cohost') items.push({ label: t('host.makeCohost'), glyph: 'cohost', run: () => session.hostAction('role', { id: p.id, role: 'cohost' }) });
      if (host && p.role === 'cohost') items.push({ label: t('host.removeCohost'), glyph: 'user', run: () => session.hostAction('role', { id: p.id, role: 'participant' }) });
      if (host) items.push({ label: t('host.makeHost'), glyph: 'crown', run: async () => { if (await confirmPopup({ title: t('host.makeHost'), message: t('host.makeHostConfirm', { name: p.name }), ok: t('host.makeHost'), cancel: t('action.cancel'), glyph: 'crown' })) session.hostAction('role', { id: p.id, role: 'host' }); } });
      if (p.role !== 'viewer' && p.device !== 'phone') { const sign = session.m?.sign ?? []; const on = sign.includes(p.id); items.push({ label: t('sign.view'), glyph: 'signLanguage', checked: on, disabled: !on && sign.length >= 4, run: () => session.hostAction('sign', { ids: on ? sign.filter((x) => x !== p.id) : [...sign, p.id] }) }); }
      if (p.role === 'participant') items.push({ label: t(session.m?.settings?.webinar ? 'webinar.demote' : 'host.makeViewer'), glyph: 'viewer', run: () => session.hostAction('role', { id: p.id, role: 'viewer' }) });
      if (p.role === 'viewer') items.push({ label: t(session.m?.settings?.webinar ? 'webinar.promote' : 'host.makeParticipant'), glyph: 'user', run: () => session.hostAction('role', { id: p.id, role: 'participant' }) });
      items.push({ label: t(p.mayRecord ? 'host.disallowRecord' : 'host.allowRecord'), glyph: 'record', run: () => session.hostAction('allowRecord', { id: p.id, on: !p.mayRecord }) });
      if ((session.m?.recording ?? []).includes(p.id)) items.push({ label: t('host.stopRecord'), glyph: 'recordStop', run: () => session.hostAction('stopRecord', { id: p.id }) });
      items.push({ label: t('host.captioner'), glyph: 'captions', checked: session.m?.captioner === p.id, run: () => session.hostAction('captioner', { id: session.m?.captioner === p.id ? 0 : p.id }) });
      items.push('-');
      items.push({ label: t('host.toWaiting'), glyph: 'waitingRoom', run: () => session.hostAction('toWaiting', { id: p.id }) });
      items.push({ label: t('host.remove'), glyph: 'disconnect', danger: true, run: async () => { if (await confirmPopup({ title: t('host.remove'), message: t('host.removeConfirm', { name: p.name }), ok: t('host.remove'), cancel: t('action.cancel'), danger: true, glyph: 'disconnect' })) session.hostAction('remove', { id: p.id }); } });
    }
  }
  showMenu(items, anchor);
}

function volumePopup(p) {
  const current = stage?.volumes.get(p.id) ?? 100;
  D.choicePopup({ kind: 'volume', title: t('people.volumeOf', { name: p.name }), message: t('people.volumeHint'), glyph: 'speaker', choices: [0, 50, 100].map((v) => ({ id: String(v), label: `${v}%`, glyph: v ? 'speaker' : 'speakerOff', primary: v === current })) }).then((v) => { if (v !== null) stage?.setVolume(p.id, Number(v)); });
}

async function renameSelf() {
  const name = await D.promptPopup({ title: t('action.rename'), label: t('join.name'), value: session.me?.name ?? profileName(), max: 60 });
  if (!name) return;
  await setProfileName(name);
}

// ───────────────────────── the stage, the whiteboard

let stage = null;
let board = null;
let boardHost = null;
let signView = null;

function ensureStage(hostEl) {
  if (stage && stage.host === hostEl && hostEl.contains(stage.root)) return;
  stage?.destroy();
  signView?.close();
  signView = new SignView(hostEl, {
    people: () => (state.settings.showSign ? (session.m?.sign ?? []).map((id) => session.people.get(id)).filter((p) => p && !p.waiting) : []),
    stream: (p) => session.streamOf(p, 'camera'),
    box: () => state.settings.signBox,
    onBox: (box) => updateSettings({ signBox: box }),
    onHide: () => { updateSettings({ showSign: false }); notify('info', t('notice.signHidden')); },
  });
  stage = new Stage(hostEl, {
    me: () => session.myId,
    people: () => [...session.people.values()].filter((p) => !p.waiting && p.room === (session.me?.room ?? 0)),
    allPeople: () => [...session.people.values()].filter((p) => !p.waiting),
    settings: () => state.settings,
    view: () => ({ ...state.view, layout: state.settings.layout, hideSelf: state.settings.hideSelf, hideNoVideo: state.settings.hideNoVideo, mirror: state.settings.mirror, pageSize: state.settings.pageSize, sideRatio: state.settings.sideRatio }),
    meeting: () => session.m,
    myName: () => session.me?.name ?? profileName(),
    listen: () => ({ lang: session.listenLang, muteOriginal: session.muteOriginal }),
    stream: (p, kind) => session.streamOf(p, kind),
    speaking: session.speaking,
    deaf: () => session.local.companion,
    quality: (id) => session.mesh.stats.get(id)?.quality ?? 0,
    onTileMenu: (p, kind, anchor) => personMenu(p, anchor, kind),
    onPin: (key) => { state.view.pinned = state.view.pinned === key ? '' : key; stage.update(); },
    onPage: (delta) => { state.view.page = Math.max(0, Math.min((stage.pages ?? 1) - 1, (stage.page ?? 0) + delta)); stage.update(); },
    sendAnnotate: (op) => session.annotate(op),
    // The gallery's order, dragged: this window's; a host's goes to everyone while everyone follows it.
    onReorder: (ids) => { state.view.order = ids; if (session.isMod && session.m?.videoOrder?.length) session.hostAction('videoOrder', { ids }); stage.update(); },
    canReorder: () => session.isMod || !session.m?.videoOrder?.length,
    onSideRatio: (ratio) => updateSettings({ sideRatio: ratio }),
    rcTarget: () => session.rcOwner,
    rcInput: (ev) => session.rcInput(ev),
    get whiteboardHost() { return state.view.whiteboard ? boardHost : null; },
  });
  stage.update();
  signView.update();
  stage.drawCaptions(state.settings.showCaptions);
}

const canDraw = () => session.inMeeting && (session.m?.settings?.whiteboard !== 'hosts' || session.isMod);

function ensureBoard() {
  if (!state.view.whiteboard) return;
  if (!boardHost) {
    boardHost = document.createElement('div');
    boardHost.className = 'board-host';
    board = new Whiteboard(boardHost, {
      send: (op) => session.wb(op),
      canDraw,
      onExport: (blob) => saveBlob(blob, `${t('wb.fileName')}-${session.code}.png`).then((path) => { if (path) notify('success', t('notice.saved', { path })); }),
      // A page's name is one line and starts with what it is now; the words on the board may be several.
      prompt: (label, value) => D.promptPopup({ title: t('wb.title'), label, value: value ?? '', multiline: value === undefined, max: value === undefined ? 500 : 40 }),
      pages: () => session.wbPages,
      page: () => session.wbPage,
      setPage: (id) => { session.wbPage = id; board.setOps(session.wbOps); },
      isMod: () => session.isMod,
      onBoards: () => run('boards'),
      confirm: (message) => confirmPopup({ title: t('wb.pageRemove'), message, ok: t('action.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' }),
    });
  }
  board.setOps(session.wbOps);
}

function dropStage() {
  signView?.close();
  signView = null;
  stage?.destroy();
  stage = null;
  board?.destroy();
  board = null;
  boardHost = null;
}

// ───────────────────────── commands

const inMeeting = () => session.inMeeting;
const mod = () => session.inMeeting && session.isMod;

/** Opens the right panel on a tab; the same tab again folds the panel. */
function goRight(tab) {
  const same = state.settings.showRightPanel && state.settings.rightTab === tab;
  updateSettings({ rightTab: tab, showRightPanel: !same });
  if (tab === 'chat') session.unread = 0;
  renderRight();
  renderMeetingBar();
}

function goPage(id) {
  closeMenu();
  if (state.showStart) { state.settings.page = id; showStartPage(false); }
  updateSettings({ page: id });
  if (id === 'recordings') { refreshRecordings(); refreshCloud(); }
  renderAll();
}

/** The cloud recordings of the meetings this window hosted, on the server it is connected to. */
async function refreshCloud() {
  const address = desktop ? (session.conn.address || store().lastServer || '') : '';
  if (desktop && !address) { state.cloud = []; return; }
  const mine = store().recent.filter((r) => r.hostKey && (!desktop || r.server === address)).map((r) => ({ code: r.code, hostKey: r.hostKey }));
  const unique = mine.filter((r, i) => mine.findIndex((x) => x.code === r.code) === i);
  try { await session.connect(address); session.cloudList(unique); } catch { state.cloud = []; }
}

async function refreshRecordings() {
  if (!desktop) return;
  state.recordings = await host('list_recordings').catch(() => null);
  if (!state.showStart && state.settings.page === 'recordings') renderCenter();
}

async function discover() {
  if (!desktop || state.discovering) return;
  state.discovering = true;
  renderLanParts();
  const found = await host('discover_servers').catch(() => []);
  state.lan = (found ?? []).map((x) => ({ name: x.name, address: x.address, version: x.version, fingerprint: x.fingerprint }));
  state.discovering = false;
  renderLanParts();
}

function renderLanParts() {
  if (state.showStart) refreshStartCards(app, root);
  else if (state.settings.page === 'servers') renderCenter();
}

function shuffleBackground() {
  const kinds = ANIMATIONS.filter((k) => k !== state.settings.animation);
  updateSettings({ animation: kinds[Math.floor(Math.random() * kinds.length)], backgroundKind: 'animated' });
}

async function chooseStartImage() {
  try {
    const picked = await pickImage();
    if (!picked) return;
    if (state.settings.backgroundKind === 'image') renderStartPage(); else updateSettings({ backgroundKind: 'image' });
    notify('success', t('notice.background', { name: picked.name }));
  } catch { notify('error', t('error.background')); }
}

function randomStartBackground() {
  if (!state.settings.animationRandom || state.settings.backgroundKind !== 'animated') return;
  const kinds = ANIMATIONS.filter((k) => k !== state.settings.animation);
  state.settings.animation = kinds[Math.floor(Math.random() * kinds.length)];
  storeSettings(state.settings);
}

async function exitApp() {
  if (clips.rec || clips.film) {
    if (!await confirmPopup({ title: t('confirm.exitTitle'), message: t('clip.exitAsk'), ok: t(desktop ? 'action.exit' : 'action.leavePage'), cancel: t('action.cancel'), danger: true, glyph: 'exit' })) return;
    clips.drop();
  }
  if (session.phase !== 'idle') {
    const ok = await confirmPopup({ title: t('confirm.exitTitle'), message: t('confirm.exitMeeting'), ok: t(desktop ? 'action.exit' : 'action.leavePage'), cancel: t('action.cancel'), danger: true, glyph: 'exit' });
    if (!ok) return;
    if (session.rec) await session.stopRecording().catch(() => {});
    session.leave();
  }
  if (desktop) setTimeout(() => host('app_exit').catch(() => {}), 150);
  else { session.disconnect(); location.href = location.pathname; }
}

/** 정렬: the panels at their usual sizes, every part open, the start page's cards in order. */
function arrangePanels() {
  updateSettings({ sideWidth: 300, bottomHeight: 200, folded: {}, showLeftPanel: true, showRightPanel: true, showBottomPanel: true });
  if (state.showStart) startCards?.arrange();
  renderAll();
  notify('info', t('notice.arranged'));
}

function foldAll(fold) {
  const ids = [...root.querySelectorAll('[data-section]')].map((el) => el.dataset.section);
  updateSettings({ folded: fold ? Object.fromEntries(ids.map((id) => [id, true])) : {} });
  renderLeft();
}

const sharing = () => [...session.people.values()].some((p) => p.screen);
const canTalk = () => inMeeting() && !session.local.companion && session.me?.role !== 'viewer';

const commands = {
  home: { glyph: 'home', label: 'menu.home', run: () => showStartPage(!state.showStart) },
  newMeeting: { glyph: 'meetingNew', label: 'action.newMeeting', key: 'Ctrl+N', run: newMeeting },
  join: { glyph: 'meetingJoin', label: 'action.join', key: 'Ctrl+O', run: () => joinMeeting() },
  schedule: { glyph: 'schedule', label: 'action.schedule', key: 'Ctrl+Shift+S', run: () => scheduleMeeting() },
  shareOnly: { glyph: 'screenShare', label: 'home.shareOnly', run: shareOnly },
  invite: { glyph: 'invite', label: 'action.invite', key: 'Ctrl+I', enabled: inMeeting, run: () => M.invitePopup(app, { code: session.code, title: session.title, passcode: session.passcode, server: session.conn.address, panelistKey: session.m?.panelistKey || '' }) },
  accountSignIn: { glyph: () => (session.account ? 'signOut' : 'signIn'), label: () => (session.account ? 'account.signOut' : 'account.signIn'), enabled: () => session.accounts.policy !== 'off' && Boolean(session.welcome), checked: () => Boolean(session.account), run: () => (session.account ? accountSignOut() : accountSignIn()) },
  ssoSignIn: { glyph: () => (session.sso.signedIn ? 'signOut' : 'signIn'), label: () => (session.sso.signedIn ? 'sso.signOut' : 'sso.signIn'), enabled: () => session.sso.policy !== 'off', checked: () => Boolean(session.sso.signedIn), run: () => (session.sso.signedIn ? ssoSignOut() : ssoSignIn()) },
  copyLink: { glyph: 'copyLink', label: 'invite.copyLink', enabled: inMeeting, run: () => copyText(meetingLink(session.code, session.conn.address, session.passcode)) },
  meetingInfo: { glyph: 'meetingInfo', label: 'info.title', enabled: inMeeting, run: () => M.meetingInfoPopup(app) },
  leave: { glyph: 'leaveCall', label: 'action.leave', key: 'Ctrl+Shift+L', enabled: () => session.phase !== 'idle', run: leaveMeeting },
  endAll: { glyph: 'endCall', label: 'leave.endAll', enabled: () => inMeeting() && session.isHost, run: async () => { if (await confirmPopup({ title: t('leave.endAll'), message: t('leave.endAllConfirm'), ok: t('leave.endAll'), cancel: t('action.cancel'), danger: true, glyph: 'endCall' })) session.endForAll(); } },
  audio: { glyph: () => (session.local.audio ? 'mic' : 'micOff'), label: () => (session.local.audio ? 'action.mute' : 'action.unmute'), key: 'Ctrl+D', enabled: canTalk, checked: () => session.local.audio, run: toggleAudio },
  video: { glyph: () => (session.local.video ? 'camera' : 'cameraOff'), label: () => (session.local.video ? 'action.stopVideo' : 'action.startVideo'), key: 'Ctrl+E', enabled: canTalk, checked: () => session.local.video, run: toggleVideo },
  shareCamera: { glyph: 'documentCamera', label: 'action.shareCamera', enabled: () => inMeeting() && session.me?.role !== 'viewer', run: shareCamera },
  share: { glyph: () => (session.local.screen ? 'screenShareOff' : 'screenShare'), label: () => (session.local.screen ? 'action.stopShare' : 'action.share'), key: 'Alt+S', enabled: () => inMeeting() && session.me?.role !== 'viewer', checked: () => session.local.screen, run: toggleShare },
  shareMenu: { glyph: 'chevronDown', label: 'action.shareMenu', enabled: () => commandEnabled('share'), run: (ctx) => shareMenu(anchorOf(ctx, 'shareMenu')) },
  shareRegion: { glyph: 'shareRegion', label: 'action.shareRegion', enabled: () => commandEnabled('share'), checked: () => Boolean(session.share?.region), run: shareRegion },
  shareVideo: { glyph: 'film', label: 'action.shareVideo', enabled: () => commandEnabled('share'), checked: () => session.share?.kind === 'file', run: (ctx) => shareVideo(ctx?.file) },
  shareFace: { glyph: 'selfView', label: 'action.shareFace', enabled: () => commandEnabled('share'), checked: () => Boolean(session.share?.face.on), run: () => shareFace() },
  originalSound: { glyph: 'music', label: 'pref.originalSound', checked: () => state.settings.originalSound, run: () => updateSettings({ originalSound: !state.settings.originalSound }) },
  sign: { glyph: 'signLanguage', label: 'action.sign', enabled: () => inMeeting() && (session.isMod || (session.m?.sign ?? []).length > 0), checked: () => (session.m?.sign ?? []).length > 0 && state.settings.showSign, run: (ctx) => signMenu(anchorOf(ctx, 'sign')) },
  ask: { glyph: 'sparkles', label: 'action.askMeeting', enabled: inMeeting, run: () => P.askPopup(app) },
  boards: { glyph: 'folder', label: 'action.boards', enabled: () => inMeeting() && Boolean(session.team?.open), run: () => P.boardsPopup(app, { canDraw }) },
  survey: { glyph: 'survey', label: 'action.survey', enabled: mod, checked: () => Boolean(session.m?.settings?.survey), run: surveySetup },
  surveyResults: { glyph: 'survey', label: 'action.surveyResults', enabled: () => mod() && Boolean(session.m?.settings?.survey), run: () => P.surveyResultsPopup(app, { code: session.code, server: session.conn.address, hostKey: session.hostKey }) },
  chapter: { glyph: 'chapter', label: 'action.chapter', enabled: mod, run: markChapter },
  pollExport: { glyph: 'csvFile', label: 'action.pollExport', enabled: () => mod() && (session.m?.polls ?? []).length > 0, run: () => session.poll('export') },
  twoStep: { glyph: 'shieldLock', label: 'action.twoStep', enabled: () => Boolean(session.account?.hasPassword) && (session.accounts.twoFactor ?? 'off') !== 'off', checked: () => Boolean(session.account?.twoFactor), run: () => P.twoStepPopup(app) },
  push: { glyph: 'notify', label: 'action.push', enabled: () => !desktop && Boolean(session.welcome?.push), run: pushSetup },
  record: { glyph: () => (session.rec ? 'recordStop' : 'record'), label: () => (session.rec ? 'action.stopRecord' : 'action.record'), key: 'Alt+R', enabled: inMeeting, checked: () => Boolean(session.rec), run: toggleRecord },
  cloudRecord: { glyph: () => (session.cloud ? 'cloudStop' : 'cloudRecord'), label: () => (session.cloud ? 'action.stopCloudRecord' : 'action.cloudRecord'), enabled: () => inMeeting() && (session.isMod || Boolean(session.me?.mayRecord) || Boolean(session.cloud)), checked: () => Boolean(session.cloud), run: toggleCloudRecord },
  serverRecord: { glyph: () => (session.m?.serverRecording?.on ? 'serverRecordStop' : 'serverRecord'), label: () => (session.m?.serverRecording?.on ? 'action.stopServerRecord' : 'action.serverRecord'), enabled: () => inMeeting() && session.isMod && Boolean(session.welcome?.serverRecord), checked: () => Boolean(session.m?.serverRecording?.on), run: () => session.hostAction('serverRecord', { on: !session.m?.serverRecording?.on }) },
  accountSignUp: { glyph: 'userAdd', label: 'account.signUp', enabled: () => Boolean(session.welcome) && !session.account && session.accounts.policy !== 'off' && ['open', 'domains'].includes(session.accounts.signUp), run: accountSignUp },
  accountPassword: { glyph: 'password', label: 'account.changePassword', enabled: () => Boolean(session.account?.hasPassword), run: accountPassword },
  accountRoom: { glyph: 'home', label: 'account.room', enabled: () => Boolean(session.account?.pmi) && session.phase === 'idle', run: accountRoom },
  live: { glyph: () => (session.m?.live?.on ? 'liveStop' : 'liveStream'), label: 'action.live', enabled: mod, checked: () => Boolean(session.m?.live?.on), run: () => M.livePopup(app, recordingSources) },
  summary: { glyph: 'aiSummary', label: 'action.summary', enabled: inMeeting, run: openSummary },
  pauseRecord: { glyph: () => (session.recState?.paused ? 'play' : 'pause'), label: () => (session.recState?.paused ? 'action.resumeRecord' : 'action.pauseRecord'), enabled: () => Boolean(session.rec), run: () => session.rec?.pause(!session.recState?.paused) },
  hand: { glyph: 'hand', label: () => (session.local.hand ? 'action.lowerHand' : 'action.raiseHand'), key: 'Alt+Y', enabled: inMeeting, checked: () => session.local.hand, run: () => session.setHand(!session.local.hand) },
  react: { glyph: 'reaction', label: 'action.react', enabled: inMeeting, run: (ctx) => reactionMenu(ctx?.anchor ?? root.querySelector('[data-command="react"]')) },
  chat: { glyph: 'chat', label: 'right.chat', key: 'Alt+H', enabled: inMeeting, checked: () => state.settings.showRightPanel && state.settings.rightTab === 'chat', run: () => goRight('chat') },
  people: { glyph: 'users', label: 'action.people', key: 'Alt+U', enabled: inMeeting, checked: () => state.settings.showLeftPanel, run: () => updateSettings({ showLeftPanel: !state.settings.showLeftPanel }) },
  polls: { glyph: 'poll', label: 'right.polls', enabled: inMeeting, checked: () => state.settings.showRightPanel && state.settings.rightTab === 'polls', run: () => goRight('polls') },
  qa: { glyph: 'qa', label: 'right.qa', enabled: inMeeting, checked: () => state.settings.showRightPanel && state.settings.rightTab === 'qa', run: () => goRight('qa') },
  rooms: { glyph: 'breakout', label: 'right.rooms', enabled: inMeeting, checked: () => state.settings.showRightPanel && state.settings.rightTab === 'rooms', run: () => goRight('rooms') },
  notes: { glyph: 'notes', label: 'right.notes', enabled: inMeeting, checked: () => state.settings.showRightPanel && state.settings.rightTab === 'notes', run: () => goRight('notes') },
  registrants: { glyph: 'register', label: 'reg.registrants', enabled: () => inMeeting() && session.isMod && (session.m?.settings?.registration ?? 'off') !== 'off', run: () => M.registrantsPopup(app, { code: session.code, server: session.conn.address, hostKey: session.hostKey, title: session.title }) },
  interp: { glyph: 'interpretation', label: 'interp.title', enabled: () => inMeeting() && (Boolean(session.interpretation) || session.isMod), checked: () => Boolean(session.listenLang) || Boolean(session.myInterp), run: (ctx) => (session.interpretation || !session.isMod ? interpMenu(ctx?.anchor ?? root.querySelector('[data-command="interp"]')) : interpSetup()) },
  callMe: { glyph: 'phone', label: 'callMe.title', enabled: () => inMeeting() && session.me?.role !== 'viewer' && Number(session.welcome?.sip?.port ?? 0) > 0 && !session.e2ee, run: async () => {
    const number = await D.promptPopup({ title: t('callMe.title'), label: t('callMe.label'), value: store().callMeNumber ?? '', placeholder: t('callMe.hint'), max: 120, glyph: 'phone', ok: t('callMe.call') });
    if (!number?.trim()) return;
    save('callMeNumber', number.trim());
    state.callMe = number.trim();
    session.hostAction('callMe', { number: number.trim() });
  } },
  dialOut: { glyph: 'dialOut', label: 'dial.title', enabled: () => mod() && (Number(session.welcome?.sip?.port ?? 0) > 0 || Number(session.welcome?.sip?.h323 ?? 0) > 0) && !session.e2ee, run: async () => { const r = await M.dialOutPopup(app); if (r) session.hostAction('dialOut', r); } },
  mediaRoute: { glyph: 'serverList', label: 'route.title', enabled: () => mod() && !session.e2ee, run: (ctx) => mediaMenu(ctx?.anchor ?? root.querySelector('[data-command="layoutMenu"]')) },
  immersive: { glyph: 'immersive', label: 'scene.title', enabled: mod, checked: () => (session.m?.settings?.immersive ?? 'off') !== 'off', run: (ctx) => immersiveMenu(ctx?.anchor ?? root.querySelector('[data-command="layoutMenu"]')) },
  layoutMenu: { glyph: () => LAYOUT_ICONS[state.settings.layout], label: 'action.layout', enabled: inMeeting, run: (ctx) => layoutMenu(ctx?.anchor ?? root.querySelector('[data-command="layoutMenu"]')) },
  pip: { glyph: 'pip', label: 'action.pip', enabled: inMeeting, run: togglePip },
  mini: { glyph: 'companion', label: 'action.mini', enabled: () => inMeeting() && windowed, checked: () => state.mini, run: toggleMini },
  fullscreen: { glyph: () => (state.fullscreen ? 'fullscreenExit' : 'fullscreen'), label: () => (state.fullscreen ? 'action.exitFullscreen' : 'action.fullscreen'), key: 'F11', checked: () => state.fullscreen, run: toggleFullscreen },
  whiteboard: { glyph: 'whiteboard', label: 'action.whiteboard', key: 'Alt+W', enabled: inMeeting, checked: () => state.view.whiteboard, run: () => toggleBoard() },
  boardAll: { glyph: 'whiteboard', label: () => (session.m?.whiteboardOpen ? 'action.boardCloseAll' : 'action.boardOpenAll'), enabled: mod, run: () => session.hostAction('whiteboard', { on: !session.m?.whiteboardOpen }) },
  annotate: { glyph: 'annotate', label: 'action.annotate', enabled: () => inMeeting() && sharing() && Boolean(session.m?.settings?.allowAnnotate || session.isMod), checked: () => state.view.annotate, run: (ctx) => annotateMenu(ctx?.anchor ?? root.querySelector('[data-command="annotate"]')) },
  captions: { glyph: 'captions', label: 'action.captions', key: 'Alt+C', enabled: inMeeting, checked: () => state.settings.showCaptions, run: () => updateSettings({ showCaptions: !state.settings.showCaptions }) },
  security: { glyph: 'security', label: 'action.security', enabled: mod, run: () => M.securityPopup(app) },
  muteAll: { glyph: 'muteAll', label: 'host.muteAll', enabled: mod, run: () => session.hostAction('muteAll') },
  videoOrderAll: { glyph: 'gallery', label: 'host.videoOrderAll', enabled: mod, checked: () => Boolean(session.m?.videoOrder?.length), run: () => session.hostAction('videoOrder', { ids: session.m?.videoOrder?.length ? [] : stage?.camOrder ?? [] }) },
  videoOrderReset: { glyph: 'refresh', label: 'view.videoOrderReset', enabled: () => inMeeting() && Boolean(state.view.order?.length) && !session.m?.videoOrder?.length, run: () => { state.view.order = []; stage?.update(); } },
  startWebinar: { glyph: 'play', label: 'webinar.start', enabled: () => mod() && Boolean(session.m?.settings?.practice), run: () => session.hostAction('set', { key: 'practice', value: false }) },
  suspend: { glyph: 'pause', label: 'security.suspend', enabled: mod, run: () => M.suspendPopup(app) },
  lowerHands: { glyph: 'hand', label: 'host.lowerHands', enabled: mod, run: () => session.hostAction('lowerHands') },
  admitAll: { glyph: 'admit', label: 'host.admitAll', enabled: () => mod() && [...session.people.values()].some((p) => p.waiting), run: () => session.hostAction('admitAll') },
  lock: { glyph: () => (session.m?.locked ? 'lock' : 'lockOpen'), label: () => (session.m?.locked ? 'host.unlock' : 'host.lock'), enabled: mod, checked: () => Boolean(session.m?.locked), run: () => session.hostAction('lock', { on: !session.m?.locked }) },
  waitingRoom: { glyph: 'waitingRoom', label: 'setting.waitingRoom', enabled: mod, checked: () => Boolean(session.m?.settings?.waitingRoom), run: () => session.hostAction('set', { key: 'waitingRoom', value: !session.m?.settings?.waitingRoom }) },
  spotlightOff: { glyph: 'spotlight', label: 'host.spotlightOff', enabled: () => mod() && (session.m?.spotlight ?? []).length > 0, run: () => session.hostAction('spotlight', { id: 0 }) },
  attendance: { glyph: 'attendance', label: 'host.attendance', enabled: mod, run: () => session.attendance() },
  newPoll: { glyph: 'poll', label: 'poll.new', enabled: mod, run: () => onAct('poll-new') },
  roomsSetup: { glyph: 'breakout', label: 'rooms.setup', enabled: mod, run: () => onAct('rooms-setup') },
  saveChat: { glyph: 'save', label: 'action.saveChat', enabled: () => session.chat.length > 0, run: () => saveText(session.chat.map((c) => `[${new Date(c.at).toLocaleString()}] ${c.name}: ${c.text}${c.file ? ` (${c.file.name})` : ''}`).join('\n'), `chat-${session.code || 'meeting'}.txt`) },
  saveTranscript: { glyph: 'transcript', label: 'action.saveTranscript', enabled: () => session.transcript.length > 0, run: () => saveText(session.transcript.map((c) => `[${new Date(c.at ?? Date.now()).toLocaleString()}] ${c.name}: ${c.text}`).join('\n'), `transcript-${session.code || 'meeting'}.txt`) },
  stats: { glyph: 'stats2', label: 'bottom.stats', enabled: inMeeting, run: () => { updateSettings({ bottomTab: 'stats', showBottomPanel: true }); renderBottom(); } },
  discover: { glyph: 'radarScan', label: 'servers.discover', enabled: () => desktop, run: discover },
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
  preferences: { glyph: 'gear', label: 'action.preferences', key: 'Ctrl+,', run: (ctx) => D.preferencesPopup(app, ctx?.tab ?? 'general') },
  devices: { glyph: 'mic', label: 'action.devices', run: () => D.preferencesPopup(app, 'audio') },
  about: { glyph: 'info', label: 'action.about', run: () => D.aboutPopup(app) },
  guide: { glyph: 'userGuide', label: 'action.userGuide', key: 'F1', run: () => D.docPopup(app, 'UsersGuide') },
  tutorial: { glyph: 'tutorialDoc', label: 'action.tutorialDoc', run: () => D.docPopup(app, 'Tutorial') },
  welcome: { glyph: 'bulb', label: 'welcome.title', enabled: () => state.showStart, run: openWelcome },
  shortcuts: { glyph: 'keyboard', label: 'action.shortcuts', run: () => D.shortcutsPopup(app, shortcutList()) },
  exit: { glyph: 'exit', label: () => (desktop ? 'action.exit' : 'action.leavePage'), run: exitApp },
  hide: { glyph: 'tray', label: 'action.hideToTray', enabled: () => windowed, run: () => host('hide_window') },
  installApp: { glyph: 'download', label: 'action.installApp', enabled: () => !desktop && Boolean(installPrompt), run: async () => { const p = installPrompt; installPrompt = null; await p?.prompt(); renderAll(); } },
};
for (const id of ['home', 'team', 'docs', 'clips', 'meeting', 'schedule', 'recordings', 'servers']) {
  commands[`page:${id}`] = { glyph: PAGE_ICONS[id], label: `page.${id}`, enabled: () => id === 'home' || pages().includes(id), checked: () => !state.showStart && state.settings.page === id, run: () => goPage(id) };
}
// An end-to-end encrypted meeting has nothing the server would have to read or keep.
const E2EE_OFF = ['cloudRecord', 'serverRecord', 'live', 'summary', 'polls', 'qa', 'notes', 'whiteboard', 'boardAll', 'annotate', 'captions', 'newPoll', 'saveTranscript', 'ask', 'boards', 'pollExport', 'survey', 'surveyResults'];
for (const id of E2EE_OFF) {
  const was = commands[id].enabled;
  commands[id].enabled = () => !session.e2ee && (was ? was() : true);
}
// What the server's administrator turned off for the meetings of a group.
for (const [id, what] of [['cloudRecord', 'cloudRecord'], ['serverRecord', 'serverRecord'], ['live', 'live'], ['dialOut', 'dialOut'], ['callMe', 'dialOut']]) {
  const was = commands[id].enabled;
  commands[id].enabled = () => !session.policyOff(what) && was();
}
for (const id of LAYOUT_IDS) commands[`layout:${id}`] = { glyph: LAYOUT_ICONS[id], label: `layout.${id}`, enabled: inMeeting, checked: () => state.settings.layout === id, run: () => updateSettings({ layout: id }) };

const valueOf = (v) => (typeof v === 'function' ? v() : v);
const labelOf = (id) => t(valueOf(commands[id]?.label));
const glyphOf = (id) => valueOf(commands[id]?.glyph);
const commandEnabled = (id) => (commands[id]?.enabled ? commands[id].enabled() : true);
function commandTip(id) {
  const c = commands[id];
  if (!c) return '';
  return `${labelOf(id)}${c.key ? ` (${keyLabel(c.key)})` : ''}`;
}

async function run(id, context) {
  const c = commands[id];
  if (!c || !commandEnabled(id)) return;
  closeMenu();
  try { await c.run(context); } catch (e) { notify('error', errorText(e)); }
  renderToolbarState();
}

function shortcutList() {
  return Object.entries(commands).filter(([, c]) => c.key).map(([id, c]) => [keyLabel(c.key), valueOf(c.label), glyphOf(id)])
    .concat([[t('shortcut.space'), 'shortcut.pushToTalk', 'keyboard'], ['Esc', 'shortcut.escape', 'close']]);
}

// ───────────────────────── menus and toolbar

const MENUS = {
  meeting: ['newMeeting', 'join', 'schedule', 'shareOnly', '-', 'accountSignIn', 'accountSignUp', 'accountPassword', 'twoStep', 'accountRoom', 'ssoSignIn', '-', 'invite', 'copyLink', 'meetingInfo', '-', 'record', 'pauseRecord', 'cloudRecord', 'serverRecord', 'saveChat', 'saveTranscript', 'summary', 'ask', '-', 'leave', 'endAll', '-', 'hide', 'exit'],
  view: ['page:home', 'page:team', 'page:docs', 'page:clips', 'page:meeting', 'page:schedule', 'page:recordings', 'page:servers', '-', ...LAYOUT_IDS.map((id) => `layout:${id}`), 'videoOrderReset', '-', 'whiteboard', 'boards', 'captions', 'pip', 'mini', 'fullscreen', '-', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', '-', 'arrange', 'foldAll', 'unfoldAll'],
  host: ['security', 'lock', 'waitingRoom', 'admitAll', 'startWebinar', 'suspend', 'videoOrderAll', 'registrants', 'dialOut', 'interp', 'sign', 'immersive', 'mediaRoute', '-', 'muteAll', 'lowerHands', 'spotlightOff', '-', 'newPoll', 'pollExport', 'survey', 'surveyResults', 'roomsSetup', 'boardAll', '-', 'cloudRecord', 'serverRecord', 'chapter', 'live', 'summary', 'attendance', '-', 'endAll'],
  tools: ['audio', 'video', 'originalSound', 'callMe', '-', 'share', 'shareRegion', 'shareVideo', 'shareCamera', 'shareFace', 'annotate', '-', 'ask', 'sign', 'chat', 'people', 'polls', 'qa', 'rooms', 'notes', 'stats', '-', 'push', 'devices', 'discover', 'preferences'],
  help: ['guide', 'tutorial', 'welcome', 'shortcuts', '-', 'installApp', 'about'],
};
const MENU_ICONS = { meeting: 'meetingInfo', view: 'eye', host: 'crown', tools: 'gear', help: 'question' };

const TOOLBAR = [
  ['newMeeting', 'join', 'schedule'],
  ['audio', 'video', 'share', 'record'],
  ['layoutMenu', 'whiteboard', 'annotate', 'captions', 'pip', 'fullscreen'],
  ['hand', 'react', 'chat', 'people'],
  ['invite', 'security', 'leave'],
];
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'preferences', 'about'];
const TITLE_PANEL_TOGGLES = ['leftPanel', 'bottomPanel', 'rightPanel'];

function menuItems(ids) {
  return ids.filter((id, i) => id !== '-' || (i > 0 && ids[i - 1] !== '-')).map((id) => (id === '-' ? '-' : {
    label: labelOf(id),
    glyph: glyphOf(id),
    key: commands[id].key ? keyLabel(commands[id].key) : '',
    disabled: !commandEnabled(id),
    checked: commands[id].checked ? commands[id].checked() : undefined,
    danger: ['exit', 'leave', 'endAll'].includes(id),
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
      <aside id="left-panel" class="side-panel" aria-label="${h(t('panel.left'))}"></aside>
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
      <aside id="right-panel" class="side-panel" aria-label="${h(t('panel.right'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${windowed ? `<div class="resize-grip" data-resize-grip title="${h(t('tip.resize'))}" aria-label="${h(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" aria-hidden="true">${icon('grip')}</div>`}`;
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  if (!menubar) return;
  const home = `<button class="menubar-item menubar-home ${state.showStart ? 'current' : ''}" data-command="home" title="${h(t('tip.home'))}" aria-label="${h(t('menu.home'))}" aria-pressed="${state.showStart}">${icon('home')}<span>${h(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${h(`MyNetMeetingClient v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyNetMeetingClient</span><span class="app-brand-version" data-window-drag>v${h(VERSION)}</span></div>`;
  const live = session.phase !== 'idle';
  const label = live ? `${session.title || session.code}` : (session.conn.server || '');
  const project = `<span class="app-brand-project ${label ? '' : 'empty'}" data-window-drag title="${h(live ? `${session.title} · ${session.code}` : label)}"><i class="run-dot ${session.inMeeting ? 'on' : session.conn.state === 'open' ? 'idle' : 'off'}" data-window-drag></i><span class="app-brand-project-name" data-window-drag>${h(label)}</span>${session.rec || (session.m?.recording ?? []).length ? '<span class="rec-dot" data-window-drag>REC</span>' : ''}</span>`;
  const panels = `<div class="title-panel-toggles" role="group" aria-label="${h(t('menu.view'))}">${TITLE_PANEL_TOGGLES.map((id) => `<button class="tool-button title-toggle" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(glyphOf(id))}</button>`).join('')}</div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${h(t(key))}" aria-label="${h(t(key))}">${icon(glyph)}</button>`;
  const controls = windowed ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  menubar.innerHTML = brand + home + Object.keys(MENUS).map((name) => `<button class="menubar-item" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${h(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${h(t(`menu.${name}`))}</span></button>`).join('')
    + `${project}<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
  renderToolbarState();
}

let toolbarLanguage = null;
function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  toolbarLanguage = getLanguage();
  const plain = (id) => {
    const glyph = id === 'language' ? switchFlag(getLanguage()) : icon(glyphOf(id));
    return `<button class="tool-button" data-command="${id}" data-glyph="${h(glyphOf(id) ?? '')}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${glyph}</button>`;
  };
  const labeled = (id, cls = '') => `<button class="tool-button tool-labeled ${cls}" data-command="${id}" data-glyph="${h(glyphOf(id))}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(glyphOf(id))}<span>${h(labelOf(id))}</span></button>`;
  const button = (id) => {
    if (id === 'themeSplit') return `<span class="split-button">${plain('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${h(commandTip('themeMenu'))}" aria-label="${h(t('action.themeChoose'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'leave') return labeled(id, 'danger-tool');
    if (id === 'newMeeting' || id === 'join') return labeled(id);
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

/** Enabled, pressed, and the pictures and words that follow the state (microphone, camera, share, record). */
function renderToolbarState() {
  for (const element of root.querySelectorAll('[data-command]')) {
    const id = element.dataset.command;
    const c = commands[id];
    if (!c || element.closest('.view-list') || element.classList.contains('rail-button')) continue;
    element.disabled = !commandEnabled(id);
    if (!element.classList.contains('status-item')) element.title = id === 'home' ? t('tip.home') : commandTip(id);
    const checked = c.checked?.();
    if (checked !== undefined) { element.classList.toggle('active', Boolean(checked)); element.setAttribute('aria-pressed', String(Boolean(checked))); }
    if (typeof c.glyph === 'function' && element.dataset.glyph !== undefined && element.dataset.glyph !== glyphOf(id)) {
      element.dataset.glyph = glyphOf(id);
      const old = element.querySelector('svg');
      if (old) old.outerHTML = icon(glyphOf(id));
    }
    if (typeof c.label === 'function') {
      element.setAttribute('aria-label', labelOf(id));
      const span = element.querySelector('.cb-label') ?? (element.classList.contains('tool-labeled') ? element.querySelector('span') : null);
      if (span) span.textContent = labelOf(id);
    }
    if (element.closest('.control-bar')) element.classList.toggle('off', (id === 'audio' && !session.local.audio) || (id === 'video' && !session.local.video));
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
    if (!toolbar || state.mini || state.fullscreen) return;
    const style = getComputedStyle(toolbar);
    const tools = rowNeed(root.querySelector('.toolbar-inner')) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const width = Math.ceil(Math.max(rowNeed(root.querySelector('#menubar')), tools, 960));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    // In a browser the window may be a phone's: meet.css decides there (no minimum up to 820 px).
    document.documentElement.style.setProperty(windowed ? '--min-width' : '--wide-width', `${width}px`);
    if (windowed) host('set_min_size', { width, height: 640 }).catch(() => {});
  });
}

// ───────────────────────── panels

function panelHeader(glyph, title, tools = '') {
  return `<div class="panel-header">${icon(glyph)}<span>${h(title)}</span><span class="grow"></span>${tools}</div>`;
}

const railBadge = (n) => (n ? `<span class="rail-badge">${n > 99 ? '99+' : n}</span>` : '');

/** The left panel's rail: always there; its first button opens and folds the panel beside it. */
function leftRail() {
  const waiting = session.isMod ? [...session.people.values()].filter((p) => p.waiting).length : 0;
  const open = state.settings.showLeftPanel;
  return `<div class="panel-rail"><button class="rail-button panel-fold expand" data-command="leftPanel" aria-expanded="${open}" title="${h(commandTip('leftPanel'))}" aria-label="${h(labelOf('leftPanel'))}">${icon('panelLeft')}</button>
    ${pages().map((id) => `<button class="rail-button ${!state.showStart && state.settings.page === id ? 'active' : ''}" data-command="page:${id}" title="${h(t(`page.${id}`))}" aria-label="${h(t(`page.${id}`))}">${icon(PAGE_ICONS[id])}</button>`).join('')}
    ${session.inMeeting && !open ? `<button class="rail-button" data-command="leftPanel" title="${h(t('people.inMeeting'))}" aria-label="${h(t('people.inMeeting'))}">${icon('users')}${railBadge(waiting)}</button>` : ''}</div>`;
}

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!panel) return;
  const present = [...session.people.values()].filter((p) => !p.waiting).length;
  if (!state.settings.showLeftPanel) { panel.innerHTML = leftRail(); return; }
  const scroll = panel.querySelector('.panel-scroll')?.scrollTop ?? 0;
  const tools = `<button class="icon-button" data-command="foldAll" title="${h(commandTip('foldAll'))}" aria-label="${h(labelOf('foldAll'))}">${icon('chevronUp')}</button><button class="icon-button" data-command="unfoldAll" title="${h(commandTip('unfoldAll'))}" aria-label="${h(labelOf('unfoldAll'))}">${icon('chevronDown')}</button>`;
  const focused = document.activeElement?.matches?.('[data-people-search]');
  panel.innerHTML = `${leftRail()}<div class="side-body">${panelHeader(session.inMeeting ? 'users' : 'menu', session.inMeeting ? t('panel.people', { n: present }) : t('panel.navigation'), tools)}<div class="panel-scroll">${leftHtml(app)}</div></div>`;
  panel.querySelector('.panel-scroll').scrollTop = scroll;
  if (focused) { const input = panel.querySelector('[data-people-search]'); input?.focus(); input?.setSelectionRange(input.value.length, input.value.length); }
}

/** The right panel's rail, the left one mirrored: always there, the fold button on top, then the panel's tabs. */
function rightRail() {
  const open = state.settings.showRightPanel;
  return `<div class="panel-rail"><button class="rail-button panel-fold expand" data-command="rightPanel" aria-expanded="${open}" title="${h(commandTip('rightPanel'))}" aria-label="${h(labelOf('rightPanel'))}">${icon('panelRight')}</button>
    ${rightTabs(app).map((id) => `<button class="rail-button ${open && rightTab(app) === id ? 'active' : ''}" data-right-tab="${id}" title="${h(t(`right.${id}`))}" aria-label="${h(t(`right.${id}`))}">${icon(RIGHT_TAB_ICONS[id])}${railBadge(rightCount(app, id))}</button>`).join('')}</div>`;
}

/** Only the rail (its counts): what one writes in the panel is left alone. */
function renderRightRail() {
  const rail = root.querySelector('#right-panel > .panel-rail');
  if (rail) rail.outerHTML = rightRail();
}

function renderRight() {
  pushChat();
  const panel = root.querySelector('#right-panel');
  if (!panel) return;
  if (!state.settings.showRightPanel) {
    panel.innerHTML = rightRail();
    return;
  }
  // Typing goes on undisturbed: what is being written is kept, with the caret.
  const keep = {};
  for (const sel of ['[data-chat-text]', '[data-chat-edit-text]', '[data-qa-text]', '[data-notes]']) {
    const el = panel.querySelector(sel);
    if (el) keep[sel] = { value: el.value, focus: document.activeElement === el, start: el.selectionStart, end: el.selectionEnd };
  }
  const listEl = panel.querySelector('.chat-list, .right-scroll');
  const atEnd = listEl ? listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 40 : true;
  const scroll = listEl?.scrollTop ?? 0;
  const tab = rightTab(app);
  if (tab === 'chat' && session.inMeeting) session.unread = 0;
  panel.innerHTML = `<div class="side-body">${panelHeader(session.inMeeting ? RIGHT_TAB_ICONS[tab] : 'info', session.inMeeting ? t(`right.${tab}`) : t('panel.details'))}${rightHtml(app)}</div>${rightRail()}`;
  for (const [sel, k] of Object.entries(keep)) {
    const el = panel.querySelector(sel);
    if (!el) continue;
    if (sel !== '[data-notes]' || k.focus) el.value = k.value;
    if (k.focus) { el.focus(); try { el.setSelectionRange(k.start, k.end); } catch { /* not a text field */ } }
  }
  const list = panel.querySelector('.chat-list, .right-scroll');
  if (list) list.scrollTop = tab === 'chat' && atEnd ? list.scrollHeight : scroll;
}

function renderBottom() {
  const panel = root.querySelector('#bottom-panel');
  if (!panel) return;
  const tab = BOTTOM_TABS.includes(state.settings.bottomTab) ? state.settings.bottomTab : 'log';
  const counts = { log: state.logs.length, transcript: session.transcript.length, transfers: state.transfers.length, stats: session.stats.length };
  const open = state.settings.showBottomPanel;
  const tools = open && tab === 'log' ? `<select data-log-level data-icon="filter" aria-label="${h(t('log.level'))}">${['all', 'error', 'warn', 'info'].map((l) => `<option value="${l}" ${state.logFilter.level === l ? 'selected' : ''} data-icon="${{ error: 'error', warn: 'warning', info: 'info' }[l] ?? 'list'}">${h(t(`level.${l}`))}</option>`).join('')}</select>
      <span class="search-box compact">${icon('search')}<input type="search" data-log-search value="${h(state.logFilter.text)}" placeholder="${h(t('log.search'))}" aria-label="${h(t('log.search'))}" /></span>
      <button class="icon-button" data-act="copy-log" title="${h(t('log.copy'))}" aria-label="${h(t('log.copy'))}">${icon('copy')}</button>
      <button class="icon-button danger" data-act="clear-log" title="${h(t('log.clear'))}" aria-label="${h(t('log.clear'))}">${icon('logClear')}</button>`
    : open && tab === 'transcript' ? `<button class="icon-button" data-command="saveTranscript" title="${h(commandTip('saveTranscript'))}" aria-label="${h(labelOf('saveTranscript'))}">${icon('save')}</button>`
      : open && tab === 'transfers' && state.transfers.length ? `<button class="icon-button danger" data-act="clear-transfers" title="${h(t('transfer.clear'))}" aria-label="${h(t('transfer.clear'))}">${icon('logClear')}</button>` : '';
  const bar = `<div class="bottom-tabbar">${BOTTOM_TABS.map((id) => `<button class="bottom-tab ${tab === id && open ? 'active' : ''}" data-bottom-tab="${id}" title="${h(t(`bottom.${id}`))}">${icon(BOTTOM_ICONS[id])}<span>${h(t(`bottom.${id}`))}</span><span class="problem-count">${counts[id]}</span></button>`).join('')}
    <span class="grow"></span>${tools}
    <button class="icon-button panel-fold" data-command="bottomPanel" title="${h(commandTip('bottomPanel'))}" aria-label="${h(labelOf('bottomPanel'))}">${icon('panelBottom')}</button></div>`;
  if (!open) { panel.innerHTML = bar; return; }
  const typing = document.activeElement?.matches?.('[data-caption-type]') ? document.activeElement.value : null;
  panel.innerHTML = bar + bottomBody(app, tab);
  if (typing !== null) { const input = panel.querySelector('[data-caption-type]'); if (input) { input.value = typing; input.focus(); } }
  const list = panel.querySelector('.log-list');
  if (list && tab !== 'stats') list.scrollTop = list.scrollHeight;
}

function appendLog(entry) {
  const count = root.querySelector('[data-bottom-tab="log"] .problem-count');
  if (count) count.textContent = String(state.logs.length);
  if (!state.settings.showBottomPanel || state.settings.bottomTab !== 'log') return;
  const list = root.querySelector('[data-log-list]');
  if (!list) return;
  list.querySelector('.row.empty')?.remove();
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
  if (app.logVisible(entry)) list.insertAdjacentHTML('beforeend', logRow(entry));
  while (list.children.length > 600) list.firstElementChild.remove();
  if (atEnd) list.scrollTop = list.scrollHeight;
}

function appendTranscript(c) {
  const count = root.querySelector('[data-bottom-tab="transcript"] .problem-count');
  if (count) count.textContent = String(session.transcript.length);
  const list = root.querySelector('[data-transcript-list]');
  if (!list || !c.final) return;
  list.querySelector('.row.empty')?.remove();
  list.insertAdjacentHTML('beforeend', transcriptRow(c));
  list.scrollTop = list.scrollHeight;
}

// ───────────────────────── the middle

const fmtSeconds = (s) => `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor(s / 60) % 60).padStart(Math.floor(s / 3600) ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
const elapsed = () => fmtSeconds(Math.max(0, Math.floor((Date.now() - (session.m?.startedAt || session.joinedAt || Date.now())) / 1000)));

const CONTROL_BAR = ['audio', 'video', 'share', 'shareMenu', 'record', '|', 'react', 'hand', 'captions', 'interp', 'whiteboard', 'layoutMenu', '|', 'people', 'chat', 'polls', 'qa', 'rooms', '|', 'security', 'invite', 'mini'];

function meetingViewHtml() {
  const button = (id) => `<button class="cb-button ${id === 'shareMenu' ? 'cb-arrow' : ''}" data-command="${id}" data-glyph="${h(glyphOf(id))}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(glyphOf(id))}<span class="cb-label">${h(labelOf(id))}</span>${id === 'chat' ? '<span class="badge-dot" data-chat-dot hidden></span>' : ''}${id === 'people' ? '<span class="badge-dot" data-people-dot hidden></span>' : ''}</button>`;
  return `<div class="meeting-view">
    <div class="meeting-bar" data-meeting-bar></div>
    <div class="share-bar-host" data-share-bar-host></div>
    <div class="stage-host"></div>
    <div class="control-bar" role="toolbar" aria-label="${h(t('meeting.controls'))}">
      ${CONTROL_BAR.map((id) => (id === '|' ? '<span class="cb-sep" aria-hidden="true"></span>' : button(id))).join('')}
      <button class="cb-button cb-more" data-cb-more hidden title="${h(t('tile.more'))}" aria-label="${h(t('tile.more'))}">${icon('more')}<span class="cb-label">${h(t('tile.more'))}</span></button>
      <span class="grow"></span>
      <button class="cb-button leave" data-command="leave" title="${h(commandTip('leave'))}" aria-label="${h(labelOf('leave'))}">${icon('leaveCall')}<span class="cb-label">${h(labelOf('leave'))}</span></button>
    </div></div>`;
}

/** The control bar never cuts a button off: without words first, then the less used buttons go into "more". */
const CB_DROP_ORDER = ['shareMenu', 'mini', 'rooms', 'qa', 'polls', 'invite', 'security', 'layoutMenu', 'interp', 'whiteboard', 'captions', 'record', 'react', 'hand', 'people', 'chat'];
let cbObserver = null;
function fitControlBar() {
  const bar = root.querySelector('.control-bar');
  if (!bar) return;
  const more = bar.querySelector('[data-cb-more]');
  bar.classList.remove('compact');
  for (const el of bar.querySelectorAll('[data-command]')) el.hidden = false;
  more.hidden = true;
  const fits = () => bar.scrollWidth <= bar.clientWidth + 1;
  if (fits()) { hideLonelySeparators(bar); return; }
  bar.classList.add('compact');
  if (fits()) { hideLonelySeparators(bar); return; }
  more.hidden = false;
  for (const id of CB_DROP_ORDER) {
    const el = bar.querySelector(`[data-command="${id}"]`);
    if (el) el.hidden = true;
    hideLonelySeparators(bar);
    if (fits()) break;
  }
}

function hideLonelySeparators(bar) {
  let previous = null;
  for (const el of bar.children) {
    if (el.classList.contains('cb-sep')) { el.hidden = !previous || previous.classList.contains('cb-sep'); if (!el.hidden) previous = el; continue; }
    if (!el.hidden && el.classList.contains('cb-button')) previous = el;
  }
}

function controlBarMore(anchor) {
  const hidden = [...root.querySelectorAll('.control-bar [data-command][hidden]')].map((el) => el.dataset.command);
  showMenu(menuItems(hidden), anchor);
}

function renderMeetingBar() {
  const bar = root.querySelector('[data-meeting-bar]');
  if (!bar) { renderToolbarState(); return; }
  renderShareBar();
  const m = session.m ?? {};
  const rec = (m.recording ?? []).length;
  const myRoom = session.me?.room ? m.breakout?.rooms?.find((r) => r.id === session.me.room)?.name : '';
  const nameOf = (id) => session.people.get(id)?.name ?? '';
  bar.innerHTML = `${icon(m.locked ? 'lock' : 'shieldLock', 'icon secure')}<b class="mb-title" title="${h(m.title ?? '')}">${h(m.title ?? session.title)}</b>
    <button class="mb-code" data-act="copy-code" title="${h(t('action.copy'))}">${h(session.code)}</button>
    <span class="mb-time" data-elapsed-clock>${elapsed()}</span>
    ${session.e2ee ? `<button class="badge ok e2ee-badge" data-command="meetingInfo" data-e2ee-badge title="${h(t('e2ee.badgeTip'))}">${icon('shieldLock')}${h(t('e2ee.badge'))}</button>` : ''}
    ${myRoom ? `<span class="badge info">${icon('breakout')}${h(t('rooms.room', { name: myRoom }))}</span>` : ''}
    ${rec ? `<span class="badge bad rec">${icon('record')}${h(t('meeting.recording'))}</span>` : ''}
    ${m.live?.on ? `<span class="badge bad live" title="${h(m.live.rtmp ? t(`live.state.${m.live.rtmp}`) : '')}">${icon('liveStream')}${h(t('meeting.live'))}</span>` : ''}
    ${session.cloud ? `<span class="badge bad" data-cloud-clock>${icon('cloudRecord')}${h(t('meeting.cloudRecord', { time: fmtSeconds(session.cloudState?.seconds ?? 0) }))}</span>` : ''}
    ${m.serverRecording?.on ? `<span class="badge bad" data-server-rec title="${h(t('meeting.serverRecordTip', { name: m.serverRecording.by ?? '' }))}">${icon('serverRecord')}${h(t('meeting.serverRecord'))}</span>` : ''}
    ${m.serverWatching ? `<span class="badge warn" data-server-watch title="${h(t('meeting.serverWatchTip'))}">${icon('viewer')}${h(t('meeting.serverWatch'))}</span>` : ''}
    ${session.phone.on ? `<span class="badge info" title="${h(t('phone.bridgeTip'))}">${icon('phoneBridge')}${h(t('phone.bridge'))}</span>` : ''}
    ${session.rec ? `<span class="badge bad" data-rec-clock>${icon('record')}${h(t('meeting.youRecord', { time: fmtSeconds(session.recState?.seconds ?? 0) }))}</span>` : ''}
    ${session.rcOwner ? `<span class="badge warn">${icon('remoteControl')}${h(t('rc.controlling', { name: nameOf(session.rcOwner) }))}</span><button class="button small" data-act="rc-stop">${icon('stopControl')}<span>${h(t('rc.stop'))}</span></button>` : ''}
    ${session.rcController ? `<span class="badge warn">${icon('remoteControl')}${h(t('rc.controlledBy', { name: nameOf(session.rcController) }))}</span><button class="button small" data-act="rc-stop">${icon('stopControl')}<span>${h(t('rc.revoke'))}</span></button>` : ''}
    ${(m.spotlight ?? []).length ? `<span class="badge info">${icon('spotlight')}${h(t('meeting.spotlight'))}</span>` : ''}
    ${state.view.annotate ? `<span class="badge info">${icon('annotate')}${h(t('annotate.on'))}</span>` : ''}
    <span class="grow"></span>
    <span class="mb-people" title="${h(t('people.inMeeting'))}">${icon('users')}${[...session.people.values()].filter((p) => !p.waiting).length}</span>`;
  const dot = root.querySelector('[data-chat-dot]');
  if (dot) { dot.textContent = session.unread ? String(session.unread) : ''; dot.hidden = !session.unread; }
  const pd = root.querySelector('[data-people-dot]');
  if (pd) { const w = session.isMod ? [...session.people.values()].filter((p) => p.waiting).length : 0; pd.textContent = w ? `+${w}` : ''; pd.hidden = !w; }
  renderToolbarState();
}

function renderCenter() {
  const hostEl = root.querySelector('#view-host');
  if (!hostEl) return;
  if (state.showStart) { hostEl.innerHTML = ''; dropStage(); return; }
  let page = state.settings.page;
  if (page === 'meeting' && session.phase === 'idle') page = 'home';
  if (page === 'meeting' && session.inMeeting) {
    if (!hostEl.querySelector('.meeting-view')) {
      dropStage();
      hostEl.innerHTML = meetingViewHtml();
      cbObserver?.disconnect();
      cbObserver = new ResizeObserver(() => fitControlBar());
      cbObserver.observe(hostEl.querySelector('.control-bar'));
    }
    ensureBoard();
    ensureStage(hostEl.querySelector('.stage-host'));
    stage.update();
    renderMeetingBar();
    return;
  }
  dropStage();
  if (page === 'meeting') { hostEl.innerHTML = waitingHtml(app); return; }
  if (page === 'docs') { docs.mount(hostEl); return; }
  if (page === 'clips') { clips.mount(hostEl); return; }
  const scroll = hostEl.querySelector('.page-scroll')?.scrollTop ?? 0;
  const same = hostEl.querySelector('.page')?.dataset.page === page;
  const code = hostEl.querySelector('[data-home-code]')?.value ?? '';
  // Team chat: what is being written, where the cursor is, and the conversation's scroll stay.
  const focused = ['[data-team-text]', '[data-thread-text]', '[data-team-edit-text]', '[data-team-search]'].find((s) => document.activeElement?.matches?.(s)) ?? '';
  const caret = focused ? document.activeElement.selectionStart : 0;
  const body = hostEl.querySelector('[data-team-body]');
  const atEnd = !body || body.scrollTop + body.clientHeight >= body.scrollHeight - 30;
  const bodyScroll = body?.scrollTop ?? 0;
  const conv = hostEl.querySelector('[data-team-conv]')?.dataset.teamConv;
  hostEl.innerHTML = pageHtml(app, page);
  if (same) { const s = hostEl.querySelector('.page-scroll'); if (s) s.scrollTop = scroll; const c = hostEl.querySelector('[data-home-code]'); if (c) c.value = code; }
  if (page === 'team') {
    const b = hostEl.querySelector('[data-team-body]');
    const sameConv = conv === hostEl.querySelector('[data-team-conv]')?.dataset.teamConv;
    if (b) b.scrollTop = !sameConv || atEnd ? b.scrollHeight : bodyScroll;
    const th = hostEl.querySelector('[data-thread-body]');
    if (th) th.scrollTop = th.scrollHeight;
    const f = focused && hostEl.querySelector(focused);
    if (f) { f.focus(); f.setSelectionRange?.(caret, caret); }
  }
}

// ───────────────────────── status bar

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const c = session.conn;
  const notice = state.notice;
  const people = [...session.people.values()].filter((p) => !p.waiting).length;
  const worst = session.stats.length ? Math.min(...session.stats.map((x) => x.quality)) : 0;
  const noticeIcon = notice ? icon({ error: 'error', success: 'check', warn: 'warning' }[notice.kind] ?? 'info') : '';
  bar.innerHTML = `
    <button class="status-item ${c.state === 'open' ? 'saved' : c.state === 'off' ? '' : 'warn'}" data-command="page:servers" title="${h(t('conn.state'))}">${icon(c.state === 'open' ? 'link' : 'unlink')}<span>${h(t(`conn.${c.state}`))}${c.server ? ` · ${h(c.server)}` : ''}</span></button>
    ${session.inMeeting ? `<span class="status-item" title="${h(t('invite.codeLabel'))}">${icon('meetingCode')}<span>${h(session.code)}</span></span>
      <button class="status-item" data-command="people" title="${h(t('people.inMeeting'))}">${icon('users')}<span>${h(t('status.people', { n: people }))}</span></button>
      <span class="status-item ${session.local.audio ? '' : 'warn'}">${icon(session.local.audio ? 'mic' : 'micOff')}<span>${h(t(session.local.audio ? 'status.micOn' : 'status.micOff'))}</span></span>
      ${worst ? `<button class="status-item q${worst}" data-command="stats" title="${h(t('bottom.stats'))}">${icon(worst >= 3 ? 'signalGood' : 'signalWeak')}<span>${h(t(`net.quality${worst}`))}</span></button>` : ''}` : ''}
    ${session.phase === 'waiting' ? `<span class="status-item warn">${icon('waitingRoom')}<span>${h(t('status.waiting'))}</span></span>` : ''}
    ${session.phase === 'in' && session.m?.settings?.practice ? (session.isMod ? `<button class="status-item warn" data-command="startWebinar" data-practice title="${h(t('webinar.practiceTip'))}">${icon('play')}<span>${h(t('webinar.practiceStart'))}</span></button>` : `<span class="status-item warn" data-practice title="${h(t('webinar.practiceTip'))}">${icon('webinar')}<span>${h(t('webinar.practice'))}</span></span>`) : ''}
    ${session.rec ? `<span class="status-item modified">${icon('record')}<span>${h(t('meeting.youRecord', { time: fmtSeconds(session.recState?.seconds ?? 0) }))}</span></span>` : ''}
    ${clips.recording ? `<button class="status-item modified" data-command="page:clips" title="${h(t('clip.recording'))}">${icon('record')}<span>${h(t('page.clips'))} <b data-clip-clock>${fmtSeconds(Math.floor(clips.recording.ms / 1000))}</b></span></button>` : ''}
    ${session.accounts.policy !== 'off' && session.welcome ? `<button class="status-item ${session.account ? 'saved' : 'warn'}" data-command="accountSignIn" title="${h(t(session.account ? 'account.signOut' : 'account.signIn'))}">${icon(session.account ? 'user' : 'signIn')}<span>${h(session.account ? (session.account.login || session.account.email || session.account.name) : t('account.notSignedIn'))}</span></button>` : ''}
    <span class="status-notice ${notice?.kind ?? ''}" title="${h(notice?.text ?? '')}">${noticeIcon}<span>${h(notice?.text ?? '')}</span></span>
    <button class="status-item" data-command="language" title="${h(commandTip('language'))}">${switchFlag(getLanguage())}<span>${getLanguage() === 'ko' ? 'English' : '한국어'}</span></button>
    ${state.settings.statusClock ? `<span class="status-item clock">${icon('clock')}<span data-clock>${h(new Date().toLocaleTimeString(getLanguage()))}</span></span>` : ''}`;
}

// ───────────────────────── start page and the change of screens

let startCards = null;
let startBackground = null;
let shownScreen = null;
let screenCapture = null;
let bgTimer = 0;
let startCam = null;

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
  const picture = state.settings.backgroundKind === 'image' && Boolean(storedImage());
  paintImage(canvas, picture);
  if (picture) startBackground.stop();
  else if (state.settings.backgroundKind !== 'none') startBackground.start();
  else startBackground.draw();
  if (startCam?.stream) { const v = hostEl.querySelector('[data-start-video]'); if (v) v.srcObject = startCam.stream; }
}

/** The start page's camera and microphone check. */
async function toggleStartCamera(on = !state.startCamera) {
  if (startCam) { clearInterval(startCam.timer); startCam.cam.close(); startCam.mic.close(); startCam = null; }
  state.startCamera = on;
  if (on) {
    const cam = new Camera();
    const mic = new Microphone();
    const mine = { cam, mic, stream: null, timer: 0 };
    startCam = mine;
    try { mine.stream = new MediaStream([await cam.open(state.settings)]); } catch (e) { notify('error', t(mediaError(e))); }
    try { await mic.open(state.settings); mic.setMuted(false); } catch { /* no microphone */ }
    if (startCam !== mine) { cam.close(); mic.close(); return; }
    mine.timer = setInterval(() => { const meter = root.querySelector('[data-start-meter] i'); if (meter) meter.style.width = `${Math.round(mic.level() * 100)}%`; }, 70);
  }
  if (state.showStart) renderStartPage();
}

function updateBackgroundState() {
  root.style.setProperty('--start-bg-opacity', String(state.settings.startBgOpacity / 100));
  if (startBackground) {
    startBackground.setKind(state.settings.animation);
    if (state.showStart && state.settings.backgroundKind === 'animated') startBackground.start(); else startBackground.stop();
  }
  clearInterval(bgTimer);
  if (state.settings.animationInterval > 0 && state.settings.backgroundKind === 'animated') bgTimer = setInterval(() => { if (!document.hidden && state.showStart) shuffleBackground(); }, state.settings.animationInterval * 1000);
}

function showStartPage(show = true) {
  beginScreenChange(show ? 'start' : 'main');
  state.showStart = show;
  if (!show && state.startCamera) toggleStartCamera(false);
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
    case 'new-meeting': return run('newMeeting');
    case 'join': return run('join');
    case 'schedule': return run('schedule');
    case 'share-only': return run('shareOnly');
    case 'servers': return goPage('servers');
    case 'docs': return goPage('docs');
    case 'clips': return goPage('clips');
    case 'recordings': return goPage('recordings');
    case 'start-scheduled': return startScheduled(value);
    case 'rejoin': return onAct('rejoin', target);
    case 'server-connect': return onAct('server-connect', target);
    case 'discover': return discover();
    case 'camera-check': return toggleStartCamera();
    case 'device-settings': return D.preferencesPopup(app, 'video');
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
  root.classList.toggle('in-meeting', session.inMeeting && state.settings.page === 'meeting' && !state.showStart);
  root.style.setProperty('--bottom-height', `${state.settings.bottomHeight}px`);
  root.style.setProperty('--left-width', `${state.settings.sideWidth}px`);
  root.style.setProperty('--right-width', `${state.settings.sideWidth}px`);
}

function renderAll(full = false) {
  const screen = state.showStart ? 'start' : 'main';
  beginScreenChange(screen);
  if (full) { dropStage(); renderShell(); }
  renderShellClasses();
  renderMenubar();
  if (full || toolbarLanguage !== getLanguage()) renderToolbar();
  const start = root.querySelector('#start-page');
  const view = root.querySelector('#view-host');
  start.hidden = !state.showStart;
  view.hidden = state.showStart;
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

function updateTray() {
  if (!windowed) return;
  host('update_tray', { inMeeting: session.inMeeting, title: session.inMeeting ? session.title : '', audio: session.local.audio, video: session.local.video }).catch(() => {});
}

// ───────────────────────── what the buttons in the panels and pages do (data-act)

const valueId = (target) => Number(target?.dataset.value ?? 0);
const recentOf = (value) => { const [server, code] = String(value).split('|'); return store().recent.find((r) => r.code === code && r.server === server); };

// ───────── the chat in a window of its own (ui/chatwin.js): one BroadcastChannel; this window's messages
// and the chat window's carry this window's id (another tab of the app may have a chat window too).

const CHAT_OWNER = Math.random().toString(36).slice(2);
const chatChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHAT_CHANNEL) : null;
const chatTarget = (to) => (to === 'hosts' ? 'hosts' : Number(to) || 0);

/** What the chat window draws: the chat, who can be written to, what is allowed. */
function chatSnapshot() {
  const s = session;
  return {
    t: 'state', owner: CHAT_OWNER, inMeeting: Boolean(s.inMeeting), title: s.m?.title ?? '', myId: s.myId, isMod: Boolean(s.isMod),
    e2ee: Boolean(s.e2ee), keyReady: Boolean(s.e2eeKey?.ready), settings: s.m?.settings ?? {}, rooms: s.m?.breakout?.rooms ?? [], myRoom: s.me?.room ?? 0,
    chat: s.chat, people: [...s.people.values()].map((p) => ({ id: p.id, name: p.name, waiting: Boolean(p.waiting) })),
    chatTo: state.chatTo, token: s.welcome?.token ?? '',
  };
}

function pushChat() {
  if (!state.chatOut || !chatChannel) return;
  try { chatChannel.postMessage(chatSnapshot()); } catch { /* the window asks again */ }
}

async function openChatWindow() {
  await openWindow('chat', { owner: CHAT_OWNER }, { title: t('chat.windowTitle') });
}

function bindChatWindow() {
  if (!chatChannel) return;
  chatChannel.addEventListener('message', ({ data: m }) => {
    if (!m || typeof m !== 'object' || m.owner !== CHAT_OWNER) return;
    switch (m.t) {
      case 'hello': state.chatOut = true; session.unread = 0; renderRight(); renderMeetingBar(); return;
      case 'bye': state.chatOut = false; renderRight(); return;
      case 'send': if (session.inMeeting && String(m.text ?? '').trim()) session.sendChat(chatTarget(m.to), String(m.text)); return;
      case 'files': sendChatFiles([...(m.files ?? [])], m.to); return;
      case 'download': if (m.file?.id) downloadFile(m.file); return;
      case 'delete': if (session.isMod) session.hostAction('deleteChat', { item: Number(m.id) }); return;
      case 'react': if (session.inMeeting) session.chatReact(Number(m.id), String(m.emoji ?? '')); return;
      case 'edit': if (session.inMeeting && String(m.text ?? '').trim()) session.chatEdit(Number(m.id), String(m.text).trim()); return;
      case 'to': state.chatTo = String(m.value ?? '0'); return;
      default:
    }
  });
  // This window goes: its chat window closes.
  addEventListener('pagehide', () => { try { chatChannel.postMessage({ t: 'main-gone', owner: CHAT_OWNER }); } catch { /* closing */ } });
}

async function sendChatNow() {
  const input = root.querySelector('[data-chat-text]');
  const text = input?.value ?? '';
  if (!text.trim()) return;
  session.sendChat(state.chatTo === 'hosts' ? 'hosts' : Number(state.chatTo), text);
  input.value = '';
  state.chatDraft = '';
  input.focus();
}

function chooseChatFile() {
  const picker = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
  picker.addEventListener('change', () => sendChatFiles([...(picker.files ?? [])]));
  picker.click();
}

/** Files into the chat (picked, dropped, pasted, or from the chat window), one after another. */
async function sendChatFiles(files, to = state.chatTo) {
  if (!files.length) return;
  if (!session.inMeeting || !chatFilesAllowed(session)) { notify('warn', t('chat.filesOff')); return; }
  const max = (session.welcome?.maxFileMb ?? 100) * 1048576;
  for (const file of files) {
    if (file.size > max) { notify('error', t('chat.tooBig', { size: formatSize(max) })); continue; }
    const entry = { id: `up-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: file.name, upload: true, done: 0, total: file.size, at: Date.now() };
    state.transfers.push(entry);
    renderTransfers();
    try {
      await session.uploadAndSend(chatTarget(to), file, (p) => { entry.done = p.done; entry.total = p.total || entry.total; renderTransfers(); });
      entry.done = entry.total;
      entry.finished = true;
    } catch (e) { entry.error = errorText(e); notify('error', t('chat.uploadFailed', { error: entry.error })); }
    renderTransfers();
  }
}

const formatSize = (n) => (n >= 1048576 ? `${Math.round(n / 1048576)} MB` : `${Math.round(n / 1024)} KB`);

function renderTransfers() {
  const count = root.querySelector('[data-bottom-tab="transfers"] .problem-count');
  if (count) count.textContent = String(state.transfers.length);
  if (state.settings.showBottomPanel && state.settings.bottomTab === 'transfers') renderBottom();
}

async function downloadFile(file) {
  const entry = { id: `down-${file.id}`, name: file.name, upload: false, done: 0, total: file.size, at: Date.now() };
  state.transfers.push(entry);
  renderTransfers();
  try {
    const path = await session.download(file);
    Object.assign(entry, { done: entry.total, finished: true, path: desktop ? path : '' });
    if (desktop && path) notify('success', t('notice.saved', { path }));
  } catch (e) { entry.error = errorText(e); notify('error', entry.error); }
  renderTransfers();
}

/** A file of a cloud recording: the recording itself (''), its text, its captions or its chapters. */
async function cloudFile(r, what) {
  const [path, end] = { '': [r.url, '.webm'], text: [r.textUrl, '.txt'], srt: [r.srtUrl, '.srt'], vtt: [r.vttUrl, '.vtt'], chapters: [r.chaptersUrl, '-chapters.txt'] }[what];
  const name = `${(r.title || r.code).replace(/[\\/:*?"<>|]/g, '_')}${end}`;
  if (desktop) {
    const saved = await host('meet_fetch', { path, name, xfer: `cloud-${r.id}` }).catch((e) => { notify('error', errorText(e)); return null; });
    if (saved) notify('success', t('notice.saved', { path: saved }));
    return;
  }
  const a = Object.assign(document.createElement('a'), { href: path, download: name });
  document.body.append(a);
  a.click();
  a.remove();
}

let notesTimer = 0;
function notesChanged(text) {
  clearTimeout(notesTimer);
  const status = root.querySelector('[data-notes-status]');
  if (status) status.textContent = t('notes.saving');
  notesTimer = setTimeout(() => { session.saveNotes(text); session.notes.text = text; if (status) status.textContent = t('notes.saved'); }, 700);
}

async function connectServer(address) {
  try {
    await session.connect(address);
    await rememberServer(address);
    await save('lastServer', address);
    notify('success', t('notice.connected', { name: session.conn.server || address }));
  } catch (e) { notify('error', errorText(e)); }
  renderAll();
}

async function onAct(act, target = null) {
  const value = target?.dataset.value ?? '';
  const s = session;
  switch (act) {
    // panels
    case 'fold': {
      const folded = { ...state.settings.folded, [value]: !state.settings.folded?.[value] };
      updateSettings({ folded });
      renderLeft();
      return;
    }
    case 'rename-self': return renameSelf();
    case 'mute-all': return run('muteAll');
    case 'lower-hands': return run('lowerHands');
    case 'invite': return run('invite');
    case 'admit': return s.hostAction('admit', { id: valueId(target) });
    case 'deny': return s.hostAction('deny', { id: valueId(target) });
    case 'admit-all': return s.hostAction('admitAll');
    case 'waiting-chat': return D.promptPopup({ title: t('waiting.messageAll'), label: t('waiting.messageLabel'), multiline: true, max: 500, glyph: 'chat' }).then((text) => { if (text?.trim()) s.hostAction('waitingChat', { text: text.trim() }); });
    case 'person-menu': return personMenu(s.people.get(valueId(target)), target);
    case 'download': return downloadFile(JSON.parse(value));
    case 'chat-delete': return s.hostAction('deleteChat', { item: Number(value) });
    case 'chat-react': state.chatReactFor = state.chatReactFor === Number(value) ? 0 : Number(value); return renderRight();
    case 'chat-reaction': { const [id, emoji] = value.split(' '); state.chatReactFor = 0; s.chatReact(Number(id), emoji); return renderRight(); }
    case 'chat-edit': state.chatEditing = Number(value); state.chatEditText = s.chat.find((c) => c.id === Number(value))?.text ?? ''; renderRight(); root.querySelector('[data-chat-edit-text]')?.focus(); return;
    case 'chat-edit-cancel': state.chatEditing = 0; return renderRight();
    case 'chat-edit-save': { const text = (root.querySelector('[data-chat-edit-text]')?.value ?? state.chatEditText ?? '').trim(); state.chatEditing = 0; if (text) s.chatEdit(Number(value), text); return renderRight(); }
    case 'chat-reply': state.chatTo = value; renderRight(); root.querySelector('[data-chat-text]')?.focus(); return;
    case 'chat-emoji': return showMenu([{ grid: true, title: t('chat.emoji'), glyph: 'emoji', columns: 8, items: ['😀', '😂', '😊', '😍', '🤔', '😮', '😢', '😡', '👍', '👎', '👏', '🙏', '🎉', '❤️', '🔥', '✅'].map((e) => ({ label: e, html: `<span class="emoji-big">${e}</span>`, run: () => { const input = root.querySelector('[data-chat-text]'); if (input) { input.setRangeText(e, input.selectionStart, input.selectionEnd, 'end'); state.chatDraft = input.value; input.focus(); } } })) }], target);
    case 'chat-file': return chooseChatFile();
    case 'chat-send': return sendChatNow();
    case 'chat-image': return imagePopup(JSON.parse(value), session.welcome?.token ?? '', downloadFile);
    case 'chat-popout': return openChatWindow();
    case 'chat-dock': { try { chatChannel?.postMessage({ t: 'close', owner: CHAT_OWNER }); } catch { /* gone */ } state.chatOut = false; renderRight(); return; }
    case 'open-url': return openUrl(value);
    case 'poll-new': { const r = await M.pollPopup(app); if (r) s.poll('create', r); return; }
    case 'poll-edit': { const p = s.m?.polls?.find((x) => x.id === Number(value)); const r = p && (await M.pollPopup(app, p)); if (r) s.poll('edit', { id: p.id, ...r }); return; }
    case 'poll-launch': case 'poll-end': case 'poll-share': case 'poll-unshare': case 'poll-relaunch': return s.poll(act.slice(5), { id: Number(value) });
    case 'poll-delete': { if (await confirmPopup({ title: t('poll.deleteTitle'), message: t('poll.deleteMessage'), ok: t('action.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' })) s.poll('delete', { id: Number(value) }); return; }
    case 'poll-vote': {
      const choices = [...root.querySelectorAll(`[data-poll-choice="${value}"]:checked`)].map((el) => Number(el.value));
      if (!choices.length) { notify('warn', t('poll.pick')); return; }
      s.poll('vote', { id: Number(value), choices });
      return;
    }
    case 'qa-ask': {
      const input = root.querySelector('[data-qa-text]');
      if (!input?.value.trim()) return;
      s.qa('ask', { text: input.value.trim(), anonymous: Boolean(root.querySelector('[data-qa-anonymous]')?.checked) });
      input.value = '';
      return;
    }
    case 'qa-vote': case 'qa-reopen': case 'qa-done': case 'qa-dismiss': return s.qa(act.slice(3), { id: Number(value) });
    case 'qa-delete': return s.qa('delete', { id: Number(value) });
    case 'qa-answer': { const text = await D.promptPopup({ title: t('qa.answer'), label: t('qa.answerLabel'), multiline: true, glyph: 'send', max: 2000 }); if (text) s.qa('answer', { id: Number(value), text }); return; }
    case 'qa-filter': state.qaFilter = value; return renderRight();
    case 'qa-sort': state.qaSort = state.qaSort === 'new' ? 'top' : 'new'; return renderRight();
    case 'room-join': return s.bo('join', { room: Number(value) });
    case 'room-help': s.bo('help'); return notify('info', t('rooms.helpAsked'));
    case 'room-rename': { const r = s.m?.breakout?.rooms?.find((x) => x.id === Number(value)); const name = r && (await D.promptPopup({ title: t('rooms.rename'), label: t('rooms.name'), value: r.name, max: 40 })); if (name) s.bo('rename', { room: r.id, name }); return; }
    case 'room-delete': return s.bo('delete', { room: Number(value) });
    case 'room-assign': {
      const p = s.people.get(Number(value));
      const rooms = s.m?.breakout?.rooms ?? [];
      return showMenu([{ label: t('rooms.main'), glyph: 'home', run: () => s.bo('assign', { id: p.id, room: 0 }) }, ...rooms.map((r) => ({ label: r.name, glyph: 'breakout', checked: (s.m.breakout.open ? p.room : s.m.breakout.assign?.[p.id]) === r.id, run: () => s.bo('assign', { id: p.id, room: r.id }) }))], target);
    }
    case 'rooms-setup': { const r = await M.breakoutPopup(app); if (r) s.bo('setup', r); goRight('rooms'); return; }
    case 'rooms-open': return s.bo('open');
    case 'rooms-add': return s.bo('add');
    case 'rooms-close': return s.bo('close');
    case 'rooms-broadcast': { const text = await D.promptPopup({ title: t('rooms.broadcast'), label: t('rooms.broadcastLabel'), multiline: true, glyph: 'broadcast', max: 500 }); if (text) s.bo('broadcast', { text }); return; }
    case 'notes-copy': return copyText(root.querySelector('[data-notes]')?.value ?? s.notes.text);
    case 'notes-save': return saveText(s.notes.text, `notes-${s.code || 'meeting'}.txt`).then((path) => { if (path) notify('success', t('notice.saved', { path })); });
    case 'copy-code': return copyText(s.code);
    case 'meeting-info': return run('meetingInfo');
    case 'status': return s.setStatus(s.me?.status === value ? '' : value);
    case 'captions-show': return run('captions');
    case 'captions-mine': { s.setCaptions(!s.captionsOn, state.settings.captionLang); renderRight(); return; }
    case 'captioner': {
      const list = [...s.people.values()].filter((p) => !p.waiting);
      return showMenu([{ label: t('captions.nobody'), glyph: 'close', checked: !s.m?.captioner, run: () => s.hostAction('captioner', { id: 0 }) }, '-', ...list.map((p) => ({ label: p.name, glyph: 'user', checked: s.m?.captioner === p.id, run: () => s.hostAction('captioner', { id: p.id }) }))], target);
    }
    case 'go-servers': return goPage('servers');
    case 'disconnect': s.disconnect(); return renderAll();
    case 'start-scheduled': return startScheduled(value);
    case 'open-path': return host('open_path', { path: value, reveal: false }).catch((e) => notify('error', errorText(e)));
    case 'reveal-path': return host('open_path', { path: value, reveal: true }).catch((e) => notify('error', errorText(e)));
    case 'copy-log': return copyText(state.logs.filter(app.logVisible).map((e) => `${new Date(e.at).toISOString()} ${e.level.toUpperCase()} ${logText(e)}`).join('\n'));
    case 'clear-log': state.logs = []; return renderBottom();
    case 'clear-transfers': state.transfers = state.transfers.filter((x) => !x.finished && !x.error); return renderBottom();
    // the bar over the stage while one shares (sharebar.js)
    case 'share-stop': s.stopScreen(); return;
    case 'share-region': return run('shareRegion');
    case 'share-face': return run('shareFace');
    case 'share-face-menu': return showMenu(faceMenu({ ...state.settings.shareFace, ...(s.share?.face.on ? s.share.face : {}) }, (patch) => { shareFace(patch); }), target);
    case 'share-slides': return slidesMenu(target);
    case 'film-toggle': s.share?.toggle(); return renderShareBar();
    case 'film-mute': s.share?.setVolume(s.share.clock?.volume ? 0 : 100); return renderShareBar();
    case 'slides-turn': return s.slides(value, s.slidesOf);
    case 'slides-end': return s.slides('stop', s.slidesOf);
    case 'poll-export': return run('pollExport');
    case 'survey-results': { const r = recentOf(value); if (r) P.surveyResultsPopup(app, { code: r.code, server: r.server, hostKey: r.hostKey }); return; }
    case 'rc-stop': return s.rcController ? s.stopScreen() || s.stopControl() : s.stopControl();
    // pages
    case 'new-meeting': return run('newMeeting');
    case 'join': return run('join');
    case 'schedule': return run('schedule');
    case 'share-only': return run('shareOnly');
    case 'join-code': {
      const text = root.querySelector('[data-home-code]')?.value ?? '';
      const link = parseLink(text);
      const code = link.code || parseCode(text);
      if (!code) { notify('warn', t('error.meeting.badCode')); return; }
      return joinMeeting({ code, passcode: link.passcode, address: link.address || defaultServer() });
    }
    case 'go-schedule': return goPage('schedule');
    // team chat
    case 'team-open': return teamOpen(Number(value));
    case 'team-dm': { const id = await s.teamDm(value); if (id) teamOpen(id); return; }
    case 'team-new': return teamNewChannel();
    case 'team-send': {
      const box = root.querySelector('[data-team-text]');
      const text = box?.value ?? '';
      if (!text.trim() || !state.teamOpen) return;
      s.teamPost(state.teamOpen, { text });
      state.teamDraft = '';
      if (box) { box.value = ''; box.focus(); }
      return;
    }
    case 'team-file': { const files = await pickFile('', true); if (files.length) await teamFiles(files, Number(value) || 0); return; }
    case 'team-download': return downloadFile(JSON.parse(value));
    case 'team-thread': state.threadDraft = ''; s.teamThread(state.teamOpen, Number(value)); return;
    case 'team-thread-close': s.team.thread = null; state.threadDraft = ''; return later('center');
    case 'thread-send': {
      const box = root.querySelector('[data-thread-text]');
      if (!box?.value.trim() || !s.team?.thread) return;
      s.teamPost(state.teamOpen, { text: box.value, thread: s.team.thread.id });
      state.threadDraft = '';
      box.value = '';
      box.focus();
      return;
    }
    case 'team-react': state.teamReactFor = state.teamReactFor === Number(value) ? 0 : Number(value); return later('center');
    case 'team-reaction': { const [id, emoji] = value.split(' '); state.teamReactFor = 0; s.teamReact(state.teamOpen, Number(id), emoji); return later('center'); }
    case 'team-edit': state.teamEditing = Number(value); state.teamEditText = teamMsg(Number(value))?.text ?? ''; renderCenter(); root.querySelector('[data-team-edit-text]')?.focus(); return;
    case 'team-edit-cancel': state.teamEditing = 0; return later('center');
    case 'team-edit-save': { const text = state.teamEditText.trim(); const m = teamMsg(Number(value)); state.teamEditing = 0; if (text && m && text !== m.text) s.teamEdit(state.teamOpen, m.id, text); return later('center'); }
    case 'team-delete': { if (await confirmPopup({ title: t('team.deleteTitle'), message: t('team.deleteAsk'), ok: t('action.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' })) s.teamDelete(state.teamOpen, Number(value)); return; }
    case 'team-back': state.teamOpen = 0; s.team.thread = null; return later('center');
    case 'team-more': { const first = s.team?.messages.get(Number(value))?.[0]; if (first) s.teamHistory(Number(value), first.id); return; }
    case 'team-leave': {
      const ch = s.team?.channels.get(Number(value));
      if (ch && await confirmPopup({ title: t('team.leave'), message: t('team.leaveAsk', { name: ch.name }), glyph: 'exit', ok: t('team.leave'), danger: true })) { s.teamLeave(ch.id); state.teamOpen = 0; later('center'); }
      return;
    }
    case 'team-add': {
      const ch = s.team?.channels.get(Number(value));
      if (!ch) return;
      const others = [...s.team.users.values()].filter((u) => !ch.members.includes(u.key)).sort((x, y) => x.name.localeCompare(y.name));
      showMenu(others.length ? others.map((u) => ({ label: u.name, glyph: 'userAdd', run: () => s.teamAdd(ch.id, u.key) })) : [{ label: t('team.noPeople'), glyph: 'info', disabled: true }], target);
      return;
    }
    case 'team-meet': return teamMeetNow(Number(value));
    case 'clear-recent': await clearRecent(); return renderAll();
    case 'rejoin': {
      const r = recentOf(value);
      if (!r) return;
      return joinMeeting({ code: r.code, address: r.server });
    }
    case 'registrants-scheduled': { const m = scheduledOf(value); if (m) M.registrantsPopup(app, { code: m.code, server: m.server, hostKey: m.hostKey, title: m.title }); return; }
    case 'invite-scheduled': { const m = scheduledOf(value); if (m) M.invitePopup(app, { ...m, start: nextStart(m) }); return; }
    case 'calendar-feed': M.calendarFeedPopup(app); return;
    case 'edit-scheduled': { const m = scheduledOf(value); if (m) scheduleMeeting(m); return; }
    case 'ics-scheduled': {
      const m = scheduledOf(value);
      if (!m) return;
      const path = await host('save_ics', { meeting: { ...m, start: nextStart(m), link: meetingLink(m.code, m.server, m.passcode), text: M.inviteText(app, { ...m, start: nextStart(m) }) } }).catch((e) => { notify('error', errorText(e)); return null; });
      if (path) notify('success', t('notice.saved', { path }));
      return;
    }
    case 'delete-scheduled': return deleteScheduled(value);
    case 'recordings-refresh': return refreshRecordings();
    case 'cloud-refresh': state.cloud = null; later('center'); return refreshCloud();
    case 'cloud-more': {
      const r = state.cloud?.find((x) => x.id === value);
      const item = (key, what, glyph) => ({ label: t(key), glyph, disabled: !r?.[`${what}Url`], run: () => cloudFile(r, what) });
      return showMenu([item('cloud.srt', 'srt', 'captions'), item('cloud.vtt', 'vtt', 'captions'), item('cloud.chapters', 'chapters', 'chapter')], target);
    }
    case 'cloud-download': case 'cloud-text': {
      const r = state.cloud?.find((x) => x.id === value);
      if (!r) return;
      return cloudFile(r, act === 'cloud-text' ? 'text' : '');
    }
    case 'cloud-copy': {
      const r = state.cloud?.find((x) => x.id === value);
      if (r) copyText(serverUrl(r.url));
      return;
    }
    case 'cloud-delete': {
      const r = state.cloud?.find((x) => x.id === value);
      const key = store().recent.find((x) => x.code === r?.code && x.hostKey)?.hostKey;
      if (!r || !key) return;
      if (!(await confirmPopup({ title: t('cloud.deleteTitle'), message: t('recordings.deleteMessage', { name: r.title || r.code }), ok: t('action.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' }))) return;
      session.cloudDelete(r.id, key);
      return;
    }
    case 'recordings-folder': return host('open_path', { path: state.recordings?.root ?? '', reveal: false }).catch(() => {});
    case 'recording-rename': {
      const old = value.split(/[\\/]/).pop();
      const name = await D.promptPopup({ title: t('action.rename'), label: t('recordings.name'), value: old, max: 120 });
      if (!name || name === old) return;
      await host('rename_recording', { path: value, name }).catch((e) => notify('error', errorText(e)));
      return refreshRecordings();
    }
    case 'recording-delete': {
      if (!(await confirmPopup({ title: t('recordings.deleteTitle'), message: t('recordings.deleteMessage', { name: value.split(/[\\/]/).pop() }), ok: t('action.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' }))) return;
      await host('delete_recording', { path: value }).catch((e) => notify('error', errorText(e)));
      return refreshRecordings();
    }
    case 'discover': return discover();
    case 'server-add': {
      const input = root.querySelector('[data-server-add]');
      const address = input?.value.trim() ?? '';
      if (!address) return;
      input.value = '';
      return connectServer(address);
    }
    case 'server-connect': return connectServer(value);
    case 'server-default': await save('lastServer', value); return renderAll();
    case 'server-admin': {
      const known = store().servers.find((x) => x.address === value);
      const hostPart = value.replace(/^\w+:\/\//, '');
      return openUrl(`https://${hostPart.includes(':') ? hostPart : `${hostPart}:47800`}/admin${known ? '' : ''}`);
    }
    case 'server-forget': await forgetServer(value); if (session.conn.address === value) session.disconnect(); return renderAll();
    case 'leave-now': return session.leave();
    default: return undefined;
  }
}

// ───────────────────────── the meeting's events

const dirty = new Set();
let frame = 0;
function later(...parts) {
  for (const p of parts) dirty.add(p);
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const parts = new Set(dirty);
    dirty.clear();
    if (parts.has('all')) { renderAll(); return; }
    if (parts.has('stage')) { stage?.update(); signView?.update(); }
    if (parts.has('left')) renderLeft();
    if (parts.has('right')) renderRight(); else if (parts.has('rightRail')) renderRightRail();
    if (parts.has('bottom')) renderBottom();
    if (parts.has('bar')) renderMeetingBar();
    if (parts.has('menubar')) renderMenubar();
    if (parts.has('status')) renderStatus();
    if (parts.has('center')) renderCenter();
    if (parts.has('start') && state.showStart) refreshStartCards(app, root);
    renderToolbarState();
  });
}

/** The right panel is drawn again only for what it shows (and never while one writes the notes). */
function rightShows(...tabs) {
  if (!state.settings.showRightPanel) return false;
  const tab = rightTab(app);
  return tabs.includes(tab);
}

let lastJoin = null;
let askedRecord = false;

function onSession(kind, d) {
  for (const fn of listeners.get(kind) ?? []) { try { fn(d); } catch { /* a closed popup */ } }
  switch (kind) {
    case 'conn':
      later('status', 'menubar', 'start', 'left');
      docs.onConnection();
      clips.onConnection();
      if (!session.inMeeting) later('right');
      if (!state.showStart && state.settings.page === 'servers') later('center');
      updateTray();
      break;
    case 'phase':
      if (d.joined) {
        if (d.fresh) {
          state.view = { pinned: '', page: 0, whiteboard: Boolean(session.m?.whiteboardOpen), annotate: false, annotateMode: 'pen' };
          notify('success', t('notice.joined', { title: session.title }));
          if (state.settings.showCaptions && session.m?.settings?.captions && !session.e2ee && speechOk()) session.setCaptions(true, state.settings.captionLang);
        }
        if (pendingShare) { pendingShare = false; setTimeout(() => toggleShare(), 300); }
        // (Back after a lost connection: whoever was writing a document or in team chat stays there.)
        if (d.fresh) showMeeting(); else later('center');
        if (inviteAfterCreate && session.code && session.me?.role === 'host') { inviteAfterCreate = false; M.invitePopup(app, { code: session.code, title: session.title, passcode: session.passcode, server: session.conn.address, panelistKey: session.m?.panelistKey || '' }); }
      } else if (session.phase === 'idle') {
        inviteAfterCreate = false;
        state.view = { pinned: '', page: 0, whiteboard: false, annotate: false, annotateMode: 'pen' };
        pendingShare = false;
        if (state.mini) toggleMini();
        dropStage();
        if (state.settings.page === 'meeting') updateSettings({ page: 'home' });
        if (d.was === 'in' && store().recent.length) later('start');
      } else if (session.phase === 'joining' || session.phase === 'waiting') {
        if (state.settings.page !== 'meeting' || state.showStart) showMeeting();
        if (session.phase === 'waiting') { dropStage(); root.querySelector('#view-host').innerHTML = ''; }
      }
      later('all');
      updateTray();
      break;
    case 'people':
      later('stage', 'left', 'bar', 'status');
      if (rightShows('rooms', 'info') || (rightShows('chat') && d.left)) later('right');
      if (d.id === session.myId && askedRecord && session.me?.mayRecord) { askedRecord = false; toggleRecord(); }
      break;
    case 'meeting':
      later('stage', 'left', 'bar', 'menubar', 'status');
      board?.renderPages();
      if (d.before && (d.before.settings?.whiteboard !== session.m?.settings?.whiteboard)) board?.setOps(session.wbOps);
      if (d.before && !(d.before.sign ?? []).length && (session.m?.sign ?? []).length && !session.m.sign.includes(session.myId) && !session.isMod) notify('info', t('notice.signOn'));
      later(rightShows('notes') ? 'rightRail' : 'right');
      if (d.before && d.before.settings?.allowAnnotate && !session.m?.settings?.allowAnnotate && !session.isMod && state.view.annotate) { state.view.annotate = false; later('stage'); }
      if (d.before && !d.before.settings?.focusMode && session.m?.settings?.focusMode && !session.isMod) notify('info', t('notice.focusOn'));
      if (!d.before && session.m?.settings?.webinar && session.me?.role === 'viewer') notify('info', t('webinar.youAttend'));
      if (d.before && Boolean(d.before.sfu) !== Boolean(session.m?.sfu)) notify('info', t(session.m?.sfu ? 'notice.routeSfu' : 'notice.routeMesh'));
      { const sc = session.m?.settings?.immersive ?? 'off'; if (d.before && (d.before.settings?.immersive ?? 'off') !== sc && sc !== 'off' && !session.isMod) notify('info', t('notice.immersiveOn', { scene: t(`scene.${sc}`) })); }
      {
        const was = d.before?.interpretation;
        const now = session.interpretation;
        const wasMine = was?.on && was.interpreters?.find((x) => x.id === session.myId);
        const mine = session.myInterp;
        if (mine && !wasMine) notify('info', t('notice.youInterpret', { a: t(`tlang.${mine.a}`), b: t(`tlang.${mine.b}`) }));
        else if (now && !was?.on && !session.isMod) notify('info', t('notice.interpOn'));
        // The channel is gone (or interpretation ended): back to the original sound.
        if (session.listenLang && !now?.languages.includes(session.listenLang)) session.setListen('');
        if (Boolean(was?.on) !== Boolean(now)) later('bar');
      }
      break;
    case 'media': later('stage'); updateTray(); break;
    case 'local': later('stage', 'bar', 'status', 'left'); updateTray(); break;
    case 'speaking': later('stage', 'left'); break;
    case 'chat':
      if (rightShows('chat')) { session.unread = 0; later('right'); } else later('bar', 'right');
      if (d.msg && !d.mine && !rightShows('chat') && (d.msg.to !== 0)) notify('info', t('notice.privateChat', { name: d.msg.name }));
      break;
    case 'react': stage?.react(d.from, d.emoji, session.people.get(d.from)?.name ?? ''); break;
    case 'doc': docs.onMessage(d); break;
    case 'clip': clips.onMessage(d); break;
    case 'team': {
      if (d.op === 'state') { docs.onConnection(); clips.onConnection(); }
      if (d.op === 'msg' && d.channel === state.teamOpen && state.settings.page === 'team' && !state.showStart && document.hasFocus()) session.teamMarkRead(d.channel);
      else if (d.op === 'msg' && d.msg.from !== session.team?.me) notify('info', t('team.newMessage', { name: d.msg.name }));
      if (d.op === 'history' || (d.op === 'msg' && d.channel === state.teamOpen)) { if (d.channel === state.teamOpen) session.teamMarkRead(d.channel); }
      if (state.settings.page === 'team' && !state.showStart) later('center');
      later('left');
      break;
    }
    case 'caption':
      stage?.caption(d.from, d.name, d.text, d.final, state.settings.showCaptions);
      appendTranscript(d);
      break;
    case 'wb': if (board) { if (d.all) board.setOps(session.wbOps); else if (d.op) board.apply(d.op, d.from, session.myId, session.wbOps); } break;
    case 'share': renderShareBar(); later('bar'); break;
    case 'shareClock': {
      const bar = root.querySelector('[data-share-bar]');
      const film = session.share?.clock;
      const button = bar?.querySelector('[data-act="film-toggle"] .icon');
      // Played, stopped or ended: the bar again; the time alone: its clock.
      if (film && button && (button.dataset.icon === 'pause') !== film.playing) renderShareBar(); else updateClock(bar, session);
      break;
    }
    case 'slides': onSlides(d); break;
    case 'sign': if (d.does === 'hand') notify('info', t('gesture.hand')); break;
    case 'survey': P.surveyPopup(app, d); break;
    case 'pollCsv': saveText(`\ufeff${d.csv}`, `polls-${session.code || 'meeting'}.csv`).then((path) => { if (path) notify('success', t('notice.saved', { path })); }); break;
    case 'annotate': stage?.annotate(d.op, d.from); break;
    case 'notes': {
      const area = root.querySelector('[data-notes]');
      if (d.conflict) { notify('warn', t('notes.conflict')); if (area) area.value = session.notes.text; break; }
      if (area && document.activeElement === area) { const st = root.querySelector('[data-notes-status]'); if (st && d.from !== session.myId) st.textContent = t('notes.changedBy', { name: session.notes.by ?? '' }); break; }
      if (rightShows('notes')) later('right');
      break;
    }
    case 'recordAsk':
      D.choicePopup({ kind: 'record-ask', title: t('record.askTitle'), message: t('record.askMessage', { name: d.name }), glyph: 'record', timeout: 60000, choices: [{ id: 'no', label: t('record.deny'), glyph: 'close' }, { id: 'yes', label: t('record.allow'), glyph: 'check', primary: true }] })
        .then((c) => { if (c === 'yes') session.hostAction('allowRecord', { id: d.id, on: true }); else session.hostAction('allowRecord', { id: d.id, on: false }); });
      break;
    case 'boHelp':
      D.choicePopup({ kind: 'bo-help', title: t('rooms.helpTitle'), message: t('rooms.helpMessage', { name: d.name, room: d.roomName ?? '' }), glyph: 'helpAsk', choices: [{ id: 'later', label: t('rooms.later'), glyph: 'close' }, { id: 'go', label: t('rooms.goThere'), glyph: 'meetingJoin', primary: true }] })
        .then((c) => { if (c === 'go') session.bo('join', { room: d.room }); });
      break;
    case 'report': {
      const message = t('report.message', { from: d.fromName, name: d.name, reason: t(`report.reason.${d.reason}`) }) + (d.text ? ` — “${d.text}”` : '');
      const here = session.people.has(d.id);
      D.choicePopup({ kind: 'report-in', title: t('report.inTitle'), message, glyph: 'flag', choices: [{ id: 'ok', label: t('report.dismiss'), glyph: 'close' }, ...(here ? [{ id: 'waiting', label: t('host.toWaiting'), glyph: 'waitingRoom' }, { id: 'remove', label: t('host.remove'), glyph: 'disconnect', danger: true }] : [])] })
        .then((c) => { if (c === 'waiting') session.hostAction('toWaiting', { id: d.id }); if (c === 'remove') session.hostAction('remove', { id: d.id }); });
      break;
    }
    case 'waitingChat':
      if (d.from !== session.myId) notify('info', t('waiting.sentBy', { name: d.name, text: d.text }));
      else notify('info', t('waiting.sent'));
      break;
    case 'boBroadcast':
      notify('info', t('rooms.broadcastFrom', { name: d.name ?? '', text: d.text ?? '' }));
      stage?.banner(`${icon('broadcast')}<b>${h(d.name ?? '')}</b> ${h(d.text ?? '')}`);
      setTimeout(() => stage?.banner(''), 15000);
      break;
    case 'remote': {
      const name = session.people.get(d.from)?.name ?? '';
      if (d.action === 'request') {
        if (!windowed || !session.local.screen) { session.denyControl(d.from); break; }
        D.choicePopup({ kind: 'rc-ask', title: t('rc.askTitle'), message: t('rc.askMessage', { name }), glyph: 'remoteControl', timeout: 60000, choices: [{ id: 'no', label: t('rc.deny'), glyph: 'close' }, { id: 'yes', label: t('rc.allow'), glyph: 'check', primary: true }] })
          .then((c) => { if (c === 'yes') giveControl(d.from); else session.denyControl(d.from); later('bar'); });
      } else if (d.action === 'deny') notify('warn', t('rc.denied', { name }));
      else if (d.action === 'grant') notify('success', t('rc.granted', { name }));
      else notify('info', t('rc.ended'));
      later('bar', 'stage');
      break;
    }
    case 'rc': later('bar', 'stage'); break;
    case 'notice': notify(d.kind ?? 'info', t(d.key, d.args, t(d.fallback ?? d.key, null, d.fallback ?? d.key))); break;
    case 'log': addLog(d.level ?? 'info', { key: d.key, args: d.args }); break;
    case 'trust':
      M.trustPopup(app, d).then(async (yes) => {
        if (!yes) return;
        try { await session.trust(d.address, d.fingerprint); if (lastJoin) doJoin(lastJoin); } catch (e) { notify('error', errorText(e)); }
      });
      break;
    case 'registration': {
      // The join was refused for the registration: the form, or how it stands.
      if (d.reason === 'required') registerFor({ code: d.code, address: d.address });
      else notify(d.reason === 'pending' ? 'warn' : 'error', t(`error.registration.${d.reason}`));
      break;
    }
    case 'registered':
      // The host decided while this window is open (the form itself shows it when it is open).
      if (!document.querySelector('.web-popup.popup-kind-register') && d.status === 'approved' && session.phase === 'idle') {
        D.choicePopup({ kind: 'reg-approved', title: t('reg.approvedTitle'), message: t('reg.approvedNow', { title: d.title }), glyph: 'check', choices: [{ id: 'later', label: t('reg.later'), glyph: 'close' }, { id: 'join', label: t('join.go'), glyph: 'meetingJoin', primary: true }] })
          .then((c) => { if (c === 'join') joinMeeting({ code: d.code, address: session.conn.address, token: d.token }); });
      } else if (d.status === 'denied' && !document.querySelector('.web-popup.popup-kind-register')) notify('error', t('error.registration.denied'));
      break;
    case 'registrants': {
      // In the meeting, a host sees who has just registered.
      const pending = (d.list ?? []).filter((r) => r.status === 'pending');
      if (session.isMod && pending.length > (lastPending.get(d.code) ?? 0)) notify('info', t('reg.newOne', { name: pending.at(-1)?.name ?? '' }));
      lastPending.set(d.code, pending.length);
      break;
    }
    case 'passcode':
      D.promptPopup({ title: t('join.passcodeTitle'), label: t(d.wrong ? 'join.passcodeWrong' : 'join.passcodeNeeded'), glyph: 'password', max: 40 })
        .then((passcode) => { if (passcode && lastJoin) doJoin({ ...lastJoin, code: d.code || lastJoin.code, passcode }); });
      break;
    case 'ask':
      D.choicePopup({ kind: `ask-${d.what}`, title: t(`ask.${d.what}Title`), message: t(`ask.${d.what}`, { by: d.by }), glyph: d.what === 'video' ? 'camera' : 'mic', choices: [{ id: 'no', label: t('ask.stay'), glyph: 'close' }, { id: 'yes', label: t(d.what === 'video' ? 'action.startVideo' : 'action.unmute'), glyph: d.what === 'video' ? 'camera' : 'mic', primary: true }] })
        .then((c) => { if (c === 'yes') { if (d.what === 'video') session.setVideo(true); else session.setAudio(true); } });
      break;
    case 'record':
      later('bar', 'status', 'menubar');
      if (d.done) recordingDone(d.done);
      break;
    case 'e2ee': if (rightShows('chat')) later('right'); later('bar'); break;
    // At connecting, not while someone joins (guests join without an account); always when a start was refused.
    case 'accountRequired': if (!(d?.welcome && (session.phase !== 'idle' || session.joinComing || document.querySelector('.web-popup [data-lookup]')))) accountSignIn({ required: true }); break;
    case 'account': later('menubar', 'status', 'start'); break;
    case 'navigate': location.assign(d.url); break;
    case 'ssoRequired': {
      if (session.sso.policy === 'off') break;
      confirmPopup({ title: t('sso.requiredTitle'), message: t(d?.meeting ? 'error.meeting.signInNeeded' : session.sso.policy === 'required' ? 'sso.requiredJoin' : 'sso.requiredCreate'), ok: t('sso.signIn'), cancel: t('action.cancel'), glyph: 'signIn' }).then((ok) => { if (ok) ssoSignIn(); });
      break;
    }
    case 'sso': later('menubar', 'status'); break;
    case 'dial': {
      const kind = d.state === 'answered' ? 'success' : d.state === 'calling' || d.state === 'ringing' ? 'info' : d.state === 'failed' ? 'error' : 'warn';
      notify(kind, t(`dial.state.${d.state}`, { number: d.number, reason: d.reason ?? '' }));
      // My own phone answered ("call me"): its sound replaces the computer's microphone.
      if (state.callMe === d.number && d.state === 'answered') { state.callMe = ''; session.setAudio(false, { quiet: true }); notify('success', t('callMe.answered')); }
      if (state.callMe === d.number && !['calling', 'ringing', 'answered'].includes(d.state)) state.callMe = '';
      break;
    }
    case 'stats':
      if (state.settings.showBottomPanel && state.settings.bottomTab === 'stats') later('bottom');
      later('status', 'stage');
      break;
    case 'waitingNew': notify('info', t('notice.waiting', { name: d.name })); later('left', 'bar'); askAdmit(d); break;
    case 'role': notify('info', t(`notice.role.${d.role}`)); later('all'); break;
    case 'attendance': saveText(`\ufeff${d.csv}`, `attendance-${session.code || 'meeting'}.csv`).then((path) => { if (path) notify('success', t('notice.saved', { path })); }); break;
    case 'boardOpen': toggleBoard(d.open); notify('info', t(d.open ? 'notice.boardOpened' : 'notice.boardClosed')); break;
    case 'unscheduled': notify('info', t('notice.unscheduled', { code: d.code ?? '' })); break;
    case 'caldav': if (d.changed) { notify('info', t('notice.calendarChanged')); later('all'); } break;
    case 'captions': later('right'); renderToolbarState(); break;
    case 'captionTr':
      stage?.captionTr(d.from, d.text);
      if (state.settings.showBottomPanel && state.settings.bottomTab === 'transcript') later('bottom');
      break;
    case 'cloud': later('bar', 'status', 'menubar'); break;
    case 'cloudSaved': notify('success', t('cloud.saved', { size: formatBytes(d.bytes ?? 0) })); state.cloud = null; break;
    case 'cloudList':
      state.cloud = d.items ?? [];
      if (!state.showStart && state.settings.page === 'recordings') later('center');
      break;
    case 'cloudDeleted': refreshCloud(); break;
    default: break;
  }
}

/** The presenter is asked, answered, or someone turns the slides. */
function onSlides(d) {
  const name = d.name || session.people.get(d.from)?.name || '';
  if (d.turned) {
    if (!desktop) { const text = t('slides.browser', { name, what: t(`slides.${d.op}`) }); notify('info', text); stage?.banner(`${icon('presentation')}${h(text)}`); setTimeout(() => stage?.banner(''), 4000); }
  } else if (d.op === 'request') {
    if (!session.local.screen) { session.slides('deny', d.from); return; }
    D.choicePopup({ kind: 'slides-ask', title: t('slides.askTitle'), message: t('slides.askMessage', { name }), glyph: 'presentation', timeout: 60000, choices: [{ id: 'no', label: t('slides.deny'), glyph: 'close' }, { id: 'yes', label: t('slides.allow'), glyph: 'check', primary: true }] })
      .then((c) => session.slides(c === 'yes' && session.local.screen ? 'grant' : 'deny', d.from));
  } else if (d.op === 'grant') notify('success', t('slides.granted', { name }));
  else if (d.op === 'deny') notify('warn', t('slides.denied', { name }));
  else notify('info', t('slides.ended'));
  later('bar');
}

const speechOk = () => typeof globalThis.webkitSpeechRecognition === 'function' || typeof globalThis.SpeechRecognition === 'function';

/** A finished recording: the chat, the transcript and the notes beside it (desktop), or the file (browser). */
async function recordingDone(done) {
  if (done.folder) {
    const chat = session.chat.map((c) => `[${new Date(c.at).toLocaleTimeString()}] ${c.name}${c.to ? ` → ${toHosts(c.to) ? t('chat.toHosts') : c.toName}` : ''}: ${c.text}${c.file ? ` (${c.file.name})` : ''}`).join('\n');
    const transcript = session.transcript.map((c) => `[${new Date(c.at ?? Date.now()).toLocaleTimeString()}] ${c.name}: ${c.text}`).join('\n');
    if (chat) await host('write_beside', { folder: done.folder, name: 'chat.txt', text: chat }).catch(() => {});
    if (transcript) await host('write_beside', { folder: done.folder, name: 'transcript.txt', text: transcript }).catch(() => {});
    for (const [name, text] of recordingCues(done)) await host('write_beside', { folder: done.folder, name, text }).catch(() => {});
    if (session.notes.text) await host('write_beside', { folder: done.folder, name: 'notes.txt', text: session.notes.text }).catch(() => {});
    notify('success', t('notice.recordSaved', { path: done.path }));
    state.recordings = null;
  } else if (done.blob) {
    const base = (session.title || session.code || 'meeting').replace(/[\\/:*?"<>|]/g, '_');
    await saveBlob(done.blob, `${base}.webm`);
    const srt = recordingCues(done).find(([name]) => name === 'captions.srt');
    if (srt) await saveText(srt[1], `${base}.srt`);
  }
}

/** The captions (SRT, WebVTT) and the chapters of a recording made here, timed to it: [file name, text]. */
function recordingCues({ started, ended, within }) {
  if (!started) return [];
  const at = (ms) => started + within(ms);
  const end = at(ended);
  const said = session.transcript.filter((c) => c.final !== false && c.text).map((c) => ({ at: at(c.at ?? ended), name: c.name, text: c.text }));
  const cues = cuesOf(said, started, end);
  const chapters = (session.m?.chapters ?? []).map(([ms, title]) => [at(ms), title]);
  return [...(cues.length ? [['captions.srt', srtOf(cues)], ['captions.vtt', vttOf(cues)]] : []), ...(chapters.length ? [['chapters.txt', chaptersOf(marksOf(chapters, started, end))]] : [])];
}

// ───────────────────────── input

let eventsBound = false;
let talking = false;

function bindEvents() {
  bindChatWindow();
  bindChatDrop(document, (files) => sendChatFiles(files));
  if (eventsBound) return;
  eventsBound = true;
  root.addEventListener('click', (event) => {
    const command = event.target.closest('[data-command]');
    if (command && !command.disabled) { run(command.dataset.command, { anchor: command }); return; }
    const cbMore = event.target.closest('[data-cb-more]');
    if (cbMore) { controlBarMore(cbMore); return; }
    const menu = event.target.closest('[data-menu]');
    if (menu) { openMenu(menu.dataset.menu, menu); return; }
    const win = event.target.closest('[data-window]');
    if (win && appWindow) {
      if (win.dataset.window === 'minimize') appWindow.minimize().catch(() => {});
      else if (win.dataset.window === 'maximize') appWindow.toggleMaximize().catch(() => {});
      else closeRequested();
      return;
    }
    const start = event.target.closest('[data-start]');
    if (start) { onStartAction(start); return; }
    const act = event.target.closest('[data-act]');
    if (act && !act.disabled) { event.preventDefault(); onAct(act.dataset.act, act); return; }
    const right = event.target.closest('[data-right-tab]');
    if (right) {
      const tab = right.dataset.rightTab;
      updateSettings({ rightTab: tab, showRightPanel: true });
      if (tab === 'chat') session.unread = 0;
      renderRight();
      renderMeetingBar();
      return;
    }
    const bottomTab = event.target.closest('[data-bottom-tab]');
    if (bottomTab) {
      const same = state.settings.bottomTab === bottomTab.dataset.bottomTab && state.settings.showBottomPanel;
      updateSettings({ bottomTab: bottomTab.dataset.bottomTab, showBottomPanel: !same });
      renderBottom();
      return;
    }
    const person = event.target.closest('.person-row[data-person]');
    if (person && !event.target.closest('button')) personMenu(session.people.get(Number(person.dataset.person)), person);
  });
  root.addEventListener('contextmenu', (event) => {
    const person = event.target.closest('.person-row[data-person]');
    if (person) { event.preventDefault(); personMenu(session.people.get(Number(person.dataset.person)), { getBoundingClientRect: () => new DOMRect(event.clientX, event.clientY, 0, 0) }); }
  });
  root.addEventListener('change', (event) => {
    const el = event.target;
    if (el.matches('[data-team-status]')) { session.teamStatus(el.value); return; }
    if (el.matches('[data-chat-to]')) { state.chatTo = el.value; return; }
    if (el.matches('[data-room-option]')) { session.bo('options', { [el.dataset.roomOption]: el.checked }); return; }
    if (el.matches('[data-log-level]')) { state.logFilter.level = el.value; renderBottom(); return; }
    if (el.matches('[data-start-toggle]')) { updateSettings({ showStartPage: el.checked }); return; }
    if (el.matches('[data-start-random]')) { updateSettings({ animationRandom: el.checked }); return; }
    if (el.matches('[data-start-interval]')) { updateSettings({ animationInterval: Number(el.value) }); return; }
    if (el.matches('[data-start-fx]')) { updateSettings({ [el.dataset.startFx]: Number(el.value) || el.value }); return; }
    if (el.matches('[data-start-fx-back]')) updateSettings({ screenTransitionBack: el.checked });
  });
  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el.matches('[data-people-search]')) { state.peopleFilter = el.value; renderLeft(); return; }
    if (el.matches('[data-chat-text]')) { state.chatDraft = el.value; return; }
    if (el.matches('[data-chat-edit-text]')) { state.chatEditText = el.value; return; }
    if (el.matches('[data-team-text]')) { state.teamDraft = el.value; return; }
    if (el.matches('[data-thread-text]')) { state.threadDraft = el.value; return; }
    if (el.matches('[data-team-edit-text]')) { state.teamEditText = el.value; return; }
    if (el.matches('[data-film-seek]')) { session.share?.seek(Number(el.value) / 10); return; }
    if (el.matches('[data-team-search]')) { state.teamFilter = el.value; later('center'); return; }
    if (el.matches('[data-notes]')) { notesChanged(el.value); return; }
    if (el.matches('[data-log-search]')) {
      state.logFilter.text = el.value;
      const list = root.querySelector('[data-log-list]');
      if (list) list.innerHTML = state.logs.filter(app.logVisible).slice(-600).map(logRow).join('');
      return;
    }
    if (el.matches('[data-start-speed]')) {
      el.nextElementSibling.textContent = `${el.value}%`;
      state.settings.motionSpeed = Number(el.value);
      storeSettings(state.settings);
      return;
    }
    if (el.matches('[data-start-bg-clear]')) {
      el.nextElementSibling.textContent = `${el.value}%`;
      state.settings.startBgOpacity = 100 - Number(el.value);
      root.style.setProperty('--start-bg-opacity', String(state.settings.startBgOpacity / 100));
      storeSettings(state.settings);
    }
  });
  root.addEventListener('keydown', (event) => {
    const el = event.target;
    if (event.key !== 'Enter' || event.isComposing) return;
    if (el.matches('[data-chat-text]') && (state.settings.chatEnterSends ? !event.shiftKey : event.ctrlKey)) { event.preventDefault(); sendChatNow(); return; }
    if (el.matches('[data-qa-text]') && (event.ctrlKey || !event.shiftKey)) { event.preventDefault(); onAct('qa-ask'); return; }
    if (el.matches('[data-home-code]')) { event.preventDefault(); onAct('join-code'); return; }
    if (el.matches('[data-team-text]') && (state.settings.chatEnterSends ? !event.shiftKey : event.ctrlKey)) { event.preventDefault(); onAct('team-send'); return; }
    if (el.matches('[data-thread-text]') && (state.settings.chatEnterSends ? !event.shiftKey : event.ctrlKey)) { event.preventDefault(); onAct('thread-send'); return; }
    if (el.matches('[data-team-edit-text]') && !event.shiftKey) { event.preventDefault(); onAct('team-edit-save', { dataset: { value: String(state.teamEditing) } }); return; }
    if (el.matches('[data-server-add]')) { event.preventDefault(); onAct('server-add'); return; }
    if (el.matches('[data-caption-type]')) { event.preventDefault(); session.typeCaption(el.value); el.value = ''; }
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
    const begin = which === 'bottom' ? state.settings.bottomHeight : state.settings.sideWidth;
    pointerDrag(event, {
      cursor: which === 'bottom' ? 'row-resize' : 'col-resize',
      move: (dx, dy) => {
        if (which === 'bottom') {
          const max = Math.round(root.querySelector('#center').clientHeight * BOTTOM_MAX_SHARE);
          state.settings.bottomHeight = Math.max(PANEL_MIN.bottom, Math.min(max, begin - dy));
        } else {
          // One width for both side panels, whichever border is dragged.
          state.settings.sideWidth = Math.max(PANEL_MIN.left, Math.min(PANEL_MAX, begin + (which === 'left' ? dx : -dx)));
        }
        renderShellClasses();
        stage?.size();
      },
      end: () => storeSettings(state.settings),
    });
  });
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('keyup', (event) => {
    if (event.code === 'Space' && talking) { talking = false; session.setAudio(false); }
  }, true);
  addEventListener('blur', () => { if (talking) { talking = false; session.setAudio(false); } });
  document.addEventListener('fullscreenchange', () => { if (!windowed && !document.fullscreenElement && state.fullscreen) { state.fullscreen = false; root.classList.remove('fullscreen'); renderToolbarState(); } });
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.settings.theme === SYSTEM) applyTheme(resolveTheme(SYSTEM, prefersDark())); });
  addEventListener('resize', () => { closeMenu(); stage?.size(); });
  // A film not sent yet would be gone with the page: the browser asks first.
  addEventListener('beforeunload', (event) => { if (!desktop && (clips.rec || clips.film)) { event.preventDefault(); return; } if (!desktop && session.phase !== 'idle') session.leave(); });
  setInterval(() => {
    const clock = root.querySelector('[data-clock]');
    if (clock) clock.textContent = new Date().toLocaleTimeString(getLanguage());
    const el = root.querySelector('[data-elapsed-clock]');
    if (el) el.textContent = elapsed();
    if (session.rec) { const r = root.querySelector('[data-rec-clock]'); if (r) r.lastChild.textContent = t('meeting.youRecord', { time: fmtSeconds(session.recState?.seconds ?? 0) }); }
    if (session.cloud) { const r = root.querySelector('[data-cloud-clock]'); if (r) r.lastChild.textContent = t('meeting.cloudRecord', { time: fmtSeconds(session.cloudState?.seconds ?? 0) }); }
    const b = session.m?.breakout;
    if (b?.open && (b.closingAt || b.minutes) && rightShows('rooms')) renderRight();
  }, 1000);
}

function onKey(event) {
  const ctrl = isMac ? event.metaKey : event.ctrlKey;
  const typing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
  if (event.key === 'Escape') {
    if (closeTop()) { event.preventDefault(); return; }
    if (state.fullscreen) { event.preventDefault(); toggleFullscreen(); }
    return;
  }
  if (document.querySelector('.popup-shield.modal') && !event.target.closest('.web-popup')) return;
  // Push to talk: Space held while muted.
  if (event.code === 'Space' && !typing && !ctrl && session.inMeeting && state.settings.pushToTalk && !session.local.audio && !event.repeat && canTalk()) {
    event.preventDefault();
    talking = true;
    session.setAudio(true);
    return;
  }
  if (event.code === 'Space' && talking) { event.preventDefault(); return; }
  const combo = `${ctrl ? 'Ctrl+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.altKey ? 'Alt+' : ''}${event.key.length === 1 ? event.key.toUpperCase() : event.key}`;
  const altCombo = event.altKey && /^Key[A-Z]$/.test(event.code) ? `${ctrl ? 'Ctrl+' : ''}${event.shiftKey ? 'Shift+' : ''}Alt+${event.code.slice(3)}` : '';
  if (typing && !ctrl && !event.altKey && !/^F\d+$/.test(event.key)) return;
  for (const [id, c] of Object.entries(commands)) {
    if (!c.key) continue;
    const key = c.key.toUpperCase();
    if (key === combo.toUpperCase() || key === altCombo.toUpperCase() || (c.key === 'Ctrl+,' && ctrl && event.key === ',')) {
      event.preventDefault();
      run(id);
      return;
    }
  }
}

/** The window's close button: in a meeting it asks whether to leave (a hidden window would stay in it, seen and heard); else the app goes to the tray or exits as set. */
async function closeRequested() {
  if (session.phase !== 'idle') {
    if (findPopup('close-meeting')) return;
    const choice = await D.choicePopup({ kind: 'close-meeting', title: t('close.title'), message: t('close.message'), glyph: 'leaveCall', closeWhen: () => session.phase === 'idle', choices: [{ id: 'cancel', label: t('action.cancel'), glyph: 'close' }, { id: 'stay', label: t('close.stay'), glyph: 'tray' }, { id: 'leave', label: t('close.leave'), glyph: 'leaveCall', danger: true, primary: true }] });
    if (choice === 'stay') { host('hide_window').catch(() => {}); return; }
    if (choice !== 'leave') return;
    if (session.rec) await session.stopRecording().catch(() => {});
    session.leave();
  }
  if (state.settings.minimizeToTray !== false) host('hide_window').catch(() => {});
  else exitApp();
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

function listenDesktop() {
  listenEvent('tray-command', ({ payload }) => {
    if (payload?.language) { if (payload.language !== state.settings.language) updateSettings({ language: payload.language }); return; }
    if (payload?.link) { const link = parseLink(payload.link); if (link.code && link.register) registerFor({ code: link.code, address: link.address || defaultServer() }); else if (link.code) joinMeeting({ code: link.code, passcode: link.passcode, token: link.token, address: link.address || defaultServer() }); return; }
    if (payload?.command === 'closeWindow') { closeRequested(); return; }
    if (payload?.command && commands[payload.command]) run(payload.command);
  }).catch(() => {});
  listenEvent('prefs-change', ({ payload }) => {
    if (payload?.op === 'update') updateSettings(payload.patch ?? {});
    else if (payload?.op === 'reset') { resetSettings(); D.refreshWindowContents(app, shortcutList()); }
    else if (payload?.op === 'profile') setProfileName(payload.name ?? '');
  }).catch(() => {});
  listenEvent('meet-transfer', ({ payload }) => {
    if (!payload?.id) return;
    if (payload.id.startsWith('clip-')) { clips.onTransfer(payload); return; }
    const entry = payload.id.startsWith('up-') ? [...state.transfers].reverse().find((x) => x.upload && !x.finished && !x.error) : state.transfers.find((x) => x.id === payload.id);
    if (!entry) return;
    entry.done = payload.done;
    if (payload.total) entry.total = payload.total;
    renderTransfers();
  }).catch(() => {});
}

/** The browser's offer to install the web app (Chromium browsers), kept for the Help menu. */
let installPrompt = null;

/** The browser client as an installable app: its worker (sw.js) and the install offer. A narrow
 *  screen (a phone) starts with the side panels closed: the meeting takes the width. */
function setUpWebApp() {
  if (desktop) return;
  if ('serviceWorker' in navigator && globalThis.isSecureContext) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    // A notification was touched while the page is open: it goes there without loading again.
    navigator.serviceWorker.addEventListener('message', ({ data }) => {
      const channel = Number(new URLSearchParams(String(data?.open ?? '').split('?')[1] ?? '').get('team')) || 0;
      if (channel) openChannelLater(channel);
    });
  }
  globalThis.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installPrompt = event; });
  globalThis.addEventListener('appinstalled', () => { installPrompt = null; notify('success', t('notice.installed')); });
  if (globalThis.matchMedia?.('(max-width: 820px)').matches) Object.assign(state.settings, { showLeftPanel: false, showRightPanel: false });
}

export async function boot() {
  randomStartBackground();
  setUpWebApp();
  await loadStore();
  renderShell();
  bindEvents();
  renderAll();
  trackMaximized();
  setSoundSpeaker(state.settings.speaker);
  host('set_language', { language: state.settings.language }).catch(() => {});
  host('frontend_ready').catch(() => {});
  if (desktop) listenDesktop();
  // For the tests and the documents' pictures: run a command, read the state.
  globalThis.__mymeet = { run, state, session, app, docs, clips, onAct, store };
  document.documentElement.classList.add('ready');
  if (!desktop) {
    // The browser is a guest of the server that served the page: connect at once; a code after # joins it.
    session.connect('').catch(() => {});
    // A notification of team chat was opened: that conversation, once team chat is there.
    const channel = Number(new URLSearchParams(location.search).get('team')) || 0;
    if (channel) openChannelLater(channel);
    // The invitation's link: #code?pwd=passcode; #register/code (the registration form); #code?tk=key (one's own link).
    const link = parseLink(location.href);
    if (link.code && link.register) { if (state.showStart) showStartPage(false); registerFor({ code: link.code }); }
    else if (link.code) { if (state.showStart) showStartPage(false); joinMeeting({ code: link.code, passcode: link.passcode, token: link.token, panelistKey: link.panelist }); }
  } else {
    // Started with a meeting's link (an invitation opened from a mail): that meeting's join dialog.
    const link = globalThis.__MYMEET_LINK__ ? parseLink(globalThis.__MYMEET_LINK__) : null;
    if (link?.code && link.register) { if (state.showStart) showStartPage(false); registerFor({ code: link.code, address: link.address || defaultServer() }); }
    else if (link?.code) { if (state.showStart) showStartPage(false); joinMeeting({ code: link.code, passcode: link.passcode, token: link.token, panelistKey: link.panelist, address: link.address || defaultServer() }); }
    else if (store().lastServer) session.connect(store().lastServer).catch(() => {});
  }
  if (windowed && state.showStart && state.settings.showWelcome && !globalThis.__MYMEET_NO_WELCOME__) openWelcome();
}

/** Opens a team conversation as soon as team chat knows it (a notification was touched). */
function openChannelLater(channel) {
  if (state.showStart) showStartPage(false);
  const off = app.onSession('team', () => { if (session.team?.channels.has(channel)) { off(); teamOpen(channel); } });
  if (session.team?.channels.has(channel)) { off(); teamOpen(channel); }
}

/** Someone came by the link into the waiting room: the hosts are asked at once (let in, turn away, or see
 *  everyone waiting). One question at a time; more people waiting meanwhile are in the People panel. */
let admitAsking = false;
async function askAdmit(person) {
  if (admitAsking || !(session.me?.role === 'host' || session.me?.role === 'cohost') || !person?.id) return;
  // An attendee waiting for a practice session to end comes in when the webinar starts.
  if (session.m?.settings?.practice && person.role === 'viewer') return;
  admitAsking = true;
  try {
    const choice = await D.choicePopup({
      kind: 'admit-ask', title: t('admit.title'), message: t('admit.message', { name: person.name ?? '' }), glyph: 'waitingRoom', timeout: 120000,
      closeWhen: () => !session.people.get(person.id)?.waiting || session.phase !== 'in',
      choices: [{ id: 'list', label: t('admit.seeAll'), glyph: 'users' }, { id: 'deny', label: t('host.deny'), glyph: 'reject', danger: true }, { id: 'admit', label: t('host.admit'), glyph: 'admit', primary: true }],
    });
    const still = session.people.get(person.id)?.waiting;
    if (choice === 'admit' && still) session.hostAction('admit', { id: person.id });
    else if (choice === 'deny' && still) session.hostAction('deny', { id: person.id });
    else if (choice === 'list' && !state.settings.showLeftPanel) updateSettings({ showLeftPanel: true });
  } finally { admitAsking = false; }
  // Someone else came while the question was open: ask about the next one.
  const next = [...session.people.values()].find((p) => p.waiting);
  if (next && session.phase === 'in') askAdmit(next);
}

/** The start page's tutorial offer: the tutorial or the guide, in their windows. */
async function openWelcome() {
  if (!state.showStart) return;
  const choice = await D.welcomePopup(app);
  if (choice === 'tutorial') run('tutorial');
  else if (choice === 'guide') run('guide');
}
