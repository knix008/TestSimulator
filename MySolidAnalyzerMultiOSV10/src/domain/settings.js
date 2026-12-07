// Application settings: defaults, validation, and persistence in localStorage
// (shared by the main window and the popup windows, which watch it). Loaded
// again on the next start.
import { normalizeCustom, THEME_IDS } from '../themes.js';

/** Every key this program keeps in localStorage starts with this. */
export const KEY_PREFIX = 'mysolidanalyzer.';
/** The prefix of an earlier version's keys (moved to KEY_PREFIX once, by migrateLegacyKeys). */
const LEGACY_PREFIX = ['my', '3d', 'maker.'].join('');

/** Moves the keys an earlier version stored under its own prefix to this one's (an existing key wins). */
export function migrateLegacyKeys(storage) {
  if (!storage) return 0;
  let moved = 0;
  try {
    const keys = [];
    for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
    for (const key of keys) {
      if (!key?.startsWith(LEGACY_PREFIX)) continue;
      const next = KEY_PREFIX + key.slice(LEGACY_PREFIX.length);
      if (storage.getItem(next) === null) { storage.setItem(next, storage.getItem(key)); moved++; }
      storage.removeItem(key);
    }
  } catch { /* storage unavailable: nothing to move */ }
  return moved;
}
// Before anything reads a key (the main window, the popups and the viewer all load this module).
migrateLegacyKeys(globalThis.localStorage);

export const STORAGE_KEY = `${KEY_PREFIX}settings.v1`;
export const RECENT_KEY = `${KEY_PREFIX}recent.v1`;
export const RECENT_DIRS_KEY = `${KEY_PREFIX}recentDirs.v1`;
export const SESSION_KEY = `${KEY_PREFIX}session.v1`;
/** The user's own library objects (imported 3D models): ids and names; the bytes live in IndexedDB / app data. */
export const MY_OBJECTS_KEY = `${KEY_PREFIX}myObjects.v1`;
export const PRINT_KEY = `${KEY_PREFIX}print.v1`;

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
export const FONT_SIZE = { min: 9, max: 28 };
export const ZOOM = { min: 50, max: 200, step: 10 };
/** Narrowest side panels that still show all of their content. */
export const PANEL_MIN = { left: 240, right: 300, bottom: 90 };
export const BACKGROUND_KINDS = ['animated', 'image', 'none'];
/** Choices for the start page's automatic background change (seconds; 0 = off). */
export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
// Moving backgrounds of the start page that suit engineering work (drawings, wireframes, dimensions, contours …).
export const ANIMATIONS = ['blueprint', 'isometric', 'wireframe', 'dimensions', 'perspective', 'contours', 'dust', 'rain', 'sunlight', 'leaves',
  'gears', 'piston', 'toolpath', 'stressField', 'tessellation', 'exploded', 'sheetMetal', 'weldBead', 'printLayers', 'threading',
  'bearing', 'spring', 'cam', 'conveyor', 'triads', 'gdtFrames', 'laserCut', 'helixSweep', 'sectionHatch', 'turbine',
  'fourBar', 'chainDrive'];
export const BACKGROUND_FITS = ['cover', 'contain', 'tile', 'center', 'stretch'];
export const DISPLAY_STYLES = ['shadedEdges', 'shaded', 'mesh', 'wireframe', 'translucent'];
export const PAPERS = ['A3', 'A4', 'A5', 'B4', 'B5', 'Letter', 'Legal', 'Tabloid'];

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
    animation: 'blueprint',
    animationSpeed: 100,
    animationRandom: true,
    animationInterval: 30,
    animationOnStartOnly: false,
    backgroundImage: null,
    backgroundName: '',
    backgroundOpacity: 18,
    /** Opacity of the start page's moving background (%). */
    startBgOpacity: 100,
    backgroundFit: 'cover',
    showStartPage: true,
    // Settings › Start page: which parts the start page shows.
    startShowRecent: true,
    startShowFolders: true,
    startShowSamples: true,
    startShowBackground: true,
    startShowTutorialBanner: true,
    startRecentCount: 8,
    // The start page's cards: where the user moved them (null: the default arrangement), and how opaque they are.
    startLayout: null,
    startCardOpacity: 80,
    showLeftPanel: true,
    showRightPanel: true,
    showStatusBar: true,
    // The bottom panel (Problems: background model check, IDE style).
    showBottomPanel: true,
    bottomHeight: 170,
    leftWidth: 280,
    // The Model tab's tools in the left panel: the most height they take above the outline, and whether they are unfolded.
    leftToolsHeight: 300,
    leftToolsOpen: true,
    rightWidth: 340,
    lastDirectory: null,
    restoreSession: false,
    confirmDelete: true,
    statusClock: true,
    rowHeight: 26,
    /** The welcome popup at every start (its own check box and Settings › Start page). */
    showWelcome: true,
    // 3D view (toolbar › style)
    displayStyle: 'shadedEdges',
    perspectiveView: false,
    // Simulation (Settings › Simulation)
    unitSystem: 'mm',
    colormap: 'rainbow',
    contourBands: 0,
    deformScale: 'auto',
    showUndeformed: true,
    showMaxMin: true,
    animFps: 18,
    defaultOrder: 2,
    maxNodes: 400000,
    sliceOpacity: 85,
    /** A face click replaces the condition's faces (Ctrl / Shift add); off: every click adds or removes. */
    pickReplace: false,
    showAllBcs: true,
    /** Vector results: arrows on the surface (or on the section plane) — how many at most. */
    showArrows: true,
    arrowCount: 300,
    showProbes: true,
    /** 3D view: the 5 × 5 ground grid; rulers along the top and left (2D views: with the mouse position). */
    showGrid: true,
    showRulers: true,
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
  if (s.animation === 'curtains') s.animation = 'rain';
  s.animation = ANIMATIONS.includes(s.animation) ? s.animation : base.animation;
  s.animationSpeed = clamp(s.animationSpeed, 0, 200, 100);
  s.animationRandom = s.animationRandom !== false;
  // Seconds between automatic changes on the start page; 0 = never.
  s.animationInterval = ANIMATION_INTERVALS.includes(Number(s.animationInterval)) ? Number(s.animationInterval) : base.animationInterval;
  s.backgroundOpacity = clamp(s.backgroundOpacity, 0, 100, base.backgroundOpacity);
  s.startBgOpacity = clamp(s.startBgOpacity, 0, 100, base.startBgOpacity);
  s.backgroundFit = BACKGROUND_FITS.includes(s.backgroundFit) ? s.backgroundFit : base.backgroundFit;
  s.backgroundImage = typeof s.backgroundImage === 'string' && s.backgroundImage ? s.backgroundImage : null;
  s.lastDirectory = typeof s.lastDirectory === 'string' && s.lastDirectory ? s.lastDirectory : null;
  s.leftWidth = clamp(s.leftWidth, PANEL_MIN.left, 600, base.leftWidth);
  s.leftToolsHeight = Math.round(clamp(s.leftToolsHeight, 90, 2000, base.leftToolsHeight));
  s.leftToolsOpen = s.leftToolsOpen !== false;
  s.rightWidth = clamp(s.rightWidth, PANEL_MIN.right, 700, base.rightWidth);
  s.bottomHeight = clamp(s.bottomHeight, PANEL_MIN.bottom, 2000, base.bottomHeight);
  s.rowHeight = clamp(s.rowHeight, 20, 44, 26);
  s.startRecentCount = Math.round(clamp(s.startRecentCount, 1, 10, 8));
  s.startCardOpacity = Math.round(clamp(s.startCardOpacity, 20, 100, 80));
  s.startLayout = s.startLayout && typeof s.startLayout === 'object' && !Array.isArray(s.startLayout) ? s.startLayout : null;
  s.displayStyle = DISPLAY_STYLES.includes(s.displayStyle) ? s.displayStyle : base.displayStyle;
  for (const key of ['showStartPage', 'showLeftPanel', 'showRightPanel', 'showBottomPanel', 'showStatusBar', 'restoreSession', 'confirmDelete',
    'statusClock', 'showGrid', 'showRulers', 'showWelcome', 'animationOnStartOnly', 'startShowRecent', 'startShowFolders',
    'startShowSamples', 'startShowBackground', 'startShowTutorialBanner', 'perspectiveView']) {
    s[key] = typeof s[key] === 'boolean' ? s[key] : base[key];
  }
  // The bottom panel was off by default in early builds: shown once for everybody, then the user decides.
  if (raw?.bottomPanelRev !== 1) s.showBottomPanel = true;
  s.bottomPanelRev = 1;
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

// ───────────────────────── a new installation

/** Remembers which installation's reset was done (the installer leaves a new token each time). */
export const INSTALL_RESET_KEY = `${KEY_PREFIX}installReset`;
/** Stored lists that are the user's own data, kept by a new installation. */
const KEEP_KEYS = [RECENT_KEY, RECENT_DIRS_KEY, SESSION_KEY, MY_OBJECTS_KEY];
/** Settings that are the user's data rather than preferences: the background image and the last folder. */
const KEEP_SETTINGS = ['backgroundImage', 'backgroundName', 'lastDirectory'];

/**
 * After the installer ran (it hands over `token`): every preference goes back to its default —
 * theme, fonts, zoom, panels, view options, popup places, column widths, print choices — while
 * recent files and folders, the session (the project that was open), the background image and the
 * last folder stay. Done once per token. Returns whether anything was reset.
 */
export function resetForNewInstall(storage, token) {
  if (!storage || !token) return false;
  try {
    if (storage.getItem(INSTALL_RESET_KEY) === String(token)) return false;
    let saved = {};
    try { saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}') ?? {}; } catch { /* unreadable: nothing to keep */ }
    const keys = [];
    for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
    for (const key of keys) if (key?.startsWith(KEY_PREFIX) && !KEEP_KEYS.includes(key)) storage.removeItem(key);
    const kept = Object.fromEntries(KEEP_SETTINGS.filter((key) => key in saved).map((key) => [key, saved[key]]));
    if (Object.keys(kept).length) storage.setItem(STORAGE_KEY, JSON.stringify(kept));
    storage.setItem(INSTALL_RESET_KEY, String(token));
    return true;
  } catch {
    return false;
  }
}
