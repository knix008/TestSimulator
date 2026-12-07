// Application settings: defaults, validation, and persistence in localStorage
// (shared by the main window and the popup windows, which watch it). Loaded
// again on the next start.
import { normalizeCustom, THEME_IDS } from '../themes.js';

export const STORAGE_KEY = 'myopencad.settings.v1';
export const RECENT_KEY = 'myopencad.recent.v1';
export const RECENT_DIRS_KEY = 'myopencad.recentDirs.v1';
export const SESSION_KEY = 'myopencad.session.v1';
export const PRINT_KEY = 'myopencad.print.v1';

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
export const FONT_SIZE = { min: 9, max: 28 };
export const ZOOM = { min: 50, max: 200, step: 10 };
/** Narrowest side panels that still show all of their content. */
/** The left and right panels always have the same width (one value, either splitter changes both). */
export const PANEL_MIN = { left: 300, right: 300, bottom: 90 };
export const PANEL_MAX = 600;
/** The bottom (Problems) panel is never taller than this share of the window. */
export const BOTTOM_MAX_SHARE = 0.6;
export const BACKGROUND_KINDS = ['animated', 'image', 'none'];
/** Choices for the start page's automatic background change (seconds; 0 = off). */
export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const ANIMATIONS = [
  'aurora', 'waves', 'particles', 'constellation', 'bubbles', 'gridflow', 'flowchart', 'starfield', 'rain', 'snow',
  'fireflies', 'ripples', 'coderain', 'hexagons', 'orbits', 'lava', 'spiral', 'confetti', 'nodes', 'ribbons',
  'wireframe', 'blueprint', 'toolpath', 'meshwave',
];
export const BACKGROUND_FITS = ['cover', 'contain', 'tile', 'center', 'stretch'];
export const DATE_FORMATS = ['iso', 'ko', 'us', 'eu'];
/** 3D view (Settings › 3D view). */
export const DISPLAY_STYLES = ['shadedEdges', 'shaded', 'hiddenRemoved', 'hiddenVisible', 'wireframe'];
export const MESH_QUALITIES = ['coarse', 'normal', 'fine'];
export const ORBIT_MODES = ['turntable', 'trackball'];
export const ORBIT_SPEED = { min: 0.2, max: 3, step: 0.1 };
/** Modelling (Settings › Modelling): the unit systems are the ids of core/units.js UNIT_SYSTEMS. */
export const UNIT_SYSTEM_IDS = ['mm', 'cm', 'm', 'in', 'ft'];
export const WORKBENCH_IDS = ['part', 'sketcher', 'partdesign', 'spreadsheet', 'scad', 'mesh', 'points', 'draft', 'surface', 'sheetmetal', 'arch', 'reverse', 'assembly', 'techdraw', 'cam', 'fem', 'material', 'inspection', 'robot', 'render', 'image', 'plot'];
export const AUTO_SAVE_MINUTES = [0, 1, 5, 10, 30];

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
    animation: 'aurora',
    animationSpeed: 100,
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
    bottomHeight: 180,
    leftWidth: 300,
    rightWidth: 300,
    lastDirectory: null,
    restoreSession: false,
    confirmDelete: true,
    // Packages (solver programs, Python packages) install themselves when something needs them.
    autoInstallPackages: true,
    dateFormat: language === 'ko' ? 'iso' : 'us',
    showTime: false,
    statusClock: true,
    showGrid: true,
    // Rulers along the top and left of the 3D view (a red mark where the pointer is) and the scale bar.
    showRulers: true,
    showScaleBar: true,
    // Where the scale bar was dragged to: distances from the view's right and bottom edges (null: the corner).
    scaleBarPos: null,
    snapToGrid: true,
    // 3D view (Settings › 3D view).
    displayStyle: 'shadedEdges',
    perspectiveView: false,
    meshQuality: 'normal',
    showAxes: true,
    invertZoom: false,
    orbitMode: 'turntable',
    orbitSpeed: 1,
    // Common commands: bounding boxes round the selection, pre-selection from the tree, tree clicks in the
    // selection history, what a double click does, the home camera (View › Home).
    selBoundingBox: false,
    treePreselect: true,
    treeRecordSelection: true,
    treeAllDocs: false,    // View › Tree view actions › All documents: every open document in the tree
    userEditMode: 'default',
    homeCamera: null,
    // Panels floating over the 3D view, the toolbars hidden by the user, the macros run last.
    overlay: { left: false, right: false, bottom: false, top: false, transparent: false, mouseThrough: false },
    hiddenToolbars: [],
    keyOverrides: {},      // Tools › Customize › Keyboard: { commandId: 'Ctrl+Shift+K' | '' (none) }
    customToolbars: [],    // Tools › Customize › Toolbars: [{ id: 'custom.1', name, items: [commandId] }]
    recentMacros: [],
    // Modelling (Settings › Modelling).
    unitSystem: 'mm',
    defaultWorkbench: 'partdesign',
    keepWorkbench: true,
    workbenchOnSketch: true,
    editDimOnCreate: true,
    lastWorkbench: '',
    lastExport: '',
    importOptions: {},
    exportOptions: {},
    autoSaveMinutes: 0,
    rowHeight: 26,
    tutorialOffered: false,
    /** The welcome popup at every start (its own check box and Settings › Start page). */
    showWelcome: true,
    tutorialDone: false,
    // Python scripting (Tools › Python console, Macro menu).
    consoleLanguage: 'js',
    macroFolder: '',
    macroButtons: [],
    initFolder: '',
    trustedScriptFolders: [],
  };
}

/** What a double click on an object does: its editor, the placement dialog, a cut through it, its colour. */
export const USER_EDIT_MODES = ['default', 'transform', 'cutting', 'color'];

const OBSOLETE_KEYS = ['showMinimap', 'showShadow', 'showQuickButtons', 'gridSize', 'defaultLineStyle', 'diagramTheme', 'diagramThemeRev', 'diagramFont', 'diagramFontSize',
  'explorerSort', 'toolboxCompact', 'reparentOnDrop', 'autoValidate', 'defaultPaper', 'defaultOrientation', 'explorerHeight', 'codegenLanguage', 'codegenOptions', 'reverseLanguage',
  'dbKind', 'dbHost', 'dbPort', 'dbName', 'dbUser', 'dbFile', 'dbSavePassword', 'dbPassword'];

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
  s.animationSpeed = clamp(s.animationSpeed, 0, 300, 100);
  s.animationRandom = s.animationRandom !== false;
  // Seconds between automatic changes on the start page; 0 = never.
  s.animationInterval = ANIMATION_INTERVALS.includes(Number(s.animationInterval)) ? Number(s.animationInterval) : base.animationInterval;
  s.backgroundOpacity = clamp(s.backgroundOpacity, 0, 100, base.backgroundOpacity);
  s.backgroundFit = BACKGROUND_FITS.includes(s.backgroundFit) ? s.backgroundFit : base.backgroundFit;
  s.backgroundImage = typeof s.backgroundImage === 'string' && s.backgroundImage ? s.backgroundImage : null;
  s.lastDirectory = typeof s.lastDirectory === 'string' && s.lastDirectory ? s.lastDirectory : null;
  s.leftWidth = clamp(s.leftWidth, PANEL_MIN.left, PANEL_MAX, base.leftWidth);
  // The right panel is as wide as the left one.
  s.rightWidth = s.leftWidth;
  s.bottomHeight = clamp(s.bottomHeight, PANEL_MIN.bottom, 2000, base.bottomHeight);
  s.dateFormat = DATE_FORMATS.includes(s.dateFormat) ? s.dateFormat : base.dateFormat;
  s.rowHeight = clamp(s.rowHeight, 20, 44, 26);
  s.startRecentCount = Math.round(clamp(s.startRecentCount, 1, 10, 8));
  s.startCardOpacity = Math.round(clamp(s.startCardOpacity, 20, 100, 80));
  s.startLayout = s.startLayout && typeof s.startLayout === 'object' && !Array.isArray(s.startLayout) ? s.startLayout : null;
  s.autoSaveMinutes = AUTO_SAVE_MINUTES.includes(Number(s.autoSaveMinutes)) ? Number(s.autoSaveMinutes) : 0;
  s.displayStyle = DISPLAY_STYLES.includes(s.displayStyle) ? s.displayStyle : base.displayStyle;
  s.meshQuality = MESH_QUALITIES.includes(s.meshQuality) ? s.meshQuality : base.meshQuality;
  s.orbitMode = ORBIT_MODES.includes(s.orbitMode) ? s.orbitMode : base.orbitMode;
  const speed = Number(s.orbitSpeed);
  s.orbitSpeed = Number.isFinite(speed) ? Math.round(Math.min(ORBIT_SPEED.max, Math.max(ORBIT_SPEED.min, speed)) * 10) / 10 : base.orbitSpeed;
  s.unitSystem = UNIT_SYSTEM_IDS.includes(s.unitSystem) ? s.unitSystem : base.unitSystem;
  s.defaultWorkbench = WORKBENCH_IDS.includes(s.defaultWorkbench) ? s.defaultWorkbench : base.defaultWorkbench;
  s.lastWorkbench = typeof s.lastWorkbench === 'string' ? s.lastWorkbench : '';
  s.lastExport = typeof s.lastExport === 'string' ? s.lastExport : '';
  const plain = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
  s.importOptions = plain(s.importOptions);
  s.exportOptions = plain(s.exportOptions);
  for (const key of ['showStartPage', 'showLeftPanel', 'showRightPanel', 'showBottomPanel', 'showStatusBar', 'restoreSession', 'confirmDelete', 'autoInstallPackages', 'showTime', 'statusClock', 'showGrid', 'showRulers', 'showScaleBar',
    'snapToGrid', 'tutorialOffered', 'showWelcome', 'tutorialDone', 'animationOnStartOnly', 'perspectiveView', 'showAxes', 'invertZoom', 'keepWorkbench', 'workbenchOnSketch', 'editDimOnCreate',
    'startShowRecent', 'startShowFolders', 'startShowSamples', 'startShowBackground', 'startShowTutorialBanner', 'selBoundingBox', 'treePreselect', 'treeRecordSelection', 'treeAllDocs']) {
    s[key] = typeof s[key] === 'boolean' ? s[key] : base[key];
  }
  s.userEditMode = USER_EDIT_MODES.includes(s.userEditMode) ? s.userEditMode : 'default';
  const home = s.homeCamera;
  s.homeCamera = home && typeof home === 'object' && [home.target, home.dir, home.up].every((v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) && Number.isFinite(home.distance) ? home : null;
  const ov = s.overlay && typeof s.overlay === 'object' ? s.overlay : {};
  s.overlay = Object.fromEntries(['left', 'right', 'bottom', 'top', 'transparent', 'mouseThrough'].map((k) => [k, ov[k] === true]));
  const ko = s.keyOverrides && typeof s.keyOverrides === 'object' && !Array.isArray(s.keyOverrides) ? s.keyOverrides : {};
  s.keyOverrides = Object.fromEntries(Object.entries(ko).filter(([id, k]) => /^[\w.:-]+$/.test(id) && typeof k === 'string' && (k === '' || isShortcut(k))).slice(0, 400));
  s.customToolbars = (Array.isArray(s.customToolbars) ? s.customToolbars : []).filter((t) => t && typeof t === 'object' && /^custom\.\d+$/.test(t.id) && Array.isArray(t.items))
    .map((t) => ({ id: t.id, name: String(t.name ?? '').slice(0, 60) || t.id, items: t.items.filter((x) => typeof x === 'string' && x).slice(0, 40) })).slice(0, 12);
  for (const key of ['hiddenToolbars', 'recentMacros']) s[key] = (Array.isArray(s[key]) ? s[key] : []).filter((x) => typeof x === 'string' && x).slice(0, key === 'recentMacros' ? 10 : 60);
  const pos = s.scaleBarPos;
  s.scaleBarPos = pos && typeof pos === 'object' && Number.isFinite(pos.right) && Number.isFinite(pos.bottom) ? { right: Math.max(0, pos.right), bottom: Math.max(0, pos.bottom) } : null;
  s.consoleLanguage = s.consoleLanguage === 'python' ? 'python' : 'js';
  for (const key of ['macroFolder', 'initFolder']) s[key] = typeof s[key] === 'string' ? s[key] : '';
  s.macroButtons = (Array.isArray(s.macroButtons) ? s.macroButtons : [])
    .filter((b) => b && typeof b === 'object' && typeof b.path === 'string' && b.path)
    .map((b) => ({ path: b.path, label: typeof b.label === 'string' && b.label ? b.label : b.path.split(/[\\/]/).pop() }))
    .slice(0, 40);
  s.trustedScriptFolders = (Array.isArray(s.trustedScriptFolders) ? s.trustedScriptFolders : []).filter((f) => typeof f === 'string' && f).slice(0, 40);
  // Settings of earlier versions that no longer exist (drawing options, a database connection with its password).
  for (const key of OBSOLETE_KEYS) delete s[key];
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
export const INSTALL_RESET_KEY = 'myopencad.installReset';
/** Stored lists that are the user's own data, kept by a new installation. */
const KEEP_KEYS = [RECENT_KEY, RECENT_DIRS_KEY, SESSION_KEY];
/** Settings that are the user's data rather than preferences: background image, tutorial history. */
const KEEP_SETTINGS = ['backgroundImage', 'backgroundName', 'lastDirectory', 'tutorialOffered', 'tutorialDone'];

/**
 * After the installer ran (it hands over `token`): every preference goes back to its default —
 * theme, fonts, zoom, panels, view options, popup places, column widths, print choices — while
 * recent files and folders, the open-document session and the background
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
    for (const key of keys) if (key?.startsWith('myopencad.') && !KEEP_KEYS.includes(key)) storage.removeItem(key);
    const kept = Object.fromEntries(KEEP_SETTINGS.filter((key) => key in saved).map((key) => [key, saved[key]]));
    if (Object.keys(kept).length) storage.setItem(STORAGE_KEY, JSON.stringify(kept));
    storage.setItem(INSTALL_RESET_KEY, String(token));
    return true;
  } catch {
    return false;
  }
}

/** A shortcut as the commands write it: modifiers (Ctrl, Shift, Alt) and one key, e.g. Ctrl+Shift+K, F9, Delete. */
export function isShortcut(text) {
  const parts = String(text).split('+');
  const key = parts.pop();
  if (!key || parts.some((m) => !['Ctrl', 'Shift', 'Alt'].includes(m)) || new Set(parts).size !== parts.length) return false;
  return /^([A-Z0-9]|F([1-9]|1[0-2])|Delete|Backspace|Insert|Home|End|PageUp|PageDown|Space|Enter|Tab|Escape|Up|Down|Left|Right|[-=,.\/;'\[\]`])$/.test(key);
}
