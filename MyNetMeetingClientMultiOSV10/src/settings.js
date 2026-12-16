// The window's own preferences (language, theme, panels, start page, effects, devices, the meeting's
// look and sounds), kept in localStorage. What the app keeps besides (servers, meetings) is meet/store.js.
import { normalizeCustom } from './themes.js';
import { AVATARS } from './meet/avatar.js';
import { VIDEO_BACKGROUNDS } from './meet/backdrops.js';

export const STORAGE_KEY = 'mynetmeeting.settings.v1';
export const FONT_SIZE = { min: 10, max: 20 };
export const PANEL_MIN = { left: 300, right: 300, bottom: 110 };
export const PANEL_MAX = 600;
export const BOTTOM_MAX_SHARE = 0.6;
export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const MOTION_SPEED = { min: 0, max: 100, def: 33, full: 3 };
export const motionFactor = (percent) => (Math.min(MOTION_SPEED.max, Math.max(MOTION_SPEED.min, Number(percent) || 0)) / 100) * MOTION_SPEED.full;
/** The moving backgrounds this app uses (ui/background.js draws them). */
export const ANIMATIONS = ['circuit', 'dataflow', 'deployment', 'layers', 'blueprint', 'shapes', 'coderain', 'editor', 'timing', 'gitgraph', 'tree', 'components',
  'network', 'tiles', 'radar', 'windows', 'waves', 'stars'];
export const PAGES = ['home', 'team', 'docs', 'clips', 'meeting', 'schedule', 'recordings', 'servers'];
export const RIGHT_TABS = ['chat', 'polls', 'qa', 'rooms', 'notes', 'info'];
export const BOTTOM_TABS = ['log', 'transcript', 'transfers', 'stats'];
export const LAYOUT_IDS = ['auto', 'gallery', 'speaker', 'sidebar', 'sideBySide', 'focus'];
export const PAGE_SIZE_IDS = [4, 9, 16, 25, 49];
export const CAPTION_LANGS = ['ko-KR', 'en-US', 'ja-JP', 'zh-CN', 'es-ES', 'fr-FR', 'de-DE'];
export const CAPTION_ENGINES = ['auto', 'browser', 'server'];
/** The languages captions can be translated into (the server's ai.rs LANGS). */
export const TRANSLATE_LANGS = ['ko', 'en', 'ja', 'zh', 'es', 'fr', 'de'];

export function defaultSettings(language = 'ko') {
  return {
    language,
    theme: 'light',
    customTheme: normalizeCustom(null),
    fontSize: 13,
    backgroundKind: 'animated',
    animation: 'circuit',
    motionSpeed: MOTION_SPEED.def,
    animationRandom: true,
    animationInterval: 30,
    startBgOpacity: 100,
    showStartPage: true,
    /** The tutorial offer over the start page when the program opens (dialogs.js welcomePopup). */
    showWelcome: true,
    startLayout: null,
    startCardOpacity: 80,
    screenTransition: 'flip',
    screenTransitionMs: 650,
    screenTransitionEase: 'smooth',
    screenTransitionDepth: 'normal',
    screenTransitionBack: true,
    popupTransition: 'dive',
    popupTransitionMs: 380,
    popupTransitionEase: 'snappy',
    popupTransitionDepth: 'normal',
    popupTransitionKinds: {},
    showLeftPanel: true,
    showRightPanel: true,
    showBottomPanel: true,
    showStatusBar: true,
    bottomHeight: 200,
    sideWidth: 300,
    page: 'home',
    bottomTab: 'log',
    rightTab: 'chat',
    minimizeToTray: true,
    statusClock: true,
    // devices and their processing (meet/media.js)
    mic: '',
    camera: '',
    speaker: '',
    noise: 'low',
    echoCancel: true,
    autoGain: true,
    micVolume: 100,
    /** The microphone as it is (music): nothing taken away, a higher quality; and its two sides apart. */
    originalSound: false,
    stereo: false,
    quality: 'normal',
    filter: 'none',
    background: 'none',
    backgroundImage: '',
    /** The moving background (meet/backdrops.js); the token changes with the user's own video. */
    backgroundVideo: 'aurora',
    backgroundVideoToken: '',
    /** Hand signs shown to the camera send reactions (meet/gestures.js). */
    gestures: false,
    light: 0,
    /** Touching up the face (meet/media.js), 0…100. */
    touchUp: 0,
    /** A drawn character instead of the camera picture (meet/avatar.js). */
    avatar: 'none',
    mirror: true,
    // the meeting
    joinAudio: true,
    joinVideo: true,
    /** A new meeting starts with the waiting room on: the host lets each guest in. */
    newWaitingRoom: true,
    /** After creating a meeting its invitation (link, code, passcode) opens, ready to copy. */
    inviteOnCreate: true,
    confirmLeave: true,
    /** The sign language interpreters' window, and where it was put (meet/signview.js). */
    showSign: true,
    signBox: null,
    /** How the presenter is shown over what is shared (meet/share.js). */
    shareFace: { corner: 'br', size: 22, shape: 'circle' },
    layout: 'auto',
    /** Side by side: the shared screen's share of the width (0.25–0.8). */
    sideRatio: 0.6,
    pageSize: 16,
    hideSelf: false,
    hideNoVideo: false,
    showCaptions: false,
    captionLang: language === 'en' ? 'en-US' : 'ko-KR',
    /** Who writes this computer's captions: auto (the browser where it can), browser, server. */
    captionEngine: 'auto',
    /** Captions also in this language ('' = not): by the server's AI service, or the browser's translator. */
    captionTranslate: '',
    /** The last streaming service the host went live to (meetdialogs.js livePopup). */
    liveUrl: '',
    liveKey: '',
    pushToTalk: true,
    screenFps: 15,
    screenDetail: true,
    shareAudio: false,
    chatEnterSends: true,
    soundJoin: true,
    soundChat: true,
    soundHand: true,
    soundWaiting: true,
    soundRecord: true,
    soundReactions: false,
  };
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

export function normalizeSettings(raw = {}, language) {
  const base = defaultSettings(raw?.language === 'en' || raw?.language === 'ko' ? raw.language : language === 'en' ? 'en' : 'ko');
  const s = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.language = s.language === 'en' ? 'en' : 'ko';
  s.customTheme = normalizeCustom(s.customTheme);
  s.fontSize = clamp(s.fontSize, FONT_SIZE.min, FONT_SIZE.max, base.fontSize);
  if (!['animated', 'image', 'none'].includes(s.backgroundKind)) s.backgroundKind = base.backgroundKind;
  if (!ANIMATIONS.includes(s.animation)) s.animation = base.animation;
  s.motionSpeed = clamp(s.motionSpeed, MOTION_SPEED.min, MOTION_SPEED.max, base.motionSpeed);
  if (!ANIMATION_INTERVALS.includes(Number(s.animationInterval))) s.animationInterval = base.animationInterval;
  s.startBgOpacity = clamp(s.startBgOpacity, 10, 100, base.startBgOpacity);
  delete s.backgroundOpacity;
  s.startCardOpacity = clamp(s.startCardOpacity, 30, 100, base.startCardOpacity);
  s.bottomHeight = clamp(s.bottomHeight, PANEL_MIN.bottom, 900, base.bottomHeight);
  s.sideWidth = clamp(s.sideWidth, PANEL_MIN.left, PANEL_MAX, base.sideWidth);
  if (!PAGES.includes(s.page)) s.page = base.page;
  if (!RIGHT_TABS.includes(s.rightTab)) s.rightTab = base.rightTab;
  if (!BOTTOM_TABS.includes(s.bottomTab)) s.bottomTab = base.bottomTab;
  if (!LAYOUT_IDS.includes(s.layout)) s.layout = base.layout;
  s.sideRatio = clamp(Number(s.sideRatio), 0.25, 0.8, base.sideRatio);
  if (!PAGE_SIZE_IDS.includes(Number(s.pageSize))) s.pageSize = base.pageSize;
  if (!['off', 'low', 'high'].includes(s.noise)) s.noise = base.noise;
  if (!['low', 'normal', 'high'].includes(s.quality)) s.quality = base.quality;
  if (!['none', 'warm', 'cool', 'mono', 'sepia', 'bright', 'contrast', 'vivid'].includes(s.filter)) s.filter = base.filter;
  if (!['none', 'focus', 'blur', 'dim', 'image', 'video'].includes(s.background)) s.background = base.background;
  if (!VIDEO_BACKGROUNDS.includes(s.backgroundVideo)) s.backgroundVideo = base.backgroundVideo;
  if (typeof s.backgroundVideoToken !== 'string') s.backgroundVideoToken = '';
  if (!s.signBox || ![s.signBox.x, s.signBox.y, s.signBox.w].every(Number.isFinite)) s.signBox = null;
  if (!s.shareFace || typeof s.shareFace !== 'object') s.shareFace = base.shareFace;
  if (!AVATARS.includes(s.avatar)) s.avatar = base.avatar;
  if (!CAPTION_LANGS.includes(s.captionLang)) s.captionLang = base.captionLang;
  if (!CAPTION_ENGINES.includes(s.captionEngine)) s.captionEngine = base.captionEngine;
  if (!['', ...TRANSLATE_LANGS].includes(s.captionTranslate)) s.captionTranslate = '';
  for (const k of ['liveUrl', 'liveKey']) s[k] = typeof s[k] === 'string' ? s[k].slice(0, 512) : '';
  s.touchUp = Math.max(0, Math.min(100, Math.round(Number(s.touchUp) || 0)));
  s.micVolume = clamp(s.micVolume, 0, 200, base.micVolume);
  s.light = clamp(s.light, 0, 100, base.light);
  s.screenFps = [5, 10, 15, 30].includes(Number(s.screenFps)) ? Number(s.screenFps) : base.screenFps;
  delete s.previewSeconds;
  delete s.confirmDisconnect;
  if (!s.popupTransitionKinds || typeof s.popupTransitionKinds !== 'object') s.popupTransitionKinds = {};
  return s;
}

const browserLanguage = () => (/^ko/i.test(globalThis.navigator?.language ?? 'ko') ? 'ko' : 'en');

/** Where the token of the last installer language applied is kept (applyInstallLanguage). */
export const INSTALL_KEY = `${STORAGE_KEY}.install`;

/**
 * The first start after installing: the language chosen in the installer (Korean or English) becomes
 * the program's, also when earlier settings are kept. The desktop app hands it over once with a
 * token (window.__MYMEET_INSTALL__); a reload of the same page does not apply it again, so the user's
 * later choice counts.
 */
export function applyInstallLanguage(storage = globalThis.localStorage, handed = globalThis.__MYMEET_INSTALL__) {
  const language = handed?.language;
  if (!storage || (language !== 'ko' && language !== 'en')) return false;
  try {
    const token = String(handed.token ?? '');
    if (token && storage.getItem(INSTALL_KEY) === token) return false;
    let saved = {};
    try { saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}') ?? {}; } catch { /* unreadable: start over */ }
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...saved, language }));
    if (token) storage.setItem(INSTALL_KEY, token);
    return true;
  } catch {
    return false;
  }
}

export function loadSettings(storage = globalThis.localStorage) {
  applyInstallLanguage(storage);
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return normalizeSettings(raw ? JSON.parse(raw) : { language: browserLanguage() }, browserLanguage());
  } catch {
    return defaultSettings(browserLanguage());
  }
}

/** The desktop app keeps the settings in a file too: the page's storage reaches the disk seconds later. */
let keeper = null;
export const keepSettingsWith = (fn) => { keeper = fn; };

export function storeSettings(settings, storage = globalThis.localStorage) {
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  keeper?.(settings);
}
