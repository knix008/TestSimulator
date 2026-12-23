import { APP_INFO } from "../core/app-info.js";
import { errorCopyText } from "../core/errors.js";
import { FONT_FLAGS, FONT_SURFACE_ROLES, FONT_SURFACES, applyFontRoles, fontFace, panelFontSurface, fontRoleStyle, normalizeFonts, surfaceFonts } from "../core/fonts.js";
import { MARGINS, PAGE_NUMBER_SPOTS, PAPERS, PRINT_COUNTS, SCALES, pageHtml, paperSize } from "../core/print-model.js";
import { PRINT_CSS } from "../core/print-style.js";
import { CUSTOM_THEME_ID, DARK_THEMES, LIGHT_THEMES, applyThemeVars, sanitizeCustomTheme, themeColors, themeVars } from "../core/themes.js";
import { DEFAULT_SETTINGS, ORDERS, PER_SITE, REFRESH_MINUTES } from "../core/settings.js";
import { CITIES } from "../today/info.js";
import { AREAS, NEWS_GROUPS, SITES } from "../today/sites.js";
import { esc } from "./html.js";
import { icon } from "./icons.js";
import { keepsOneWindow, placeBeside, popupKey } from "./menu-layout.js";
import { layoutTabScroller } from "./tab-scroller.js";

const ROW = "display:flex;align-items:center;gap:8px;height:32px;white-space:nowrap;overflow:hidden;flex:0 0 auto";
export const THEME_GRID_HEIGHT = 252;
const SETTINGS_ROW_GAP = 10;
/** The site table: its line of area names, and one line for each site. */
const SITE_HEAD = 26;
const SITE_LINE = 25;
/** An explanation of up to two lines, with the two "all" buttons beside it. */
const HINT_HEIGHT = 40;

/** Settings is never a sliver and never taller than a small laptop screen. */
export const SETTINGS_MIN_HEIGHT = 300;
export const SETTINGS_MAX_HEIGHT = 720;
export const SETTINGS_MIN_WIDTH = 860;
export const SETTINGS_MAX_WIDTH = 1200;

const TAB_PAD = 24;
const TAB_ICON = 15;
const TAB_ICON_GAP = 6;
const TAB_SPACING = 4;
const STRIP_PADDING = 24;
/** Korean, Japanese and Chinese letters take a full em; latin ones about half. */
const WIDE_LETTER = /[\u1100-\u11FF\u2E80-\uA4CF\uAC00-\uD7FF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60]/;

export function tabLabelWidth(label) {
  let width = 0;
  for (const letter of String(label || "")) {
    if (letter === " ") width += 4;
    else width += WIDE_LETTER.test(letter) ? 14 : 8;
  }
  return Math.ceil(width);
}

/**
 * Every settings tab is shown at once, in either language, so the window is
 * made wide enough for all of them rather than hiding some behind arrows.
 */
export function settingsWidth(labels) {
  const tabs = labels || [];
  const strip =
    tabs.reduce((sum, label) => sum + TAB_PAD + TAB_ICON + TAB_ICON_GAP + tabLabelWidth(label), 0) +
    Math.max(0, tabs.length - 1) * TAB_SPACING +
    STRIP_PADDING;
  return Math.max(SETTINGS_MIN_WIDTH, Math.min(SETTINGS_MAX_WIDTH, Math.ceil(strip)));
}

export function buildSettingsSpec(model) {
  const t = model.t;
  const values = model.values;
  const tabs = [
    { id: "general", icon: "general", label: t("tab.general"), rows: generalRows(model) },
    { id: "areas", icon: "area", label: t("tab.areas"), rows: areaRows(model) },
    { id: "sites", icon: "sites", label: t("tab.sites"), rows: siteRows(model) },
    { id: "appearance", icon: "palette", label: t("tab.appearance"), rows: appearanceRows(model) },
    { id: "wallpaper", icon: "image", label: t("tab.wallpaperFont"), rows: [...wallpaperRows(model), ...fontRows(model)] },
  ];
  return {
    type: "settings",
    icon: "settings",
    title: t("popup.settings"),
    width: settingsWidth(tabs.map((tab) => tab.label)),
    height: SETTINGS_MIN_HEIGHT,
    resizable: false,
    scroll: "none",
    allTabs: true,
    activeTab: model.activeTab || "general",
    language: model.language || "ko",
    tabs,
    closeLabel: t("tip.close"),
    buttons: [
      { id: "reset", action: "reset", icon: "refresh", label: t("btn.reset"), title: t("tip.reset"), align: "start" },
      { id: "ok", action: "ok", icon: "check", label: t("btn.ok") },
      { id: "cancel", action: "cancel", icon: "close", label: t("btn.cancel") },
    ],
    values,
  };
}

export function buildAboutSpec(t) {
  return {
    type: "about",
    icon: "about",
    title: t("popup.about"),
    width: 560,
    height: 380,
    resizable: false,
    scroll: "none",
    rows: [
      { kind: "about", id: "intro", name: APP_INFO.name, version: `V${APP_INFO.version}`, description: t("about.description"), icon: "../assets/icon.png" },
      { kind: "static", id: "version", label: t("about.version"), value: APP_INFO.version },
      { kind: "static", id: "build", label: t("about.buildNumber"), value: APP_INFO.buildNumber },
      { kind: "static", id: "date", label: t("about.buildDate"), value: APP_INFO.buildDate },
      { kind: "static", id: "author", label: t("about.author"), value: APP_INFO.author },
    ],
    buttons: [{ id: "close", action: "close", icon: "close", label: t("btn.close") }],
  };
}

export const ERROR_DETAIL_LINES = 3;
export const ERROR_TEXT_HEIGHT = 116;

export function buildErrorSpec(info, t) {
  const lines = String(info.details || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line, index) => index > 0 || line !== `${info.code}: ${info.message}`);
  const rows = [{ kind: "static", id: "summary", label: info.code, value: info.message, tone: "danger" }];
  if (info.time) rows.push({ kind: "static", id: "time", label: t("error.time"), value: info.time });
  if (info.operation) rows.push({ kind: "static", id: "operation", label: t("error.operation"), value: info.operation });
  if (info.app) rows.push({ kind: "static", id: "app", label: t("error.app"), value: info.app });
  if (info.environment) rows.push({ kind: "static", id: "environment", label: t("error.environment"), value: info.environment });
  lines.slice(0, ERROR_DETAIL_LINES).forEach((line, index) => {
    rows.push({ kind: "static", id: `detail-${index}`, label: `${t("error.detail")} ${index + 1}`, value: line });
  });
  if (lines.length > ERROR_DETAIL_LINES) rows.push({ kind: "static", id: "more", label: t("error.more"), value: t("error.moreCount", { n: lines.length - ERROR_DETAIL_LINES }) });
  const copyText = errorCopyText(info, {
    time: t("error.time"),
    operation: t("error.operation"),
    app: t("error.app"),
    environment: t("error.environment"),
  });
  rows.push({ kind: "input", id: "full", label: t("error.copyHint"), value: copyText, multiline: true });
  return {
    type: "error",
    icon: "warning",
    title: t("popup.error"),
    width: 680,
    height: 520,
    resizable: false,
    scroll: "none",
    copyText,
    rows,
    buttons: [
      { id: "copy", action: "copy", icon: "copy", label: t("btn.copy") },
      { id: "close", action: "close", icon: "close", label: t("btn.close") },
    ],
  };
}

/** Asked before every other window goes away, leaving the one that asked. */
export function buildCloseOtherWindowsSpec(t) {
  return {
    type: "close-other-windows",
    icon: "close",
    title: t("cmd.closeOtherWindows"),
    width: 480,
    height: 200,
    resizable: false,
    scroll: "none",
    rows: [{ kind: "static", id: "message", label: t("msg.closeOtherWindows"), value: "" }],
    buttons: [
      { id: "ok", action: "ok", icon: "trash", label: t("btn.ok") },
      { id: "cancel", action: "cancel", icon: "close", label: t("btn.cancel") },
    ],
  };
}

/** Asked before an extra window goes away for good, taking its chosen areas with it. */
export function buildRemoveWindowSpec(t) {
  return {
    type: "remove-window",
    icon: "trash",
    title: t("cmd.removeWindow"),
    width: 480,
    height: 200,
    resizable: false,
    scroll: "none",
    rows: [{ kind: "static", id: "message", label: t("msg.removeWindow"), value: "" }],
    buttons: [
      { id: "ok", action: "ok", icon: "trash", label: t("btn.ok") },
      { id: "cancel", action: "cancel", icon: "close", label: t("btn.cancel") },
    ],
  };
}

/** Asked before a dropped picture replaces the background, which has no undo. */
export function buildWallpaperDropSpec(fileLabel, t) {
  return {
    type: "wallpaper-drop",
    icon: "image",
    title: t("popup.wallpaperDrop"),
    width: 520,
    height: 240,
    resizable: false,
    scroll: "none",
    rows: [
      { kind: "note", id: "message", text: t("wallpaperDrop.message") },
      { kind: "note", id: "file", text: fileLabel || "" },
    ],
    buttons: [
      { id: "ok", action: "ok", icon: "image", label: t("btn.useImage") },
      { id: "cancel", action: "cancel", icon: "close", label: t("btn.cancel") },
    ],
  };
}

/**
 * The print window shows what will come out and everything that decides it, side by side.
 * Pressing print sends the sheet straight to the printer; there is no second window.
 */
export function buildPrintSpec(t, draft, model) {
  const setup = model.pageSetup;
  const onOff = [
    { value: "on", label: t("print.headerOn") },
    { value: "off", label: t("print.headerOff") },
  ];
  return {
    type: "print",
    icon: "print",
    title: t("popup.print"),
    width: 980,
    height: 780,
    resizable: false,
    scroll: "none",
    pages: model.pages,
    pageSetup: setup,
    html: model.html,
    labels: { prev: t("print.pagePrev"), next: t("print.pageNext") },
    rows: [
      { kind: "static", id: "whatHead", label: t("print.what"), value: "" },
      { kind: "check-grid", id: "sections", columns: 4, small: true, options: draft.areas.map((area) => ({ id: `section-${area}`, label: t(`area.${area}`), checked: draft.sections.includes(area) })) },
      { kind: "select", id: "count", setup: true, label: t("print.count"), value: String(draft.count), options: PRINT_COUNTS.map((value) => ({ value: String(value), label: value ? t("field.perSiteValue", { n: value }) : t("print.countAll") })) },
      { kind: "static", id: "paperHead", label: t("print.paperHead"), value: "" },
      { kind: "select", id: "paper", setup: true, label: t("print.paper"), value: setup.paper, options: PAPERS.map((value) => ({ value, label: value })) },
      {
        kind: "select",
        id: "orientation",
        setup: true,
        label: t("print.orientation"),
        value: setup.orientation,
        options: [
          { value: "portrait", label: t("print.portrait") },
          { value: "landscape", label: t("print.landscape") },
        ],
      },
      { kind: "select", id: "margin", setup: true, label: t("print.margin"), value: String(setup.margin), options: MARGINS.map((value) => ({ value: String(value), label: `${value} mm` })) },
      { kind: "select", id: "scale", setup: true, label: t("print.scale"), value: String(setup.scale), options: SCALES.map((value) => ({ value: String(value), label: `${value} %` })) },
      { kind: "select", id: "header", setup: true, label: t("print.header"), value: setup.header ? "on" : "off", options: onOff },
      { kind: "select", id: "pageNumber", setup: true, label: t("print.pageNumber"), value: setup.pageNumber ? "on" : "off", options: onOff },
      {
        kind: "select",
        id: "pageNumberAt",
        setup: true,
        label: t("print.pageNumberAt"),
        value: setup.pageNumberAt,
        options: PAGE_NUMBER_SPOTS.map((value) => ({ value, label: t(`print.at${value[0].toUpperCase()}${value.slice(1)}`) })),
      },
    ],
    buttons: [
      { id: "print", action: "print", icon: "print", label: t("btn.printNow") },
      { id: "cancel", action: "cancel", icon: "close", label: t("btn.cancel") },
    ],
  };
}

/** Page settings on the left, the sheet on the right, and only previous and next below it. */
function previewPanel(spec) {
  const labels = spec.labels || {};
  const rows = (spec.rows || []).map((row) => renderRow(row)).join("");
  const nav = (action, label, iconName, after) =>
    `<button type="button" class="popup-btn nav-btn" data-action="${action}" data-gui="popup-button" title="${esc(label)}" style="display:inline-flex;align-items:center;gap:6px;white-space:nowrap">${after ? "" : icon(iconName)}<span class="menu-label">${esc(label)}</span>${after ? icon(iconName) : ""}</button>`;
  return `<div class="popup-panel preview-panel" data-panel="main" style="display:flex;flex-direction:row;gap:16px;overflow:hidden;height:100%;flex:1 1 auto"><div class="preview-setup" data-gui="print-setup">${rows}</div><div class="preview-side"><div class="preview-stage" data-preview-stage><div class="preview-paper" data-preview-paper><div class="preview-page" data-preview-page><style>${PRINT_CSS}</style><div class="print-doc preview-sheet" data-preview-sheet></div></div></div></div><div class="preview-nav">${nav("page-prev", labels.prev || "", "pagePrev", false)}<span class="preview-count" data-preview-count></span>${nav("page-next", labels.next || "", "pageNext", true)}</div></div></div>`;
}

/** Millimetres to CSS pixels, the measure the printed page is laid out in. */
const PX_PER_MM = 96 / 25.4;

/**
 * The sheet is as large as the stage allows while keeping the paper's proportions. The page
 * inside is laid out at its real size and scaled down, so the preview shows the same line
 * breaks and the same amount on each page as the paper will.
 */
function fitPaper(el, paper, size, attempt = 0) {
  const stage = el.querySelector("[data-preview-stage]");
  const page = el.querySelector("[data-preview-page]");
  if (!stage || !page) return;
  const box = stage.getBoundingClientRect();
  const room = { width: box.width - 16, height: box.height - 16 };
  if (!(room.width > 0) || !(room.height > 0)) {
    // Not on screen yet (a native popup paints before it is attached): try again shortly.
    if (attempt < 20 && typeof requestAnimationFrame === "function") requestAnimationFrame(() => fitPaper(el, paper, size, attempt + 1));
    return;
  }
  const ratio = size.width / size.height;
  let width = room.height * ratio;
  let height = room.height;
  if (width > room.width) {
    width = room.width;
    height = room.width / ratio;
  }
  paper.style.width = `${Math.round(width)}px`;
  paper.style.height = `${Math.round(height)}px`;
  page.style.transform = `scale(${(width / (size.width * PX_PER_MM)).toFixed(4)})`;
}

/** Shows one page and keeps the counter and the two buttons honest. */
export function paintPreviewPage(el, spec, at) {
  const sheet = el?.querySelector("[data-preview-sheet]");
  if (!sheet) return;
  const pages = Array.isArray(spec?.pages) ? spec.pages : [];
  const count = Math.max(1, pages.length);
  const page = Math.min(Math.max(0, Number(at) || 0), count - 1);
  const setup = spec.pageSetup || {};
  spec.pageAt = page;
  sheet.innerHTML = pages[page] ? pageHtml(pages[page], setup, page, count) : "";
  sheet.dataset.page = String(page + 1);
  const paper = el.querySelector("[data-preview-paper]");
  const frame = el.querySelector("[data-preview-page]");
  if (paper && frame) {
    const size = paperSize(setup);
    paper.dataset.orientation = setup.orientation || "portrait";
    paper.style.aspectRatio = `${size.width} / ${size.height}`;
    // The page is drawn at its real size: margins in millimetres, text at the chosen scale.
    frame.style.width = `${Math.round(size.width * PX_PER_MM)}px`;
    frame.style.height = `${Math.round(size.height * PX_PER_MM)}px`;
    sheet.style.padding = `${Math.round((Number(setup.margin) || 15) * PX_PER_MM)}px`;
    sheet.style.fontSize = `${(13 * (Number(setup.scale) || 100)) / 100}px`;
    fitPaper(el, paper, size);
  }
  const counter = el.querySelector("[data-preview-count]");
  if (counter) counter.textContent = `${page + 1} / ${count}`;
  const prev = el.querySelector('[data-action="page-prev"]');
  const next = el.querySelector('[data-action="page-next"]');
  if (prev) prev.disabled = page === 0;
  if (next) next.disabled = page >= count - 1;
}

/** An area's own window, beside the main one: as wide as a card is comfortable to read. */
export const PANEL_SIZE = { width: 460, height: 640 };

export function buildPanelSpec({ panel, markup, note = "", transparency = 0, backgroundImage = "", backgroundOpacity = 40, t }) {
  const body = PANEL_SIZE.height - 44 - 48 - 16 - 2;
  return {
    type: "panel",
    panel,
    icon: AREAS.find((area) => area.id === panel)?.icon || "date",
    title: t(`area.${panel}`),
    note,
    transparency: Math.max(0, Math.min(100, Math.round(Number(transparency) || 0))),
    backgroundImage: typeof backgroundImage === "string" ? backgroundImage : "",
    backgroundOpacity: Math.max(0, Math.min(100, Math.round(Number(backgroundOpacity) || 0))),
    ...PANEL_SIZE,
    markup,
    fitHeight: body,
    buttons: [
      ...(panel === "date" ? [] : [{ id: "refresh", action: "refresh-area", icon: "refresh", label: t("tip.refreshCard"), align: "start" }]),
      { id: "close", action: "close", icon: "close", label: t("btn.close") },
    ],
  };
}

export function paintWallpaper(layer, image, opacity) {
  if (!layer) return;
  const picture = typeof image === "string" ? image : "";
  const value = Math.max(0, Math.min(100, Number(opacity) || 0));
  layer.style.backgroundImage = picture ? `url("${picture}")` : "none";
  layer.style.opacity = picture ? String(value / 100) : "0";
  layer.dataset.image = picture ? "yes" : "no";
}

/**
 * A scrolling row list loses its scrollbar's width, while the column titles
 * above it do not. Measuring once lets both reserve the same gutter, so the
 * columns stay lined up. Platforms differ, and an overlay scrollbar is 0.
 */
let measuredScrollbar = null;
export function scrollbarWidth() {
  if (measuredScrollbar !== null) return measuredScrollbar;
  try {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;top:-9999px;width:100px;height:100px;overflow-y:scroll;scrollbar-width:thin";
    document.body.appendChild(probe);
    measuredScrollbar = probe.offsetWidth - probe.clientWidth;
    probe.remove();
  } catch {
    measuredScrollbar = 0;
  }
  return measuredScrollbar;
}
export function buildPopupElement(spec) {
  const el = document.createElement("section");
  el.className = "popup";
  el.dataset.popup = spec.type;
  if (spec.panel) el.dataset.panelKind = spec.panel;
  el.dataset.gui = "popup";
  el.dataset.scroll = "none";
  el.dataset.independent = "true";
  el.dataset.columns = "1";
  el.tabIndex = -1;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.style.width = `${spec.width}px`;
  el.style.height = `${spec.height}px`;
  el.style.overflow = "hidden";
  el.style.resize = "none";
  el.style.position = "fixed";
  el.style.boxSizing = "border-box";
  el.style.setProperty("--scrollbar", `${scrollbarWidth()}px`);
  el._html = spec.html || "";
  el.dataset.printHtml = spec.html || "";
  const tabs = spec.tabs || [];
  const panels = tabs.length
    ? tabs
        .map(
          (tab) =>
            `<div class="popup-panel" data-panel="${esc(tab.id)}" ${tab.id === (spec.activeTab || tabs[0].id) ? "" : "hidden"} style="overflow:hidden;display:${tab.id === (spec.activeTab || tabs[0].id) ? "flex" : "none"};flex-direction:column">${tab.rows.map((row) => renderRow(row)).join("")}</div>`,
        )
        .join("")
    : spec.type === "print"
      ? previewPanel(spec)
      : `<div class="popup-panel" data-panel="main" style="overflow:hidden;display:flex;flex-direction:column">${panelBlock(spec)}${(spec.rows || []).map((row) => renderRow(row)).join("")}</div>`;
  const tabBar = tabs.length
    ? `<div class="popup-tabs" data-gui="popup-tabs" style="display:flex;height:36px;overflow:hidden;flex:0 0 auto"><div class="popup-tabstrip" style="display:flex;overflow:hidden;flex:1;min-width:0"></div><button type="button" data-action="tab-prev" data-gui="tab-nav" title="&lt;">&lt;</button><button type="button" data-action="tab-next" data-gui="tab-nav" title="&gt;">&gt;</button></div>`
    : "";
  const closeLabel = spec.closeLabel || "Close";
  const titleIcon = ["about", "panel"].includes(spec.type) ? icon(spec.icon, { colorful: true }) : icon(spec.icon || "info");
  const hasOk = (spec.buttons || []).some((button) => button.action === "ok");
  el.innerHTML = `${spec.type === "panel" ? `<div class="wallpaper" data-gui="wallpaper"></div>` : ""}<header class="popup-head" style="height:44px;display:flex;align-items:center;gap:8px;overflow:hidden;flex:0 0 auto;white-space:nowrap"><span class="popup-icon">${titleIcon}</span><span class="popup-title">${esc(spec.title || "")}</span>${spec.note != null ? `<span class="card-note" data-gui="card-note">${esc(spec.note)}</span>` : ""}<button type="button" class="icon-btn win-btn win-close popup-x" data-action="close" data-gui="popup-close" title="${esc(closeLabel)}" aria-label="${esc(closeLabel)}">${icon("windowClose")}</button></header>${tabBar}<div class="popup-body" style="overflow:hidden;flex:1 1 auto;min-height:0">${panels}</div><footer class="popup-foot" style="height:48px;display:flex;align-items:center;justify-content:flex-end;gap:8px;overflow:hidden;flex:0 0 auto">${(spec.buttons || [])
    .map(
      (button, index) =>
        `<button type="button" class="popup-btn${button.action === "ok" || (!hasOk && index === (spec.buttons[0].align === "start" ? 1 : 0)) ? " primary" : ""}" data-action="${esc(button.action)}" data-gui="popup-button" title="${esc(button.title || button.label)}" style="white-space:nowrap;display:inline-flex;align-items:center;gap:6px;${button.align === "start" ? "margin-right:auto;" : ""}">${icon(button.icon || "dot")}<span class="menu-label">${esc(button.label)}</span></button>`,
    )
    .join("")}</footer>`;
  if (spec.type === "panel") paintWallpaper(el.querySelector("[data-gui='wallpaper']"), spec.backgroundImage, spec.backgroundOpacity);
  for (const row of rowsOf(spec)) {
    if (row.kind !== "input" || !/^[\w-]+$/.test(row.id)) continue;
    const input = el.querySelector(`[data-field="${row.id}"]`);
    if (input) input.value = row.value == null ? "" : String(row.value);
  }
  return el;
}

function themeDraft(el) {
  return {
    theme: el.querySelector('[data-field="theme"]')?.value || "",
    transparency: el.querySelector('[data-field="transparency"]')?.value,
    customTheme: sanitizeCustomTheme({
      mode: el.querySelector('[data-field="customMode"]')?.value,
      bg: el.querySelector('[data-field="customBg"]')?.value,
      text: el.querySelector('[data-field="customText"]')?.value,
      accent: el.querySelector('[data-field="customAccent"]')?.value,
    }),
  };
}

function showThemeGroup(el, mode) {
  el.querySelectorAll("[data-theme-group]").forEach((group) => {
    const on = group.dataset.themeGroup === mode;
    group.hidden = !on;
    group.style.display = on ? (mode === CUSTOM_THEME_ID ? "flex" : "grid") : "none";
  });
  el.querySelectorAll("[data-theme-mode]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.themeMode === mode)));
}

function markTheme(el, id) {
  const field = el.querySelector('[data-field="theme"]');
  if (field) field.value = id;
  el.querySelectorAll(".swatch[data-theme-id]").forEach((swatch) => swatch.setAttribute("aria-pressed", String(swatch.dataset.themeId === id)));
}

function paintCustomChip(el) {
  const draft = themeDraft(el).customTheme;
  const chip = el.querySelector('.swatch[data-theme-id="custom"] .chip');
  if (!chip) return;
  chip.style.background = `linear-gradient(160deg, ${draft.bg}, ${draft.bg})`;
  chip.style.color = draft.text;
  const dot = chip.querySelector("i");
  if (dot) dot.style.background = draft.accent;
}

function panelBlock(spec) {
  if (!spec.markup) return "";
  const height = Math.max(0, Number(spec.fitHeight) || 0);
  // Each piece of this window uses the font chosen for it, not the main window's font.
  const roles = surfaceFonts(spec.fonts, panelFontSurface(spec.panel));
  const face = fontFace(spec);
  const fontStyle = roles ? `${esc(fontRoleStyle(roles))};` : `font-family:${esc(face.family)};--font-decoration:${esc(face.decoration)};`;
  const font = roles ? "" : `data-font-scope="figures" data-font-bold="${face.bold}" data-font-italic="${face.italic}"`;
  return `<div class="panel-fit" data-gui="panel" data-panel-kind="${esc(spec.panel || "")}" ${font} data-fit-height="${height}" style="${fontStyle}height:${height}px;overflow:hidden;display:flex;flex-direction:column;min-height:0">${spec.markup}</div>`;
}

function rowsOf(spec) {
  const rows = [...(spec.rows || [])];
  for (const tab of spec.tabs || []) rows.push(...(tab.rows || []));
  return rows;
}

export function wirePopup(el, spec, handlers = {}) {
  const finish = (result) => handlers.result?.(result);
  if (spec.type === "print") {
    el._html = spec.html || "";
    el.dataset.printHtml = spec.html || "";
    paintPreviewPage(el, spec, 0);
  }
  let tabStart = 0;
  const renderTabs = () => {
    const strip = el.querySelector(".popup-tabstrip");
    if (!strip || !spec.tabs) return;
    // Settings is sized to hold every tab, so it never hides one behind an arrow.
    const layout = spec.allTabs
      ? { start: 0, visible: spec.tabs.length, showPrev: false, showNext: false }
      : layoutTabScroller(tabStart, spec.tabs.length, Math.max(132, (spec.width || 640) - 120), 132);
    tabStart = layout.start;
    strip.innerHTML = "";
    spec.tabs.slice(layout.start, layout.start + layout.visible).forEach((tab) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "popup-tab";
      button.dataset.tab = tab.id;
      button.dataset.gui = "popup-tab";
      button.title = tab.label;
      button.style.whiteSpace = "nowrap";
      button.style.height = "32px";
      button.style.display = "inline-flex";
      button.style.alignItems = "center";
      button.style.gap = "6px";
      button.innerHTML = `${tab.icon ? icon(tab.icon) : ""}<span>${esc(tab.label)}</span>`;
      if (tab.id === activeTab()) button.classList.add("is-active");
      button.addEventListener("click", () => activate(tab.id));
      strip.appendChild(button);
    });
    const prev = el.querySelector('[data-action="tab-prev"]');
    const next = el.querySelector('[data-action="tab-next"]');
    for (const [button, on] of [[prev, layout.showPrev], [next, layout.showNext]]) {
      if (!button) continue;
      button.disabled = !on;
      button.hidden = Boolean(spec.allTabs);
      button.style.display = spec.allTabs ? "none" : "";
    }
    el.dataset.tabStart = String(layout.start);
  };
  const activeTab = () => el.querySelector(".popup-panel:not([hidden])")?.dataset.panel || spec.activeTab;
  /**
   * One size for every page. The tallest page decides it, so switching tabs
   * never resizes the window and no page ever needs to scroll.
   */
  const fitHeight = () => {
    if (spec.type !== "settings") return;
    const used = tallestPanelHeight(el);
    const height = Math.max(SETTINGS_MIN_HEIGHT, Math.min(SETTINGS_MAX_HEIGHT, used));
    if (parseInt(el.style.height, 10) === height) return;
    el.style.height = `${height}px`;
    handlers.resized?.({ width: parseInt(el.style.width, 10) || spec.width, height });
  };
  el._fitHeight = fitHeight;
  const activate = (id) => {
    el.querySelectorAll(".popup-panel").forEach((panel) => {
      const on = panel.dataset.panel === id;
      panel.hidden = !on;
      panel.style.display = on ? "flex" : "none";
    });
    el.querySelectorAll(".popup-tab").forEach((button) => button.classList.toggle("is-active", button.dataset.tab === id));
    fitHeight();
  };
  renderTabs();
  fitHeight();
  const previewTheme = () => {
    const draft = themeDraft(el);
    handlers.localTheme?.(draft);
    void handlers.immediate?.({ type: "theme-preview", ...draft, popupId: spec.popupId });
  };
  // Settings take effect as they are changed; how the window is closed decides
  // whether they stay.
  let settingsPreviewTimer = null;
  const previewSettings = () => {
    if (spec.type !== "settings") return;
    commitFontRole(el);
    paintFontPreview(el);
    clearTimeout(settingsPreviewTimer);
    settingsPreviewTimer = setTimeout(() => {
      if (!el.isConnected) return;
      void handlers.immediate?.({ type: "settings-preview", values: collectValues(el), popupId: spec.popupId });
    }, 40);
  };
  if (spec.type === "settings") {
    const surfaceSelect = el.querySelector('[data-field="fontSurface"]');
    const roleSelect = el.querySelector('[data-field="fontRole"]');
    if (surfaceSelect) surfaceSelect.dataset.editing = surfaceSelect.value || "news";
    if (roleSelect) roleSelect.dataset.editing = roleSelect.value || "name";
    el.addEventListener("change", (event) => {
      const field = event.target?.dataset?.field;
      if (field === "fontSurface" || field === "fontRole") {
        const surface = el.querySelector('[data-field="fontSurface"]');
        const role = el.querySelector('[data-field="fontRole"]');
        const previousSurface = surface?.dataset.editing || "news";
        const previousRole = role?.dataset.editing || "name";
        const fonts = fontDraft(el);
        if (!fonts[previousSurface] || typeof fonts[previousSurface] !== "object") fonts[previousSurface] = {};
        fonts[previousSurface][previousRole] = readFontControls(el);
        storeFontDraft(el, fonts);
        showFontTarget(el, surface?.value || previousSurface, role?.value || previousRole);
      }
      previewSettings();
    });
    el.addEventListener("input", previewSettings);
    // The buttons act on pointerup, and a click does not always follow one.
    for (const type of ["pointerup", "click"]) {
      el.addEventListener(type, (event) => {
        if (event.target.closest?.("[data-choice], .swatch, [data-step], [data-toggle-line], [data-action='reset']")) setTimeout(previewSettings, 0);
      });
    }
  }
  const setSteppedNumber = (input, value) => {
    const min = input.min === "" ? -Infinity : Number(input.min);
    const max = input.max === "" ? Infinity : Number(input.max);
    input.value = String(Math.max(min, Math.min(max, Math.round(Number(value) || 0))));
  };
  const setRange = (field, value) => {
    const input = el.querySelector(`[data-field="${field}"]`);
    if (!input) return;
    input.value = String(Math.max(0, Math.min(100, Math.round(Number(value) || 0))));
    const out = el.querySelector(`[data-out="${field}"]`);
    if (out) out.textContent = `${input.value}%`;
    if (field === "transparency") previewTheme();
    if (field === "backgroundOpacity") {
      void handlers.immediate?.({ type: "wallpaper-opacity", value: Number(input.value), popupId: spec.popupId });
    }
  };
  let suppressClick = false;
  const onPopupPointer = (event) => {
    // Inside an area's own window: a headline, or one site picked from the row above them.
    const opened = event.target.closest("[data-url]");
    if (opened) {
      opened.classList.add("is-read");
      void handlers.immediate?.({ type: "open-link", url: opened.dataset.url, popupId: spec.popupId });
      return;
    }
    const chip = event.target.closest("[data-gui='site-chip']");
    if (chip) {
      void handlers.immediate?.({ type: "filter", area: chip.dataset.area, site: chip.dataset.site, popupId: spec.popupId });
      return;
    }
    const group = event.target.closest("[data-show-group]");
    if (group) {
      el.querySelectorAll("[data-show-group]").forEach((button) => button.setAttribute("aria-pressed", String(button === group)));
      el.querySelectorAll("[data-site-group]").forEach((table) => {
        table.hidden = table.dataset.siteGroup !== group.dataset.showGroup;
      });
      return;
    }
    const line = event.target.closest("[data-toggle-line]");
    if (line) {
      toggleLine(el, line.dataset.toggleLine);
      return;
    }
    const turn = event.target.closest('[data-action="page-prev"], [data-action="page-next"]');
    if (turn) {
      if (!turn.disabled) paintPreviewPage(el, spec, (Number(spec.pageAt) || 0) + (turn.dataset.action === "page-next" ? 1 : -1));
      return;
    }
    const choiceButton = event.target.closest("[data-choice]");
    if (choiceButton) {
      const name = choiceButton.dataset.choice;
      const field = el.querySelector(`[data-field="${name}"]`);
      if (field) field.value = choiceButton.dataset.value;
      el.querySelectorAll(`[data-choice="${name}"]`).forEach((button) =>
        button.setAttribute("aria-pressed", String(button === choiceButton)),
      );
      return;
    }
    const modeButton = event.target.closest("[data-theme-mode]");
    if (modeButton) {
      showThemeGroup(el, modeButton.dataset.themeMode);
      fitHeight();
      return;
    }
    const swatchButton = event.target.closest(".swatch[data-theme-id]");
    if (swatchButton) {
      markTheme(el, swatchButton.dataset.themeId);
      previewTheme();
      return;
    }
    const step = event.target.closest("[data-step]");
    if (step) {
      const field = step.dataset.target;
      const input = el.querySelector(`[data-field="${field}"]`);
      const next = Number(input?.value || 0) + Number(step.dataset.step);
      if (input?.type === "number") setSteppedNumber(input, next);
      else setRange(field, next);
      return;
    }
    const button = event.target.closest("[data-action]");
    if (!button || button.disabled) return;
    const action = button.dataset.action;
    if (action === "tab-prev") {
      tabStart -= 1;
      renderTabs();
      return;
    }
    if (action === "tab-next") {
      tabStart += 1;
      renderTabs();
      return;
    }
    if (action === "reset") {
      resetSettingsForm(el);
      previewTheme();
      void handlers.immediate?.({
        type: "wallpaper-preview",
        image: "",
        opacity: DEFAULT_SETTINGS.backgroundOpacity,
        popupId: spec.popupId,
      });
      return;
    }
    if (action === "refresh-area") {
      void handlers.immediate?.({ type: "refresh-area", area: spec.panel, popupId: spec.popupId });
      return;
    }
    if (action === "pick-wallpaper" || action === "clear-wallpaper") {
      void handlers.immediate?.({ type: action, popupId: spec.popupId });
      return;
    }
    if (action === "copy") {
      const text = spec.copyText || el.querySelector('[data-field="full"]')?.value || "";
      void handlers.copy?.(text);
      return;
    }
    if (action === "print") {
      finish({
        action: "print",
        html: el.dataset.printHtml || el._html || "",
        pageSetup: setupValues(el),
      });
      return;
    }
    // The close button of Settings keeps the changes, as OK does.
    if (action === "ok" || (action === "close" && spec.type === "settings")) {
      finish({ action, values: collectValues(el) });
      return;
    }
    finish({ action });
  };
  el.addEventListener("pointerup", (event) => {
    if (event.button != null && event.button !== 0) return;
    const hit = event.target?.closest?.("button, [data-action], [data-step], .swatch");
    if (!hit || !el.contains(hit)) return;
    suppressClick = true;
    onPopupPointer(event);
    setTimeout(() => {
      suppressClick = false;
    }, 50);
  });
  el.addEventListener("click", (event) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    onPopupPointer(event);
  });
  const customEdited = (field) => {
    const out = el.querySelector(`[data-out="${field}"]`);
    const input = el.querySelector(`[data-field="${field}"]`);
    if (out && input) out.textContent = input.value;
    paintCustomChip(el);
    markTheme(el, CUSTOM_THEME_ID);
    previewTheme();
  };
  el.addEventListener("change", (event) => {
    const field = event.target.dataset?.field;
    if (spec.type === "print") {
      void handlers.immediate?.({ type: "print-setup", popupId: spec.popupId, values: printValues(el) });
      return;
    }
    if (field === "customMode") customEdited(field);
    if (event.target.dataset?.setup) {
      void handlers.immediate?.({ type: "page-setup", popupId: spec.popupId, values: setupValues(el) });
    }
  });
  el.addEventListener("input", (event) => {
    const field = event.target.dataset?.field;
    if (field === "transparency" || field === "backgroundOpacity") {
      setRange(field, event.target.value);
      return;
    }
    if (field === "customBg" || field === "customText" || field === "customAccent") customEdited(field);
  });
  el.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      finish({ action: spec.type === "settings" ? "cancel" : "close" });
      return;
    }
  });
  // A picture that does not load leaves its frame empty.
  el.addEventListener("error", (event) => event.target?.closest?.(".news-thumb, .book-thumb") && event.target.remove(), true);
  el._update = (patch) => applyPatch(el, patch, spec);
  return el;
}

export function applyPopupTheme(spec, draft = {}) {
  const theme = draft.theme || spec.theme;
  const colors = themeColors(theme, draft.customTheme || spec.customTheme);
  const transparency = spec.type === "panel" ? Number(draft.transparency ?? spec.transparency) || 0 : 0;
  applyThemeVars(document.documentElement, themeVars(colors, transparency), colors.mode);
  document.body.dataset.theme = theme || "";
  document.body.dataset.transparency = String(transparency);
}

export function bootPopup(spec, api, container = document.body) {
  applyPopupTheme(spec);
  document.body.style.margin = "0";
  document.body.style.overflow = "hidden";
  document.body.style.fontFamily = '"Segoe UI", "Malgun Gothic", sans-serif';
  document.body.style.fontSize = "14px";
  document.body.style.fontWeight = "400";
  document.body.style.fontStyle = "normal";
  const el = buildPopupElement(spec);
  el.style.position = "relative";
  el.style.left = "0";
  el.style.top = "0";
  wirePopup(el, spec, {
    result: (result) => api.finish?.(result),
    localTheme: (draft) => applyPopupTheme(spec, draft),
    immediate: (msg) => api.immediate?.({ ...msg, popupId: spec.popupId }),
    copy: (text) => api.immediate?.({ type: "copy", text, popupId: spec.popupId }),
    resized: (size) => api.resize?.(size),
  });
  api.onUpdate?.((patch) => el._update(patch));
  container.appendChild(el);
  return el;
}

const COMPANION_POPUPS = new Set(["panel", "settings", "about"]);

export function placeCompanionPopup(el, view = window) {
  if (!COMPANION_POPUPS.has(el.dataset.popup) || Number(el.dataset.scale) < 1) return;
  const shell = document.querySelector(".window-shell");
  if (!shell) return;
  const parent = shell.getBoundingClientRect();
  const width = parseInt(el.style.width, 10) || 0;
  const height = parseInt(el.style.height, 10) || 0;
  if (!width || !height) return;
  const spot = placeBeside(
    { x: parent.left, y: parent.top, width: parent.width, height: parent.height },
    { width, height },
    { x: 0, y: 0, width: view.innerWidth || 0, height: view.innerHeight || 0 },
  );
  el.style.left = `${spot.x}px`;
  el.style.top = `${spot.y}px`;
  el.style.transform = "none";
}

export function fitPopupToViewport(el, view = window) {
  const width = parseInt(el.style.width, 10) || 0;
  const height = parseInt(el.style.height, 10) || 0;
  const roomW = (view?.innerWidth || 0) - 16;
  const roomH = (view?.innerHeight || 0) - 16;
  const scale = width && height && roomW > 0 && roomH > 0 ? Math.min(1, roomW / width, roomH / height) : 1;
  el.dataset.scale = String(Math.round(scale * 1000) / 1000);
  el.style.transform = scale < 1 ? `translate(-50%, -50%) scale(${el.dataset.scale})` : "";
  return scale;
}

export class PopupLayer {
  constructor(overlay) {
    this.overlay = overlay;
    this.waiters = new Set();
    this.onResize = () =>
      this.overlay.querySelectorAll(".popup").forEach((el) => {
        fitPopupToViewport(el);
        placeCompanionPopup(el);
      });
    if (typeof window !== "undefined") window.addEventListener("resize", this.onResize);
  }

  raise(el) {
    this.z = (this.z || 80) + 1;
    el.style.zIndex = String(this.z);
    this.overlay.appendChild(el);
    el.focus();
  }

  open(spec, handlers = {}) {
    const key = popupKey(spec);
    const existing = keepsOneWindow(spec) ? this.overlay.querySelector(`[data-popup-key="${key}"]`) : null;
    if (existing) {
      this.raise(existing);
      return Promise.resolve({ action: "focused" });
    }
    if (spec.type !== "panel") this.closeType(spec.type);
    const companion = COMPANION_POPUPS.has(spec.type);
    const backdrop = companion ? null : document.createElement("div");
    if (backdrop) {
      backdrop.className = "popup-backdrop";
      backdrop.dataset.backdrop = spec.type;
    }
    const el = buildPopupElement(spec);
    return new Promise((resolve) => {
      const finish = (result) => {
        if (finish.done) return;
        finish.done = true;
        this.waiters.delete(finish);
        backdrop?.remove();
        el.remove();
        resolve(result);
      };
      this.waiters.add(finish);
      wirePopup(el, spec, {
        result: finish,
        immediate: async (msg) => {
          const patch = await handlers.immediate?.(msg);
          if (patch) el._update(patch);
          return patch;
        },
        copy: handlers.copy,
        resized: () => {
          fitPopupToViewport(el);
          placeCompanionPopup(el);
        },
      });
      el.dataset.popupKey = key;
      if (backdrop) this.overlay.appendChild(backdrop);
      this.raise(el);
      fitPopupToViewport(el);
      placeCompanionPopup(el);
      el.focus();
    });
  }

  closeType(type) {
    for (const waiter of [...this.waiters]) {
      const popup = this.overlay.querySelector(`[data-popup="${type}"]`);
      if (popup) waiter({ action: "close" });
    }
    this.overlay.querySelectorAll(`[data-popup="${type}"],[data-backdrop="${type}"]`).forEach((node) => node.remove());
  }

  closeAll() {
    if (typeof window !== "undefined") window.removeEventListener("resize", this.onResize);
    for (const waiter of [...this.waiters]) waiter({ action: "close" });
    this.waiters.clear();
    this.overlay.querySelectorAll("[data-popup],[data-backdrop]").forEach((node) => node.remove());
  }
}

function generalRows(model) {
  const t = model.t;
  const values = model.values;
  return [
    {
      kind: "choice",
      id: "language",
      label: t("field.language"),
      value: values.language,
      options: [
        { value: "ko", label: "한국어", icon: "flagKr" },
        { value: "en", label: "English", icon: "flagGb" },
      ],
    },
    { kind: "select", id: "refreshMinutes", label: t("field.refreshMinutes"), value: String(values.refreshMinutes), options: REFRESH_MINUTES.map((minutes) => ({ value: String(minutes), label: t(`refresh.m${minutes}`) })) },
    { kind: "select", id: "perSite", label: t("field.perSite"), value: String(values.perSite), options: PER_SITE.map((count) => ({ value: String(count), label: t("field.perSiteValue", { n: count }) })) },
    { kind: "select", id: "order", label: t("field.order"), value: values.order, options: ORDERS.map((order) => ({ value: order, label: t(`order.${order}`) })) },
    { kind: "select", id: "city", label: t("field.city"), value: values.city, options: CITIES.map((city) => ({ value: city.id, label: values.language === "en" ? city.en : city.ko })) },
    { kind: "check", id: "thumbnails", label: t("field.thumbnails"), checked: values.thumbnails !== false },
    { kind: "check", id: "startAtLogin", label: t("field.startAtLogin"), checked: Boolean(values.startAtLogin) },
  ];
}

/** Every area as a tick box; all are on until the reader turns one off. */
function areaRows(model) {
  const t = model.t;
  const hidden = model.values.board.hidden || [];
  return [
    { kind: "hint", id: "areasHint", text: t("field.areasHint"), on: "areas:on", off: "areas:off", onLabel: t("btn.allOn"), offLabel: t("btn.allOff") },
    { kind: "check-grid", id: "areas", columns: 5, tall: true, options: AREAS.map((area) => ({ id: `area-${area.id}`, icon: area.icon, label: t(`area.${area.id}`), checked: !hidden.includes(area.id) })) },
  ];
}

/** For each group of areas a table: sites down the side, areas across the top, a box for each pair. */
function siteRows(model) {
  const t = model.t;
  return [
    { kind: "hint", id: "sitesHint", text: t("field.sitesHint"), on: "sites:on", off: "sites:off", onLabel: t("btn.allOn"), offLabel: t("btn.allOff") },
    { kind: "group-tabs", id: "siteGroup", options: NEWS_GROUPS.map(([group]) => ({ value: group, label: t(`group.${group}`) })) },
    {
      kind: "site-tables",
      id: "sites",
      off: model.values.board.off || {},
      groups: NEWS_GROUPS.map(([group, areas]) => ({ id: group, areas: areas.map((area) => ({ id: area, label: t(`area.${area}`), title: `${t(`area.${area}`)} — ${t("tip.areaColumn")}` })) })),
      sites: SITES.map((site) => ({ id: site.id, name: site.name[model.language === "en" ? "en" : "ko"], color: site.color, covers: Object.keys(site.areas) })),
      rowTip: t("tip.siteRow"),
    },
  ];
}

/** A line's boxes are all switched on, or all off when every one was already on. */
function toggleLine(el, line) {
  const [scope, id] = line.split(":");
  const boxes = [...el.querySelectorAll({ areas: '[data-field^="area-"]', sites: '[data-field^="site-"]', site: `[data-site-group]:not([hidden]) [data-site-row="${id}"] input`, area: `input[data-area-column="${id}"]` }[scope])];
  const on = id === "on" ? true : id === "off" ? false : !boxes.every((box) => box.checked);
  for (const box of boxes) box.checked = on;
}

function appearanceRows(model) {
  const t = model.t;
  const values = model.values;
  const language = model.language || "ko";
  const theme = values.theme;
  const mode = theme === CUSTOM_THEME_ID ? CUSTOM_THEME_ID : DARK_THEMES.some((item) => item.id === theme) ? "dark" : "light";
  const custom = sanitizeCustomTheme(values.customTheme);
  return [
    {
      kind: "range",
      id: "transparency",
      label: t("field.transparency"),
      value: values.transparency,
      suffix: "%",
      decrease: t("tip.decrease"),
      increase: t("tip.increase"),
    },
    {
      kind: "theme-mode",
      id: "themeMode",
      label: t("field.theme"),
      value: mode,
      options: [
        { value: "light", icon: "sun", label: t("theme.modeLight") },
        { value: "dark", icon: "moon", label: t("theme.modeDark") },
        { value: CUSTOM_THEME_ID, icon: "palette", label: t("theme.modeCustom") },
      ],
    },
    {
      kind: "themes",
      id: "themes",
      value: theme,
      mode,
      language,
      custom,
      labels: {
        custom: t("theme.custom"),
        customHint: t("theme.customHint"),
        customMode: t("field.customMode"),
        modeDark: t("theme.modeDark"),
        modeLight: t("theme.modeLight"),
        customBg: t("field.customBg"),
        customText: t("field.customText"),
        customAccent: t("field.customAccent"),
      },
    },
  ];
}

function wallpaperRows(model) {
  const t = model.t;
  const values = model.values;
  return [
    { kind: "hidden", id: "wallpaperEdited", value: "" },
    { kind: "hidden", id: "backgroundImage", value: "" },
    { kind: "hidden", id: "backgroundName", value: values.backgroundName || "" },
    { kind: "static", id: "wallpaper", label: t("field.wallpaper"), value: values.backgroundName || "—" },
    { kind: "action", id: "pick-wallpaper", action: "pick-wallpaper", icon: "image", label: t("btn.chooseImage") },
    { kind: "action", id: "clear-wallpaper", action: "clear-wallpaper", icon: "trash", label: t("btn.clearImage") },
    {
      kind: "range",
      id: "backgroundOpacity",
      label: t("field.wallpaperOpacity"),
      value: values.backgroundOpacity ?? 40,
      suffix: "%",
      decrease: t("tip.decrease"),
      increase: t("tip.increase"),
    },
  ];
}

function shownFont(values) {
  const name = surfaceFonts(values.fonts, "news").name;
  if (!name) return values;
  return {
    fontFamily: name.fontFamily || values.fontFamily,
    fontSize: name.fontSize ?? values.fontSize,
    fontBold: Boolean(name.fontBold),
    fontItalic: Boolean(name.fontItalic),
    fontUnderline: Boolean(name.fontUnderline),
    fontStrike: Boolean(name.fontStrike),
  };
}

function fontCatalog(t) {
  const labels = {};
  const samples = {};
  for (const surface of FONT_SURFACES) {
    labels[surface] = {};
    samples[surface] = {};
    for (const role of FONT_SURFACE_ROLES[surface]) {
      labels[surface][role] = t(`font.item.${surface}.${role}`);
      samples[surface][role] = t(`font.sample.${surface}.${role}`);
    }
  }
  return { labels, samples };
}

function fontRows(model) {
  const t = model.t;
  const values = model.values;
  const face = shownFont(values);
  const families = model.fonts?.length ? model.fonts : [face.fontFamily];
  const { labels, samples } = fontCatalog(t);
  return [
    { kind: "hidden", id: "fonts", value: JSON.stringify(values.fonts || {}) },
    {
      kind: "font-pair",
      id: "fontTarget",
      surfaceLabel: t("field.fontSurface"),
      roleLabel: t("field.fontRole"),
      surface: "news",
      role: "name",
      surfaces: FONT_SURFACES.map((surface) => ({ value: surface, label: t(`font.surface.${surface}`) })),
      roles: FONT_SURFACE_ROLES.news.map((role) => ({ value: role, label: labels.news[role] })),
      catalog: labels,
    },
    {
      kind: "select",
      id: "fontFamily",
      label: t("field.fontFamily"),
      value: face.fontFamily,
      options: families.map((name) => ({ value: name, label: name })),
    },
    {
      kind: "number",
      id: "fontSize",
      label: t("field.fontSize"),
      value: face.fontSize,
      min: 8,
      max: 72,
      step: 1,
      decrease: t("tip.decrease"),
      increase: t("tip.increase"),
    },
    {
      kind: "toggles",
      id: "fontEffects",
      label: t("field.fontEffects"),
      options: [
        { id: "fontBold", glyph: "B", label: t("field.fontBold"), checked: Boolean(face.fontBold) },
        { id: "fontItalic", glyph: "I", label: t("field.fontItalic"), checked: Boolean(face.fontItalic) },
        { id: "fontUnderline", glyph: "U", label: t("field.fontUnderline"), checked: Boolean(face.fontUnderline) },
        { id: "fontStrike", glyph: "S", label: t("field.fontStrike"), checked: Boolean(face.fontStrike) },
      ],
    },
    {
      kind: "font-preview",
      id: "fontPreview",
      label: t("field.fontPreview"),
      samples,
    },
  ];
}

function readFontControls(el) {
  const read = (field) => el.querySelector(`[data-field="${field}"]`);
  const settings = {
    fontFamily: read("fontFamily")?.value,
    fontSize: read("fontSize")?.value,
  };
  for (const flag of FONT_FLAGS) settings[flag] = Boolean(read(flag)?.checked);
  return settings;
}

function writeFontControls(el, face) {
  if (!face) return;
  const family = el.querySelector('[data-field="fontFamily"]');
  const size = el.querySelector('[data-field="fontSize"]');
  if (family && face.fontFamily) family.value = face.fontFamily;
  if (size && face.fontSize != null) size.value = String(face.fontSize);
  for (const flag of FONT_FLAGS) {
    const box = el.querySelector(`[data-field="${flag}"]`);
    if (box && face[flag] != null) box.checked = Boolean(face[flag]);
  }
}

function fontDraft(el) {
  const hidden = el.querySelector('[data-field="fonts"]');
  try {
    const parsed = JSON.parse(hidden?.value || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function storeFontDraft(el, fonts) {
  const hidden = el.querySelector('[data-field="fonts"]');
  if (hidden) hidden.value = JSON.stringify(fonts);
}

/** Write the controls into the window and piece they are currently showing. */
function commitFontRole(el) {
  const surfaceSelect = el.querySelector('[data-field="fontSurface"]');
  const roleSelect = el.querySelector('[data-field="fontRole"]');
  if (!roleSelect) return;
  const surface = surfaceSelect?.dataset.editing || surfaceSelect?.value || "news";
  const role = roleSelect.dataset.editing || roleSelect.value || "name";
  const fonts = fontDraft(el);
  if (!fonts[surface] || typeof fonts[surface] !== "object") fonts[surface] = {};
  fonts[surface][role] = readFontControls(el);
  storeFontDraft(el, fonts);
}

function readJsonData(node, name) {
  try {
    const parsed = JSON.parse(node?.dataset?.[name] || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** The pieces the chosen window draws, falling back when the previous piece is absent. */
function fillFontRoles(el, surface, role) {
  const select = el.querySelector('[data-field="fontRole"]');
  const roles = FONT_SURFACE_ROLES[surface] || FONT_SURFACE_ROLES.news;
  const next = roles.includes(role) ? role : roles[0];
  if (!select) return next;
  const labels = readJsonData(select, "catalog")[surface] || {};
  select.innerHTML = roles.map((id) => `<option value="${esc(id)}">${esc(labels[id] || id)}</option>`).join("");
  select.value = next;
  return next;
}

/** Load one piece of one window into the font controls. */
function showFontTarget(el, surface, role) {
  const next = fillFontRoles(el, surface, role);
  const fonts = fontDraft(el);
  writeFontControls(el, fonts[surface]?.[next] || {});
  const surfaceSelect = el.querySelector('[data-field="fontSurface"]');
  const roleSelect = el.querySelector('[data-field="fontRole"]');
  if (surfaceSelect) {
    surfaceSelect.value = surface;
    surfaceSelect.dataset.editing = surface;
  }
  if (roleSelect) {
    roleSelect.value = next;
    roleSelect.dataset.editing = next;
  }
  paintFontPreview(el);
}

/** The chosen piece of the chosen window, and no other piece. */
function paintFontPreview(el) {
  const sample = el.querySelector('[data-gui="font-preview"]');
  const text = sample?.querySelector("[data-gui='font-sample-text']");
  if (!sample || !text) return;
  const fonts = fontDraft(el);
  const surface = el.querySelector('[data-field="fontSurface"]')?.value || "news";
  const roles = FONT_SURFACE_ROLES[surface] || FONT_SURFACE_ROLES.news;
  const picked = el.querySelector('[data-field="fontRole"]')?.dataset.editing || el.querySelector('[data-field="fontRole"]')?.value || roles[0];
  const role = roles.includes(picked) ? picked : roles[0];
  const map = { ...(fonts[surface] || {}) };
  map[role] = readFontControls(el);
  applyFontRoles(sample, map);
  text.dataset.fontRole = role;
  const samples = readJsonData(sample, "samples");
  text.textContent = samples[surface]?.[role] || "";
}

function resetSettingsForm(el) {
  const defaults = DEFAULT_SETTINGS;
  const custom = sanitizeCustomTheme(defaults.customTheme);
  const assign = (field, value) => {
    const node = el.querySelector(`[data-field="${field}"]`);
    if (node) node.value = value == null ? "" : String(value);
    // A segmented choice keeps its state on the buttons, not only the field.
    el.querySelectorAll(`[data-choice="${field}"]`).forEach((button) =>
      button.setAttribute("aria-pressed", String(button.dataset.value === String(value))),
    );
  };
  assign("language", defaults.language);
  for (const field of ["refreshMinutes", "perSite", "order", "city"]) assign(field, defaults[field]);
  for (const field of ["startAtLogin", "thumbnails"]) {
    const box = el.querySelector(`[data-field="${field}"]`);
    if (box) box.checked = Boolean(defaults[field]);
  }
  // Everything is on to begin with.
  for (const box of el.querySelectorAll('[data-field^="area-"], [data-field^="site-"]')) box.checked = true;
  const fonts = normalizeFonts(null, defaults);
  assign("fonts", JSON.stringify(fonts));
  showFontTarget(el, "news", "name");
  assign("customMode", custom.mode);
  assign("customBg", custom.bg);
  assign("customText", custom.text);
  assign("customAccent", custom.accent);
  const mode = defaults.theme === CUSTOM_THEME_ID ? CUSTOM_THEME_ID : DARK_THEMES.some((item) => item.id === defaults.theme) ? "dark" : "light";
  showThemeGroup(el, mode);
  markTheme(el, defaults.theme);
  paintCustomChip(el);
  assign("wallpaperEdited", "1");
  assign("backgroundImage", "");
  assign("backgroundName", "");
  const name = el.querySelector('[data-row="wallpaper"] span:last-child');
  if (name) name.textContent = "—";
  assign("transparency", defaults.transparency);
  assign("backgroundOpacity", defaults.backgroundOpacity);
  for (const field of ["transparency", "backgroundOpacity"]) {
    const out = el.querySelector(`[data-out="${field}"]`);
    const input = el.querySelector(`[data-field="${field}"]`);
    if (out && input) out.textContent = `${input.value}%`;
  }
}

function renderRow(row) {
  const style = ` style="${ROW}"`;
  if (row.kind === "about") {
    return `<div class="about-intro" data-row="${esc(row.id)}"><img class="about-app-icon" src="${esc(row.icon)}" alt="" width="72" height="72"><div class="about-copy"><strong class="about-name">${esc(row.name)}${row.version ? ` <span class="about-version" data-gui="about-version">${esc(row.version)}</span>` : ""}</strong><p class="about-desc">${esc(row.description)}</p></div></div>`;
  }
  if (row.kind === "hidden") return `<input type="hidden" data-field="${esc(row.id)}" value="${esc(row.value || "")}">`;
  if (row.kind === "note") {
    const height = Number(row.height) || 0;
    const sized = height
      ? ` data-fit-height="${height}" style="margin:8px 4px 0;white-space:normal;line-height:1.5;height:${height}px;overflow:hidden;flex:0 0 auto"`
      : "";
    return `<p class="popup-note" data-row="${esc(row.id)}"${sized}>${esc(row.text || "")}</p>`;
  }
  if (row.kind === "hint") {
    const all = (line, label) => `<button type="button" class="popup-btn" data-toggle-line="${line}" data-gui="popup-button" title="${esc(label)}">${esc(label)}</button>`;
    return `<div class="hint-row" data-row="${esc(row.id)}" data-fit-height="${HINT_HEIGHT}" style="height:${HINT_HEIGHT}px"><p>${esc(row.text)}</p>${all(row.on, row.onLabel)}${all(row.off, row.offLabel)}</div>`;
  }
  if (row.kind === "check-grid") {
    const line = row.tall ? 44 : 24;
    const gap = row.small ? 2 : 6;
    const height = Math.ceil(row.options.length / row.columns) * (line + gap) - gap;
    const boxes = row.options.map((option) => `<label class="check-cell" title="${esc(option.label)}"><input type="checkbox" data-field="${esc(option.id)}"${option.checked ? " checked" : ""}>${option.icon ? icon(option.icon, { colorful: true }) : ""}<span>${esc(option.label)}</span></label>`);
    return `<div class="check-grid${row.tall ? " is-tall" : ""}${row.small ? " is-small" : ""}" data-row="${esc(row.id)}" data-fit-height="${height}" style="grid-template-columns:repeat(${row.columns},minmax(0,1fr));grid-auto-rows:${line}px;height:${height}px">${boxes.join("")}</div>`;
  }
  if (row.kind === "group-tabs") {
    const buttons = row.options.map((option, index) => `<button type="button" class="seg-btn" data-show-group="${esc(option.value)}" data-gui="popup-button" title="${esc(option.label)}" aria-pressed="${index === 0}"><span>${esc(option.label)}</span></button>`).join("");
    return `<div class="segmented group-tabs" data-row="${esc(row.id)}" data-fit-height="32" role="group">${buttons}</div>`;
  }
  if (row.kind === "site-tables") {
    // One height for every group, so switching between them moves nothing.
    const sitesOf = (group) => row.sites.filter((site) => group.areas.some((area) => site.covers.includes(area.id)));
    const height = SITE_HEAD + Math.max(...row.groups.map((group) => sitesOf(group).length)) * SITE_LINE;
    const table = (group, index) => {
      const columns = `grid-template-columns:150px repeat(${group.areas.length},minmax(0,1fr))`;
      const head = group.areas.map((area) => `<button type="button" class="site-column" data-toggle-line="area:${area.id}" data-gui="popup-button" title="${esc(area.title)}">${esc(area.label)}</button>`).join("");
      const lines = sitesOf(group).map((site) => {
        const cells = group.areas.map((area) =>
          site.covers.includes(area.id)
            ? `<label class="site-cell" title="${esc(`${site.name} · ${area.label}`)}"><input type="checkbox" data-field="site-${area.id}-${site.id}" data-area-column="${area.id}"${row.off[area.id]?.includes(site.id) ? "" : " checked"}></label>`
            : `<span class="site-cell"></span>`,
        );
        return `<div class="site-line" data-site-row="${site.id}" style="${columns}"><button type="button" class="site-name" data-toggle-line="site:${site.id}" data-gui="popup-button" title="${esc(`${site.name} — ${row.rowTip}`)}"><i style="background:${esc(site.color)}"></i><span>${esc(site.name)}</span></button>${cells.join("")}</div>`;
      });
      return `<div data-site-group="${esc(group.id)}"${index ? " hidden" : ""}><div class="site-line site-head" style="${columns}"><span></span>${head}</div>${lines.join("")}</div>`;
    };
    return `<div class="site-table" data-row="${esc(row.id)}" data-gui="site-table" data-fit-height="${height}" style="height:${height}px">${row.groups.map(table).join("")}</div>`;
  }
  if (row.kind === "font-pair") {
    const options = (list, value) =>
      (list || []).map((option) => `<option value="${esc(option.value)}"${option.value === value ? " selected" : ""}>${esc(option.label)}</option>`).join("");
    return `<div class="popup-row" data-row="${esc(row.id)}"${style}><label>${esc(row.surfaceLabel)}</label><select data-field="fontSurface" title="${esc(row.surfaceLabel)}">${options(row.surfaces, row.surface)}</select><span class="font-pair-label">${esc(row.roleLabel)}</span><select data-field="fontRole" data-catalog="${esc(JSON.stringify(row.catalog || {}))}" title="${esc(row.roleLabel)}">${options(row.roles, row.role)}</select></div>`;
  }
  if (row.kind === "select") {
    const options = (row.options || [])
      .map((option) => `<option value="${esc(option.value)}"${option.value === row.value ? " selected" : ""}>${esc(option.label)}</option>`)
      .join("");
    return `<div class="popup-row" data-row="${esc(row.id)}"${style}><label>${esc(row.label)}</label><select data-field="${esc(row.id)}" ${row.setup ? 'data-setup="1"' : ""} title="${esc(row.label)}">${options}</select></div>`;
  }
  if (row.kind === "check") {
    return `<label class="popup-row" data-row="${esc(row.id)}"${style}><span>${esc(row.label)}</span><input type="checkbox" data-field="${esc(row.id)}" title="${esc(row.label)}"${row.checked ? " checked" : ""}></label>`;
  }
  if (row.kind === "toggles") {
    const boxes = (row.options || [])
      .map(
        (option) =>
          `<label class="font-toggle" data-gui="font-toggle" data-toggle="${esc(option.id)}" title="${esc(option.label)}"><input type="checkbox" data-field="${esc(option.id)}" aria-label="${esc(option.label)}"${option.checked ? " checked" : ""}><span class="font-glyph" aria-hidden="true">${esc(option.glyph)}</span><span class="font-toggle-name">${esc(option.label)}</span></label>`,
      )
      .join("");
    return `<div class="popup-row" data-row="${esc(row.id)}"${style}><label>${esc(row.label)}</label><div class="font-toggles" role="group">${boxes}</div></div>`;
  }
  if (row.kind === "font-preview") {
    const samples = row.samples || {};
    const first = samples.news?.name || "";
    return `<div class="popup-row" data-row="${esc(row.id)}"${style}><label>${esc(row.label || "")}</label><div class="font-preview" data-gui="font-preview" data-samples="${esc(JSON.stringify(samples))}"><span class="font-sample-text" data-gui="font-sample-text" data-font-role="name">${esc(first)}</span></div></div>`;
  }
  if (row.kind === "range") {
    const decrease = row.decrease || "−";
    const increase = row.increase || "+";
    return `<div class="popup-row range-row" data-row="${esc(row.id)}"${style}><label>${esc(row.label)}</label><div class="range-control"><button type="button" class="step-btn" data-step="-5" data-target="${esc(row.id)}" data-gui="popup-button" title="${esc(decrease)}" aria-label="${esc(decrease)}">−</button><span class="range-end">0</span><input type="range" min="0" max="100" data-field="${esc(row.id)}" title="${esc(row.label)}" value="${esc(row.value)}"><span class="range-end">100</span><button type="button" class="step-btn" data-step="5" data-target="${esc(row.id)}" data-gui="popup-button" title="${esc(increase)}" aria-label="${esc(increase)}">+</button></div><output data-out="${esc(row.id)}">${esc(row.value)}${esc(row.suffix || "")}</output></div>`;
  }
  if (row.kind === "choice") {
    const buttons = (row.options || [])
      .map(
        (option) =>
          `<button type="button" class="seg-btn" data-choice="${esc(row.id)}" data-value="${esc(option.value)}" data-gui="popup-button" title="${esc(option.label)}" aria-pressed="${option.value === row.value}">${icon(option.icon, { colorful: true })}<span>${esc(option.label)}</span></button>`,
      )
      .join("");
    return `<div class="popup-row" data-row="${esc(row.id)}"${style}><label>${esc(row.label)}</label><input type="hidden" data-field="${esc(row.id)}" value="${esc(row.value)}"><div class="segmented" role="group">${buttons}</div></div>`;
  }
  if (row.kind === "theme-mode") {
    const buttons = row.options
      .map(
        (option) =>
          `<button type="button" class="seg-btn" data-theme-mode="${esc(option.value)}" data-gui="popup-button" title="${esc(option.label)}" aria-pressed="${option.value === row.value}">${icon(option.icon)}<span>${esc(option.label)}</span></button>`,
      )
      .join("");
    return `<div class="popup-row" data-row="${esc(row.id)}"${style}><label>${esc(row.label)}</label><div class="segmented" role="group">${buttons}</div></div>`;
  }
  if (row.kind === "themes") return themeBlock(row);
  if (row.kind === "number" && row.decrease) {
    const amount = Number(row.step) || 1;
    const decrease = row.decrease || "−";
    const increase = row.increase || "+";
    return `<div class="popup-row" data-row="${esc(row.id)}"${style}><label>${esc(row.label)}</label><div class="range-control"><button type="button" class="step-btn" data-step="-${amount}" data-target="${esc(row.id)}" data-gui="popup-button" title="${esc(decrease)}" aria-label="${esc(decrease)}">−</button><input type="number" data-field="${esc(row.id)}" title="${esc(row.label)}" value="${esc(row.value)}" min="${esc(row.min)}" max="${esc(row.max)}" step="${amount}"><button type="button" class="step-btn" data-step="${amount}" data-target="${esc(row.id)}" data-gui="popup-button" title="${esc(increase)}" aria-label="${esc(increase)}">+</button></div></div>`;
  }
  if (row.kind === "input" && row.multiline) {
    return `<label class="text-block" data-row="${esc(row.id)}" data-fit-height="${ERROR_TEXT_HEIGHT}" style="display:flex;flex-direction:column;gap:4px;height:${ERROR_TEXT_HEIGHT}px;overflow:hidden;flex:0 0 auto"><span>${esc(row.label)}</span><textarea readonly wrap="off" data-field="${esc(row.id)}" title="${esc(row.label)}"></textarea></label>`;
  }
  if (row.kind === "input") {
    return `<label class="popup-row" data-row="${esc(row.id)}"${style}><span>${esc(row.label)}</span><input type="text" readonly data-field="${esc(row.id)}" title="${esc(row.label)}"></label>`;
  }
  if (row.kind === "action") {
    return `<div class="popup-row" data-row="${esc(row.id)}"${style}><span></span><button type="button" data-action="${esc(row.action)}" data-gui="popup-button" title="${esc(row.title || row.label)}" style="display:inline-flex;align-items:center;gap:6px;white-space:nowrap">${icon(row.icon || "dot")}<span class="menu-label">${esc(row.label)}</span></button></div>`;
  }
  const tone = row.tone ? ` data-tone="${esc(row.tone)}"` : "";
  return `<div class="popup-row" data-row="${esc(row.id || "static")}"${tone}${style}><span>${esc(row.label || "")}</span><span title="${esc(row.value || "")}">${esc(row.value || "")}</span></div>`;
}

function swatch(id, name, colors, selected) {
  return `<button type="button" class="swatch" data-theme-id="${esc(id)}" data-gui="theme-swatch" title="${esc(name)}" aria-pressed="${selected}"><span class="chip" style="background:linear-gradient(160deg, ${colors.bgTop}, ${colors.bg});color:${colors.text}"><span class="swatch-name">${esc(name)}</span><i style="background:${colors.accent}"></i></span></button>`;
}

function themeBlock(row) {
  const { language, value, mode, custom } = row;
  const t = (key) => row.labels?.[key] || "";
  const group = (id, themes) =>
    `<div class="theme-grid" data-theme-group="${id}" ${mode === id ? "" : "hidden"} style="display:${mode === id ? "grid" : "none"}">${themes
      .map((theme) => swatch(theme.id, theme.name[language] || theme.name.en, theme, theme.id === value))
      .join("")}</div>`;
  const customColors = themeColors(CUSTOM_THEME_ID, custom);
  const colorRow = (id, label, current) =>
    `<label class="popup-row" data-row="${id}" style="${ROW}"><span>${esc(label)}</span><input type="color" data-field="${id}" title="${esc(label)}" value="${esc(current)}"><code data-out="${id}">${esc(current)}</code></label>`;
  const customGroup = `<div class="custom-theme" data-theme-group="${CUSTOM_THEME_ID}" ${mode === CUSTOM_THEME_ID ? "" : "hidden"} style="display:${mode === CUSTOM_THEME_ID ? "flex" : "none"};flex-direction:column">
    <div class="custom-head">${swatch(CUSTOM_THEME_ID, t("custom"), customColors, value === CUSTOM_THEME_ID)}<span class="custom-hint">${esc(t("customHint"))}</span></div>
    <div class="popup-row" data-row="customMode" style="${ROW}"><label>${esc(t("customMode"))}</label><select data-field="customMode" title="${esc(t("customMode"))}"><option value="dark"${custom.mode === "dark" ? " selected" : ""}>${esc(t("modeDark"))}</option><option value="light"${custom.mode === "light" ? " selected" : ""}>${esc(t("modeLight"))}</option></select></div>
    ${colorRow("customBg", t("customBg"), custom.bg)}
    ${colorRow("customText", t("customText"), custom.text)}
    ${colorRow("customAccent", t("customAccent"), custom.accent)}
  </div>`;
  return `<div class="theme-block" data-row="themes" data-fit-height="${THEME_GRID_HEIGHT}" style="height:${THEME_GRID_HEIGHT}px;overflow:hidden;flex:0 0 auto"><input type="hidden" data-field="theme" value="${esc(value)}">${group("light", LIGHT_THEMES)}${group("dark", DARK_THEMES)}${customGroup}</div>`;
}

function collectValues(el) {
  const values = {};
  el.querySelectorAll("[data-field]").forEach((node) => {
    if (node.type === "checkbox") values[node.dataset.field] = node.checked;
    else if (node.type !== "radio") values[node.dataset.field] = node.value;
  });
  return values;
}

function setupValues(el) {
  return {
    paper: el.querySelector('[data-field="paper"]')?.value || "A4",
    orientation: el.querySelector('[data-field="orientation"]')?.value || "portrait",
    margin: Number(el.querySelector('[data-field="margin"]')?.value || 15),
    scale: Number(el.querySelector('[data-field="scale"]')?.value || 100),
    header: el.querySelector('[data-field="header"]')?.value !== "off",
    pageNumber: el.querySelector('[data-field="pageNumber"]')?.value !== "off",
    pageNumberAt: el.querySelector('[data-field="pageNumberAt"]')?.value || "right",
  };
}

/** Everything the print window decides: what goes on the paper and how the paper is set up. */
function printValues(el) {
  return {
    ...setupValues(el),
    count: Number(el.querySelector('[data-field="count"]')?.value ?? 10),
    sections: AREAS.map((area) => area.id).filter((area) => el.querySelector(`[data-field="section-${area}"]`)?.checked),
  };
}

function applyPatch(el, patch, spec) {
  if (!patch) return;
  if (patch.markup != null) {
    const panel = el.querySelector('[data-gui="panel"]');
    if (panel) {
      // New content must not throw the reader back to the top of the list.
      const top = panel.querySelector("[data-gui='rows']")?.scrollTop || 0;
      panel.innerHTML = patch.markup;
      const rows = panel.querySelector("[data-gui='rows']");
      if (rows && !patch.toTop) rows.scrollTop = top;
    }
  }
  if (patch.title != null) {
    const title = el.querySelector(".popup-title");
    if (title) title.textContent = patch.title;
  }
  if (patch.note != null) {
    const note = el.querySelector("[data-gui='card-note']");
    if (note) note.textContent = patch.note;
  }
  if (patch.backgroundName != null) {
    const row = el.querySelector('[data-row="wallpaper"] span:last-child');
    if (row) row.textContent = patch.backgroundName || "—";
    const name = el.querySelector('[data-field="backgroundName"]');
    if (name) name.value = patch.backgroundName || "";
    const edited = el.querySelector('[data-field="wallpaperEdited"]');
    if (edited) edited.value = "1";
  }
  if (patch.backgroundImage != null) {
    const image = el.querySelector('[data-field="backgroundImage"]');
    if (image) image.value = patch.backgroundImage || "";
  }
  if (patch.html) {
    el._html = patch.html;
    el.dataset.printHtml = patch.html;
  }
  if (spec?.type === "print" && patch.html) spec.html = patch.html;
  if (patch.pages && spec) {
    spec.pages = patch.pages;
    if (patch.pageSetup) spec.pageSetup = patch.pageSetup;
    paintPreviewPage(el, spec, spec.pageAt || 0);
  }
}

/** Height one page needs, whether or not it is the page on show. */
export function panelUsedHeight(el, panel) {
  const tabChrome = el.querySelector(".popup-tabs") ? 36 : 0;
  const rows = panel ? [...panel.children].filter((node) => node.classList.contains("popup-row")).length : 0;
  const notes = panel ? [...panel.children].filter((node) => node.classList.contains("popup-note") && !node.dataset.fitHeight).length : 0;
  const blocks = panel ? [...panel.children].filter((node) => node.classList.contains("preview-fit") || node.dataset.fitHeight) : [];
  const extra = blocks.reduce((sum, node) => sum + (parseInt(node.dataset.fitHeight || node.style.height, 10) || 0), 0);
  const settings = el.dataset.popup === "settings";
  const gaps = settings ? Math.max(0, rows + notes + blocks.length - 1) * SETTINGS_ROW_GAP : 0;
  const pad = settings ? 32 : 16;
  // The popup is border-box with a 1px border a side, so that counts too.
  return 44 + tabChrome + rows * 32 + notes * 24 + gaps + extra + 48 + pad + 2;
}

/** The tallest page, so one window size suits them all. */
export function tallestPanelHeight(el) {
  const panels = [...el.querySelectorAll(".popup-panel")];
  if (!panels.length) return panelUsedHeight(el, null);
  return panels.reduce((tallest, panel) => Math.max(tallest, panelUsedHeight(el, panel)), 0);
}
