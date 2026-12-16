// Application settings: defaults, validation, and persistence in localStorage
// (shared by the main window and the popup windows, which watch it). Loaded
// again on the next start.
import { normalizePacks } from './pack-file.js';
import { normalizeCustom, THEME_IDS } from '../themes.js';
import { POPUP_DEFAULT, POPUP_MS, SCREEN_MS, TRANSITION_DEPTHS, TRANSITION_EASES, TRANSITION_KINDS } from '../ui/transition.js';
import { defaultConnection, normalizeConnection } from '../ai/providers.js';
import { normalizeCustomBackgrounds } from './presets-backgrounds.js';

export const STORAGE_KEY = 'myvideoeditor.settings.v1';
export const RECENT_KEY = 'myvideoeditor.recent.v1';
export const RECENT_DIRS_KEY = 'myvideoeditor.recentDirs.v1';
export const SESSION_KEY = 'myvideoeditor.session.v1';

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
export const FONT_SIZE = { min: 9, max: 28 };
export const ZOOM = { min: 50, max: 200, step: 10 };
/** Keys and choices for web services ('' = none yet). */
const SERVICES = { subtitleKey: '', subtitleServer: '', subtitleLanguage: '', liveKeys: {}, stockKeys: {}, googleId: '', googleSecret: '', googleRefresh: {}, vimeoToken: '', tiktokId: '', tiktokSecret: '', tiktokRefresh: {} };

/** Narrowest side panels that still show all of their content. */
/** The inspector's controls are wider than the library's; both panels have a 40 px icon rail. */
export const PANEL_MIN = { left: 300, right: 340, bottom: 160 };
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
/** The moving backgrounds (ui/background.js): pictures of video making. */
export const ANIMATIONS = [
  'filmstrip', 'timeline', 'waveform', 'clapper', 'bokeh', 'equalizer', 'reels', 'colorbars',
  'scrub', 'frames', 'lightleak', 'spectrum', 'countdown', 'aperture', 'confetti', 'mosaic',
];
export const BACKGROUND_FITS = ['cover', 'contain', 'tile', 'center', 'stretch'];
export const DATE_FORMATS = ['iso', 'ko', 'us', 'eu'];
/** Video defaults (Settings › Video). */
export const IMAGE_SECONDS = [2, 3, 4, 5, 7, 10];
export const AUTOSAVE_MINUTES = [0, 1, 5, 10, 30];
export const PREVIEW_QUALITIES = ['auto', 'full', 'half', 'quarter'];
export const TIMELINE_ZOOM = { min: 4, max: 400, def: 60 };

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
    animation: 'filmstrip',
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
    rightWidth: 340,
    lastDirectory: null,
    restoreSession: false,
    confirmDelete: true,
    dateFormat: language === 'ko' ? 'iso' : 'us',
    showTime: false,
    statusClock: true,
    // Settings › Video: new videos, pictures, the preview and the timeline.
    defaultAspect: '16:9',
    defaultFps: 30,
    imageSeconds: 5,
    textSeconds: 4,
    // Removing silence: below which level (dB), from which length, what is left at each end (s).
    silenceThreshold: -40, silenceMin: 0.6, silencePadding: 0.12,
    transitionSeconds: 1,
    previewQuality: 'auto',
    snapTimeline: true,
    rippleDelete: false,
    showWaveforms: true,
    showFilmstrips: true,
    timelineZoom: TIMELINE_ZOOM.def,
    timelineHeight: 260,
    leftRail: 'media',
    rightRail: 'clip',
    exportFormat: 'mp4',
    exportResolution: 1080,
    exportQuality: 'high',
    brand: { logo: null, colors: ['#2563eb', '#f97316', '#111827'], font: '' },
    /** The user's own backgrounds (left panel › Backgrounds › My backgrounds; presets-backgrounds.js). */
    customBackgrounds: [],
    packs: { favourites: [], made: [], sources: [] }, // asset packs: hearts, the user's own recipes, addresses with packs
    blocks: [], // saved groups of clips (Templates › My blocks)
    // Settings › Conversion engine: FFmpeg's place ('' = look for it), where results go ('' = Videos / Music / Pictures), the graphics card.
    ffmpegPath: '',
    resultFolder: '',
    hardware: true,
    /** What each tool remembers (its last options), by tool. */
    tools: {},
    autoSaveMinutes: 0,
    rowHeight: 26,
    tutorialOffered: false,
    /** The welcome popup at every start (its own check box and Settings › Start page). */
    showWelcome: true,
    tutorialDone: false,
    // Settings › AI: the offline AI pack's speech model size, which engine recognises speech, and the
    // connection to an AI server (keys stay in this app's settings on this computer, as plain text).
    ai: defaultAiSettings(),
    // Web services the user has a key or an account of: subtitles, uploads.
    services: { ...SERVICES },
  };
}

export const AI_SPEECH_SIZES = ['base', 'small'];
export function defaultAiSettings() {
  return { speechSize: 'base', speechEngine: 'local', serverSpeechModel: '', ...defaultConnection() };
}

export function normalizeAiSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    speechSize: AI_SPEECH_SIZES.includes(r.speechSize) ? r.speechSize : 'base',
    speechEngine: r.speechEngine === 'server' ? 'server' : 'local',
    serverSpeechModel: typeof r.serverSpeechModel === 'string' ? r.serverSpeechModel.trim() : '',
    ...normalizeConnection(r),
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
  for (const key of ['ffmpegPath', 'resultFolder']) s[key] = typeof s[key] === 'string' ? s[key] : '';
  s.hardware = s.hardware !== false;
  s.tools = s.tools && typeof s.tools === 'object' && !Array.isArray(s.tools) ? s.tools : {};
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
  s.defaultAspect = ['16:9', '9:16', '1:1', '4:5', '4:3', '21:9', '2:3'].includes(s.defaultAspect) ? s.defaultAspect : base.defaultAspect;
  s.defaultFps = [24, 25, 30, 50, 60].includes(Number(s.defaultFps)) ? Number(s.defaultFps) : base.defaultFps;
  s.imageSeconds = IMAGE_SECONDS.includes(Number(s.imageSeconds)) ? Number(s.imageSeconds) : base.imageSeconds;
  s.silenceThreshold = clamp(s.silenceThreshold, -70, -15, base.silenceThreshold);
  s.silenceMin = clamp(s.silenceMin, 0.1, 10, base.silenceMin);
  s.silencePadding = clamp(s.silencePadding, 0, 1, base.silencePadding);
  s.textSeconds = clamp(s.textSeconds, 1, 30, base.textSeconds);
  s.transitionSeconds = [0.5, 1, 1.5, 2].includes(Number(s.transitionSeconds)) ? Number(s.transitionSeconds) : base.transitionSeconds;
  s.previewQuality = PREVIEW_QUALITIES.includes(s.previewQuality) ? s.previewQuality : base.previewQuality;
  s.timelineZoom = clamp(s.timelineZoom, TIMELINE_ZOOM.min, TIMELINE_ZOOM.max, base.timelineZoom);
  s.timelineHeight = clamp(s.timelineHeight, 160, 2000, base.timelineHeight);
  s.leftRail = typeof s.leftRail === 'string' ? s.leftRail : base.leftRail;
  s.rightRail = typeof s.rightRail === 'string' ? s.rightRail : base.rightRail;
  s.exportFormat = ['mp4', 'webm', 'gif', 'wav', 'png'].includes(s.exportFormat) ? s.exportFormat : base.exportFormat;
  s.exportResolution = [360, 480, 720, 1080, 1440, 2160].includes(Number(s.exportResolution)) ? Number(s.exportResolution) : base.exportResolution;
  s.exportQuality = ['low', 'medium', 'high'].includes(s.exportQuality) ? s.exportQuality : base.exportQuality;
  const brand = s.brand && typeof s.brand === 'object' ? s.brand : {};
  s.brand = {
    logo: typeof brand.logo === 'string' && brand.logo.startsWith('data:image/') ? brand.logo : null,
    colors: Array.isArray(brand.colors) ? brand.colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 8) : [...base.brand.colors],
    font: typeof brand.font === 'string' ? brand.font : '',
  };
  s.customBackgrounds = normalizeCustomBackgrounds(s.customBackgrounds);
  s.blocks = (Array.isArray(s.blocks) ? s.blocks : []).filter((b) => b && typeof b.id === 'string' && Array.isArray(b.clips) && b.clips.length && Array.isArray(b.media)).slice(0, 60);
  s.packs = normalizePacks(s.packs);
  s.autoSaveMinutes = AUTOSAVE_MINUTES.includes(Number(s.autoSaveMinutes)) ? Number(s.autoSaveMinutes) : 0;
  s.ai = normalizeAiSettings(s.ai);
  s.services = Object.fromEntries(Object.entries(SERVICES).map(([key, value]) => [key, s.services?.[key] !== null && typeof s.services?.[key] === typeof value ? s.services[key] : value]));
  for (const key of ['showStartPage', 'showLeftPanel', 'showRightPanel', 'showBottomPanel', 'showStatusBar', 'restoreSession', 'confirmDelete', 'showTime', 'statusClock',
    'snapTimeline', 'rippleDelete', 'showWaveforms', 'showFilmstrips', 'tutorialOffered', 'showWelcome', 'tutorialDone', 'animationOnStartOnly',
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
  s.popupTransitionKinds = Object.fromEntries(Object.entries(own).filter(([name, value]) => /^[a-z]+$/.test(name) && name !== 'menu' && value !== POPUP_DEFAULT && TRANSITION_KINDS.includes(value)));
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
export const INSTALL_RESET_KEY = 'myvideoeditor.installReset';
/** Stored lists that are the user's own data, kept by a new installation. */
const KEEP_KEYS = [RECENT_KEY, RECENT_DIRS_KEY, SESSION_KEY];
/** Settings that are the user's data rather than preferences: brand kit, background image, tutorial history. */
const KEEP_SETTINGS = ['brand', 'customBackgrounds', 'blocks', 'packs', 'backgroundImage', 'backgroundName', 'lastDirectory', 'tutorialOffered', 'tutorialDone'];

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
    for (const key of keys) if (key?.startsWith('myvideoeditor.') && !KEEP_KEYS.includes(key)) storage.removeItem(key);
    const kept = Object.fromEntries(KEEP_SETTINGS.filter((key) => key in saved).map((key) => [key, saved[key]]));
    if (Object.keys(kept).length) storage.setItem(STORAGE_KEY, JSON.stringify(kept));
    storage.setItem(INSTALL_RESET_KEY, String(token));
    return true;
  } catch {
    return false;
  }
}
