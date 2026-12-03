// What only the desktop app can do (frameless window, tray, autostart). In a browser these do nothing.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The core's WebSocket address. */
export async function coreUrl() {
  if (isDesktop) return (await invoke("core_endpoint")).url;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
}

const win = () => getCurrentWindow();

export const host = {
  isDesktop,
  platform: isDesktop ? navigator.userAgent : "web",
  mainReady: () => isDesktop && invoke("main_ready").catch(() => {}),
  fitMinWidth: (width) => (isDesktop ? invoke("fit_min_width", { width }).catch(() => {}) : Promise.resolve()),
  minimize: () => isDesktop && win().minimize(),
  toggleMaximize: () => isDesktop && win().toggleMaximize(),
  isMaximized: async () => (isDesktop ? win().isMaximized() : false),
  onResized: (fn) => (isDesktop ? win().onResized(fn) : Promise.resolve(() => {})),
  close: () => isDesktop && invoke("close_main"),
  startDrag: () => isDesktop && win().startDragging(),
  startResize: () => isDesktop && win().startResizeDragging("SouthEast"),
  setLanguage: (language) => isDesktop && invoke("set_language", { language }).catch(() => {}),
  setAutostart: (on) => (isDesktop ? invoke("set_autostart", { on }) : Promise.resolve(false)),
  openMain: () => isDesktop && invoke("open_main"),
  closeIncoming: () => isDesktop && invoke("close_incoming"),
  presentIncoming: (height) => isDesktop && invoke("present_incoming", { height }).catch(() => {}),
  /** The settings window: opens it (or brings it forward) on a tab. */
  openSettings: (tab = "general") => isDesktop && invoke("open_settings", { tab }).catch(() => {}),
  /** In the settings window: the tab it was opened on, then show it once drawn. */
  settingsTab: () => (isDesktop ? invoke("settings_tab") : Promise.resolve("general")),
  settingsReady: () => isDesktop && invoke("settings_ready").catch(() => {}),
  closeSettings: () => isDesktop && invoke("close_settings").catch(() => {}),
  /** In the settings window: opened again on another tab. */
  onSettingsTab: (fn) => (isDesktop ? listen("settings-tab", (e) => fn(e.payload)) : Promise.resolve(() => {})),
  /** Tray menu picks ("call", "profile", "settings", "about"). */
  onAction: (fn) => (isDesktop ? listen("host-action", (e) => fn(e.payload)) : Promise.resolve(() => {})),
};
