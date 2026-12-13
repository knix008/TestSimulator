// Application settings: defaults, validation, and persistence in localStorage
// (shared by the main window and the popup windows, which watch it). Loaded
// again on the next start.
import { normalizeCustom, THEME_IDS } from '../themes.js';
import { POPUP_DEFAULT, POPUP_MS, SCREEN_MS, TRANSITION_DEPTHS, TRANSITION_EASES, TRANSITION_KINDS } from '../ui/transition.js';

export const STORAGE_KEY = 'mymdshare.settings.v1';
export const RECENT_KEY = 'mymdshare.recent.v1';
export const RECENT_DIRS_KEY = 'mymdshare.recentDirs.v1';
export const SESSION_KEY = 'mymdshare.session.v1';
export const PRINT_KEY = 'mymdshare.print.v1';
/** Vaults opened before (newest first): { path, name, kind: 'desktop' | 'browser' | 'folder', id }. */
export const VAULTS_KEY = 'mymdshare.vaults.v1';

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
export const FONT_SIZE = { min: 9, max: 28 };
export const ZOOM = { min: 50, max: 200, step: 10 };
/** Narrowest side panels that still show all of their content. */
/** The left and right panels always have the same width (one value, either splitter changes both). */
export const PANEL_MIN = { left: 300, right: 300, bottom: 120 };
export const BOTTOM_MAX = 600;
export const BOTTOM_PANES = ['tasks', 'unresolved', 'log'];
export const PANEL_MAX = 600;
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

// ───────────────────────── notes
/** The view a note opens in. */
export const NOTE_MODES = ['live', 'source', 'reading'];
/** How the note's properties (front matter) show in the editor. */
export const PROPERTY_DISPLAY = ['visible', 'hidden', 'source'];
export const NEW_NOTE_LOCATIONS = ['root', 'current', 'folder'];
export const ATTACHMENT_LOCATIONS = ['root', 'current', 'subfolder', 'folder'];
export const LINK_FORMATS = ['shortest', 'relative', 'absolute'];
export const DELETE_MODES = ['vault', 'system', 'permanent'];
export const TAB_SIZES = [2, 4, 8];
export const LINE_HEIGHTS = [1.3, 1.5, 1.7, 2];
export const RECOVERY_MINUTES = [1, 5, 10, 30];
export const RECOVERY_DAYS = [1, 3, 7, 30, 90];
export const EDITOR_FONT_SIZE = { min: 10, max: 32 };
/**
 * The core plugins: features the user can switch off (Settings › Plugins). The value is the default.
 * A switched-off plugin hides its panel, its commands and its toolbar button.
 */
export const CORE_PLUGINS = {
  fileExplorer: true, search: true, quickSwitcher: true, commandPalette: true, graph: true, backlinks: true, outgoing: true,
  outline: true, tags: true, properties: true, bookmarks: true, canvas: true, pagePreview: true, dailyNotes: true, templates: true,
  noteComposer: true, slides: true, audioRecorder: true, wordCount: true, fileRecovery: true, workspaces: true, uniqueNote: true,
  randomNote: true, share: true, bases: true, footnotes: true, allProperties: true, webViewer: true,
};
export const PLUGIN_ICONS = {
  fileExplorer: 'files', search: 'searchPane', quickSwitcher: 'switcher', commandPalette: 'commandPalette', graph: 'graph', backlinks: 'backlinks',
  outgoing: 'outgoing', outline: 'outline', tags: 'tagPane', properties: 'properties', bookmarks: 'bookmark', canvas: 'canvas', pagePreview: 'embed',
  dailyNotes: 'daily', templates: 'templates', noteComposer: 'merge', slides: 'slides', audioRecorder: 'audioRecord', wordCount: 'wordCount',
  fileRecovery: 'recovery', workspaces: 'workspace', uniqueNote: 'unique', randomNote: 'random', share: 'website', bases: 'database',
  footnotes: 'footnote', allProperties: 'properties', webViewer: 'globe',
};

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
    // The start page's moving background: how strongly it shows (10–100 %); the cards stay as they are.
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
    showBottomPanel: true,
    bottomHeight: 200,
    bottomPane: 'tasks',
    showDoneTasks: false,
    leftWidth: 300,
    rightWidth: 300,
    /** The pane shown in each side panel (notes/panes.js LEFT_PANES, RIGHT_PANES). */
    leftPane: 'files',
    rightPane: 'backlinks',
    /** A second pane under the first in a side panel ('' = none), and the first pane's share of the height. */
    leftSplit: '',
    rightSplit: '',
    leftSplitRatio: 0.5,
    rightSplitRatio: 0.5,
    lastDirectory: null,
    /** Open the last vault (and its tabs) at start instead of the start page's choice. */
    restoreSession: true,
    confirmDelete: true,
    dateFormat: language === 'ko' ? 'iso' : 'us',
    statusClock: true,
    rowHeight: 26,
    // Editor
    noteMode: 'live',
    // The Markdown bar above each note: icons with their syntax, icons only, or hidden.
    markdownBar: 'full',
    readableLineLength: true,
    showLineNumbers: false,
    spellcheck: false,
    foldHeading: true,
    foldIndent: true,
    autoPair: true,
    smartLists: true,
    tabSize: 4,
    indentWithTabs: true,
    propertyDisplay: 'visible',
    strictLineBreaks: false,
    editorFontFamily: '',
    editorFontSize: 16,
    lineHeight: 1.5,
    showInlineTitle: true,
    showIndentGuides: true,
    // Vim key bindings in the editor (normal, insert and visual modes, ":" commands)
    vimMode: false,
    // The links to a note listed again under its text
    backlinksInDocument: false,
    // Files and links
    newNoteLocation: 'root',
    newNoteFolder: '',
    attachmentLocation: 'root',
    attachmentFolder: 'attachments',
    attachmentSubfolder: 'attachments',
    linkFormat: 'shortest',
    useWikiLinks: true,
    autoUpdateLinks: true,
    deleteMode: 'vault',
    showAllFiles: true,
    excludedFiles: [],
    // Daily notes, templates, unique notes
    dailyFormat: 'YYYY-MM-DD',
    dailyFolder: '',
    dailyTemplate: '',
    openDailyOnStart: false,
    templatesFolder: 'Templates',
    templateDateFormat: 'YYYY-MM-DD',
    templateTimeFormat: 'HH:mm',
    uniquePrefix: 'YYYYMMDDHHmm',
    uniqueFolder: '',
    uniqueTemplate: '',
    // File recovery
    recoveryMinutes: 5,
    recoveryDays: 7,
    // Core plugins and the user's own shortcuts ({ commandId: 'Ctrl+Shift+K' | '' })
    plugins: { ...CORE_PLUGINS },
    hotkeys: {},
    // CSS snippets: [{ name, css, on }] added to the page when on (Settings › CSS snippets)
    cssSnippets: [],
    // Web viewer: links to web pages open in a tab of the program
    webLinksInApp: false,
    // Audio recorder: webm or wav
    audioFormat: 'webm',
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
  s.bottomHeight = clamp(s.bottomHeight, PANEL_MIN.bottom, BOTTOM_MAX, base.bottomHeight);
  s.bottomPane = BOTTOM_PANES.includes(s.bottomPane) ? s.bottomPane : base.bottomPane;
  s.dateFormat = DATE_FORMATS.includes(s.dateFormat) ? s.dateFormat : base.dateFormat;
  s.leftPane = ['files', 'search', 'bookmarks', 'tags', 'allprops'].includes(s.leftPane) ? s.leftPane : base.leftPane;
  s.rightPane = ['backlinks', 'outgoing', 'outline', 'properties', 'footnotes', 'localgraph', 'inspector'].includes(s.rightPane) ? s.rightPane : base.rightPane;
  s.leftSplit = ['files', 'search', 'bookmarks', 'tags', 'allprops'].includes(s.leftSplit) ? s.leftSplit : '';
  s.rightSplit = ['backlinks', 'outgoing', 'outline', 'properties', 'footnotes', 'localgraph', 'inspector'].includes(s.rightSplit) ? s.rightSplit : '';
  s.leftSplitRatio = clamp(s.leftSplitRatio, 0.15, 0.85, 0.5);
  s.rightSplitRatio = clamp(s.rightSplitRatio, 0.15, 0.85, 0.5);
  s.rowHeight = clamp(s.rowHeight, 20, 44, 26);
  s.startRecentCount = Math.round(clamp(s.startRecentCount, 1, 10, 8));
  s.startBackgroundOpacity = Math.round(clamp(s.startBackgroundOpacity, 10, 100, 100));
  delete s.startCardOpacity;
  s.startLayout = s.startLayout && typeof s.startLayout === 'object' && !Array.isArray(s.startLayout) ? s.startLayout : null;
  const pick = (key, list) => { s[key] = list.includes(s[key]) ? s[key] : base[key]; };
  pick('noteMode', NOTE_MODES);
  pick('markdownBar', ['full', 'icons', 'off']);
  pick('propertyDisplay', PROPERTY_DISPLAY);
  pick('newNoteLocation', NEW_NOTE_LOCATIONS);
  pick('attachmentLocation', ATTACHMENT_LOCATIONS);
  pick('linkFormat', LINK_FORMATS);
  pick('deleteMode', DELETE_MODES);
  s.tabSize = TAB_SIZES.includes(Number(s.tabSize)) ? Number(s.tabSize) : base.tabSize;
  s.lineHeight = LINE_HEIGHTS.includes(Number(s.lineHeight)) ? Number(s.lineHeight) : base.lineHeight;
  s.recoveryMinutes = RECOVERY_MINUTES.includes(Number(s.recoveryMinutes)) ? Number(s.recoveryMinutes) : base.recoveryMinutes;
  s.recoveryDays = RECOVERY_DAYS.includes(Number(s.recoveryDays)) ? Number(s.recoveryDays) : base.recoveryDays;
  s.editorFontSize = clamp(s.editorFontSize, EDITOR_FONT_SIZE.min, EDITOR_FONT_SIZE.max, base.editorFontSize);
  s.audioFormat = s.audioFormat === 'wav' ? 'wav' : 'webm';
  for (const key of ['editorFontFamily', 'newNoteFolder', 'attachmentFolder', 'attachmentSubfolder', 'dailyFormat', 'dailyFolder', 'dailyTemplate', 'templatesFolder',
    'templateDateFormat', 'templateTimeFormat', 'uniquePrefix', 'uniqueFolder', 'uniqueTemplate']) {
    s[key] = typeof s[key] === 'string' ? s[key].trim() : base[key];
  }
  if (!s.dailyFormat) s.dailyFormat = base.dailyFormat;
  if (!s.uniquePrefix) s.uniquePrefix = base.uniquePrefix;
  s.excludedFiles = Array.isArray(s.excludedFiles) ? s.excludedFiles.filter((item) => typeof item === 'string' && item.trim()).slice(0, 200) : [];
  const plugins = s.plugins && typeof s.plugins === 'object' ? s.plugins : {};
  s.plugins = Object.fromEntries(Object.keys(CORE_PLUGINS).map((key) => [key, typeof plugins[key] === 'boolean' ? plugins[key] : CORE_PLUGINS[key]]));
  s.cssSnippets = (Array.isArray(s.cssSnippets) ? s.cssSnippets : []).filter((x) => x && typeof x === 'object').slice(0, 50)
    .map((x, k) => ({ name: String(x.name ?? '').slice(0, 60) || `snippet-${k + 1}`, css: String(x.css ?? '').slice(0, 100000), on: x.on !== false }));
  const hotkeys = s.hotkeys && typeof s.hotkeys === 'object' && !Array.isArray(s.hotkeys) ? s.hotkeys : {};
  s.hotkeys = Object.fromEntries(Object.entries(hotkeys).filter(([id, keys]) => /^[\w:.-]+$/.test(id) && typeof keys === 'string' && keys.length < 40));
  for (const key of ['showStartPage', 'showLeftPanel', 'showRightPanel', 'showBottomPanel', 'showDoneTasks', 'showStatusBar', 'restoreSession', 'confirmDelete', 'statusClock', 'tutorialOffered', 'showWelcome',
    'tutorialDone', 'animationOnStartOnly', 'startShowRecent', 'startShowFolders', 'startShowSamples', 'startShowBackground', 'startShowTransition', 'startShowTutorialBanner',
    'readableLineLength', 'showLineNumbers', 'spellcheck', 'foldHeading', 'foldIndent', 'autoPair', 'smartLists', 'indentWithTabs', 'strictLineBreaks', 'showInlineTitle',
    'showIndentGuides', 'vimMode', 'backlinksInDocument', 'useWikiLinks', 'autoUpdateLinks', 'webLinksInApp', 'showAllFiles', 'openDailyOnStart']) {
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

// ───────────────────────── a new installation

/** Remembers which installation's reset was done (the installer leaves a new token each time). */
export const INSTALL_RESET_KEY = 'mymdshare.installReset';
/** Stored lists that are the user's own data, kept by a new installation. */
const KEEP_KEYS = [RECENT_KEY, RECENT_DIRS_KEY, SESSION_KEY, VAULTS_KEY];
/** Settings that are the user's data rather than preferences: background image, own shortcuts, tutorial history. */
const KEEP_SETTINGS = ['hotkeys', 'backgroundImage', 'backgroundName', 'lastDirectory', 'tutorialOffered', 'tutorialDone'];

/**
 * After the installer ran (it hands over `token`): every preference goes back to its default —
 * theme, fonts, zoom, panels, view options, popup places, column widths, print choices — while
 * recent vaults and files, the open-vault session, the user's shortcuts and the background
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
    for (const key of keys) if (key?.startsWith('mymdshare.') && !KEEP_KEYS.includes(key)) storage.removeItem(key);
    const kept = Object.fromEntries(KEEP_SETTINGS.filter((key) => key in saved).map((key) => [key, saved[key]]));
    if (Object.keys(kept).length) storage.setItem(STORAGE_KEY, JSON.stringify(kept));
    storage.setItem(INSTALL_RESET_KEY, String(token));
    return true;
  } catch {
    return false;
  }
}
