// The desktop's incoming-call window (always on top, bottom right). It shows the ringing call from the
// core and answers or declines it; the main window then takes over the media.

import "./styles.css";
import { CoreClient } from "./core.js";
import { coreUrl, host } from "./host.js";
import { setLanguage, systemLanguage, t } from "./i18n.js";
import { icon } from "./icons.js";
import { incomingCard } from "./incoming-card.js";
import { startTone, stopTone } from "./ringtone.js";
import { esc } from "./util.js";

const client = new CoreClient(coreUrl);
let contacts = [];
let settings = { ringtone: true, theme: "system", language: "" };
let shown = null;
window.__myfacetalkIncoming = { client, get shown() { return shown; } };

function theme() {
  const dark = settings.theme === "dark" || (settings.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

function render(call) {
  const root = document.getElementById("incoming");
  if (!call || call.dir !== "in" || call.state !== "incoming") {
    if (shown) {
      shown = null;
      root.innerHTML = "";
      stopTone();
      host.closeIncoming();
    }
    return;
  }
  if (shown === call.id) return;
  shown = call.id;
  root.innerHTML = "";
  const bar = document.createElement("div");
  bar.className = "inc-bar";
  bar.setAttribute("data-tauri-drag-region", "");
  bar.innerHTML = `<img src="/favicon.png" alt="" data-tauri-drag-region><b data-tauri-drag-region>${esc(t("appName"))}</b><span class="tb-spacer" data-tauri-drag-region></span>
    <button class="win close" title="${esc(t("close"))}">${icon("close", 14)}</button>`;
  bar.querySelector("button").onclick = () => host.closeIncoming();
  root.appendChild(bar);
  root.appendChild(
    incomingCard(call, contacts, {
      accept: (video) => client.op("call.accept", { id: call.id, video }).catch(() => {}),
      decline: () => client.op("call.reject", { id: call.id }).catch(() => {}),
    }),
  );
  if (settings.ringtone) startTone("ring", { style: settings.ringStyle, volume: settings.ringVolume });
  // Size the window to the card (a caller with many details is taller), then show it.
  requestAnimationFrame(() => {
    const card = root.querySelector(".incoming-card");
    card.style.flex = "none";
    const height = Math.ceil(bar.offsetHeight + card.offsetHeight);
    card.style.flex = "";
    host.presentIncoming(height);
  });
}

client.on("status", async (status) => {
  if (status !== "open") return;
  const snap = await client.op("hello");
  contacts = snap.contacts;
  settings = snap.settings;
  setLanguage(settings.language || systemLanguage());
  theme();
  render(snap.call);
});
client.on("contacts", (e) => (contacts = e.contacts));
client.on("settings", (e) => {
  settings = e.settings;
  setLanguage(settings.language || systemLanguage());
  theme();
});
client.on("call", ({ call }) => render(call));
addEventListener("contextmenu", (e) => e.preventDefault());
setLanguage(systemLanguage());
client.connect();
