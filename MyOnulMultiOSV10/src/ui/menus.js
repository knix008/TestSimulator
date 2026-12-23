import { findArea } from "../today/sites.js";
import { icon } from "./icons.js";

/**
 * The right-click menus. `ctx` says what is possible now:
 *   window   an empty part of the window
 *   card     a card (ctx.area), with a headline under the pointer when ctx.url is set
 */
export function buildMenuItems(name, ctx) {
  const t = ctx.t;
  const layout = ctx.cardLayout && !ctx.focus ? [item("arrange-cards", "list", t("cmd.arrangeCards"), "", true, true), item("reset-card-layout", "overview", t("cmd.resetCardLayout"), "", true)] : [];
  if (name === "card") {
    const area = findArea(ctx.area);
    const n = t(`area.${area.id}`);
    const headline = ctx.url
      ? [item("open-link", "link", t("cmd.openLink"), "", true), item("copy-link", "address", t("cmd.copyLink"), "", true), item("copy-headline", "copy", t("cmd.copyHeadline"), "Ctrl+C", true)]
      : [];
    return [
      ...headline,
      ...(area.id === "date" ? [] : [item(`refresh:${area.id}`, "refresh", t("cmd.refreshArea", { n }), "", true, true)]),
      item(`popout:${area.id}`, "popout", t("cmd.popout", { n }), "", true, area.id === "date"),
      ctx.focus ? item("show-all", "overview", t("cmd.showAll"), "", true) : item(`focus:${area.id}`, "eye", t("cmd.focus", { n }), "", true),
      item(`hide:${area.id}`, "hide", t("cmd.hideArea", { n }), "", true),
      ...(area.kind === "news" ? [item("choose-sites", "sites", t("cmd.chooseSites"), "", true, true)] : []),
      item("choose-areas", "area", t("cmd.chooseAreas"), "", true, area.kind !== "news"),
      ...layout,
      item("settings", "settings", t("cmd.settings"), "Ctrl+,", true, true),
    ];
  }
  const windows = [];
  if (ctx.canAddWindow) windows.push(item("new-window", "window", t("cmd.newWindow"), "", true, true));
  if (ctx.canRemoveWindow) windows.push(item("remove-window", "hide", t("cmd.removeWindow"), "", true, !windows.length));
  if (ctx.canCloseOtherWindows) windows.push(item("close-other-windows", "close", t("cmd.closeOtherWindows"), "", true, !windows.length));
  return [
    item("refresh", "refresh", t("cmd.refresh"), "F5", true),
    ...(ctx.focus ? [item("show-all", "overview", t("cmd.showAll"), "", true)] : []),
    item("undo", "undo", t("cmd.undo"), "Ctrl+Z", ctx.canUndo, true),
    item("redo", "redo", t("cmd.redo"), "Ctrl+Y", ctx.canRedo),
    item("download", "save", t("cmd.download"), "Ctrl+S", true, true),
    item("print", "print", t("cmd.print"), "Ctrl+P", true),
    item("choose-areas", "area", t("cmd.chooseAreas"), "", true, true),
    item("choose-sites", "sites", t("cmd.chooseSites"), "", true),
    ...layout,
    ...windows,
    item("choose-wallpaper", "image", t("cmd.chooseWallpaper"), "", true, true),
    ...(ctx.wallpaper ? [item("clear-wallpaper", "trash", t("cmd.clearWallpaper"), "", true)] : []),
    item("settings", "settings", t("cmd.settings"), "Ctrl+,", true, true),
    item("about", "about", t("cmd.about"), "", true),
    item("exit", "exit", t("cmd.exit"), "", true, true),
  ];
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
  if ((entries || []).length > 16) menu.classList.add("is-wide");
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
