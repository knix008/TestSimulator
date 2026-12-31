// Every dialog: settings, about, properties, and the questions the explorer asks.
import { invoke, on } from "./core/api.js";
import { count, date, folderOf, nameOf, size } from "./core/format.js";
import { errorText, t } from "./core/i18n.js";
import { CUSTOM_THEME_ID, DARK_THEMES, LIGHT_THEMES } from "./core/themes.js";
import { el, onceAFrame } from "./ui/dom.js";
import { color, line } from "./ui/icons.js";
import { applyLook } from "./ui/look.js";

const { kind, spec, settings, os, version, dir } = await invoke("popup_spec");
applyLook(settings, { opaque: true });

const answer = (value = null) => invoke("popup_answer", { value });
const button = (icon, word, act, look = "") => el(`button.push${look}`, { type: "button", onclick: act, data: { word } }, el("span.icon", { html: color(icon) }), t(word));
const sheet = el("div.dialog", { role: "dialog", data: { kind } });
document.body.append(sheet);

let onCancel = () => answer();

function frame(icon, title, body, buttons) {
  sheet.setAttribute("aria-label", title);
  sheet.replaceChildren(
    el("header.dialog-head", {}, el("span.icon", { html: color(icon) }), el("span.dialog-title", {}, title), el("button.tool.danger", { type: "button", title: t("close"), "aria-label": t("close"), html: line("close"), onclick: () => onCancel() })),
    el("div.dialog-body", {}, body),
    el("footer.dialog-foot", {}, buttons),
  );
}

const fit = onceAFrame(() => invoke("popup_fit", { width: sheet.offsetWidth, height: sheet.offsetHeight }));

sheet.addEventListener("mousedown", (event) => {
  if (event.button === 0 && event.target.closest(".dialog-head") && !event.target.closest("button")) invoke("window_control", { action: "move" });
});
document.addEventListener("contextmenu", (event) => !event.target.closest("input") && event.preventDefault());
document.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "Escape") onCancel();
  if (event.key === "Enter" && !event.target.closest("button, select")) {
    event.preventDefault();
    sheet.querySelector(".primary")?.click();
  }
});

const kinds = { settings: settingsDialog, about, properties, confirm, conflict, message };
await kinds[kind]();
fit();
new ResizeObserver(fit).observe(sheet);
sheet.querySelector(".primary")?.focus();

// ---------------------------------------------------------------------------------------

function confirm() {
  frame(spec.danger ? "warning" : "trash", t("confirm"), el("p.words", {}, spec.text), [button("trash", spec.yes, () => answer(true), spec.danger ? ".primary.bad" : ".primary"), button("cancel", "cancel", () => answer())]);
}

function message() {
  frame("warning", t("message"), [el("p.words", {}, spec.title), el("div.lines", { tabIndex: 0 }, spec.lines.map((text) => el("div", {}, text)))], [button("ok", "ok", () => answer(true), ".primary")]);
}

function conflict() {
  const { names, dest } = spec;
  const where = nameOf(dest);
  const text = names.length === 1 ? t("conflictText1", { dest: where, name: names[0] }) : t("conflictText", { dest: where, n: count(names.length) });
  const choice = (icon, word, hint, value) => el("button.choice", { type: "button", data: { value }, onclick: () => answer(value) }, el("span.icon", { html: color(icon) }), el("span.choice-words", {}, el("b", {}, t(word)), el("small", {}, t(hint))));
  frame(
    "warning",
    t("conflict"),
    [
      el("p.words", {}, text),
      names.length > 1 && el("div.lines", { tabIndex: 0 }, names.slice(0, 100).map((name) => el("div", {}, name))),
      el("div.choices", {}, choice("both", "keepBoth", "keepBothHint", "keepBoth"), choice("replace", "replace", "replaceHint", "replace"), choice("skip", "skip", "skipHint", "skip")),
    ].filter(Boolean),
    [button("cancel", "cancel", () => answer(), ".primary")],
  );
}

function rows(list) {
  return el("dl.facts", {}, list.filter(Boolean).flatMap(([word, value]) => [el("dt", {}, t(word)), el("dd", {}, value)]));
}

function about() {
  frame(
    "about",
    t("about"),
    [
      el("div.about", {}, el("img", { src: "../assets/icon.png", alt: "", draggable: false }), el("div", {}, el("h1", {}, `MyFileExplorer V${version.split(".").slice(0, 2).join(".")}`), el("p", {}, t("description")))),
      rows([["version", version], ["developer", "SHKWON"], ["configFolder", el("span.path", { title: dir }, dir)]]),
    ],
    [button("open", "openFolder", () => invoke("open_path", { path: dir })), button("ok", "ok", () => answer(true), ".primary")],
  );
}

async function properties() {
  const { paths } = spec;
  const job = `properties-${paths[0]}-${Date.now()}`;
  const total = el("span", {}, "…");
  const contents = el("span", {}, "…");
  const done = () => {
    invoke("cancel_job", { job });
    answer(true);
  };
  onCancel = done;
  const buttons = [button("ok", "ok", done, ".primary")];
  const exact = (bytes) => (bytes < 1024 ? `${bytes} ${t("bytes")}` : `${size(bytes)} (${count(bytes)} ${t("bytes")})`);
  let entry = null;
  if (paths.length === 1) {
    try {
      const info = await invoke("details", { path: paths[0] });
      entry = info.entry;
      const marks = [info.readOnly && t("readOnly"), entry.hidden && t("hidden")].filter(Boolean).join(", ");
      frame("info", t("properties"), [
        el("div.subject", {}, el("span.icon", { html: color(entry.kind) }), el("b", {}, entry.name)),
        rows([
          ["kind", entry.ext ? `${entry.ext.toUpperCase()} · ${t(`kind-${entry.kind}`)}` : t(`kind-${entry.kind}`)],
          ["location", el("span.path", { title: folderOf(entry.path) }, folderOf(entry.path))],
          info.target && ["linkTo", el("span.path", { title: info.target }, info.target)],
          ["size", total],
          entry.dir && ["contents", contents],
          ["modified", date(entry.modified)],
          info.created > 0 && ["created", date(info.created)],
          info.accessed > 0 && ["accessed", date(info.accessed)],
          marks && ["attributes", marks],
          info.mode && ["mode", info.mode],
        ]),
      ], buttons);
    } catch (error) {
      // A whole drive has no entry of its own.
      frame("info", t("properties"), [el("div.subject", {}, el("span.icon", { html: color(error.code === "root" ? "fixed" : "warning") }), el("b", {}, error.code === "root" ? paths[0] : errorText(error))), rows([["size", total], ["contents", contents]])], buttons);
    }
  } else {
    frame("info", t("properties"), [el("div.subject", {}, el("span.icon", { html: color("copy") }), el("b", {}, t("manyItems", { n: count(paths.length) }))), rows([["location", el("span.path", {}, folderOf(paths[0]))], ["size", total], ["contents", contents]])], buttons);
  }
  if (entry && !entry.dir) {
    total.textContent = exact(entry.size);
    return;
  }
  invoke("measure", { job, paths }).then((sum) => {
    total.textContent = exact(sum.bytes);
    contents.textContent = t("contentsText", { files: count(sum.files), folders: count(entry?.dir ? Math.max(0, sum.folders - 1) : sum.folders) });
  });
}

// ---------------------------------------------------------------------------------------
// Settings. What changes the look is shown at once and taken back on Cancel.

async function settingsDialog() {
  const LOOK = ["language", "theme", "customTheme", "transparency", "wallpaper", "wallpaperOpacity", "fontSize"];
  const before = structuredClone(settings);
  let draft = structuredClone(settings);
  let page = "general";
  let status = await invoke("index_status");
  let previewTimer;

  const only = (from, keys) => Object.fromEntries(keys.map((key) => [key, from[key]]));
  const preview = () => {
    applyLook(draft, { opaque: true });
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => invoke("update_settings", { patch: only(draft, LOOK) }).catch(() => {}), 80);
  };
  const set = (key, value, redraw = false) => {
    draft[key] = value;
    if (LOOK.includes(key)) preview();
    if (redraw) draw();
  };

  const row = (word, ...control) => el("div.row", {}, el("span.row-word", {}, t(word)), el("div.row-control", {}, control));
  const check = (key) => {
    const input = el("input", { type: "checkbox", checked: draft[key], data: { key }, onchange: () => set(key, input.checked, key === "startAtLogin") });
    return el("label.check", {}, input, el("span", {}, t(key)));
  };
  const range = (key, low, high, unit) => {
    const out = el("output", {}, `${draft[key]}${unit}`);
    const input = el("input", { type: "range", min: low, max: high, data: { key }, "aria-label": t(key) });
    input.value = draft[key];
    input.oninput = () => {
      out.textContent = `${input.value}${unit}`;
      set(key, Number(input.value));
    };
    return row(key, input, out);
  };
  const segments = (key, options) => row(key, el("div.segments", { role: "radiogroup", "aria-label": t(key) }, options.map(([value, word, icon]) => el("button", { type: "button", role: "radio", "aria-checked": String(draft[key] === value), data: { key, value }, onclick: () => set(key, value, true) }, icon && el("span.icon", { html: color(icon) }), word))));

  const swatch = (theme) =>
    el("button.swatch", { type: "button", "aria-pressed": String(draft.theme === theme.id), data: { theme: theme.id }, style: `background:${theme.bg};color:${theme.text};--mark:${theme.accent}`, onclick: () => set("theme", theme.id, true) }, theme.name[draft.language]);
  const customColor = (word, key) => {
    const input = el("input", { type: "color", value: draft.customTheme[key], "aria-label": t(word) });
    input.oninput = () => set("customTheme", { ...draft.customTheme, [key]: input.value });
    return el("label.color", {}, input, t(word));
  };

  const pages = {
    general: () => [
      segments("language", [["ko", "한국어", "flag-ko"], ["en", "English", "flag-en"]]),
      segments("layer", [["normal", t("layerNormal")], ["top", t("layerTop")], ["bottom", t("layerBottom")]]),
      row(
        "startFolder",
        el("span.path.boxed", { title: draft.startFolder }, draft.startFolder || t("home")),
        button("folder", "choose", async () => {
          const path = await invoke("pick_folder", { start: draft.startFolder });
          if (path) set("startFolder", path, true);
        }),
        draft.startFolder && button("home", "home", () => set("startFolder", "", true)),
      ),
      check("startAtLogin"),
      check("startHidden"),
    ],
    look: () => [
      el("div.theme-title", {}, t("light")),
      el("div.swatches", {}, LIGHT_THEMES.map(swatch)),
      el("div.theme-title", {}, t("dark")),
      el("div.swatches", {}, DARK_THEMES.map(swatch)),
      row(
        "custom",
        el("div.segments", {}, [["light", t("light")], ["dark", t("dark")]].map(([mode, word]) =>
          el("button", { type: "button", "aria-checked": String(draft.theme === CUSTOM_THEME_ID && draft.customTheme.mode === mode), data: { custom: mode }, onclick: () => {
            draft.customTheme = { ...draft.customTheme, mode };
            set("theme", CUSTOM_THEME_ID, true);
          } }, word))),
        ...(draft.theme === CUSTOM_THEME_ID ? [customColor("background", "bg"), customColor("text", "text"), customColor("accent", "accent")] : []),
      ),
      range("transparency", 0, 100, "%"),
      row(
        "wallpaper",
        el("span.path.boxed", {}, t(draft.wallpaper ? "chosenPicture" : "none")),
        button("picture", "choose", async () => {
          try {
            const name = await invoke("pick_wallpaper");
            if (name) set("wallpaper", name, true);
          } catch (error) {
            say(errorText(error));
          }
        }),
        draft.wallpaper && button("trash", "clear", () => set("wallpaper", "", true)),
      ),
      ...(draft.wallpaper ? [range("wallpaperOpacity", 0, 100, "%")] : []),
      range("fontSize", 11, 20, "px"),
    ],
    files: () => ["showHidden", "showExtensions", "foldersFirst", "singleClick", "confirmTrash"].map(check),
    searchTab: () => [
      check("index"),
      el("p.hint", {}, t("indexNote")),
      el("div.disks", {}, disks()),
      el("div.row", {}, button("refresh", "rebuild", async () => {
        await invoke("rebuild_index");
      })),
    ],
  };
  const disks = () =>
    status.length
      ? status.map((disk) => el("div.disk", { data: { state: disk.state } }, el("span.icon", { html: color("fixed") }), el("span.disk-name", {}, disk.root), el("span.disk-count", {}, t("indexNames", { n: count(disk.count) })), el("span.disk-state", {}, t(`state-${disk.state}`))))
      : el("div.disk", {}, t("indexOff"));
  const warning = el("p.hint.bad", { hidden: true });
  const say = (text) => {
    warning.textContent = text;
    warning.hidden = false;
  };

  function draw() {
    const tabs = [["general", "general"], ["look", "look"], ["files", "folder"], ["searchTab", "search"]];
    const focus = document.activeElement?.dataset;
    frame(
      "settings",
      t("settings"),
      [
        el("div.dialog-tabs", { role: "tablist" }, tabs.map(([id, icon]) => el("button", { type: "button", role: "tab", "aria-selected": String(page === id), data: { page: id }, onclick: () => {
          page = id;
          draw();
        } }, el("span.icon", { html: color(icon) }), t(id)))),
        el("div.dialog-page", { data: { page } }, pages[page]()),
        warning,
      ],
      [
        button("defaults", "defaults", async () => {
          draft = await invoke("default_settings");
          preview();
          draw();
        }, ".left"),
        button("ok", "ok", save, ".primary"),
        button("cancel", "cancel", () => onCancel()),
      ],
    );
    // Drawing again must not throw the keyboard out of the dialog.
    if (focus?.page) sheet.querySelector(`[data-page="${focus.page}"]`)?.focus();
    else if (focus?.key) sheet.querySelector(`[data-key="${focus.key}"]${focus.value ? `[data-value="${focus.value}"]` : ""}`)?.focus();
    else if (focus?.theme) sheet.querySelector(`[data-theme="${focus.theme}"]`)?.focus();
  }

  async function save() {
    clearTimeout(previewTimer);
    try {
      await invoke("update_settings", { patch: draft });
      answer(true);
    } catch (error) {
      say(errorText(error));
      draft.startAtLogin = before.startAtLogin;
    }
  }
  onCancel = async () => {
    clearTimeout(previewTimer);
    await invoke("update_settings", { patch: only(before, LOOK) }).catch(() => {});
    answer();
  };
  await on("index", (next) => {
    status = next;
    sheet.querySelector(".disks")?.replaceChildren(...[disks()].flat());
  });
  draw();
}
