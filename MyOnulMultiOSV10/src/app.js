import { WINDOW_TITLE } from "./core/app-info.js";
import { CARD_EDGES, CARD_MIN, gridSpans, layoutExtent, layoutFor, movedCard, raiseCard, reflowCards, resizedEdge, sanitizeCardRect } from "./core/card-layout.js";
import { acceptImage, classifyDrop } from "./core/drop.js";
import { AppError, normalizeError } from "./core/errors.js";
import { FONT_FLAGS, applyFontRoles, fontsFromForm, legacyFontFrom, panelFontSurface, resolveFontList, surfaceFonts } from "./core/fonts.js";
import { DICT, createI18n, formatMessage } from "./core/i18n.js";
import { buildPrintModel, normalizeSetup } from "./core/print-model.js";
import { WINDOW_FIELDS, boardSites, clamp, cloneBoard, sanitizeBoard, sanitizeSettings, shownAreas } from "./core/settings.js";
import { applyThemeVars, isTheme, sanitizeCustomTheme, themeColors, themeVars } from "./core/themes.js";
import { UndoStack } from "./core/undo.js";
import { AREA_IDS, NEWS_AREAS, findArea, sitesFor } from "./today/sites.js";
import { gripIcon, icon } from "./ui/icons.js";
import { layoutMenu } from "./ui/menu-layout.js";
import { buildMenuElement, buildMenuItems } from "./ui/menus.js";
import {
  PopupLayer,
  buildAboutSpec,
  buildCloseOtherWindowsSpec,
  buildErrorSpec,
  buildPanelSpec,
  buildPrintSpec,
  buildRemoveWindowSpec,
  buildSettingsSpec,
  buildWallpaperDropSpec,
  paintWallpaper,
} from "./ui/popups.js";
import { FIRST_ROWS, areaName, areaNote, renderAreaBody, renderBoard, renderMoreRows, statusText, visibleItems } from "./ui/today-view.js";
import { attachWindowDrag } from "./ui/window-drag.js";
import { WINDOW_DEFAULT, clampWindowSize, isCompactWidth, showsTitleDate, showsTitleText } from "./ui/window-spec.js";

export function createApp(container, options = {}) {
  const app = new TodayApp(container, options);
  app.mount();
  return app;
}

const TOAST_MS = 2600;
/** How often the program looks at the clock: is it time to read again, or a new day? */
const TICK_MS = 60_000;
/** A card that could not be read is tried again this much later. */
const RETRY_MS = 3 * 60_000;
/** Settings: how long after the last change the cards are read with it. */
const PREVIEW_READ_MS = 400;
/** Cards this far outside the window are drawn already, so scrolling meets no empty ones. */
const NEAR = "500px";
/** Room a scrollbar takes from the cards, at most. */
const SCROLLBAR = 18;
/** "5 min ago" is brought up to date this often between readings. */
const AGO_TICKS = 5;
/** The links opened lately, so their headlines are still dimmed when the window returns. */
const OPENED_KEY = "myonul.opened.v1";
const OPENED_MAX = 300;

class TodayApp {
  constructor(container, options) {
    this.root = container;
    this.options = options;
    this.platform = options.platform;
    this.i18n = createI18n("ko");
    this.history = new UndoStack();
    this.fonts = resolveFontList([]);
    this.settings = sanitizeSettings(this.platform.readSettingsSync?.() || null);
    this.i18n.setLanguage(this.settings.language);
    this.pageSetup = normalizeSetup();
    this.now = options.now || (() => new Date());
    this.reader = options.reader || { load: (card, onPart) => this.platform.loadArea(card, onPart) };
    /** What each card shows, and the choices it was read with. */
    this.entries = {};
    this.signatures = {};
    /** While Settings is open: what was read for each choice, so going back needs no reading. */
    this.known = null;
    /** Cards being read now, with the number of the reading that owns them. */
    this.loading = new Map();
    this.readings = 0;
    this.progress = null;
    this.lastRead = 0;
    /** The one site picked on a card, by area. */
    this.filters = {};
    /** How many headlines each card has drawn; more are drawn as it is scrolled. */
    this.shown = {};
    /** The cards on screen or close to it. The others are empty frames until they come near. */
    this.near = new Set();
    this.listTop = {};
    /** One area alone in this window. */
    this.focus = "";
    /** Links opened lately: their headlines are dimmed. */
    this.opened = new Set(readOpened());
    /** Which window this page is. Only an extra window can be removed. */
    this.windowInfo = { primary: true, canAddWindow: true, windowCount: 1 };
    this.closed = false;
    this.destroyed = false;
    this.menuEl = null;
    this.menuTarget = null;
    this.maximized = Boolean(this.settings.windowMaximized);
    this.minimized = false;
    /** Handler of the native popup on top, if that popup carries one. */
    this.nativeImmediate = null;
    this.placementReady = typeof this.platform.readSettingsSync === "function";
    this.pendingPlacement = null;
    this.shellOffset = this.settings.windowPosition ? { ...this.settings.windowPosition } : { x: 0, y: 0 };
    this.shellSize = clampWindowSize(this.settings.windowSize || WINDOW_DEFAULT);
  }

  mount() {
    const button = (cmd, tip, glyph, extra = "") => `<button type="button" class="icon-btn${extra}" data-cmd="${cmd}" data-gui="${extra ? "window-control" : "corner-button"}" data-i18n-title="${tip}">${icon(glyph)}</button>`;
    this.root.innerHTML = `
      <div class="app-frame" data-gui="window" data-host="${this.platform.kind || "web"}" data-maximized="false" data-minimized="false">
        <div class="window-shell" data-gui="shell">
          <div class="wallpaper" data-gui="wallpaper"></div>
          <div class="shell-top" data-gui="drag-region">
            <div class="titlebar" data-gui="titlebar">
              <img class="title-icon" src="../assets/icon.png" alt="" width="18" height="18" draggable="false">
              <span class="title-name" data-gui="window-title">${WINDOW_TITLE}</span>
              <span class="title-date" data-gui="title-date"></span>
            </div>
            <div class="corner-actions" data-gui="corner-actions">
              ${button("refresh", "tip.refresh", "refresh")}
              ${button("download", "tip.download", "save")}
              ${button("print", "tip.print", "print")}
              ${button("settings", "tip.settings", "settings")}
              <span class="corner-sep" aria-hidden="true"></span>
              ${button("minimize", "tip.minimize", "windowMin", " win-btn")}
              ${button("maximize", "tip.maximize", "windowMax", " win-btn")}
              ${button("close", "tip.close", "windowClose", " win-btn win-close")}
            </div>
          </div>
          <div id="content" class="content" data-gui="content"></div>
          <div class="status-bar" data-gui="status-bar"><span class="status-text" data-gui="status-text"></span></div>
          <div class="toast" data-gui="toast" role="status" aria-live="polite" hidden></div>
          <button type="button" class="resize-grip" data-gui="resize-grip" data-i18n-title="tip.resize">${gripIcon()}</button>
        </div>
      </div>
      <div id="overlay-root" data-gui="overlay"></div>`;
    this.frame = this.root.querySelector(".app-frame");
    this.shell = this.root.querySelector(".window-shell");
    this.overlay = this.root.querySelector("#overlay-root");
    this.content = this.root.querySelector("#content");
    this.statusBar = this.root.querySelector("[data-gui='status-text']");
    this.toast = this.root.querySelector(".toast");
    this.grip = this.root.querySelector(".resize-grip");
    this.wallpaper = this.root.querySelector(".wallpaper");
    this.popups = new PopupLayer(this.overlay);
    this.bind();
    this.detachDrag = attachWindowDrag(this.shell, (step) => this.onShellDrag(step));
    this.applyShellSize();
    if (typeof ResizeObserver === "function") {
      this.sizeObserver = new ResizeObserver(() => {
        this.applyTitleRoom();
        // On the next frame: moving cards here could bring or take a scrollbar, which changes
        // the size again inside the notice about it, and the browser reports that as an error.
        if (this.fitFrame) return;
        this.fitFrame = requestAnimationFrame(() => {
          this.fitFrame = 0;
          this.fitCards();
          this.fillAllRows();
        });
      });
      this.sizeObserver.observe(this.content);
    }
    if (typeof IntersectionObserver === "function") {
      this.nearObserver = new IntersectionObserver((changes) => changes.forEach((change) => this.setNear(change.target.dataset.section, change.isIntersecting)), { root: this.content, rootMargin: NEAR });
    }
    this.applyAll();
    this.platform.onMenuCommand?.((id) => this.run(id));
    this.platform.onRequestClose?.(() => this.requestClose());
    this.platform.onSecondInstance?.(() => this.tellAlreadyRunning());
    this.platform.onSettingsChanged?.((shared) => this.takeSharedSettings(shared));
    this.platform.onWindowsChanged?.((info) => this.takeWindowInfo(info));
    this.platform.onWindowState?.((state) => this.applyWindowState(state));
    this.platform.onPopupImmediate?.(async (msg) => {
      const patch = await this.handlePopupImmediate(msg);
      if (patch && msg.popupId) await this.platform.updatePopup?.(msg.popupId, patch);
    });
    if (this.options.reportGlobalErrors) {
      this.onWindowError = (event) => this.reportError(event.error || new Error(event.message || "Unknown error"), "window");
      this.onRejection = (event) => this.reportError(event.reason instanceof Error ? event.reason : new Error(String(event.reason)), "promise");
      window.addEventListener("error", this.onWindowError);
      window.addEventListener("unhandledrejection", this.onRejection);
    }
    this.ready = this.finishLoad();
  }

  async finishLoad() {
    try {
      const boot = await this.platform.windowBoot?.();
      if (boot) this.windowInfo = { ...this.windowInfo, ...boot };
      if (!this.platform.readSettingsSync && this.platform.readSettings) {
        const raw = await this.platform.readSettings();
        if (raw) this.settings = sanitizeSettings(raw);
      }
      this.shellSize = clampWindowSize(this.settings.windowSize || WINDOW_DEFAULT);
      if (this.settings.windowPosition) this.shellOffset = { ...this.settings.windowPosition };
      this.applyShellSize();
      if (this.settings.windowMaximized) this.applyWindowState({ maximized: true });
      await this.takeKept();
      this.applyAll();
      this.placementReady = true;
      if (this.pendingPlacement) {
        const pending = this.pendingPlacement;
        this.pendingPlacement = null;
        this.rememberWindowPlacement(pending);
      }
      if (this.options.autoLoad) {
        this.tickTimer = setInterval(() => this.tick(), TICK_MS);
        // The program kept the cards filled while this window rested: only what is due is read.
        void this.refresh({ freshFor: boot?.resumed ? this.settings.refreshMinutes * 60_000 : TICK_MS });
        this.keepCards();
      }
      if (boot?.command) void this.run(boot.command);
      // The font list takes a moment on Windows, and only Settings needs it.
      this.fonts = resolveFontList(await this.platform.listFonts());
      if (!this.fonts.includes(this.settings.fontFamily)) this.fonts.unshift(this.settings.fontFamily);
    } catch (error) {
      this.reportError(error, "startup");
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearInterval(this.tickTimer);
    clearTimeout(this.toastTimer);
    clearTimeout(this.dragTimer);
    clearTimeout(this.previewTimer);
    this.endResize?.();
    this.cardDrag = null;
    this.endCardDrag?.();
    this.detachDrag?.();
    this.popups?.closeAll();
    this.sizeObserver?.disconnect();
    this.nearObserver?.disconnect();
    this.closeMenu();
    this.unbind?.();
    if (this.onWindowError) window.removeEventListener("error", this.onWindowError);
    if (this.onRejection) window.removeEventListener("unhandledrejection", this.onRejection);
    this.root.innerHTML = "";
  }

  t(key, vars) {
    return formatMessage(this.i18n.t(key), vars);
  }

  get board() {
    return this.settings.defaultBoard;
  }

  /** The areas with a card in this window right now. */
  areas() {
    return shownAreas(this.board);
  }

  bind() {
    let suppressClick = null;
    const onPointerUp = (event) => {
      if (event.button != null && event.button !== 0) return;
      const button = event.target?.closest?.("[data-cmd]");
      if (!button || button.disabled || !this.frame.contains(button)) return;
      suppressClick = button;
      void this.run(button.dataset.cmd);
      setTimeout(() => {
        if (suppressClick === button) suppressClick = null;
      }, 50);
    };
    const onClick = (event) => {
      const button = event.target.closest("[data-cmd]");
      if (!button || button.disabled || !this.frame.contains(button)) return;
      if (suppressClick === button) {
        suppressClick = null;
        return;
      }
      void this.run(button.dataset.cmd);
    };
    const onContentClick = (event) => {
      // The board is also a drag handle, so the click that ends a drag is not a choice.
      if (this.suppressContentClick) return;
      const link = event.target.closest("[data-url]");
      if (link) {
        void this.openLink(link.dataset.url);
        return;
      }
      const chip = event.target.closest("[data-gui='site-chip']");
      if (chip) {
        this.setFilter(chip.dataset.area, chip.dataset.site);
        return;
      }
      const button = event.target.closest("[data-card-action]");
      const area = button?.closest("[data-section]")?.dataset.section;
      if (area) void this.run(`${button.dataset.cardAction}:${area}`);
    };
    const onWheel = (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      this.setZoom(this.settings.zoom + (event.deltaY < 0 ? 10 : -10));
    };
    const onContext = (event) => {
      event.preventDefault();
      const card = event.target.closest("[data-gui='card']");
      if (card && this.content.contains(card)) {
        const link = event.target.closest("[data-url]");
        this.menuTarget = link ? { url: link.dataset.url, title: link.querySelector(".news-title")?.textContent || "" } : null;
        this.openMenu("card", event, { area: card.dataset.section, url: link?.dataset.url || "" });
        return;
      }
      this.openMenu("window", event);
    };
    /** Grabbing the window's own picture must not drop it back as a new background. */
    const onDragStart = () => {
      this.draggingOwnContent = true;
    };
    const onDragEnd = () => {
      this.draggingOwnContent = false;
      this.frame.classList.remove("drop-active");
    };
    const onDragOver = (event) => {
      event.preventDefault();
      if (!this.draggingOwnContent) this.frame.classList.add("drop-active");
    };
    const onDragLeave = () => this.frame.classList.remove("drop-active");
    const onDrop = (event) => {
      event.preventDefault();
      this.frame.classList.remove("drop-active");
      if (this.draggingOwnContent) {
        this.draggingOwnContent = false;
        return;
      }
      void this.handleDroppedFiles(event.dataTransfer?.files);
    };
    const onTopDouble = (event) => {
      if (!event.target.closest("button")) void this.run("maximize");
    };
    const onImageError = (event) => {
      if (event.target?.tagName === "IMG") event.target.remove();
    };
    const onKey = (event) => this.onKey(event);
    const onPointer = (event) => {
      if (this.menuEl && !this.menuEl.contains(event.target)) this.closeMenu();
    };
    const onOnline = () => this.retryFailed(0);
    this.frame.addEventListener("pointerup", onPointerUp);
    this.frame.addEventListener("click", onClick);
    this.frame.addEventListener("wheel", onWheel, { passive: false });
    this.frame.addEventListener("dragstart", onDragStart);
    this.frame.addEventListener("dragend", onDragEnd);
    this.frame.addEventListener("dragover", onDragOver);
    this.frame.addEventListener("dragleave", onDragLeave);
    this.frame.addEventListener("drop", onDrop);
    this.shell.addEventListener("contextmenu", onContext);
    this.root.querySelector(".shell-top").addEventListener("dblclick", onTopDouble);
    this.grip.addEventListener("pointerdown", (event) => this.beginResize(event));
    this.content.addEventListener("pointerdown", (event) => this.beginCardDrag(event));
    this.content.addEventListener("click", onContentClick);
    this.content.addEventListener("error", onImageError, true);
    this.content.addEventListener("scroll", (event) => event.target.classList?.contains("news-rows") && this.fillRows(event.target.closest("[data-section]").dataset.section), true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("online", onOnline);
    this.unbind = () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("online", onOnline);
    };
  }

  onKey(event) {
    if (this.destroyed) return;
    if (event.key === "Escape") {
      if (this.menuEl) this.closeMenu();
      else if (this.focus && !this.overlay.querySelector(".popup")) void this.run("show-all");
      return;
    }
    if (event.key === "F5") {
      event.preventDefault();
      void this.run("refresh");
      return;
    }
    if (!(event.ctrlKey || event.metaKey)) return;
    const command = {
      z: event.shiftKey ? "redo" : "undo",
      y: "redo",
      c: "copy-headline",
      s: "download",
      p: "print",
      ",": "settings",
      0: "zoom-reset",
      "=": "zoom-in",
      "+": "zoom-in",
      "-": "zoom-out",
    }[event.key.toLowerCase()];
    // Text picked in a dialog's box is copied by the browser itself.
    if (!command || (command === "copy-headline" && event.target?.closest?.("input, textarea"))) return;
    event.preventDefault();
    if (command === "copy-headline") {
      const link = document.activeElement?.closest?.("[data-url]");
      this.menuTarget = link ? { url: link.dataset.url, title: link.querySelector(".news-title")?.textContent || "" } : null;
    }
    void this.run(command);
  }

  async run(id) {
    try {
      if (!id) return;
      const at = id.indexOf(":");
      const area = at > 0 ? id.slice(at + 1) : "";
      if (area) {
        if (!AREA_IDS.includes(area)) return;
        const onArea = {
          refresh: () => this.load([area], { force: true }),
          popout: () => this.showPanel(area),
          focus: () => this.setFocus(area),
          hide: () => this.hideArea(area),
        };
        await onArea[id.slice(0, at)]?.();
        return;
      }
      const actions = {
        undo: () => this.undo(),
        redo: () => this.redo(),
        refresh: () => this.refresh({ force: true }),
        print: () => this.openPrint(),
        download: () => this.saveBriefing(),
        settings: () => this.showSettings("general"),
        "choose-areas": () => this.showSettings("areas"),
        "choose-sites": () => this.showSettings("sites"),
        about: () => this.showAbout(),
        minimize: () => this.minimizeWindow(),
        maximize: () => this.toggleMaximize(),
        close: () => this.closeWindow(),
        exit: () => this.exitProgram(),
        "show-all": () => this.setFocus(""),
        "open-link": () => this.openLink(this.menuTarget?.url),
        "copy-link": () => this.copyText(this.menuTarget?.url),
        "copy-headline": () => this.copyText(this.menuTarget && `${this.menuTarget.title}\n${this.menuTarget.url}`),
        "new-window": () => this.openNewWindow(),
        "remove-window": () => this.removeWindow(),
        "close-other-windows": () => this.closeOtherWindows(),
        "arrange-cards": () => this.arrangeCardLayout(),
        "reset-card-layout": () => this.setLayout(null),
        "choose-wallpaper": () => this.chooseWallpaper(),
        "clear-wallpaper": () => this.setWallpaper("", ""),
        "zoom-in": () => this.setZoom(this.settings.zoom + 10),
        "zoom-out": () => this.setZoom(this.settings.zoom - 10),
        "zoom-reset": () => this.setZoom(100),
      };
      await actions[id]?.();
    } catch (error) {
      this.reportError(error, id);
    }
  }

  operationLabel(id) {
    if (!id) return "";
    const key = `cmd.${String(id).replace(/[-:](\w)/g, (_, ch) => ch.toUpperCase())}`;
    return Object.prototype.hasOwnProperty.call(DICT[this.settings.language] || DICT.ko, key) ? `${this.t(key)} (${id})` : String(id);
  }

  // -------------------------------------------------------------------------------------
  // Reading

  /** The choices a card was read with. A card whose choices changed is read again. */
  signature(area) {
    const { language, city, perSite, order } = this.settings;
    if (findArea(area).kind === "news") return JSON.stringify([area, language, perSite, order, boardSites(this.board, area)]);
    return JSON.stringify([area, language, area === "weather" ? city : ""]);
  }

  /** One card as the reader and the keeper know it: its area, its key and its choices. */
  cardFor(area) {
    const { language, city, perSite, order } = this.settings;
    return { area, key: this.signature(area), options: { sites: boardSites(this.board, area), perSite, order, language, city } };
  }

  /** The areas that need content: the ones with a card, and the ones open in a window of their own. */
  wantedAreas() {
    const shown = this.areas();
    return AREA_IDS.filter((area) => area !== "date" && (shown.includes(area) || this.panelIsOpen(area)));
  }

  /** Reads everything on show. A plain refresh leaves a card alone that was read a moment ago. */
  async refresh(options = {}) {
    return this.load(this.wantedAreas(), options);
  }

  /** Cards that were never read, or whose choices changed since. */
  async loadStale() {
    if (!this.options.autoLoad) return null;
    this.keepCards();
    return this.load(this.wantedAreas().filter((area) => this.signatures[area] !== this.signature(area)), { force: true });
  }

  /**
   * The choices changed: each card shows at once what already fits them. Headlines of a site
   * switched off go, and another city's weather goes, until the new reading is there.
   */
  fitEntries() {
    for (const area of AREA_IDS) {
      const signature = this.signature(area);
      if (this.signatures[area] === signature) continue;
      const known = this.known?.get(signature);
      if (known) {
        this.entries[area] = known;
        this.signatures[area] = signature;
        continue;
      }
      const entry = this.entries[area];
      if (!entry) continue;
      // What is left was not read with these choices, nor any longer with the old ones.
      this.signatures[area] = "";
      if (area === "weather") delete this.entries[area];
      if (entry.kind !== "news") continue;
      const chosen = boardSites(this.board, area);
      const items = (entry.items || []).filter((item) => chosen.includes(item.site));
      if (items.length || !entry.items?.length) this.entries[area] = { ...entry, items, sites: (entry.sites || []).filter((site) => chosen.includes(site.id)) };
      else delete this.entries[area];
    }
    // A site picked on a card that is no longer read would leave the card empty.
    for (const [area, site] of Object.entries(this.filters)) if (site && !boardSites(this.board, area).includes(site)) delete this.filters[area];
  }

  async load(areas, { force = false, freshFor = TICK_MS } = {}) {
    const now = this.now().getTime();
    const list = areas.filter((area) => {
      if (this.loading.get(area)?.signature === this.signature(area)) return false;
      const entry = this.entries[area];
      return force || !entry || entry.error || this.signatures[area] !== this.signature(area) || now - entry.time >= freshFor;
    });
    if (!list.length || this.destroyed) return;
    if (!this.progress) this.progress = { done: 0, total: 0 };
    this.progress.total += list.length;
    this.readings += 1;
    const reading = this.readings;
    for (const area of list) this.loading.set(area, { reading, signature: this.signature(area) });
    for (const area of list) this.updateNote(area);
    this.renderStatus();
    await Promise.all(
      list.map(async (area) => {
        const signature = this.signature(area);
        const entry = await this.reader.load(this.cardFor(area), (part) => {
          // Only a card with nothing to show yet fills up as the sites answer; others change once.
          if (this.destroyed || this.loading.get(area)?.reading !== reading || this.signatures[area] === signature || this.signature(area) !== signature || !part.items.length) return;
          this.entries[area] = part;
          this.updateArea(area);
        });
        if (this.destroyed) return;
        if (!entry.error) this.known?.set(signature, entry);
        // A newer reading with other choices has taken this card over.
        if (this.loading.get(area)?.reading === reading) {
          this.loading.delete(area);
          // The choices may have been taken back meanwhile: then this is not what the card shows.
          if (this.signature(area) === signature) {
            const same = this.signatures[area] === signature;
            this.entries[area] = same ? keepOld(this.entries[area], entry) : entry;
            this.signatures[area] = signature;
          }
          this.updateArea(area);
        }
        this.progress.done += 1;
        this.renderStatus();
      }),
    );
    if (this.destroyed || this.progress.done < this.progress.total) return;
    this.progress = null;
    this.lastRead = this.now().getTime();
    this.lastTry = this.lastRead;
    this.renderStatus();
    this.keepCards();
    if (!this.toldNoServer && Object.values(this.entries).some((entry) => entry?.error === "NO_SERVER")) {
      this.toldNoServer = true;
      this.showToast(this.t("msg.webProxy"));
    }
  }

  /** Once a minute: a new day, time to read again, or a card worth another try. */
  tick() {
    if (this.destroyed) return;
    const now = this.now();
    this.ticks = (this.ticks || 0) + 1;
    const day = now.toDateString();
    if (this.day !== day) {
      this.day = day;
      this.renderTitle();
      this.updateArea("date");
      void this.refresh({ force: true });
      return;
    }
    if (this.progress) return;
    if (now.getTime() - this.lastRead >= this.settings.refreshMinutes * 60_000) {
      void this.refresh({ force: true });
      return;
    }
    this.retryFailed(RETRY_MS);
    if (this.ticks % AGO_TICKS === 0 && !document.hidden) for (const area of this.wantedAreas()) this.updateArea(area);
  }

  retryFailed(after) {
    if (this.now().getTime() - (this.lastTry || 0) < after) return;
    const failed = this.wantedAreas().filter((area) => this.entries[area]?.error);
    if (failed.length) void this.load(failed, { force: true });
  }

  /** What is known already for these cards: from before this window rested, or the last run. */
  async takeKept() {
    const keys = new Map(AREA_IDS.map((area) => [this.signature(area), area]));
    const kept = (await this.platform.keptAreas?.([...keys.keys()])) || {};
    for (const [key, entry] of Object.entries(kept)) {
      const area = keys.get(key);
      this.entries[area] = entry;
      this.signatures[area] = key;
      this.lastRead = Math.max(this.lastRead, entry.time || 0);
    }
  }

  /** Tells the program what this window shows, for when it is hidden and for the next start. */
  keepCards() {
    // Choices tried out in Settings are not kept before OK.
    if (this.settingsSession) return;
    const cards = this.wantedAreas().map((area) => this.cardFor(area));
    // Only what was read with the choices it is kept under.
    const entries = Object.fromEntries(cards.filter((card) => this.signatures[card.area] === card.key).map((card) => [card.area, this.entries[card.area]]));
    void this.platform.keepAreas?.({ cards, minutes: this.settings.refreshMinutes, entries });
  }

  // -------------------------------------------------------------------------------------
  // Drawing

  /** What every card needs to draw itself. */
  view() {
    return {
      t: (key, vars) => this.t(key, vars),
      language: this.settings.language,
      now: this.now().getTime(),
      thumbnails: this.settings.thumbnails,
      city: this.settings.city,
      filters: this.filters,
      loading: this.loading,
    };
  }

  /**
   * The placed cards as drawn: the areas on show, each with a place. At the width they were
   * placed for they stand exactly there; at any other they flow to fill the window.
   */
  shownLayout() {
    const width = this.cardArea()?.width || 0;
    const layout = layoutFor(this.board.layout, this.areas(), width || WINDOW_DEFAULT.width - 20);
    // A scrollbar coming or going is not the window changing size.
    if (!layout || !width || Math.abs(width - this.board.width) <= SCROLLBAR) return layout;
    return reflowCards(layout, width);
  }

  renderBoard() {
    if (this.destroyed) return;
    // A card being dragged is a live element under the pointer: draw again after the drop.
    if (this.cardDrag) {
      this.cardDrag.pending = true;
      return;
    }
    this.fitEntries();
    const areas = this.areas();
    // Other areas were chosen: show them, not the one area that was alone in the window.
    if (this.drawnAreas != null && this.drawnAreas !== areas.join()) this.focus = "";
    this.drawnAreas = areas.join();
    const kept = this.keepScroll();
    const layout = this.focus ? null : this.shownLayout();
    this.content.innerHTML = renderBoard({ areas, entries: this.entries, layout, extent: layout ? layoutExtent(layout) : null, focus: this.focus }, { ...this.view(), shown: this.shown, isFar: (area) => this.isFar(area) });
    this.content.dataset.view = this.focus ? "focus" : layout ? "free" : "grid";
    this.nearObserver?.disconnect();
    for (const card of this.content.querySelectorAll("[data-gui='card']")) this.nearObserver?.observe(card);
    this.gridWidth = 0;
    this.spreadGrid();
    this.applyCardFonts();
    this.markOpened(this.content);
    this.fillAllRows();
    this.restoreScroll(kept);
    this.renderStatus();
  }

  /** Draws more headlines while a card has room for them or its end is near. */
  fillRows(area) {
    const rows = this.cardOf(area)?.querySelector(".news-rows");
    const total = visibleItems(this.entries[area], this.filters[area]).length;
    if (!rows) return;
    let drawn = rows.querySelectorAll(".news-row").length;
    while (drawn < total && rows.scrollTop + rows.clientHeight + 300 >= rows.scrollHeight) {
      const next = Math.min(total, drawn + FIRST_ROWS);
      rows.insertAdjacentHTML("beforeend", renderMoreRows(area, this.entries[area], this.view(), drawn, next));
      drawn = next;
    }
    this.shown[area] = Math.max(FIRST_ROWS, drawn);
    this.markOpened(rows);
  }

  fillAllRows() {
    for (const card of this.content.querySelectorAll('[data-kind="news"]')) this.fillRows(card.dataset.section);
  }

  /** Shares the cards out over the grid's rows so that no row is partly empty. */
  spreadGrid() {
    const board = this.content.querySelector(".overview:not(.is-free, .is-focus)");
    const width = this.cardArea()?.width;
    if (!board || !width || width === this.gridWidth) return;
    this.gridWidth = width;
    const cards = [...board.children];
    const { columns, spans } = gridSpans(cards.length, width);
    board.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    cards.forEach((card, index) => {
      card.style.gridColumn = `span ${spans[index]}`;
    });
  }

  keepScroll() {
    const kept = { top: this.content.scrollTop, left: this.content.scrollLeft, rows: {}, chips: {} };
    for (const card of this.content.querySelectorAll("[data-gui='card']")) {
      kept.rows[card.dataset.section] = card.querySelector("[data-gui='rows']")?.scrollTop || 0;
      kept.chips[card.dataset.section] = card.querySelector("[data-gui='chips']")?.scrollLeft || 0;
    }
    return kept;
  }

  restoreScroll(kept) {
    for (const card of this.content.querySelectorAll("[data-gui='card']")) {
      const [rows, chips] = [card.querySelector("[data-gui='rows']"), card.querySelector("[data-gui='chips']")];
      if (rows && kept.rows[card.dataset.section]) rows.scrollTop = kept.rows[card.dataset.section];
      if (chips && kept.chips[card.dataset.section]) chips.scrollLeft = kept.chips[card.dataset.section];
    }
    this.content.scrollTop = kept.top;
    this.content.scrollLeft = kept.left;
  }

  cardOf(area) {
    return this.content.querySelector(`[data-gui='card'][data-section="${area}"]`);
  }

  isFar(area) {
    return Boolean(this.nearObserver) && !this.focus && !this.near.has(area);
  }

  /** A card came near the window and is drawn, or left it and gives its rows and pictures back. */
  setNear(area, near) {
    if (this.destroyed || near === this.near.has(area)) return;
    if (near) {
      this.near.add(area);
      this.drawBody(area, this.listTop[area] || 0);
      return;
    }
    const body = this.cardOf(area)?.querySelector("[data-gui='panel']");
    // A card alone in the window, or one being dragged, is on screen whatever the notice says.
    if (!body || this.focus || this.cardDrag?.section === area) return;
    this.near.delete(area);
    this.listTop[area] = body.querySelector("[data-gui='rows']")?.scrollTop || 0;
    body.innerHTML = "";
  }

  /** Fills a card, with its list scrolled to `top`. */
  drawBody(area, top) {
    const body = this.cardOf(area)?.querySelector("[data-gui='panel']");
    if (!body || this.isFar(area)) return;
    const left = body.querySelector("[data-gui='chips']")?.scrollLeft || 0;
    body.innerHTML = renderAreaBody(area, this.entries[area], { ...this.view(), shown: this.shown });
    this.markOpened(body);
    const [rows, chips] = [body.querySelector("[data-gui='rows']"), body.querySelector("[data-gui='chips']")];
    if (rows) rows.scrollTop = top;
    if (chips) chips.scrollLeft = left;
    if (this.entries[area]?.kind === "news") this.fillRows(area);
  }

  /** New content for one area: its card here, and its own window if one is open. */
  updateArea(area, { toTop = false } = {}) {
    if (this.destroyed) return;
    const view = this.view();
    if (toTop) delete this.shown[area];
    if (toTop) this.listTop[area] = 0;
    this.drawBody(area, toTop ? 0 : this.cardOf(area)?.querySelector("[data-gui='rows']")?.scrollTop || 0);
    this.updateNote(area);
    if (this.panelIsOpen(area)) this.updatePanel(area, { markup: renderAreaBody(area, this.entries[area], view), note: areaNote(area, this.entries[area], view), toTop });
  }

  updateNote(area) {
    const note = areaNote(area, this.entries[area], this.view());
    const card = this.cardOf(area);
    if (card) {
      card.querySelector("[data-gui='card-note']").textContent = note;
      card.classList.toggle("is-loading", this.loading.has(area));
    }
    if (this.loading.has(area)) this.updatePanel(area, { note });
  }

  markOpened(root) {
    for (const link of root.querySelectorAll("[data-url]")) if (this.opened.has(link.dataset.url)) link.classList.add("is-read");
  }

  renderTitle() {
    const date = this.now().toLocaleDateString(this.settings.language === "en" ? "en-US" : "ko-KR", { month: "long", day: "numeric", weekday: "long" });
    this.root.querySelector("[data-gui='title-date']").textContent = date;
    document.title = WINDOW_TITLE;
  }

  renderStatus() {
    if (this.destroyed) return;
    const text = statusText({ areas: this.areas(), entries: this.entries, progress: this.progress, lastRead: this.lastRead }, this.view());
    this.statusBar.textContent = text;
    this.statusBar.title = text;
    this.frame.dataset.reading = String(Boolean(this.progress));
  }

  showToast(text) {
    if (!this.toast || this.destroyed) return;
    this.toast.textContent = text;
    this.toast.hidden = false;
    this.toast.dataset.visible = "true";
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      if (!this.toast) return;
      this.toast.dataset.visible = "false";
      this.toast.hidden = true;
    }, TOAST_MS);
  }

  applyAll() {
    this.day = this.now().toDateString();
    this.i18n.setLanguage(this.settings.language);
    document.documentElement.lang = this.settings.language;
    this.applyTheme();
    this.applyFont();
    this.applyZoom();
    this.applyWallpaper();
    this.applyI18n();
    this.renderBoard();
    this.updatePanels();
  }

  applyI18n() {
    this.root.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const text = this.t(el.dataset.i18nTitle);
      el.title = text;
      el.setAttribute("aria-label", text);
    });
    this.renderTitle();
  }

  applyTheme(draft = {}) {
    const theme = draft.theme && isTheme(draft.theme) ? draft.theme : this.settings.theme;
    const custom = draft.customTheme ? sanitizeCustomTheme(draft.customTheme) : this.settings.customTheme;
    const transparency = draft.transparency != null && draft.transparency !== "" ? clamp(draft.transparency, 0, 100) : this.settings.transparency;
    const colors = themeColors(theme, custom);
    const vars = themeVars(colors, transparency);
    applyThemeVars(document.documentElement, vars, colors.mode);
    this.themeState = { vars, mode: colors.mode };
    this.platform.broadcastTheme?.({ vars, mode: colors.mode, theme, customTheme: custom, transparency });
    this.applyWallpaper(this.wallpaperOpacityPreview ?? this.settings.backgroundOpacity);
    this.frame.dataset.theme = theme;
    this.frame.dataset.mode = colors.mode;
    this.frame.dataset.transparency = String(transparency);
    document.documentElement.dataset.theme = theme;
    this.themePreview = draft.theme || draft.customTheme || draft.transparency != null ? { theme, customTheme: custom, transparency } : null;
  }

  applyFont() {
    this.applyCardFonts();
    document.querySelectorAll('[data-popup="panel"] [data-gui="panel"]').forEach((panel) => applyFontRoles(panel, surfaceFonts(this.settings.fonts, panelFontSurface(panel.dataset.panelKind))));
    const font = this.fontSettings();
    const key = JSON.stringify(font);
    if (key === this.fontBroadcast) return;
    this.fontBroadcast = key;
    this.platform.broadcastTheme?.({ font, fonts: this.settings.fonts });
  }

  applyCardFonts() {
    this.content.querySelectorAll("[data-gui='panel']").forEach((panel) => applyFontRoles(panel, surfaceFonts(this.settings.fonts, panelFontSurface(panel.dataset.panelKind))));
  }

  /** The font part of the settings, as the popups and panels take it. */
  fontSettings() {
    const font = {
      fontFamily: this.settings.fontFamily,
      fontSize: this.settings.fontSize,
      fontStyle: this.settings.fontStyle,
      fonts: this.settings.fonts,
    };
    for (const flag of FONT_FLAGS) font[flag] = Boolean(this.settings[flag]);
    return font;
  }

  applyZoom() {
    this.content.dataset.zoom = String(this.settings.zoom);
    this.content.style.zoom = String(this.settings.zoom / 100);
  }

  applyWallpaper(opacity = this.settings.backgroundOpacity) {
    const savedImage = this.settings.backgroundImage || "";
    const image = this.wallpaperImagePreview != null ? this.wallpaperImagePreview : savedImage;
    const value = clamp(opacity, 0, 100);
    paintWallpaper(this.wallpaper, image, value);
    document.querySelectorAll('[data-popup="panel"] [data-gui="wallpaper"]').forEach((layer) => paintWallpaper(layer, image, value));
    const key = `${image}\n${value}`;
    if (key === this.wallpaperBroadcast) return;
    this.wallpaperBroadcast = key;
    this.platform.broadcastWallpaper?.({ image, opacity: value });
  }

  // -------------------------------------------------------------------------------------
  // What the reader does

  setFilter(area, site) {
    if (!NEWS_AREAS.includes(area)) return;
    this.filters[area] = this.filters[area] === site ? "" : site || "";
    this.updateArea(area, { toTop: true });
  }

  async openLink(url) {
    if (!/^https?:\/\//i.test(url || "")) return;
    this.opened.add(url);
    try {
      localStorage.setItem(OPENED_KEY, JSON.stringify([...this.opened].slice(-OPENED_MAX)));
    } catch {
      /* only the dimming after the next start is lost */
    }
    this.markOpened(this.content);
    await this.platform.openExternal(url);
  }

  async copyText(text) {
    if (!text) return;
    if (this.platform.writeClipboard) await this.platform.writeClipboard(text);
    else await navigator.clipboard?.writeText?.(text);
    this.showToast(this.t("msg.copied"));
  }

  setFocus(area) {
    this.focus = area;
    this.renderBoard();
    this.content.scrollTop = 0;
  }

  hideArea(area) {
    if (!this.areas().includes(area)) return;
    this.changeBoard({ hidden: [...this.board.hidden, area] });
    this.showToast(this.t("msg.hidden", { n: areaName(area, (key) => this.t(key)) }));
  }

  /** A change to this window's board that one Undo takes back. */
  changeBoard(change) {
    const before = cloneBoard(this.board);
    const after = sanitizeBoard({ ...before, ...change });
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    this.pushUndo({ undo: () => this.setBoard(before), redo: () => this.setBoard(after) });
    this.setBoard(after);
  }

  setBoard(board) {
    this.settings.defaultBoard = sanitizeBoard(cloneBoard(board));
    this.renderBoard();
    void this.loadStale();
    void this.persist();
  }

  pushUndo(command) {
    this.history.push(command);
  }

  undo() {
    this.history.undo();
  }

  redo() {
    this.history.redo();
  }

  setZoom(value) {
    const next = clamp(Math.round(Number(value)), 50, 200);
    if (this.settings.zoom === next) return;
    this.settings.zoom = next;
    this.applyZoom();
    this.fitCards();
    void this.persist();
  }

  // -------------------------------------------------------------------------------------
  // Moving and resizing cards

  setLayout(layout) {
    this.endCardDrag?.();
    this.changeBoard({ layout });
  }

  /**
   * Each card of the overview carries two markers: four lines left of its
   * icon move it, the dots at its bottom-right corner resize it. The first
   * move takes every card's place from the grid; after that they stay put.
   */
  beginCardDrag(event) {
    if (event.button != null && event.button !== 0) return;
    if (this.focus || this.cardDrag) return;
    // The four lines, the corner dots, any edge, or any empty part of the card's title bar (its buttons stay buttons).
    const marker = event.target?.closest?.("[data-gui='overview-move'], [data-gui='overview-resize'], [data-gui='overview-edge']");
    const bar = marker || event.target?.closest?.("button") ? null : event.target?.closest?.("[data-card-move]");
    const handle = marker || bar;
    const section = handle?.closest("[data-gui='card']")?.dataset.section;
    const board = handle?.closest("[data-gui='overview']");
    if (!section || !board) return;
    if (bar) {
      // A press on the title bar is still just a click until the pointer travels a little.
      const from = { x: event.clientX ?? 0, y: event.clientY ?? 0 };
      const watch = (next) => {
        if (Math.hypot((next.clientX ?? 0) - from.x, (next.clientY ?? 0) - from.y) < 4) return;
        stop();
        if (!this.focus && !this.cardDrag) this.startCardDrag(section, "move", board, from).move(next);
      };
      const stop = () => {
        document.removeEventListener("pointermove", watch);
        document.removeEventListener("pointerup", stop);
        document.removeEventListener("pointercancel", stop);
      };
      document.addEventListener("pointermove", watch);
      document.addEventListener("pointerup", stop);
      document.addEventListener("pointercancel", stop);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const kind = marker.dataset.gui === "overview-move" ? "move" : "resize";
    const edge = marker.dataset.gui === "overview-edge" && CARD_EDGES[marker.dataset.edge] ? marker.dataset.edge : "se";
    this.startCardDrag(section, kind, board, { x: event.clientX ?? 0, y: event.clientY ?? 0 }, edge);
  }

  /** Fixes the cards in place and follows the pointer from `from` until it is released. */
  startCardDrag(section, kind, board, from, edge = "se") {
    const zoom = (Number(this.settings.zoom) || 100) / 100;
    const layout = raiseCard(this.board.layout ? this.shownLayout() : this.measureCardLayout(board, zoom), section);
    // Draw the cards in their fixed places once, then move only the one being dragged.
    const before = { layout: this.board.layout, width: this.board.width };
    const width = this.cardArea()?.width || 0;
    Object.assign(this.settings.defaultBoard, { layout, width });
    this.renderBoard();
    const card = this.content.querySelector(`[data-gui='card'][data-section="${section}"]`);
    const page = this.content.querySelector("[data-gui='overview']");
    if (!card || !page) return { move() {} };
    const start = { x: from.x, y: from.y, rect: { ...layout[section] } };
    const drag = { section, kind, pending: false };
    this.cardDrag = drag;
    card.classList.add("is-dragging");
    this.content.classList.add(kind === "move" ? "is-card-moving" : "is-card-resizing");
    // The pointer keeps the edge's own resize shape until the card is let go.
    this.content.style.setProperty("--card-cursor", kind === "move" ? "grabbing" : CARD_EDGES[edge]);
    const move = (next) => {
      const dx = ((next.clientX ?? 0) - start.x) / zoom;
      const dy = ((next.clientY ?? 0) - start.y) / zoom;
      const rect = kind === "move" ? movedCard(start.rect, dx, dy) : resizedEdge(start.rect, edge, dx, dy);
      layout[section] = rect;
      card.style.left = `${rect.x}px`;
      card.style.top = `${rect.y}px`;
      card.style.width = `${rect.width}px`;
      card.style.height = `${rect.height}px`;
      const extent = layoutExtent(layout);
      page.style.width = `${extent.width}px`;
      page.style.height = `${extent.height}px`;
    };
    const up = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      this.endCardDrag = null;
      if (this.cardDrag !== drag) return;
      this.cardDrag = null;
      this.content.classList.remove("is-card-moving", "is-card-resizing");
      this.content.style.removeProperty("--card-cursor");
      this.noteDrag();
      // Placed cards keep the places of the areas that are hidden now.
      Object.assign(this.settings.defaultBoard, before);
      this.changeBoard({ layout: { ...before.layout, ...layout }, width });
      if (drag.pending) this.renderBoard();
    };
    this.endCardDrag = up;
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    return { move };
  }

  /** Every card's place as the grid has it now, in the content's own pixels. */
  measureCardLayout(board, zoom = 1) {
    const origin = board.getBoundingClientRect();
    const layout = {};
    [...board.querySelectorAll("[data-gui='card']")].forEach((card, index) => {
      const box = card.getBoundingClientRect();
      // A page without layout (tests) has no boxes: lay the cards out three to a row.
      const rect =
        box.width > 0 && box.height > 0
          ? { x: (box.left - origin.left) / zoom, y: (box.top - origin.top) / zoom, width: box.width / zoom, height: box.height / zoom }
          : { x: (index % 3) * (CARD_MIN.width + 130), y: Math.floor(index / 3) * (CARD_MIN.height + 170), width: CARD_MIN.width + 120, height: CARD_MIN.height + 160 };
      layout[card.dataset.section] = { ...sanitizeCardRect(rect), z: index + 1 };
    });
    return layout;
  }

  /**
   * The room the cards have: the content area inside its padding, in the
   * content's own (zoomed) pixels. Null before the page has a layout.
   */
  cardArea() {
    const content = this.content;
    if (!content || !(content.clientWidth > 0) || !(content.clientHeight > 0)) return null;
    const style = typeof getComputedStyle === "function" ? getComputedStyle(content) : null;
    const pad = (name) => parseFloat(style?.[name]) || 0;
    // clientWidth leaves out a scrollbar, and is already in the zoomed content's own pixels.
    return {
      width: Math.floor(content.clientWidth - pad("paddingLeft") - pad("paddingRight")),
      height: Math.floor(content.clientHeight - pad("paddingTop") - pad("paddingBottom")),
    };
  }

  /** The placed cards line up in rows, in the order they now stand, and fill the width. */
  arrangeCardLayout() {
    if (!this.board.layout) return;
    const width = this.cardArea()?.width || 0;
    this.endCardDrag?.();
    this.changeBoard({ layout: { ...this.board.layout, ...reflowCards(this.shownLayout(), width) }, width });
  }

  /** The window changed size: the cards take their new places while it is still being dragged. */
  fitCards() {
    if (this.destroyed || this.focus || this.cardDrag) return;
    this.spreadGrid();
    const board = this.content.querySelector(".overview.is-free");
    const layout = board && this.shownLayout();
    if (!layout) return;
    for (const card of board.children) {
      const rect = layout[card.dataset.section];
      if (rect) Object.assign(card.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    }
    const extent = layoutExtent(layout);
    Object.assign(board.style, { width: `${extent.width}px`, height: `${extent.height}px` });
  }

  // -------------------------------------------------------------------------------------
  // An area in a window of its own

  inPagePanel(area) {
    return document.querySelector(`[data-popup="panel"][data-panel-kind="${area}"]`);
  }

  panelIsOpen(area) {
    return Boolean(this.platform.panelPopups?.[area] || this.inPagePanel(area));
  }

  updatePanel(area, patch) {
    const el = this.inPagePanel(area);
    if (el) {
      el._update(patch);
      this.markOpened(el);
    }
    const id = this.platform.panelPopups?.[area];
    if (id) void this.platform.updatePopup?.(id, patch);
  }

  /** The settings changed: every area open in its own window is drawn again with them. */
  updatePanels() {
    const view = this.view();
    for (const area of AREA_IDS) {
      if (this.panelIsOpen(area)) this.updatePanel(area, { title: areaName(area, view.t), markup: renderAreaBody(area, this.entries[area], view), note: areaNote(area, this.entries[area], view) });
    }
  }

  async showPanel(area) {
    if (!findArea(area)) return null;
    const view = this.view();
    const spec = buildPanelSpec({
      panel: area,
      markup: renderAreaBody(area, this.entries[area], view),
      note: areaNote(area, this.entries[area], view),
      transparency: this.settings.transparency,
      backgroundImage: this.settings.backgroundImage,
      backgroundOpacity: this.wallpaperOpacityPreview ?? this.settings.backgroundOpacity,
      t: view.t,
    });
    const closed = this.openPopup(spec, { immediate: (msg) => this.handlePopupImmediate(msg) });
    // An area this window hides was never read.
    setTimeout(() => {
      if (!this.destroyed) void this.loadStale();
    }, 0);
    return closed;
  }

  // -------------------------------------------------------------------------------------
  // The window

  async minimizeWindow() {
    await this.platform.windowControl?.("minimize");
    if (this.platform.nativeWindow) return;
    this.applyWindowState({ minimized: !this.minimized, maximized: this.maximized });
  }

  async toggleMaximize() {
    await this.platform.windowControl?.("maximize");
    if (this.platform.nativeWindow) return;
    this.applyWindowState({ maximized: !this.maximized, minimized: false });
  }

  applyWindowState(state = {}) {
    if (this.destroyed) return;
    const nextMaximized = state.maximized === undefined ? this.maximized : Boolean(state.maximized);
    const placementChanged = state.maximized !== undefined && nextMaximized !== Boolean(this.settings.windowMaximized);
    this.maximized = nextMaximized;
    this.minimized = Boolean(state.minimized);
    this.frame.dataset.maximized = String(this.maximized);
    this.frame.dataset.minimized = String(this.minimized);
    const button = this.root.querySelector('[data-cmd="maximize"]');
    if (button) {
      const key = this.maximized ? "tip.restore" : "tip.maximize";
      button.innerHTML = icon(this.maximized ? "windowRestore" : "windowMax");
      button.dataset.i18nTitle = key;
      button.title = this.t(key);
      button.dataset.tip = button.title;
      button.setAttribute("aria-label", button.title);
    }
    this.grip.hidden = this.maximized || this.minimized;
    this.applyShellSize();
    if (placementChanged) this.rememberWindowPlacement({ maximized: this.maximized });
  }

  applyShellSize() {
    const native = Boolean(this.platform.nativeWindow);
    this.shell.dataset.sized = native || this.maximized ? "fill" : "fixed";
    if (native || this.maximized) {
      this.shell.style.removeProperty("width");
      this.shell.style.removeProperty("height");
      this.shell.style.removeProperty("transform");
    } else {
      this.shell.style.width = `${this.shellSize.width}px`;
      this.shell.style.height = this.minimized ? "" : `${this.shellSize.height}px`;
      this.shell.style.transform = this.shellOffset.x || this.shellOffset.y ? `translate(${this.shellOffset.x}px, ${this.shellOffset.y}px)` : "";
    }
    this.applyTitleRoom();
  }

  applyTitleRoom() {
    const measured = this.platform.nativeWindow ? this.frame.clientWidth || 0 : 0;
    const width = measured > 0 ? measured : this.shellSize.width;
    this.frame.dataset.titleText = showsTitleText(width) ? "shown" : "hidden";
    this.frame.dataset.titleDate = showsTitleDate(width) ? "shown" : "hidden";
    this.frame.dataset.compact = String(isCompactWidth(width));
  }

  rememberWindowPlacement(bounds) {
    if (!bounds || typeof bounds !== "object") return;
    if (!this.placementReady) {
      this.pendingPlacement = { ...this.pendingPlacement, ...bounds };
      return;
    }
    let changed = false;
    if (Number.isFinite(Number(bounds.width)) && Number.isFinite(Number(bounds.height))) {
      this.shellSize = clampWindowSize({ width: bounds.width, height: bounds.height });
      this.settings.windowSize = { ...this.shellSize };
      changed = true;
    }
    if (Number.isFinite(Number(bounds.x)) && Number.isFinite(Number(bounds.y))) {
      this.settings.windowPosition = { x: Math.round(Number(bounds.x)), y: Math.round(Number(bounds.y)) };
      if (!this.platform.nativeWindow) this.shellOffset = { ...this.settings.windowPosition };
      changed = true;
    }
    if (typeof bounds.maximized === "boolean" && this.settings.windowMaximized !== bounds.maximized) {
      this.settings.windowMaximized = bounds.maximized;
      changed = true;
    }
    if (changed) void this.persist();
  }

  onShellDrag(step) {
    if (this.maximized || this.minimized) return;
    if (this.platform.nativeWindow) {
      void Promise.resolve(this.platform.moveWindow?.(step)).then((bounds) => {
        if (step.phase !== "end") return;
        this.noteDrag();
        this.rememberWindowPlacement(bounds);
      });
      return;
    }
    if (step.phase === "start") {
      this.dragOrigin = { ...this.shellOffset };
      return;
    }
    if (step.phase === "end") {
      this.noteDrag();
      this.rememberWindowPlacement({ x: this.shellOffset.x, y: this.shellOffset.y, width: this.shellSize.width, height: this.shellSize.height });
      return;
    }
    if (step.phase !== "move") return;
    const origin = this.dragOrigin || this.shellOffset;
    this.shellOffset = { x: origin.x + step.dx, y: origin.y + step.dy };
    this.shell.style.transform = `translate(${this.shellOffset.x}px, ${this.shellOffset.y}px)`;
  }

  noteDrag() {
    this.suppressContentClick = true;
    clearTimeout(this.dragTimer);
    this.dragTimer = setTimeout(() => {
      this.suppressContentClick = false;
    }, 150);
  }

  beginResize(event) {
    if (event.button != null && event.button !== 0) return;
    if (this.maximized || this.minimized) return;
    event.preventDefault();
    this.endResize?.();
    const native = Boolean(this.platform.nativeWindow);
    const start = { x: event.screenX ?? event.clientX ?? 0, y: event.screenY ?? event.clientY ?? 0, size: { ...this.shellSize } };
    this.frame.classList.add("is-resizing");
    try {
      this.grip.setPointerCapture?.(event.pointerId);
    } catch {
      /* synthetic pointer */
    }
    if (native) void this.platform.resizeWindow?.({ phase: "start" });
    const move = (next) => {
      const dx = (next.screenX ?? next.clientX ?? 0) - start.x;
      const dy = (next.screenY ?? next.clientY ?? 0) - start.y;
      if (native) {
        void this.platform.resizeWindow?.({ phase: "move", dx: Math.round(dx), dy: Math.round(dy) });
        return;
      }
      this.shellSize = clampWindowSize({ width: start.size.width + dx, height: start.size.height + dy });
      this.applyShellSize();
    };
    const up = () => {
      this.endResize?.();
      if (native) {
        void Promise.resolve(this.platform.resizeWindow?.({ phase: "end" })).then((bounds) => this.rememberWindowPlacement(bounds));
        return;
      }
      this.rememberWindowPlacement({ ...this.shellSize, x: this.shellOffset.x, y: this.shellOffset.y });
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    this.endResize = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      this.frame.classList.remove("is-resizing");
      this.endResize = null;
    };
  }

  /** A second launch leaves at once; this copy says so, since its windows may be hidden in the tray. */
  async tellAlreadyRunning() {
    await this.platform.messageBox?.({
      title: WINDOW_TITLE,
      message: this.t("msg.alreadyRunning"),
      detail: this.t("msg.alreadyRunningHint"),
      ok: this.t("btn.ok"),
    });
  }

  async requestClose() {
    this.popups?.closeAll();
    this.closeMenu();
    await this.persist();
    this.closed = true;
    this.destroy();
    await this.platform.confirmQuit?.();
    return "closed";
  }

  /**
   * The close button. On the desktop the window is only put away - the program
   * stays in the tray and quits from there - and the board is already saved.
   */
  async closeWindow() {
    if (!this.platform.nativeWindow) return this.requestClose();
    this.popups?.closeAll();
    this.closeMenu();
    await this.persist();
    await this.platform.windowControl?.("hide");
    return "hidden";
  }

  /** Exit from a menu ends the whole program, every window with it. */
  async exitProgram() {
    if (!this.platform.nativeWindow) return this.requestClose();
    await this.persist();
    await this.platform.confirmQuit?.();
    return "closed";
  }

  async openNewWindow() {
    const opened = this.platform.newWindow ? await this.platform.newWindow() : false;
    if (!opened) this.showToast(this.t("msg.windowLimit"));
    return Boolean(opened);
  }

  /** An extra window can be removed; its board goes with it. The last window stays. */
  async removeWindow() {
    if (!this.platform.removeWindow || this.windowInfo.primary !== false) return false;
    const answer = await this.openPopup(buildRemoveWindowSpec((key, vars) => this.t(key, vars)));
    if (answer?.action !== "ok") return false;
    this.closed = true;
    this.destroy();
    return Boolean(await this.platform.removeWindow());
  }

  /**
   * Drop every window except this one. A created window that asks becomes the
   * window that remains, so deleting can continue until a single window is left.
   */
  async closeOtherWindows() {
    if (!this.platform.closeOtherWindows || (this.windowInfo.windowCount || 1) < 2) return false;
    const answer = await this.openPopup(buildCloseOtherWindowsSpec((key, vars) => this.t(key, vars)));
    if (answer?.action !== "ok") return false;
    const closed = Boolean(await this.platform.closeOtherWindows());
    if (closed) this.takeWindowInfo({ windowCount: 1, primary: true, canAddWindow: true });
    return closed;
  }

  /** How many windows are open, and whether this one is the first. */
  takeWindowInfo(info) {
    if (!info || typeof info !== "object" || this.destroyed) return;
    if (info.windowCount != null) this.windowInfo.windowCount = Math.max(1, Math.round(Number(info.windowCount) || 1));
    if (info.primary != null) this.windowInfo.primary = Boolean(info.primary);
    if (info.canAddWindow != null) this.windowInfo.canAddWindow = Boolean(info.canAddWindow);
  }

  /**
   * Another window changed a shared setting. This window takes it but keeps its own
   * board and rectangle, and does not write it back - the other window did.
   */
  takeSharedSettings(shared) {
    if (!shared || typeof shared !== "object" || this.destroyed) return;
    const take = (settings) => sanitizeSettings({ ...shared, ...Object.fromEntries(WINDOW_FIELDS.map((field) => [field, settings[field]])) });
    if (this.settingsSession) {
      // This window shows what its own Settings has; Cancel goes back to the shared change.
      this.settingsSession.settings = take(this.settingsSession.settings);
      return;
    }
    this.settings = take(this.settings);
    this.applyAll();
    void this.loadStale();
  }

  // -------------------------------------------------------------------------------------
  // The briefing, on paper or as a file

  briefing(sections, count) {
    return buildPrintModel({ areas: sections, entries: this.entries, pageSetup: this.pageSetup, count, ctx: this.view() });
  }

  async openPrint() {
    const areas = this.areas();
    const chosen = this.printDraft?.sections?.filter((area) => areas.includes(area));
    this.printDraft = { areas, sections: chosen?.length ? chosen : areas, count: this.printDraft?.count ?? 10 };
    let model = this.briefing(this.printDraft.sections, this.printDraft.count);
    const answer = await this.openPopup(buildPrintSpec((key, vars) => this.t(key, vars), this.printDraft, model), {
      immediate: (msg) => {
        if (msg?.type !== "print-setup") return this.handlePopupImmediate(msg);
        const values = msg.values || {};
        this.printDraft = { areas, sections: values.sections || [], count: Number(values.count) || 0 };
        this.pageSetup = normalizeSetup(values);
        model = this.briefing(this.printDraft.sections, this.printDraft.count);
        return { pages: model.pages, pageSetup: model.pageSetup, html: model.html };
      },
    });
    if (answer?.action === "print") await this.platform.print({ html: answer.html || model.html, pageSetup: answer.pageSetup || this.pageSetup });
  }

  /** The cards of this window as one web page, every headline a link. */
  async saveBriefing() {
    if (!Object.keys(this.entries).length) throw new AppError(this.t("msg.nothingYet"), "", "NO_DATA");
    const now = this.now();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const saved = await this.platform.saveFile({ startDir: this.settings.lastDirectory, suggestedName: `MyOnul-${day}.html`, text: this.briefing(this.areas(), 0).html });
    if (!saved) return;
    if (saved.directory && saved.directory !== this.settings.lastDirectory) {
      this.settings.lastDirectory = saved.directory;
      void this.persist();
    }
    this.showToast(this.t("msg.saved"));
  }

  // -------------------------------------------------------------------------------------
  // Settings

  async showSettings(activeTab = "general") {
    const { language, refreshMinutes, perSite, order, city, thumbnails, startAtLogin, theme, customTheme, transparency, backgroundOpacity, backgroundName } = this.settings;
    const spec = buildSettingsSpec({
      t: (key, vars) => this.t(key, vars),
      language,
      fonts: this.fonts,
      activeTab,
      values: { language, refreshMinutes, perSite, order, city, thumbnails, startAtLogin, theme, customTheme, transparency, backgroundOpacity, backgroundName, board: cloneBoard(this.board), ...this.fontSettings() },
    });
    const handlers = { immediate: (msg) => this.handlePopupImmediate(msg) };
    // Already open: bring it forward; the first call still owns the session.
    if (this.settingsSession) return this.openPopup(spec, handlers);
    const session = { settings: structuredClone(this.settings), undo: [...this.history.undoStack], redo: [...this.history.redoStack] };
    this.settingsSession = session;
    this.known = new Map(AREA_IDS.filter((area) => this.entries[area] && this.signatures[area]).map((area) => [this.signatures[area], this.entries[area]]));
    let answer = null;
    try {
      answer = await this.openPopup(spec, handlers);
    } finally {
      this.settingsSession = null;
      clearTimeout(this.previewTimer);
    }
    if (this.destroyed) return answer;
    this.wallpaperOpacityPreview = null;
    this.wallpaperImagePreview = null;
    // OK and the close button keep what the window has been showing; Cancel and Escape put
    // the settings back as they were when the window opened.
    this.history.undoStack = session.undo;
    this.history.redoStack = session.redo;
    if (["ok", "close"].includes(answer?.action)) {
      // Closed by the system, the form sends nothing: what is shown already has its changes.
      const after = this.settingsFromForm(answer.values || {});
      // The system keeps this one, not the settings file, so tell it as well.
      await this.platform.setAutoStart?.(after.startAtLogin);
      this.pushUndo({ undo: () => this.replaceSettings(session.settings), redo: () => this.replaceSettings(after) });
      this.replaceSettings(after);
    } else {
      this.replaceSettings(session.settings);
    }
    this.known = null;
    return answer;
  }

  /** The settings the form describes, built on what the window shows now. */
  settingsFromForm(values) {
    const next = structuredClone(this.settings);
    for (const field of ["language", "refreshMinutes", "perSite", "order", "city", "thumbnails", "startAtLogin", "transparency", "backgroundOpacity"]) {
      if (values[field] != null && values[field] !== "") next[field] = values[field];
    }
    const board = cloneBoard(this.board);
    board.hidden = AREA_IDS.filter((area) => (values[`area-${area}`] == null ? board.hidden.includes(area) : !values[`area-${area}`]));
    for (const area of NEWS_AREAS) {
      board.off[area] = sitesFor(area).map((site) => site.id).filter((site) => (values[`site-${area}-${site}`] == null ? board.off[area]?.includes(site) : !values[`site-${area}-${site}`]));
    }
    next.defaultBoard = board;
    if (isTheme(values.theme)) next.theme = values.theme;
    if (values.customBg || values.customText || values.customAccent || values.customMode) {
      next.customTheme = sanitizeCustomTheme({ mode: values.customMode, bg: values.customBg, text: values.customText, accent: values.customAccent });
    }
    if (values.wallpaperEdited === "1") {
      next.backgroundImage = values.backgroundImage || "";
      next.backgroundName = values.backgroundName || "";
    }
    next.fonts = fontsFromForm(values, next);
    Object.assign(next, legacyFontFrom(next.fonts));
    return sanitizeSettings(next);
  }

  replaceSettings(next) {
    // Where the window stands is not something Undo or Cancel takes back.
    const { windowSize, windowPosition, windowMaximized } = this.settings;
    this.settings = sanitizeSettings({ ...structuredClone(next), windowSize, windowPosition, windowMaximized });
    this.applyAll();
    void this.loadStale();
    void this.persist();
  }

  async showAbout() {
    return this.openPopup(buildAboutSpec((key, vars) => this.t(key, vars)));
  }

  reportError(error, operation = "") {
    const info = normalizeError(error, { operation: this.operationLabel(operation), time: this.now() });
    this.lastError = info;
    try {
      const spec = this.decorate(buildErrorSpec(info, (key, vars) => this.t(key, vars)));
      const inWindow = () =>
        this.popups.open(spec, {
          copy: async (text) => {
            await this.writeClipboard(text);
            this.showToast(this.t("msg.copied"));
          },
        });
      this.errorShown =
        this.platform.nativePopups && this.platform.openPopup ? this.platform.openPopup(spec).catch(() => inWindow()) : inWindow();
    } catch (failure) {
      console.error(info, failure);
    }
    return info;
  }

  /** Something a dialog or an area's window asks for while it stays open. May answer with a patch for it. */
  async handlePopupImmediate(msg) {
    const own = this.nativeImmediate;
    if (own && ["print-setup"].includes(msg?.type)) return own(msg);
    const actions = {
      "open-link": () => this.openLink(msg.url),
      filter: () => this.setFilter(msg.area, msg.site),
      "refresh-area": () => void this.load([msg.area], { force: true }),
      "settings-preview": () => {
        if (!this.settingsSession) return;
        this.settings = this.settingsFromForm(msg.values || {});
        this.applyAll();
        // Several boxes ticked one after another are read once.
        clearTimeout(this.previewTimer);
        this.previewTimer = setTimeout(() => void this.loadStale(), PREVIEW_READ_MS);
      },
      "theme-preview": () => this.applyTheme({ theme: msg.theme, customTheme: msg.customTheme, transparency: msg.transparency }),
      "wallpaper-preview": () => {
        this.wallpaperImagePreview = typeof msg.image === "string" ? msg.image : "";
        this.wallpaperOpacityPreview = clamp(msg.opacity, 0, 100);
        this.applyWallpaper(this.wallpaperOpacityPreview);
      },
      "wallpaper-opacity": () => {
        this.wallpaperOpacityPreview = clamp(msg.value, 0, 100);
        this.applyWallpaper(this.wallpaperOpacityPreview);
      },
      copy: () => this.copyText(msg.text),
    };
    if (msg?.type === "pick-wallpaper" || msg?.type === "clear-wallpaper") {
      if (msg.type === "pick-wallpaper") await this.chooseWallpaper();
      else await this.setWallpaper("", "");
      return { backgroundName: this.settings.backgroundName, backgroundImage: this.settings.backgroundImage };
    }
    await actions[msg?.type]?.();
    return null;
  }

  async setWallpaper(dataUrl, name = "") {
    this.settings.backgroundImage = dataUrl || "";
    this.settings.backgroundName = name || "";
    this.wallpaperImagePreview = dataUrl || "";
    this.applyWallpaper(this.wallpaperOpacityPreview ?? this.settings.backgroundOpacity);
    await this.persist();
  }

  async chooseWallpaper() {
    const image = await this.platform.pickImage?.({ startDir: this.settings.imageDirectory || "" });
    if (!image?.dataUrl) return;
    const check = acceptImage({ name: image.name || "image.png", type: image.type || "image/png", size: image.size ?? image.dataUrl.length });
    if (!check.ok) throw new AppError(this.t("msg.dropUnknown"), image.name || "", "DROP");
    if (image.directory) this.settings.imageDirectory = image.directory;
    await this.setWallpaper(image.dataUrl, image.name || "");
  }

  async handleDroppedFiles(fileList) {
    for (const file of fileList || []) {
      const kind = classifyDrop(file);
      if (kind !== "image") {
        this.reportError(new AppError(this.t(kind === "icon" ? "msg.dropIcon" : "msg.dropUnknown"), file.name || "", "DROP"), "drop");
        continue;
      }
      // Replacing the background cannot be undone, so it is asked for first.
      const answer = await this.openPopup(buildWallpaperDropSpec(file.name || "", (key, vars) => this.t(key, vars)));
      if (answer?.action === "ok") await this.setWallpaper(await readAsDataURL(file), file.name);
    }
  }

  openMenu(name, event, { area = "", url = "" } = {}) {
    const items = buildMenuItems(name, {
      t: (key, vars) => this.t(key, vars),
      area,
      url,
      focus: Boolean(this.focus),
      cardLayout: Boolean(this.board.layout),
      wallpaper: Boolean(this.settings.backgroundImage),
      canUndo: this.history.canUndo(),
      canRedo: this.history.canRedo(),
      canAddWindow: Boolean(this.platform.newWindow) && this.windowInfo.canAddWindow !== false,
      canRemoveWindow: Boolean(this.platform.removeWindow) && this.windowInfo.primary === false,
      canCloseOtherWindows: Boolean(this.platform.closeOtherWindows) && (this.windowInfo.windowCount || 1) > 1,
    });
    const layout = layoutMenu(items, { x: event.clientX ?? 0, y: event.clientY ?? 0, screenX: event.screenX ?? 0, screenY: event.screenY ?? 0 }, this.frame.getBoundingClientRect());
    if (this.platform.nativeMenus) {
      void this.platform.showMenu?.({ items, layout, theme: this.themeState });
      return;
    }
    this.closeMenu();
    const menu = buildMenuElement(items);
    menu.dataset.menu = name;
    menu.style.position = "fixed";
    const scale = Math.min(1, (window.innerHeight - 8) / layout.height);
    const height = layout.height * scale;
    menu.style.left = `${Math.max(4, Math.min(layout.x, window.innerWidth - layout.width * scale - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(layout.y, window.innerHeight - height - 4))}px`;
    if (scale < 1) {
      menu.style.transformOrigin = "0 0";
      menu.style.transform = `scale(${scale.toFixed(3)})`;
    }
    menu.addEventListener("click", (clicked) => {
      const item = clicked.target.closest(".menu-item");
      if (!item || item.dataset.enabled === "false") return;
      this.closeMenu();
      void this.run(item.dataset.cmd);
    });
    this.overlay.appendChild(menu);
    this.menuEl = menu;
  }

  closeMenu() {
    this.menuEl?.remove();
    this.menuEl = null;
  }

  decorate(spec) {
    return {
      ...spec,
      theme: this.settings.theme,
      customTheme: this.settings.customTheme,
      ...this.fontSettings(),
      language: this.settings.language,
      closeLabel: this.t("tip.close"),
    };
  }

  async openPopup(spec, handlers = {}) {
    const decorated = this.decorate(spec);
    if (this.platform.nativePopups && this.platform.openPopup) {
      // A popup opened from inside another one must not take over its handler:
      // the popup underneath is still on screen and still listening.
      const underneath = this.nativeImmediate;
      this.nativeImmediate = handlers.immediate || null;
      try {
        return await this.platform.openPopup(decorated);
      } finally {
        this.nativeImmediate = underneath;
      }
    }
    return this.popups.open(decorated, handlers);
  }

  async persist() {
    // The open Settings window writes once, on OK or on Cancel.
    if (this.settingsSession || this.closed) return;
    await this.platform.writeSettings(sanitizeSettings(this.settings));
  }
}

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** A failed reading keeps what the card showed before, marked as old. */
function keepOld(before, after) {
  if (!after.error || !(before?.items?.length || before?.data)) return after;
  return { ...before, error: after.error, sites: after.sites || before.sites };
}

function readOpened() {
  try {
    const list = JSON.parse(localStorage.getItem(OPENED_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
