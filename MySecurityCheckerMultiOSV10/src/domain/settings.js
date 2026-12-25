// Preferences: one object in localStorage ("mysecuritychecker.settings"), always read through normalizeSettings
// so a missing, old or broken value falls back to its default.
import { THEME_IDS, normalizeCustom } from '../themes.js';

export const STORAGE_KEY = 'mysecuritychecker.settings';

export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const ANIMATIONS = [
  'aurora', 'waves', 'particles', 'constellation', 'bubbles', 'gridflow', 'flowchart', 'starfield', 'rain', 'snow',
  'fireflies', 'ripples', 'coderain', 'hexagons', 'orbits', 'lava', 'spiral', 'confetti', 'nodes', 'ribbons',
  'bezier', 'shapes', 'mesh', 'selection',
];
/** The 3D transitions between the start page and the editor (ui/transition.js). */
// The screen change between the start page and the editor (ui/transition.js plays them).
export const TRANSITIONS = ['flip', 'flipUp', 'cube', 'cubeUp', 'carousel', 'door', 'swing', 'page', 'fold', 'zoom', 'tilt', 'spin', 'slide', 'random', 'none'];
export const TRANSITION_EASES = ['smooth', 'soft', 'snappy', 'spring', 'linear'];
export const TRANSITION_DEPTHS = ['near', 'normal', 'far'];
export const MODULES = ['dashboard', 'results', 'compliance', 'assets', 'rules', 'data', 'trend'];
export const RIGHT_TABS = ['details', 'ai'];
export const BOTTOM_TABS = ['progress', 'history', 'log'];
export const GROUPINGS = ['none', 'severity', 'rule', 'place'];
export const SHOWN = ['open', 'all', 'closed'];

/** Both side panels: the smallest width of what they show, without the bar and the buttons at the edge. The program starts with it. */
export const PANEL_MIN = 200;
export const PANEL_MAX = 600;

export const DEFAULTS = Object.freeze({
  language: 'ko',
  theme: 'light',
  customTheme: null,
  // UI font
  fontFamily: '',
  fontSize: 13,
  fontWeight: 400,
  fontStyle: 'normal',
  // window
  module: 'dashboard',
  showStatusBar: true,
  leftOpen: true,
  leftWidth: PANEL_MIN,
  rightOpen: true,
  rightWidth: PANEL_MIN,
  rightTab: 'details',
  bottomOpen: true,
  bottomHeight: 170,
  bottomTab: 'progress',
  closeToTray: false,
  // the findings
  shown: 'open',
  grouping: 'none',
  sort: 'severity',
  ascending: false,
  density: 'normal',
  standardsWidth: 300,
  // each list's column widths and order, once the user changed them; where the heads stand
  lists: {},
  headAlign: 'center',
  confirmDelete: true,
  // reports: the last choices
  reportFormat: 'html',
  reportStandards: [],
  // start page
  showStartPage: true,
  // the window over the start page that offers the tutorial, at every start
  showTutorial: true,
  startShowState: true,
  startShowBackground: true,
  startCardOpacity: 82,
  startLayout: null,
  transition: 'flip',
  transitionMs: 650,
  transitionEase: 'smooth',
  transitionDepth: 'normal',
  transitionBack: true,
  startShowTransition: true,
  backgroundKind: 'animated',
  animation: 'aurora',
  animationSpeed: 100,
  animationRandom: false,
  animationInterval: 0,
  // the user's guide window
  guideLanguage: '',
  guideSize: 100,
  revision: 1,
});

const number = (value, fallback, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const text = (value, fallback) => (typeof value === 'string' ? value : fallback);

export const LISTS = ['findings', 'assets', 'rules', 'history', 'targets', 'standards', 'data', 'defects', 'stored', 'points', 'followed'];
export const COLUMN_MIN = 36;
const COLUMN_MAX = 1600;
const word = (x) => typeof x === 'string' && /^[a-z]{1,20}$/.test(x);
function normalizeLists(raw) {
  const out = {};
  for (const id of LISTS) {
    const r = raw?.[id];
    if (!r || typeof r !== 'object') continue;
    const widths = Object.fromEntries(Object.entries(r.widths ?? {}).filter(([k, v]) => word(k) && Number.isFinite(v)).slice(0, 20).map(([k, v]) => [k, number(v, COLUMN_MIN, COLUMN_MIN, COLUMN_MAX)]));
    out[id] = { widths, ...(word(r.sort) ? { sort: r.sort, down: r.down === true } : {}) };
  }
  return out;
}

export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULTS;
  return {
    language: oneOf(r.language, ['ko', 'en'], d.language),
    theme: oneOf(r.theme, THEME_IDS, d.theme),
    customTheme: r.customTheme ? normalizeCustom(r.customTheme) : null,
    fontFamily: text(r.fontFamily, d.fontFamily),
    fontSize: number(r.fontSize, d.fontSize, 10, 20),
    fontWeight: number(r.fontWeight, d.fontWeight, 100, 900),
    fontStyle: oneOf(r.fontStyle, ['normal', 'italic'], d.fontStyle),
    module: oneOf(r.module, MODULES, d.module),
    showStatusBar: bool(r.showStatusBar, d.showStatusBar),
    leftOpen: bool(r.leftOpen, d.leftOpen),
    leftWidth: number(r.leftWidth, d.leftWidth, PANEL_MIN, PANEL_MAX),
    rightOpen: bool(r.rightOpen, d.rightOpen),
    rightWidth: number(r.rightWidth, d.rightWidth, PANEL_MIN, PANEL_MAX),
    rightTab: oneOf(r.rightTab, RIGHT_TABS, d.rightTab),
    bottomOpen: bool(r.bottomOpen, d.bottomOpen),
    bottomHeight: number(r.bottomHeight, d.bottomHeight, 100, 900),
    bottomTab: oneOf(r.bottomTab, BOTTOM_TABS, d.bottomTab),
    closeToTray: bool(r.closeToTray, d.closeToTray),
    shown: oneOf(r.shown, SHOWN, d.shown),
    grouping: oneOf(r.grouping, GROUPINGS, d.grouping),
    sort: oneOf(r.sort, ['severity', 'title', 'location', 'score', 'cwe', 'status'], d.sort),
    ascending: bool(r.ascending, d.ascending),
    density: oneOf(r.density, ['normal', 'compact'], d.density),
    standardsWidth: number(r.standardsWidth, d.standardsWidth, 220, 520),
    lists: normalizeLists(r.lists),
    headAlign: oneOf(r.headAlign, ['left', 'center', 'right'], d.headAlign),
    confirmDelete: bool(r.confirmDelete, d.confirmDelete),
    reportFormat: oneOf(r.reportFormat, ['html', 'md', 'csv', 'json', 'sarif', 'cdx'], d.reportFormat),
    reportStandards: Array.isArray(r.reportStandards) ? r.reportStandards.filter((x) => typeof x === 'string') : [],
    showStartPage: bool(r.showStartPage, d.showStartPage),
    showTutorial: bool(r.showTutorial, d.showTutorial),
    startShowState: bool(r.startShowState, d.startShowState),
    startShowBackground: bool(r.startShowBackground, d.startShowBackground),
    startCardOpacity: number(r.startCardOpacity, d.startCardOpacity, 20, 100),
    startLayout: r.startLayout && typeof r.startLayout === 'object' ? r.startLayout : null,
    transition: oneOf(r.transition, TRANSITIONS, d.transition),
    transitionMs: number(r.transitionMs, d.transitionMs, 200, 2000),
    transitionEase: oneOf(r.transitionEase, TRANSITION_EASES, d.transitionEase),
    transitionDepth: oneOf(r.transitionDepth, TRANSITION_DEPTHS, d.transitionDepth),
    transitionBack: bool(r.transitionBack, d.transitionBack),
    startShowTransition: bool(r.startShowTransition, d.startShowTransition),
    backgroundKind: oneOf(r.backgroundKind, ['animated', 'still'], d.backgroundKind),
    animation: oneOf(r.animation, ANIMATIONS, d.animation),
    animationSpeed: number(r.animationSpeed, d.animationSpeed, 0, 300),
    animationRandom: bool(r.animationRandom, d.animationRandom),
    animationInterval: oneOf(Number(r.animationInterval), ANIMATION_INTERVALS, d.animationInterval),
    guideLanguage: oneOf(r.guideLanguage, ['', 'ko', 'en'], d.guideLanguage),
    guideSize: number(r.guideSize, d.guideSize, 50, 250),
    revision: d.revision,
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
  const key = 'mysecuritychecker.installToken';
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
