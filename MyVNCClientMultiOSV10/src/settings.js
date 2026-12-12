// The window's own preferences (language, theme, panels, start page, effects, how screens are shown)
// and the options new connections start with, kept in localStorage. The address book lives in the
// app's data folder (desktop) or in localStorage too (browser).
import { normalizeCustom } from './themes.js';

export const STORAGE_KEY = 'myvncclient.settings.v1';
export const FONT_SIZE = { min: 10, max: 20 };
export const PANEL_MIN = { left: 300, right: 300, bottom: 110 };
export const PANEL_MAX = 600;
export const BOTTOM_MAX_SHARE = 0.6;
export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const MOTION_SPEED = { min: 0, max: 100, def: 33, full: 3 };
export const motionFactor = (percent) => (Math.min(MOTION_SPEED.max, Math.max(MOTION_SPEED.min, Number(percent) || 0)) / 100) * MOTION_SPEED.full;
/** The moving backgrounds this app uses (ui/background.js draws them). */
export const ANIMATIONS = ['circuit', 'dataflow', 'deployment', 'layers', 'blueprint', 'shapes', 'coderain', 'editor', 'timing', 'gitgraph', 'tree', 'components',
  'network', 'tiles', 'radar', 'windows', 'waves', 'stars'];
/** How a remote screen fits the window: the whole screen in the window, pixel for pixel, or a zoom. */
export const SCALE_MODES = ['fit', 'actual', 'zoom'];
export const ZOOM_STEPS = [25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 300, 400];
/** The pointer drawn over the remote screen when the server sends no shape (or shapes are off). */
export const LOCAL_CURSORS = ['dot', 'arrow', 'crosshair', 'none'];
export const RECONNECT_SECONDS = [0, 3, 5, 10, 30];
export const ENCODING_NAMES = ['Tight', 'ZRLE', 'TRLE', 'Hextile', 'Zlib', 'CoRRE', 'RRE', 'Raw'];
export const ENCRYPTION_MODES = ['prefer', 'always', 'server', 'preferOff'];
export const COLOR_LEVELS = ['full', 'medium', 'low', 'palette'];
export const DEFAULT_PORT = 5900;
/** A new connection goes to this computer unless another address is given (a server here for testing). */
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_LISTEN_PORT = 5500;

/** A connection's options as the engine takes them (core/src/options.rs). */
export function defaultOptions() {
  return {
    host: '',
    port: DEFAULT_PORT,
    username: '',
    password: '',
    shared: true,
    viewOnly: false,
    encryption: 'prefer',
    encodings: [...ENCODING_NAMES],
    jpeg: true,
    quality: 8,
    compress: 6,
    autoQuality: false,
    color: 'full',
    cursorShape: true,
    clipboard: true,
    continuous: true,
    rawKeyboard: true,
    remoteResize: false,
    repeater: '',
    repeaterId: '',
    timeout: 15,
  };
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

export function normalizeOptions(raw = {}) {
  const base = defaultOptions();
  const o = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  o.host = String(o.host ?? '').trim();
  o.port = clamp(o.port, 1, 65535, base.port);
  o.username = String(o.username ?? '');
  o.password = String(o.password ?? '');
  for (const k of ['shared', 'viewOnly', 'jpeg', 'autoQuality', 'cursorShape', 'clipboard', 'continuous', 'rawKeyboard', 'remoteResize']) o[k] = Boolean(o[k]);
  if (!ENCRYPTION_MODES.includes(o.encryption)) o.encryption = base.encryption;
  o.encodings = Array.isArray(o.encodings) ? o.encodings.filter((e, i, list) => ENCODING_NAMES.includes(e) && list.indexOf(e) === i) : base.encodings;
  o.quality = clamp(o.quality, 0, 9, base.quality);
  o.compress = clamp(o.compress, 0, 9, base.compress);
  if (!COLOR_LEVELS.includes(o.color)) o.color = base.color;
  o.repeater = String(o.repeater ?? '').trim();
  o.repeaterId = String(o.repeaterId ?? '').trim();
  o.timeout = clamp(o.timeout, 3, 120, base.timeout);
  return o;
}

/** How one screen is shown (kept per address book entry, `view`). */
export function defaultView() {
  return { scale: 'fit', zoom: 100, smooth: true, localCursor: 'dot', swapButtons: false, emulate3: false };
}

export function normalizeView(raw = {}) {
  const base = defaultView();
  const v = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  if (!SCALE_MODES.includes(v.scale)) v.scale = base.scale;
  v.zoom = clamp(v.zoom, ZOOM_STEPS[0], ZOOM_STEPS[ZOOM_STEPS.length - 1], base.zoom);
  v.smooth = Boolean(v.smooth);
  v.swapButtons = Boolean(v.swapButtons);
  v.emulate3 = Boolean(v.emulate3);
  if (!LOCAL_CURSORS.includes(v.localCursor)) v.localCursor = base.localCursor;
  return v;
}

export function defaultSettings(language = 'ko') {
  return {
    language,
    theme: 'light',
    customTheme: normalizeCustom(null),
    fontSize: 13,
    backgroundKind: 'animated',
    animation: 'circuit',
    motionSpeed: MOTION_SPEED.def,
    animationRandom: true,
    animationInterval: 30,
    startBgOpacity: 100,
    showStartPage: true,
    /** The tutorial offer over the start page when the program opens (dialogs.js welcomePopup). */
    showWelcome: true,
    startLayout: null,
    startCardOpacity: 80,
    screenTransition: 'flip',
    screenTransitionMs: 650,
    screenTransitionEase: 'smooth',
    screenTransitionDepth: 'normal',
    screenTransitionBack: true,
    popupTransition: 'zoom',
    popupTransitionMs: 380,
    popupTransitionEase: 'snappy',
    popupTransitionDepth: 'normal',
    popupTransitionKinds: {},
    showLeftPanel: true,
    showRightPanel: true,
    showBottomPanel: true,
    showStatusBar: true,
    bottomHeight: 180,
    sideWidth: 300,
    bottomTab: 'log',
    bookView: 'list',
    bookSort: 'name',
    statusClock: true,
    // Sessions
    confirmClose: true,
    reconnectSeconds: 5,
    autoClipboard: true,
    fullscreenBar: true,
    grabKeys: true,
    view: defaultView(),
    defaults: { ...defaultOptions(), host: DEFAULT_HOST },
    // Listening
    listenPort: DEFAULT_LISTEN_PORT,
    listenAtStart: false,
    recent: [],
  };
}

export function normalizeSettings(raw = {}, language) {
  const base = defaultSettings(raw?.language === 'en' || raw?.language === 'ko' ? raw.language : language === 'en' ? 'en' : 'ko');
  const s = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.language = s.language === 'en' ? 'en' : 'ko';
  s.customTheme = normalizeCustom(s.customTheme);
  s.fontSize = clamp(s.fontSize, FONT_SIZE.min, FONT_SIZE.max, base.fontSize);
  if (!['animated', 'image', 'none'].includes(s.backgroundKind)) s.backgroundKind = base.backgroundKind;
  if (!ANIMATIONS.includes(s.animation)) s.animation = base.animation;
  s.motionSpeed = clamp(s.motionSpeed, MOTION_SPEED.min, MOTION_SPEED.max, base.motionSpeed);
  if (!ANIMATION_INTERVALS.includes(Number(s.animationInterval))) s.animationInterval = base.animationInterval;
  s.startBgOpacity = clamp(s.startBgOpacity, 10, 100, base.startBgOpacity);
  delete s.backgroundOpacity;
  s.startCardOpacity = clamp(s.startCardOpacity, 30, 100, base.startCardOpacity);
  s.bottomHeight = clamp(s.bottomHeight, PANEL_MIN.bottom, 900, base.bottomHeight);
  s.sideWidth = clamp(s.sideWidth, PANEL_MIN.left, PANEL_MAX, base.sideWidth);
  if (!s.popupTransitionKinds || typeof s.popupTransitionKinds !== 'object') s.popupTransitionKinds = {};
  if (!['log', 'chat', 'transfers'].includes(s.bottomTab)) s.bottomTab = base.bottomTab;
  if (!['list', 'tiles'].includes(s.bookView)) s.bookView = base.bookView;
  if (!['name', 'recent', 'group'].includes(s.bookSort)) s.bookSort = base.bookSort;
  if (!RECONNECT_SECONDS.includes(Number(s.reconnectSeconds))) s.reconnectSeconds = base.reconnectSeconds;
  s.view = normalizeView(s.view);
  s.defaults = { ...normalizeOptions(s.defaults), host: DEFAULT_HOST, port: DEFAULT_PORT, username: '', password: '', repeater: '', repeaterId: '' };
  s.listenPort = clamp(s.listenPort, 1, 65535, base.listenPort);
  s.recent = Array.isArray(s.recent) ? s.recent.filter((r) => typeof r === 'string' && r.trim()).slice(0, 12) : [];
  return s;
}

const browserLanguage = () => (/^ko/i.test(globalThis.navigator?.language ?? 'ko') ? 'ko' : 'en');

/** Where the token of the last installer language applied is kept (applyInstallLanguage). */
export const INSTALL_KEY = `${STORAGE_KEY}.install`;

/**
 * The first start after installing: the language chosen in the installer (Korean or English) becomes
 * the program's, also when earlier settings are kept. The desktop app hands it over once with a
 * token (window.__MYVNC_INSTALL__); a reload of the same page does not apply it again, so the user's
 * later choice counts.
 */
export function applyInstallLanguage(storage = globalThis.localStorage, handed = globalThis.__MYVNC_INSTALL__) {
  const language = handed?.language;
  if (!storage || (language !== 'ko' && language !== 'en')) return false;
  try {
    const token = String(handed.token ?? '');
    if (token && storage.getItem(INSTALL_KEY) === token) return false;
    let saved = {};
    try { saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}') ?? {}; } catch { /* unreadable: start over */ }
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...saved, language }));
    if (token) storage.setItem(INSTALL_KEY, token);
    return true;
  } catch {
    return false;
  }
}

export function loadSettings(storage = globalThis.localStorage) {
  applyInstallLanguage(storage);
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return normalizeSettings(raw ? JSON.parse(raw) : { language: browserLanguage() }, browserLanguage());
  } catch {
    return defaultSettings(browserLanguage());
  }
}

export function storeSettings(settings, storage = globalThis.localStorage) {
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* private mode */ }
}

/**
 * "host", "host:1" (display 1 = 5901), "host::5901", "[v6]:1", "vnc://host:port" → { host, port }; null when empty.
 * The same rules as the engine's parse_address (core/src/options.rs); the browser edition also takes
 * "ws://…" and "wss://…" addresses as they are.
 */
export function parseAddress(text, defaultPort = DEFAULT_PORT) {
  let t = String(text ?? '').trim();
  if (/^wss?:\/\//i.test(t)) return { host: t, port: 0, url: t };
  t = t.replace(/^vnc:\/\//i, '').replace(/\/+$/, '');
  if (!t) return null;
  const display = (p) => {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 100) return 5900 + n;
    return n <= 65535 ? n : null;
  };
  if (t.startsWith('[')) {
    const end = t.indexOf(']');
    if (end < 0) return null;
    const host = t.slice(1, end);
    const after = t.slice(end + 1);
    if (!after) return { host, port: defaultPort };
    if (after.startsWith('::')) { const port = Number(after.slice(2)); return port > 0 && port < 65536 ? { host, port } : null; }
    if (after.startsWith(':')) { const port = display(after.slice(1)); return port ? { host, port } : null; }
    return null;
  }
  const colons = (t.match(/:/g) ?? []).length;
  // A whole IPv6 address ("fe80::1") is not host::port.
  if (colons > 1 && isIpv6(t)) return { host: t, port: defaultPort };
  if (t.includes('::')) {
    const [host, p] = t.split('::');
    const port = Number(p);
    return host && /^\d+$/.test(p) && port > 0 && port < 65536 ? { host, port } : null;
  }
  if (colons > 1) return { host: t, port: defaultPort };
  if (colons === 1) {
    const [host, p] = t.split(':');
    const port = display(p);
    return host && port ? { host, port } : null;
  }
  return { host: t, port: defaultPort };
}

function isIpv6(text) {
  if (!/^[0-9a-f:.]+$/i.test(text)) return false;
  try { new URL(`http://[${text}]/`); return true; } catch { return false; }
}

/** "host", "host::5901" (or "host:1" style when it is a display) — how an address is written back. */
export function formatAddress(host, port) {
  const h = host.includes(':') && !host.startsWith('[') && !/^wss?:/i.test(host) ? `[${host}]` : host;
  if (/^wss?:/i.test(host)) return host;
  if (port === DEFAULT_PORT) return h;
  if (port > DEFAULT_PORT && port < DEFAULT_PORT + 100) return `${h}:${port - DEFAULT_PORT}`;
  return `${h}::${port}`;
}
