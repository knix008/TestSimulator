// Application settings: defaults, validation, and persistence in localStorage
// (shared by the main window and the popup windows, which watch it). Loaded
// again on the next start.
import { normalizeCustom, THEME_IDS } from '../themes.js';

export const STORAGE_KEY = 'myconcept.settings.v1';
export const RECENT_KEY = 'myconcept.recent.v1';
export const RECENT_DIRS_KEY = 'myconcept.recentDirs.v1';
export const SESSION_KEY = 'myconcept.session.v1';
/** Open page tabs of the last run (restored at the next start). */
export const TABS_KEY = 'myconcept.tabs.v1';
export const PRINT_KEY = 'myconcept.print.v1';

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
export const FONT_SIZE = { min: 9, max: 28 };
/** Zoom of the whole window (View › Zoom, Ctrl + / Ctrl −). */
export const ZOOM = { min: 50, max: 200, step: 10 };
export const ZOOM_STEPS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
/** Narrowest side panels that still show all of their content. */
export const PANEL_MIN = { left: 220, right: 260 };
export const BACKGROUND_KINDS = ['animated', 'image', 'none'];
/** Choices for the start page's automatic background change (seconds; 0 = off). */
export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const ANIMATIONS = [
  'aurora', 'waves', 'particles', 'constellation', 'bubbles', 'gridflow', 'flowchart', 'starfield', 'rain', 'snow',
  'fireflies', 'ripples', 'coderain', 'hexagons', 'orbits', 'lava', 'spiral', 'confetti', 'nodes', 'ribbons',
];
export const BACKGROUND_FITS = ['cover', 'contain', 'tile', 'center', 'stretch'];
/** How dates show in pages and databases. */
export const DATE_STYLES = ['full', 'short', 'iso', 'relative'];
/** Page fonts (Notion's Default / Serif / Mono). */
export const PAGE_FONTS = ['default', 'serif', 'mono'];
/** Where a database row opens: a side panel, a centred panel, or as a full page. */
export const PEEK_MODES = ['side', 'center', 'full'];
/** Minutes between workspace backups (0 = none). */
export const BACKUP_INTERVALS = [0, 10, 30, 60, 240, 1440];
/** Minutes between page history snapshots. */
export const HISTORY_INTERVALS = [0, 2, 5, 10, 30, 60];
export const PAPERS = ['A3', 'A4', 'A5', 'B4', 'B5', 'Letter', 'Legal', 'Tabloid'];
/** Where the workspace is stored (desktop; Settings › Database). SQLite is the default. */
export const DB_KINDS = ['sqlite', 'mysql', 'mariadb', 'postgres', 'mssql'];
export const DB_NAMES = { sqlite: 'SQLite3', mysql: 'MySQL', mariadb: 'MariaDB', postgres: 'PostgreSQL', mssql: 'SQL Server' };
export const DB_DEFAULT_PORTS = { mysql: 3306, mariadb: 3306, postgres: 5432, mssql: 1433 };
export const usesDbServer = (kind) => kind === 'mysql' || kind === 'mariadb' || kind === 'postgres' || kind === 'mssql';
/** Seconds between two looks for other people's changes (live sync). */
export const SYNC_INTERVALS = [1, 2, 3, 5, 10, 30, 60];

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
    // Start page background.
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
    // Start: the start page (cards) or the pages that were open last time.
    showStartPage: true,
    restoreSession: true,
    startShowRecent: true,
    startShowTemplates: true,
    startShowBackground: true,
    startShowTutorialBanner: true,
    startRecentCount: 8,
    startLayout: null,
    startCardOpacity: 80,
    // Panels: the sidebar (left), the page panel (right: outline, comments, backlinks, info) and the status bar.
    showLeftPanel: true,
    showRightPanel: true,
    showBottomPanel: true,
    bottomHeight: 200,
    bottomTab: 'activity',
    rightTab: 'outline',
    showStatusBar: true,
    leftWidth: 260,
    rightWidth: 320,
    statusClock: true,
    confirmDelete: true,
    lastDirectory: null,
    // Editor.
    defaultFont: 'default',
    defaultSmallText: false,
    defaultFullWidth: false,
    spellcheck: false,
    markdownShortcuts: true,
    smartPairs: true,
    showBacklinks: true,
    showComments: true,
    dateStyle: 'full',
    weekStart: 0,
    peekMode: 'side',
    // Workspace file (desktop): null = Documents/MyConcept/workspace.myconcept.
    workspacePath: null,
    // Database (Settings › Database). The password is kept only with dbSavePassword; otherwise for this run.
    dbKind: 'sqlite',
    dbFile: null,
    dbHost: 'localhost',
    dbPort: null,
    dbName: 'myconcept',
    dbUser: '',
    dbSavePassword: false,
    dbPassword: '',
    /** The workspace open in that database (null: the most recent one, or a new one). */
    dbWorkspace: null,
    syncEnabled: true,
    syncSeconds: 2,
    // Local REST API (Settings › API).
    apiEnabled: false,
    // 17650: the address shared form pages (Share form) post their answers to.
    apiPort: 17650,
    formEndpoint: '',
    apiToken: '',
    backupMinutes: 60,
    backupKeep: 20,
    historyMinutes: 10,
    // Printing.
    defaultPaper: language === 'ko' ? 'A4' : 'Letter',
    defaultOrientation: 'portrait',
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

const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);

/** Fills gaps and repairs out-of-range values. */
export function normalizeSettings(raw = {}, language) {
  const base = defaultSettings(raw?.language === 'en' || raw?.language === 'ko' ? raw.language : language === 'en' ? 'en' : 'ko');
  const s = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.language = base.language;
  s.theme = THEME_IDS.includes(s.theme) ? s.theme : base.theme;
  s.customTheme = normalizeCustom(s.customTheme);
  s.fontFamily = typeof s.fontFamily === 'string' ? s.fontFamily : '';
  s.fontSize = clamp(s.fontSize, FONT_SIZE.min, FONT_SIZE.max, base.fontSize);
  s.fontWeight = FONT_WEIGHTS.includes(Number(s.fontWeight)) ? Number(s.fontWeight) : base.fontWeight;
  s.fontStyle = oneOf(s.fontStyle, FONT_STYLES, base.fontStyle);
  s.zoom = clamp(s.zoom, ZOOM.min, ZOOM.max, 100);
  s.backgroundKind = oneOf(s.backgroundKind, BACKGROUND_KINDS, base.backgroundKind);
  s.animation = oneOf(s.animation, ANIMATIONS, base.animation);
  s.animationSpeed = clamp(s.animationSpeed, 0, 300, 100);
  s.animationRandom = s.animationRandom !== false;
  s.animationInterval = ANIMATION_INTERVALS.includes(Number(s.animationInterval)) ? Number(s.animationInterval) : base.animationInterval;
  s.backgroundOpacity = clamp(s.backgroundOpacity, 0, 100, base.backgroundOpacity);
  s.backgroundFit = oneOf(s.backgroundFit, BACKGROUND_FITS, base.backgroundFit);
  s.backgroundImage = typeof s.backgroundImage === 'string' && s.backgroundImage ? s.backgroundImage : null;
  s.lastDirectory = typeof s.lastDirectory === 'string' && s.lastDirectory ? s.lastDirectory : null;
  s.workspacePath = typeof s.workspacePath === 'string' && s.workspacePath ? s.workspacePath : null;
  s.leftWidth = clamp(s.leftWidth, PANEL_MIN.left, 520, base.leftWidth);
  s.rightWidth = clamp(s.rightWidth, PANEL_MIN.right, 640, base.rightWidth);
  s.bottomHeight = clamp(s.bottomHeight, 100, 600, base.bottomHeight);
  s.bottomTab = oneOf(s.bottomTab, ['activity', 'inbox', 'history'], base.bottomTab);
  s.rightTab = oneOf(s.rightTab, ['outline', 'comments', 'backlinks', 'info'], base.rightTab);
  s.startRecentCount = Math.round(clamp(s.startRecentCount, 1, 12, 8));
  s.startCardOpacity = Math.round(clamp(s.startCardOpacity, 20, 100, 80));
  s.startLayout = s.startLayout && typeof s.startLayout === 'object' && !Array.isArray(s.startLayout) ? s.startLayout : null;
  s.defaultFont = oneOf(s.defaultFont, PAGE_FONTS, base.defaultFont);
  s.dateStyle = oneOf(s.dateStyle, DATE_STYLES, base.dateStyle);
  s.weekStart = Number(s.weekStart) === 1 ? 1 : 0;
  s.peekMode = oneOf(s.peekMode, PEEK_MODES, base.peekMode);
  s.backupMinutes = BACKUP_INTERVALS.includes(Number(s.backupMinutes)) ? Number(s.backupMinutes) : base.backupMinutes;
  s.backupKeep = clamp(s.backupKeep, 1, 200, base.backupKeep);
  s.dbKind = DB_KINDS.includes(s.dbKind) ? s.dbKind : base.dbKind;
  s.dbFile = typeof s.dbFile === 'string' && s.dbFile.trim() ? s.dbFile.trim() : null;
  s.dbHost = typeof s.dbHost === 'string' && s.dbHost.trim() ? s.dbHost.trim() : base.dbHost;
  const port = Number(s.dbPort);
  s.dbPort = s.dbPort != null && s.dbPort !== '' && Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  s.dbName = typeof s.dbName === 'string' ? s.dbName.trim() : base.dbName;
  s.dbUser = typeof s.dbUser === 'string' ? s.dbUser : '';
  s.dbSavePassword = s.dbSavePassword === true;
  s.dbPassword = s.dbSavePassword && typeof s.dbPassword === 'string' ? s.dbPassword : '';
  s.dbWorkspace = typeof s.dbWorkspace === 'string' && s.dbWorkspace ? s.dbWorkspace : null;
  s.syncEnabled = s.syncEnabled !== false;
  s.syncSeconds = SYNC_INTERVALS.includes(Number(s.syncSeconds)) ? Number(s.syncSeconds) : base.syncSeconds;
  s.apiEnabled = s.apiEnabled === true;
  s.apiPort = clamp(s.apiPort, 1024, 65535, base.apiPort);
  s.apiToken = typeof s.apiToken === 'string' ? s.apiToken : '';
  s.formEndpoint = typeof s.formEndpoint === 'string' && /^https?:\/\/[^\s]+$/.test(s.formEndpoint.trim()) ? s.formEndpoint.trim().replace(/\/+$/, '') : '';
  s.historyMinutes = HISTORY_INTERVALS.includes(Number(s.historyMinutes)) ? Number(s.historyMinutes) : base.historyMinutes;
  s.defaultPaper = oneOf(s.defaultPaper, PAPERS, base.defaultPaper);
  s.defaultOrientation = s.defaultOrientation === 'landscape' ? 'landscape' : 'portrait';
  for (const key of ['showStartPage', 'restoreSession', 'startShowRecent', 'startShowTemplates', 'startShowBackground', 'startShowTutorialBanner', 'showLeftPanel', 'showRightPanel', 'showBottomPanel', 'showStatusBar',
    'statusClock', 'confirmDelete', 'defaultSmallText', 'defaultFullWidth', 'spellcheck', 'markdownShortcuts', 'smartPairs', 'showBacklinks', 'showComments', 'tutorialOffered', 'showWelcome', 'tutorialDone', 'animationOnStartOnly']) {
    s[key] = typeof s[key] === 'boolean' ? s[key] : base[key];
  }
  for (const key of Object.keys(s)) if (!(key in base)) delete s[key];
  return s;
}

/** The next window zoom step in or out from `value`. */
export function zoomStep(value, direction) {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > value) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  return [...ZOOM_STEPS].reverse().find((step) => step < value) ?? ZOOM_STEPS[0];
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
export const INSTALL_RESET_KEY = 'myconcept.installReset';
/** Stored lists that are the user's own data, kept by a new installation. */
const KEEP_KEYS = [RECENT_KEY, RECENT_DIRS_KEY, SESSION_KEY, TABS_KEY];
/** Settings that are the user's data rather than preferences: the workspace file, background image, tutorial history. */
const KEEP_SETTINGS = ['workspacePath', 'dbKind', 'dbFile', 'dbHost', 'dbPort', 'dbName', 'dbUser', 'dbSavePassword', 'dbPassword', 'dbWorkspace', 'apiEnabled', 'apiPort', 'apiToken', 'formEndpoint', 'backgroundImage', 'backgroundName', 'lastDirectory', 'tutorialOffered', 'tutorialDone'];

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
    for (const key of keys) if (key?.startsWith('myconcept.') && !KEEP_KEYS.includes(key)) storage.removeItem(key);
    const kept = Object.fromEntries(KEEP_SETTINGS.filter((key) => key in saved).map((key) => [key, saved[key]]));
    if (Object.keys(kept).length) storage.setItem(STORAGE_KEY, JSON.stringify(kept));
    storage.setItem(INSTALL_RESET_KEY, String(token));
    return true;
  } catch {
    return false;
  }
}

/** The database's port: the one set, or the usual one of its kind. */
export const dbPortOf = (settings) => settings.dbPort ?? DB_DEFAULT_PORTS[settings.dbKind] ?? null;

/** Problems that stop a connection (i18n keys), [] when the settings are complete. */
export function dbProblems(settings) {
  const problems = [];
  if (!DB_KINDS.includes(settings.dbKind)) problems.push('storage.needKind');
  if (usesDbServer(settings.dbKind)) {
    if (!String(settings.dbHost ?? '').trim()) problems.push('storage.needHost');
    const name = String(settings.dbName ?? '').trim();
    if (!name) problems.push('storage.needName');
    else if (!/^[A-Za-z0-9_$-]+$/.test(name)) problems.push('storage.badName');
  }
  return problems;
}

/** Connection settings for the backend (db.rs DbConfig). `password`: this run's when not saved; `defaultFile`: the default SQLite file. */
export function dbConfig(settings, { password = '', defaultFile = null } = {}) {
  const server = usesDbServer(settings.dbKind);
  return {
    kind: settings.dbKind,
    host: server ? settings.dbHost : null,
    port: server ? dbPortOf(settings) : null,
    database: server ? settings.dbName : null,
    user: server ? settings.dbUser : null,
    password: server ? (settings.dbSavePassword ? settings.dbPassword : password) || '' : null,
    file: settings.dbKind === 'sqlite' ? settings.dbFile || defaultFile : null,
  };
}

/** "SQLite3 · C:\…\workspace.db" / "MariaDB · me@localhost:3306/myconcept" (never the password). */
export function dbDescribe(settings, defaultFile = '') {
  if (settings.dbKind === 'sqlite') return `${DB_NAMES.sqlite} · ${settings.dbFile || defaultFile}`;
  return `${DB_NAMES[settings.dbKind] ?? settings.dbKind} · ${settings.dbUser ? `${settings.dbUser}@` : ''}${settings.dbHost}:${dbPortOf(settings)}/${settings.dbName}`;
}
