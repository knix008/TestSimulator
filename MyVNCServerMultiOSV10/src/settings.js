// The window's own preferences (language, theme, panels, start page, effects), kept in localStorage.
// The server's settings live in the server (config.json) and are edited on the main pages.
import { normalizeCustom } from './themes.js';

export const STORAGE_KEY = 'myvncserver.settings.v1';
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
export const PREVIEW_RATES = [0, 1, 2, 5, 10];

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
    backgroundOpacity: 18,
    showStartPage: true,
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
    bottomHeight: 200,
    sideWidth: 300,
    page: 'dashboard',
    bottomTab: 'log',
    previewSeconds: 2,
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
  s.fontSize = clamp(s.fontSize, FONT_SIZE.min, FONT_SIZE.max, base.fontSize);
  if (!['animated', 'none'].includes(s.backgroundKind)) s.backgroundKind = base.backgroundKind;
  if (!ANIMATIONS.includes(s.animation)) s.animation = base.animation;
  s.motionSpeed = clamp(s.motionSpeed, MOTION_SPEED.min, MOTION_SPEED.max, base.motionSpeed);
  if (!ANIMATION_INTERVALS.includes(Number(s.animationInterval))) s.animationInterval = base.animationInterval;
  s.backgroundOpacity = clamp(s.backgroundOpacity, 0, 60, base.backgroundOpacity);
  s.startCardOpacity = clamp(s.startCardOpacity, 30, 100, base.startCardOpacity);
  s.bottomHeight = clamp(s.bottomHeight, PANEL_MIN.bottom, 900, base.bottomHeight);
  s.sideWidth = clamp(s.sideWidth, PANEL_MIN.left, PANEL_MAX, base.sideWidth);
  if (!PREVIEW_RATES.includes(Number(s.previewSeconds))) s.previewSeconds = base.previewSeconds;
  if (!s.popupTransitionKinds || typeof s.popupTransitionKinds !== 'object') s.popupTransitionKinds = {};
  return s;
}

const browserLanguage = () => (/^ko/i.test(globalThis.navigator?.language ?? 'ko') ? 'ko' : 'en');

export function loadSettings(storage = globalThis.localStorage) {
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
