import { icon } from "./icons.js";
import { SECTIONS, SECTION_ICON } from "./monitor-view.js";

/** The overview switch reads as what pressing it will do. */
function overviewItem(ctx, separated) {
  const on = ctx.overview === true;
  return item("overview", "overview", ctx.t(on ? "cmd.overviewOff" : "cmd.overview"), "", true, separated);
}

export function buildMenuItems(name, ctx) {
  const t = ctx.t;
  if (name === "window") {
    // Boards are kept in the settings as they change, so there is nothing to
    // open or save by hand. A window can watch its own computer and metrics.
    const windows = [];
    if (ctx.canAddWindow !== false) windows.push(item("new-window", "window", t("cmd.newWindow"), "", true, true));
    if (ctx.canRemoveWindow) windows.push(item("remove-window", "trash", t("cmd.removeWindow"), "", true, !windows.length));
    if (ctx.canCloseOtherWindows) windows.push(item("close-other-windows", "close", t("cmd.closeOtherWindows"), "", true, !windows.length));
    return [
      item("refresh", "refresh", t("cmd.refresh"), "F5", true),
      item("undo", "undo", t("cmd.undo"), "Ctrl+Z", ctx.canUndo, true),
      item("redo", "redo", t("cmd.redo"), "Ctrl+Y", ctx.canRedo),
      item("copy", "copy", t("cmd.copy"), "Ctrl+C", true),
      item("paste", "paste", t("cmd.paste"), "Ctrl+V", true),
      item("print", "print", t("cmd.print"), "Ctrl+P", true),
      item("download", "save", t("cmd.download"), "", true),
      overviewItem(ctx, true),
      ...windows,
      item("add-tab", "add", t("cmd.addTab"), "", true, true),
      item("close-tab", "close", t("cmd.closeTab"), "", true),
      item("choose-wallpaper", "image", t("cmd.chooseWallpaper"), "", true, true),
      item("clear-wallpaper", "trash", t("cmd.clearWallpaper"), "", true),
      item("settings", "settings", t("cmd.settings"), "Ctrl+,", true, true),
      item("about", "about", t("cmd.about"), "", true),
      item("exit", "exit", t("cmd.exit"), "", true, true),
    ];
  }
  if (name === "context") {
    return [
      item("copy", "copy", t("cmd.copySummary"), "", true),
      item("next-metric", "next", t("cmd.nextMetric"), "", ctx.canCycle !== false),
      item("add-metric", "add", t("cmd.addMetric"), "", true),
      item("remove-metric", "trash", t("cmd.removeMetric"), "", ctx.canRemoveMetric !== false),
      item("detach-metric", "window", t("cmd.detachMetric"), "", ctx.canDetachMetric === true),
      item("cores", "cores", t("cmd.cores"), "", true, true),
      item("processes", "process", t("cmd.processes"), "", true),
      item("disks", "disk", t("cmd.disks"), "", true),
      item("network", "network", t("cmd.network"), "", true),
      item("system", "system", t("cmd.system"), "", true),
      overviewItem(ctx, true),
      item("remove-window", "trash", t("cmd.removeWindow"), "", ctx.canRemoveWindow === true, true),
      item("close-other-windows", "close", t("cmd.closeOtherWindows"), "", ctx.canCloseOtherWindows === true),
      item("refresh", "refresh", t("cmd.refresh"), "F5", true, true),
      item("download", "save", t("cmd.download"), "", true),
      item("choose-wallpaper", "image", t("cmd.chooseWallpaper"), "", true, true),
      item("clear-wallpaper", "trash", t("cmd.clearWallpaper"), "", true),
    ];
  }
  if (name === "section") {
    // One part of the overview: open it, or any other part, in a window of its own.
    const section = SECTIONS.includes(ctx.section) ? ctx.section : SECTIONS[0];
    const label = (id) => t(`panel.${id}`);
    const others = SECTIONS.filter((id) => id !== section).map((id, index) =>
      item(`popout:${id}`, SECTION_ICON[id], t("cmd.openSection", { n: label(id) }), "", true, index === 0),
    );
    // In the overview a part can also fill this window by itself; alone, the overview row brings the rest back.
    const alone = ctx.focus ? [] : [item(`focus:${section}`, "eye", t("cmd.focusSection", { n: label(section) }), "", true)];
    // Cards the reader has moved or resized can go back to the folding grid.
    // Moved cards can be tidied from where they stand, or sent back to the folding grid.
    const reset = ctx.focus
      ? []
      : [
          ...(ctx.cardLayout ? [item("arrange-cards", "list", t("cmd.arrangeCards"), "", true), item("reset-card-layout", "undo", t("cmd.resetCardLayout"), "", true)] : []),
          // Arrangements kept by name, to bring back later.
          item("card-layouts", "save", t("cmd.cardLayouts"), "", true, !ctx.cardLayout),
        ];
    return [
      item(`popout:${section}`, "popout", t("cmd.popoutSection", { n: label(section) }), "", true),
      ...alone,
      ...others,
      item("copy", "copy", t("cmd.copySummary"), "", true, true),
      item("refresh", "refresh", t("cmd.refresh"), "F5", true),
      overviewItem(ctx, true),
      ...reset,
      item("settings", "settings", t("cmd.settings"), "Ctrl+,", true),
    ];
  }
  return [];
}

export function buildMenuElement(items) {
  const menu = document.createElement("div");
  menu.className = "menu-popup";
  menu.dataset.columns = "1";
  menu.dataset.clipped = "false";
  menu.setAttribute("role", "menu");
  menu.style.display = "flex";
  menu.style.flexDirection = "column";
  menu.style.columnCount = "1";
  menu.style.maxWidth = "none";
  menu.style.overflow = "visible";
  menu.style.whiteSpace = "nowrap";
  for (const entry of items) {
    if (entry.separated && menu.childElementCount) {
      const line = document.createElement("div");
      line.className = "menu-sep";
      line.setAttribute("role", "separator");
      menu.appendChild(line);
    }
    const row = document.createElement("button");
    row.type = "button";
    row.className = "menu-item";
    row.setAttribute("role", "menuitem");
    row.dataset.gui = "menu-item";
    row.dataset.cmd = entry.id;
    row.dataset.enabled = entry.enabled === false ? "false" : "true";
    row.disabled = entry.enabled === false;
    row.title = entry.label;
    row.style.display = "flex";
    row.style.flexDirection = "row";
    row.style.alignItems = "center";
    row.style.whiteSpace = "nowrap";
    row.style.height = "32px";
    row.style.overflow = "hidden";
    row.innerHTML = `<span class="menu-icon">${icon(entry.icon, { colorful: true })}</span><span class="menu-label"></span><span class="menu-key"></span>`;
    row.querySelector(".menu-label").textContent = entry.label;
    row.querySelector(".menu-key").textContent = entry.shortcut || "";
    menu.appendChild(row);
  }
  return menu;
}

export function buildTrayColumn(entries) {
  const menu = document.createElement("div");
  menu.className = "menu-popup";
  menu.dataset.align = "left";
  menu.style.display = "flex";
  menu.style.flexDirection = "column";
  menu.style.alignItems = "stretch";
  menu.style.textAlign = "left";
  menu.setAttribute("role", "menu");
  for (const entry of entries || []) {
    if (entry.type === "separator") {
      const line = document.createElement("div");
      line.className = "menu-sep";
      line.setAttribute("role", "separator");
      menu.appendChild(line);
      continue;
    }
    const row = document.createElement("button");
    row.type = "button";
    row.className = "menu-item";
    row.setAttribute("role", "menuitem");
    row.dataset.cmd = entry.id || "";
    if (entry.submenu) row.dataset.submenu = entry.id;
    row.title = entry.label || "";
    row.style.display = "flex";
    row.style.flexDirection = "row";
    row.style.justifyContent = "flex-start";
    row.style.alignItems = "center";
    row.style.textAlign = "left";
    row.style.width = "100%";
    row.innerHTML = `<span class="menu-icon">${icon(entry.icon, { colorful: true })}</span><span class="menu-label"></span>`;
    row.querySelector(".menu-label").textContent = entry.label || "";
    if (entry.submenu) {
      const caret = document.createElement("span");
      caret.className = "menu-caret";
      caret.textContent = "›";
      caret.style.marginLeft = "auto";
      row.appendChild(caret);
    }
    menu.appendChild(row);
  }
  return menu;
}

function item(id, iconName, label, shortcut, enabled, separated = false) {
  return { id, icon: iconName, label, shortcut, enabled: enabled !== false, separated };
}
