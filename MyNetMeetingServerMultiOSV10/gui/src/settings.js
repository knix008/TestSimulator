// The window's own preferences (language, theme, panels, start page, effects), kept in localStorage.
// The server's settings live in the server (server.json in its data folder) and are edited on the main pages.
import { normalizeCustom } from './themes.js';
import { normalizeDashLayout } from './ui/dashlayout.js';

export const STORAGE_KEY = 'mynetmeetingserver.settings.v1';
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
/** How often the window asks the server how it stands (seconds). */
export const REFRESH_RATES = [1, 2, 5, 10];
export const BOTTOM_TABS = ['log', 'connections'];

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
    popupTransition: 'dive',
    popupTransitionMs: 380,
    popupTransitionEase: 'snappy',
    popupTransitionDepth: 'normal',
    popupTransitionKinds: {},
    showLeftPanel: true,
    showRightPanel: true,
    showBottomPanel: true,
    showStatusBar: true,
    bottomHeight: 200,
    sideWidth: 300,
    page: 'dashboard',
    /** The dashboard's cards: their order and the sizes the user gave them (ui/dashlayout.js). */
    dashLayout: { order: [], size: {} },
    bottomTab: 'log',
    refreshSeconds: 2,
    /** Ask before ending a meeting, removing someone or stopping the server while people are in meetings. */
    confirmDisconnect: true,
    minimizeToTray: true,
    statusClock: true,
  };
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

export function normalizeSettings(raw = {}, language) {
  const base = defaultSettings(raw?.language === 'en' || raw?.language === 'ko' ? raw.language : language === 'en' ? 'en' : 'ko');
  const s = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.language = s.language === 'en' ? 'en' : 'ko';
  s.customTheme = normalizeCustom(s.customTheme);
  s.dashLayout = normalizeDashLayout(s.dashLayout);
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
  if (!REFRESH_RATES.includes(Number(s.refreshSeconds))) s.refreshSeconds = base.refreshSeconds;
  delete s.previewSeconds;
  if (!BOTTOM_TABS.includes(s.bottomTab)) s.bottomTab = base.bottomTab;
  if (!s.popupTransitionKinds || typeof s.popupTransitionKinds !== 'object') s.popupTransitionKinds = {};
  return s;
}

const browserLanguage = () => (/^ko/i.test(globalThis.navigator?.language ?? 'ko') ? 'ko' : 'en');

/** Where the token of the last installer language applied is kept (applyInstallLanguage). */
export const INSTALL_KEY = `${STORAGE_KEY}.install`;

/**
 * The first start after installing: the language chosen in the installer (Korean or English) becomes
 * the program's, also when earlier settings are kept. The desktop app hands it over once with a
 * token (window.__MYMEET_INSTALL__); a reload of the same page does not apply it again, so the user's
 * later choice counts.
 */
export function applyInstallLanguage(storage = globalThis.localStorage, handed = globalThis.__MYMEET_INSTALL__) {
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

/** The desktop app keeps the settings in a file too: the page's storage reaches the disk seconds later. */
let keeper = null;
export const keepSettingsWith = (fn) => { keeper = fn; };

export function storeSettings(settings, storage = globalThis.localStorage) {
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  keeper?.(settings);
}
