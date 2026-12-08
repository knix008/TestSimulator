import { DEFAULT_WEEK_START, weekStartKey } from './week.js';
const KEY = 'myworkspace-settings';

/** Both side panels share one minimum. The separator cannot drag them narrower than this. */
export const PANEL_MIN = 280;
export const PANEL_MAX = 640;

const panelWidth = (value) => {
  const width = Math.round(Number(value));
  if (!Number.isFinite(width)) return PANEL_MIN;
  return Math.max(PANEL_MIN, Math.min(PANEL_MAX, width));
};

export const DEFAULTS = {
  language: 'ko',
  theme: 'light',
  customTheme: null,
  fontFamily: '',
  fontSize: 13,
  fontWeight: 400,
  fontStyle: 'normal',
  showLeftPanel: true,
  /** Sections of the left navigation that are folded shut: { company, spaces, work, project, admin }. */
  navFolded: {},
  /** Sections of the right panel that are folded shut, by section id. */
  sideFolded: {},
  showRightPanel: true,
  leftWidth: PANEL_MIN,
  rightWidth: PANEL_MIN,
  showStartPage: true,
  showWelcome: true,
  /** Reminders of my issues due tomorrow or today, and of overdue ones (domain/reminders.js). */
  dueReminders: true,
  // The issue list's columns besides key and summary, in this order (ui/pages.js ISSUE_COLUMNS).
  issueColumns: ['type', 'status', 'priority', 'assignee', 'sprint', 'points'],
  startShowProjects: true,
  startShowExamples: true,
  startShowBackground: true,
  background: 'board',
  /** How fast the start page's background moves, 0 (still) – 100 (fastest, three times the normal pace). */
  backgroundSpeed: 33,
  /** The scale backgroundSpeed is kept in: 100 since the 0–100 range (before: 0–300 %, see backgroundSpeed()). */
  backgroundSpeedScale: 100,
  /** How see-through the start page's moving background is, 0 (opaque) – 90 %. */
  backgroundTransparency: 0,
  backgroundRandom: false,
  backgroundInterval: 0,
  launchAtStartup: false,
  autoLogin: false,
  /** The first day of the week in every calendar: 'mon', 'sun' or 'sat' (src/domain/week.js). */
  weekStart: DEFAULT_WEEK_START,
  recent: [],
};

let current = null;

export function loadSettings() {
  if (current) return current;
  let stored = {};
  try {
    stored = JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}') || {};
  } catch {
    stored = {};
  }
  current = {
    ...DEFAULTS,
    ...stored,
    recent: Array.isArray(stored.recent) ? stored.recent.filter((item) => typeof item === 'string').slice(0, 8) : [],
    fontSize: Number(stored.fontSize) || DEFAULTS.fontSize,
    navFolded: stored.navFolded && typeof stored.navFolded === 'object' && !Array.isArray(stored.navFolded) ? { ...stored.navFolded } : {},
    sideFolded: stored.sideFolded && typeof stored.sideFolded === 'object' && !Array.isArray(stored.sideFolded) ? { ...stored.sideFolded } : {},
    leftWidth: panelWidth(stored.leftWidth),
    rightWidth: panelWidth(stored.rightWidth),
    showStartPage: stored.showStartPage !== false,
    showWelcome: stored.showWelcome !== false,
    dueReminders: stored.dueReminders !== false,
    issueColumns: Array.isArray(stored.issueColumns) ? stored.issueColumns.filter((item) => typeof item === 'string').slice(0, 20) : DEFAULTS.issueColumns,
    startShowProjects: stored.startShowProjects !== false,
    startShowExamples: stored.startShowExamples !== false,
    startShowBackground: stored.startShowBackground !== false,
    backgroundSpeed: Number.isFinite(Number(stored.backgroundSpeed)) && stored.backgroundSpeed !== '' && stored.backgroundSpeed != null
      ? backgroundSpeed(stored.backgroundSpeedScale === 100 ? stored.backgroundSpeed : Number(stored.backgroundSpeed) / 3)
      : DEFAULTS.backgroundSpeed,
    backgroundSpeedScale: 100,
    backgroundRandom: stored.backgroundRandom === true,
    backgroundTransparency: backgroundTransparency(stored.backgroundTransparency),
    launchAtStartup: stored.launchAtStartup === true,
    autoLogin: stored.autoLogin === true,
    weekStart: weekStartKey(stored.weekStart),
    // List views (the audit log…): column order, widths and sort, per list.
    listViews: stored.listViews && typeof stored.listViews === 'object' ? stored.listViews : {},
    backgroundInterval: [0, 15, 30, 60, 120, 300].includes(Number(stored.backgroundInterval)) ? Number(stored.backgroundInterval) : 0,
  };
  return current;
}

/**
 * Reads the settings again from storage into the same object (another window of this program changed them:
 * the settings window). Returns that object.
 */
export function refreshSettings() {
  const keep = current;
  current = null;
  const fresh = loadSettings();
  if (keep) { for (const key of Object.keys(keep)) delete keep[key]; Object.assign(keep, fresh); current = keep; }
  return current;
}

export const SETTINGS_KEY = KEY;

/** The start background's transparency made valid: a whole number 0–100 (%; 100 hides it), 0 when unset. */
/** The background speed kept between 0 and 100 (whole numbers). */
export function backgroundSpeed(value) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : DEFAULTS.backgroundSpeed;
}

/** How many times the normal pace the background moves at: 0 → still, 33 → about normal, 100 → three times. */
export function backgroundPace(value) {
  return (backgroundSpeed(value) * 3) / 100;
}

export function backgroundTransparency(value) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : 0;
}

export function saveSettings() {
  const settings = loadSettings();
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* the workspace itself still lives in IndexedDB */
  }
}

/** First launch after an installer reset marker: preferences return to defaults once per token. */
/** Applies the installer's language once (by its token), over the language kept from an earlier install. */
export function applyInstallLanguage(language, token) {
  const settings = loadSettings();
  if (language !== 'ko' && language !== 'en') return settings;
  const seen = globalThis.localStorage?.getItem('myworkspace-install-language');
  if (token && seen === token) return settings;
  settings.language = language;
  saveSettings();
  if (token) globalThis.localStorage?.setItem('myworkspace-install-language', token);
  return settings;
}

export function applyInstall(token, language) {
  const settings = loadSettings();
  if (token && globalThis.localStorage?.getItem('myworkspace-install') !== token) {
    globalThis.localStorage?.setItem('myworkspace-install', token);
    Object.assign(settings, DEFAULTS, { language: language === 'en' ? 'en' : 'ko' });
    saveSettings();
  } else if ((language === 'ko' || language === 'en') && !globalThis.localStorage?.getItem(KEY)) {
    settings.language = language;
    saveSettings();
  }
  return settings;
}

export function rememberPath(path) {
  if (!path) return;
  const settings = loadSettings();
  settings.recent = [path, ...settings.recent.filter((item) => item !== path)].slice(0, 8);
  saveSettings();
}
