// The desktop's settings window: its own fixed-size window (no resizing, no scroll bars) with the
// settings pages. It talks to the core like the main window; the main window hears every change
// through the core's "settings" event.

import "./styles.css";
import { CoreClient } from "./core.js";
import { coreUrl, host } from "./host.js";
import { setLanguage, systemLanguage, t } from "./i18n.js";
import { icon } from "./icons.js";
import { stopTone } from "./ringtone.js";
import { settingsView } from "./settings-pages.js";
import { confirmBox, h, installCopyHandler, toast } from "./ui.js";
import { esc } from "./util.js";

const client = new CoreClient(coreUrl);
const S = {
  mode: "desktop",
  version: "",
  build: null,
  settings: { theme: "system", language: "" },
  addresses: [],
  listen: { ok: true, port: 0, error: "" },
};
let view = null;
let tab = "general";
let presented = false;
window.__myfacetalkSettings = { client, S, get view() { return view; } };

const darkQuery = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const theme = S.settings.theme === "system" ? (darkQuery.matches ? "dark" : "light") : S.settings.theme;
  document.documentElement.dataset.theme = theme;
}
darkQuery.addEventListener("change", applyTheme);

function close() {
  view?.stop();
  stopTone();
  host.closeSettings();
}

async function save(patch, quiet) {
  try {
    S.settings = await client.op("settings.save", { settings: patch });
    if (!quiet) applyTheme();
  } catch (e) {
    toast(e.message, "error");
  }
}

/** Reset: every setting back to its default after asking (the call port stays); the window redraws. */
async function resetSettings() {
  if (!(await confirmBox(t("resetSettingsAsk"), { danger: true, okIcon: "refresh", okLabel: t("reset") }))) return;
  try {
    S.settings = await client.op("settings.reset");
    render();
    toast(t("resetDone"), "ok", 1800);
  } catch (e) {
    toast(e.message, "error");
  }
}

/** Draws the whole window in the current language, on `tab`. */
function render() {
  if (view) tab = view.tab;
  view?.stop();
  setLanguage(S.settings.language || systemLanguage());
  document.documentElement.lang = S.settings.language || systemLanguage();
  document.title = `${t("settings")} — ${t("appName")}`;
  applyTheme();
  document.body.innerHTML = "";
  const box = h(`<div class="modal settings-dialog window-dialog" role="dialog">
      <header class="modal-head" data-tauri-drag-region>${icon("settings", 20)}<h2 data-tauri-drag-region>${esc(t("settings"))}</h2>
        <button class="icon-btn close" title="${esc(t("close"))}">${icon("close", 16)}</button></header>
      <div class="modal-body"></div>
      <footer class="modal-foot"><button class="btn reset-btn">${icon("refresh", 16)}<span>${esc(t("reset"))}</span></button><button class="btn close-btn">${icon("close", 16)}<span>${esc(t("close"))}</span></button></footer>
    </div>`);
  view = settingsView({ state: () => S, save, toast, onLanguage: () => {} }, tab);
  box.querySelector(".modal-body").appendChild(view.el);
  box.querySelector(".modal-head .close").onclick = close;
  box.querySelector(".modal-foot .close-btn").onclick = close;
  box.querySelector(".modal-foot .reset-btn").onclick = resetSettings;
  document.body.appendChild(box);
  if (!presented) {
    presented = true;
    requestAnimationFrame(() => host.settingsReady());
  }
}

client.on("status", async (status) => {
  if (status !== "open") return;
  const snap = await client.op("hello");
  Object.assign(S, { mode: snap.mode, version: snap.version, build: snap.build, settings: snap.settings, addresses: snap.addresses, listen: snap.listen });
  render();
});
client.on("settings", ({ settings }) => {
  const redraw = settings.language !== S.settings.language;
  S.settings = settings;
  if (redraw) render();
  else applyTheme();
});
client.on("listen", ({ listen }) => {
  S.listen = listen;
  if (view?.tab === "network" || view?.tab === "about") view.show(view.tab);
});

host.onSettingsTab((next) => {
  tab = next;
  view?.show(next);
});
installCopyHandler();
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.querySelector(".select.open, .menu")) close();
});
addEventListener("contextmenu", (e) => {
  if (!e.target.closest("input, textarea")) e.preventDefault();
});

setLanguage(systemLanguage());
host.settingsTab().then((first) => {
  tab = first || "general";
  client.connect();
});
