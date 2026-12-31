// What each menu offers. Only commands that apply to the target are in it.

const STRIP = ["cut", "copy", "paste", "rename", "remove"];
const ICONS = { newTab: "openTab", remove: "trash", openWindow: "window", newWindow: "window", copyPath: "link", addFavorite: "star", dropFavorite: "unstar", properties: "info", showHidden: "eye", showWindows: "show", hideWindows: "hide", copyHere: "copy", moveHere: "move", closeTab: "cancel" };
const KEYS = { openTab: "Ctrl+Enter", properties: "Alt+Enter", copyPath: "Ctrl+Shift+C", newFolder: "Ctrl+Shift+N", refresh: "F5", selectAll: "Ctrl+A", undo: "Ctrl+Z", redo: "Ctrl+Y", showHidden: "Ctrl+H", open: "Enter", newTab: "Ctrl+T", closeTab: "Ctrl+W", newWindow: "Ctrl+N", settings: "Ctrl+," };

export const iconOf = (id) => ICONS[id] ?? id;

const item = (id, more = {}) => ({ id, icon: iconOf(id), key: KEYS[id], ...more });

/** Drops separators that separate nothing. */
export function tidy(items) {
  const out = [];
  for (const entry of items) {
    if (!entry) continue;
    if (entry === "-" && (!out.length || out.at(-1) === "-")) continue;
    out.push(entry);
  }
  if (out.at(-1) === "-") out.pop();
  return out;
}

const strip = (ids) => STRIP.filter((id) => ids.includes(id)).map((id) => ({ id, icon: iconOf(id) }));

export function forItems({ entries, os, favorite, searching, canPaste }) {
  const [only] = entries;
  const single = entries.length === 1;
  const folder = single && only.dir;
  return {
    strip: strip(["cut", "copy", folder && canPaste && "paste", single && "rename", "remove"]),
    items: tidy([
      item("open"),
      folder && item("openTab"),
      folder && item("openWindow"),
      single && !only.dir && os === "windows" && item("openWith"),
      searching && single && item("goTo"),
      single && item("reveal"),
      folder && item("terminal"),
      "-",
      item("copyPath"),
      folder && item(favorite ? "dropFavorite" : "addFavorite"),
      "-",
      item("properties"),
    ]),
  };
}

export function forFolder({ canPaste, canUndo, canRedo, showHidden, favorite, empty }) {
  return {
    strip: [],
    items: tidy([
      item("newFolder"),
      item("newFile"),
      canPaste && item("paste", { key: "Ctrl+V" }),
      canUndo && item("undo"),
      canRedo && item("redo"),
      "-",
      !empty && item("selectAll"),
      item("showHidden", { checked: showHidden }),
      item("refresh"),
      "-",
      item("terminal"),
      item("copyPath", { key: undefined }),
      item(favorite ? "dropFavorite" : "addFavorite"),
      "-",
      item("properties", { key: undefined }),
    ]),
  };
}

export function forPlace({ favorite, drive }) {
  return {
    strip: [],
    items: tidy([item("open", { key: undefined }), item("openTab", { key: undefined }), item("openWindow"), item("terminal"), "-", !drive && item(favorite ? "dropFavorite" : "addFavorite"), item("copyPath", { key: undefined }), "-", item("properties", { key: undefined })]),
  };
}

export const forTab = ({ many }) => ({ strip: [], items: tidy([item("newTab"), item("openWindow"), item("copyPath", { key: undefined }), "-", many && item("closeTab")]) });

export const forProgram = () => ({ strip: [], items: tidy([item("newTab"), item("newWindow"), "-", item("settings"), item("about"), "-", item("hideWindows"), item("exit")]) });

export const forTray = () => ({ strip: [], items: tidy([item("showWindows", { id: "show" }), item("hideWindows", { id: "hide" }), item("newWindow", { id: "new-window", key: undefined }), "-", item("settings", { key: undefined }), item("about"), "-", item("exit")]) });

export const forDrop = () => ({ strip: [], items: tidy([item("copyHere"), item("moveHere"), "-", item("cancel")]) });

