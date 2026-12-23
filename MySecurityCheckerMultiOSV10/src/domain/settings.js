// Preferences: one object in localStorage ("mysecuritychecker.settings"), always read through normalizeSettings
// so a missing, old or broken value falls back to its default.
import { THEME_IDS, normalizeCustom } from '../themes.js';

export const STORAGE_KEY = 'mysecuritychecker.settings';

export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const ANIMATIONS = [
  'aurora', 'waves', 'particles', 'constellation', 'bubbles', 'gridflow', 'flowchart', 'starfield', 'rain', 'snow',
  'fireflies', 'ripples', 'coderain', 'hexagons', 'orbits', 'lava', 'spiral', 'confetti', 'nodes', 'ribbons',
  'bezier', 'shapes', 'mesh', 'selection',
];
/** The 3D transitions between the start page and the editor (ui/transition.js). */
// The screen change between the start page and the editor (ui/transition.js plays them).
export const TRANSITIONS = ['flip', 'flipUp', 'cube', 'cubeUp', 'carousel', 'door', 'swing', 'page', 'fold', 'zoom', 'tilt', 'spin', 'slide', 'random', 'none'];
export const TRANSITION_EASES = ['smooth', 'soft', 'snappy', 'spring', 'linear'];
export const TRANSITION_DEPTHS = ['near', 'normal', 'far'];
export const MODULES = ['mail', 'calendar', 'people', 'tasks', 'notes'];
export const CALENDAR_VIEWS = ['day', 'work', 'week', 'month', 'agenda'];

export const DEFAULTS = Object.freeze({
  language: 'ko',
  theme: 'light',
  customTheme: null,
  // UI font
  fontFamily: '',
  fontSize: 13,
  fontWeight: 400,
  fontStyle: 'normal',
  // window
  module: 'mail',
  showStatusBar: true,
  leftOpen: true,
  leftWidth: 236,
  rightOpen: true,
  rightWidth: 290,
  rightTab: 'today',
  bottomOpen: true,
  bottomHeight: 160,
  bottomTab: 'accounts',
  closeToTray: false,
  // the message list and the reading pane
  listWidth: 360,
  readerHeight: 320,
  readingPane: 'right',
  density: 'normal',
  conversations: true,
  focusedTab: false,
  sort: 'date',
  ascending: false,
  markRead: 'now',
  markReadSeconds: 2,
  afterDelete: 'next',
  confirmDelete: true,
  readerZoom: 100,
  darkMail: true,
  // writing
  mailFont: '',
  mailFontSize: 11,
  undoSeconds: 10,
  attachmentReminder: true,
  spellcheck: true,
  quoteTop: true,
  // calendar
  calendarView: 'work',
  weekStart: 0,
  showLunar: true,
  showTerms: true,
  showFeasts: true,
  dayStart: 8,
  dayEnd: 19,
  slotMinutes: 30,
  defaultReminder: 15,
  weekNumbers: false,
  placeMap: true,
  // people, tasks
  peopleSort: 'name',
  tasksDone: true,
  // start page
  showStartPage: true,
  startShowToday: true,
  startShowBackground: true,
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
  revision: 1,
});

const number = (value, fallback, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const text = (value, fallback) => (typeof value === 'string' ? value : fallback);

export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULTS;
  return {
    language: oneOf(r.language, ['ko', 'en'], d.language),
    theme: oneOf(r.theme, THEME_IDS, d.theme),
    customTheme: r.customTheme ? normalizeCustom(r.customTheme) : null,
    fontFamily: text(r.fontFamily, d.fontFamily),
    fontSize: number(r.fontSize, d.fontSize, 10, 20),
    fontWeight: number(r.fontWeight, d.fontWeight, 100, 900),
    fontStyle: oneOf(r.fontStyle, ['normal', 'italic'], d.fontStyle),
    module: oneOf(r.module, MODULES, d.module),
    showStatusBar: bool(r.showStatusBar, d.showStatusBar),
    leftOpen: bool(r.leftOpen, d.leftOpen),
    leftWidth: number(r.leftWidth, d.leftWidth, 180, 480),
    rightOpen: bool(r.rightOpen, d.rightOpen),
    rightWidth: number(r.rightWidth, d.rightWidth, 250, 480),
    rightTab: oneOf(r.rightTab, ['today', 'person'], d.rightTab),
    bottomOpen: bool(r.bottomOpen, d.bottomOpen),
    bottomHeight: number(r.bottomHeight, d.bottomHeight, 100, 900),
    bottomTab: oneOf(r.bottomTab, ['accounts', 'outbox', 'log'], d.bottomTab),
    closeToTray: bool(r.closeToTray, d.closeToTray),
    listWidth: number(r.listWidth, d.listWidth, 260, 900),
    readerHeight: number(r.readerHeight, d.readerHeight, 140, 1200),
    readingPane: oneOf(r.readingPane, ['right', 'bottom', 'off'], d.readingPane),
    density: oneOf(r.density, ['wide', 'normal', 'compact'], d.density),
    conversations: bool(r.conversations, d.conversations),
    focusedTab: bool(r.focusedTab, d.focusedTab),
    sort: oneOf(r.sort, ['date', 'from', 'subject', 'size', 'importance', 'flag', 'attachments'], d.sort),
    ascending: bool(r.ascending, d.ascending),
    // Before revision 1 the default was "after 2 seconds": whoever never changed that gets the new one.
    markRead: !r.revision && r.markRead === 'delay' && r.markReadSeconds === 2 ? d.markRead : oneOf(r.markRead, ['now', 'delay', 'leave', 'never'], d.markRead),
    markReadSeconds: number(r.markReadSeconds, d.markReadSeconds, 1, 60),
    afterDelete: oneOf(r.afterDelete, ['next', 'previous', 'none'], d.afterDelete),
    confirmDelete: bool(r.confirmDelete, d.confirmDelete),
    readerZoom: number(r.readerZoom, d.readerZoom, 50, 250),
    darkMail: bool(r.darkMail, d.darkMail),
    mailFont: text(r.mailFont, d.mailFont),
    mailFontSize: number(r.mailFontSize, d.mailFontSize, 8, 24),
    undoSeconds: oneOf(Number(r.undoSeconds), [0, 5, 10, 20, 30], d.undoSeconds),
    attachmentReminder: bool(r.attachmentReminder, d.attachmentReminder),
    spellcheck: bool(r.spellcheck, d.spellcheck),
    quoteTop: bool(r.quoteTop, d.quoteTop),
    calendarView: oneOf(r.calendarView, CALENDAR_VIEWS, d.calendarView),
    weekStart: oneOf(Number(r.weekStart), [0, 1, 2, 3, 4, 5, 6], d.weekStart),
    showLunar: bool(r.showLunar, d.showLunar),
    showTerms: bool(r.showTerms, d.showTerms),
    showFeasts: bool(r.showFeasts, d.showFeasts),
    dayStart: number(r.dayStart, d.dayStart, 0, 12),
    dayEnd: number(r.dayEnd, d.dayEnd, 13, 24),
    slotMinutes: oneOf(Number(r.slotMinutes), [15, 30, 60], d.slotMinutes),
    defaultReminder: number(r.defaultReminder, d.defaultReminder, -1, 40320),
    weekNumbers: bool(r.weekNumbers, d.weekNumbers),
    placeMap: bool(r.placeMap, d.placeMap),
    peopleSort: oneOf(r.peopleSort, ['name', 'last', 'company'], d.peopleSort),
    tasksDone: bool(r.tasksDone, d.tasksDone),
    showStartPage: bool(r.showStartPage, d.showStartPage),
    startShowToday: bool(r.startShowToday, d.startShowToday),
    startShowBackground: bool(r.startShowBackground, d.startShowBackground),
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
    animationSpeed: number(r.animationSpeed, d.animationSpeed, 0, 300),
    animationRandom: bool(r.animationRandom, d.animationRandom),
    animationInterval: oneOf(Number(r.animationInterval), ANIMATION_INTERVALS, d.animationInterval),
    guideLanguage: oneOf(r.guideLanguage, ['', 'ko', 'en'], d.guideLanguage),
    guideSize: number(r.guideSize, d.guideSize, 50, 250),
    revision: d.revision,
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
  const key = 'mysecuritychecker.installToken';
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
