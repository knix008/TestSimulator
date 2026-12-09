// Application settings: defaults, validation, and persistence in localStorage
// (shared by the main window and the popup windows, which watch it). Loaded
// again on the next start.
import { normalizeCustom, THEME_IDS } from '../themes.js';
import { POPUP_DEFAULT, POPUP_MS, SCREEN_MS, TRANSITION_DEPTHS, TRANSITION_EASES, TRANSITION_KINDS } from '../ui/transition.js';
import { cleanPalettes } from './palettes.js';

export const STORAGE_KEY = 'myappdesigner.settings.v1';
export const RECENT_KEY = 'myappdesigner.recent.v1';
export const RECENT_DIRS_KEY = 'myappdesigner.recentDirs.v1';
export const SESSION_KEY = 'myappdesigner.session.v1';
/** The last print choices (paper, margins, fit). */
export const PRINT_KEY = 'myappdesigner.print.v1';

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
export const FONT_SIZE = { min: 9, max: 28 };
export const ZOOM = { min: 50, max: 200, step: 10 };
/** Drawing zoom in percent (toolbar, status bar, Ctrl+wheel). */
// Nearly unlimited canvas zoom (percent): 0.1 % … 500 000 %; the stepper and Ctrl +/− walk these steps.
export const CANVAS_ZOOM = { min: 0.1, max: 500000, steps: [0.1, 0.2, 0.5, 1, 2, 3, 5, 10, 15, 20, 25, 33, 50, 67, 75, 100, 125, 150, 200, 300, 400, 600, 800, 1200, 1600, 2400, 3200, 4800, 6400, 10000, 20000, 50000, 100000, 200000, 500000] };
/** Dot grid spacings offered in Settings (page pixels). */
export const GRID_SIZES = [1, 2, 4, 5, 8, 10, 12, 16, 20, 24, 32, 40, 50, 64, 100];
/** Narrowest side panels that still show all of their content. */
/** The left and right panels always have the same width (one value, either splitter changes both). */
export const PANEL_MIN = { left: 300, right: 300, bottom: 90 };
export const PANEL_MAX = 600;
/** The bottom (Problems) panel is never taller than this share of the window. */
export const BOTTOM_MAX_SHARE = 0.6;
export const BACKGROUND_KINDS = ['animated', 'image', 'none'];
/** Choices for the start page's automatic background change (seconds; 0 = off). */
export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
/**
 * Motion speed of the moving backgrounds, 0–100 %: 100 % is the fastest (three times the pace the
 * backgrounds were designed at). Settings from before kept 0–300 % in `animationSpeed`; they are read
 * once as a third of that, so the backgrounds keep the pace they had.
 */
export const MOTION_SPEED = { min: 0, max: 100, def: 33, full: 3 };
/** The pace factor the backgrounds run at for a motion speed setting. */
export const motionFactor = (percent) => (Math.min(MOTION_SPEED.max, Math.max(MOTION_SPEED.min, Number(percent) || 0)) / 100) * MOTION_SPEED.full;
export const ANIMATIONS = [
  'wireframes', 'components', 'prototype', 'typography', 'palette', 'layoutgrid', 'bezier', 'layers',
  'autolayout', 'gradients', 'icons', 'devices', 'flows', 'handoff', 'moodboard', 'shapes',
  'tokens', 'responsive', 'kerning', 'spacing', 'pixels', 'sketch', 'cursors', 'confetti',
];
export const BACKGROUND_FITS = ['cover', 'contain', 'tile', 'center', 'stretch'];
export const DATE_FORMATS = ['iso', 'ko', 'us', 'eu'];
/** Arrow keys move a selection by `nudge` px, with Shift by `bigNudge` px. */
export const NUDGES = [0.1, 0.5, 1, 2, 5];
export const BIG_NUDGES = [5, 8, 10, 20, 50];
export const CODE_LANGUAGE_IDS = ['css', 'swiftui', 'compose', 'tailwind'];
export const RIGHT_TABS = ['design', 'prototype', 'inspect', 'variables', 'comments', 'history'];
export const BOTTOM_TABS = ['variables', 'styles', 'components', 'prototype', 'checks', 'find', 'code', 'export', 'log'];
export const LEFT_TABS = ['layers', 'insert'];

/**
 * The first start after the installer: the program opens in the language chosen there, also when
 * earlier settings are kept. Later the user's own choice counts: the installer hands this over once.
 */
export function applyInstallLanguage(storage, language) {
  if (!storage || (language !== 'ko' && language !== 'en')) return false;
  try {
    let saved = {};
    try { saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}') ?? {}; } catch { /* unreadable: start over */ }
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...saved, language }));
    return true;
  } catch {
    return false;
  }
}

export function defaultSettings(language = 'ko') {
  return {
    language,
    theme: 'light',
    customTheme: normalizeCustom(null),
    fontFamily: '',
    fontSize: 13,
    fontWeight: 400,
    fontStyle: 'normal',
    zoom: 100,
    backgroundKind: 'animated',
    animation: 'wireframes',
    motionSpeed: MOTION_SPEED.def,
    animationRandom: true,
    animationInterval: 30,
    animationOnStartOnly: false,
    backgroundImage: null,
    backgroundName: '',
    backgroundOpacity: 18,
    backgroundFit: 'cover',
    showStartPage: true,
    // Settings › Start page: which parts the start page shows.
    startShowRecent: true,
    startShowFolders: true,
    startShowSamples: true,
    startShowBackground: true,
    startShowTransition: true,
    startShowTutorialBanner: true,
    startRecentCount: 8,
    // The start page's cards: where the user moved them (null: the default arrangement), and how opaque they are.
    startLayout: null,
    // How opaque the start page background (animation or picture) is behind the cards.
    startBackgroundOpacity: 100,
    // Settings › Screen change: the 3D change between the start page and the main screen (ui/transition.js).
    screenTransition: 'flip',
    screenTransitionMs: 650,
    screenTransitionEase: 'smooth',
    screenTransitionDepth: 'normal',
    screenTransitionBack: true,
    // Settings › Popups: how a popup window comes in when shown; one kind for all, and each popup's own
    // ({ [popup kind]: kind | 'default' }, a missing popup follows the kind for all).
    popupTransition: 'zoom',
    popupTransitionMs: 380,
    popupTransitionEase: 'snappy',
    popupTransitionDepth: 'normal',
    popupTransitionKinds: {},
    showLeftPanel: true,
    showRightPanel: true,
    showStatusBar: true,
    // The bottom panel: the local variables table.
    showBottomPanel: false,
    leftWidth: 300,
    rightWidth: 300,
    lastDirectory: null,
    restoreSession: false,
    confirmDelete: true,
    dateFormat: language === 'ko' ? 'iso' : 'us',
    showTime: false,
    statusClock: true,
    showRulers: true,
    // The canvas dot grid (spacing in page pixels, darkness 0–100) and grid snapping.
    showGrid: true,
    gridSize: 8,
    gridStrength: 60,
    snapToGrid: false,
    // The scale bar over the canvas and where it was dragged ({ x, y } from the canvas top-left; null = bottom-left).
    showScaleBar: true,
    scaleBarPos: null,
    showLayoutGrids: true,
    pixelGrid: true,
    snapToPixel: true,
    snapToObjects: true,
    outlineMode: false,
    showFrameLabels: true,
    showComments: true,
    showAllLinks: false,
    showResolvedComments: false,
    nudge: 1,
    bigNudge: 10,
    leftTab: 'layers',
    leftTabV: 2,
    bottomTab: 'variables',
    insertFolded: [],
    insertOpen: [],
    recentAssets: [],
    customPalettes: [],
    rightTab: 'design',
    pagesCollapsed: false,
    codeLanguage: 'css',
    authorName: '',
    reparentOnDrop: true,
    deepSelect: true,
    bottomHeight: 220,
    autoSaveMinutes: 0,
    rowHeight: 26,
    tutorialOffered: false,
    /** The welcome popup at every start (its own check box and Settings › Start page). */
    showWelcome: true,
    tutorialDone: false,
  };
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

/** Fills gaps and repairs out-of-range values. */
export function normalizeSettings(raw = {}, language) {
  // Only 'en' or 'ko' (a missing language gave Korean settings with the US date format).
  const base = defaultSettings(raw?.language === 'en' || raw?.language === 'ko' ? raw.language : language === 'en' ? 'en' : 'ko');
  const s = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.language = base.language; // an unknown stored language falls back like the defaults did (not always to 'ko')
  s.theme = THEME_IDS.includes(s.theme) ? s.theme : base.theme;
  s.customTheme = normalizeCustom(s.customTheme);
  s.fontFamily = typeof s.fontFamily === 'string' ? s.fontFamily : '';
  s.fontSize = clamp(s.fontSize, FONT_SIZE.min, FONT_SIZE.max, base.fontSize);
  s.fontWeight = FONT_WEIGHTS.includes(Number(s.fontWeight)) ? Number(s.fontWeight) : base.fontWeight;
  s.fontStyle = FONT_STYLES.includes(s.fontStyle) ? s.fontStyle : base.fontStyle;
  s.zoom = clamp(s.zoom, ZOOM.min, ZOOM.max, 100);
  s.backgroundKind = BACKGROUND_KINDS.includes(s.backgroundKind) ? s.backgroundKind : base.backgroundKind;
  s.animation = ANIMATIONS.includes(s.animation) ? s.animation : base.animation;
  if (raw?.motionSpeed === undefined && raw?.animationSpeed !== undefined) s.motionSpeed = clamp(Number(raw.animationSpeed) / 3, MOTION_SPEED.min, MOTION_SPEED.max, MOTION_SPEED.def);
  delete s.animationSpeed;
  s.motionSpeed = clamp(s.motionSpeed, MOTION_SPEED.min, MOTION_SPEED.max, MOTION_SPEED.def);
  s.animationRandom = s.animationRandom !== false;
  // Seconds between automatic changes on the start page; 0 = never.
  s.animationInterval = ANIMATION_INTERVALS.includes(Number(s.animationInterval)) ? Number(s.animationInterval) : base.animationInterval;
  s.backgroundOpacity = clamp(s.backgroundOpacity, 0, 100, base.backgroundOpacity);
  s.backgroundFit = BACKGROUND_FITS.includes(s.backgroundFit) ? s.backgroundFit : base.backgroundFit;
  s.backgroundImage = typeof s.backgroundImage === 'string' && s.backgroundImage ? s.backgroundImage : null;
  s.lastDirectory = typeof s.lastDirectory === 'string' && s.lastDirectory ? s.lastDirectory : null;
  s.leftWidth = clamp(s.leftWidth, PANEL_MIN.left, PANEL_MAX, base.leftWidth);
  s.rightWidth = clamp(s.rightWidth, PANEL_MIN.right, PANEL_MAX, base.rightWidth);
  s.bottomHeight = clamp(s.bottomHeight, PANEL_MIN.bottom, 2000, base.bottomHeight);
  s.dateFormat = DATE_FORMATS.includes(s.dateFormat) ? s.dateFormat : base.dateFormat;
  s.rowHeight = clamp(s.rowHeight, 20, 44, 26);
  s.startRecentCount = Math.round(clamp(s.startRecentCount, 1, 10, 8));
  // Older versions had a card opacity here; its value carries over once.
  if (raw?.startBackgroundOpacity === undefined && raw?.startCardOpacity !== undefined && Number.isFinite(Number(raw.startCardOpacity))) s.startBackgroundOpacity = Number(raw.startCardOpacity);
  delete s.startCardOpacity;
  s.startBackgroundOpacity = Math.round(clamp(s.startBackgroundOpacity, 0, 100, base.startBackgroundOpacity));
  s.startLayout = s.startLayout && typeof s.startLayout === 'object' && !Array.isArray(s.startLayout) ? s.startLayout : null;
  s.gridSize = GRID_SIZES.includes(Number(s.gridSize)) ? Number(s.gridSize) : base.gridSize;
  s.gridStrength = Math.round(clamp(s.gridStrength, 0, 100, base.gridStrength));
  s.scaleBarPos = s.scaleBarPos && Number.isFinite(s.scaleBarPos.x) && Number.isFinite(s.scaleBarPos.y) ? { x: Math.round(s.scaleBarPos.x), y: Math.round(s.scaleBarPos.y) } : null;
  s.nudge = NUDGES.includes(Number(s.nudge)) ? Number(s.nudge) : base.nudge;
  s.bigNudge = BIG_NUDGES.includes(Number(s.bigNudge)) ? Number(s.bigNudge) : base.bigNudge;
  s.codeLanguage = CODE_LANGUAGE_IDS.includes(s.codeLanguage) ? s.codeLanguage : base.codeLanguage;
  s.rightTab = RIGHT_TABS.includes(s.rightTab) ? s.rightTab : base.rightTab;
  s.bottomTab = BOTTOM_TABS.includes(s.bottomTab) ? s.bottomTab : base.bottomTab;
  s.leftTab = s.leftTab === 'assets' ? 'insert' : LEFT_TABS.includes(s.leftTab) ? s.leftTab : base.leftTab;
  // Version 2 opens on Layers (Layers is now the first tab): a tab kept from before goes to Layers once.
  if (raw && typeof raw === 'object' && raw.leftTabV !== 2) s.leftTab = 'layers';
  s.leftTabV = 2;
  const ids = (v, max) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x.length <= 80))].slice(0, max) : []);
  s.insertFolded = ids(s.insertFolded, 40);
  s.insertOpen = ids(s.insertOpen, 40);
  s.recentAssets = ids(s.recentAssets, 16);
  s.customPalettes = cleanPalettes(s.customPalettes);
  s.authorName = typeof s.authorName === 'string' ? s.authorName.slice(0, 60) : '';
  s.autoSaveMinutes = [0, 1, 5, 10, 30].includes(Number(s.autoSaveMinutes)) ? Number(s.autoSaveMinutes) : 0;
  for (const key of ['showStartPage', 'showLeftPanel', 'showRightPanel', 'showBottomPanel', 'showStatusBar', 'restoreSession', 'confirmDelete', 'showTime', 'statusClock', 'showRulers', 'showGrid', 'snapToGrid', 'showScaleBar',
    'showLayoutGrids', 'pixelGrid', 'snapToPixel', 'snapToObjects', 'outlineMode', 'showFrameLabels', 'showComments', 'showAllLinks', 'showResolvedComments', 'pagesCollapsed', 'reparentOnDrop', 'deepSelect',
    'tutorialOffered', 'showWelcome', 'tutorialDone', 'animationOnStartOnly',
    'startShowRecent', 'startShowFolders', 'startShowSamples', 'startShowBackground', 'startShowTransition', 'startShowTutorialBanner']) {
    s[key] = typeof s[key] === 'boolean' ? s[key] : base[key];
  }
  s.screenTransition = TRANSITION_KINDS.includes(s.screenTransition) ? s.screenTransition : base.screenTransition;
  s.screenTransitionMs = clamp(s.screenTransitionMs, SCREEN_MS.min, SCREEN_MS.max, base.screenTransitionMs);
  s.screenTransitionEase = TRANSITION_EASES.includes(s.screenTransitionEase) ? s.screenTransitionEase : base.screenTransitionEase;
  s.screenTransitionDepth = TRANSITION_DEPTHS.includes(s.screenTransitionDepth) ? s.screenTransitionDepth : base.screenTransitionDepth;
  s.screenTransitionBack = typeof s.screenTransitionBack === 'boolean' ? s.screenTransitionBack : base.screenTransitionBack;
  s.popupTransition = TRANSITION_KINDS.includes(s.popupTransition) ? s.popupTransition : base.popupTransition;
  s.popupTransitionMs = clamp(s.popupTransitionMs, POPUP_MS.min, POPUP_MS.max, base.popupTransitionMs);
  s.popupTransitionEase = TRANSITION_EASES.includes(s.popupTransitionEase) ? s.popupTransitionEase : base.popupTransitionEase;
  s.popupTransitionDepth = TRANSITION_DEPTHS.includes(s.popupTransitionDepth) ? s.popupTransitionDepth : base.popupTransitionDepth;
  // Only known values, and no 'default' entries (a missing popup follows the kind for all).
  const own = s.popupTransitionKinds && typeof s.popupTransitionKinds === 'object' && !Array.isArray(s.popupTransitionKinds) ? s.popupTransitionKinds : {};
  s.popupTransitionKinds = Object.fromEntries(Object.entries(own).filter(([name, value]) => /^[a-z]+$/.test(name) && value !== POPUP_DEFAULT && TRANSITION_KINDS.includes(value)));
  return s;
}

const systemLanguage = () => (String(globalThis.navigator?.language ?? 'ko').toLowerCase().startsWith('ko') ? 'ko' : 'en');

export function loadSettings(storage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return normalizeSettings(raw ? JSON.parse(raw) : {}, systemLanguage());
  } catch {
    return normalizeSettings({}, systemLanguage());
  }
}

export function storeSettings(storage, settings) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** The next drawing zoom step in or out from `value`. */
export function zoomStep(value, direction) {
  const steps = CANVAS_ZOOM.steps;
  if (direction > 0) return steps.find((step) => step > value) ?? steps[steps.length - 1];
  return [...steps].reverse().find((step) => step < value) ?? steps[0];
}

// ───────────────────────── a new installation

/** Remembers which installation's reset was done (the installer leaves a new token each time). */
export const INSTALL_RESET_KEY = 'myappdesigner.installReset';
/** Stored lists that are the user's own data, kept by a new installation. */
const KEEP_KEYS = [RECENT_KEY, RECENT_DIRS_KEY, SESSION_KEY];
/** Settings that are the user's data rather than preferences: author name, background image, tutorial history, own palettes. */
const KEEP_SETTINGS = ['authorName', 'backgroundImage', 'backgroundName', 'lastDirectory', 'tutorialOffered', 'tutorialDone', 'customPalettes'];

/**
 * After the installer ran (it hands over `token`): every preference goes back to its default —
 * theme, fonts, zoom, panels, view options, popup places, column widths, print choices — while
 * recent files and folders, the open-design session, the author name and the background
 * image stay. Done once per token. Returns whether anything was reset.
 */
export function resetForNewInstall(storage, token) {
  if (!storage || !token) return false;
  try {
    if (storage.getItem(INSTALL_RESET_KEY) === String(token)) return false;
    let saved = {};
    try { saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}') ?? {}; } catch { /* unreadable: nothing to keep */ }
    const keys = [];
    for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
    for (const key of keys) if (key?.startsWith('myappdesigner.') && !KEEP_KEYS.includes(key)) storage.removeItem(key);
    const kept = Object.fromEntries(KEEP_SETTINGS.filter((key) => key in saved).map((key) => [key, saved[key]]));
    if (Object.keys(kept).length) storage.setItem(STORAGE_KEY, JSON.stringify(kept));
    storage.setItem(INSTALL_RESET_KEY, String(token));
    return true;
  } catch {
    return false;
  }
}
