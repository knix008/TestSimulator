import { WINDOW_TITLE } from "./core/app-info.js";
import { copyRange, cutText, pasteText } from "./core/clipboard.js";
import { createBoard, createDocument, createTab, serializeSnapshot, suggestedSnapshotName, withMetric, withoutMetric } from "./core/document.js";
import { acceptImage, classifyDrop } from "./core/drop.js";
import { AppError, normalizeError } from "./core/errors.js";
import { FONT_FLAGS, FONT_SURFACES, applyFontRoles, panelFontSurface, fontsFromForm, legacyFontFrom, resolveFontList, surfaceFonts } from "./core/fonts.js";
import { DICT, createI18n, formatMessage } from "./core/i18n.js";
import { dirname } from "./core/paths.js";
import { buildPrintModel, normalizeSetup } from "./core/print-model.js";
import { CARD_EDGES, CARD_MIN, arrangeCards, layoutExtent, layoutName, movedCard, raiseCard, resizedEdge, sanitizeCardRect, withSavedLayout } from "./core/overview-layout.js";
import { RecentFiles } from "./core/recent.js";
import {
  WINDOW_FIELDS,
  clamp,
  cloneBoard,
  normalizeProcessLimit,
  normalizeProcessSort,
  normalizeRotateSeconds,
  normalizeSceneMode,
  normalizeUpdateSeconds,
  sanitizeSettings,
} from "./core/settings.js";
import { applyThemeVars, isTheme, sanitizeCustomTheme, themeColors, themeVars } from "./core/themes.js";
import { UndoStack } from "./core/undo.js";
import { ALERT_KEYS, METRICS, findMetric, metricName, normalizeAlerts, readMetric } from "./monitor/metrics.js";
import { PROCESS_SORTS, createHistory, createSource, hostLabel, lastSeq, mergeHistory, normalizeHost } from "./monitor/service.js";
import { gripIcon, icon } from "./ui/icons.js";
import { layoutMenu } from "./ui/menu-layout.js";
import { buildMenuElement, buildMenuItems } from "./ui/menus.js";
import {
  paintWallpaper,
  PopupLayer,
  buildAboutSpec,
  buildErrorSpec,
  buildPanelSpec,
  buildPrintSpec,
  buildProgressSpec,
  buildSettingsSpec,
  buildCloseOtherWindowsSpec,
  buildRemoveWindowSpec,
  buildCardLayoutsSpec,
  buildWallpaperDropSpec,
} from "./ui/popups.js";
import { TAB_WIDTH, layoutTabScroller } from "./ui/tab-scroller.js";
import { attachWindowDrag } from "./ui/window-drag.js";
import { BOARD_HEAD, BOARD_ROW, CONTENT_PADDING, FONT_FIT_MIN, SCENE_GAP_BASE, SCENE_LABEL_BASE, SCENE_TEXT, WINDOW_DEFAULT, boardWindowSize, clampWindowSize, contentBoxFor, fontWindowScale, isCompactWidth, overviewWindowSize, sceneFit, showsTitleText } from "./ui/window-spec.js";
import { SECTIONS, statusBarText, boardRowCount, metricSummary, panelFitHeight, panelMaxBody, panelRowCount, renderMonitorHtml, renderPanelHtml } from "./ui/monitor-view.js";

export function createApp(container, options = {}) {
  const app = new MonitorApp(container, options);
  app.mount();
  return app;
}

const TOAST_MS = 2600;

class MonitorApp {
  constructor(container, options) {
    this.root = container;
    this.options = options;
    this.platform = options.platform;
    this.i18n = createI18n("ko");
    this.history = new UndoStack();
    this.recent = new RecentFiles(10);
    this.fonts = resolveFontList([]);
    this.settings = sanitizeSettings(this.platform.readSettingsSync?.() || null);
    this.recent.load(this.settings.recentFiles);
    this.i18n.setLanguage(this.settings.language);
    this.doc = createDocument(this.settings.defaultBoard);
    this.pageSetup = { paper: "A4", orientation: "portrait", margin: 15 };
    this.selectionText = "";
    this.progressLog = [];
    this.tabStart = 0;
    this.workspaceWidth = null;
    this.closed = false;
    /** Which window this page is. Only an extra window can be removed. */
    this.windowInfo = { primary: true, canAddWindow: true, windowCount: 1 };
    this.destroyed = false;
    this.menuEl = null;
    this.progressAborted = false;
    this.now = options.now || (() => new Date());
    this.maximized = Boolean(this.settings.windowMaximized);
    this.minimized = false;
    /** Handler of the native popup on top, if that popup carries one. */
    this.nativeImmediate = null;
    this.placementReady = typeof this.platform.readSettingsSync === "function";
    this.pendingPlacement = null;
    this.shellOffset = this.settings.windowPosition ? { ...this.settings.windowPosition } : { x: 0, y: 0 };
    this.statusMessage = "";
    this.titleText = "";
    this.shellSize = clampWindowSize(this.settings.windowSize || WINDOW_DEFAULT);
    /** Panels open right now, so each new reading can redraw them. */
    this.openPanels = new Set();
    /** The tone each alerting metric had last time, so a crossing is told once. */
    this.alertTones = new Map();
  }

  mount() {
    this.root.innerHTML = `
      <div class="app-frame" data-chromeless="true" data-gui="window" data-host="${escapeAttr(this.platform.kind || "web")}" data-maximized="false" data-minimized="false">
        <div class="window-shell" data-gui="shell">
          <div class="wallpaper" data-gui="wallpaper"></div>
          <div class="shell-top" data-gui="drag-region">
            <div class="titlebar" data-gui="titlebar">
              <img class="title-icon" src="../assets/icon.png" alt="" width="18" height="18" draggable="false">
              <span class="title-name" data-gui="window-title">${WINDOW_TITLE}</span>
            </div>
            <div class="tabbar" data-gui="tabbar" hidden>
              <button type="button" class="chev" data-cmd="tab-prev" data-gui="tab-nav" data-i18n-title="tip.tabPrev">${icon("left")}</button>
              <div id="tab-strip" class="tab-strip"></div>
              <button type="button" class="chev" data-cmd="tab-next" data-gui="tab-nav" data-i18n-title="tip.tabNext">${icon("right")}</button>
            </div>
            <div class="range-tools" data-gui="range-tools">
              <button type="button" class="tool-btn view-btn" data-cmd="overview" data-gui="overview-button" data-i18n-title="tip.overview" aria-pressed="false">${icon("overview", { colorful: true })}</button>
              <button type="button" class="tool-btn" data-cmd="cores" data-gui="range-button" data-i18n-title="panel.cores">${icon("cores")}</button>
              <button type="button" class="tool-btn" data-cmd="processes" data-gui="range-button" data-i18n-title="panel.processes">${icon("process")}</button>
              <button type="button" class="tool-btn" data-cmd="disks" data-gui="range-button" data-i18n-title="panel.disks">${icon("disk")}</button>
              <button type="button" class="tool-btn" data-cmd="network" data-gui="range-button" data-i18n-title="panel.network">${icon("network")}</button>
              <button type="button" class="tool-btn" data-cmd="system" data-gui="range-button" data-i18n-title="panel.system">${icon("system")}</button>
            </div>
            <div class="corner-actions" data-gui="corner-actions">
              <button type="button" class="icon-btn" data-cmd="refresh" data-gui="corner-button" data-i18n-title="tip.refresh">${icon("refresh")}</button>
              <button type="button" class="icon-btn" data-cmd="settings" data-gui="corner-button" data-i18n-title="tip.settings">${icon("settings")}</button>
              <span class="corner-sep" aria-hidden="true"></span>
              <button type="button" class="icon-btn win-btn" data-cmd="minimize" data-gui="window-control" data-i18n-title="tip.minimize">${icon("windowMin")}</button>
              <button type="button" class="icon-btn win-btn" data-cmd="maximize" data-gui="window-control" data-i18n-title="tip.maximize">${icon("windowMax")}</button>
              <button type="button" class="icon-btn win-btn win-close" data-cmd="close" data-gui="window-control" data-i18n-title="tip.close">${icon("windowClose")}</button>
            </div>
          </div>
          <div id="content" class="content" data-gui="content"></div>
          <div class="status-bar" data-gui="status-bar" hidden><span class="status-text" data-gui="status-text"></span></div>
          <div class="toast" data-gui="toast" role="status" aria-live="polite" hidden></div>
          <button type="button" class="resize-grip" data-gui="resize-grip" data-i18n-title="tip.resize">${gripIcon()}</button>
        </div>
      </div>
      <div id="overlay-root" data-gui="overlay"></div>`;
    this.frame = this.root.querySelector(".app-frame");
    this.shell = this.root.querySelector(".window-shell");
    this.overlay = this.root.querySelector("#overlay-root");
    this.content = this.root.querySelector("#content");
    this.statusBar = this.root.querySelector("[data-gui='status-bar']");
    this.tabStrip = this.root.querySelector("#tab-strip");
    this.toast = this.root.querySelector(".toast");
    this.grip = this.root.querySelector(".resize-grip");
    this.wallpaper = this.root.querySelector(".wallpaper");
    this.popups = new PopupLayer(this.overlay);
    this.bind();
    this.detachDrag = attachWindowDrag(this.shell, (step) => this.onShellDrag(step));
    this.applyShellSize();
    if (typeof ResizeObserver === "function") {
      this.sceneObserver = new ResizeObserver(() => {
        this.applyTitleRoom();
        this.applySceneScale();
        this.scheduleCardFit();
      });
      this.sceneObserver.observe(this.content);
    }
    this.applyAll();
    this.platform.onMenuCommand?.((id) => this.run(id));
    this.platform.onRequestClose?.(() => this.requestClose());
    this.platform.onSecondInstance?.(() => this.tellAlreadyRunning());
    this.platform.onSettingsChanged?.((shared) => this.takeSharedSettings(shared));
    this.platform.onWindowsChanged?.((info) => this.takeWindowInfo(info));
    this.platform.onWindowState?.((state) => this.applyWindowState(state));
    this.platform.onPopupImmediate?.(async (msg) => {
      const handler = this.nativeImmediate || ((item) => this.handlePopupImmediate(item));
      const patch = await handler(msg);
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
        if (raw) {
          this.settings = sanitizeSettings(raw);
          this.recent.load(this.settings.recentFiles);
          this.i18n.setLanguage(this.settings.language);
          // The document was built before these settings arrived, so it still
          // holds the starter board. Replace it with this window's own.
          if (!this.doc.dirty) {
            this.doc = createDocument(this.settings.defaultBoard);
            this.renderTabs();
            this.renderMonitor();
          }
        }
      }
      this.fonts = resolveFontList(await this.platform.listFonts());
      if (!this.fonts.includes(this.settings.fontFamily)) this.fonts.unshift(this.settings.fontFamily);
      this.shellSize = clampWindowSize(this.settings.windowSize || WINDOW_DEFAULT);
      if (this.settings.windowPosition) this.shellOffset = { ...this.settings.windowPosition };
      this.applyShellSize();
      if (this.settings.windowMaximized) this.applyWindowState({ maximized: true });
      this.applyAll();
      this.placementReady = true;
      this.applySceneScale();
      if (this.pendingPlacement) {
        const pending = this.pendingPlacement;
        this.pendingPlacement = null;
        this.rememberWindowPlacement(pending);
      }
      if (this.options.autoLoad) {
        void this.tellSamplerInterval();
        await this.pollNow({ quiet: true });
        this.syncPolling();
      }
    } catch (error) {
      this.reportError(error, "startup");
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this.toastTimer);
    clearTimeout(this.pollTimer);
    this.pollTimer = null;
    clearInterval(this.rotateTimer);
    this.rotateTimer = null;
    clearTimeout(this.sceneDragTimer);
    clearTimeout(this.refreshSoonTimer);
    this.refreshSoonTimer = null;
    this.endResize?.();
    this.cardDrag = null;
    this.endCardDrag?.();
    clearTimeout(this.cardFitTimer);
    this.detachDrag?.();
    this.popups?.closeAll();
    this.sceneObserver?.disconnect();
    this.closeMenu();
    this.unbind?.();
    if (this.onWindowError) window.removeEventListener("error", this.onWindowError);
    if (this.onRejection) window.removeEventListener("unhandledrejection", this.onRejection);
    this.root.innerHTML = "";
  }

  t(key, vars) {
    return formatMessage(this.i18n.t(key), vars);
  }

  currentTab() {
    return this.doc.tabs[this.doc.activeIndex] || this.doc.tabs[0];
  }

  bind() {
    const onKey = (event) => this.onKey(event);
    const onPointer = (event) => this.onPointer(event);
    let suppressClick = null;
    const runCommand = (button, event) => {
      const cmd = button.dataset.cmd;
      if (cmd.startsWith("menu:")) this.openMenu(cmd.slice(5), event);
      else this.run(cmd);
    };
    const onPointerUp = (event) => {
      if (event.button != null && event.button !== 0) return;
      const button = event.target?.closest?.("[data-cmd]");
      if (!button || button.disabled || !this.frame.contains(button)) return;
      suppressClick = button;
      runCommand(button, event);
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
      runCommand(button, event);
    };
    const onInput = (event) => this.onInput(event);
    const onChange = (event) => this.onChange(event);
    const onFocusIn = (event) => {
      if (event.target.dataset?.prop) event.target.dataset.before = event.target.type === "checkbox" ? String(event.target.checked) : event.target.value;
    };
    const onFocusOut = (event) => this.onFocusOut(event);
    const onWheel = (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      this.setZoom(this.settings.zoom + (event.deltaY < 0 ? 10 : -10), { recordUndo: false });
    };
    /**
     * Grabbing the app icon to move the window starts an image drag. Dropping
     * that back on the window must do nothing - it is the window's own picture,
     * not a file the reader chose.
     */
    const onDragStart = () => {
      this.draggingOwnContent = true;
    };
    const onDragEnd = () => {
      this.draggingOwnContent = false;
      this.frame.classList.remove("drop-active");
    };
    const onDragOver = (event) => {
      event.preventDefault();
      if (this.draggingOwnContent) return;
      this.frame.classList.add("drop-active");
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
    const onContext = (event) => {
      const card = event.target.closest("[data-gui='overview-card']");
      if (card && this.content.contains(card)) {
        if (event.target.closest("input, textarea, select")) return;
        event.preventDefault();
        const row = event.target.closest("[data-metric]");
        if (row) this.selectMetric(row.dataset.metric);
        this.openMenu("section", event, { atPointer: true, section: card.dataset.section });
        return;
      }
      const item = event.target.closest("[data-metric]");
      if (item && this.content.contains(item)) {
        event.preventDefault();
        this.selectMetric(item.dataset.metric);
        this.openMenu("context", event, { atPointer: true });
        return;
      }
      if (event.target.closest("input, textarea, select")) return;
      event.preventDefault();
      this.openMenu("window", event, { atPointer: true });
    };
    const onTopDouble = (event) => {
      if (event.target.closest("button")) return;
      void this.run("maximize");
    };
    const onGripDown = (event) => this.beginResize(event);
    const onContentClick = (event) => {
      // The metric area is also the drag handle, so the click that ends a drag is not a choice.
      if (this.suppressSceneClick) return;
      const sort = event.target.closest("[data-action='process-sort']");
      if (sort) {
        void this.sortProcesses(sort.dataset.sort).then(() => this.renderMonitor());
        return;
      }
      const step = event.target.closest("[data-metric-step]");
      if (step) {
        this.cycleMetric(Number(step.dataset.metricStep));
        return;
      }
      if (event.target.closest("[data-scene-advance]")) {
        this.cycleMetric(1);
        return;
      }
      const item = event.target.closest("[data-metric]");
      if (item) this.selectMetric(item.dataset.metric);
    };
    const onTabClick = (event) => {
      const tab = event.target.closest("[data-tab-id]");
      if (tab) this.selectTab(tab.dataset.tabId);
    };
    this.frame.addEventListener("pointerup", onPointerUp);
    this.frame.addEventListener("click", onClick);
    this.frame.addEventListener("input", onInput);
    this.frame.addEventListener("change", onChange);
    this.frame.addEventListener("focusin", onFocusIn);
    this.frame.addEventListener("focusout", onFocusOut);
    this.frame.addEventListener("wheel", onWheel, { passive: false });
    this.frame.addEventListener("dragstart", onDragStart);
    this.frame.addEventListener("dragend", onDragEnd);
    this.frame.addEventListener("dragover", onDragOver);
    this.frame.addEventListener("dragleave", onDragLeave);
    this.frame.addEventListener("drop", onDrop);
    this.shell.addEventListener("contextmenu", onContext);
    this.root.querySelector(".shell-top").addEventListener("dblclick", onTopDouble);
    this.grip.addEventListener("pointerdown", onGripDown);
    this.content.addEventListener("pointerdown", (event) => this.beginCardDrag(event));
    const onPointerButtons = (event) => {
      this.content?.classList.toggle("is-pointer-down", event.buttons > 0);
    };
    const onPointerRelease = () => {
      this.content?.classList.remove("is-pointer-down");
    };
    this.content.addEventListener("click", onContentClick);
    this.tabStrip.addEventListener("click", onTabClick);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("pointerdown", onPointerButtons);
    document.addEventListener("pointerup", onPointerButtons);
    document.addEventListener("pointercancel", onPointerRelease);
    this.unbind = () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("pointerdown", onPointerButtons);
      document.removeEventListener("pointerup", onPointerButtons);
      document.removeEventListener("pointercancel", onPointerRelease);
    };
  }

  onPointer(event) {
    if (!this.menuEl) return;
    if (this.menuEl.contains(event.target) || event.target.closest?.(".menubar")) return;
    this.closeMenu();
  }

  onKey(event) {
    if (this.destroyed) return;
    if (event.key === "Escape" && this.menuEl) {
      this.closeMenu();
      return;
    }
    if (event.key === "F5") {
      event.preventDefault();
      void this.run("refresh");
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    if (!mod) return;
    const key = event.key.toLowerCase();
    const map = {
      z: () => this.run(event.shiftKey ? "redo" : "undo"),
      y: () => this.run("redo"),
      x: () => this.run("cut"),
      c: () => this.run("copy"),
      v: () => this.run("paste"),
      p: () => this.run("print"),
      ",": () => this.run("settings"),
      "0": () => this.run("zoom-reset"),
      "=": () => this.run("zoom-in"),
      "+": () => this.run("zoom-in"),
      "-": () => this.run("zoom-out"),
    };
    if (!map[key]) return;
    event.preventDefault();
    map[key]();
  }

  onInput() {}

  onChange(event) {
    if (event.target.dataset?.prop === "favorite") this.commitProp("favorite", event.target.checked, event.target.dataset.before === "true");
  }

  onFocusOut(event) {
    const prop = event.target.dataset?.prop;
    if (!prop || prop === "favorite") return;
    this.commitProp(prop, event.target.value, event.target.dataset.before);
  }

  async run(id) {
    try {
      if (!id) return;
      if (id.startsWith("theme:")) return await this.setTheme(id.slice(6));
      if (id.startsWith("lang:")) return await this.setLanguage(id.slice(5));
      if (id.startsWith("popout:")) return await this.showPanel(id.slice(7));
      if (id.startsWith("focus:")) return await this.focusSection(id.slice(6));
      const actions = {
        undo: () => this.undo(),
        redo: () => this.redo(),
        cut: () => this.cut(),
        copy: () => this.copy(),
        paste: () => this.paste(),
        print: () => this.openPrint(),
        refresh: () => this.pollNow({ force: true }),
        settings: () => this.showSettings("general"),
        fonts: () => this.showSettings("wallpaper"),
        about: () => this.showAbout(),
        "show-window": () => {},
        minimize: () => this.minimizeWindow(),
        maximize: () => this.toggleMaximize(),
        close: () => this.closeWindow(),
        exit: () => this.exitProgram(),
        "new-window": () => this.openNewWindow(),
        "remove-window": () => this.removeWindow(),
        "close-other-windows": () => this.closeOtherWindows(),
        "tab-prev": () => this.nudgeTabs(-1),
        "tab-next": () => this.nudgeTabs(1),
        "add-tab": () => this.addTab(),
        "close-tab": () => this.closeTab(),
        download: () => this.saveSnapshot(),
        "choose-wallpaper": () => this.chooseWallpaper(),
        "clear-wallpaper": () => this.setWallpaper("", ""),
        "zoom-in": () => this.setZoom(this.settings.zoom + 10),
        "zoom-out": () => this.setZoom(this.settings.zoom - 10),
        "zoom-reset": () => this.setZoom(100),
        cores: () => this.showPanel("cores"),
        processes: () => this.showPanel("processes"),
        disks: () => this.showPanel("disks"),
        network: () => this.showPanel("network"),
        system: () => this.showPanel("system"),
        metrics: () => this.showPanel("metrics"),
        overview: () => this.toggleOverview(),
        "reset-card-layout": () => this.resetCardLayout(),
        "arrange-cards": () => this.arrangeCardLayout(),
        "card-layouts": () => this.manageCardLayouts(),
        "toggle-favorite": () => this.toggleFavorite(),
        "next-metric": () => this.cycleMetric(1),
        "add-metric": () => this.showSettings("metrics"),
        "remove-metric": () => this.removeMetric(this.currentTab()?.selectedMetric || this.currentTab()?.board.activeMetric),
        "detach-metric": () => this.openMetricWindow(this.currentTab()?.selectedMetric || this.currentTab()?.board.activeMetric),
      };
      if (actions[id]) await actions[id]();
    } catch (error) {
      if (error?.name === "AbortError") {
        this.setStatus(this.t("status.cancelled"));
        return;
      }
      this.reportError(error, id);
    }
  }

  operationLabel(id) {
    if (!id) return "";
    const key = `cmd.${String(id).replace(/[-:](\w)/g, (_, ch) => ch.toUpperCase())}`;
    return Object.prototype.hasOwnProperty.call(DICT[this.settings.language] || DICT.ko, key) ? `${this.t(key)} (${id})` : String(id);
  }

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
    this.applySceneScale();
  }

  /**
   * Below a certain width the program name steps aside and only the icon stays.
   * The window's own width is the measure; the shell's border would lose two
   * pixels and hide the name one pixel early.
   */
  applyTitleRoom() {
    if (!this.frame) return;
    const measured = this.platform.nativeWindow ? this.frame.clientWidth || 0 : 0;
    const width = measured > 0 ? measured : this.shellSize.width;
    this.frame.dataset.titleText = showsTitleText(width) ? "shown" : "hidden";
    this.frame.dataset.compact = isCompactWidth(width) ? "true" : "false";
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
        this.noteSceneDrag();
        this.rememberWindowPlacement(bounds);
      });
      return;
    }
    if (step.phase === "start") {
      this.dragOrigin = { ...this.shellOffset };
      return;
    }
    if (step.phase === "end") {
      this.noteSceneDrag();
      this.rememberWindowPlacement({ x: this.shellOffset.x, y: this.shellOffset.y, width: this.shellSize.width, height: this.shellSize.height });
      return;
    }
    if (step.phase !== "move") return;
    const origin = this.dragOrigin || this.shellOffset;
    this.shellOffset = { x: origin.x + step.dx, y: origin.y + step.dy };
    this.shell.style.transform = `translate(${this.shellOffset.x}px, ${this.shellOffset.y}px)`;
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
      this.renderTabs();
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

  applyAll() {
    this.i18n.setLanguage(this.settings.language);
    this.applyTheme();
    this.applyFont();
    this.applyZoom();
    this.applyWallpaper();
    this.applyI18n();
    this.syncPanels();
    this.syncPolling();
    this.syncRotateTimer();
    this.syncBoardWindow();
  }

  applyI18n() {
    this.i18n.setLanguage(this.settings.language);
    this.root.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = this.t(el.dataset.i18n);
    });
    this.root.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const text = this.t(el.dataset.i18nTitle);
      el.title = text;
      el.dataset.tip = text;
      el.setAttribute("aria-label", text);
    });
    this.renderTabs();
    this.renderMonitor();
    this.renderStatus();
    this.root.querySelectorAll("input, select, textarea").forEach((el) => {
      if (el.title) return;
      const span = el.parentElement?.querySelector("[data-i18n]");
      if (span?.textContent) el.title = span.textContent;
    });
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

  async setTransparency(value, { recordUndo = true } = {}) {
    const next = clamp(Math.round(Number(value)), 0, 100);
    const prev = this.settings.transparency;
    if (prev === next) return;
    this.settings.transparency = next;
    this.applyTheme();
    if (recordUndo) {
      this.pushUndo({
        undo: () => this.setTransparency(prev, { recordUndo: false }),
        redo: () => this.setTransparency(next, { recordUndo: false }),
      });
    }
    await this.persist();
  }

  /**
   * Each window keeps the font of each piece it draws. The toolbar and the
   * settings window stay on the interface face.
   */
  applyFont() {
    const fonts = this.settings.fonts;
    applyFontRoles(this.content, surfaceFonts(fonts, "scene"));
    this.applyOverviewFonts();
    this.applySceneScale();
    document.querySelectorAll('[data-popup="panel"] [data-gui="panel"]').forEach((panel) => {
      const kind = panelFontSurface(panel.dataset.panelKind);
      applyFontRoles(panel, surfaceFonts(fonts, kind));
    });
    const font = this.fontSettings();
    const key = JSON.stringify(font);
    if (key === this.fontBroadcast) return;
    this.fontBroadcast = key;
    this.platform.broadcastTheme?.({ font, fonts });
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

  renderTabs() {
    const multiple = this.doc.tabs.length > 1;
    const tabbar = this.root.querySelector(".tabbar");
    if (tabbar) tabbar.hidden = !multiple;
    const bar = this.tabStrip.parentElement?.clientWidth || 0;
    const width = this.workspaceWidth || (bar > 60 ? bar - 60 : 0) || 720;
    const layout = layoutTabScroller(this.tabStart, this.doc.tabs.length, width, TAB_WIDTH);
    this.tabStart = layout.start;
    const slice = this.doc.tabs.slice(layout.start, layout.start + layout.visible);
    this.tabStrip.innerHTML = "";
    this.tabStrip.dataset.tabStart = String(layout.start);
    this.tabStrip.style.overflow = "hidden";
    if (!multiple) return;
    for (const tab of slice) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tab";
      button.dataset.tabId = tab.id;
      button.dataset.gui = "tab";
      const label = tab.properties.label || String(this.doc.tabs.indexOf(tab) + 1);
      button.textContent = `${tab.properties.favorite ? "★ " : ""}${label}`;
      button.title = button.textContent;
      button.style.whiteSpace = "nowrap";
      if (tab.id === this.currentTab()?.id) button.classList.add("is-active");
      this.tabStrip.appendChild(button);
    }
    const prev = this.root.querySelector('[data-cmd="tab-prev"]');
    const next = this.root.querySelector('[data-cmd="tab-next"]');
    const scrolling = layout.showPrev || layout.showNext;
    if (prev) {
      prev.disabled = !layout.showPrev;
      prev.hidden = !scrolling;
    }
    if (next) {
      next.disabled = !layout.showNext;
      next.hidden = !scrolling;
    }
  }

  setWorkspaceWidth(px) {
    this.workspaceWidth = px;
    this.renderTabs();
  }

  nudgeTabs(delta) {
    this.tabStart += delta;
    this.renderTabs();
  }

  selectTab(id) {
    const index = this.doc.tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    this.doc.activeIndex = index;
    this.afterStructure();
  }

  renderMonitor() {
    const tab = this.currentTab();
    if (!this.content) return;
    // A card being moved or resized is a live element under the pointer: the new reading waits for the drop.
    if (this.cardDrag) {
      this.cardDrag.pending = true;
      return;
    }
    const keep = this.isCardView() ? this.overviewScroll() : null;
    this.content.innerHTML = renderMonitorHtml({
      ...this.viewOptions(),
      tab,
      mode: this.settings.sceneMode,
      focusSection: this.settings.focusSection,
      overviewLayout: this.settings.overviewLayout,
    });
    this.content.dataset.sceneMode = this.settings.sceneMode;
    if (keep) this.restoreOverviewScroll(keep);
    this.applyOverviewFonts();
    this.syncStatusBar();
    this.syncOverviewButton();
    this.applySceneScale();
    this.syncBoardWindow?.();
  }

  /** What every renderer needs to read a metric the way the reader asked. */
  viewOptions() {
    return {
      language: this.settings.language,
      byteUnits: this.settings.byteUnits,
      tempUnit: this.settings.tempUnit,
      alerts: this.settings.alerts,
      processLimit: this.settings.processLimit,
      processSort: this.processSort || this.settings.processSort,
      t: (key, vars) => this.t(key, vars),
    };
  }

  /** A click that ends a window drag must not also count as "next metric". */
  noteSceneDrag() {
    this.suppressSceneClick = true;
    clearTimeout(this.sceneDragTimer);
    this.sceneDragTimer = setTimeout(() => {
      this.suppressSceneClick = false;
    }, 150);
  }

  /** Move to the next watched metric, wrapping round. */
  cycleMetric(delta = 1) {
    const tab = this.currentTab();
    const ids = tab?.board?.metrics || [];
    if (ids.length < 2) return ids[0] || "";
    const at = ids.indexOf(tab.selectedMetric || tab.board.activeMetric);
    const from = at < 0 ? 0 : at;
    const next = ids[(((from + delta) % ids.length) + ids.length) % ids.length];
    this.selectMetric(next);
    return next;
  }

  syncRotateTimer() {
    clearInterval(this.rotateTimer);
    this.rotateTimer = null;
    this.rotateDelay = 0;
    if (this.destroyed) return;
    const seconds = normalizeRotateSeconds(this.settings.rotateSeconds);
    if (!seconds || this.settings.sceneMode !== "single") return;
    this.rotateDelay = seconds * 1000;
    this.rotateTimer = setInterval(() => this.cycleMetric(1), this.rotateDelay);
  }

  /**
   * The whole-watchlist window is exactly as tall as its rows. Leaving that
   * mode gives the window its previous size back instead of a tall sliver.
   */
  syncBoardWindow({ force = false } = {}) {
    if (this.destroyed || !this.placementReady) return;
    const mode = this.settings.sceneMode;
    // One part alone keeps the window the overview gave it, and the size to go back to.
    if (mode === "focus") return;
    if (mode !== "all" && mode !== "overview") {
      // A window that opened on the overview has no earlier size: it takes the ordinary one.
      const previous = this.sizeBeforeBoard || (this.overviewSized ? WINDOW_DEFAULT : null);
      this.boardRows = null;
      this.sizeBeforeBoard = null;
      this.overviewSized = false;
      if (previous && !this.maximized) this.resizeShell(previous);
      return;
    }
    if (this.maximized || this.minimized) return;
    if (mode === "overview") {
      // Grown once on the way in; after that the reader sizes it.
      this.boardRows = null;
      if (this.overviewSized && !force) return;
      const now = this.liveShellSize();
      if (!this.sizeBeforeBoard) this.sizeBeforeBoard = now;
      this.overviewSized = true;
      this.resizeShell(overviewWindowSize(now, this.screenArea()));
      return;
    }
    this.overviewSized = false;
    const rows = boardRowCount(this.currentTab());
    if (!force && this.boardRows === rows) return;
    if (this.boardRows == null && !this.sizeBeforeBoard) this.sizeBeforeBoard = this.liveShellSize();
    this.boardRows = rows;
    this.resizeShell(boardWindowSize(rows, this.shellSize.width));
  }

  /**
   * The window's size as it stands. A native window can be resized outside
   * this page's own bookkeeping, so its viewport is the truth there.
   */
  liveShellSize() {
    if (this.platform.nativeWindow && typeof window !== "undefined" && window.innerWidth > 0 && window.innerHeight > 0) {
      return clampWindowSize({ width: window.innerWidth, height: window.innerHeight });
    }
    return { ...this.shellSize };
  }

  resizeShell(size) {
    const next = clampWindowSize(size);
    const live = this.liveShellSize();
    if (next.width === live.width && next.height === live.height) return;
    if (this.platform.nativeWindow) {
      void Promise.resolve(this.platform.resizeWindowTo?.(next)).then((bounds) => {
        this.shellSize = clampWindowSize(bounds || next);
        this.rememberWindowPlacement(bounds || next);
      });
      return;
    }
    this.shellSize = next;
    this.applyShellSize();
    this.rememberWindowPlacement({ ...next, x: this.shellOffset.x, y: this.shellOffset.y });
  }

  renderStatus() {
    if (this.destroyed) return;
    this.frame.dataset.dirty = String(Boolean(this.doc.dirty));
    this.updateTitle();
  }

  setStatus(text) {
    this.statusMessage = text;
    this.renderStatus();
    if (!text || text === this.t("status.ready") || text === this.t("status.loading")) return;
    this.showToast(text);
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

  updateTitle() {
    this.titleText = WINDOW_TITLE;
    const label = this.root.querySelector("[data-gui='window-title']");
    if (label) label.textContent = WINDOW_TITLE;
    if (typeof document !== "undefined") document.title = this.titleText;
  }

  syncPanels() {
    const tab = this.currentTab();
    if (!tab || this.destroyed) return;
    this.setValue("#prop-label", tab.properties.label);
    const favorite = this.root.querySelector("#prop-favorite");
    if (favorite) favorite.checked = Boolean(tab.properties.favorite);
    this.setValue("#prop-summary", this.selectionText);
  }

  setValue(selector, value) {
    const node = this.root.querySelector(selector);
    if (node && document.activeElement !== node) node.value = value ?? "";
  }

  afterStructure() {
    this.renderTabs();
    this.syncPanels();
    this.renderMonitor();
    this.renderStatus();
  }

  pushUndo(command) {
    this.history.push(command);
  }

  undo() {
    this.history.undo();
    this.afterStructure();
  }

  redo() {
    this.history.redo();
    this.afterStructure();
  }

  /**
   * A watchlist edit is kept in the settings the moment it happens, so it is
   * not something to be asked about on the way out. Only a document opened
   * from disk still has unsaved changes worth a prompt.
   */
  markBoardChanged() {
    if (this.doc.filePath) this.markDirty();
  }

  markDirty() {
    this.doc.dirty = true;
    this.renderStatus();
  }

  setZoom(value, { recordUndo = true } = {}) {
    const next = clamp(Math.round(Number(value)), 50, 200);
    const prev = this.settings.zoom;
    if (prev === next) return;
    this.settings.zoom = next;
    this.applyZoom();
    this.renderStatus();
    if (recordUndo) {
      this.pushUndo({
        undo: () => this.setZoom(prev, { recordUndo: false }),
        redo: () => this.setZoom(next, { recordUndo: false }),
      });
    }
    void this.persist();
  }

  async setTheme(id, { recordUndo = true } = {}) {
    if (!isTheme(id) || id === this.settings.theme) return;
    const prev = this.settings.theme;
    this.settings.theme = id;
    this.applyTheme();
    this.renderStatus();
    if (recordUndo) {
      this.pushUndo({
        undo: () => this.setTheme(prev, { recordUndo: false }),
        redo: () => this.setTheme(id, { recordUndo: false }),
      });
    }
    await this.persist();
  }

  async setLanguage(lang) {
    const next = lang === "en" ? "en" : "ko";
    const prev = this.settings.language;
    if (prev === next) return;
    this.settings.language = next;
    this.applyI18n();
    this.pushUndo({
      undo: () => {
        this.settings.language = prev;
        this.applyI18n();
        void this.persist();
      },
      redo: () => {
        this.settings.language = next;
        this.applyI18n();
        void this.persist();
      },
    });
    await this.persist();
  }

  async setWallpaper(dataUrl, name = "") {
    this.settings.backgroundImage = dataUrl || "";
    this.settings.backgroundName = name || "";
    this.wallpaperImagePreview = dataUrl || "";
    this.applyWallpaper(this.wallpaperOpacityPreview ?? this.settings.backgroundOpacity);
    await this.persist();
  }

  /** Room the screen offers, for a window that grows to show more. */
  screenArea() {
    const screen = typeof window === "undefined" ? null : window.screen;
    return { width: Number(screen?.availWidth) || 0, height: Number(screen?.availHeight) || 0 };
  }

  /**
   * The overview shows all six parts in this window. Pressing it again goes
   * back to the way the window showed things before.
   */
  async toggleOverview() {
    const on = this.settings.sceneMode === "overview";
    const back = this.sceneBeforeOverview && !["overview", "focus"].includes(this.sceneBeforeOverview) ? this.sceneBeforeOverview : "single";
    const next = on ? normalizeSceneMode(back) : "overview";
    if (!on && this.settings.sceneMode !== "focus") this.sceneBeforeOverview = this.settings.sceneMode;
    return this.setSceneMode(next);
  }

  /**
   * Each card of the overview carries two markers: three lines left of its
   * icon move it, the dots at its bottom-right corner resize it. The first
   * move takes every card's place from the grid; after that they stay put.
   */
  beginCardDrag(event) {
    if (event.button != null && event.button !== 0) return;
    if (this.settings.sceneMode !== "overview" || this.cardDrag) return;
    // The three lines, the corner dots, any edge, or any empty part of the card's title bar (its buttons stay buttons).
    const marker = event.target?.closest?.("[data-gui='overview-move'], [data-gui='overview-resize'], [data-gui='overview-edge']");
    const bar = marker || event.target?.closest?.("button") ? null : event.target?.closest?.("[data-card-move]");
    const handle = marker || bar;
    const section = handle?.closest("[data-gui='overview-card']")?.dataset.section;
    const board = handle?.closest("[data-gui='overview']");
    if (!section || !board) return;
    if (bar) {
      // A press on the title bar is still just a click until the pointer travels a little.
      const from = { x: event.clientX ?? 0, y: event.clientY ?? 0 };
      const watch = (next) => {
        if (Math.hypot((next.clientX ?? 0) - from.x, (next.clientY ?? 0) - from.y) < 4) return;
        stop();
        if (this.settings.sceneMode === "overview" && !this.cardDrag) this.startCardDrag(section, "move", board, from).move(next);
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
    const layout = raiseCard(this.settings.overviewLayout || this.measureCardLayout(board, zoom), section);
    // Draw the cards in their fixed places once, then move only the one being dragged.
    this.settings.overviewLayout = layout;
    this.renderMonitor();
    const card = this.content.querySelector(`[data-gui='overview-card'][data-section="${section}"]`);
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
      // Moved by hand, it is no longer the saved arrangement it may have come from.
      this.activeLayoutName = "";
      this.settings.overviewLayout = layout;
      this.cardFitSize = this.cardArea();
      this.renderMonitor();
      void this.persist();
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
    [...board.querySelectorAll("[data-gui='overview-card']")].forEach((card, index) => {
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

  /** The moved cards line up in rows, in the order they now stand, and fill the window. */
  async arrangeCardLayout() {
    this.endCardDrag?.();
    if (!this.settings.overviewLayout) return;
    this.fitCardsToWindow();
    await this.persist();
  }

  /** Arranges the placed cards to the window's room as it is now. */
  fitCardsToWindow() {
    if (!this.settings.overviewLayout) return false;
    const area = this.cardArea();
    this.settings.overviewLayout = arrangeCards(this.settings.overviewLayout, area);
    this.cardFitSize = area;
    this.renderMonitor();
    return true;
  }

  /**
   * When the window changes size, placed cards arrange themselves to the new
   * room so every one of them still shows. The grid needs nothing: it folds by itself.
   */
  scheduleCardFit() {
    if (this.destroyed || this.settings.sceneMode !== "overview" || !this.settings.overviewLayout || this.cardDrag) return;
    const area = this.cardArea();
    if (!area) return;
    const last = this.cardFitSize;
    // A scrollbar coming or going is not the window changing size.
    if (last && Math.abs(last.width - area.width) <= 12 && last.height === area.height) return;
    if (!last) {
      this.cardFitSize = area;
      return;
    }
    clearTimeout(this.cardFitTimer);
    this.cardFitTimer = setTimeout(() => {
      this.cardFitTimer = null;
      if (this.destroyed || this.cardDrag || this.settings.sceneMode !== "overview") return;
      if (this.fitCardsToWindow()) void this.persist();
    }, 150);
  }

  /** Save the arrangement under a name, or bring back or delete one saved before. */
  async manageCardLayouts() {
    this.endCardDrag?.();
    const t = (key, vars) => this.t(key, vars);
    const saved = this.settings.savedCardLayouts || [];
    const suggested = this.lastLayoutName || t("msg.layoutDefaultName", { n: saved.length + 1 });
    const answer = await this.openPopup(buildCardLayoutsSpec(t, saved, suggested));
    const values = answer?.values || {};
    if (answer?.action === "save") {
      const name = layoutName(values.name);
      if (!name) return false;
      if (this.settings.sceneMode !== "overview") await this.setSceneMode("overview");
      const board = this.content.querySelector("[data-gui='overview']");
      const layout = this.settings.overviewLayout || (board ? this.measureCardLayout(board, (Number(this.settings.zoom) || 100) / 100) : null);
      if (!layout) return false;
      this.settings.overviewLayout = layout;
      this.settings.savedCardLayouts = withSavedLayout(saved, name, layout);
      this.lastLayoutName = name;
      this.activeLayoutName = name;
      this.renderMonitor();
      await this.persist();
      this.showToast?.(t("msg.layoutSaved", { n: name }));
      return true;
    }
    const chosen = saved.find((item) => item.name === values.saved);
    if (answer?.action === "load" && chosen) {
      this.settings.overviewLayout = JSON.parse(JSON.stringify(chosen.layout));
      this.lastLayoutName = chosen.name;
      this.activeLayoutName = chosen.name;
      if (this.settings.sceneMode !== "overview") await this.setSceneMode("overview");
      // It comes back exactly as saved; only if this window is too small for it do the cards arrange to fit.
      const area = this.cardArea();
      const extent = layoutExtent(this.settings.overviewLayout);
      if (area && (extent.width > area.width + 1 || extent.height > area.height + 1)) this.fitCardsToWindow();
      else {
        this.cardFitSize = area;
        this.renderMonitor();
      }
      await this.persist();
      return true;
    }
    if (answer?.action === "delete" && chosen) {
      this.settings.savedCardLayouts = saved.filter((item) => item !== chosen);
      if (this.lastLayoutName === chosen.name) this.lastLayoutName = "";
      if (this.activeLayoutName === chosen.name) {
        this.activeLayoutName = "";
        this.syncStatusBar();
      }
      await this.persist();
      return true;
    }
    return false;
  }

  /** The cards go back to the grid that folds with the window. */
  async resetCardLayout() {
    this.endCardDrag?.();
    this.activeLayoutName = "";
    this.settings.overviewLayout = null;
    this.renderMonitor();
    await this.persist();
  }

  /** One part of the overview fills this window by itself, with a larger gauge. */
  async focusSection(section) {
    if (!SECTIONS.includes(section)) return null;
    if (!["overview", "focus"].includes(this.settings.sceneMode)) this.sceneBeforeOverview = this.settings.sceneMode;
    this.settings.focusSection = section;
    return this.setSceneMode("focus");
  }

  /** True while the window draws cards: the overview, or one part of it alone. */
  isCardView() {
    return this.settings.sceneMode === "overview" || this.settings.sceneMode === "focus";
  }

  /** True when the given part is on screen as a card. */
  showsCard(section) {
    if (this.settings.sceneMode === "overview") return true;
    return this.settings.sceneMode === "focus" && this.settings.focusSection === section;
  }

  async setSceneMode(next) {
    this.settings.sceneMode = next;
    if (this.showsCard("processes")) await this.loadProcesses(this.currentTab());
    this.renderMonitor();
    this.syncRotateTimer();
    await this.persist();
    return next;
  }

  syncOverviewButton() {
    const button = this.root.querySelector("[data-gui='overview-button']");
    if (!button) return;
    const on = this.settings.sceneMode === "overview";
    button.setAttribute("aria-pressed", String(on));
    button.classList.toggle("is-on", on);
    const key = on ? "tip.overviewOff" : "tip.overview";
    if (button.dataset.i18nTitle !== key || !button.title) {
      button.dataset.i18nTitle = key;
      const text = this.t(key);
      button.title = text;
      button.dataset.tip = text;
      button.setAttribute("aria-label", text);
    }
  }

  /**
   * The cards get a status bar under them, so the window's resize marker in the
   * bottom-right corner has a place of its own instead of sitting on a card.
   */
  syncStatusBar() {
    if (!this.statusBar) return;
    const show = this.isCardView();
    this.statusBar.hidden = !show;
    this.frame?.classList.toggle("has-status-bar", show);
    if (!show) return;
    const text = statusBarText({
      ...this.viewOptions(),
      tab: this.currentTab(),
      mode: this.settings.sceneMode,
      focusSection: this.settings.focusSection,
      overviewLayout: this.settings.overviewLayout,
      layoutName: this.settings.overviewLayout ? this.activeLayoutName : "",
    });
    const label = this.statusBar.querySelector("[data-gui='status-text']");
    if (label.textContent !== text) {
      label.textContent = text;
      label.title = text;
    }
  }

  /** Each card of the overview draws with the font its own window uses. */
  applyOverviewFonts() {
    if (!this.content || !this.isCardView()) return;
    const fonts = this.settings.fonts;
    this.content.querySelectorAll("[data-gui='overview-card'] [data-gui='panel']").forEach((panel) => {
      applyFontRoles(panel, surfaceFonts(fonts, panelFontSurface(panel.dataset.panelKind)));
    });
  }

  /** Where each card's list was scrolled, so a new reading does not jump it back to the top. */
  overviewScroll() {
    const kept = {};
    this.content.querySelectorAll("[data-gui='overview-card']").forEach((card) => {
      const lists = [...card.querySelectorAll(".board-rows, .core-grid, .sys-board, .ov-body")].map((el) => el.scrollTop);
      kept[card.dataset.section] = lists;
    });
    kept.__content = this.content.scrollTop;
    kept.__contentLeft = this.content.scrollLeft;
    return kept;
  }

  restoreOverviewScroll(kept) {
    this.content.querySelectorAll("[data-gui='overview-card']").forEach((card) => {
      const lists = kept[card.dataset.section] || [];
      [...card.querySelectorAll(".board-rows, .core-grid, .sys-board, .ov-body")].forEach((el, index) => {
        if (lists[index]) el.scrollTop = lists[index];
      });
    });
    if (kept.__content) this.content.scrollTop = kept.__content;
    if (kept.__contentLeft) this.content.scrollLeft = kept.__contentLeft;
  }

  /** Height the screen offers a panel window, so it grows no further than that. */
  screenHeight() {
    const screen = typeof window === "undefined" ? null : window.screen;
    return Number(screen?.availHeight) || Number(window?.innerHeight) || 0;
  }

  showPanel(panel) {
    if (!SECTIONS.includes(panel)) return null;
    const tab = this.currentTab();
    const t = (key, vars) => this.t(key, vars);
    if (panel === "processes") void this.loadProcesses(tab).then(() => this.refreshOpenPanel("processes"));
    this.openPanels.add(panel);
    const spec = buildPanelSpec({
      panel,
      markup: this.panelMarkup(panel),
      fitHeight: panelFitHeight(panel, panelRowCount(panel, tab, this.viewOptions()), panelMaxBody(this.screenHeight())),
      transparency: this.settings.transparency,
      backgroundImage: this.settings.backgroundImage,
      backgroundOpacity: this.wallpaperOpacityPreview ?? this.settings.backgroundOpacity,
      t,
    });
    return Promise.resolve(
      this.openPopup(spec, {
        immediate: (msg) => {
          if (msg?.type === "process-sort") return this.sortProcesses(msg.sort);
          return null;
        },
      }),
    ).finally(() => {
      if (!this.platform.panelPopups?.[panel] && !document.querySelector(`[data-popup="panel"][data-panel-kind="${panel}"]`)) this.openPanels.delete(panel);
    });
  }

  /** A panel's contents as they stand now. */
  panelMarkup(panel) {
    return renderPanelHtml({ ...this.viewOptions(), panel, tab: this.currentTab() });
  }

  /** Another column was chosen in the process list. */
  async sortProcesses(sort) {
    const tab = this.currentTab();
    if (!tab || !PROCESS_SORTS.includes(sort)) return null;
    this.processSort = sort;
    await this.loadProcesses(tab);
    return { markup: this.panelMarkup("processes") };
  }

  async loadProcesses(tab = this.currentTab()) {
    if (!tab) return null;
    try {
      const source = this.sourceFor(tab);
      tab.processes = await source.processes({ sort: this.processSort || this.settings.processSort, limit: this.settings.processLimit });
    } catch {
      /* the next reading tries again */
    }
    return tab.processes;
  }

  /** The metric list in Settings was put in another order. */
  reorderPanel(panel, order) {
    if (panel !== "metrics") return false;
    const tab = this.currentTab();
    const wanted = (Array.isArray(order) ? order : []).filter((id) => tab?.board.metrics.includes(id));
    if (!tab || wanted.length !== tab.board.metrics.length) return false;
    if (wanted.every((id, index) => id === tab.board.metrics[index])) return false;
    const prev = cloneBoard(tab.board);
    const after = { ...cloneBoard(tab.board), metrics: wanted };
    this.pushUndo({
      undo: () => this.setBoard(tab.id, prev),
      redo: () => this.setBoard(tab.id, after),
    });
    this.setBoard(tab.id, after);
    return true;
  }

  applySceneScale() {
    if (!this.content) return;
    if (this.isCardView()) {
      // The cards draw at the panel windows' size and scroll inside themselves.
      this.content.style.setProperty("--font-scale", "1");
      return;
    }
    const measured = this.content.clientWidth > 0 && this.content.clientHeight > 0;
    const available = measured
      ? {
        width: this.content.clientWidth - CONTENT_PADDING.left - CONTENT_PADDING.right,
        height: this.content.clientHeight - CONTENT_PADDING.top - CONTENT_PADDING.bottom,
      }
      : {
        width: this.shellSize.width - CONTENT_PADDING.left - CONTENT_PADDING.right,
        height: this.shellSize.height - 46 - CONTENT_PADDING.top - CONTENT_PADDING.bottom,
      };
    const rows = Math.max(1, this.boardRows || boardRowCount(this.currentTab()));
    const reference = this.settings.sceneMode === "all"
      ? { width: contentBoxFor(WINDOW_DEFAULT).width, height: BOARD_HEAD + rows * BOARD_ROW }
      : undefined;
    // Settings stores the size at the smallest window. Every piece then grows by this one ratio.
    const grow = fontWindowScale(available, reference);
    this.content.style.setProperty("--font-scale", String(grow));
    this.content.style.setProperty("--scene-text", `${SCENE_LABEL_BASE}px`);
    this.content.style.setProperty("--scene-gap", `${SCENE_GAP_BASE}px`);
    this.applyArtScale(available, measured);
    if (measured) this.shrinkToFit(grow);
  }

  applyArtScale(available, measured) {
    const fit = sceneFit(available, SCENE_TEXT);
    const boxKey = `${Math.round(available.width)}x${Math.round(available.height)}`;
    if (this.content.dataset.sceneReady === "1" && this._sceneBox === boxKey) return;
    if (this.content.dataset.sceneReady === "1") {
      const prevArt = Number(this.content.style.getPropertyValue("--art-scale"));
      const prevText = Number(this.content.style.getPropertyValue("--scene-scale"));
      if (Math.abs(prevArt - fit.art) < 0.03 && Math.abs(prevText - fit.text) < 0.03) {
        this._sceneBox = boxKey;
        return;
      }
    }
    this.content.style.setProperty("--scene-scale", String(fit.text));
    this.content.style.setProperty("--art-scale", String(fit.art));
    if (this.placementReady && measured) {
      this._sceneBox = boxKey;
      this.content.dataset.sceneReady = "1";
    }
  }

  /**
   * The window's ratio is only the size wished for: text that would still spill out of the
   * window (a long date, a wide price, a large font) shrinks until it fits. Every piece
   * shrinks by the same ratio, so they stay in proportion. Text is measured as drawn, so a
   * few passes settle the pieces that do not scale exactly.
   */
  shrinkToFit(scale) {
    let next = scale;
    for (let pass = 0; pass < 4; pass += 1) {
      const room = this.sceneRoom();
      if (room >= 0.995) break;
      next = Math.max(FONT_FIT_MIN, Math.floor(next * room * 1000) / 1000);
      this.content.style.setProperty("--font-scale", String(next));
      if (next === FONT_FIT_MIN) break;
    }
    return next;
  }

  /** How much room the text has against its drawn size: 1 or more means it all fits. */
  sceneRoom() {
    const monitor = this.content.querySelector(".monitor");
    if (!monitor || !monitor.clientWidth || !monitor.clientHeight) return 1;
    const copy = monitor.querySelector(".scene-copy");
    if (copy) {
      const scene = copy.parentElement;
      const art = scene.querySelector(".scene-art");
      const artWidth = art ? art.getBoundingClientRect().width : 0;
      const gap = parseFloat(getComputedStyle(scene).columnGap) || 0;
      const textWidth = Math.max(copy.clientWidth, ...[...copy.children].filter((piece) => !piece.classList.contains("scene-chart")).map((piece) => piece.scrollWidth));
      const wide = (monitor.clientWidth - artWidth) / Math.max(1, gap + textWidth);
      const tall = monitor.clientHeight / Math.max(1, copy.scrollHeight);
      return Math.min(wide, tall);
    }
    const rows = monitor.querySelector(".board-rows");
    if (!rows) return 1;
    let room = 1;
    // A cell cut short by its column needs smaller type; the columns themselves do not change.
    for (const cell of rows.querySelectorAll(".metric-row .metric-value, .metric-row strong")) {
      if (!cell.clientWidth || cell.scrollWidth <= cell.clientWidth + 1) continue;
      room = Math.min(room, cell.clientWidth / cell.scrollWidth);
    }
    const above = rows.getBoundingClientRect().top - monitor.getBoundingClientRect().top;
    const height = rows.scrollHeight;
    if (height > 0) room = Math.min(room, (monitor.clientHeight - above) / height);
    return room;
  }

  setBoard(tabId, board) {
    const tab = this.doc.tabs.find((item) => item.id === tabId);
    if (!tab) return;
    const before = tab.board;
    tab.board = createBoard(board);
    if (!tab.board.metrics.includes(tab.selectedMetric)) tab.selectedMetric = tab.board.activeMetric || "";
    const moved = normalizeHost(before?.host) !== normalizeHost(tab.board.host);
    if (moved) {
      // Another computer: nothing from the last one belongs on screen.
      tab.data = null;
      tab.history = createHistory();
      tab.processes = null;
      tab.error = "";
      this.alertTones.clear();
    }
    this.syncPanels();
    this.renderTabs();
    this.renderMonitor();
    this.renderStatus();
    if (tab.id === this.currentTab()?.id) {
      this.rememberBoard(tab.board);
      if (moved) this.refreshSoon();
    }
  }

  /**
   * The board is a setting, not just a document: a metric added in the
   * Settings window is kept as it is added, so it is still there next launch
   * without an OK or a save.
   */
  rememberBoard(board) {
    this.settings.defaultBoard = structuredClone(createBoard(board));
    void this.persist();
  }

  /** Watch another computer (or this one again, with an empty address). */
  applyHost(host) {
    const tab = this.currentTab();
    const next = normalizeHost(host);
    if (!tab || next === normalizeHost(tab.board.host)) return false;
    const prev = cloneBoard(tab.board);
    const after = { ...cloneBoard(tab.board), host: next };
    this.pushUndo({
      undo: () => this.setBoard(tab.id, prev),
      redo: () => this.setBoard(tab.id, after),
    });
    this.setBoard(tab.id, after);
    this.setStatus(this.t("msg.hostChanged"));
    return true;
  }

  /** Ask an address whether a MySysMon server answers there. */
  async testHost(host) {
    const target = normalizeHost(host);
    if (!target) {
      if (String(host || "").trim()) return { hostStatus: this.t("host.bad"), hostTone: "bad" };
      return { hostStatus: this.t("host.ok", { host: this.t("source.local") }), hostTone: "ok" };
    }
    const label = hostLabel(target);
    try {
      const snap = await this.withProgress("progress.check", async (report) => {
        report(30, label);
        const answer = await createSource({ platform: this.platform, host: target }).snapshot(0);
        report(100, this.t("progress.done"));
        return answer;
      });
      const name = snap?.info?.hostName ? `${label} (${snap.info.hostName})` : label;
      return { hostStatus: this.t("host.ok", { host: name }), hostTone: "ok" };
    } catch (error) {
      const key = error?.code === "TOKEN_REQUIRED" ? "host.token" : "host.fail";
      return { hostStatus: this.t(key, { host: label }), hostTone: "bad" };
    }
  }

  /** Add one metric to this window. Returns what happened, for the caller to report. */
  addMetric(id) {
    const tab = this.currentTab();
    if (!tab || !findMetric(id)) return "none";
    if (tab.board.metrics.includes(id)) {
      this.setStatus(this.t("msg.metricExists"));
      return "exists";
    }
    const prev = cloneBoard(tab.board);
    const next = withMetric(prev, id);
    this.pushUndo({
      undo: () => this.setBoard(tab.id, prev),
      redo: () => this.setBoard(tab.id, next),
    });
    this.setBoard(tab.id, next);
    this.setStatus(this.t("msg.metricAdded", { n: metricName(id, this.settings.language) }));
    return "added";
  }

  removeMetric(id) {
    const tab = this.currentTab();
    if (!tab || !id || !tab.board.metrics.includes(id)) return "none";
    if (tab.board.metrics.length <= 1) {
      this.setStatus(this.t("msg.lastMetric"));
      return "last";
    }
    const prev = cloneBoard(tab.board);
    const next = withoutMetric(prev, id);
    this.pushUndo({
      undo: () => this.setBoard(tab.id, prev),
      redo: () => this.setBoard(tab.id, next),
    });
    this.setBoard(tab.id, next);
    this.setStatus(this.t("msg.metricRemoved", { n: metricName(id, this.settings.language) }));
    return "removed";
  }

  /**
   * The chosen metric leaves this window and opens in a window of its own,
   * watching the same computer. The new window is remembered with the others.
   */
  async openMetricWindow(id) {
    const tab = this.currentTab();
    if (!tab || !tab.board.metrics.includes(id) || tab.board.metrics.length <= 1 || typeof this.platform.newWindow !== "function") return false;
    const board = createBoard({ host: tab.board.host, metrics: [id], activeMetric: id });
    const opened = await this.platform.newWindow(board);
    if (!opened) {
      this.showToast(this.t("msg.windowLimit"));
      return false;
    }
    this.removeMetric(id);
    this.setStatus(this.t("msg.metricWindow", { n: metricName(id, this.settings.language) }));
    return true;
  }

  /** Redraw one open panel with the newest reading. */
  refreshOpenPanel(panel) {
    const markup = this.panelMarkup(panel);
    const el = document.querySelector(`[data-popup="panel"][data-panel-kind="${panel}"]`);
    if (typeof el?._update === "function") el._update({ markup });
    const id = this.platform.panelPopups?.[panel];
    if (id) void this.platform.updatePopup?.(id, { markup });
  }

  refreshOpenPanels() {
    for (const panel of SECTIONS) {
      const open = Boolean(this.platform.panelPopups?.[panel]) || Boolean(document.querySelector(`[data-popup="panel"][data-panel-kind="${panel}"]`));
      if (open) this.refreshOpenPanel(panel);
      else this.openPanels.delete(panel);
    }
  }

  /** The metric list as the Settings window shows it. */
  metricRows() {
    return (this.currentTab()?.board?.metrics || []).map((id) => ({ symbol: id, name: metricName(id, this.settings.language) }));
  }

  /** Metrics not yet in this window, for the Settings picker. */
  addableMetrics() {
    const shown = new Set(this.currentTab()?.board?.metrics || []);
    return METRICS.filter((metric) => !shown.has(metric.id)).map((metric) => ({ value: metric.id, label: metricName(metric.id, this.settings.language) }));
  }

  commitProp(field, value, before) {
    const tab = this.currentTab();
    if (!tab) return;
    const prev = field === "favorite" ? before === true || before === "true" : before != null ? String(before) : tab.properties[field];
    const next = field === "favorite" ? Boolean(value) : String(value ?? "");
    if (prev === next) return;
    this.pushUndo({
      undo: () => this.setProp(tab.id, field, prev),
      redo: () => this.setProp(tab.id, field, next),
    });
    this.setProp(tab.id, field, next);
    this.markDirty();
  }

  setProp(tabId, field, value) {
    const tab = this.doc.tabs.find((item) => item.id === tabId);
    if (!tab) return;
    tab.properties[field] = value;
    this.syncPanels();
    this.renderTabs();
    this.renderMonitor();
  }

  toggleFavorite() {
    const tab = this.currentTab();
    this.commitProp("favorite", !tab.properties.favorite, tab.properties.favorite);
  }

  selectMetric(id) {
    const tab = this.currentTab();
    if (!tab) return;
    tab.selectedMetric = tab.board.metrics.includes(id) ? id : tab.board.activeMetric || "";
    this.selectionText = tab.selectedMetric ? metricSummary(tab, tab.selectedMetric, this.viewOptions()) : "";
    this.renderMonitor();
    this.syncPanels();
    this.renderStatus();
  }

  addTab() {
    const tab = createTab(this.settings.defaultBoard);
    const index = this.doc.tabs.length;
    this.doc.tabs.push(tab);
    const id = tab.id;
    this.pushUndo({
      undo: () => {
        this.doc.tabs = this.doc.tabs.filter((item) => item.id !== id);
        this.doc.activeIndex = Math.max(0, Math.min(this.doc.activeIndex, this.doc.tabs.length - 1));
        this.afterStructure();
      },
      redo: () => {
        this.doc.tabs.push(tab);
        this.doc.activeIndex = this.doc.tabs.length - 1;
        this.afterStructure();
      },
    });
    this.doc.activeIndex = index;
    this.markDirty();
    this.afterStructure();
  }

  closeTab() {
    if (this.doc.tabs.length <= 1) {
      this.setStatus(this.t("msg.lastTab"));
      return;
    }
    const index = this.doc.activeIndex;
    const removed = this.doc.tabs[index];
    this.doc.tabs.splice(index, 1);
    this.doc.activeIndex = Math.max(0, index - 1);
    this.pushUndo({
      undo: () => {
        this.doc.tabs.splice(index, 0, removed);
        this.doc.activeIndex = index;
        this.afterStructure();
      },
      redo: () => {
        const at = this.doc.tabs.findIndex((item) => item.id === removed.id);
        if (at >= 0) this.doc.tabs.splice(at, 1);
        this.doc.activeIndex = Math.max(0, Math.min(index, this.doc.tabs.length - 1));
        this.afterStructure();
      },
    });
    this.markDirty();
    this.afterStructure();
  }

  /** Where this tab's numbers come from: this computer, or the address its board names. */
  sourceFor(tab) {
    return createSource({ platform: this.platform, host: tab?.board?.host || "" });
  }

  /** The Rust sampler runs at the interval this window asks for (the fastest of all windows). */
  async tellSamplerInterval() {
    try {
      await this.sourceFor(this.currentTab()).setInterval?.(this.settings.updateSeconds * 1000);
    } catch {
      /* a remote or browser source keeps its own pace */
    }
  }

  /** Read again at the chosen interval; a change of interval restarts the clock. */
  syncPolling() {
    if (this.destroyed || !this.options.autoLoad) return;
    if (this.pollTimer && this.pollSecondsArmed === this.settings.updateSeconds) return;
    this.armPoll();
  }

  armPoll() {
    clearTimeout(this.pollTimer);
    this.pollSecondsArmed = this.settings.updateSeconds;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.pollNow({ quiet: true }).finally(() => {
        if (!this.destroyed && !this.pollTimer) this.armPoll();
      });
    }, this.settings.updateSeconds * 1000);
  }

  /**
   * Re-read after the board changed - another computer, an added metric. A
   * burst of edits collapses into one reading.
   */
  refreshSoon() {
    clearTimeout(this.refreshSoonTimer);
    this.refreshSoonTimer = setTimeout(() => {
      this.refreshSoonTimer = null;
      if (!this.destroyed) void this.pollNow({ quiet: true, force: true });
    }, 60);
  }

  /** One reading for the tab on screen: snapshot, new history points, and the process list if it is open. */
  async pollNow({ quiet = false, force = false } = {}) {
    if (this.destroyed) return null;
    if (this.polling && !force) return this.polling;
    const tab = this.currentTab();
    if (!tab) return null;
    const run = (async () => {
      const source = this.sourceFor(tab);
      try {
        const snap = await source.snapshot(lastSeq(tab.history));
        if (this.destroyed) return null;
        if (snap?.history) mergeHistory(tab.history, snap.history);
        if (snap) delete snap.history;
        tab.data = snap;
        tab.error = "";
        this.hostErrorTold = false;
        if (this.openPanels.has("processes") || this.showsCard("processes")) await this.loadProcesses(tab);
        if (tab.id === this.currentTab()?.id) {
          if (!tab.selectedMetric) tab.selectedMetric = tab.board.activeMetric;
          this.selectionText = tab.selectedMetric ? metricSummary(tab, tab.selectedMetric, this.viewOptions()) : "";
          this.renderMonitor();
          this.syncPanels();
          this.renderStatus();
          this.refreshOpenPanels();
          this.checkAlerts(tab);
        }
        return snap;
      } catch (error) {
        if (this.destroyed) return null;
        if (error?.code === "HOST_UNREACHABLE" || error?.code === "TOKEN_REQUIRED") {
          const label = hostLabel(tab.board.host) || error.host || "";
          tab.error = this.t(error.code === "TOKEN_REQUIRED" ? "host.token" : "host.fail", { host: label });
          this.renderMonitor();
          if (!quiet || !this.hostErrorTold) this.showToast(tab.error);
          this.hostErrorTold = true;
          return null;
        }
        if (!quiet) throw error;
        return null;
      }
    })();
    this.polling = run;
    try {
      return await run;
    } finally {
      if (this.polling === run) this.polling = null;
    }
  }

  /**
   * A metric that crosses its alert says so once, and once more when it is
   * back. The window shows the red tone either way.
   */
  checkAlerts(tab) {
    const options = this.viewOptions();
    for (const id of tab.board.metrics) {
      const metric = findMetric(id);
      if (!metric?.alert) continue;
      const read = readMetric(tab.data, id, options);
      if (!read.available) continue;
      const key = `${tab.id}:${id}`;
      const before = this.alertTones.get(key);
      this.alertTones.set(key, read.tone);
      if (!this.settings.alertNotify) continue;
      if (read.tone === "alert" && before !== "alert") this.showToast(this.t("msg.alertOn", { n: read.name, v: read.text }));
      else if (before === "alert" && read.tone !== "alert") this.showToast(this.t("msg.alertOff", { n: read.name }));
    }
  }

  /** "Save current values": the snapshot and the history of the tab on screen, as JSON. */
  async saveSnapshot() {
    const tab = this.currentTab();
    if (!tab?.data) throw new AppError(this.t("msg.noData"), "", "NO_DATA");
    if (this.openPanels.has("processes") || !tab.processes) await this.loadProcesses(tab);
    const text = serializeSnapshot(tab);
    await this.withProgress("progress.download", async (report) => {
      report(25, this.t("progress.prepare"));
      const saved = await this.platform.saveFile({
        startDir: this.settings.lastDirectory,
        suggestedName: suggestedSnapshotName(tab, this.now()),
        text,
      });
      report(100, this.t("progress.done"));
      if (saved?.directory) this.rememberDir(saved.directory);
      return saved;
    });
  }

  rememberDir(dir) {
    if (!dir || dir === this.settings.lastDirectory) return;
    this.settings.lastDirectory = dir;
    void this.persist();
  }

  /** Nothing in a window needs saving by hand: boards and settings are written as they change. */
  async ensureSaved() {
    return true;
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
    if (!(await this.ensureSaved())) return "cancelled";
    await this.shutdown();
    return "closed";
  }

  async shutdown() {
    this.popups?.closeAll();
    this.closeMenu();
    const bounds = await this.platform.windowBounds?.();
    if (bounds) this.rememberWindowPlacement(bounds);
    await this.persist();
    this.closed = true;
    this.destroy();
    await this.platform.confirmQuit?.();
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

  /** How many monitor windows are open, and whether this one is the first. */
  takeWindowInfo(info) {
    if (!info || typeof info !== "object" || this.destroyed) return;
    if (info.windowCount != null) this.windowInfo.windowCount = Math.max(1, Math.round(Number(info.windowCount) || 1));
    if (info.primary != null) this.windowInfo.primary = Boolean(info.primary);
    if (info.canAddWindow != null) this.windowInfo.canAddWindow = Boolean(info.canAddWindow);
  }

  /**
   * Another window changed a shared setting. This window takes it but keeps its
   * own board and rectangle, and does not write it back - the other window did.
   */
  takeSharedSettings(shared) {
    if (!shared || typeof shared !== "object" || this.destroyed || this.settingsSession) return;
    const own = {};
    for (const field of WINDOW_FIELDS) own[field] = this.settings[field];
    this.settings = sanitizeSettings({ ...shared, ...own });
    this.recent.load(this.settings.recentFiles);
    this.applyAll();
    this.renderMonitor();
    this.syncPolling();
  }

  async copy() {
    const picked = this.selectedEditableText();
    const text = picked != null ? picked : this.selectionText || "";
    await this.writeClipboard(text);
    this.setStatus(this.t("msg.copied"));
    return text;
  }

  async cut() {
    const input = this.focusedField();
    if (input?.dataset?.prop && input.selectionStart !== input.selectionEnd) {
      const result = cutText(input.value, input.selectionStart, input.selectionEnd);
      await this.writeClipboard(result.clipboard);
      const before = input.value;
      input.value = result.text;
      this.commitProp(input.dataset.prop, result.text, before);
      return;
    }
    await this.copy();
  }

  async paste() {
    const input = this.focusedField();
    if (!input?.dataset?.prop) return;
    const clip = await this.readClipboard();
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const before = input.value;
    const next = pasteText(input.value, start, end, clip);
    input.value = next.text;
    this.commitProp(input.dataset.prop, next.text, before);
  }

  focusedField() {
    const active = document.activeElement;
    if (active && this.frame.contains(active) && active.dataset?.prop) return active;
    return null;
  }

  selectedEditableText() {
    const input = this.focusedField();
    if (!input || input.selectionStart === input.selectionEnd) return null;
    return copyRange(input.value, input.selectionStart, input.selectionEnd);
  }

  async writeClipboard(text) {
    if (this.platform.writeClipboard) await this.platform.writeClipboard(text);
    else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
  }

  async readClipboard() {
    if (this.platform.readClipboard) return this.platform.readClipboard();
    if (navigator.clipboard?.readText) return navigator.clipboard.readText();
    return "";
  }

  /**
   * One window: what to print and how the paper is set up on the left, the page
   * itself on the right. Print sends it straight to the printer.
   */
  async openPrint() {
    const tab = this.currentTab();
    if (tab && !tab.processes) await this.loadProcesses(tab);
    this.printDraft = {
      scope: this.printDraft?.scope || "current",
      sections: this.printDraft?.sections || ["metrics", "disks", "network", "system"],
    };
    this.pageSetup = normalizeSetup(this.pageSetup);
    const build = () =>
      buildPrintModel({
        scope: this.printDraft.scope,
        tabs: this.doc.tabs,
        activeIndex: this.doc.activeIndex,
        pageSetup: this.pageSetup,
        language: this.settings.language,
        sections: this.printDraft.sections,
        view: this.viewOptions(),
        today: this.now(),
      });
    let model = build();
    const spec = buildPrintSpec((key, vars) => this.t(key, vars), this.printDraft, model);
    const answer = await this.openPopup(spec, {
      immediate: async (msg) => {
        if (msg?.type !== "print-setup") return this.handlePopupImmediate(msg);
        const values = msg.values || {};
        this.printDraft = {
          scope: values.scope || "current",
          sections: Array.isArray(values.sections) ? values.sections : this.printDraft.sections,
        };
        this.pageSetup = normalizeSetup(values);
        model = build();
        return { pages: model.pages, pageSetup: model.pageSetup, html: model.html };
      },
    });
    if (answer?.action !== "print") return;
    await this.platform.print({ html: answer.html || model.html, pageSetup: answer.pageSetup || this.pageSetup });
    this.setStatus(this.t("status.ready"));
  }

  async showSettings(activeTab = "general") {
    const board = this.currentTab()?.board || this.settings.defaultBoard;
    const spec = buildSettingsSpec({
      t: (key, vars) => this.t(key, vars),
      language: this.settings.language,
      fonts: this.fonts,
      recent: this.recent.toJSON(),
      activeTab,
      values: {
        language: this.settings.language,
        byteUnits: this.settings.byteUnits,
        tempUnit: this.settings.tempUnit,
        updateSeconds: this.settings.updateSeconds,
        sceneMode: this.settings.sceneMode,
        rotateSeconds: this.settings.rotateSeconds,
        processLimit: this.settings.processLimit,
        processSort: this.settings.processSort,
        alerts: { ...this.settings.alerts },
        alertNotify: this.settings.alertNotify,
        host: board.host || "",
        metricOptions: this.addableMetrics(),
        metrics: this.metricRows(),
        startAtLogin: this.settings.startAtLogin,
        theme: this.settings.theme,
        customTheme: this.settings.customTheme,
        transparency: this.settings.transparency,
        backgroundOpacity: this.settings.backgroundOpacity,
        backgroundName: this.settings.backgroundName,
        ...this.fontSettings(),
        sourceKind: this.sourceFor(this.currentTab()).kind,
        lastDirectory: this.settings.lastDirectory,
      },
    });
    if (this.settingsSession) {
      // Already open: bring it forward; the first call still owns the session.
      return this.openPopup(spec, { immediate: (msg) => this.handlePopupImmediate(msg) });
    }
    const session = this.beginSettingsSession();
    let answer = null;
    try {
      answer = await this.openPopup(spec, { immediate: (msg) => this.handlePopupImmediate(msg) });
    } finally {
      if (this.settingsSession === session) this.settingsSession = null;
    }
    if (answer?.action === "focused") return answer;
    this.wallpaperOpacityPreview = null;
    this.wallpaperImagePreview = null;
    // OK keeps what the window has been showing; Cancel, the close button and
    // Escape all put the settings back as they were when the window opened.
    if (answer?.action === "ok") await this.applySettingsForm(answer.values, session);
    else await this.revertSettingsSession(session);
    this.applyTheme();
    return answer;
  }

  /**
   * What the Settings window started from. While it is open every change is
   * shown at once but nothing is written, so Cancel has a clean place to return to.
   */
  beginSettingsSession() {
    const tab = this.currentTab();
    const session = {
      settings: structuredClone(this.settings),
      tabId: tab?.id || "",
      board: tab ? structuredClone(tab.board) : null,
      undo: [...this.history.undoStack],
      redo: [...this.history.redoStack],
    };
    this.settingsSession = session;
    return session;
  }

  async revertSettingsSession(session) {
    const tab = this.doc.tabs.find((item) => item.id === session.tabId);
    const boardChanged = Boolean(tab && session.board && JSON.stringify(tab.board) !== JSON.stringify(session.board));
    this.settings = sanitizeSettings(structuredClone(session.settings));
    this.recent.load(this.settings.recentFiles);
    if (boardChanged) this.setBoard(tab.id, session.board);
    this.history.undoStack = [...session.undo];
    this.history.redoStack = [...session.redo];
    this.applyAll();
    this.renderMonitor();
    this.syncPolling();
    void this.tellSamplerInterval();
    await this.persist();
  }

  /** One change in the open Settings window, shown at once and not yet kept. */
  previewSettingsForm(values) {
    if (!this.settingsSession || !values) return;
    const tab = this.currentTab();
    const { settings, board } = this.settingsFromForm(values);
    this.settings = sanitizeSettings(settings);
    this.recent.load(this.settings.recentFiles);
    const boardChanged = Boolean(tab && board && JSON.stringify(createBoard(board)) !== JSON.stringify(tab.board));
    if (boardChanged) this.setBoard(tab.id, board);
    this.applyAll();
    this.renderMonitor();
  }

  /** The settings and board the form describes, built on what the window shows now. */
  settingsFromForm(values) {
    const next = structuredClone(this.settings);
    const tab = this.currentTab();
    next.language = values.language === "en" ? "en" : "ko";
    if (values.byteUnits) next.byteUnits = values.byteUnits;
    if (values.tempUnit) next.tempUnit = values.tempUnit;
    if (values.updateSeconds != null && values.updateSeconds !== "") next.updateSeconds = normalizeUpdateSeconds(values.updateSeconds);
    next.sceneMode = normalizeSceneMode(values.sceneMode ?? next.sceneMode);
    next.rotateSeconds = normalizeRotateSeconds(values.rotateSeconds ?? next.rotateSeconds);
    if (values.processLimit != null && values.processLimit !== "") next.processLimit = normalizeProcessLimit(values.processLimit);
    if (values.processSort != null && values.processSort !== "") next.processSort = normalizeProcessSort(values.processSort);
    const alerts = { ...next.alerts };
    for (const key of ALERT_KEYS) {
      const raw = values[`alert-${key}`];
      if (raw != null && raw !== "") alerts[key] = raw;
    }
    next.alerts = normalizeAlerts(alerts);
    if (values.alertNotify != null) next.alertNotify = Boolean(values.alertNotify);
    if (isTheme(values.theme)) next.theme = values.theme;
    if (values.customBg || values.customText || values.customAccent || values.customMode) {
      next.customTheme = sanitizeCustomTheme({
        mode: values.customMode,
        bg: values.customBg,
        text: values.customText,
        accent: values.customAccent,
      });
    }
    if (values.transparency != null && values.transparency !== "") next.transparency = clamp(values.transparency, 0, 100);
    if (values.backgroundOpacity != null && values.backgroundOpacity !== "") next.backgroundOpacity = clamp(values.backgroundOpacity, 0, 100);
    if (values.wallpaperEdited === "1") {
      next.backgroundImage = values.backgroundImage || "";
      next.backgroundName = values.backgroundName || "";
    }
    next.fonts = fontsFromForm(values, next);
    Object.assign(next, legacyFontFrom(next.fonts));
    if (values.startAtLogin != null) next.startAtLogin = Boolean(values.startAtLogin);
    let board = tab ? cloneBoard(tab.board) : null;
    if (board && values.host != null) {
      const host = normalizeHost(values.host);
      // A half-typed address is not applied; the reader tests or finishes it first.
      if (host || !String(values.host).trim()) board = { ...board, host };
      next.defaultBoard = createBoard(board);
    }
    return { settings: next, board };
  }

  /**
   * OK in the Settings window. `session` is where the window started, so one
   * Undo takes back everything that was changed while it was open.
   */
  async applySettingsForm(values, session = null) {
    const before = structuredClone(session?.settings || this.settings);
    const tab = session ? this.doc.tabs.find((item) => item.id === session.tabId) : this.currentTab();
    const boardBefore = session?.board ? structuredClone(session.board) : tab ? structuredClone(tab.board) : null;
    const { settings, board: boardAfter } = this.settingsFromForm(values);
    // The system keeps this one, not the settings file, so tell it as well.
    await this.platform.setAutoStart?.(settings.startAtLogin);
    if (session) {
      this.history.undoStack = [...session.undo];
      this.history.redoStack = [...session.redo];
    }
    const after = structuredClone(settings);
    this.pushUndo({
      undo: () => {
        this.replaceSettings(before);
        if (tab && boardBefore) this.setBoard(tab.id, boardBefore);
      },
      redo: () => {
        this.replaceSettings(after);
        if (tab && boardAfter) this.setBoard(tab.id, boardAfter);
      },
    });
    this.replaceSettings(after);
    if (tab && boardAfter) this.setBoard(tab.id, boardAfter);
    this.syncPolling();
    void this.tellSamplerInterval();
    await this.persist();
  }

  replaceSettings(next) {
    this.settings = sanitizeSettings(structuredClone(next));
    this.recent.load(this.settings.recentFiles);
    this.applyAll();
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

  async handlePopupImmediate(msg) {
    if (!msg) return null;
    if (msg.type === "recent-delete") {
      this.removeRecent(msg.path);
      return { recent: this.recent.toJSON() };
    }
    if (msg.type === "recent-clear") {
      this.clearRecent();
      return { recent: [] };
    }
    if (msg.type === "pick-wallpaper") {
      await this.chooseWallpaper();
      return { backgroundName: this.settings.backgroundName || "", backgroundImage: this.settings.backgroundImage || "" };
    }
    if (msg.type === "clear-wallpaper") {
      await this.setWallpaper("", "");
      return { backgroundName: "", backgroundImage: "" };
    }
    if (msg.type === "wallpaper-preview") {
      this.wallpaperImagePreview = typeof msg.image === "string" ? msg.image : "";
      this.wallpaperOpacityPreview = clamp(msg.opacity, 0, 100);
      this.applyWallpaper(this.wallpaperOpacityPreview);
      return null;
    }
    if (msg.type === "add-metric") {
      this.addMetric(msg.metric);
      return { metrics: this.metricRows(), metricOptions: this.addableMetrics() };
    }
    if (msg.type === "metric-remove") {
      this.removeMetric(msg.symbol);
      return { metrics: this.metricRows(), metricOptions: this.addableMetrics() };
    }
    if (msg.type === "test-host") return this.testHost(msg.host);
    if (msg.type === "process-sort") return this.sortProcesses(msg.sort);
    if (msg.type === "reorder-panel") {
      this.reorderPanel(msg.panel, msg.order);
      return null;
    }
    if (msg.type === "settings-preview") {
      this.previewSettingsForm(msg.values);
      return null;
    }
    if (msg.type === "theme-preview") {
      this.applyTheme({ theme: msg.theme, customTheme: msg.customTheme, transparency: msg.transparency });
      return null;
    }
    if (msg.type === "wallpaper-opacity") {
      this.wallpaperOpacityPreview = clamp(msg.value, 0, 100);
      this.applyWallpaper(this.wallpaperOpacityPreview);
      return null;
    }
    if (msg.type === "progress-cancel") this.operationAbort?.abort();
    if (msg.type === "copy" && msg.text) await this.writeClipboard(msg.text);
    return null;
  }

  removeRecent(filePath) {
    const before = this.recent.toJSON();
    this.recent.remove(filePath);
    this.pushUndo({
      undo: () => {
        this.recent.load(before);
        void this.persist();
      },
      redo: () => {
        this.recent.remove(filePath);
        void this.persist();
      },
    });
    void this.persist();
  }

  clearRecent() {
    const before = this.recent.toJSON();
    this.recent.clear();
    this.pushUndo({
      undo: () => {
        this.recent.load(before);
        void this.persist();
      },
      redo: () => {
        this.recent.clear();
        void this.persist();
      },
    });
    void this.persist();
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
    const files = [...(fileList || [])];
    for (const file of files) {
      const kind = classifyDrop(file);
      if (kind === "icon") {
        this.reportError(new AppError(this.t("msg.dropIcon"), file.name || "", "DROP"), "drop");
      } else if (kind === "image") {
        const check = acceptImage(file);
        if (!check.ok) {
          this.reportError(new AppError(this.t("msg.dropUnknown"), file.name, "DROP"), "drop");
          continue;
        }
        // Replacing the background cannot be undone, so it is asked for first.
        const answer = await this.openPopup(buildWallpaperDropSpec(file.name || "", (key, vars) => this.t(key, vars)));
        if (!answer || answer.action !== "ok") continue;
        const dataUrl = await readAsDataURL(file);
        await this.setWallpaper(dataUrl, file.name);
      } else if (kind === "document") {
        const text = await readAsText(file);
        await this.loadDocumentText(text, file.name);
      } else {
        this.reportError(new AppError(this.t("msg.dropUnknown"), file.name || "", "DROP"), "drop");
      }
    }
  }

  canDetachMetric() {
    const tab = this.currentTab();
    const ids = tab?.board.metrics || [];
    const selected = tab?.selectedMetric || tab?.board.activeMetric;
    return ids.length > 1 && ids.includes(selected) && Boolean(this.platform.newWindow) && this.windowInfo.canAddWindow !== false;
  }

  openMenu(name, anchorEvent, { atPointer = false, section = "" } = {}) {
    const items = buildMenuItems(name, {
      t: (key, vars) => this.t(key, vars),
      section,
      overview: this.settings.sceneMode === "overview",
      focus: this.settings.sceneMode === "focus",
      cardLayout: Boolean(this.settings.overviewLayout),
      recent: this.recent.toJSON(),
      canUndo: this.history.canUndo(),
      canRedo: this.history.canRedo(),
      canRemoveMetric: (this.currentTab()?.board.metrics || []).length > 1,
      canCycle: (this.currentTab()?.board.metrics || []).length > 1,
      canDetachMetric: this.canDetachMetric(),
      canAddWindow: Boolean(this.platform.newWindow) && this.windowInfo.canAddWindow !== false,
      canRemoveWindow: Boolean(this.platform.removeWindow) && this.windowInfo.primary === false,
      canCloseOtherWindows: Boolean(this.platform.closeOtherWindows) && (this.windowInfo.windowCount || 1) > 1,
    });
    const rect = atPointer ? null : anchorEvent?.currentTarget?.getBoundingClientRect?.() || anchorEvent?.target?.getBoundingClientRect?.();
    const anchor = {
      x: rect ? rect.left : (anchorEvent?.clientX ?? anchorEvent?.x ?? 0),
      y: rect ? rect.bottom : (anchorEvent?.clientY ?? anchorEvent?.y ?? 0),
      screenX: anchorEvent?.screenX ?? 0,
      screenY: anchorEvent?.screenY ?? 0,
    };
    const layout = layoutMenu(items, anchor, this.frame.getBoundingClientRect());
    if (this.platform.nativeMenus) {
      void this.platform.showMenu?.({ items, layout, theme: this.themeState });
      return;
    }
    this.closeMenu();
    const menu = buildMenuElement(items);
    menu.dataset.menu = name;
    menu.style.position = "fixed";
    const viewW = window.innerWidth || layout.x + layout.width;
    const viewH = window.innerHeight || layout.y + layout.height;
    const scale = Math.min(1, (viewH - 8) / layout.height);
    const height = layout.height * scale;
    const left = Math.max(4, Math.min(layout.x, viewW - layout.width * scale - 4));
    const preferred = layout.y + height > viewH - 4 ? layout.y - height : layout.y;
    const top = Math.max(4, Math.min(preferred, viewH - height - 4));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    if (scale < 1) {
      menu.style.transformOrigin = "0 0";
      menu.style.transform = `scale(${scale.toFixed(3)})`;
      menu.dataset.scale = scale.toFixed(3);
    }
    menu.style.zIndex = "80";
    menu.addEventListener("click", (event) => {
      const item = event.target.closest(".menu-item");
      if (!item || item.dataset.enabled === "false") return;
      const cmd = item.dataset.cmd;
      this.closeMenu();
      void this.run(cmd);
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

  async withProgress(titleKey, fn) {
    const spec = buildProgressSpec(this.t(titleKey), (key, vars) => this.t(key, vars));
    const decorated = this.decorate(spec);
    let handle;
    if (this.platform.nativePopups && this.platform.beginProgress) handle = await this.platform.beginProgress(decorated);
    else handle = this.popups.showProgress(decorated);
    handle.onAbort = () => {
      this.progressAborted = true;
      this.operationAbort?.abort();
    };
    try {
      return await fn((percent, message) => {
        this.progressLog.push({ title: this.t(titleKey), percent, message });
        handle.update(percent, message);
      });
    } finally {
      handle.close();
    }
  }

  async persist() {
    this.settings.recentFiles = this.recent.toJSON();
    // The open Settings window writes once, on OK or on Cancel.
    if (this.settingsSession) return;
    await this.platform.writeSettings(sanitizeSettings(this.settings));
  }
}




function escapeAttr(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function readAsText(file) {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
