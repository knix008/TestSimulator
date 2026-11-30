// Application settings: defaults, validation, and persistence in localStorage (shared by the main window and the
// popup windows, which watch it): appearance, editors, requests (timeouts, SSL, redirects, headers the app adds),
// proxy, history, the panels, code snippets and the start page. The workspace data itself (collections,
// environments, history ...) is not here but in the store (domain/store.js).
import { normalizeCustom, THEME_IDS } from '../themes.js';
import { PALETTE_IDS } from '../editor/palettes.js';

export const STORAGE_KEY = 'mypm.settings.v1';
/** Recently opened files and folders (the recent popup). */
export const RECENT_KEY = 'mypm.recentFiles.v1';
export const RECENT_DIRS_KEY = 'mypm.recentDirs.v1';

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
export const FONT_SIZE = { min: 9, max: 28 };
export const ZOOM = { min: 50, max: 200, step: 10 };
/** Narrowest side panels that still show all of their content. */
export const PANEL_MIN = { left: 260, right: 300, bottom: 90 };
/** The editor's own text size (px). */
export const EDITOR_FONT = { min: 9, max: 28 };
export const SIDEBAR_SECTIONS = ['collections', 'environments', 'history', 'apis', 'mocks', 'monitors', 'flows', 'captures'];
export const RIGHT_TABS = ['docs', 'code', 'info', 'variables'];
export const BOTTOM_TABS = ['console', 'messages', 'tests', 'info'];
export const HTTP_VERSIONS = ['auto', 'http1', 'http2'];
export const PROXY_MODES = ['none', 'system', 'custom'];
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
  'letterDrift', 'bookPages', 'mergeStreams', 'cursorBlink', 'requestFlow', 'statusCodes',
];
export const BACKGROUND_FITS = ['cover', 'contain', 'tile', 'center', 'stretch'];
export const DATE_FORMATS = ['iso', 'ko', 'us', 'eu'];
/** The speed slider (0–100) times this is the scenes' pace factor: 100 → 3×, 33 → about their own pace. */
export const SPEED_MAX = 3;
export const animationPace = (speed) => (Math.max(0, Math.min(100, Number(speed) || 0)) / 100) * SPEED_MAX;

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
    sidebarSection: 'collections',
    sidebarOpen: [],
    favoriteCollections: [],
    rightTab: 'docs',
    bottomTab: 'console',
    editorFont: '',
    editorFontSize: 13,
    editorLineHeight: 1.5,
    ligatures: false,
    syntaxPalette: 'default',
    indentSize: 2,
    indentType: 'space',
    editorWrap: false,
    responseWrap: true,
    requestTimeout: 0,
    maxResponseSizeMb: 50,
    sslVerification: true,
    followRedirects: true,
    maxRedirects: 10,
    httpVersion: 'auto',
    sendNoCacheHeader: true,
    sendRequestToken: true,
    userAgent: '',
    cookies: true,
    cookieAllowlist: [],
    scriptTimeout: 30000,
    trimKeys: false,
    proxyMode: 'none',
    proxyUrl: '',
    proxyAuth: false,
    proxyUser: '',
    proxyPassword: '',
    proxyBypass: 'localhost, 127.0.0.1',
    capturePort: 5555,
    saveHistory: true,
    historyResponses: true,
    previewTabs: true,
    restoreTabs: true,
    responseLayout: 'bottom',
    responseHeightShare: 0.5,
    responseWidthShare: 0.5,
    lastRequestPart: 'params',
    consoleTimestamps: true,
    mqttPacketLog: false,
    monitorsEnabled: true,
    codeLanguage: 'curl',
    codeVariant: 'curl',
    codeResolveVars: true,
    codeOptions: {},
    importFolderStrategy: 'tags',
    workspace: null,
    samplesOffered: false,
    print: null,
    lastDirectory: null,
    dateFormat: language === 'ko' ? 'iso' : 'us',
    statusClock: true,
    rowHeight: 26,
    tutorialOffered: false,
    /** The welcome popup at every start (its own check box and Settings > Start page). */
    showWelcome: true,
    tutorialDone: false,
  };
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

const BOOLEAN_KEYS = ['showStartPage', 'showLeftPanel', 'showRightPanel', 'showBottomPanel', 'showStatusBar', 'statusClock',
  'tutorialOffered', 'showWelcome', 'tutorialDone', 'animationOnStartOnly', 'animationRandom',
  'startShowRecent', 'startShowSamples', 'startShowTools', 'startShowBackground', 'startShowTutorialBanner',
  'ligatures', 'editorWrap', 'responseWrap', 'sslVerification', 'followRedirects', 'sendNoCacheHeader', 'sendRequestToken', 'cookies', 'trimKeys',
  'proxyAuth', 'saveHistory', 'historyResponses', 'previewTabs', 'restoreTabs', 'consoleTimestamps', 'mqttPacketLog', 'monitorsEnabled', 'codeResolveVars', 'samplesOffered'];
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
  s.sidebarSection = oneOf(s.sidebarSection, SIDEBAR_SECTIONS, base.sidebarSection);
  s.rightTab = oneOf(s.rightTab, RIGHT_TABS, base.rightTab);
  s.bottomTab = oneOf(s.bottomTab, BOTTOM_TABS, base.bottomTab);
  s.sidebarOpen = Array.isArray(s.sidebarOpen) ? s.sidebarOpen.filter((x) => typeof x === 'string').slice(-2000) : [];
  s.favoriteCollections = Array.isArray(s.favoriteCollections) ? s.favoriteCollections.filter((x) => typeof x === 'string') : [];
  s.cookieAllowlist = Array.isArray(s.cookieAllowlist) ? s.cookieAllowlist.filter((x) => typeof x === 'string') : [];
  s.editorFont = str(s.editorFont);
  s.editorFontSize = clamp(s.editorFontSize, EDITOR_FONT.min, EDITOR_FONT.max, base.editorFontSize);
  s.editorLineHeight = Math.min(3, Math.max(1, Number(s.editorLineHeight) || base.editorLineHeight));
  s.syntaxPalette = oneOf(s.syntaxPalette, PALETTE_IDS, 'default');
  s.indentSize = clamp(s.indentSize, 1, 8, 2);
  s.indentType = oneOf(s.indentType, ['space', 'tab'], 'space');
  s.requestTimeout = clamp(s.requestTimeout, 0, 3600000, 0);
  s.maxResponseSizeMb = clamp(s.maxResponseSizeMb, 1, 2048, 50);
  s.maxRedirects = clamp(s.maxRedirects, 0, 100, 10);
  s.scriptTimeout = clamp(s.scriptTimeout, 1000, 600000, 30000);
  s.httpVersion = oneOf(s.httpVersion, HTTP_VERSIONS, 'auto');
  s.proxyMode = oneOf(s.proxyMode, PROXY_MODES, 'none');
  s.proxyUrl = str(s.proxyUrl); s.proxyUser = str(s.proxyUser); s.proxyPassword = str(s.proxyPassword); s.proxyBypass = str(s.proxyBypass, base.proxyBypass); s.userAgent = str(s.userAgent);
  s.capturePort = clamp(s.capturePort, 1, 65535, 5555);
  s.responseLayout = oneOf(s.responseLayout, ['bottom', 'side'], 'bottom');
  s.responseHeightShare = Math.min(0.85, Math.max(0.15, Number(s.responseHeightShare) || 0.5));
  s.responseWidthShare = Math.min(0.85, Math.max(0.15, Number(s.responseWidthShare) || 0.5));
  s.codeLanguage = str(s.codeLanguage, 'curl') || 'curl';
  s.codeVariant = str(s.codeVariant, 'curl') || 'curl';
  s.codeOptions = s.codeOptions && typeof s.codeOptions === 'object' ? s.codeOptions : {};
  s.importFolderStrategy = oneOf(s.importFolderStrategy, ['tags', 'paths'], 'tags');
  s.workspace = typeof s.workspace === 'string' ? s.workspace : null;
  s.dateFormat = DATE_FORMATS.includes(s.dateFormat) ? s.dateFormat : base.dateFormat;
  s.rowHeight = clamp(s.rowHeight, 20, 44, 26);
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
export const INSTALL_RESET_KEY = 'mypm.installReset';
/** Stored lists that are the user's own data, kept by a new installation. */
const KEEP_KEYS = [];
/** Settings that are the user's data rather than preferences. */
const KEEP_SETTINGS = ['backgroundImage', 'backgroundName', 'lastDirectory', 'tutorialOffered', 'tutorialDone', 'workspace', 'samplesOffered', 'sidebarOpen', 'favoriteCollections', 'cookieAllowlist'];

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
    for (const key of keys) if (key?.startsWith('mypm.') && !KEEP_KEYS.includes(key)) storage.removeItem(key);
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
