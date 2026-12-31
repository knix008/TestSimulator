import { invoke } from "../core/api.js";
import { nameOf, size } from "../core/format.js";
import { t } from "../core/i18n.js";
import { el } from "../ui/dom.js";
import { color } from "../ui/icons.js";

const DRIVE_WORDS = { fixed: "driveFixed", removable: "driveRemovable", network: "driveNetwork", optical: "driveOptical" };
const DRIVE_CHECK = 4000;

export class Sidebar {
  /** @param on { open(path, newTab), menu(path, drive, x, y) } */
  constructor(root, on) {
    this.root = root;
    this.places = { folders: [], drives: [] };
    root.addEventListener("click", (event) => this.at(event, (path) => on.open(path, event.ctrlKey || event.metaKey)));
    root.addEventListener("auxclick", (event) => event.button === 1 && this.at(event, (path) => on.open(path, true)));
    root.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      this.at(event, (path, node) => on.menu(path, "drive" in node.dataset, event.clientX, event.clientY));
    });
    setInterval(() => this.check(), DRIVE_CHECK);
  }

  at(event, act) {
    const node = event.target.closest("[data-drop]");
    if (node) act(node.dataset.drop, node);
  }

  async check() {
    if (document.hidden) return;
    const key = await invoke("drive_key");
    if (key !== this.key) this.load();
  }

  /** Also after files were copied or deleted: the free space has changed. */
  async load() {
    this.key = await invoke("drive_key");
    this.places = await invoke("places");
    this.draw();
    this.loaded?.();
  }

  drive(path) {
    return this.places.drives.filter((drive) => path.toLowerCase().startsWith(drive.path.toLowerCase())).sort((a, b) => b.path.length - a.path.length)[0];
  }

  draw({ favorites = this.favorites ?? [], current = this.current } = {}) {
    Object.assign(this, { favorites, current });
    const same = (path) => path === current;
    const row = (path, icon, name, ...more) =>
      el("button.place", { type: "button", data: { drop: path }, "aria-current": same(path) ? "true" : null, title: path }, el("span.icon", { html: color(icon) }), el("span.place-name", {}, name), ...more);
    const group = (title, rows) => rows.length > 0 && el("div.place-group", { role: "group", "aria-label": title }, el("div.place-title", {}, title), rows);
    const drives = this.places.drives.map((drive) => {
      const used = drive.total ? (1 - drive.free / drive.total) * 100 : 0;
      const letter = drive.path.replace(/[\\/]$/, "") || "/";
      const label = drive.label || t(DRIVE_WORDS[drive.kind]);
      const node = row(drive.path, drive.kind, label === letter ? letter : `${label} (${letter})`, drive.total > 0 && el("span.usage", {}, el("span", { style: `width:${used}%` })));
      node.dataset.drive = "";
      node.classList.toggle("nearly-full", used > 92);
      node.title = drive.total ? t("driveSpace", { free: size(drive.free), total: size(drive.total) }) : drive.path;
      return node;
    });
    const top = this.root.scrollTop;
    this.root.replaceChildren(
      ...[
        group(t("favorites"), favorites.map((path) => row(path, "folder", nameOf(path)))),
        group(t("places"), this.places.folders.map(([name, path]) => row(path, name, t(name)))),
        group(t("drives"), drives),
      ].filter(Boolean),
    );
    this.root.scrollTop = top;
  }
}
