import { FONT_FLAGS, FONT_STYLES, fontStyleOf, normalizeFonts } from "./fonts.js";
import { DEFAULT_CUSTOM_THEME, DEFAULT_THEME_ID, isTheme, sanitizeCustomTheme } from "./themes.js";
import { sanitizeCardLayout } from "./card-layout.js";
import { CITIES } from "../today/info.js";
import { AREA_IDS, NEWS_AREAS, sitesFor } from "../today/sites.js";

/**
 * What a window shows. The lists name what is left out, not what is in: everything is
 * shown until the reader turns it off, and an area or site added in a later version
 * shows up by itself.
 *   hidden  areas without a card
 *   off     { area: [site, …] } sites not read for that area
 *   layout  the cards' places once one was moved, else null for the folding grid
 *   width   the room the cards had when they were placed; at another width they flow
 */
export const DEFAULT_BOARD = { hidden: [], off: {}, layout: null, width: 0 };

export const DEFAULT_SETTINGS = {
  language: "ko",
  theme: DEFAULT_THEME_ID,
  customTheme: { ...DEFAULT_CUSTOM_THEME },
  transparency: 10,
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
  defaultBoard: cloneBoard(DEFAULT_BOARD),
  zoom: 100,
  refreshMinutes: 30,
  perSite: 10,
  order: "mixed",
  thumbnails: true,
  city: "seoul",
  startAtLogin: false,
  windowSize: null,
  windowPosition: null,
  windowMaximized: false,
};

/** How often every card is read again. */
export const REFRESH_MINUTES = [10, 20, 30, 60, 120, 180];
/** Headlines taken from each site for one area. */
export const PER_SITE = [3, 5, 10, 15, 20];
export const ORDERS = ["mixed", "latest"];

/** Each window keeps its own board, place and fonts; the rest is one setting for all. Same as WINDOW_FIELDS in store.rs. */
export const WINDOW_FIELDS = ["defaultBoard", "windowSize", "windowPosition", "windowMaximized", "fonts"];

export function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, number));
}

function nearest(list, value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return list.reduce((best, step) => (Math.abs(step - number) < Math.abs(best - number) ? step : best));
}

export function cloneBoard(board) {
  return structuredClone({ hidden: board?.hidden || [], off: board?.off || {}, layout: board?.layout || null, width: board?.width || 0 });
}

export function sanitizeBoard(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const hidden = AREA_IDS.filter((id) => Array.isArray(source.hidden) && source.hidden.includes(id));
  const off = {};
  for (const area of NEWS_AREAS) {
    const wanted = source.off?.[area];
    const list = Array.isArray(wanted) ? sitesFor(area).map((site) => site.id).filter((id) => wanted.includes(id)) : [];
    if (list.length) off[area] = list;
  }
  const layout = sanitizeCardLayout(source.layout, AREA_IDS);
  return { hidden, off, layout, width: layout ? Math.round(clamp(source.width, 0, 20000)) : 0 };
}

/** The areas this board shows, in the catalogue's order. */
export function shownAreas(board) {
  return AREA_IDS.filter((id) => !board?.hidden?.includes(id));
}

/** The sites this board reads for one area. */
export function boardSites(board, area) {
  return sitesFor(area).map((site) => site.id).filter((id) => !board?.off?.[area]?.includes(id));
}

/** A short name for a window in the tray: its first areas and how many more. */
export function windowLabel(board, language, index, areaName = (id) => id) {
  const areas = shownAreas(sanitizeBoard(board));
  const names = areas.slice(0, 2).map(areaName);
  const rest = areas.length - names.length;
  const more = rest > 0 ? (language === "en" ? ` +${rest}` : ` 외 ${rest}`) : "";
  return `${index + 1}. ${names.join(", ")}${more}`;
}

export function sanitizeSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const settings = { ...DEFAULT_SETTINGS, ...source, defaultBoard: sanitizeBoard(source.defaultBoard) };
  settings.language = settings.language === "en" ? "en" : "ko";
  settings.theme = isTheme(settings.theme) ? settings.theme : DEFAULT_SETTINGS.theme;
  settings.customTheme = sanitizeCustomTheme(settings.customTheme);
  settings.transparency = clamp(settings.transparency ?? DEFAULT_SETTINGS.transparency, 0, 100);
  settings.backgroundOpacity = clamp(settings.backgroundOpacity ?? DEFAULT_SETTINGS.backgroundOpacity, 0, 100);
  settings.fontSize = clamp(settings.fontSize || 14, 8, 72);
  settings.fontStyle = FONT_STYLES.includes(settings.fontStyle) ? settings.fontStyle : "normal";
  for (const flag of FONT_FLAGS) settings[flag] = Boolean(settings[flag]);
  settings.fontStyle = fontStyleOf(settings.fontBold, settings.fontItalic);
  settings.fontFamily = String(settings.fontFamily || DEFAULT_SETTINGS.fontFamily);
  settings.fonts = normalizeFonts(source.fonts, settings);
  settings.zoom = clamp(settings.zoom || 100, 50, 200);
  settings.refreshMinutes = nearest(REFRESH_MINUTES, settings.refreshMinutes, DEFAULT_SETTINGS.refreshMinutes);
  settings.perSite = nearest(PER_SITE, settings.perSite, DEFAULT_SETTINGS.perSite);
  settings.order = ORDERS.includes(settings.order) ? settings.order : DEFAULT_SETTINGS.order;
  settings.thumbnails = settings.thumbnails !== false;
  settings.city = CITIES.some((city) => city.id === settings.city) ? settings.city : DEFAULT_SETTINGS.city;
  for (const field of ["backgroundImage", "backgroundName", "lastDirectory", "imageDirectory"]) {
    settings[field] = typeof settings[field] === "string" ? settings[field] : "";
  }
  settings.startAtLogin = Boolean(settings.startAtLogin);
  const size = settings.windowSize;
  settings.windowSize = Number(size?.width) >= 1 && Number(size?.height) >= 1 ? { width: Math.round(Number(size.width)), height: Math.round(Number(size.height)) } : null;
  const position = settings.windowPosition;
  settings.windowPosition =
    position && Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.y)) ? { x: Math.round(Number(position.x)), y: Math.round(Number(position.y)) } : null;
  settings.windowMaximized = Boolean(settings.windowMaximized);
  return settings;
}
