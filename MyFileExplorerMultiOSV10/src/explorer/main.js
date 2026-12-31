import { invoke, on } from "../core/api.js";
import { count, folderOf, nameOf, size } from "../core/format.js";
import { errorText, t } from "../core/i18n.js";
import { el } from "../ui/dom.js";
import { color, gripMark, line } from "../ui/icons.js";
import { applyLook, applyWallpaper } from "../ui/look.js";
import { FileView } from "./file-view.js";
import { startJobs } from "./jobs.js";
import * as menus from "./menus.js";
import { Search } from "./search.js";
import { Sidebar } from "./sidebar.js";
import { Tools } from "./tools.js";

const $ = (id) => document.getElementById(id);
const label = window.__TAURI__.webviewWindow.getCurrentWebviewWindow().label;
const UNWATCHED_REFRESH = 8000;
const MOST_TABS = 30;
const THUMBS_AT_ONCE = 3;
const THUMBS_KEPT = 600;

const app = await invoke("boot");
const slot = app.slot;
let settings = app.settings;
let indexStatus = [];
applyLook(settings);

// ---------------------------------------------------------------------------------------
// Bars

const tool = (icon, word, act, more = {}) => el("button.tool", { type: "button", title: t(word), "aria-label": t(word), data: { word }, html: line(icon), onclick: act, ...more });
const gap = () => el("span.split");

const tabStrip = el("div.tabs", { role: "tablist" });
const tabsLeft = tool("back", "tabsLeft", () => tabStrip.scrollBy({ left: -160 }));
const tabsRight = tool("forward", "tabsRight", () => tabStrip.scrollBy({ left: 160 }));
const maxButton = tool("max", "maximize", () => invoke("window_control", { action: "maximize" }));
const programButton = tool("dots", "menu", () => {
  const box = programButton.getBoundingClientRect();
  menu(menus.forProgram(), box.left, box.bottom + 2);
});
$("titlebar").append(
  el("img.logo", { src: "../assets/icon.png", alt: "", draggable: false }),
  tabStrip,
  el("div.group", {}, tool("plus", "newTab", () => openTab()), tabsLeft, tabsRight),
  el("div.grow"),
  el("div.group", {}, tool("settings", "settings", () => run("settings")), programButton),
  gap(),
  el("div.group", {}, tool("min", "minimize", () => invoke("window_control", { action: "minimize" })), maxButton, tool("close", "close", () => invoke("window_control", { action: "close" }), { className: "tool danger" })),
);

const backButton = tool("back", "back", () => travel(-1));
const forwardButton = tool("forward", "forward", () => travel(1));
const upButton = tool("up", "up", () => goUp());
const crumbs = el("div.crumbs");
const address = el("input.address-input", { spellcheck: false, hidden: true });
const addressBox = el("div.address", {}, crumbs, address);
const scopeButton = el("button.scope", { type: "button", onclick: () => setScope(!slot.everywhere) });
const searchInput = el("input", { type: "text", spellcheck: false });
const clearButton = el("button.clear", { type: "button", html: line("close"), hidden: true, onclick: () => endSearch() });
const searchBox = el("div.search", {}, scopeButton, searchInput, clearButton);
$("place").append(
  el("div.group", {}, tool("sidebar", "sidebar", () => setSidebar(!slot.sidebar))),
  gap(),
  el("div.group", {}, backButton, forwardButton, upButton, tool("refresh", "refresh", () => reload())),
  addressBox,
  searchBox,
);
const tools = new Tools($("toolbar"), (id) => run(id));

const statusText = el("span.status");
const indexText = el("span.index-state");
const freeText = el("span.free");
$("footer").append(statusText, indexText, freeText);

for (const edge of ["n", "s", "e", "w", "ne", "nw", "sw", "se"]) {
  const grip = el(`div.edge.edge-${edge}`, { data: { edge } });
  if (edge === "se") {
    grip.title = t("resize");
    grip.dataset.word = "resize";
    grip.innerHTML = gripMark();
  }
  grip.addEventListener("mousedown", (event) => event.button === 0 && invoke("start_resize", { edge }));
  $("shell").append(grip);
}
$("titlebar").addEventListener("mousedown", (event) => {
  if (event.button !== 0 || event.target.closest("button, .tab, input")) return;
  invoke("window_control", { action: event.detail === 2 ? "maximize" : "move" });
});
$("titlebar").addEventListener("contextmenu", (event) => {
  event.preventDefault();
  if (!event.target.closest(".tab")) menu(menus.forProgram(), event.clientX, event.clientY);
});

let toastTimer;
function toast(text, bad = false) {
  $("toast").textContent = text;
  $("toast").classList.toggle("bad", bad);
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), bad ? 5000 : 2200);
}
const complain = (error) => toast(errorText(error), true);

// ---------------------------------------------------------------------------------------
// Tabs and where they are

const newTabFolder = () => settings.startFolder || app.home;
const makeTab = (path) => ({ path, before: [], after: [], listing: null });
let tabs = slot.tabs.map(makeTab);
let active = slot.active;
if (app.open) {
  tabs.push(makeTab(app.open));
  active = tabs.length - 1;
}
if (!tabs.length) tabs = [makeTab(newTabFolder())];
const tab = () => tabs[active];

const saveSlot = () => invoke("save_slot", { patch: { tabs: tabs.map((one) => one.path), active, view: slot.view, sort: slot.sort, descending: slot.descending, sidebar: slot.sidebar, everywhere: slot.everywhere } });

function openTab(path = newTabFolder(), { front = true } = {}) {
  if (tabs.length >= MOST_TABS) return;
  tabs.splice(active + 1, 0, makeTab(path));
  if (front) showTab(active + 1);
  else drawTabs();
  saveSlot();
}

function showTab(at) {
  active = at;
  endSearch({ quiet: true });
  drawTabs();
  load();
  saveSlot();
}

function closeTab(at = active) {
  if (tabs.length === 1) return invoke("window_control", { action: "close" });
  tabs.splice(at, 1);
  if (at < active || active >= tabs.length) active -= 1;
  showTab(Math.max(0, active));
}

function drawTabs() {
  tabStrip.replaceChildren(
    ...tabs.map((one, at) =>
      el(
        "div.tab",
        { role: "tab", "aria-selected": at === active, title: one.path, data: { drop: one.path, at } },
        el("span.tab-name", {}, tabName(one)),
        tabs.length > 1 && el("button.tab-close", { type: "button", title: t("closeTab"), "aria-label": t("closeTab"), html: line("close") }),
      ),
    ),
  );
  tabStrip.children[active]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  drawTabArrows();
}

const tabName = (one) => (one.path === app.home ? t("home") : one.listing?.crumbs.at(-1)?.name ?? nameOf(one.path));

function drawTabArrows() {
  const hidden = tabStrip.scrollWidth <= tabStrip.clientWidth + 1;
  tabsLeft.hidden = tabsRight.hidden = hidden;
  tabsLeft.disabled = tabStrip.scrollLeft < 1;
  tabsRight.disabled = tabStrip.scrollLeft + tabStrip.clientWidth >= tabStrip.scrollWidth - 1;
}
tabStrip.addEventListener("scroll", drawTabArrows);
new ResizeObserver(drawTabArrows).observe($("titlebar"));
tabStrip.addEventListener("wheel", (event) => (tabStrip.scrollLeft += event.deltaY || event.deltaX), { passive: true });
tabStrip.addEventListener("mousedown", (event) => {
  const at = Number(event.target.closest(".tab")?.dataset.at ?? -1);
  if (at < 0 || event.target.closest(".tab-close")) return;
  if (event.button === 0 && at !== active) showTab(at);
  if (event.button === 1) {
    event.preventDefault();
    closeTab(at);
  }
});
tabStrip.addEventListener("click", (event) => {
  if (event.target.closest(".tab-close")) closeTab(Number(event.target.closest(".tab").dataset.at));
});
tabStrip.addEventListener("contextmenu", async (event) => {
  event.preventDefault();
  const at = Number(event.target.closest(".tab")?.dataset.at ?? -1);
  if (at < 0) return;
  const picked = await choose(menus.forTab({ many: tabs.length > 1 }), event.clientX, event.clientY);
  if (picked === "closeTab") closeTab(at);
  else if (picked) run(picked, { path: tabs[at].path });
});

function go(path, { select } = {}) {
  endSearch({ quiet: true });
  const one = tab();
  if (path !== one.path) {
    one.before.push(one.path);
    one.after = [];
    one.path = path;
  }
  return load({ select }).then(saveSlot);
}

function travel(step) {
  const one = tab();
  const [from, to] = step < 0 ? [one.before, one.after] : [one.after, one.before];
  if (!from.length) return;
  const was = one.path;
  to.push(was);
  one.path = from.pop();
  endSearch({ quiet: true });
  load({ select: [was] }).then(saveSlot);
}

function goUp() {
  const { listing, path } = tab();
  const parent = listing?.path === path ? listing.parent : folderOf(path);
  if (parent && parent !== path) go(parent, { select: [path] });
}

let loading = 0;
let watched = true;

/** Reads the current tab's folder. `keep` leaves the scroll position and selection alone. */
async function load({ keep = false, select } = {}) {
  loading += 1;
  const mine = loading;
  const one = tab();
  if (!keep) drawPlace();
  const slow = setTimeout(() => mine === loading && !keep && view.setNote(t("loading")), 250);
  let listing;
  try {
    const options = { hidden: settings.showHidden, sort: slot.sort, descending: slot.descending, foldersFirst: settings.foldersFirst };
    listing = await invoke("list_dir", { path: one.path, options });
  } catch (error) {
    if (mine !== loading) return;
    one.listing = null;
    if (!search.active) {
      view.setEntries([]);
      view.setNote(errorText(error));
      drawStatus();
    }
    drawPlace();
    return;
  } finally {
    clearTimeout(slow);
  }
  if (mine !== loading) return;
  one.listing = listing;
  drawPlace();
  if (!search.active) {
    view.setEntries(listing.entries, { keep });
    view.setNote(listing.entries.length ? "" : t("emptyFolder"));
    if (select) view.reveal(select);
    drawStatus();
  }
  if (!keep) watched = await invoke("watch_dir", { path: one.path }).catch(() => false);
}

/** The folder used last may have been removed since: then the nearest one still there. */
async function loadFirst() {
  const one = tab();
  const was = one.path;
  await load();
  while (!one.listing && tab() === one && folderOf(one.path) !== one.path) {
    one.path = folderOf(one.path);
    await load();
  }
  // The whole disk is away, perhaps only for now: say so, and keep the place.
  if (!one.listing && one.path !== was) {
    one.path = was;
    await load();
  }
}

function reload(select) {
  if (search.active) startSearch({ now: true });
  return load({ keep: true, select });
}

setInterval(() => !watched && !document.hidden && load({ keep: true }), UNWATCHED_REFRESH);

function drawPlace() {
  const one = tab();
  backButton.disabled = !one.before.length;
  forwardButton.disabled = !one.after.length;
  upButton.disabled = one.listing ? !one.listing.parent : false;
  sidebar.draw({ current: one.path });
  const tabNode = tabStrip.children[active];
  if (tabNode) {
    tabNode.querySelector(".tab-name").textContent = tabName(one);
    tabNode.title = tabNode.dataset.drop = one.path;
  }
  drawCrumbs();
  drawFree();
}

function drawCrumbs() {
  const one = tab();
  const parts = one.listing?.crumbs ?? [{ name: one.path, path: one.path }];
  const button = ({ name, path }) => el("button.crumb", { type: "button", title: path, data: { drop: path }, onclick: () => go(path) }, name);
  const nodes = parts.map(button);
  crumbs.replaceChildren(...nodes);
  // The far end matters most: what does not fit is left out from the front.
  crumbs.classList.add("measuring");
  let dropped = 0;
  while (crumbs.scrollWidth > crumbs.clientWidth && dropped < nodes.length - 1) {
    nodes[dropped].remove();
    if (!dropped) crumbs.prepend(el("button.crumb.more", { type: "button", title: one.path, onclick: editAddress }, "…"));
    dropped += 1;
  }
  crumbs.classList.remove("measuring");
}
new ResizeObserver(() => drawCrumbs()).observe(addressBox);

function editAddress() {
  crumbs.hidden = true;
  address.hidden = false;
  address.value = tab().path;
  address.focus();
  address.select();
}
function leaveAddress() {
  if (address.hidden) return;
  address.hidden = true;
  crumbs.hidden = false;
  drawCrumbs();
}
crumbs.addEventListener("click", (event) => event.target === crumbs && editAddress());
address.addEventListener("blur", leaveAddress);
address.addEventListener("keydown", async (event) => {
  event.stopPropagation();
  if (event.isComposing) return;
  if (event.key === "Escape") view.pane.focus();
  if (event.key !== "Enter") return;
  try {
    const { path, dir } = await invoke("resolve_path", { input: address.value, base: tab().path });
    await (dir ? go(path) : go(folderOf(path), { select: [path] }));
    view.pane.focus();
  } catch (error) {
    complain(error);
  }
});

// ---------------------------------------------------------------------------------------
// Files

const thumbs = new Map();
const wanted = [];
let running = 0;

/** The newest wish first, and none for a picture that has scrolled away meanwhile. */
function thumbnail(entry, alive) {
  const key = `${entry.path}|${entry.modified}`;
  if (thumbs.has(key)) return thumbs.get(key);
  return new Promise((resolve) => {
    wanted.push({ entry, key, alive, resolve });
    nextThumb();
  });
}
async function nextThumb() {
  if (running >= THUMBS_AT_ONCE) return;
  const wish = wanted.pop();
  if (!wish) return;
  if (!wish.alive()) {
    wish.resolve(null);
    return nextThumb();
  }
  running += 1;
  const url = await invoke("thumbnail", { path: wish.entry.path, modified: wish.entry.modified, edge: Math.round(72 * devicePixelRatio) }).catch(() => null);
  running -= 1;
  if (thumbs.size >= THUMBS_KEPT) thumbs.delete(thumbs.keys().next().value);
  thumbs.set(wish.key, url);
  wish.resolve(url);
  nextThumb();
}

const view = new FileView($("files"), {
  open: (entries) => open(entries),
  select: () => drawStatus(),
  menu: (entry, x, y) => fileMenu(entry, x, y),
  sort: (key) => sortBy(key),
  rename: (entry, name) => act(async () => afterChange([await invoke("rename", { path: entry.path, name })])),
  thumbnail,
  dragOver: (x, y) => markTarget(targetAt(x, y)),
  drop: (x, y, paths, event) => dropInside(targetAt(x, y), paths, event),
  dragLeft: (paths) => invoke("drag_out", { paths }),
  dragEnd: () => markTarget(null),
});

function sortBy(key) {
  const now = search.active ? search.order : slot;
  const order = { sort: key, descending: now?.sort === key ? !now.descending : key === "size" || key === "modified" };
  if (search.active) {
    if (key === "folder") return;
    search.order = { ...order, foldersFirst: settings.foldersFirst };
    view.configure({ order });
    search.draw();
    return;
  }
  Object.assign(slot, order);
  view.configure({ order });
  saveSlot();
  load({ keep: true });
}

function setView(mode) {
  slot.view = mode;
  view.configure({ mode });
  drawToggles();
  saveSlot();
}

function setSidebar(shown) {
  slot.sidebar = shown;
  drawToggles();
  saveSlot();
}

function drawToggles() {
  document.body.classList.toggle("no-sidebar", !slot.sidebar);
  drawTools();
  scopeButton.innerHTML = line(slot.everywhere ? "all" : "here");
  scopeButton.title = t(slot.everywhere ? "scopeAll" : "scopeHere");
  scopeButton.setAttribute("aria-label", scopeButton.title);
  scopeButton.classList.toggle("wide", slot.everywhere);
  searchInput.placeholder = t(slot.everywhere ? "searchAll" : "searchHere");
  searchInput.setAttribute("aria-label", searchInput.placeholder);
  clearButton.title = t("clearSearch");
  clearButton.setAttribute("aria-label", t("clearSearch"));
}

let canPaste = false;

function drawTools() {
  const chosen = view.chosen();
  const target = chosen.length === 1 && chosen[0].dir ? chosen[0].path : tab().path;
  tools.draw({ chosen: chosen.length, entries: view.entries.length, canUndo: app.canUndo, canRedo: app.canRedo, canPaste, searching: search.active, showHidden: settings.showHidden, favorite: settings.favorites.includes(target), view: slot.view });
}

/** Asked for whenever the clipboard may have changed: here, or while another program was used. */
async function checkClipboard() {
  canPaste = await invoke("clipboard_take").then((held) => held.paths.length > 0, () => false);
  drawTools();
  return canPaste;
}

function drawStatus() {
  drawTools();
  const chosen = view.chosen();
  const parts = [];
  if (search.active) {
    if (search.busy) parts.push(t("searching", { n: count(search.found) }));
    else parts.push(t(search.found > search.shown ? "foundMost" : "found", { n: count(search.found), shown: count(search.shown) }));
  } else {
    const listing = tab().listing;
    if (listing) parts.push(listing.entries.length === 1 ? t("items1") : t("items", { n: count(listing.entries.length) }));
    if (listing?.concealed) parts.push(t("concealed", { n: count(listing.concealed) }));
  }
  if (chosen.length) {
    const bytes = chosen.reduce((sum, entry) => sum + entry.size, 0);
    parts.push(t("chosen", { n: count(chosen.length) }) + (chosen.some((entry) => !entry.dir) ? ` (${size(bytes)})` : ""));
  }
  statusText.textContent = parts.join("  ·  ");
}

function drawFree() {
  const drive = sidebar.drive(tab().path);
  freeText.textContent = drive?.total ? t("free", { size: size(drive.free) }) : "";
}

function drawIndex() {
  const building = indexStatus.filter((disk) => disk.state === "building");
  indexText.textContent = building.length ? t("indexing", { n: count(building.reduce((sum, disk) => sum + disk.count, 0)) }) : "";
}

// ---------------------------------------------------------------------------------------
// Search

const search = new Search(({ entries, first }) => {
  if (entries) view.setEntries(entries, { keep: !first, located: true });
  view.setNote(search.shown ? "" : t(search.busy ? "loading" : "noHits"));
  drawStatus();
});

function startSearch(options) {
  clearButton.hidden = !searchInput.value;
  if (!searchInput.value.trim()) return search.active && endSearch({ keepText: true });
  if (!search.active) view.configure({ order: { sort: null, descending: false } });
  search.set(searchInput.value, slot.everywhere ? null : tab().path, settings.showHidden, options);
  drawStatus();
}

function endSearch({ quiet = false, keepText = false } = {}) {
  const was = search.active;
  if (!keepText) searchInput.value = "";
  clearButton.hidden = !searchInput.value;
  search.stop();
  if (!was) return;
  view.configure({ order: slot });
  if (quiet) return;
  const listing = tab().listing;
  view.setEntries(listing?.entries ?? []);
  view.setNote(listing?.entries.length === 0 ? t("emptyFolder") : "");
  load({ keep: true });
  drawStatus();
}

function setScope(everywhere) {
  slot.everywhere = everywhere;
  drawToggles();
  saveSlot();
  startSearch({ now: true });
  searchInput.focus();
}

searchInput.addEventListener("input", () => startSearch());
searchInput.addEventListener("keydown", (event) => {
  event.stopPropagation();
  if (event.isComposing) return;
  if (event.key === "Escape") {
    endSearch();
    view.pane.focus();
  }
  if (event.key === "ArrowDown" || event.key === "Enter") {
    event.preventDefault();
    if (event.key === "Enter") startSearch({ now: true });
    view.pane.focus();
    if (view.focus < 0) view.pick(0);
  }
});

// ---------------------------------------------------------------------------------------
// Commands

const job = startJobs($("jobs"), label);
const popup = (kind, spec = {}) => invoke("open_popup", { kind, spec });
const choose = (spec, x, y) => invoke("show_menu", { spec, x, y });
const menu = async (spec, x, y, context) => {
  const picked = await choose(spec, x, y);
  if (picked) run(picked, context);
};

async function act(work) {
  try {
    return await work();
  } catch (error) {
    complain(error);
    load({ keep: true });
    return undefined;
  }
}

/** Shows the folder as it is now, with the new things selected. */
async function afterChange(paths = []) {
  if (search.active && search.isStill) startSearch({ now: true });
  await load({ keep: true, select: paths });
  if (search.active) view.reveal(paths);
  sidebar.load();
}

function report(result, word) {
  if (!result) return;
  if (result.finished.length) toast(t(word, { n: count(result.finished.length) }));
  else if (result.cancelled) toast(t("cancelled"));
  if (result.errors.length) popup("message", { title: t("someFailed", { n: count(result.errors.length) }), lines: result.errors.slice(0, 100).map(errorText) });
}

async function open(entries) {
  if (!entries.length) return;
  if (entries.length === 1 && entries[0].dir) return go(entries[0].path);
  // Several folders open as tabs; the first one comes forward.
  for (const entry of entries.slice(0, 12)) {
    if (entry.dir) openTab(entry.path, { front: false });
    else await act(() => invoke("open_path", { path: entry.path }));
  }
}

async function transfer(kind, sources, dest) {
  if (!sources.length) return null;
  const names = await invoke("conflicts", { kind, sources, dest });
  let conflict = "keepBoth";
  if (names.length) {
    conflict = await popup("conflict", { names, dest });
    if (!conflict) return null;
  }
  const result = await job(t(kind === "copy" ? "copying" : "moving"), (id) => invoke("transfer", { job: id, kind, sources, dest, conflict }));
  report(result, kind === "copy" ? "copied" : "moved");
  await afterChange(result.finished);
  return result;
}

async function remove(paths, permanent) {
  if (!paths.length) return;
  const many = paths.length > 1;
  const noTrash = !permanent && !(await invoke("has_trash", { paths }));
  const forGood = permanent || noTrash;
  if (forGood || settings.confirmTrash) {
    const question = t(`${forGood ? "askDelete" : "askTrash"}${many ? "Many" : ""}`, { name: nameOf(paths[0]), n: count(paths.length) });
    const yes = await popup("confirm", { text: noTrash ? `${t("noTrashHere")} ${question}` : question, yes: forGood ? "deleteButton" : "trashButton", danger: forGood });
    if (!yes) return;
  }
  const result = await job(t("deleting"), (id) => invoke("remove", { job: id, paths, permanent: forGood }));
  report(result, forGood ? "deleted" : "trashed");
  await afterChange();
}

async function create(dir, folder) {
  const path = await invoke("create", { dir, name: t(folder ? "newFolderName" : "newFileName"), folder });
  if (dir !== tab().path) return;
  if (search.active) endSearch({ quiet: true });
  await load({ keep: true, select: [path] });
  const entry = view.chosen()[0];
  if (entry) view.rename(entry);
}

async function clip(paths, cut) {
  await invoke("clipboard_put", { paths, cut });
  toast(t("onClipboard", { n: count(paths.length) }));
  checkClipboard();
}

async function paste(dest) {
  const { paths, cut } = await invoke("clipboard_take");
  if (!paths.length) return toast(t("nothingToPaste"));
  const result = await transfer(cut ? "move" : "copy", paths, dest);
  if (cut && result?.finished.length) await invoke("clipboard_spent");
  checkClipboard();
}

async function copyPath(paths) {
  await invoke("copy_text", { text: paths.join(app.os === "windows" ? "\r\n" : "\n") });
  toast(t("pathCopied"));
  checkClipboard();
}

async function stepBack(redo) {
  const result = await job(t(redo ? "redoing" : "undoing"), (job) => invoke("step_back", { job, redo }));
  if (!result) return;
  report(result, redo ? "redone" : "undone");
  await afterChange(result.finished);
}

const change = (patch) => invoke("update_settings", { patch });

/** `path` is what a menu on a tab, a place or the empty area was about. */
function run(id, { path } = {}) {
  const here = tab().path;
  const entries = path ? [] : view.chosen();
  const paths = path ? [path] : entries.map((entry) => entry.path);
  const target = path ?? (entries.length === 1 && entries[0].dir ? entries[0].path : here);
  const commands = {
    open: () => (path ? go(path) : open(entries)),
    openTab: () => (path ? openTab(path) : entries.filter((entry) => entry.dir).forEach((entry) => openTab(entry.path))),
    openWindow: async () => (await invoke("new_window", { path: target })) || toast(t("tooManyWindows")),
    newWindow: async () => (await invoke("new_window", { path: null })) || toast(t("tooManyWindows")),
    openWith: () => invoke("open_with", { path: paths[0] }),
    goTo: () => go(folderOf(paths[0]), { select: paths }),
    reveal: () => invoke("reveal_path", { path: paths[0] }),
    terminal: () => invoke("open_terminal", { dir: target }),
    cut: () => paths.length && clip(paths, true),
    copy: () => paths.length && clip(paths, false),
    paste: () => paste(target),
    rename: () => entries.length === 1 && view.rename(entries[0]),
    remove: () => remove(paths, false),
    removeForGood: () => remove(paths, true),
    copyPath: () => copyPath(paths.length ? paths : [here]),
    addFavorite: () => change({ favorites: [...settings.favorites, target] }),
    dropFavorite: () => change({ favorites: settings.favorites.filter((one) => one !== target) }),
    properties: () => popup("properties", { paths: paths.length ? paths : [here] }),
    newFolder: () => create(target === here || path ? target : here, true),
    newFile: () => create(target === here || path ? target : here, false),
    selectAll: () => view.selectAll(),
    showHidden: () => change({ showHidden: !settings.showHidden }),
    refresh: () => reload(),
    undo: () => stepBack(false),
    redo: () => stepBack(true),
    favorite: () => run(settings.favorites.includes(target) ? "dropFavorite" : "addFavorite"),
    viewList: () => setView("list"),
    viewGrid: () => setView("grid"),
    newTab: () => openTab(),
    closeTab: () => closeTab(),
    settings: () => popup("settings"),
    about: () => popup("about"),
    hideWindows: () => invoke("window_control", { action: "close" }),
    exit: () => invoke("quit"),
  };
  return act(commands[id] ?? (() => {}));
}

async function fileMenu(entry, x, y) {
  await checkClipboard();
  if (entry) {
    const entries = view.chosen();
    return menu(menus.forItems({ entries, os: app.os, favorite: settings.favorites.includes(entries[0]?.path), searching: search.active, canPaste }), x, y);
  }
  const path = tab().path;
  const spec = menus.forFolder({ canPaste: canPaste && !search.active, canUndo: app.canUndo, canRedo: app.canRedo, showHidden: settings.showHidden, favorite: settings.favorites.includes(path), empty: !view.entries.length });
  return menu(spec, x, y, spec.items.some((one) => one.id === "newFolder") ? { path } : {});
}

const sidebar = new Sidebar($("sidebar"), {
  open: (path, fresh) => (fresh ? openTab(path) : go(path)),
  menu: (path, drive, x, y) => menu(menus.forPlace({ favorite: settings.favorites.includes(path), drive }), x, y, { path }),
});
sidebar.loaded = drawFree;

// ---------------------------------------------------------------------------------------
// Dropping

let marked = null;

/** The folder a drop at this point goes into, and what to light up. */
function targetAt(x, y) {
  const at = document.elementFromPoint(x, y);
  const place = at?.closest("[data-drop]");
  if (place) return { path: place.dataset.drop, node: place };
  const entry = view.entryAt(at ?? document.body);
  if (entry?.dir) return { path: entry.path, node: at.closest(".item") };
  return at?.closest("#files") && !search.active ? { path: tab().path, node: $("files") } : null;
}

function markTarget(target) {
  if (marked === target?.node) return;
  marked?.classList.remove("drop-here");
  marked = target?.node ?? null;
  marked?.classList.add("drop-here");
}

function dropInside(target, paths, { ctrlKey, shiftKey }) {
  if (!target || paths.includes(target.path)) return;
  act(async () => {
    const kind = ctrlKey ? "copy" : shiftKey || (await invoke("same_disk", { sources: paths, dest: target.path })) ? "move" : "copy";
    if (kind === "move" && paths.every((path) => folderOf(path) === target.path)) return;
    await transfer(kind, paths, target.path);
  });
}

on("drop-files", async ({ phase, x, y, paths }) => {
  const target = phase === "leave" ? null : targetAt(x, y);
  markTarget(phase === "over" ? target : null);
  if (phase !== "drop" || !target || !paths.length) return;
  const picked = await choose(menus.forDrop(), x, y);
  if (picked === "copyHere" || picked === "moveHere") act(() => transfer(picked === "copyHere" ? "copy" : "move", paths, target.path));
});

// ---------------------------------------------------------------------------------------
// Keyboard. Letters go by their place on the keyboard, so they work with Korean input on.

const SHORTCUTS = {
  "C-KeyC": "copy",
  "C-KeyX": "cut",
  "C-KeyV": "paste",
  "C-KeyA": "selectAll",
  "C-KeyZ": "undo",
  "C-KeyY": "redo",
  "C-S-KeyZ": "redo",
  "C-KeyH": "showHidden",
  "C-KeyT": "newTab",
  "C-KeyW": "closeTab",
  "C-KeyN": "newWindow",
  "C-Comma": "settings",
  "C-S-KeyN": "newFolder",
  "C-S-KeyC": "copyPath",
  "C-Enter": "openTab",
  "A-Enter": "properties",
  Enter: "open",
  F2: "rename",
  F5: "refresh",
  Delete: "remove",
  "S-Delete": "removeForGood",
};
const MOVES = {
  "A-ArrowLeft": () => travel(-1),
  "A-ArrowRight": () => travel(1),
  "A-ArrowUp": () => goUp(),
  Backspace: () => goUp(),
  "C-KeyF": () => searchInput.select(),
  "C-KeyL": () => editAddress(),
  "C-Tab": () => showTab((active + 1) % tabs.length),
  "C-S-Tab": () => showTab((active + tabs.length - 1) % tabs.length),
  Escape: () => (search.active ? endSearch() : view.clear()),
};

document.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  const typing = event.target.closest?.("input");
  const code = event.code === "NumpadEnter" ? "Enter" : event.code;
  const combo = `${event.ctrlKey || event.metaKey ? "C-" : ""}${event.altKey ? "A-" : ""}${event.shiftKey ? "S-" : ""}${code}`;
  if (typing) return;
  // A focused button keeps Enter and Space for itself.
  const button = event.target.closest?.("button") && (code === "Enter" || code === "Space");
  if (button) return;
  if (MOVES[combo] || SHORTCUTS[combo]) {
    event.preventDefault();
    MOVES[combo] ? MOVES[combo]() : run(SHORTCUTS[combo]);
  } else if (view.key(event)) {
    event.preventDefault();
    if (document.activeElement !== view.pane) view.pane.focus({ preventScroll: true });
  } else if (event.ctrlKey && ["KeyP", "KeyR", "KeyS", "KeyU", "KeyG", "KeyJ"].includes(code)) {
    event.preventDefault(); // the browser's own commands
  }
});
document.addEventListener("mouseup", (event) => {
  if (event.button === 3) travel(-1);
  if (event.button === 4) travel(1);
});
document.addEventListener("contextmenu", (event) => {
  if (!event.target.closest("input")) event.preventDefault();
});
document.addEventListener("wheel", (event) => event.ctrlKey && event.preventDefault(), { passive: false });

// ---------------------------------------------------------------------------------------
// What Rust reports

function applySettings(next) {
  const before = settings;
  settings = next;
  applyLook(settings);
  applyWallpaper($("wallpaper"), settings);
  view.configure({ settings });
  sidebar.draw({ favorites: settings.favorites });
  if (before.language !== settings.language) {
    for (const button of document.querySelectorAll("[data-word]")) {
      button.title = t(button.dataset.word);
      button.setAttribute("aria-label", button.title);
    }
  }
  drawToggles();
  drawTabs();
  drawPlace();
  drawStatus();
  drawIndex();
  drawMaximized();
  if (before.showHidden !== settings.showHidden || before.foldersFirst !== settings.foldersFirst) reload();
}

function drawMaximized() {
  document.body.classList.toggle("maximized", app.maximized);
  maxButton.innerHTML = line(app.maximized ? "restore" : "max");
  maxButton.dataset.word = app.maximized ? "restore" : "maximize";
  maxButton.title = t(maxButton.dataset.word);
  maxButton.setAttribute("aria-label", maxButton.title);
}

await Promise.all([
  on("settings", applySettings),
  on("maximized", (on) => {
    app.maximized = on;
    drawMaximized();
  }),
  on("focus", (focused) => {
    document.body.classList.toggle("away", !focused);
    if (focused) checkClipboard();
    if (focused && !watched) load({ keep: true });
  }),
  on("command", (id) => run(id)),
  on("open-folder", (path) => openTab(path)),
  on("changed", (path) => path === tab().path && !view.finishRename && load({ keep: true })),
  on("history", (can) => {
    app.canUndo = can.undo;
    app.canRedo = can.redo;
    drawTools();
  }),
  on("cut", (paths) => view.setCut(paths)),
  on("drag-ended", () => load({ keep: true })),
  on("index", (status) => {
    indexStatus = status;
    drawIndex();
  }),
]);

indexStatus = await invoke("index_status");
view.configure({ mode: slot.view, settings, order: slot });
view.setCut(app.cut);
sidebar.draw({ favorites: settings.favorites, current: tab().path });
drawToggles();
drawMaximized();
drawIndex();
drawTabs();
applyWallpaper($("wallpaper"), settings);
await Promise.all([loadFirst(), sidebar.load(), checkClipboard()]);
view.pane.focus({ preventScroll: true });
requestAnimationFrame(() => invoke("page_ready"));
