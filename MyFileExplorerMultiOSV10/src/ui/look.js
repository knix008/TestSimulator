import { invoke } from "../core/api.js";
import { setLanguage } from "../core/i18n.js";
import { applyThemeVars, themeColors, themeVars } from "../core/themes.js";

let shownWallpaper = "";

/** Colours, text size and language on the whole page. */
export function applyLook(settings, { opaque = false } = {}) {
  const colors = themeColors(settings.theme, settings.customTheme);
  const root = document.documentElement;
  applyThemeVars(root, themeVars(colors, opaque ? 0 : settings.transparency), colors.mode);
  root.style.setProperty("--font", `${settings.fontSize}px`);
  setLanguage(settings.language);
}

export async function applyWallpaper(layer, settings) {
  layer.style.opacity = settings.wallpaperOpacity / 100;
  if (settings.wallpaper === shownWallpaper) return;
  shownWallpaper = settings.wallpaper;
  const url = settings.wallpaper ? await invoke("wallpaper", { name: settings.wallpaper }) : null;
  if (settings.wallpaper === shownWallpaper) layer.style.backgroundImage = url ? `url("${url}")` : "";
}
