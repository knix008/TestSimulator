// Preferences: one object in localStorage ("myomnidocs.settings"), always read through normalizeSettings
// so a missing, old or broken value falls back to its default.
import { UI_ZOOMS } from '../uizoom.js';
import { THEME_IDS, normalizeCustom } from '../themes.js';

export const STORAGE_KEY = 'myomnidocs.settings';

export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const ANIMATIONS = [
  'aurora', 'waves', 'particles', 'constellation', 'bubbles', 'gridflow', 'flowchart', 'starfield', 'rain', 'snow',
  'fireflies', 'ripples', 'coderain', 'hexagons', 'orbits', 'lava', 'spiral', 'confetti', 'nodes', 'ribbons',
  'bezier', 'shapes', 'mesh', 'selection',
];
/** Units for page sizes and margins in the dialogs. */
export const UNITS = ['mm', 'cm', 'in', 'pt'];
export const TOC_LEADERS = ['dots', 'dashes', 'line', 'none'];
export const LEFT_TABS = ['outline', 'master', 'pages', 'objects', 'find', 'insert'];
export const BOTTOM_TABS = ['history', 'comments', 'problems', 'stats'];
export const RIGHT_TABS = ['format', 'layout', 'document', 'review'];
/** The 3D transitions between the start page and the editor (ui/transition.js). */
// The screen change between the start page and the editor (ui/transition.js plays them).
export const TRANSITIONS = ['flip', 'flipUp', 'cube', 'cubeUp', 'carousel', 'door', 'swing', 'page', 'fold', 'zoom', 'tilt', 'spin', 'slide', 'random', 'none'];
export const TRANSITION_EASES = ['smooth', 'soft', 'snappy', 'spring', 'linear'];
export const TRANSITION_DEPTHS = ['near', 'normal', 'far'];
export const SAVE_FORMATS = ['odocx', 'docx', 'doc', 'odt', 'rtf', 'html', 'md', 'txt'];
export const PAPERS = {
  a4: [210, 297], a5: [148, 210], a3: [297, 420], b5: [176, 250], b4: [250, 353], letter: [215.9, 279.4], legal: [215.9, 355.6], executive: [184.2, 266.7], tabloid: [279.4, 431.8],
};

export const DEFAULTS = Object.freeze({
  language: 'ko',
  theme: 'light',
  customTheme: null,
  // UI font
  fontFamily: '',
  // The size of the whole interface (per cent, uizoom.js), and the high-contrast themes when the system asks for contrast.
  uiZoom: 100,
  followContrast: true,
  fontSize: 13,
  fontWeight: 400,
  fontStyle: 'normal',
  // new documents
  docFont: '',
  docFontSize: 11,
  paper: 'a4',
  unit: 'mm',
  author: '',
  saveFormat: 'odocx',
  autosaveMinutes: 0,
  restoreSession: true,
  // Desktop: a document opened from the file manager gets a window of its own, or a tab of the running window.
  openIn: 'window',
  spellcheck: true,
  // Spelling (ui/spell.js): the app's checker or the system's, the languages, words in capitals, the user's dictionary (one word a line).
  spellEngine: 'app',
  spellLanguages: 'both',
  spellCapitals: false,
  userWords: '',
  spellDictionary: '',
  // Grammar and style rules (spellcore grammar.rs), group by group, and readability statistics after the Spelling dialog.
  grammarCheck: true,
  grammarConfused: true,
  grammarPunct: true,
  grammarStyle: false,
  grammarKorean: true,
  readabilityAfter: false,
  smartQuotes: false,
  // How Ctrl+V pastes in the word processor (keep, merge or text: pastetools.js), and whether the button after a paste shows.
  pasteMode: 'keep',
  pasteOptions: true,
  // What joins a table of contents entry to its page number: dots, dashes, a line or nothing.
  tocLeader: 'dots',
  // AutoCorrect / AutoFormat as you type (editor/autoformat.js).
  autoCorrect: true,
  autoLists: true,
  autoLinks: true,
  capitalize: false,
  // view
  zoom: 1,
  view: 'print',
  showRuler: true,
  showMarks: false,
  // Lines every 5 mm over the pages, to line things up by.
  pageGrid: false,
  // Draft view: the style names left of the text. Print layout: the pages side by side, turned one at a time.
  draftStyleArea: false,
  sidePages: false,
  // Headings opened folded (their text hidden under them).
  collapseOnOpen: false,
  showStatusBar: true,
  leftOpen: true,
  rightOpen: true,
  leftTab: 'outline',
  rightTab: 'format',
  leftWidth: 300, // as wide as the right panel: the icon, the name and the tabs on one row
  panelLayout: 2,
  rightWidth: 300,
  // The bottom panel under the pages: history, comments, problems, statistics.
  bottomOpen: true,
  bottomTab: 'history',
  bottomHeight: 170,
  pageGap: 24,
  trackChanges: false,
  // Review: how the marks are shown (all, simple, none, original), where, on paper too, whose colours.
  markupMode: 'all',
  markupBalloons: false,
  markupPrint: false,
  markupByAuthor: false,
  reviewerColors: {},
  // What the review filter hides: people by name, and kinds of marks (ins, del, comment, sign).
  reviewFilter: { hidden: [], without: [] },
  // start page
  showStartPage: true,
  // Asked on the start page when the program starts: run the tutorial?
  askTutorial: true,
  startShowRecent: true,
  startShowBackground: true,
  startRecentCount: 12,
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
  // the AI assistant: a local model server (its own chat API) or a server with the common chat-completions API
  aiKind: 'local',
  aiUrl: 'http://localhost:11434',
  aiModel: '',
  // macros in opened files: disable all · ask (message bar) · run those from trusted folders
  macroTrust: 'ask',
  macroTrustedFolders: '',
  // what reaches the computer (programs, deleting, moving, keys): off, or asked for each time · macros see the macro project
  macroActions: 'off',
  macroProject: false,
  // messages made here: to the mail program, or through a mail server (its password is in the credential store)
  mailVia: 'program',
  mailHost: '',
  mailPort: 465,
  mailSecurity: 'tls',
  mailUser: '',
  mailFrom: '',
  mailFromName: '',
  // cloud drives (WebDAV, services with a sign-in, S3 storage, a synced folder) and the files opened from them lately
  cloudDrives: [],
  cloudRecent: [],
  // PDF signatures: ask the authorities whether a certificate was revoked; keep their answers in a file signed here
  pdfRevocation: true,
  pdfKeepValidation: true,
  // dictation: the speech model ('' = the best one downloaded), what is spoken, the microphone
  dictationModel: '',
  dictationLanguage: 'auto',
  dictationMarks: true,
  dictationLive: true,
  dictationPause: 700,
  dictationDevice: '',
  // co-editing: the name others see, the interface the session listens on, its port (0 = any free one)
  collabName: '',
  collabInterface: 'local',
  collabPort: 0,
  // the suite (src/suite): own shortcuts { command: key, '' for none }, own tool bar buttons [command]
  shortcuts: {},
  quickAccess: [],
  // a version at each save, the clipboard history, the web app without a connection, where updates are announced
  keepVersions: true,
  clipboardHistory: true,
  offlineApp: true,
  updateUrl: '',
  // the start page: files that stay in the recent list, folders at hand, the templates new documents start from
  pinned: [],
  folders: [],
  usualTemplates: {},
});

/** The widest a side panel may be (the window allows less: app.js sideWidth). */
export const PANEL_MOST = 1200;

const number = (value, fallback, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const strings = (value, most) => (Array.isArray(value) ? [...new Set(value.filter((x) => typeof x === 'string' && x))].slice(0, most) : []);
const pairs = (value, most) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'string').slice(0, most)) : {});
const text = (value, fallback) => (typeof value === 'string' ? value : fallback);

export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULTS;
  return {
    language: oneOf(r.language, ['ko', 'en'], d.language),
    theme: oneOf(r.theme, THEME_IDS, d.theme),
    customTheme: r.customTheme ? normalizeCustom(r.customTheme) : null,
    fontFamily: text(r.fontFamily, d.fontFamily),
    uiZoom: oneOf(Number(r.uiZoom), UI_ZOOMS, d.uiZoom),
    followContrast: bool(r.followContrast, d.followContrast),
    fontSize: number(r.fontSize, d.fontSize, 10, 20),
    fontWeight: number(r.fontWeight, d.fontWeight, 100, 900),
    fontStyle: oneOf(r.fontStyle, ['normal', 'italic'], d.fontStyle),
    docFont: text(r.docFont, d.docFont),
    docFontSize: number(r.docFontSize, d.docFontSize, 6, 72),
    paper: oneOf(r.paper, Object.keys(PAPERS), d.paper),
    unit: oneOf(r.unit, UNITS, d.unit),
    author: text(r.author, d.author),
    saveFormat: oneOf(r.saveFormat, SAVE_FORMATS, d.saveFormat),
    autosaveMinutes: number(r.autosaveMinutes, d.autosaveMinutes, 0, 60),
    openIn: oneOf(r.openIn, ['window', 'tab'], d.openIn),
    restoreSession: bool(r.restoreSession, d.restoreSession),
    spellcheck: bool(r.spellcheck, d.spellcheck),
    spellEngine: oneOf(r.spellEngine, ['app', 'system'], d.spellEngine),
    spellLanguages: oneOf(r.spellLanguages, ['both', 'ko', 'en'], d.spellLanguages),
    spellCapitals: bool(r.spellCapitals, d.spellCapitals),
    userWords: text(r.userWords, d.userWords),
    // (Which Korean dictionary is in use: a change has the documents checked again.)
    spellDictionary: text(r.spellDictionary, d.spellDictionary),
    grammarCheck: bool(r.grammarCheck, d.grammarCheck),
    grammarConfused: bool(r.grammarConfused, d.grammarConfused),
    grammarPunct: bool(r.grammarPunct, d.grammarPunct),
    grammarStyle: bool(r.grammarStyle, d.grammarStyle),
    grammarKorean: bool(r.grammarKorean, d.grammarKorean),
    readabilityAfter: bool(r.readabilityAfter, d.readabilityAfter),
    smartQuotes: bool(r.smartQuotes, d.smartQuotes),
    pasteMode: oneOf(r.pasteMode, ['keep', 'merge', 'text'], d.pasteMode),
    pasteOptions: bool(r.pasteOptions, d.pasteOptions),
    tocLeader: oneOf(r.tocLeader, TOC_LEADERS, d.tocLeader),
    autoCorrect: bool(r.autoCorrect, d.autoCorrect),
    autoLists: bool(r.autoLists, d.autoLists),
    autoLinks: bool(r.autoLinks, d.autoLinks),
    capitalize: bool(r.capitalize, d.capitalize),
    zoom: number(r.zoom, d.zoom, 0.25, 4),
    view: oneOf(r.view, ['print', 'web', 'focus', 'draft'], d.view),
    draftStyleArea: bool(r.draftStyleArea, d.draftStyleArea),
    sidePages: bool(r.sidePages, d.sidePages),
    collapseOnOpen: bool(r.collapseOnOpen, d.collapseOnOpen),
    showRuler: bool(r.showRuler, d.showRuler),
    showMarks: bool(r.showMarks, d.showMarks),
    pageGrid: bool(r.pageGrid, d.pageGrid),
    showStatusBar: bool(r.showStatusBar, d.showStatusBar),
    leftOpen: bool(r.leftOpen, d.leftOpen),
    rightOpen: bool(r.rightOpen, d.rightOpen),
    leftTab: oneOf(r.leftTab, LEFT_TABS, d.leftTab),
    rightTab: oneOf(r.rightTab, RIGHT_TABS, d.rightTab),
    // (Saved before layout 2 with the old 240 px of the left panel: as wide as the right one now.)
    leftWidth: (r.panelLayout ?? 1) < 2 && r.leftWidth === 240 ? d.leftWidth : number(r.leftWidth, d.leftWidth, 240, PANEL_MOST),
    panelLayout: 2,
    rightWidth: number(r.rightWidth, d.rightWidth, 240, PANEL_MOST),
    bottomOpen: bool(r.bottomOpen, d.bottomOpen),
    bottomTab: oneOf(r.bottomTab, BOTTOM_TABS, d.bottomTab),
    bottomHeight: number(r.bottomHeight, d.bottomHeight, 90, 520),
    pageGap: number(r.pageGap, d.pageGap, 8, 64),
    trackChanges: bool(r.trackChanges, d.trackChanges),
    markupMode: oneOf(r.markupMode, ['all', 'simple', 'none', 'original'], d.markupMode),
    markupBalloons: bool(r.markupBalloons, d.markupBalloons),
    markupPrint: bool(r.markupPrint, d.markupPrint),
    markupByAuthor: bool(r.markupByAuthor, d.markupByAuthor),
    reviewFilter: Object.fromEntries(['hidden', 'without'].map((k) => [k, Array.isArray(r.reviewFilter?.[k]) ? [...new Set(r.reviewFilter[k].filter((x) => typeof x === 'string').map((x) => x.slice(0, 200)))].slice(0, 200) : []])),
    reviewerColors: r.reviewerColors && typeof r.reviewerColors === 'object' ? Object.fromEntries(Object.entries(r.reviewerColors).filter(([, c]) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 100)) : {},
    showStartPage: bool(r.showStartPage, d.showStartPage),
    askTutorial: bool(r.askTutorial, d.askTutorial),
    startShowRecent: bool(r.startShowRecent, d.startShowRecent),
    startShowBackground: bool(r.startShowBackground, d.startShowBackground),
    startRecentCount: number(r.startRecentCount, d.startRecentCount, 3, 30),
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
    animationSpeed: number(r.animationSpeed, d.animationSpeed, 0, 100),
    animationRandom: bool(r.animationRandom, d.animationRandom),
    animationInterval: oneOf(Number(r.animationInterval), ANIMATION_INTERVALS, d.animationInterval),
    guideLanguage: oneOf(r.guideLanguage, ['', 'ko', 'en'], d.guideLanguage),
    guideSize: number(r.guideSize, d.guideSize, 50, 250),
    // The extras: AI connection, macro trust, cloud drives, co-editing.
    aiKind: oneOf(r.aiKind, ['local', 'compatible'], d.aiKind),
    aiUrl: text(r.aiUrl, d.aiUrl) || d.aiUrl,
    aiModel: text(r.aiModel, d.aiModel),
    macroTrust: oneOf(r.macroTrust, ['disable', 'ask', 'trusted'], d.macroTrust),
    macroTrustedFolders: text(r.macroTrustedFolders, d.macroTrustedFolders),
    macroActions: oneOf(r.macroActions, ['off', 'ask'], d.macroActions),
    macroProject: bool(r.macroProject, d.macroProject),
    mailVia: oneOf(r.mailVia, ['program', 'server'], d.mailVia),
    mailHost: text(r.mailHost, d.mailHost).trim().slice(0, 255),
    mailPort: number(r.mailPort, d.mailPort, 1, 65535),
    mailSecurity: oneOf(r.mailSecurity, ['tls', 'starttls', 'none'], d.mailSecurity),
    mailUser: text(r.mailUser, d.mailUser).trim(),
    mailFrom: text(r.mailFrom, d.mailFrom).trim(),
    mailFromName: text(r.mailFromName, d.mailFromName).trim(),
    cloudDrives: Array.isArray(r.cloudDrives) ? r.cloudDrives.filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && ['webdav', 'local', 'graph', 'googleapis', 'dropboxapi', 's3'].includes(x.kind)).map((x) => ({ id: x.id, kind: x.kind, name: String(x.name ?? ''), url: String(x.url ?? ''), user: String(x.user ?? ''), path: String(x.path ?? ''), ...(x.client ? { client: String(x.client), port: Number(x.port) || 0 } : {}), ...(x.kind === 's3' ? { bucket: String(x.bucket ?? ''), region: String(x.region ?? ''), inHost: Boolean(x.inHost) } : {}) })).slice(0, 32) : [],
    cloudRecent: Array.isArray(r.cloudRecent) ? r.cloudRecent.filter((x) => x && typeof x === 'object' && typeof x.driveId === 'string' && typeof x.path === 'string').map((x) => ({ driveId: x.driveId, path: x.path, name: String(x.name ?? ''), at: Number(x.at) || 0 })).slice(0, 12) : [],
    pdfRevocation: bool(r.pdfRevocation, d.pdfRevocation),
    pdfKeepValidation: bool(r.pdfKeepValidation, d.pdfKeepValidation),
    dictationModel: text(r.dictationModel, d.dictationModel),
    dictationLanguage: oneOf(r.dictationLanguage, ['auto', 'ko', 'en'], d.dictationLanguage),
    dictationMarks: bool(r.dictationMarks, d.dictationMarks),
    dictationLive: bool(r.dictationLive, d.dictationLive),
    dictationPause: number(r.dictationPause, d.dictationPause, 200, 3000),
    dictationDevice: text(r.dictationDevice, d.dictationDevice),
    collabName: text(r.collabName, d.collabName),
    collabInterface: oneOf(r.collabInterface, ['local', 'lan'], d.collabInterface),
    collabPort: number(r.collabPort, d.collabPort, 0, 65535),
    shortcuts: pairs(r.shortcuts, 500),
    quickAccess: strings(r.quickAccess, 12),
    keepVersions: bool(r.keepVersions, d.keepVersions),
    clipboardHistory: bool(r.clipboardHistory, d.clipboardHistory),
    offlineApp: bool(r.offlineApp, d.offlineApp),
    updateUrl: text(r.updateUrl, d.updateUrl).slice(0, 500),
    pinned: strings(r.pinned, 30),
    folders: strings(r.folders, 20),
    usualTemplates: pairs(r.usualTemplates, 8),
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
  const key = 'myomnidocs.installToken';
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

const RECENT_KEY = 'myomnidocs.recent';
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
