import { FONT_FLAGS, FONT_STYLES, fontStyleOf, normalizeFonts } from "./fonts.js";
import { DEFAULT_CUSTOM_THEME, DEFAULT_THEME_ID, isTheme, sanitizeCustomTheme } from "./themes.js";
import { DEFAULT_ALERTS, DEFAULT_METRICS, findMetric, metricName, normalizeAlerts, normalizeMetrics } from "../monitor/metrics.js";
import { BYTE_UNITS, TEMP_UNITS } from "../monitor/format.js";
import { PROCESS_SORTS, hostLabel, normalizeHost } from "../monitor/service.js";
import { sanitizeOverviewLayout, sanitizeSavedLayouts } from "./overview-layout.js";

const LEGACY_THEMES = {
  light: "light-paper",
  dark: "dark-ink",
  ocean: "light-sky",
  sunset: "light-peach",
  forest: "dark-forest",
  midnight: "dark-midnight",
  contrast: "dark-obsidian",
  aurora: "dark-aurora",
};

/** What a window watches: this computer (host "") or another one, and which metrics. */
export const DEFAULT_BOARD = {
  host: "",
  metrics: [...DEFAULT_METRICS],
  activeMetric: DEFAULT_METRICS[0],
};

export const DEFAULT_SETTINGS = {
  language: "ko",
  theme: DEFAULT_THEME_ID,
  customTheme: { ...DEFAULT_CUSTOM_THEME },
  transparency: 30,
  fontFamily: "Segoe UI",
  fontSize: 14,
  fontStyle: "normal",
  fontBold: false,
  fontItalic: false,
  fontUnderline: false,
  fontStrike: false,
  fonts: normalizeFonts(null, { fontFamily: "Segoe UI" }),
  backgroundImage: "",
  backgroundName: "",
  backgroundOpacity: 40,
  lastDirectory: "",
  imageDirectory: "",
  recentFiles: [],
  defaultBoard: cloneBoard(DEFAULT_BOARD),
  zoom: 100,
  byteUnits: "binary",
  tempUnit: "c",
  // The program opens on all six parts, each with its gauge.
  sceneMode: "overview",
  focusSection: "metrics",
  // null keeps the overview a grid that folds with the window; moving or resizing a card fixes every card's place.
  overviewLayout: null,
  // Arrangements saved by name, to bring back later: [{ name, layout }].
  savedCardLayouts: [],
  rotateSeconds: 0,
  updateSeconds: 2,
  processLimit: 15,
  processSort: "cpu",
  alerts: { ...DEFAULT_ALERTS },
  alertNotify: true,
  startAtLogin: false,
  windowSize: null,
  windowPosition: null,
  windowMaximized: false,
};

/** How often the numbers are read again. The Rust sampler takes the fastest any window asks for. */
export const UPDATE_SECONDS = [1, 2, 3, 5, 10, 30, 60];

/**
 * The window shows one metric at a time, every metric as a list, all six
 * parts at once, or one of those parts alone.
 */
export const SCENE_MODES = ["single", "all", "overview", "focus"];

/** The parts the overview shows; "focus" shows one of them alone. Same as SECTIONS in monitor-view.js. */
export const FOCUS_SECTIONS = ["metrics", "cores", "processes", "disks", "network", "system"];

/** How often the single-metric window moves to the next one. 0 turns it off. */
export const ROTATE_SECONDS = [0, 3, 5, 10, 30, 60];

/** Rows the processes window lists. */
export const PROCESS_LIMITS = [10, 15, 20, 30];

/**
 * Each window keeps its own board, its own place on the screen, and its own
 * fonts. Language, theme and alerts stay one setting for every window.
 */
export const WINDOW_FIELDS = ["defaultBoard", "windowSize", "windowPosition", "windowMaximized", "fonts"];

/** The main process owns this list, so a window never writes it back. */
export const WINDOW_LIST_FIELD = "windows";

/** At most this many windows besides the first. */
export const MAX_EXTRA_WINDOWS = 15;

/** Settings without the per-window part, for telling the other windows what changed. */
export function sharedSettings(settings) {
  const shared = { ...(settings && typeof settings === "object" ? settings : {}) };
  for (const field of WINDOW_FIELDS) delete shared[field];
  delete shared[WINDOW_LIST_FIELD];
  return shared;
}

/**
 * The windows opened besides the first one. A slot is an id, a board, and the
 * last rectangle; a slot that lost its id or its board is dropped.
 */
export function sanitizeWindowSlots(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const slots = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const id = String(entry.id || "").trim();
    if (!/^w[0-9a-z]+$/i.test(id) || seen.has(id)) continue;
    seen.add(id);
    const bounds = entry.bounds && typeof entry.bounds === "object" ? entry.bounds : null;
    const rect =
      bounds && ["x", "y", "width", "height"].every((key) => Number.isFinite(Number(bounds[key])))
        ? {
            x: Math.round(Number(bounds.x)),
            y: Math.round(Number(bounds.y)),
            width: Math.round(Number(bounds.width)),
            height: Math.round(Number(bounds.height)),
          }
        : null;
    const fonts = entry.fonts && typeof entry.fonts === "object" ? normalizeFonts(entry.fonts, {}) : null;
    slots.push({ id, board: sanitizeBoard(entry.board), bounds: rect, ...(fonts ? { fonts } : {}) });
    if (slots.length >= MAX_EXTRA_WINDOWS) break;
  }
  return slots;
}

/** A short name for a window in the tray: the computer and the first metrics it shows. */
export function windowLabel(board, language, index) {
  const safe = sanitizeBoard(board);
  const ko = language !== "en";
  const where = hostLabel(safe.host) || (ko ? "이 컴퓨터" : "This computer");
  const names = safe.metrics.slice(0, 2).map((id) => metricName(id, language));
  const more = safe.metrics.length > 2 ? (ko ? ` 외 ${safe.metrics.length - 2}` : ` +${safe.metrics.length - 2}`) : "";
  return `${index + 1}. ${where} · ${names.join(", ")}${more}`;
}

export function normalizeUpdateSeconds(value) {
  const seconds = Number(value);
  if (UPDATE_SECONDS.includes(seconds)) return seconds;
  if (Number.isFinite(seconds) && seconds > 0) {
    return UPDATE_SECONDS.reduce((best, step) => (Math.abs(step - seconds) < Math.abs(best - seconds) ? step : best));
  }
  return DEFAULT_SETTINGS.updateSeconds;
}

export function normalizeSceneMode(value) {
  return SCENE_MODES.includes(value) ? value : DEFAULT_SETTINGS.sceneMode;
}

export function normalizeRotateSeconds(value) {
  const seconds = Number(value);
  return ROTATE_SECONDS.includes(seconds) ? seconds : DEFAULT_SETTINGS.rotateSeconds;
}

export function normalizeProcessLimit(value) {
  const count = Number(value);
  if (PROCESS_LIMITS.includes(count)) return count;
  if (Number.isFinite(count) && count > 0) {
    return PROCESS_LIMITS.reduce((best, step) => (Math.abs(step - count) < Math.abs(best - count) ? step : best));
  }
  return DEFAULT_SETTINGS.processLimit;
}

export function normalizeProcessSort(value) {
  return PROCESS_SORTS.includes(value) ? value : DEFAULT_SETTINGS.processSort;
}

export function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, number));
}

export function cloneBoard(board) {
  return { ...board, metrics: [...(board?.metrics || [])] };
}

export function sanitizeBoard(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const metrics = normalizeMetrics(source.metrics);
  const active = metrics.includes(source.activeMetric) && findMetric(source.activeMetric) ? source.activeMetric : metrics[0];
  return {
    host: normalizeHost(source.host),
    metrics,
    activeMetric: active,
  };
}

export function sanitizeSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const settings = {
    ...DEFAULT_SETTINGS,
    ...source,
    defaultBoard: sanitizeBoard(source.defaultBoard || DEFAULT_SETTINGS.defaultBoard),
  };
  settings.language = settings.language === "en" ? "en" : "ko";
  const migrated = LEGACY_THEMES[settings.theme] || settings.theme;
  settings.theme = isTheme(migrated) ? migrated : DEFAULT_SETTINGS.theme;
  settings.customTheme = sanitizeCustomTheme(settings.customTheme);
  settings.transparency = clamp(settings.transparency ?? DEFAULT_SETTINGS.transparency, 0, 100);
  settings.backgroundOpacity = clamp(settings.backgroundOpacity ?? DEFAULT_SETTINGS.backgroundOpacity, 0, 100);
  settings.fontSize = clamp(settings.fontSize || 14, 8, 72);
  settings.fontStyle = FONT_STYLES.includes(settings.fontStyle) ? settings.fontStyle : "normal";
  if (source.fontBold == null) settings.fontBold = settings.fontStyle === "bold" || settings.fontStyle === "bolditalic";
  if (source.fontItalic == null) settings.fontItalic = settings.fontStyle === "italic" || settings.fontStyle === "bolditalic";
  for (const flag of FONT_FLAGS) settings[flag] = Boolean(settings[flag]);
  settings.fontStyle = fontStyleOf(settings.fontBold, settings.fontItalic);
  settings.fontFamily = String(settings.fontFamily || DEFAULT_SETTINGS.fontFamily);
  settings.fonts = normalizeFonts(source.fonts, settings);
  settings.zoom = clamp(settings.zoom || 100, 50, 200);
  settings.byteUnits = BYTE_UNITS.includes(settings.byteUnits) ? settings.byteUnits : DEFAULT_SETTINGS.byteUnits;
  settings.tempUnit = TEMP_UNITS.includes(settings.tempUnit) ? settings.tempUnit : DEFAULT_SETTINGS.tempUnit;
  settings.sceneMode = normalizeSceneMode(settings.sceneMode);
  settings.focusSection = FOCUS_SECTIONS.includes(settings.focusSection) ? settings.focusSection : DEFAULT_SETTINGS.focusSection;
  settings.overviewLayout = sanitizeOverviewLayout(settings.overviewLayout, FOCUS_SECTIONS);
  settings.savedCardLayouts = sanitizeSavedLayouts(settings.savedCardLayouts, FOCUS_SECTIONS);
  settings.rotateSeconds = normalizeRotateSeconds(settings.rotateSeconds);
  settings.updateSeconds = normalizeUpdateSeconds(settings.updateSeconds);
  settings.processLimit = normalizeProcessLimit(settings.processLimit);
  settings.processSort = normalizeProcessSort(settings.processSort);
  settings.alerts = normalizeAlerts(settings.alerts);
  settings.alertNotify = settings.alertNotify !== false;
  settings.backgroundImage = typeof settings.backgroundImage === "string" ? settings.backgroundImage : "";
  settings.backgroundName = typeof settings.backgroundName === "string" ? settings.backgroundName : "";
  settings.lastDirectory = typeof settings.lastDirectory === "string" ? settings.lastDirectory : "";
  settings.imageDirectory = typeof settings.imageDirectory === "string" ? settings.imageDirectory : "";
  settings.recentFiles = Array.isArray(settings.recentFiles) ? settings.recentFiles.filter(Boolean).slice(0, 10) : [];
  settings.startAtLogin = Boolean(settings.startAtLogin);
  // Any real size is kept; the window's own minimum is applied where it is used,
  // so a window shrunk to that minimum still comes back at that minimum.
  const size = settings.windowSize;
  settings.windowSize =
    size && Number.isFinite(Number(size.width)) && Number.isFinite(Number(size.height)) && Number(size.width) >= 1 && Number(size.height) >= 1
      ? { width: Math.round(Number(size.width)), height: Math.round(Number(size.height)) }
      : null;
  const position = settings.windowPosition;
  settings.windowPosition =
    position && Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.y))
      ? { x: Math.round(Number(position.x)), y: Math.round(Number(position.y)) }
      : null;
  settings.windowMaximized = Boolean(settings.windowMaximized);
  return settings;
}
