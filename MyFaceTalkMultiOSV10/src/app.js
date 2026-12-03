// The main window: a messenger-style layout (people on the left, the conversation on the right) with
// voice/video calls on top. All data lives in the core; this page shows it and sends the user's actions.

import { CallMedia } from "./call.js";
import { CoreClient } from "./core.js";
import { coreUrl, host } from "./host.js";
import { language, setLanguage, systemLanguage, t } from "./i18n.js";
import { icon } from "./icons.js";
import { incomingCard } from "./incoming-card.js";
import { CallRecorder } from "./recorder.js";
import { startTone, stopTone } from "./ringtone.js";
import { settingsView } from "./settings-pages.js";
import { avatar, closeMenu, confirmBox, contextMenu, copyable, copyText, dialog, installCopyHandler, h, iconSelect, stepper, toast, toggle } from "./ui.js";
import {
  DEFAULT_PORT, clock, esc, hasInfo, initials, matches, mergeCards, parseAddress, parseKey, peerKey, pictureToDataUrl, sameDay, sortContacts, timer,
} from "./util.js";

/** Side panel width limits (px). */
const SIDEBAR_MIN = 184;
const SIDEBAR_MAX = Math.round(SIDEBAR_MIN * 1.5);

const S = {
  ready: false,
  online: false,
  mode: host.isDesktop ? "desktop" : "web",
  version: "",
  build: null,
  profile: {},
  contacts: [],
  settings: { theme: "system", language: "", peerPort: DEFAULT_PORT, lanOnly: true, ringtone: true, dnd: false, ringSeconds: 45, sidebar: 184 },
  /** Side panel width for this run: every start begins at the minimum (dragging widens it). */
  sidebarWidth: SIDEBAR_MIN,
  history: [],
  /** Calls the core keeps (it drops the oldest past this). */
  historyMax: 100,
  /** Recorded calls (each belongs to a call in the history). */
  recordings: [],
  threads: {},
  call: null,
  addresses: [],
  listen: { ok: true, port: DEFAULT_PORT, error: "" },
  tab: "chats",
  query: "",
  selected: null,
  messages: new Map(),
  presence: new Map(),
  showInfo: false,
  callChat: false,
  undo: [],
  redo: [],
  endedAt: 0,
};

const client = new CoreClient(coreUrl);
const media = new CallMedia(client, () => S.settings, () => renderCall(), (key) => toast(t(key), "warn"));
const recorder = new CallRecorder(client, media, () => renderCall());
window.__myfacetalk = { S, client, media, recorder, select }; // test hook (e2e drives and inspects the page through it)

const $ = (sel, root = document) => root.querySelector(sel);

// ---- people ----------------------------------------------------------------------------------------

function contactByKey(key) {
  return S.contacts.find((c) => peerKey(c.host, c.port) === key) ?? null;
}

/** Everything known about a peer key: contact, display card, name. */
function person(key) {
  const contact = contactByKey(key);
  const { host: h0, port } = parseKey(key);
  const card = contact ? mergeCards(contact, null) : {};
  return { key, contact, card, host: h0, port, name: card.name || "", label: card.name || h0 };
}

function myAddress() {
  return `${S.addresses[0] ?? "127.0.0.1"}:${S.listen.port || S.settings.peerPort}`;
}

// ---- theme, language --------------------------------------------------------------------------------

const darkQuery = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const theme = S.settings.theme === "system" ? (darkQuery.matches ? "dark" : "light") : S.settings.theme;
  document.documentElement.dataset.theme = theme;
}
darkQuery.addEventListener("change", applyTheme);

function applyLanguage() {
  setLanguage(S.settings.language || systemLanguage());
  host.setLanguage(language());
}

// ---- shell ------------------------------------------------------------------------------------------

function shell() {
  document.body.innerHTML = "";
  const app = h(`<div class="app ${S.mode}">
    <header class="toolbar" data-tauri-drag-region></header>
    <div class="body">
      <aside class="sidebar"></aside>
      <div class="splitter" title=""></div>
      <main class="main"></main>
      <section class="callview hidden"></section>
    </div>
    <footer class="statusbar"></footer>
  </div>`);
  document.body.appendChild(app);
  callView();
  splitter();
}

function toolbar() {
  const bar = $(".toolbar");
  const max = bar.dataset.max === "1";
  bar.innerHTML = `
    <div class="brand" data-tauri-drag-region><img src="/favicon.png" alt="" data-tauri-drag-region><b data-tauri-drag-region>${esc(t("appName"))}</b></div>
    <div class="tb-group">
      ${tb("newContact", "addContact", t("newContact"))}
      ${tb("newCall", "phone", t("newCall"))}
      ${tb("profile", "profile", t("myProfile"))}
    </div>
    <div class="tb-sep"></div>
    <div class="tb-group">
      ${tb("undo", "undo", t("undo"), !S.undo.length)}
      ${tb("redo", "redo", t("redo"), !S.redo.length)}
    </div>
    <div class="tb-sep"></div>
    <div class="tb-group">
      <button class="tb toggle ${S.settings.dnd ? "on" : ""}" data-act="dnd" title="${esc(t("dnd"))}">${icon(S.settings.dnd ? "bellOff" : "bell", 20)}</button>
    </div>
    <div class="tb-spacer" data-tauri-drag-region></div>
    <div class="tb-fixed"></div>
    ${host.isDesktop ? `<div class="win-buttons">
      <button class="win" data-act="min" title="${esc(t("minimize"))}">${icon("minimize", 16)}</button>
      <button class="win" data-act="max" title="${esc(t(max ? "restore" : "maximize"))}">${icon(max ? "restore" : "maximize", 16)}</button>
      <button class="win close" data-act="close" title="${esc(t("closeToTray"))}">${icon("close", 16)}</button></div>` : ""}`;
  const fixed = $(".tb-fixed", bar);
  fixed.appendChild(
    iconSelect({
      value: S.settings.theme,
      title: t("theme"),
      cls: "tb-select",
      options: [
        { value: "system", label: t("themeSystem"), icon: "monitor" },
        { value: "light", label: t("themeLight"), icon: "sun" },
        { value: "dark", label: t("themeDark"), icon: "moon" },
      ],
      onChange: (theme) => saveSettings({ theme }),
    }),
  );
  fixed.appendChild(
    iconSelect({
      value: language(),
      title: t("language"),
      cls: "tb-select",
      options: [
        { value: "ko", label: "한국어", icon: "flagKo" },
        { value: "en", label: "English", icon: "flagEn" },
        { value: "ja", label: "日本語", icon: "flagJa" },
      ],
      onChange: (lang) => saveSettings({ language: lang }),
    }),
  );
  fixed.appendChild(h(tb("settings", "settings", t("settings"))));
  bar.onclick = (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    ({
      newContact: () => contactDialog(null),
      newCall: () => dialDialog(),
      profile: () => profileDialog(),
      settings: () => settingsDialog(),
      undo: () => undoRedo(true),
      redo: () => undoRedo(false),
      dnd: () => saveSettings({ dnd: !S.settings.dnd }),
      min: () => host.minimize(),
      max: () => host.toggleMaximize(),
      close: () => host.close(),
    })[act]?.();
  };
  fitToolbar();
}

function tb(act, iconName, label, disabled = false) {
  return `<button class="tb" data-act="${act}" title="${esc(label)}" ${disabled ? "disabled" : ""}>${icon(iconName, 20)}</button>`;
}

/** Labels hide (icons stay) when the toolbar would not fit; theme, language and window buttons never hide. */
function fitToolbar() {
  const bar = $(".toolbar");
  if (!bar) return;
  bar.classList.remove("compact");
  if (bar.scrollWidth > bar.clientWidth + 1) bar.classList.add("compact");
}
addEventListener("resize", fitToolbar);

/**
 * The toolbar's own width with no free space between its groups (the drag area shrunk to nothing):
 * the window's minimum width, and the width every start begins with.
 */
function toolbarWidth() {
  const bar = $(".toolbar");
  const spacer = $(".tb-spacer", bar);
  const compact = bar.classList.contains("compact");
  bar.classList.remove("compact");
  spacer.style.flex = "0 0 0px";
  spacer.style.minWidth = "0px";
  const last = bar.lastElementChild.getBoundingClientRect();
  const width = last.right - bar.getBoundingClientRect().left + parseFloat(getComputedStyle(bar).paddingRight);
  spacer.style.flex = "";
  spacer.style.minWidth = "";
  bar.classList.toggle("compact", compact);
  return Math.ceil(width);
}

function splitter() {
  const sp = $(".splitter");
  sp.addEventListener("pointerdown", (e) => {
    sp.setPointerCapture(e.pointerId);
    const move = (ev) => {
      S.sidebarWidth = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, ev.clientX));
      $(".sidebar").style.width = `${S.sidebarWidth}px`;
    };
    const up = () => {
      sp.removeEventListener("pointermove", move);
      sp.removeEventListener("pointerup", up);
    };
    sp.addEventListener("pointermove", move);
    sp.addEventListener("pointerup", up);
  });
}

// ---- sidebar ----------------------------------------------------------------------------------------

function sidebar() {
  const side = $(".sidebar");
  side.style.width = `${S.sidebarWidth}px`;
  const unread = Object.values(S.threads).reduce((n, th) => n + (th.unread || 0), 0);
  const me = S.profile;
  side.innerHTML = `
    <div class="me" title="${esc(t("myProfile"))}">
      ${avatar(me, "me", 46)}
      <div class="me-text"><b>${esc(me.name || t("myProfile"))}</b>
        <span class="me-sub">${esc([me.department, me.position].filter(Boolean).join(" · ") || "")}</span></div>
      <span class="state-dot ${S.settings.dnd ? "dnd" : S.call ? "busy" : "ready"}"></span>
    </div>
    <label class="search">${icon("search", 16)}<input type="search" placeholder="${esc(t("search"))}" value="${esc(S.query)}"></label>
    <nav class="tabs">
      ${tab("chats", "chat", t("tabChats"), unread)}
      ${tab("contacts", "contacts", t("tabContacts"))}
      ${tab("recent", "history", t("tabRecent"))}
      <button class="tab-trash" data-act="clearHistory" title="${esc(t("clearHistory"))}" aria-label="${esc(t("clearHistory"))}" ${S.tab === "recent" && S.history.length ? "" : "disabled"}>${icon("trash", 18)}</button>
    </nav>
    <div class="list" role="list"></div>`;
  $(".me", side).addEventListener("click", () => profileDialog());
  const input = $(".search input", side);
  input.addEventListener("input", () => {
    S.query = input.value;
    list();
  });
  $("[data-act=clearHistory]", side).addEventListener("click", () => clearHistory());
  side.querySelectorAll(".tab").forEach((el) =>
    el.addEventListener("click", () => {
      S.tab = el.dataset.tab;
      sidebar();
    }),
  );
  list();
}

/** Recent calls changed: redraw that list. The trash works only on the Recent calls tab, with something to clear. */
function historyChanged() {
  const trash = $(".sidebar [data-act=clearHistory]");
  if (trash) trash.disabled = S.tab !== "recent" || !S.history.length;
  if (S.tab === "recent") list();
}

function tab(id, iconName, label, badge = 0) {
  return `<button class="tab ${S.tab === id ? "on" : ""}" data-tab="${id}" title="${esc(label)}" aria-label="${esc(label)}">${icon(iconName, 20)}${badge ? `<i class="badge">${badge > 99 ? "99+" : badge}</i>` : ""}</button>`;
}

function presenceDot(key) {
  const p = S.presence.get(key);
  if (p === undefined) return "";
  return `<span class="presence ${p ? "on" : ""}" title="${esc(t(p ? "online" : "offline"))}"></span>`;
}

function list() {
  const el = $(".sidebar .list");
  if (!el) return;
  el.innerHTML = "";
  const q = S.query;
  if (S.tab === "contacts") {
    const people = sortContacts(S.contacts.filter((c) => matches(c, q)), language());
    if (!people.length) return empty(el, q ? "noMatch" : "noContacts", "contacts");
    // Favourites first, under their own heading; the others follow under "Contacts" (headings only when there are favourites).
    const favorites = people.filter((c) => c.favorite);
    const others = people.filter((c) => !c.favorite);
    const heading = (iconName, label, count) => h(`<div class="list-group">${icon(iconName, 14)}<span>${esc(label)}</span><i>${count}</i></div>`);
    for (const c of [...favorites, ...others]) {
      if (favorites.length && c === favorites[0]) el.appendChild(heading("star", t("favorites"), favorites.length));
      if (favorites.length && c === others[0]) el.appendChild(heading("contacts", t("tabContacts"), others.length));
      const key = peerKey(c.host, c.port);
      // A contact without a name already shows its address as the title; its port is then the only news.
      const address = `${c.host}${c.port !== DEFAULT_PORT ? `:${c.port}` : ""}`;
      const sub = [c.department, c.position].filter(Boolean).join(" · ") || (c.name ? address : c.port !== DEFAULT_PORT ? `:${c.port}` : "");
      // Every contact carries a star: yellow for a favourite, grey otherwise; clicking it adds or removes the favourite.
      const label = t(c.favorite ? "unfavorite" : "favorite");
      const star = `<button class="row-fav ${c.favorite ? "on" : ""}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${c.favorite ? "true" : "false"}">${icon(c.favorite ? "star" : "starOff", 18)}</button>`;
      const r = row(key, `${avatar(c, key, 40)}${presenceDot(key)}`, c.name || c.host || "?", sub, star);
      $(".row-fav", r).addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleFavorite(c);
      });
      $(".row-fav", r).addEventListener("dblclick", (ev) => ev.stopPropagation());
      el.appendChild(r);
    }
  } else if (S.tab === "recent") {
    const entries = S.history.filter((e) => matches({ name: person(peerKey(e.host, e.port)).name || e.name, host: e.host }, q));
    if (!entries.length) return empty(el, q ? "noMatch" : "noRecent", "history");
    for (const e of entries) {
      const key = peerKey(e.host, e.port);
      const p = person(key);
      const missed = ["missed", "dnd", "busy"].includes(e.result) && e.dir === "in";
      const glyph = e.result === "unreachable" ? "callFailed" : missed ? "callMissed" : e.dir === "in" ? "callIn" : "callOut";
      const sub = `${icon(e.video ? "video" : "phone", 13)} ${esc(t(`result_${e.result}`))}${e.duration ? ` · ${esc(durationText(e.duration))}` : ""}`;
      const del = `<button class="row-del" title="${esc(t("deleteEntry"))}" aria-label="${esc(t("deleteEntry"))}">${icon("trash", 15)}</button>`;
      // A call may have several recordings (recording stopped and started again): oldest first.
      const recordings = e.call ? S.recordings.filter((x) => x.call === e.call).sort((a, b) => a.at - b.at) : [];
      const play = recordings.length ? `<button class="row-play" title="${esc(t("playRecording"))}" aria-label="${esc(t("playRecording"))}">${icon("play", 15)}</button>` : "";
      const r = row(key, avatar(p.card, key, 40), p.name || e.name || e.host, sub, `<span class="when">${esc(whenText(e.at))}</span><span class="row-icons">${play}${del}${icon(glyph, 16)}</span>`, true, missed);
      r.dataset.history = e.id;
      // Deleting one entry; the row itself is not opened.
      $(".row-del", r).addEventListener("click", (ev) => {
        ev.stopPropagation();
        deleteHistoryEntry(e.id);
      });
      $(".row-play", r)?.addEventListener("click", (ev) => {
        ev.stopPropagation();
        playRecording(recordings);
      });
      for (const b of r.querySelectorAll(".row-del, .row-play")) for (const type of ["dblclick", "keydown"]) b.addEventListener(type, (ev) => ev.stopPropagation());
      el.appendChild(r);
    }
  } else {
    const keys = new Set(Object.keys(S.threads));
    const items = [...keys]
      .map((key) => ({ key, ...S.threads[key], p: person(key) }))
      .filter((x) => matches({ name: x.p.name, host: x.p.host, department: x.p.card.department, position: x.p.card.position }, q))
      .sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0));
    if (!items.length) return empty(el, q ? "noMatch" : "noChats", "chat");
    for (const x of items) {
      const last = x.last;
      const text = last?.kind === "call" ? `${icon(last.call?.video ? "video" : "phone", 13)} ${esc(t(`result_${last.call?.result ?? "answered"}`))}` : esc(last?.text ?? "");
      const right = `<span class="when">${esc(last ? whenText(last.at) : "")}</span>${x.unread ? `<i class="badge">${x.unread}</i>` : ""}`;
      el.appendChild(row(x.key, `${avatar(x.p.card, x.key, 40)}${presenceDot(x.key)}`, x.p.label, text, right, true));
    }
  }
}

function empty(el, key, iconName) {
  el.appendChild(h(`<div class="empty">${icon(iconName, 40)}<p>${esc(t(key))}</p></div>`));
}

function row(key, pic, title, sub, right = "", subIsHtml = false, alert = false) {
  const el = h(`<div class="row ${S.selected === key ? "on" : ""} ${alert ? "alert" : ""}" role="listitem" tabindex="0" data-key="${esc(key)}">
      <span class="pic">${pic}</span>
      <span class="row-text"><b>${esc(title)}</b><span class="row-sub">${subIsHtml ? sub : esc(sub)}</span></span>
      <span class="row-right">${right}</span></div>`);
  el.addEventListener("click", () => select(key));
  el.addEventListener("dblclick", () => startCall(key, false));
  el.addEventListener("keydown", (e) => e.key === "Enter" && select(key));
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    personMenu(key, e.clientX, e.clientY, el.dataset.history);
  });
  return el;
}

function personMenu(key, x, y, historyId) {
  contextMenu(x, y, personItems(key, historyId));
}

/** What can be done with one person (a list row, the open conversation, the details). */
function personItems(key, historyId) {
  const p = person(key);
  const items = [
    { icon: "phone", label: t("voiceCall"), onClick: () => startCall(key, false) },
    { icon: "video", label: t("videoCall"), onClick: () => startCall(key, true) },
    { icon: "message", label: t("message"), onClick: () => select(key) },
    "-",
  ];
  if (p.contact) {
    items.push({ icon: "edit", label: t("edit"), onClick: () => contactDialog(p.contact) });
    items.push({ icon: p.contact.favorite ? "starOff" : "star", label: t(p.contact.favorite ? "unfavorite" : "favorite"), onClick: () => toggleFavorite(p.contact) });
  } else {
    items.push({ icon: "addContact", label: t("addToContacts"), onClick: () => contactDialog({ host: p.host, port: p.port }) });
  }
  if (historyId) {
    items.push({ icon: "trash", label: t("deleteEntry"), onClick: () => deleteHistoryEntry(historyId) });
    items.push({ icon: "clear", label: t("clearHistory"), onClick: () => clearHistory() });
  }
  items.push({ icon: "clear", label: t("clearChat"), onClick: () => clearChat(key) });
  if (p.contact) items.push("-", { icon: "trash", label: t("delete"), danger: true, onClick: () => deleteContact(p.contact) });
  return items;
}

/**
 * Right-click on an empty part of the side panel or the main area: a menu that fits where it was
 * clicked and what is selected there. Rows and message bubbles have their own menus.
 */
function areaMenu(e) {
  const target = e.target;
  const items = [];
  const sep = () => items.length && items.at(-1) !== "-" && items.push("-");
  const copyItem = (text, label) => ({ icon: "copy", label, onClick: () => copyText(text).then((ok) => toast(ok ? `${t("copied")} ${text}` : t("copyFailed"), ok ? "ok" : "error", 2000)) });
  if (target.closest(".sidebar .me")) {
    items.push({ icon: "profile", label: t("myProfile"), onClick: () => profileDialog() });
    items.push(copyItem(myAddress(), t("copyMyAddress")));
    items.push({ icon: S.settings.dnd ? "bell" : "bellOff", label: t(S.settings.dnd ? "dndTurnOff" : "dndTurnOn"), onClick: () => saveSettings({ dnd: !S.settings.dnd }) });
    items.push({ icon: "settings", label: t("settings"), onClick: () => settingsDialog() });
  } else if (target.closest(".sidebar")) {
    // The open tab decides; the selected person follows.
    items.push({ icon: "dial", label: t("newCall"), onClick: () => dialDialog() });
    items.push({ icon: "addContact", label: t("newContact"), onClick: () => contactDialog(null) });
    if (S.tab === "recent") {
      sep();
      items.push({ icon: "clear", label: t("clearHistory"), danger: true, disabled: !S.history.length, onClick: () => clearHistory() });
    }
    if (S.selected) {
      sep();
      items.push(...personItems(S.selected));
    }
  } else if (target.closest(".callview")) {
    // The call's own buttons, as they are now (same labels, icons and enabled state).
    for (const b of document.querySelectorAll(".callview .controls .ctl")) {
      if (b.dataset.act === "hangup") sep();
      items.push({ icon: iconOf(b), label: b.title, danger: b.dataset.act === "hangup", disabled: b.disabled, onClick: () => b.click() });
    }
  } else if (target.closest(".main") && S.selected) {
    // A conversation or its details: what can be done with that person.
    const p = person(S.selected);
    items.push(S.showInfo ? { icon: "message", label: t("showMessages"), onClick: () => ((S.showInfo = false), main()) } : { icon: "card", label: t("details"), onClick: () => ((S.showInfo = true), main()) });
    items.push(copyItem(p.key, t("copyAddress")));
    sep();
    items.push(...personItems(S.selected));
  } else if (target.closest(".main")) {
    items.push({ icon: "dial", label: t("newCall"), onClick: () => dialDialog() });
    items.push({ icon: "addContact", label: t("newContact"), onClick: () => contactDialog(null) });
    items.push(copyItem(myAddress(), t("copyMyAddress")));
    sep();
    items.push({ icon: "settings", label: t("settings"), onClick: () => settingsDialog() });
  }
  while (items.at(-1) === "-") items.pop();
  if (!items.length) return false;
  contextMenu(e.clientX, e.clientY, items);
  return true;
}

/** The icon name a call button shows (its ball's svg is tagged with it). */
function iconOf(button) {
  return button.querySelector("svg")?.dataset.icon || "phone";
}

/** Deletes every call record (and their recordings) after asking. */
async function clearHistory() {
  const text = t("clearHistoryAsk", { count: S.history.length }) + (S.recordings.length ? `
${t("clearHistoryRecordings", { count: S.recordings.length })}` : "");
  if (await confirmBox(text, { danger: true, okIcon: "trash", okLabel: t("clearHistory") })) client.op("history.clear");
}

function whenText(ms) {
  if (!ms) return "";
  const now = Date.now();
  if (sameDay(ms, now)) return clock(ms);
  if (sameDay(ms, now - 86400000)) return t("yesterday");
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function durationText(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? t("duration", { m, s }) : t("durationShort", { s });
}

// ---- conversation -----------------------------------------------------------------------------------

async function select(key) {
  S.selected = key;
  S.showInfo = false; // opening a conversation shows its messages
  closeMenu();
  sidebarSelection();
  if (!S.messages.has(key)) {
    try {
      S.messages.set(key, await client.op("messages.get", { key }));
    } catch {
      S.messages.set(key, []);
    }
  }
  markRead(key);
  main();
  if (S.callChat) renderCallChat();
}

function sidebarSelection() {
  document.querySelectorAll(".sidebar .row").forEach((r) => r.classList.toggle("on", r.dataset.key === S.selected));
}

function markRead(key) {
  if (S.threads[key]?.unread && document.hasFocus()) {
    S.threads[key].unread = 0;
    client.op("messages.read", { key }).catch(() => {});
    sidebar();
  }
}

function main() {
  const el = $(".main");
  if (!S.selected) {
    el.innerHTML = `<div class="welcome">
        <img src="/favicon.png" alt="">
        <h1>${esc(t("welcomeTitle"))}</h1>
        <div class="welcome-addr">${icon("network", 18)}<span>${esc(t("myAddress"))}</span>${copyable(myAddress())}</div>
        <div class="welcome-buttons">
          <button class="btn primary" data-act="dial">${icon("phone", 18)}<span>${esc(t("newCall"))}</span></button>
          <button class="btn" data-act="add">${icon("addContact", 18)}<span>${esc(t("newContact"))}</span></button>
        </div></div>`;
    $("[data-act=dial]", el).onclick = () => dialDialog();
    $("[data-act=add]", el).onclick = () => contactDialog(null);
    return;
  }
  const p = person(S.selected);
  const sub = [p.card.department, p.card.position].filter(Boolean).join(" · ");
  const online = S.presence.get(p.key);
  el.innerHTML = `
    <div class="conv">
      <header class="conv-head">
        ${avatar(p.card, p.key, 42)}
        <div class="conv-title"><b>${esc(p.label)}</b>
          <span>${online !== undefined ? `<span class="presence inline ${online ? "on" : ""}"></span>${esc(t(online ? "online" : "offline"))} · ` : ""}${esc(sub ? `${sub} · ` : "")}${copyable(p.key, "span")}${p.contact ? "" : ` · ${esc(t("unknownPeer"))}`}</span></div>
        <div class="conv-actions">
          <button class="btn call" data-act="voice" title="${esc(t("voiceCall"))}">${icon("phone", 18)}<span>${esc(t("voiceCall"))}</span></button>
          <button class="btn call" data-act="video" title="${esc(t("videoCall"))}">${icon("video", 18)}<span>${esc(t("videoCall"))}</span></button>
          <button class="btn ${S.showInfo ? "on" : ""}" data-act="info" title="${esc(t("details"))}">${icon("card", 18)}<span>${esc(t("details"))}</span></button>
          <button class="icon-btn" data-act="more" title="${esc(t("more"))}">${icon("more", 20)}</button>
        </div>
      </header>
      <div class="conv-body">${
        // Details take the place of the conversation (no side panel); the Details button goes back.
        S.showInfo
          ? `<section class="info-panel info-main"></section>`
          : `<div class="conv-main">
          <div class="messages" tabindex="0"></div>
          <div class="composer">
            <textarea rows="1" placeholder="${esc(t("typeMessage"))}"></textarea>
            <button class="btn primary send" title="${esc(t("send"))}">${icon("sendOn", 26)}<span>${esc(t("send"))}</span></button>
          </div>
        </div>`
      }</div>
    </div>`;
  el.querySelector(".conv-actions").onclick = (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "voice") startCall(p.key, false);
    if (act === "video") startCall(p.key, true);
    if (act === "info") {
      S.showInfo = !S.showInfo;
      main();
    }
    if (act === "more") {
      const r = e.target.closest("[data-act]").getBoundingClientRect();
      personMenu(p.key, r.left - 160, r.bottom + 4);
    }
  };
  if (S.showInfo) return infoPanel($(".info-panel", el), p);
  renderMessages($(".messages", el), p.key);
  composer($(".composer", el), p);
}

function composer(el, p) {
  const area = $("textarea", el);
  const grow = () => {
    area.style.height = "auto";
    area.style.height = `${Math.min(140, area.scrollHeight)}px`;
  };
  const send = async () => {
    const text = area.value.trim();
    if (!text) return;
    area.value = "";
    grow();
    try {
      await client.op("message.send", { host: p.host, port: p.port, text });
    } catch (e) {
      toast(e.message, "error");
    }
  };
  area.addEventListener("input", grow);
  area.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  $(".send", el).addEventListener("click", send);
}

function renderMessages(el, key) {
  const entries = S.messages.get(key) ?? [];
  const p = person(key);
  let html = "";
  let lastDay = 0;
  for (const m of entries) {
    if (!lastDay || !sameDay(lastDay, m.at)) {
      const d = new Date(m.at);
      const label = sameDay(m.at, Date.now()) ? t("today") : sameDay(m.at, Date.now() - 86400000) ? t("yesterday") : d.toLocaleDateString(language());
      html += `<div class="day"><span>${esc(label)}</span></div>`;
      lastDay = m.at;
    }
    if (m.kind === "call" && m.call) {
      const c = m.call;
      const missed = ["missed", "dnd", "busy"].includes(c.result) && c.dir === "in";
      const failed = c.result === "unreachable";
      const glyph = failed ? "callFailed" : missed ? "callMissed" : c.dir === "in" ? "callIn" : "callOut";
      // Could not connect: one "call failed" icon and just the result, no direction/media icons.
      const icons = failed ? icon(glyph, 18) : `${icon(glyph, 18)}${icon(c.video ? "video" : "phone", 16)}`;
      const text = failed ? esc(t("result_unreachable")) : `${esc(t(c.dir === "in" ? "incomingCall" : "outgoingCall"))} · ${esc(t(`result_${c.result}`))}${c.duration ? ` · ${esc(durationText(c.duration))}` : ""}`;
      html += `<div class="call-chip ${missed || failed ? "alert" : ""}">${icons}
        <span>${text}</span>
        <time>${esc(clock(m.at))}</time>
        <button class="chip-btn" data-call="${c.video ? "video" : "voice"}">${icon("refresh", 14)}<span>${esc(t("callBack"))}</span></button></div>`;
      continue;
    }
    const mine = m.from === "me";
    html += `<div class="msg ${mine ? "mine" : "theirs"}" data-id="${esc(m.id)}">
        ${mine ? "" : avatar(p.card, key, 30, "msg-avatar")}
        <div class="bubble">${esc(m.text)}</div>
        <span class="meta">${!mine || m.ok ? "" : `<em class="failed">${icon("close", 12)}${esc(t("notDelivered"))}</em>`}<time>${esc(clock(m.at))}</time></span></div>`;
  }
  el.innerHTML = html;
  el.querySelectorAll("[data-call]").forEach((b) => b.addEventListener("click", () => startCall(key, b.dataset.call === "video")));
  el.querySelectorAll(".msg").forEach((m) =>
    m.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const text = m.querySelector(".bubble").textContent;
      contextMenu(e.clientX, e.clientY, [{ icon: "copy", label: t("copy"), onClick: () => copyText(text) }]);
    }),
  );
  el.scrollTop = el.scrollHeight;
}

function infoPanel(el, p) {
  const c = p.card;
  const fields = [
    ["phone", "phone", c.phone],
    ["email", "message", c.email],
    ["department", "contacts", c.department],
    ["position", "card", c.position],
    ["address", "network", p.key],
    ["memo", "edit", c.memo],
  ];
  // The photo on the left; the name, the details (label | value, in two aligned columns) and the button to its right.
  el.innerHTML = `
    <div class="info-card">${avatar(c, p.key, 112, "big")}
      <div class="info-body"><b class="info-name">${esc(p.label)}</b>
        <dl>${fields.filter(([, , v]) => v).map(([k, i, v]) => `<dt>${icon(i, 16)}${esc(t(k))}</dt><dd>${k === "address" ? copyable(v, "span") : esc(v)}</dd>`).join("")}</dl>
        <div class="info-buttons">${
          p.contact
            ? `<button class="btn" data-act="edit">${icon("edit", 16)}<span>${esc(t("edit"))}</span></button>`
            : `<button class="btn primary" data-act="add">${icon("addContact", 16)}<span>${esc(t("addToContacts"))}</span></button>`
        }</div></div></div>`;
  el.onclick = (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "edit") contactDialog(p.contact);
    if (act === "add") contactDialog({ host: p.host, port: p.port });
  };
}

async function clearChat(key) {
  if (await confirmBox(t("clearChatConfirm"), { danger: true, okIcon: "clear" })) client.op("messages.clear", { key });
}

// ---- contacts, undo ---------------------------------------------------------------------------------

function snapshot() {
  return JSON.parse(JSON.stringify(S.contacts));
}

function remember() {
  S.undo.push(snapshot());
  if (S.undo.length > 50) S.undo.shift();
  S.redo = [];
  toolbar();
}

async function undoRedo(isUndo) {
  const from = isUndo ? S.undo : S.redo;
  const to = isUndo ? S.redo : S.undo;
  const target = from.pop();
  if (!target) return;
  to.push(snapshot());
  await client.op("contacts.replace", { contacts: target });
  toast(t(isUndo ? "undone" : "redone"), "ok", 1400);
  toolbar();
}

async function saveContact(contact) {
  remember();
  return client.op("contact.save", { contact });
}

async function deleteContact(contact) {
  if (!(await confirmBox(t("deleteContactConfirm", { name: contact.name || contact.host }), { danger: true, okIcon: "trash", okLabel: t("delete") }))) return;
  remember();
  await client.op("contact.delete", { id: contact.id });
}

function toggleFavorite(contact) {
  saveContact({ ...contact, favorite: !contact.favorite });
}

// ---- calls ------------------------------------------------------------------------------------------

async function startCall(key, video) {
  if (S.call && S.call.state !== "ended") return toast(t("busyNow"), "warn");
  const { host: h0, port } = parseKey(key);
  try {
    await client.op("call.start", { host: h0, port, video });
    if (S.selected !== key) select(key);
  } catch (e) {
    toast(e.code === "busy" ? t("busyNow") : e.message, "warn");
  }
}

function callView() {
  const el = $(".callview");
  el.innerHTML = `
    <div class="stage">
      <video class="remote" autoplay playsinline></video>
      <div class="peer-card">
        <div class="peer-avatar"></div>
        <b class="peer-name"></b>
        <span class="peer-sub"></span>
        <span class="peer-status"></span>
        <span class="peer-flags"></span>
      </div>
      <div class="corner"><b class="corner-name"></b><span class="corner-time"></span><span class="corner-flags"></span></div>
      <div class="rec-flags"><span class="rec-badge hidden"></span><span class="peer-rec hidden"></span></div>
      <video class="local" autoplay playsinline muted></video>
      <div class="controls">
        <button class="ctl" data-act="mic"></button>
        <button class="ctl" data-act="cam"></button>
        <button class="ctl" data-act="screen"></button>
        <button class="ctl" data-act="record"></button>
        <button class="ctl" data-act="chat"></button>
        <button class="ctl hang" data-act="hangup"></button>
      </div>
    </div>
    <aside class="call-chat hidden"></aside>`;
  $(".controls", el).onclick = (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "mic") media.toggleMic();
    if (act === "cam") media.toggleCam();
    if (act === "screen") media.toggleShare();
    if (act === "record") toggleRecording();
    if (act === "chat") {
      S.callChat = !S.callChat;
      renderCall();
      renderCallChat();
    }
    if (act === "hangup" && S.call) client.op("call.hangup", { id: S.call.id }).catch(() => {});
  };
  setInterval(() => S.call?.state === "active" && renderCallTime(), 1000);
}

function setStream(video, stream) {
  if (!stream) {
    if (video.srcObject) video.srcObject = null;
    return;
  }
  const ids = stream.getTracks().map((x) => x.id).join();
  if (video.dataset.ids !== ids || video.srcObject !== stream) {
    video.dataset.ids = ids;
    video.srcObject = stream;
    video.play?.().catch(() => {});
  }
}

function renderCallTime() {
  const c = S.call;
  if (!c) return;
  const text = c.state === "active" && c.answered ? timer((Date.now() - c.answered) / 1000) : "";
  const status = $(".callview .peer-status");
  if (c.state === "active" && status) status.textContent = text;
  const corner = $(".callview .corner-time");
  if (corner) corner.textContent = text;
  renderRecFlags();
}

/** The REC mark (I record) and the note that the other side records. */
function renderRecFlags() {
  const el = $(".callview");
  if (!el) return;
  const badge = $(".rec-badge", el);
  badge.classList.toggle("hidden", !recorder.active);
  if (recorder.active) badge.innerHTML = `<i></i>REC ${esc(timer(recorder.seconds))}`;
  const peer = $(".peer-rec", el);
  const peerOn = !!media.peerRec && S.call?.state === "active";
  peer.classList.toggle("hidden", !peerOn);
  if (peerOn) peer.innerHTML = `${icon("record", 14)}${esc(t("peerRecording"))}`;
}

function renderCall() {
  const el = $(".callview");
  if (!el) return;
  const c = S.call;
  // An incoming call that was never answered (declined, missed) never had a call screen to close.
  const wasOnScreen = c && (c.dir === "out" || c.answered > 0 || c.state === "connecting" || c.state === "active");
  const visible = c && !(c.dir === "in" && c.state === "incoming") && (c.state !== "ended" || (wasOnScreen && Date.now() - S.endedAt < 1600));
  el.classList.toggle("hidden", !visible);
  document.body.classList.toggle("in-call", !!visible);
  if (!visible) {
    $(".call-chat", el).classList.add("hidden");
    setStream($(".remote", el), null);
    setStream($(".local", el), null);
    return;
  }
  const p = person(c.key);
  const card = mergeCards(p.contact, c.peer);
  const label = card.name || c.host;
  $(".peer-avatar", el).innerHTML = avatar(card, c.key, 120, "big");
  $(".peer-name", el).textContent = label;
  $(".peer-sub", el).textContent = [card.department, card.position].filter(Boolean).join(" · ") || c.key;
  $(".corner-name", el).textContent = label;
  const status =
    c.state === "ended"
      ? `${t("callEnded")} · ${t(`result_${c.reason === "hangup" || c.reason === "remote-hangup" ? "hangup" : c.reason}`)}`
      : c.state === "calling"
        ? t(c.ringing ? "ringingOut" : "calling")
        : c.state === "connecting"
          ? t("connecting")
          : "";
  $(".peer-status", el).textContent = status;
  if (c.state === "active") renderCallTime();
  const flags = `${media.peerMic ? "" : `<i>${icon("micOff", 16)}${esc(t("peerMuted"))}</i>`}`;
  $(".peer-flags", el).innerHTML = flags;
  $(".corner-flags", el).innerHTML = media.peerMic ? "" : icon("micOff", 16);
  const remoteVideo = c.state === "active" && media.peerCam && media.remoteVideoLive;
  el.classList.toggle("has-video", !!remoteVideo);
  setStream($(".remote", el), c.state === "ended" ? null : media.remote);
  const preview = media.previewStream();
  const showLocal = (media.cam || media.sharing) && preview && c.state !== "ended";
  $(".local", el).classList.toggle("hidden", !showLocal);
  setStream($(".local", el), showLocal ? preview : null);
  const sink = S.settings.speaker;
  const rv = $(".remote", el);
  if (sink && rv.setSinkId && rv.sinkId !== sink) rv.setSinkId(sink).catch(() => {});
  const ctl = (act, iconName, label, on = false, disabled = false) => {
    const b = $(`[data-act=${act}]`, el);
    // Hang up gets a larger handset (it is the button people look for).
    b.innerHTML = `<span class="ctl-ball">${icon(iconName, act === "hangup" ? 30 : 26)}</span><span class="ctl-label">${esc(label)}</span>`;
    b.classList.toggle("on", on);
    b.disabled = disabled;
    b.title = label;
  };
  const live = c.state !== "ended";
  ctl("mic", media.mic ? "mic" : "micOff", t(media.mic ? "muteMic" : "unmuteMic"), !media.mic, !live);
  ctl("cam", media.cam ? "video" : "videoOff", t(media.cam ? "camOff" : "camOn"), !media.cam, !live);
  ctl("screen", "screen", t(media.sharing ? "stopShare" : "shareScreen"), media.sharing, !live || c.state !== "active" || !navigator.mediaDevices?.getDisplayMedia);
  // Not recording: the red dot (start); recording: the red square (stop).
  ctl("record", recorder.active ? "recordStop" : "record", t(recorder.active ? "recordStop" : "recordStart"), recorder.active, !live || c.state !== "active" || !CallRecorder.supported());
  ctl("chat", "chat", t("showChat"), S.callChat, false);
  ctl("hangup", "hangup", t("hangup"), false, !live);
  $(".call-chat", el).classList.toggle("hidden", !S.callChat);
  renderRecFlags();
}

function renderCallChat() {
  const box = $(".callview .call-chat");
  if (!box || !S.callChat || !S.call) return;
  const p = person(S.call.key);
  box.innerHTML = `<div class="messages"></div><div class="composer"><textarea rows="1" placeholder="${esc(t("typeMessage"))}"></textarea>
    <button class="btn primary send" title="${esc(t("send"))}">${icon("sendOn", 26)}</button></div>`;
  const load = async () => {
    if (!S.messages.has(p.key)) S.messages.set(p.key, await client.op("messages.get", { key: p.key }).catch(() => []));
    renderMessages($(".messages", box), p.key);
  };
  load();
  composer($(".composer", box), p);
}

function onCall(call) {
  const before = S.call;
  S.call = call;
  // Recording: ends with the call; starts by itself once the call connects (unless turned off).
  if (recorder.active && (call.state === "ended" || recorder.callId !== call.id)) stopRecording(false);
  if (call.state === "active" && S.settings.autoRecord === true && !recorder.active && !recorder.stoppedByUser.has(call.id)) startRecording(call);
  if (call.state === "ended") {
    S.endedAt = Date.now();
    stopTone();
    if (!call.answered && call.dir === "out" && !["cancelled"].includes(call.reason)) toast(t(`result_${call.reason}`), "warn");
    setTimeout(() => {
      if (S.call?.id === call.id && S.call.state === "ended") {
        S.call = null;
        S.callChat = false;
        renderCall();
        sidebar();
      }
    }, 1700);
    closeIncomingModal();
  } else if (call.dir === "out" && call.state === "calling" && call.ringing) {
    startTone("back", { style: S.settings.ringStyle, volume: S.settings.ringVolume });
  } else if (call.state !== "incoming") {
    stopTone();
  }
  if (call.dir === "in" && call.state === "incoming" && !host.isDesktop) showIncomingModal(call);
  if (call.dir === "in" && call.state !== "incoming") closeIncomingModal();
  media.handleCall(call);
  if (!before || before.id !== call.id) {
    select(call.key);
    sidebar();
  }
  renderCall();
}

// Web: the incoming call shows inside the page (the desktop app has its own window for it).
let incomingModal = null;
function showIncomingModal(call) {
  if (incomingModal?.callId === call.id) return;
  closeIncomingModal();
  const card = incomingCard(call, S.contacts, {
    accept: (video) => client.op("call.accept", { id: call.id, video }).catch((e) => toast(e.message, "error")),
    decline: () => client.op("call.reject", { id: call.id }).catch(() => {}),
  });
  const back = h(`<div class="modal-back incoming-back"></div>`);
  back.appendChild(card);
  document.body.appendChild(back);
  incomingModal = { callId: call.id, el: back };
  if (S.settings.ringtone) startTone("ring", { style: S.settings.ringStyle, volume: S.settings.ringVolume });
  if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
    const merged = mergeCards(contactByKey(call.key), call.peer);
    const n = new Notification(t("incomingFrom", { name: merged.name || call.host }), { body: t(call.peerVideo ? "incomingVideo" : "incomingVoice"), icon: "/favicon.png", requireInteraction: true });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  }
}

function closeIncomingModal() {
  if (!incomingModal) return;
  incomingModal.el.remove();
  incomingModal = null;
  stopTone();
}

// ---- recordings -------------------------------------------------------------------------------------

function startRecording(call) {
  if (!CallRecorder.supported()) return;
  const card = mergeCards(person(call.key).contact, call.peer);
  const name = card.name || call.host;
  const sub = [card.department, card.position].filter(Boolean).join(" · ") || call.key;
  recorder.start(call, { name, sub, initials: initials(name) }).catch((e) => e.code !== "already-recording" && toast(t("recordFailed"), "warn"));
}

/** Stops recording; `byUser`: the record button (auto recording leaves this call alone afterwards). */
function stopRecording(byUser) {
  if (byUser && recorder.callId) recorder.stoppedByUser.add(recorder.callId);
  recorder.stop().then((saved) => saved && toast(t("recordSaved"), "ok"));
}

function toggleRecording() {
  if (recorder.active) stopRecording(true);
  else if (S.call?.state === "active") {
    recorder.stoppedByUser.delete(S.call.id);
    startRecording(S.call);
  }
}

/** Deletes a history entry (and its recording, after asking). */
async function deleteHistoryEntry(id) {
  const entry = S.history.find((e) => e.id === id);
  const hasRecording = entry?.call && S.recordings.some((r) => r.call === entry.call);
  if (hasRecording && !(await confirmBox(t("deleteEntryWithRecording"), { danger: true, okIcon: "trash", okLabel: t("deleteEntry") }))) return;
  client.op("history.delete", { id }).catch((err) => toast(err.message, "error"));
}

function sizeText(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Plays a call's recordings (seekable): one part at a time, with its details and a delete button. */
function playRecording(parts, index = 0) {
  if (!parts.length) return;
  const body = h(`<div class="player">
      <video controls autoplay playsinline preload="metadata"></video>
      ${parts.length > 1 ? `<div class="player-parts">${parts.map((_, i) => `<button class="btn small" data-part="${i}">${icon("play", 14)}<span>${esc(t("recordPart", { n: i + 1 }))}</span></button>`).join("")}</div>` : ""}
      <dl class="player-info"></dl></div>`);
  const video = $("video", body);
  let current = 0;
  // A recording made while the call ran has no length written in it: let the player find it once.
  video.addEventListener("loadedmetadata", () => {
    if (video.duration === Infinity) {
      const back = () => {
        video.removeEventListener("durationchange", back);
        video.currentTime = 0;
      };
      video.addEventListener("durationchange", back);
      video.currentTime = 1e9;
    }
  });
  const show = (i) => {
    current = i;
    const rec = parts[i];
    const p = person(peerKey(rec.host, rec.port));
    const name = p.name || rec.name || rec.host;
    $(".player-info", body).innerHTML = `<dt>${esc(t("recordingWith"))}</dt><dd>${esc(name)} <span class="muted">(${esc(peerKey(rec.host, rec.port))})</span></dd>
      <dt>${esc(t("recordedAt"))}</dt><dd>${esc(new Date(rec.at).toLocaleString(language()))}</dd>
      <dt>${esc(t("recordLength"))}</dt><dd>${esc(durationText(rec.duration) || "0:00")} · ${esc(sizeText(rec.size))}</dd>`;
    body.querySelectorAll("[data-part]").forEach((b) => b.classList.toggle("on", Number(b.dataset.part) === i));
    video.dataset.id = rec.id;
    video.src = client.recordingUrl(rec.id);
  };
  body.querySelectorAll("[data-part]").forEach((b) => (b.onclick = () => show(Number(b.dataset.part))));
  show(Math.min(index, parts.length - 1));
  const d = dialog({
    title: t("recording"),
    iconName: "play",
    body,
    width: 760,
    cls: "player-dialog",
    onClose: () => {
      video.pause();
      video.removeAttribute("src");
      video.load();
    },
    buttons: [
      {
        label: t("deleteRecording"),
        icon: "trash",
        kind: "danger",
        onClick: async () => {
          if (!(await confirmBox(t("deleteRecordingAsk"), { danger: true, okIcon: "trash", okLabel: t("deleteRecording") }))) return false;
          video.pause();
          const rec = parts[current];
          await client.op("rec.delete", { id: rec.id }).catch((e) => toast(e.message, "error"));
          // Other parts of the same call stay open in a new player.
          const rest = parts.filter((x) => x.id !== rec.id);
          if (rest.length) setTimeout(() => playRecording(rest, Math.min(current, rest.length - 1)));
        },
      },
      { label: t("close"), icon: "close", kind: "close-btn" },
    ],
  });
  return d;
}

// ---- dialogs ----------------------------------------------------------------------------------------

/** Profile fields shared by the contact and profile dialogs. */
function cardForm(card, { withAddress, contact } = {}) {
  const form = h(`<div class="card-form">
      <div class="photo-col">
        <div class="photo-preview"></div>
        <button type="button" class="btn small" data-act="pick">${icon("photo", 16)}<span>${esc(t("choosePhoto"))}</span></button>
        <button type="button" class="btn small" data-act="clear">${icon("trash", 16)}<span>${esc(t("removePhoto"))}</span></button>
        <input type="file" accept="image/*" hidden>
      </div>
      <div class="fields">
        ${field("name", "contact", card.name)}
        ${field("phone", "phone", card.phone, "tel")}
        ${field("department", "contacts", card.department)}
        ${field("position", "card", card.position)}
        ${field("email", "message", card.email, "email", "wide")}
        ${withAddress ? `<label class="field addr-field"><span>${icon("network", 16)}${esc(t("address"))}</span><span class="addr-row"><input name="host" value="${esc(card.host ?? "")}" placeholder="${esc(t("addressHint"))}" spellcheck="false"><span class="port-slot"></span></span></label>` : ""}
        <label class="field memo"><span>${icon("edit", 16)}${esc(t("memo"))}</span><textarea name="memo" rows="2">${esc(card.memo ?? "")}</textarea></label>
        <p class="note">${icon("info", 14)}${esc(t("optionalNote"))}</p>
      </div></div>`);
  let photo = card.photo ?? "";
  const preview = () => ($(".photo-preview", form).innerHTML = avatar({ ...readCard(), photo }, contact?.id ?? "me", 112, "big"));
  const file = $("input[type=file]", form);
  $("[data-act=pick]", form).onclick = () => file.click();
  $("[data-act=clear]", form).onclick = () => {
    photo = "";
    preview();
  };
  file.onchange = async () => {
    if (!file.files[0]) return;
    try {
      photo = await pictureToDataUrl(file.files[0]);
      preview();
    } catch {
      toast("?", "error");
    }
  };
  $("input[name=name]", form).addEventListener("input", preview);
  let port = null;
  if (withAddress) {
    port = stepper({ value: card.port || DEFAULT_PORT, min: 1024, max: 65535, width: 84 });
    $(".port-slot", form).appendChild(port);
  }
  function readCard() {
    const v = (n) => form.querySelector(`[name=${n}]`)?.value.trim() ?? "";
    const out = { name: v("name"), phone: v("phone"), email: v("email"), department: v("department"), position: v("position"), memo: v("memo"), photo };
    if (withAddress) {
      const parsed = parseAddress(v("host"), port.value());
      out.host = parsed?.host ?? v("host");
      out.port = parsed?.port ?? port.value();
    }
    return out;
  }
  form.read = readCard;
  form.fill = (other) => {
    for (const k of ["name", "phone", "email", "department", "position", "memo"]) {
      const input = form.querySelector(`[name=${k}]`);
      if (input && !input.value && other[k]) input.value = other[k];
    }
    if (!photo && other.photo) photo = other.photo;
    preview();
  };
  preview();
  return form;
}

function field(name, iconName, value, type = "text", cls = "") {
  return `<label class="field ${cls}"><span>${icon(iconName, 16)}${esc(t(name))}</span><input name="${name}" type="${type}" value="${esc(value ?? "")}" spellcheck="false"></label>`;
}

function contactDialog(contact) {
  const isNew = !contact?.id;
  const form = cardForm({ ...(contact ?? {}) }, { withAddress: true, contact });
  const fetchBtn = h(`<button type="button" class="btn small fetch">${icon("download", 16)}<span>${esc(t("fetchProfile"))}</span></button>`);
  $(".addr-field", form).after(fetchBtn);
  fetchBtn.onclick = async () => {
    const c = form.read();
    if (!c.host) return;
    try {
      form.fill(await client.op("describe", { host: c.host, port: c.port }));
      toast(t("fetchProfileDone"), "ok");
    } catch {
      toast(t("fetchProfileFail"), "warn");
    }
  };
  const fav = toggle({ checked: !!contact?.favorite, label: t("favorites"), iconName: "star" });
  $(".photo-col", form).appendChild(fav);
  dialog({
    title: t(isNew ? "addContact" : "editContact"),
    iconName: isNew ? "addContact" : "edit",
    body: form,
    width: 640,
    cls: "fixed-dialog",
    buttons: [
      ...(isNew ? [] : [{ label: t("delete"), icon: "trash", kind: "danger left", onClick: () => deleteContact(contact) }]),
      { label: t("cancel"), icon: "close" },
      {
        label: t("save"),
        icon: "check",
        kind: "primary",
        onClick: async () => {
          const card = form.read();
          if (card.host && !parseAddress(card.host)) {
            toast(t("addressHint"), "warn");
            return false;
          }
          const saved = await saveContact({ ...(contact ?? {}), ...card, favorite: fav.value() });
          if (saved.host) select(peerKey(saved.host, saved.port));
          toast(t("saved"), "ok", 1400);
        },
      },
    ],
  });
}

function profileDialog() {
  const form = cardForm({ ...S.profile });
  const note = h(`<div class="profile-note">${icon("info", 16)}<span>${esc(t("profileNote"))}</span></div>`);
  form.prepend(note);
  dialog({
    title: t("editProfile"),
    iconName: "profile",
    body: form,
    width: 640,
    cls: "fixed-dialog",
    buttons: [
      { label: t("cancel"), icon: "close" },
      {
        label: t("save"),
        icon: "check",
        kind: "primary",
        onClick: async () => {
          await client.op("profile.save", { profile: form.read() });
          toast(t("saved"), "ok", 1400);
        },
      },
    ],
  });
}

function dialDialog(prefill = "") {
  const body = h(`<div class="dial">
      <p class="note">${icon("info", 14)}${esc(t("dialHint"))}</p>
      <label class="field"><span>${icon("network", 16)}${esc(t("address"))}</span><span class="addr-row"><input name="host" value="${esc(prefill)}" placeholder="${esc(t("addressHint"))}" spellcheck="false"><span class="port-slot"></span></span></label>
      <div class="dial-known"></div></div>`);
  const port = stepper({ value: DEFAULT_PORT, min: 1024, max: 65535, width: 84 });
  $(".port-slot", body).appendChild(port);
  const read = () => parseAddress($("input", body).value, port.value());
  const go = (video) => {
    const a = read();
    if (!a) {
      toast(t("addressHint"), "warn");
      return false;
    }
    startCall(peerKey(a.host, a.port), video);
  };
  $("input", body).addEventListener("keydown", (e) => e.key === "Enter" && go(false) !== false && d.close());
  const d = dialog({
    title: t("dialTitle"),
    iconName: "phone",
    body,
    width: 520,
    buttons: [
      {
        label: t("saveAsContact"),
        icon: "addContact",
        kind: "left",
        onClick: () => {
          const a = read();
          contactDialog(a ? { host: a.host, port: a.port } : null);
        },
      },
      { label: t("cancel"), icon: "close" },
      {
        // Opens the conversation with that address (also for someone not in the contacts).
        label: t("message"),
        icon: "message",
        kind: "message",
        onClick: () => {
          const a = read();
          if (!a) {
            toast(t("addressHint"), "warn");
            return false;
          }
          select(peerKey(a.host, a.port)).then(() => $(".main .composer textarea")?.focus());
        },
      },
      { label: t("voiceCall"), icon: "phone", kind: "call", onClick: () => go(false) },
      { label: t("videoCall"), icon: "video", kind: "primary", onClick: () => go(true) },
    ],
  });
}

/** Settings: on the desktop its own window, in the web version a dialog. */
function settingsDialog(startTab = "general") {
  if (host.isDesktop) {
    host.openSettings(startTab);
    return;
  }
  const view = settingsView(
    {
      state: () => S,
      save: saveSettings,
      toast,
      onLanguage: () => d.close(),
    },
    startTab,
  );
  // Reset: every setting back to its default after asking (the call port stays); the dialog opens again on the same tab.
  const reset = async () => {
    if (!(await confirmBox(t("resetSettingsAsk"), { danger: true, okIcon: "refresh", okLabel: t("reset") }))) return false;
    try {
      S.settings = await client.op("settings.reset");
      refresh();
      const tab = view.tab;
      d.close();
      settingsDialog(tab);
      toast(t("resetDone"), "ok", 1800);
    } catch (e) {
      toast(e.message, "error");
    }
    return false;
  };
  const d = dialog({ title: t("settings"), iconName: "settings", body: view.el, width: 680, cls: "fixed-dialog settings-dialog", buttons: [{ label: t("reset"), icon: "refresh", kind: "reset-btn", onClick: reset }, { label: t("close"), icon: "close", kind: "close-btn" }], onClose: () => {
      view.stop();
      if (!S.call) stopTone();
    } });
}

async function saveSettings(patch, quiet = false) {
  try {
    const settings = await client.op("settings.save", { settings: patch });
    S.settings = settings;
    if (!quiet) refresh();
  } catch (e) {
    toast(e.message, "error");
  }
}

// ---- status bar ------------------------------------------------------------------------------------

function statusbar() {
  const bar = $(".statusbar");
  const state = S.call && S.call.state !== "ended" ? "statusCall" : S.settings.dnd ? "statusDnd" : "statusReady";
  const notify = !host.isDesktop && "Notification" in window && Notification.permission === "default";
  bar.innerHTML = `
    <span class="st">${!S.online ? `${icon("refresh", 14)}<b class="warn">${esc(t("statusOffline"))}</b>` : `<span class="state-dot ${state === "statusReady" ? "ready" : state === "statusDnd" ? "dnd" : "busy"}"></span>${esc(t(state))}`}</span>
    <span class="st">${icon("network", 14)}${esc(t("myAddress"))} ${copyable(myAddress())}</span>
    <span class="st">${icon("lock", 14)}${esc(t(S.settings.lanOnly ? "lanOnlyOn" : "lanOnlyOff"))}</span>
    ${S.listen.ok ? "" : `<span class="st error">${icon("close", 14)}${esc(t("portBusy", { port: S.listen.port, error: S.listen.error }))}</span>`}
    ${S.mode === "web" ? `<span class="st">${icon("info", 14)}${esc(t("webKeepOpen"))}</span>` : ""}
    ${notify ? `<button class="st link" data-act="notify">${icon("bell", 14)}${esc(t("notifyAllow"))}</button>` : ""}
    <span class="st-spacer"></span>
    ${host.isDesktop ? `<span class="grip" title="${esc(t("resizeGrip"))}"></span>` : ""}`;
  $("[data-act=notify]", bar)?.addEventListener("click", () => Notification.requestPermission().then(statusbar));
  $(".grip", bar)?.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    host.startResize();
  });
}

// ---- wiring ----------------------------------------------------------------------------------------

function refresh() {
  applyTheme();
  applyLanguage();
  toolbar();
  sidebar();
  main();
  renderCall();
  statusbar();
}

async function hello() {
  const snap = await client.op("hello");
  Object.assign(S, {
    mode: snap.mode,
    version: snap.version,
    build: snap.build,
    profile: snap.profile,
    contacts: snap.contacts,
    settings: snap.settings,
    history: snap.history,
    historyMax: snap.historyMax ?? 100,
    recordings: snap.recordings ?? [],
    threads: snap.threads,
    addresses: snap.addresses,
    listen: snap.listen,
  });
  S.messages.clear();
  if (snap.call) S.call = snap.call;
  else if (S.call && S.call.state !== "ended") S.call = null;
  refresh();
  if (snap.call) onCall(snap.call);
  if (!S.ready) {
    S.ready = true;
    await host.fitMinWidth(toolbarWidth());
    host.mainReady();
  }
  pollPresence();
}

async function pollPresence() {
  if (!S.online) return;
  const keys = new Set(S.contacts.filter((c) => c.host).map((c) => peerKey(c.host, c.port)));
  for (const k of Object.keys(S.threads)) keys.add(k);
  if (!keys.size) return;
  try {
    const result = await client.op("presence", { targets: [...keys].map(parseKey) });
    let changed = false;
    for (const [k, v] of Object.entries(result)) {
      if (S.presence.get(k) !== v) changed = true;
      S.presence.set(k, v);
    }
    if (changed) {
      list();
      if (S.selected && !document.querySelector(".conv textarea:focus")) {
        const head = $(".conv-title span");
        if (head) main();
      }
    }
  } catch {
    /* offline */
  }
}
setInterval(() => !document.hidden && pollPresence(), 20000);

function wire() {
  client.on("status", (status) => {
    S.online = status === "open";
    if (S.online) hello().catch((e) => console.error(e));
    statusbar();
  });
  client.on("resync", () => hello());
  client.on("call", ({ call }) => {
    onCall(call);
    statusbar();
    $(".sidebar .state-dot")?.setAttribute("class", `state-dot ${S.settings.dnd ? "dnd" : call.state !== "ended" ? "busy" : "ready"}`);
  });
  client.on("setup", (e) => media.handleSetup(e));
  client.on("param", (e) => media.handleParam(e));
  client.on("contacts", ({ contacts }) => {
    S.contacts = contacts;
    sidebar();
    main();
    pollPresence();
  });
  client.on("profile", ({ profile }) => {
    S.profile = profile;
    sidebar();
  });
  client.on("settings", ({ settings }) => {
    const langChanged = settings.language !== S.settings.language;
    S.settings = settings;
    if (langChanged) refresh();
    else {
      applyTheme();
      toolbar();
      statusbar();
      $(".sidebar .state-dot")?.setAttribute("class", `state-dot ${settings.dnd ? "dnd" : S.call ? "busy" : "ready"}`);
    }
  });
  client.on("listen", ({ listen }) => {
    S.listen = listen;
    statusbar();
    sidebar();
  });
  client.on("history", ({ entry }) => {
    S.history.unshift(entry);
    historyChanged();
  });
  client.on("historyAll", ({ history }) => {
    S.history = history;
    historyChanged();
  });
  client.on("recordings", ({ recordings }) => {
    S.recordings = recordings;
    if (S.tab === "recent") list();
  });
  client.on("message", ({ key, entry, unread }) => {
    if (S.messages.has(key)) S.messages.get(key).push(entry);
    S.threads[key] = { last: entry, unread: unread ?? 0 };
    const viewing = S.selected === key && document.hasFocus() && !document.hidden;
    if (viewing) markRead(key);
    sidebar();
    if (S.selected === key) {
      const box = $(".main .messages");
      if (box) renderMessages(box, key);
    }
    if (S.callChat && S.call?.key === key) renderMessages($(".callview .call-chat .messages"), key);
    if (entry.from === "peer" && !viewing && !host.isDesktop && "Notification" in window && Notification.permission === "granted") {
      const p = person(key);
      new Notification(t("newMessageFrom", { name: p.label }), { body: entry.text, icon: "/favicon.png" });
    }
  });
  client.on("read", ({ key }) => {
    if (S.threads[key]) S.threads[key].unread = 0;
    sidebar();
  });
  client.on("cleared", ({ key }) => {
    delete S.threads[key];
    S.messages.delete(key);
    sidebar();
    if (S.selected === key) main();
  });

  host.onAction((action) => {
    if (action === "call") dialDialog();
    if (action === "profile") profileDialog();
    if (action === "settings") settingsDialog();
    if (action === "about") settingsDialog("about");
  });
  host.onResized(async () => {
    const max = await host.isMaximized();
    const bar = $(".toolbar");
    if (bar && (bar.dataset.max === "1") !== max) {
      bar.dataset.max = max ? "1" : "0";
      toolbar();
    }
    fitToolbar();
  });
  addEventListener("focus", () => S.selected && markRead(S.selected));
  addEventListener("keydown", (e) => {
    const typing = e.target.closest?.("input, textarea");
    if ((e.ctrlKey || e.metaKey) && !typing && e.key.toLowerCase() === "z" && !e.shiftKey) {
      e.preventDefault();
      undoRedo(true);
    }
    if ((e.ctrlKey || e.metaKey) && !typing && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
      e.preventDefault();
      undoRedo(false);
    }
  });
  installCopyHandler();
  // No browser context menu outside text fields (it would show "Back", "Reload"...); the side panel and the
  // main area get their own menu instead (rows and bubbles have handled the click already).
  addEventListener("contextmenu", (e) => {
    if (e.target.closest("input, textarea")) return;
    if (e.defaultPrevented) return;
    e.preventDefault();
    if (e.target.closest(".modal, .menu, .toolbar, .statusbar")) return;
    areaMenu(e);
  });
}

export function start() {
  applyTheme();
  setLanguage(systemLanguage());
  shell();
  refresh();
  wire();
  client.connect();
}
