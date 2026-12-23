import { AREAS } from "../today/sites.js";

function item(id, icon, label) {
  return { id, icon, label };
}

function group(id, icon, label, submenu) {
  return { id, icon, label, submenu };
}

/**
 * The tray menu. Everything is kept in the settings as it changes, so there is no File
 * menu; the Windows group opens another window or brings one back, and the Areas group
 * opens one area in a window of its own.
 * `options.windows` is [{ slot, label, active }] for every open window.
 */
export function buildTrayMenu(t, options = {}) {
  return [
    item("show-window", "show", t("tray.show")),
    group("windows", "window", t("tray.windows"), windowItems(t, options)),
    group("areas", "overview", t("tray.areas"), AREAS.map((area) => item(`popout:${area.id}`, area.icon, t(`area.${area.id}`)))),
    item("refresh", "refresh", t("cmd.refresh")),
    item("print", "print", t("cmd.print")),
    item("settings", "settings", t("cmd.settings")),
    item("about", "about", t("cmd.about")),
    { type: "separator" },
    item("exit", "exit", t("cmd.exit")),
  ];
}

function windowItems(t, options) {
  const items = [];
  if (options.canAddWindow !== false) items.push(item("new-window", "window", t("cmd.newWindow")));
  const windows = Array.isArray(options.windows) ? options.windows : [];
  if (windows.length && items.length) items.push({ type: "separator" });
  for (const entry of windows) {
    items.push(item(`window:${entry.slot}`, "board", entry.active ? `● ${entry.label}` : entry.label));
  }
  return items;
}
