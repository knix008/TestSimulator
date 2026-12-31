// The command bar above the files: what can be done with the selection or the open folder.
import { t } from "../core/i18n.js";
import { el } from "../ui/dom.js";
import { color } from "../ui/icons.js";

/** Kinds of commands, each set apart by a line. [command, icon, shortcut] */
export const TOOLS = [
  [["undo", "undo", "Ctrl+Z"], ["redo", "redo", "Ctrl+Y"]],
  [["newFolder", "newFolder", "Ctrl+Shift+N"], ["newFile", "newFile"]],
  [["cut", "cut", "Ctrl+X"], ["copy", "copy", "Ctrl+C"], ["paste", "paste", "Ctrl+V"]],
  [["rename", "rename", "F2"], ["remove", "trash", "Delete"], ["copyPath", "link", "Ctrl+Shift+C"], ["properties", "info", "Alt+Enter"]],
  [["selectAll", "selectAll", "Ctrl+A"], ["showHidden", "eye", "Ctrl+H"], ["favorite", "star"], ["terminal", "terminal"]],
  [["viewList", "viewList"], ["viewGrid", "viewGrid"]],
];

/** What can be pressed, and what is switched on. */
export function toolState({ chosen, entries, canUndo, canRedo, canPaste, searching, showHidden, favorite, view }) {
  return {
    off: { undo: !canUndo, redo: !canRedo, cut: !chosen, copy: !chosen, paste: !canPaste || searching, rename: chosen !== 1, remove: !chosen, selectAll: !entries },
    on: { showHidden, favorite, viewList: view === "list", viewGrid: view === "grid" },
  };
}

export class Tools {
  constructor(root, run) {
    this.buttons = new Map();
    const groups = TOOLS.map((group) => el("div.group", { role: "group" }, group.map(([id, icon, keys]) => {
      const button = el("button.tool", { type: "button", data: { command: id }, html: color(icon), onclick: () => run(id) });
      this.buttons.set(id, { button, keys });
      return button;
    })));
    root.append(...groups.flatMap((group, i) => {
      if (!i) return [group];
      return [i === groups.length - 1 ? el("div.grow") : el("span.split"), group];
    }));
    // The files keep the keyboard. A name being typed is finished first, as with any click.
    root.addEventListener("mousedown", (event) => document.activeElement?.tagName !== "INPUT" && event.preventDefault());
  }

  draw(state) {
    const { off, on } = toolState(state);
    for (const [id, { button, keys }] of this.buttons) {
      const name = t(id === "favorite" ? (on.favorite ? "dropFavorite" : "addFavorite") : id);
      button.title = keys ? `${name} (${keys})` : name;
      button.setAttribute("aria-label", name);
      button.disabled = Boolean(off[id]);
      if (id in on) button.setAttribute("aria-pressed", String(Boolean(on[id])));
    }
  }
}
