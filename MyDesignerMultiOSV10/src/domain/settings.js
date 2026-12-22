// Preferences: one object in localStorage ("mydesigner.settings"), always read through normalizeSettings
// so a missing, old or broken value falls back to its default.
import { THEME_IDS, normalizeCustom } from '../themes.js';
import { BRUSHES } from '../design/brushes.js';
import { AI_DEFAULTS, normalizeAi } from './ai.js';
import { normalizeToolProps } from './toolprops.js';

export const STORAGE_KEY = 'mydesigner.settings';

export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const ANIMATIONS = [
  'palette', 'brushes', 'letters', 'swatches', 'wireframe', 'penTool', 'handles', 'guides', 'gradients', 'memphis',
  'stamps', 'mosaic', 'spray', 'ink', 'photos', 'kaleidoscope', 'halftone', 'highlighter', 'cmyk', 'planes',
  'icons', 'charts', 'wheel', 'layers',
];
/** Units shown for page sizes. */
export const UNITS = ['px', 'mm', 'cm', 'in', 'pt'];
// Most used first: the pages, then what goes on them.
// (No separate Elements tab: the Tools tab holds the whole library — shapes to charts — under the tools.)
export const LEFT_TABS = ['tools', 'text', 'templates', 'uploads', 'draw', 'background', 'layers', 'brand'];
/**
 * Side panel widths (px). The left panel opens at its narrowest (240 beside its 50 px tab rail, 290 in
 * all); the right panel is never narrower than that whole left panel (rail included).
 */
// The right panel's narrowest is the left panel's narrowest with its rail (50 + 240): the two match.
export const PANEL_WIDTH = { left: 240, min: 240, max: 560, rail: 50, rightMin: 290, right: 290 };
export const RIGHT_TABS = ['props', 'animate', 'design'];
// The screen change between the start page and the editor (ui/transition.js plays them).
export const TRANSITIONS = ['flip', 'flipUp', 'cube', 'cubeUp', 'carousel', 'door', 'swing', 'page', 'fold', 'zoom', 'tilt', 'spin', 'slide', 'rise', 'drop', 'iris', 'wipe', 'twist', 'blur', 'random', 'none'];
export const TRANSITION_EASES = ['smooth', 'soft', 'snappy', 'spring', 'linear'];
export const TRANSITION_DEPTHS = ['near', 'normal', 'far'];
export const EXPORT_FORMATS = ['png', 'jpg', 'webp', 'pdf', 'pptx', 'svg', 'html', 'webm', 'gif', 'mdsn', 'json'];

export const DEFAULTS = Object.freeze({
  language: 'ko',
  theme: 'light',
  customTheme: null,
  // The AI assistant: the service in use and each service's address, key and model (domain/ai.js).
  ai: AI_DEFAULTS,
  // UI font
  fontFamily: '',
  fontSize: 13,
  fontWeight: 400,
  fontStyle: 'normal',
  // new designs
  preset: 'instagramPost',
  unit: 'px',
  author: '',
  defaultFont: '',
  autosaveMinutes: 0,
  restoreSession: true,
  spellcheck: true,
  // editing
  snap: true,
  keepTool: false,
  nudge: 1,
  nudgeBig: 10,
  showRulers: false,
  showGrid: false,
  showMargins: false,
  showBleed: false,
  gridSize: 20,
  penSize: 6,
  penColor: '#1f2430',
  brush: 'pen',
  // What each tool makes its elements with, where it differs from the defaults (domain/toolprops.js).
  toolProps: {},
  // export
  exportFormat: 'png',
  exportScale: 1,
  exportQuality: 92,
  exportTransparent: false,
  // view
  showStatusBar: true,
  leftOpen: true,
  rightOpen: true,
  leftTab: 'tools',
  // Categories of the library that are folded (their keys, e.g. 'shape:arrows', 'emoji:food').
  libFolded: [],
  rightTab: 'props',
  leftWidth: PANEL_WIDTH.left,
  rightWidth: PANEL_WIDTH.right,
  bottomOpen: true,
  bottomTab: 'pages',
  bottomHeight: 172,
  // slide show
  presentNotes: false,
  presentLoop: false,
  // tutorial: lessons finished, and whether it was offered at the first start
  tutorialDone: [],
  tutorialAtStart: true,
  // start page
  showStartPage: true,
  startShowRecent: true,
  startShowBackground: true,
  startRecentCount: 12,
  // How much the moving background shows, in percent (the cards keep their own look).
  startBgOpacity: 100,
  startLayout: null,
  transition: 'flip',
  transitionMs: 650,
  transitionEase: 'smooth',
  transitionDepth: 'normal',
  transitionBack: true,
  startShowTransition: true,
  backgroundKind: 'animated',
  animation: 'palette',
  // 0-100 %; 100 % is the fastest the background moves (three times its natural pace).
  animationSpeed: 35,
  speedScale: 100,
  animationRandom: false,
  animationInterval: 0,
  // the user's guide window
  guideLanguage: '',
  guideSize: 100,
});

const number = (value, fallback, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const text = (value, fallback) => (typeof value === 'string' ? value : fallback);

export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULTS;
  const color = (value, fallback) => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback);
  return {
    language: oneOf(r.language, ['ko', 'en'], d.language),
    theme: oneOf(r.theme, THEME_IDS, d.theme),
    customTheme: r.customTheme ? normalizeCustom(r.customTheme) : null,
    ai: normalizeAi(r.ai),
    fontFamily: text(r.fontFamily, d.fontFamily),
    fontSize: number(r.fontSize, d.fontSize, 10, 20),
    fontWeight: number(r.fontWeight, d.fontWeight, 100, 900),
    fontStyle: oneOf(r.fontStyle, ['normal', 'italic'], d.fontStyle),
    preset: text(r.preset, d.preset),
    unit: oneOf(r.unit, UNITS, d.unit),
    author: text(r.author, d.author),
    defaultFont: text(r.defaultFont, d.defaultFont),
    autosaveMinutes: number(r.autosaveMinutes, d.autosaveMinutes, 0, 60),
    restoreSession: bool(r.restoreSession, d.restoreSession),
    spellcheck: bool(r.spellcheck, d.spellcheck),
    snap: bool(r.snap, d.snap),
    keepTool: bool(r.keepTool, d.keepTool),
    nudge: number(r.nudge, d.nudge, 0.1, 50),
    nudgeBig: number(r.nudgeBig, d.nudgeBig, 1, 200),
    showRulers: bool(r.showRulers, d.showRulers),
    showGrid: bool(r.showGrid, d.showGrid),
    showMargins: bool(r.showMargins, d.showMargins),
    showBleed: bool(r.showBleed, d.showBleed),
    gridSize: number(r.gridSize, d.gridSize, 4, 200),
    penSize: number(r.penSize, d.penSize, 1, 120),
    penColor: color(r.penColor, d.penColor),
    brush: oneOf(r.brush, BRUSHES, d.brush),
    toolProps: normalizeToolProps(r.toolProps),
    exportFormat: oneOf(r.exportFormat, EXPORT_FORMATS, d.exportFormat),
    exportScale: number(r.exportScale, d.exportScale, 0.25, 4),
    exportQuality: number(r.exportQuality, d.exportQuality, 30, 100),
    exportTransparent: bool(r.exportTransparent, d.exportTransparent),
    showStatusBar: bool(r.showStatusBar, d.showStatusBar),
    leftOpen: bool(r.leftOpen, d.leftOpen),
    rightOpen: bool(r.rightOpen, d.rightOpen),
    leftTab: oneOf(r.leftTab, LEFT_TABS, d.leftTab),
    libFolded: Array.isArray(r.libFolded) ? [...new Set(r.libFolded.filter((k) => typeof k === 'string' && k.length < 80))].slice(0, 200) : [...d.libFolded],
    rightTab: oneOf(r.rightTab, RIGHT_TABS, d.rightTab),
    leftWidth: number(r.leftWidth, d.leftWidth, PANEL_WIDTH.min, PANEL_WIDTH.max),
    rightWidth: number(r.rightWidth, d.rightWidth, PANEL_WIDTH.rightMin, PANEL_WIDTH.max),
    bottomOpen: bool(r.bottomOpen, d.bottomOpen),
    bottomTab: ['pages', 'notes', 'history', 'comments'].includes(r.bottomTab) ? r.bottomTab : d.bottomTab,
    // 132 was the old default (no head row): it becomes the new one.
    bottomHeight: r.bottomHeight === 132 ? d.bottomHeight : number(r.bottomHeight, d.bottomHeight, 130, 360),
    presentNotes: bool(r.presentNotes, d.presentNotes),
    presentLoop: bool(r.presentLoop, d.presentLoop),
    tutorialDone: Array.isArray(r.tutorialDone) ? r.tutorialDone.filter((x) => typeof x === 'string').slice(0, 50) : [],
    tutorialAtStart: bool(r.tutorialAtStart, d.tutorialAtStart),
    showStartPage: bool(r.showStartPage, d.showStartPage),
    startShowRecent: bool(r.startShowRecent, d.startShowRecent),
    startShowBackground: bool(r.startShowBackground, d.startShowBackground),
    startRecentCount: number(r.startRecentCount, d.startRecentCount, 3, 30),
    startBgOpacity: number(r.startBgOpacity, d.startBgOpacity, 10, 100),
    startLayout: r.startLayout && typeof r.startLayout === 'object' ? r.startLayout : null,
    transition: oneOf(r.transition, TRANSITIONS, d.transition),
    transitionMs: number(r.transitionMs, d.transitionMs, 200, 2000),
    transitionEase: oneOf(r.transitionEase, TRANSITION_EASES, d.transitionEase),
    transitionDepth: oneOf(r.transitionDepth, TRANSITION_DEPTHS, d.transitionDepth),
    transitionBack: bool(r.transitionBack, d.transitionBack),
    startShowTransition: bool(r.startShowTransition, d.startShowTransition),
    backgroundKind: oneOf(r.backgroundKind, ['animated', 'still'], d.backgroundKind),
    animation: oneOf(r.animation, ANIMATIONS, d.animation),
    // Settings saved before the scale ended at 100 % held 0-300 %: a third of that is the same pace.
    animationSpeed: r.speedScale === 100 ? number(r.animationSpeed, d.animationSpeed, 0, 100) : number(r.animationSpeed === undefined ? d.animationSpeed : Math.round(Number(r.animationSpeed) / 3), d.animationSpeed, 0, 100),
    speedScale: 100,
    animationRandom: bool(r.animationRandom, d.animationRandom),
    animationInterval: oneOf(Number(r.animationInterval), ANIMATION_INTERVALS, d.animationInterval),
    guideLanguage: oneOf(r.guideLanguage, ['', 'ko', 'en'], d.guideLanguage),
    guideSize: number(r.guideSize, d.guideSize, 50, 250),
  };
}

export function loadSettings(storage) {
  try {
    return normalizeSettings(JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return normalizeSettings(null);
  }
}

export function storeSettings(storage, settings) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(normalizeSettings(settings)));
  } catch { /* storage full or blocked: settings live for this run */ }
}

/** First start after the installer: preferences back to their defaults (the token is used once). */
export function resetForNewInstall(storage, token) {
  if (!token || !storage) return;
  const key = 'mydesigner.installToken';
  if (storage.getItem(key) === String(token)) return;
  storage.removeItem(STORAGE_KEY);
  storage.setItem(key, String(token));
}

/** The language chosen in the installer becomes the UI language. */
export function applyInstallLanguage(storage, language) {
  if (!language || !storage) return;
  const settings = loadSettings(storage);
  storeSettings(storage, { ...settings, language });
}

// ───────────────────────── recent files (desktop paths, browser names)

const RECENT_KEY = 'mydesigner.recent';
export const MAX_RECENT = 30;

export function loadRecent(storage) {
  try {
    const list = JSON.parse(storage?.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((item) => item && typeof item.path === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

export function storeRecent(storage, list) {
  try { storage?.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT))); } catch { /* ignore */ }
}

/** The list with `item` first (same path once). */
export const withRecent = (list, item) => [item, ...list.filter((other) => other.path !== item.path)].slice(0, MAX_RECENT);
