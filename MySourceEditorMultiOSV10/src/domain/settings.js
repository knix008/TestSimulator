// Application settings: defaults, validation, and persistence in localStorage (shared by the main window
// and the popup windows, which watch it): appearance, the editor (font, tabs, wrap, white space, rulers, syntax
// colours, completion), files (encodings, line endings, backups), the tools' defaults (find, find in files,
// project filters) and the start page. Per-file state (bookmarks, caret, language) is kept under FILE_PREFS_KEY.
import { normalizeCustom, THEME_IDS } from '../themes.js';
import { PALETTE_IDS } from '../editor/palettes.js';

export const STORAGE_KEY = 'mysrc.settings.v1';
/** Recently opened files: [{ path, title, kind: 'file'|'web', size, at }]. */
export const RECENT_KEY = 'mysrc.recentFiles.v1';
/** Recently opened projects and folders: [{ path, title, kind: 'project'|'folder', at }]. */
export const RECENT_DIRS_KEY = 'mysrc.recentDirs.v1';
/** The files open when the app was closed (reopened on the next start). */
export const SESSION_KEY = 'mysrc.session.v1';
/** Per-file state: { [path]: { bookmarks: [line], caret, lang, at } }. */
export const FILE_PREFS_KEY = 'mysrc.filePrefs.v1';
/** Clips and templates (Source Insight clip window, UltraEdit templates): [{ id, name, trigger, text, lang }]. */
export const TEMPLATES_KEY = 'mysrc.snippets.v1';
/** Projects: [{ id, name, roots: [path], include, exclude, at, web }] and the open one. */
export const PROJECTS_KEY = 'mysrc.projects.v1';
/** Saved keystroke macros: [{ name, steps, at }]. */
export const MACROS_KEY = 'mysrc.macros.v1';
/** User tools (UltraEdit tool configuration): [{ id, name, program, args, cwd, shell, output, save }]. */
export const TOOLS_KEY = 'mysrc.userTools.v1';
/** Saved scripts: [{ id, name, source }]. */
export const SCRIPTS_KEY = 'mysrc.scripts.v1';
/** Remote accounts (FTP / FTPS / SFTP / SSH / Telnet). */
export const REMOTE_KEY = 'mysrc.remote.v1';
/** User languages (UltraEdit wordfiles). */
export const USERLANG_KEY = 'mysrc.userLanguages.v1';

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
export const FONT_SIZE = { min: 9, max: 28 };
export const ZOOM = { min: 50, max: 200, step: 10 };
/** Narrowest side panels that still show all of their content. */
export const PANEL_MIN = { left: 260, right: 300, bottom: 90 };
/** The editor's own text size (px). */
export const EDITOR_FONT = { min: 8, max: 40 };
// The left panel is the explorer (project files, folders, open documents); the right one Source Insight's symbol
// window, relation window, bookmarks, clips and file information; the bottom one the log, search results, the
// context window, tool output and information. Tools are toolbar buttons that open windows of their own.
export const LEFT_TABS = ['explorer'];
export const RIGHT_TABS = ['symbols', 'relations', 'bookmarks', 'clips', 'info'];
export const BOTTOM_TABS = ['messages', 'results', 'context', 'output', 'console', 'info'];
export const EOLS = ['crlf', 'lf', 'cr'];
export const CTRL_CLICK = ['jump', 'cursor'];
/** The bottom panel is never taller than this share of the window. */
export const BOTTOM_MAX_SHARE = 0.6;
export const BACKGROUND_KINDS = ['animated', 'image', 'none'];
/** Choices for the start page's automatic background change (seconds; 0 = off). */
export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
/** The moving backgrounds of the start page (ui/background.js draws each). */
export const ANIMATIONS = [
  'hexRain', 'byteGrid', 'bitStream', 'nibbleWaves', 'entropyBars', 'memoryMap',
  'linkGraph', 'typewriter', 'outlineTree', 'markRain', 'pageStack', 'numbering',
  'tocLeaders', 'inkLines', 'tableCells', 'codeFence', 'figureFrames', 'quoteMarks',
  'letterDrift', 'bookPages', 'mergeStreams', 'cursorBlink',
];
export const BACKGROUND_FITS = ['cover', 'contain', 'tile', 'center', 'stretch'];
export const DATE_FORMATS = ['iso', 'ko', 'us', 'eu'];
/** The speed slider (0–100) times this is the scenes' pace factor: 100 → 3×, 33 → about their own pace. */
export const SPEED_MAX = 3;
export const animationPace = (speed) => (Math.max(0, Math.min(100, Number(speed) || 0)) / 100) * SPEED_MAX;
export const DEFAULT_HASHES = ['crc32', 'md5', 'sha1', 'sha256'];
export const DEFAULT_EXCLUDE = '.git;.svn;.hg;node_modules;target;dist;build;out;bin;obj;.vs;.idea;.vscode;__pycache__;.venv;venv;.gradle;.next;.cache;coverage;*.min.js;*.map;*.lock;*.png;*.jpg;*.jpeg;*.gif;*.ico;*.bmp;*.pdf;*.zip;*.7z;*.gz;*.exe;*.dll;*.so;*.dylib;*.o;*.obj;*.a;*.lib;*.pdb;*.class;*.jar;*.woff;*.woff2;*.ttf;*.otf;*.mp4;*.mp3;*.wav;*.wasm';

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
    theme: 'paper',
    customTheme: normalizeCustom(null),
    fontFamily: '',
    fontSize: 13,
    fontWeight: 400,
    fontStyle: 'normal',
    zoom: 100,
    backgroundKind: 'animated',
    animation: 'codeFence',
    /** 0–100: 100 is the fastest (3× the scenes' own pace), 33 their own pace; see SPEED_MAX. */
    animationSpeed: 33,
    animationSpeedScale: 100,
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
    startShowSamples: true,
    startShowTools: true,
    startShowBackground: true,
    startShowTutorialBanner: true,
    startRecentCount: 8,
    // The start page's cards: where the user moved them (null: the default arrangement), and how opaque they are.
    startLayout: null,
    startCardOpacity: 80,
    showLeftPanel: true,
    showRightPanel: true,
    showStatusBar: true,
    showBottomPanel: true,
    bottomHeight: 190,
    leftWidth: 300,
    rightWidth: 340,
    leftTab: 'explorer',
    rightTab: 'symbols',
    bottomTab: 'messages',
    // ── the editor
    editorFont: '',
    editorFontSize: 14,
    editorLineHeight: 1.5,
    ligatures: false,
    syntaxPalette: 'default',
    symbolColors: true,
    tabSize: 4,
    indentSize: 4,
    useTabs: false,
    wordWrap: false,
    lineNumbers: true,
    bookmarkGutter: true,
    folding: true,
    highlightLine: true,
    showWhitespace: false,
    showTrailing: false,
    showLineEnds: false,
    indentGuides: true,
    rulers: [80],
    autoClose: true,
    bracketMatching: true,
    highlightMatches: true,
    autoComplete: true,
    hoverInfo: true,
    cursorBlink: true,
    spellcheck: false,
    changeBar: true,
    overview: false,
    minimap: true,
    ctrlClick: 'jump',
    overwrite: false,
    // ── files
    defaultEncoding: 'utf-8',
    fallbackEncoding: language === 'ko' ? 'euc-kr' : 'windows-1252',
    defaultEol: 'crlf',
    writeBom: false,
    backupOnSave: false,
    trimOnSave: false,
    finalNewline: false,
    detectChanges: true,
    /** Seconds between automatic saves of changed files (0: off). */
    autoSave: 0,
    openReadonly: false,
    rememberCaret: true,
    largeFileMb: 20,
    // ── the project and the tools
    autoIndex: true,
    contextWindow: true,
    projectInclude: '',
    projectExclude: DEFAULT_EXCLUDE,
    projectMaxFileMb: 8,
    searchHistory: [],
    replaceHistory: [],
    searchCase: false,
    searchWord: false,
    searchRegex: false,
    searchWrap: true,
    findAllLimit: 20000,
    fifInclude: '',
    fifExclude: DEFAULT_EXCLUDE,
    hashAlgorithms: DEFAULT_HASHES,
    compareIgnoreCase: false,
    compareIgnoreSpace: false,
    dateTimeFormat: 'yyyy-MM-dd HH:mm:ss',
    // Explorer tab: favorites ({ path, dir, name }), shown file kinds, hidden files, folded sections
    favorites: [],
    explorerAllFiles: true,
    explorerHidden: false,
    explorerFolded: [],
    // print
    print: null,
    printLineNumbers: true,
    printWrap: true,
    lastDirectory: null,
    restoreSession: true,
    dateFormat: language === 'ko' ? 'iso' : 'us',
    statusClock: true,
    rowHeight: 26,
    explorerHeight: 45,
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

const BOOLEAN_KEYS = ['showStartPage', 'showLeftPanel', 'showRightPanel', 'showBottomPanel', 'showStatusBar', 'restoreSession', 'statusClock',
  'tutorialOffered', 'showWelcome', 'tutorialDone', 'animationOnStartOnly', 'animationRandom',
  'startShowRecent', 'startShowSamples', 'startShowTools', 'startShowBackground', 'startShowTutorialBanner',
  'ligatures', 'symbolColors', 'useTabs', 'wordWrap', 'lineNumbers', 'bookmarkGutter', 'folding', 'highlightLine', 'showWhitespace', 'showTrailing',
  'showLineEnds', 'indentGuides', 'autoClose', 'bracketMatching', 'highlightMatches', 'autoComplete', 'hoverInfo', 'cursorBlink', 'spellcheck', 'overwrite', 'changeBar', 'overview', 'minimap',
  'writeBom', 'backupOnSave', 'trimOnSave', 'finalNewline', 'detectChanges', 'openReadonly', 'rememberCaret', 'autoIndex', 'contextWindow',
  'searchCase', 'searchWord', 'searchRegex', 'searchWrap', 'compareIgnoreCase', 'compareIgnoreSpace', 'explorerAllFiles', 'explorerHidden',
  'printLineNumbers', 'printWrap'];
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const str = (value, fallback = '') => (typeof value === 'string' ? value : fallback);

/** Fills gaps and repairs out-of-range values. */
export function normalizeSettings(raw = {}, language) {
  const base = defaultSettings(raw?.language === 'en' || raw?.language === 'ko' ? raw.language : language === 'en' ? 'en' : 'ko');
  const s = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.language = base.language;
  s.theme = THEME_IDS.includes(s.theme) ? s.theme : base.theme;
  s.customTheme = normalizeCustom(s.customTheme);
  s.fontFamily = str(s.fontFamily);
  s.fontSize = clamp(s.fontSize, FONT_SIZE.min, FONT_SIZE.max, base.fontSize);
  s.fontWeight = FONT_WEIGHTS.includes(Number(s.fontWeight)) ? Number(s.fontWeight) : base.fontWeight;
  s.fontStyle = FONT_STYLES.includes(s.fontStyle) ? s.fontStyle : base.fontStyle;
  s.zoom = clamp(s.zoom, ZOOM.min, ZOOM.max, 100);
  s.backgroundKind = BACKGROUND_KINDS.includes(s.backgroundKind) ? s.backgroundKind : base.backgroundKind;
  s.animation = ANIMATIONS.includes(s.animation) ? s.animation : base.animation;
  s.animationSpeedScale = 100;
  s.animationSpeed = clamp(s.animationSpeed, 0, 100, base.animationSpeed);
  s.animationInterval = ANIMATION_INTERVALS.includes(Number(s.animationInterval)) ? Number(s.animationInterval) : base.animationInterval;
  s.backgroundOpacity = clamp(s.backgroundOpacity, 0, 100, base.backgroundOpacity);
  s.backgroundFit = BACKGROUND_FITS.includes(s.backgroundFit) ? s.backgroundFit : base.backgroundFit;
  s.backgroundImage = typeof s.backgroundImage === 'string' && s.backgroundImage ? s.backgroundImage : null;
  s.lastDirectory = typeof s.lastDirectory === 'string' && s.lastDirectory ? s.lastDirectory : null;
  s.leftWidth = clamp(s.leftWidth, PANEL_MIN.left, 900, base.leftWidth);
  s.rightWidth = clamp(s.rightWidth, PANEL_MIN.right, 900, base.rightWidth);
  s.bottomHeight = clamp(s.bottomHeight, PANEL_MIN.bottom, 2000, base.bottomHeight);
  s.leftTab = oneOf(s.leftTab, LEFT_TABS, base.leftTab);
  s.rightTab = oneOf(s.rightTab, RIGHT_TABS, base.rightTab);
  s.bottomTab = oneOf(s.bottomTab, BOTTOM_TABS, base.bottomTab);
  s.favorites = Array.isArray(s.favorites) ? s.favorites.filter((f) => f && typeof f.path === 'string' && f.path).slice(0, 200) : [];
  s.explorerFolded = Array.isArray(s.explorerFolded) ? s.explorerFolded.filter((x) => typeof x === 'string') : [];
  s.editorFont = str(s.editorFont);
  s.editorFontSize = clamp(s.editorFontSize, EDITOR_FONT.min, EDITOR_FONT.max, base.editorFontSize);
  s.editorLineHeight = Math.min(3, Math.max(1, Number(s.editorLineHeight) || base.editorLineHeight));
  s.syntaxPalette = oneOf(s.syntaxPalette, PALETTE_IDS, 'default');
  s.tabSize = clamp(s.tabSize, 1, 16, 4);
  s.indentSize = clamp(s.indentSize, 1, 16, s.tabSize);
  s.rulers = Array.isArray(s.rulers) ? s.rulers.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n < 1000).slice(0, 6) : [80];
  s.ctrlClick = oneOf(s.ctrlClick, CTRL_CLICK, 'jump');
  s.defaultEncoding = str(s.defaultEncoding, 'utf-8') || 'utf-8';
  s.fallbackEncoding = str(s.fallbackEncoding, base.fallbackEncoding) || base.fallbackEncoding;
  s.defaultEol = oneOf(s.defaultEol, EOLS, 'crlf');
  s.autoSave = clamp(s.autoSave, 0, 3600, 0);
  s.largeFileMb = clamp(s.largeFileMb, 1, 2048, 20);
  s.projectInclude = str(s.projectInclude);
  s.projectExclude = str(s.projectExclude, DEFAULT_EXCLUDE);
  s.projectMaxFileMb = clamp(s.projectMaxFileMb, 1, 256, 8);
  s.searchHistory = Array.isArray(s.searchHistory) ? s.searchHistory.filter((x) => typeof x === 'string').slice(0, 30) : [];
  s.replaceHistory = Array.isArray(s.replaceHistory) ? s.replaceHistory.filter((x) => typeof x === 'string').slice(0, 30) : [];
  s.findAllLimit = clamp(s.findAllLimit, 10, 1000000, 20000);
  s.fifInclude = str(s.fifInclude);
  s.fifExclude = str(s.fifExclude, DEFAULT_EXCLUDE);
  s.hashAlgorithms = Array.isArray(s.hashAlgorithms) && s.hashAlgorithms.length ? s.hashAlgorithms.filter((x) => typeof x === 'string') : DEFAULT_HASHES;
  s.dateTimeFormat = str(s.dateTimeFormat, base.dateTimeFormat) || base.dateTimeFormat;
  s.dateFormat = DATE_FORMATS.includes(s.dateFormat) ? s.dateFormat : base.dateFormat;
  s.rowHeight = clamp(s.rowHeight, 20, 44, 26);
  s.explorerHeight = clamp(s.explorerHeight, 20, 85, base.explorerHeight);
  s.startRecentCount = clamp(s.startRecentCount, 1, 10, 8);
  s.startCardOpacity = clamp(s.startCardOpacity, 20, 100, 80);
  s.startLayout = s.startLayout && typeof s.startLayout === 'object' && !Array.isArray(s.startLayout) ? s.startLayout : null;
  for (const key of BOOLEAN_KEYS) s[key] = typeof s[key] === 'boolean' ? s[key] : base[key];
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
export const INSTALL_RESET_KEY = 'mysrc.installReset';
/** Stored lists that are the user's own data, kept by a new installation. */
const KEEP_KEYS = [RECENT_KEY, RECENT_DIRS_KEY, SESSION_KEY, FILE_PREFS_KEY, TEMPLATES_KEY, PROJECTS_KEY, MACROS_KEY, TOOLS_KEY, SCRIPTS_KEY];
/** Settings that are the user's data rather than preferences. */
const KEEP_SETTINGS = ['backgroundImage', 'backgroundName', 'lastDirectory', 'tutorialOffered', 'tutorialDone', 'favorites', 'searchHistory', 'replaceHistory'];

/**
 * After the installer ran (it hands over `token`): every preference goes back to its default while
 * the recent files, projects, the session, bookmarks, clips, macros, tools and the background image stay.
 */
export function resetForNewInstall(storage, token) {
  if (!storage || !token) return false;
  try {
    if (storage.getItem(INSTALL_RESET_KEY) === String(token)) return false;
    let saved = {};
    try { saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}') ?? {}; } catch { /* unreadable: nothing to keep */ }
    const keys = [];
    for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
    for (const key of keys) if (key?.startsWith('mysrc.') && !KEEP_KEYS.includes(key)) storage.removeItem(key);
    const kept = Object.fromEntries(KEEP_SETTINGS.filter((key) => key in saved).map((key) => [key, saved[key]]));
    if (Object.keys(kept).length) storage.setItem(STORAGE_KEY, JSON.stringify(kept));
    storage.setItem(INSTALL_RESET_KEY, String(token));
    return true;
  } catch {
    return false;
  }
}

const loadJsonKey = (storage, key, fallback) => { try { return JSON.parse(storage?.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } };
const saveJsonKey = (storage, key, value) => { try { storage?.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
/** The lists the app keeps besides the settings (projects, clips, macros, tools, scripts). */
export const loadList = (key, storage = globalThis.localStorage) => { const v = loadJsonKey(storage, key, []); return Array.isArray(v) ? v : []; };
export const saveList = (key, list, storage = globalThis.localStorage) => saveJsonKey(storage, key, list);
