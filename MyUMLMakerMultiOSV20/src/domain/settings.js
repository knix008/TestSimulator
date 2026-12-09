// Application settings: defaults, validation, and persistence in localStorage
// (shared by the main window and the popup windows, which watch it). Loaded
// again on the next start.
import { normalizeCustom, THEME_IDS } from '../themes.js';
import { POPUP_DEFAULT, POPUP_MS, SCREEN_MS, TRANSITION_DEPTHS, TRANSITION_EASES, TRANSITION_KINDS } from '../ui/transition.js';

export const STORAGE_KEY = 'myumlmaker.settings.v1';
export const RECENT_KEY = 'myumlmaker.recent.v1';
export const RECENT_DIRS_KEY = 'myumlmaker.recentDirs.v1';
export const SESSION_KEY = 'myumlmaker.session.v1';
/** The user's own shapes (My Shapes): saved selections, shared by all windows. */
export const MY_SHAPES_KEY = 'myumlmaker.myShapes.v1';
export const PRINT_KEY = 'myumlmaker.print.v1';

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
export const FONT_SIZE = { min: 9, max: 28 };
export const ZOOM = { min: 50, max: 200, step: 10 };
/** Drawing zoom in percent (toolbar, status bar, Ctrl+wheel). */
export const CANVAS_ZOOM = { min: 10, max: 800, steps: [10, 15, 20, 25, 33, 50, 67, 75, 100, 125, 150, 200, 300, 400, 600, 800] };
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
  'classes', 'objects', 'packages', 'components', 'deployment', 'usecases', 'sequence', 'states',
  'activity', 'flowchart', 'erd', 'bpmn', 'mindmap', 'gantt', 'timing', 'gitgraph', 'tree',
  'dataflow', 'layers', 'blueprint', 'editor', 'circuit', 'shapes', 'coderain',
];
/** The moving backgrounds before they were all diagrams: a saved choice is read as the nearest new one. */
const LEGACY_ANIMATIONS = {
  aurora: 'classes', waves: 'timing', particles: 'shapes', constellation: 'objects', bubbles: 'usecases', gridflow: 'blueprint', starfield: 'circuit',
  rain: 'coderain', snow: 'shapes', fireflies: 'dataflow', ripples: 'states', hexagons: 'packages', orbits: 'states', lava: 'layers', spiral: 'mindmap',
  confetti: 'shapes', nodes: 'deployment', ribbons: 'timing', tunnel: 'editor', meteors: 'circuit',
};
export const BACKGROUND_FITS = ['cover', 'contain', 'tile', 'center', 'stretch'];
export const DATE_FORMATS = ['iso', 'ko', 'us', 'eu'];
export const LINE_STYLES = ['rectilinear', 'oblique', 'roundRect', 'curve'];
export const DIAGRAM_THEME_IDS = ['classic', 'pastel', 'paper', 'sky', 'ocean', 'mint', 'forest', 'lime', 'lemon', 'apricot', 'coral', 'rose', 'lavender', 'lilac', 'slate', 'stone', 'rainbow', 'spring', 'sunset', 'print', 'blueprint', 'dark', 'midnight', 'navy', 'deepSea', 'teal', 'pine', 'moss', 'olive', 'bronze', 'ember', 'wine', 'plum', 'violet', 'graphite', 'charcoal', 'ink', 'neon', 'aurora', 'chalkboard'];
/** Grid spacing on the page: fine / normal / coarse (Visio "variable grid"). */
export const GRID_SIZES = [5, 10, 15, 20, 25, 40];
export const PAPERS = ['A3', 'A4', 'A5', 'B4', 'B5', 'Letter', 'Legal', 'Tabloid'];
/** Where "Save to database" stores plans (desktop app; Settings › Database). */
export const DB_KINDS = ['none', 'sqlite', 'mariadb', 'mysql', 'postgres', 'mssql'];
export const DB_DEFAULT_PORTS = { mariadb: 3306, mysql: 3306, postgres: 5432, mssql: 1433 };
export const usesDbServer = (kind) => kind === 'mariadb' || kind === 'mysql' || kind === 'postgres' || kind === 'mssql';
/** The names the UI shows for each database kind. */
export const DB_NAMES = { sqlite: 'SQLite', mariadb: 'MariaDB', mysql: 'MySQL', postgres: 'PostgreSQL', mssql: 'SQL Server' };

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
    animation: 'classes',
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
    startCardOpacity: 80,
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
    // The bottom panel (Problems: background model check, IDE style).
    showBottomPanel: true,
    bottomHeight: 180,
    leftWidth: 300,
    rightWidth: 300,
    lastDirectory: null,
    restoreSession: false,
    confirmDelete: true,
    dateFormat: language === 'ko' ? 'iso' : 'us',
    showTime: false,
    statusClock: true,
    showGrid: true,
    showRulers: true,
    showMinimap: true,
    snapToGrid: true,
    gridSize: 10,
    showShadow: true,
    showQuickButtons: true,
    defaultLineStyle: 'rectilinear',
    diagramTheme: 'theme',
    diagramThemeRev: 2,
    diagramFont: '',
    diagramFontSize: 13,
    explorerSort: false,
    toolboxCompact: false,
    leftPanelView: 'toolbox',
    stencilOpen: ['shapes', 'shapes:basic', 'emoji', 'emoji:smileys', 'icons', 'icons:people', 'mine'],
    reparentOnDrop: true,
    autoValidate: false,
    defaultPaper: language === 'ko' ? 'A4' : 'Letter',
    defaultOrientation: 'landscape',
    explorerHeight: 55,
    codegenLanguage: 'java',
    codegenOptions: {},
    reverseLanguage: 'java',
    autoSaveMinutes: 0,
    rowHeight: 26,
    tutorialOffered: false,
    /** The welcome popup at every start (its own check box and Settings › Start page). */
    showWelcome: true,
    tutorialDone: false,
    // Database (Settings › Database). The password is stored only with dbSavePassword;
    // otherwise it is kept for this run of the app only.
    dbKind: 'none',
    dbHost: 'localhost',
    dbPort: null,
    dbName: 'myumlmaker',
    dbUser: '',
    dbFile: '',
    dbSavePassword: false,
    dbPassword: '',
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
  s.animation = ANIMATIONS.includes(s.animation) ? s.animation : LEGACY_ANIMATIONS[s.animation] ?? base.animation;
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
  s.startCardOpacity = Math.round(clamp(s.startCardOpacity, 20, 100, 80));
  s.startLayout = s.startLayout && typeof s.startLayout === 'object' && !Array.isArray(s.startLayout) ? s.startLayout : null;
  s.gridSize = GRID_SIZES.includes(Number(s.gridSize)) ? Number(s.gridSize) : base.gridSize;
  s.defaultLineStyle = LINE_STYLES.includes(s.defaultLineStyle) ? s.defaultLineStyle : base.defaultLineStyle;
  // 'classic' was the default before the diagrams followed the theme: from then it is the user's own choice.
  if (s.diagramTheme === 'classic' && raw?.diagramThemeRev !== 2) s.diagramTheme = base.diagramTheme;
  s.diagramThemeRev = 2;
  s.diagramTheme = s.diagramTheme === 'theme' || DIAGRAM_THEME_IDS.includes(s.diagramTheme) ? s.diagramTheme : base.diagramTheme;
  s.diagramFont = typeof s.diagramFont === 'string' ? s.diagramFont : '';
  s.diagramFontSize = clamp(s.diagramFontSize, 9, 24, base.diagramFontSize);
  s.defaultPaper = PAPERS.includes(s.defaultPaper) ? s.defaultPaper : base.defaultPaper;
  s.defaultOrientation = s.defaultOrientation === 'portrait' ? 'portrait' : 'landscape';
  s.explorerHeight = clamp(s.explorerHeight, 20, 85, base.explorerHeight);
  s.codegenLanguage = typeof s.codegenLanguage === 'string' ? s.codegenLanguage : base.codegenLanguage;
  s.codegenOptions = s.codegenOptions && typeof s.codegenOptions === 'object' ? s.codegenOptions : {};
  s.reverseLanguage = typeof s.reverseLanguage === 'string' ? s.reverseLanguage : base.reverseLanguage;
  s.autoSaveMinutes = [0, 1, 5, 10, 30].includes(Number(s.autoSaveMinutes)) ? Number(s.autoSaveMinutes) : 0;
  for (const key of ['showStartPage', 'showLeftPanel', 'showRightPanel', 'showBottomPanel', 'showStatusBar', 'restoreSession', 'confirmDelete', 'showTime', 'statusClock', 'showGrid', 'showRulers',
    'showMinimap', 'snapToGrid', 'showShadow', 'showQuickButtons', 'explorerSort', 'toolboxCompact', 'reparentOnDrop', 'autoValidate', 'tutorialOffered', 'showWelcome', 'tutorialDone', 'animationOnStartOnly',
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
  // The left panel shows the toolbox or the stencils; the stencil groups that are open (ids such as 'emoji:food').
  s.leftPanelView = ['toolbox', 'stencils'].includes(s.leftPanelView) ? s.leftPanelView : base.leftPanelView;
  s.stencilOpen = Array.isArray(s.stencilOpen) ? [...new Set(s.stencilOpen.filter((id) => typeof id === 'string' && /^[a-z]+(:[a-zA-Z0-9]+)?$/.test(id)))].slice(0, 100) : [...base.stencilOpen];
  s.dbKind = DB_KINDS.includes(s.dbKind) ? s.dbKind : 'none';
  s.dbHost = typeof s.dbHost === 'string' && s.dbHost.trim() ? s.dbHost.trim() : base.dbHost;
  const port = Number(s.dbPort);
  s.dbPort = s.dbPort != null && s.dbPort !== '' && Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  s.dbName = typeof s.dbName === 'string' ? s.dbName.trim() : base.dbName;
  s.dbUser = typeof s.dbUser === 'string' ? s.dbUser : '';
  s.dbFile = typeof s.dbFile === 'string' ? s.dbFile.trim() : '';
  s.dbSavePassword = s.dbSavePassword === true;
  s.dbPassword = s.dbSavePassword && typeof s.dbPassword === 'string' ? s.dbPassword : '';
  return s;
}

/** The port used: the one set, or the usual one of the server kind. */
export const dbPortOf = (settings) => settings.dbPort ?? DB_DEFAULT_PORTS[settings.dbKind] ?? null;

/** Problems that stop a connection (i18n keys), [] when the settings are complete. */
export function dbProblems(settings) {
  const problems = [];
  if (!DB_KINDS.includes(settings.dbKind) || settings.dbKind === 'none') problems.push('db.needKind');
  if (settings.dbKind === 'sqlite' && !String(settings.dbFile ?? '').trim()) problems.push('db.needFile');
  if (usesDbServer(settings.dbKind)) {
    if (!String(settings.dbHost ?? '').trim()) problems.push('db.needHost');
    const name = String(settings.dbName ?? '').trim();
    if (!name) problems.push('db.needName');
    else if (!/^[A-Za-z0-9_$-]+$/.test(name)) problems.push('db.badName');
  }
  return problems;
}

/** Connection settings for the backend (db.rs DbConfig). `password` = the one for this run when it is not saved. */
export function dbConfig(settings, password = '') {
  const server = usesDbServer(settings.dbKind);
  return {
    kind: settings.dbKind,
    host: server ? settings.dbHost : null,
    port: server ? dbPortOf(settings) : null,
    database: server ? settings.dbName : null,
    user: server ? settings.dbUser : null,
    password: server ? (settings.dbSavePassword ? settings.dbPassword : password) || '' : null,
    file: settings.dbKind === 'sqlite' ? settings.dbFile : null,
  };
}

/** "MariaDB · me@localhost:3306/myumlmaker" / "SQLite · C:\…\plans.db" (no password). */
export function dbDescribe(settings) {
  if (settings.dbKind === 'sqlite') return `SQLite · ${settings.dbFile}`;
  if (!usesDbServer(settings.dbKind)) return '';
  return `${DB_NAMES[settings.dbKind]} · ${settings.dbUser ? `${settings.dbUser}@` : ''}${settings.dbHost}:${dbPortOf(settings)}/${settings.dbName}`;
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
export const INSTALL_RESET_KEY = 'myumlmaker.installReset';
/** Stored lists that are the user's own data, kept by a new installation. */
const KEEP_KEYS = [RECENT_KEY, RECENT_DIRS_KEY, SESSION_KEY, MY_SHAPES_KEY, 'myumlmaker.myIcons.v1'];
/** Settings that are the user's data rather than preferences: database connection, background image, tutorial history. */
const KEEP_SETTINGS = ['dbKind', 'dbHost', 'dbPort', 'dbName', 'dbUser', 'dbFile', 'dbSavePassword', 'dbPassword', 'backgroundImage', 'backgroundName', 'lastDirectory', 'tutorialOffered', 'tutorialDone'];

/**
 * After the installer ran (it hands over `token`): every preference goes back to its default —
 * theme, fonts, zoom, panels, view options, popup places, column widths, print choices — while
 * recent files and folders, the open-plan session, the database connection and the background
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
    for (const key of keys) if (key?.startsWith('myumlmaker.') && !KEEP_KEYS.includes(key)) storage.removeItem(key);
    const kept = Object.fromEntries(KEEP_SETTINGS.filter((key) => key in saved).map((key) => [key, saved[key]]));
    if (Object.keys(kept).length) storage.setItem(STORAGE_KEY, JSON.stringify(kept));
    storage.setItem(INSTALL_RESET_KEY, String(token));
    return true;
  } catch {
    return false;
  }
}
