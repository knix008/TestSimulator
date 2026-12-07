import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APP_INFO, WINDOW_TITLE, titleText } from "../../src/core/app-info.js";
import { copyRange, cutText, pasteText } from "../../src/core/clipboard.js";
import { createBoard, createDocument, serializeSnapshot, suggestedSnapshotName, withMetric, withoutMetric } from "../../src/core/document.js";
import { acceptImage, classifyDrop } from "../../src/core/drop.js";
import { AppError, errorCopyText, normalizeError } from "../../src/core/errors.js";
import { FONT_SURFACES, fontFace, fontStyleOf, listFontScale, panelFontSurface, parseFcList, parseWindowsFonts, resolveFontList } from "../../src/core/fonts.js";
import { DICT, createI18n, dictionaryKeys, formatMessage } from "../../src/core/i18n.js";
import { dirname, userDataDir } from "../../src/core/paths.js";
import { MARGINS, PAPERS, PRINT_SECTIONS, SCALES, buildPrintModel, normalizeSections, normalizeSetup, paperSize } from "../../src/core/print-model.js";
import { ARRANGE_GAP, CARD_EDGES, CARD_MIN, CARD_SNAP, MAX_SAVED_LAYOUTS, arrangeCards, resizedEdge, sanitizeSavedLayouts, shareOut, withSavedLayout, layoutExtent, movedCard, raiseCard, resizedCard, sanitizeOverviewLayout } from "../../src/core/overview-layout.js";
import { RecentFiles } from "../../src/core/recent.js";
import {
  MAX_EXTRA_WINDOWS,
  PROCESS_LIMITS,
  ROTATE_SECONDS,
  UPDATE_SECONDS,
  WINDOW_FIELDS,
  normalizeProcessLimit,
  normalizeProcessSort,
  normalizeUpdateSeconds,
  sanitizeSettings,
  sanitizeWindowSlots,
  sharedSettings,
  windowLabel,
} from "../../src/core/settings.js";
import { UndoStack } from "../../src/core/undo.js";
import { applyPlan, planInstall, programIconFor, runInstaller } from "../../installer/plan.js";
import { buildTrayMenu, listTrayItems, menuIconFile, placeTrayMenu, programIconFile, trayIconFile } from "../../src/ui/tray-menu.js";
import { keepsOneWindow, layoutMenu, menuWindowOptions, placeBeside, popupKey, popupWindowOptions } from "../../src/ui/menu-layout.js";
import { icon, knownIcons } from "../../src/ui/icons.js";
import { buildMenuItems, buildTrayColumn } from "../../src/ui/menus.js";
import { layoutTabScroller } from "../../src/ui/tab-scroller.js";
import { BOARD_HEAD, BOARD_MAX_HEIGHT, BOARD_MIN_WIDTH, BOARD_ROW, CONTENT_PADDING, FONT_SCALE_MIN, SCENE_ART, SCENE_GAP, SCENE_MAX_SCALE, SCENE_MIN_SCALE, SCENE_NATURAL, SCENE_TEXT, TITLE_LABEL_WIDTH, WINDOW_DEFAULT, WINDOW_MIN, OVERVIEW_SIZE, boardWindowSize, overviewWindowSize, contentBoxFor, fontWindowScale, isUsableSize, showsTitleText, titleTextMinWidth, roomyMinWidth, isCompactWidth, clampWindowSize, placeWindow, recordedWindowPlacement, sceneFit, sceneScale, stampWindowPlacement, toolbarMinWidth } from "../../src/ui/window-spec.js";
import { CUSTOM_THEME_ID, DARK_THEMES, LIGHT_THEMES, MIN_ALPHA, THEMES, backgroundAlpha, isHexColor, isTheme, themeColors, themeVars } from "../../src/core/themes.js";
import { LIST_GAP, LIST_ROW, SETTINGS_MAX_WIDTH, SETTINGS_MIN_WIDTH, buildSettingsSpec, listBlockHeight, settingsWidth, tabLabelWidth } from "../../src/ui/popups.js";
import { formatBytes, formatClock, formatCount, formatDuration, formatFreq, formatLoad, formatPercent, formatRate, formatTemp, toUnit } from "../../src/monitor/format.js";
import { ALERT_KEYS, ALERT_LIMITS, DEFAULT_ALERTS, DEFAULT_METRICS, METRICS, METRIC_IDS, findMetric, metricName, normalizeAlerts, normalizeMetrics, readMetric, shareOfPeak, summaryLine, toneFor } from "../../src/monitor/metrics.js";
import { HISTORY_LIMIT, HISTORY_SERIES, apiUrl, createHistory, createSource, hostLabel, lastSeq, mergeHistory, normalizeHost, seriesTail } from "../../src/monitor/service.js";
import { createBrowserProbe } from "../../src/monitor/browser-probe.js";
import { CHART_POINTS, GAUGE_COLORS, PANEL_CHART, PANEL_STATS, cpuGaugesHtml, cpuStats, PANELS, SECTIONS, SECTION_ICON, boardRowCount, sectionGaugeHtml, sectionGaugeMetric, gaugeSvg, metricSummary, panelFitHeight, panelMaxBody, panelRowCount, renderMonitorHtml, renderPanelHtml, sparkSvg, systemRows } from "../../src/ui/monitor-view.js";
import { createFakeSampler, fakeHistory, fakeProcesses, fakeSnapshot, jsonResponse, remoteFetch } from "../support.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GB = 1024 ** 3;

/** A tab with readings in it, as the window holds one after a few passes. */
function readTab(seq = 3, overrides = {}, metrics = DEFAULT_METRICS) {
  const tab = createDocument({ metrics }).tabs[0];
  tab.data = fakeSnapshot(seq, overrides);
  mergeHistory(tab.history, fakeHistory(0, seq));
  tab.processes = fakeProcesses();
  return tab;
}

function view(language = "ko") {
  const i18n = createI18n(language);
  return { language, byteUnits: "binary", tempUnit: "c", alerts: DEFAULT_ALERTS, processLimit: 15, processSort: "cpu", t: (key, vars) => formatMessage(i18n.t(key), vars) };
}

export function registerLogic(h) {
  h.category("Core");
  h.test("title is the product name and version", () => {
    assert.equal(titleText(), "MySysMon 2.0.0");
    assert.equal(WINDOW_TITLE, "MySysMon V2.0");
    assert.equal(APP_INFO.author, "SHKWON(knix008@naver.com)");
    assert.equal(APP_INFO.appId, "com.shkwon.mysysmon");
    assert.match(APP_INFO.buildNumber, /^\d{8}\.\d+$/);
  });
  h.test("korean and english catalogs have the same keys", () => {
    assert.deepEqual(Object.keys(DICT.ko).sort(), Object.keys(DICT.en).sort());
    for (const key of dictionaryKeys()) {
      assert.ok(DICT.ko[key].trim(), key);
      assert.ok(DICT.en[key].trim(), key);
    }
  });
  h.test("no page or setting names another company's product", () => {
    const banned = /\b(Yahoo|Google|Microsoft|Excel|Explorer|Task Manager|Activity Monitor|PowerPoint|Chrome)\b/;
    for (const key of dictionaryKeys()) {
      assert.doesNotMatch(DICT.ko[key], banned, key);
      assert.doesNotMatch(DICT.en[key], banned, key);
    }
  });
  h.test("settings reject out of range values and keep ten recent files", () => {
    const settings = sanitizeSettings({
      language: "fr",
      theme: "nope",
      transparency: 140,
      customTheme: { mode: "neon", bg: "red", text: "#ABCDEF", accent: 5 },
      windowSize: { width: 50, height: 9000 },
      fontSize: 2,
      fontStyle: "fancy",
      zoom: 999,
      recentFiles: Array.from({ length: 12 }, (_, index) => `f${index}.json`),
      byteUnits: "bits",
      tempUnit: "k",
      updateSeconds: 0,
      processLimit: 3,
      processSort: "colour",
      alerts: { cpu: 300, memory: "x", battery: -5 },
    });
    assert.equal(settings.language, "ko");
    assert.equal(settings.theme, "dark-ink");
    assert.equal(settings.transparency, 100);
    assert.deepEqual(settings.customTheme, { mode: "dark", bg: "#16283a", text: "#abcdef", accent: "#5cc8ff" });
    assert.deepEqual(settings.windowSize, { width: 50, height: 9000 });
    assert.deepEqual(clampWindowSize(settings.windowSize), { width: WINDOW_MIN.width, height: 9000 });
    assert.equal(sanitizeSettings({ windowSize: { width: "wide", height: 400 } }).windowSize, null);
    assert.deepEqual(sanitizeSettings({ windowPosition: { x: 12.6, y: -8 }, windowMaximized: 1 }).windowPosition, { x: 13, y: -8 });
    assert.equal(settings.fontSize, 8);
    assert.equal(settings.zoom, 200);
    assert.equal(settings.recentFiles.length, 10);
    assert.equal(settings.byteUnits, "binary");
    assert.equal(sanitizeSettings({ byteUnits: "decimal" }).byteUnits, "decimal");
    assert.equal(settings.tempUnit, "c");
    assert.equal(sanitizeSettings({ tempUnit: "f" }).tempUnit, "f");
    assert.equal(settings.updateSeconds, 2);
    assert.equal(settings.processLimit, 10);
    assert.equal(settings.processSort, "cpu");
    assert.equal(settings.alerts.cpu, ALERT_LIMITS.cpu[1]);
    assert.equal(settings.alerts.memory, DEFAULT_ALERTS.memory);
    assert.equal(settings.alerts.battery, ALERT_LIMITS.battery[0]);
    assert.equal(settings.alertNotify, true);
    assert.deepEqual(settings.defaultBoard.metrics, DEFAULT_METRICS);
    assert.equal(settings.defaultBoard.host, "");
  });
  h.test("update, process and rotate choices snap to the offered steps", () => {
    assert.deepEqual(UPDATE_SECONDS, [1, 2, 3, 5, 10, 30, 60]);
    assert.equal(normalizeUpdateSeconds(4), 3);
    assert.equal(normalizeUpdateSeconds(45), 30);
    assert.equal(normalizeUpdateSeconds("x"), 2);
    assert.deepEqual(PROCESS_LIMITS, [10, 15, 20, 30]);
    assert.equal(normalizeProcessLimit(17), 15);
    assert.equal(normalizeProcessLimit(99), 30);
    assert.equal(normalizeProcessSort("memory"), "memory");
    assert.equal(normalizeProcessSort("size"), "cpu");
    assert.ok(ROTATE_SECONDS.includes(0));
  });
  h.test("a board keeps known metrics once each and a usable address", () => {
    const board = sanitizeSettings({
      defaultBoard: { host: "  192.168.0.5:7878 ", metrics: ["cpu", "cpu", "nope", "memory", "battery"], activeMetric: "gone" },
    }).defaultBoard;
    assert.deepEqual(board.metrics, ["cpu", "memory", "battery"]);
    assert.equal(board.activeMetric, "cpu");
    assert.equal(board.host, "http://192.168.0.5:7878");
    assert.deepEqual(sanitizeSettings({ defaultBoard: { metrics: [] } }).defaultBoard.metrics, DEFAULT_METRICS, "an empty list falls back to the starter metrics");
    assert.equal(sanitizeSettings({ defaultBoard: { host: "ftp://x" } }).defaultBoard.host, "");
  });
  h.test("undo redo and a new edit clears the redo stack", () => {
    const stack = new UndoStack();
    let value = 0;
    stack.push({ undo: () => (value = 0), redo: () => (value = 1) });
    stack.undo();
    assert.equal(value, 0);
    stack.redo();
    assert.equal(value, 1);
    stack.undo();
    stack.push({ undo: () => (value = 0), redo: () => (value = 2) });
    assert.equal(stack.canRedo(), false);
  });
  h.test("recent files keep the newest ten and can drop one or all", () => {
    const recent = new RecentFiles(10);
    for (let index = 0; index < 12; index += 1) recent.add(`file-${index}.json`);
    assert.equal(recent.items.length, 10);
    assert.equal(recent.items[0], "file-11.json");
    recent.remove("file-11.json");
    assert.equal(recent.items.includes("file-11.json"), false);
    recent.clear();
    assert.equal(recent.items.length, 0);
  });
  h.test("clipboard helpers cut and paste a range", () => {
    assert.equal(copyRange("abcdef", 1, 4), "bcd");
    const cut = cutText("abcdef", 1, 4);
    assert.equal(cut.clipboard, "bcd");
    assert.equal(cut.text, "aef");
    assert.equal(pasteText("aef", 1, 1, "bcd").text, "abcdef");
  });
  h.test("paths and user data folders are platform specific", () => {
    assert.equal(dirname("C:/docs/a.json"), "C:/docs");
    assert.equal(dirname("C:\\docs\\a.json"), "C:/docs");
    assert.match(userDataDir("win32", "C:/Users/me"), /MySysMon/);
    assert.match(userDataDir("darwin", "/Users/me"), /Application Support\/MySysMon/);
    assert.match(userDataDir("linux", "/home/me"), /.config\/MySysMon/);
  });
  h.test("error text keeps the code, message, time, operation, app, and details", () => {
    const error = new AppError("Reading failed", "HTTP 500 from host", "HOST");
    const info = normalizeError(error, { operation: "refresh", time: new Date(2026, 11, 5, 9, 5, 3), environment: "test-env" });
    assert.equal(info.time, "2026-12-05 09:05:03");
    assert.equal(info.app, "MySysMon 2.0.0");
    const text = errorCopyText(info, { time: "Time" });
    assert.match(text, /^\[HOST\] Reading failed/);
    assert.match(text, /Operation: refresh/);
    assert.match(text, /Application: MySysMon 2\.0\.0/);
    assert.match(text, /HTTP 500/);
    assert.equal(normalizeError(new RangeError("bad range")).code, "RangeError");
  });
  h.test("there are 20 light and 20 dark themes plus a custom theme", () => {
    assert.equal(LIGHT_THEMES.length, 20);
    assert.equal(DARK_THEMES.length, 20);
    assert.equal(new Set(THEMES.map((theme) => theme.id)).size, 40);
    assert.ok(THEMES.every((theme) => [theme.bg, theme.bgTop, theme.text, theme.accent].every(isHexColor)));
    assert.equal(isTheme(CUSTOM_THEME_ID), true);
    assert.equal(themeColors("nope").id, "dark-ink");
  });
  h.test("transparency only changes the background alpha", () => {
    assert.equal(backgroundAlpha(0), 1);
    assert.equal(backgroundAlpha(100), MIN_ALPHA);
    const colors = themeColors("light-paper");
    const solid = themeVars(colors, 0);
    const clear = themeVars(colors, 100);
    assert.equal(clear["--fg"], solid["--fg"]);
    assert.equal(clear["--bg"], `rgba(247, 248, 251, ${MIN_ALPHA})`);
  });
  h.test("a board adds a metric once, removes it, and never loses its active metric", () => {
    const board = createBoard();
    const added = withMetric({ ...board, metrics: ["cpu"] }, "swap");
    assert.deepEqual(added.metrics, ["cpu", "swap"]);
    assert.equal(withMetric(added, "swap"), added, "a metric already shown is not added twice");
    assert.equal(withMetric(added, "nope"), added, "an unknown metric is not added");
    const removed = withoutMetric({ ...added, activeMetric: "cpu" }, "cpu");
    assert.deepEqual(removed.metrics, ["swap"]);
    assert.equal(removed.activeMetric, "swap");
  });
  h.test("a saved snapshot carries the board, the reading, the history and the processes", () => {
    const tab = readTab(4);
    const saved = JSON.parse(serializeSnapshot(tab));
    assert.equal(saved.format, "mysysmon-snapshot");
    assert.equal(saved.snapshot.seq, 4);
    assert.equal(saved.snapshot.history, undefined);
    assert.deepEqual(saved.history.seq, [1, 2, 3, 4]);
    assert.equal(saved.processes.list.length, 15);
    assert.equal(suggestedSnapshotName(tab, new Date(2026, 11, 5, 9, 7)), "TEST-PC-20261205-0907.json");
    assert.equal(suggestedSnapshotName({ data: { info: { hostName: "a/b c" } } }, new Date(2026, 0, 2, 3, 4)), "a-b-c-20260102-0304.json");
  });
  h.test("image drops are accepted at any size and unknown files are not", () => {
    assert.equal(classifyDrop({ name: "a.PNG", type: "" }), "image");
    assert.equal(classifyDrop({ name: "a.ico", type: "image/x-icon" }), "icon");
    assert.equal(classifyDrop({ name: "a.json", type: "application/json" }), "unknown");
    assert.equal(acceptImage({ name: "huge.png", type: "image/png", size: 80_000_000 }).ok, true);
    assert.equal(acceptImage({ name: "notes.txt", type: "text/plain", size: 10 }).ok, false);
  });
  h.test("font lists keep every system name", () => {
    assert.deepEqual(parseWindowsFonts("Malgun Gothic\r\nSegoe UI\r\nArial\r\n"), ["Arial", "Malgun Gothic", "Segoe UI"]);
    assert.deepEqual(parseFcList("/usr/share/fonts/a.ttf: Noto Sans,Noto Sans Bold:style=Regular\n"), ["Noto Sans"]);
    assert.equal(resolveFontList(Array.from({ length: 40 }, (_, index) => `Family ${index}`)).length, 40);
  });
  h.test("each panel takes the font of the surface it belongs to", () => {
    assert.deepEqual(FONT_SURFACES, ["scene", "cores", "processes", "storage"]);
    assert.equal(panelFontSurface("cores"), "cores");
    assert.equal(panelFontSurface("processes"), "processes");
    assert.equal(panelFontSurface("disks"), "storage");
    assert.equal(panelFontSurface("network"), "storage");
    assert.equal(panelFontSurface("system"), "storage");
    assert.equal(panelFontSurface("nope"), "storage");
  });

  h.category("Monitor");
  h.test("sizes read in 1024s or 1000s, with three figures", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(1536, "binary", "en"), "1.5 KB");
    assert.equal(formatBytes(1500, "decimal", "en"), "1.5 KB");
    assert.equal(formatBytes(16 * GB, "binary", "en"), "16 GB");
    assert.equal(formatBytes(1023 * 1024, "binary", "en"), "1 MB", "never 1,023 KB");
    assert.equal(formatBytes(null), "—");
    assert.equal(formatRate(2 * 1024 * 1024, "binary", "en"), "2 MB/s");
  });
  h.test("percent, temperature, clock and duration read naturally in both languages", () => {
    assert.equal(formatPercent(42.345, "en"), "42%");
    assert.equal(formatPercent(4.25, "en"), "4.3%", "one decimal below 10%");
    assert.equal(formatPercent(140, "en"), "100%");
    assert.equal(formatPercent(null), "—");
    assert.equal(toUnit(100, "f"), 212);
    assert.equal(formatTemp(61, "c", "en"), "61°C");
    assert.equal(formatTemp(61, "f", "en"), "142°F");
    assert.equal(formatCount(12345, "en"), "12,345");
    assert.equal(formatFreq(3400, "en"), "3.40 GHz");
    assert.equal(formatFreq(800, "en"), "800 MHz");
    assert.equal(formatLoad(1.234, "en"), "1.23");
    assert.equal(formatDuration(3 * 86400 + 4 * 3600 + 5 * 60, "en"), "3d 4h 5m");
    assert.equal(formatDuration(3 * 86400 + 4 * 3600 + 5 * 60, "ko"), "3일 4시간 5분");
    assert.equal(formatDuration(42, "en"), "42s");
    assert.match(formatClock(Date.UTC(2026, 11, 5, 1, 2, 3), "en"), /^\d\d:\d\d:\d\d$/);
  });
  h.test("every metric has a picture, a name in both languages, and a series or none", () => {
    assert.equal(METRICS.length, 11);
    assert.equal(new Set(METRIC_IDS).size, METRICS.length);
    for (const metric of METRICS) {
      assert.ok(metric.ko && metric.en, metric.id);
      assert.ok(knownIcons().includes(metric.icon), `${metric.id} icon ${metric.icon}`);
      if (metric.series) assert.ok(HISTORY_SERIES.includes(metric.series), metric.id);
    }
    assert.equal(findMetric("uptime").series, null);
    assert.equal(metricName("memory", "ko"), "메모리");
    assert.equal(metricName("memory", "en"), "Memory");
    assert.deepEqual(normalizeMetrics(["cpu", "x", "cpu"]), ["cpu"]);
  });
  h.test("an alert turns amber near the line and red past it; a low battery is the reverse", () => {
    assert.equal(toneFor("cpu", 10), "ok");
    assert.equal(toneFor("cpu", 80), "warn");
    assert.equal(toneFor("cpu", 95), "alert");
    assert.equal(toneFor("battery", 80), "ok");
    assert.equal(toneFor("battery", 20), "warn");
    assert.equal(toneFor("battery", 10), "alert");
    assert.equal(toneFor("battery", 10, DEFAULT_ALERTS, { plugged: true }), "ok", "a plugged-in battery is not an alarm");
    assert.equal(toneFor("cpu", null), "idle");
    assert.deepEqual(Object.keys(normalizeAlerts({})), ALERT_KEYS);
    assert.equal(normalizeAlerts({ temperature: 500 }).temperature, ALERT_LIMITS.temperature[1]);
  });
  h.test("a reading gives the text, the detail, the share and the tone of a metric", () => {
    const snap = fakeSnapshot(3);
    const options = view("en");
    const cpu = readMetric(snap, "cpu", options);
    assert.equal(cpu.available, true);
    assert.equal(cpu.text, formatPercent(snap.cpu.usage, "en"));
    assert.match(cpu.detail, /8 cores/);
    assert.equal(cpu.percent, snap.cpu.usage);
    const memory = readMetric(snap, "memory", options);
    assert.equal(memory.text, "50%");
    assert.match(memory.detail, /8 GB/);
    const disk = readMetric(snap, "disk", options);
    assert.equal(disk.percent, 60);
    const io = readMetric(snap, "diskio", options);
    assert.equal(io.text, "1.5 MB/s");
    assert.ok(io.percent > 0 && io.percent < 100, "rates are measured against the peak seen");
    const battery = readMetric(snap, "battery", options);
    assert.equal(battery.text, "72%");
    assert.match(battery.detail, /1h 30m/);
    const temp = readMetric(snap, "temperature", { ...options, tempUnit: "f" });
    assert.equal(temp.text, "142°F");
    const uptime = readMetric(snap, "uptime", options);
    assert.equal(uptime.percent, null);
    assert.equal(readMetric(fakeSnapshot(1, { battery: null }), "battery", options).available, false);
    assert.equal(readMetric(null, "cpu", options).available, false);
    assert.equal(readMetric(fakeSnapshot(1, { cpu: { usage: 97 } }), "cpu", options).tone, "alert");
    assert.match(summaryLine(snap, ["cpu", "memory"], options), /CPU .* · Memory 50%/);
  });
  h.test("a rate's gauge is its share of the busiest moment seen, never below a floor", () => {
    assert.equal(shareOfPeak(50, 100, 10), 50);
    assert.equal(shareOfPeak(5, 0, 10), 50, "a quiet start is measured against the floor");
    assert.equal(shareOfPeak(500, 100, 10), 100);
    assert.equal(shareOfPeak(null, 100, 10), null);
  });
  h.test("history merges new points only, keeps 600, and starts over when the sampler restarted", () => {
    const store = createHistory();
    mergeHistory(store, fakeHistory(0, 3));
    assert.deepEqual(store.seq, [1, 2, 3]);
    mergeHistory(store, fakeHistory(1, 5));
    assert.deepEqual(store.seq, [1, 2, 3, 4, 5], "points already held are not added twice");
    assert.equal(lastSeq(store), 5);
    assert.equal(store.series.cpu.length, 5);
    mergeHistory(store, fakeHistory(0, 2));
    assert.deepEqual(store.seq, [1, 2], "a lower sequence means a fresh sampler");
    const long = createHistory();
    mergeHistory(long, fakeHistory(0, HISTORY_LIMIT + 50));
    assert.equal(long.seq.length, HISTORY_LIMIT);
    assert.equal(long.seq[0], 51);
    assert.equal(seriesTail(long, "cpu", 10).length, 10);
    assert.equal(seriesTail(null, "cpu").length, 0);
  });
  h.test("an address gets a scheme, keeps its token, and names its API paths", () => {
    assert.equal(normalizeHost(""), "");
    assert.equal(normalizeHost("192.168.0.5:7878"), "http://192.168.0.5:7878");
    assert.equal(normalizeHost("https://srv.example/?token=a b"), "https://srv.example/?token=a%20b");
    assert.equal(normalizeHost("ftp://x"), "");
    assert.equal(normalizeHost("http://"), "");
    assert.equal(apiUrl("192.168.0.5:7878", "snapshot", { since: 4 }), "http://192.168.0.5:7878/api/snapshot?since=4");
    assert.equal(apiUrl("http://h:1/?token=k", "processes", { sort: "cpu", filter: "" }), "http://h:1/api/processes?sort=cpu&token=k");
    assert.equal(hostLabel("http://h:1/?token=k"), "h:1");
  });
  h.test("a local source asks the platform; a remote one asks the address, and says why it failed", async () => {
    const sampler = createFakeSampler();
    const local = createSource({ platform: { sysSnapshot: sampler.snapshot, sysProcesses: sampler.processes, sysInterval: sampler.setInterval } });
    assert.equal(local.kind, "local");
    assert.equal((await local.snapshot(0)).seq, 1);
    await local.setInterval(1000);
    assert.deepEqual(sampler.intervals, [1000]);
    const remote = createSource({ platform: { fetch: remoteFetch(createFakeSampler()) }, host: "10.0.0.2:7878" });
    assert.equal(remote.kind, "remote");
    const snap = await remote.snapshot(0);
    assert.equal(snap.info.hostName, "TEST-PC");
    assert.equal((await remote.processes({ sort: "memory", limit: 5 })).list.length, 5);
    const locked = createSource({ platform: { fetch: remoteFetch(createFakeSampler(), { token: "k" }) }, host: "10.0.0.2:7878" });
    await assert.rejects(() => locked.snapshot(0), (error) => error.code === "TOKEN_REQUIRED");
    const keyed = createSource({ platform: { fetch: remoteFetch(createFakeSampler(), { token: "k" }) }, host: "10.0.0.2:7878/?token=k" });
    assert.equal((await keyed.snapshot(0)).seq, 1);
    const down = createSource({ platform: { fetch: async () => Promise.reject(new Error("refused")) }, host: "10.0.0.9" });
    await assert.rejects(() => down.snapshot(0), (error) => error.code === "HOST_UNREACHABLE");
    const wrong = createSource({ platform: { fetch: async () => ({ ok: true, status: 200, json: async () => JSON.parse("<html>") }) }, host: "10.0.0.9" });
    await assert.rejects(() => wrong.snapshot(0), (error) => error.code === "HOST_UNREACHABLE" && /not a MySysMon server/.test(error.message));
    const missing = createSource({ platform: { fetch: async () => jsonResponse({}, false, 404) }, host: "10.0.0.9" });
    await assert.rejects(() => missing.snapshot(0), /HTTP 404/);
  });
  h.test("a plain browser page reports only what a browser may know", async () => {
    const probe = createBrowserProbe({
      navigator: { hardwareConcurrency: 6, deviceMemory: 8, platform: "Win32", getBattery: async () => ({ level: 0.5, charging: true, dischargingTime: Infinity }) },
      location: { hostname: "localhost" },
    });
    const first = await probe.snapshot(0);
    assert.equal(first.browserOnly, true);
    assert.equal(first.info.logicalCores, 6);
    assert.equal(first.memory.total, 8 * GB);
    assert.equal(first.battery.percent, 50);
    assert.equal(first.battery.charging, true);
    assert.equal(first.battery.secondsLeft, null);
    assert.equal(first.cpu.usage, null);
    const second = await probe.snapshot(first.seq);
    assert.deepEqual(second.history.seq, [2]);
    assert.equal((await probe.processes()).list.length, 0);
    const bare = await createBrowserProbe({ navigator: {} }).snapshot(0);
    assert.equal(bare.battery, null);
  });
  h.test("the single view shows one metric large with its gauge, chart and source", () => {
    const tab = readTab(5);
    tab.selectedMetric = "memory";
    const html = renderMonitorHtml({ ...view("en"), tab, mode: "single" });
    assert.match(html, /class="monitor-scene"[^>]*data-metric="memory"/);
    assert.match(html, /data-scene-advance="1"/);
    assert.match(html, /class="scene-price"[^>]*>50%</);
    assert.match(html, /TEST-PC/);
    assert.match(html, /data-art="gauge"/);
    assert.match(html, /class="spark-line"/);
    assert.equal((html.match(/data-metric-step/g) || []).length, 2, "previous and next sit on the edges");
    const lone = renderMonitorHtml({ ...view("en"), tab: readTab(2, {}, ["cpu"]), mode: "single" });
    assert.doesNotMatch(lone, /data-metric-step|data-scene-advance/, "one metric has nowhere to move to");
  });
  h.test("the board view lists every metric with its value, detail and chart", () => {
    const tab = readTab(4);
    const html = renderMonitorHtml({ ...view("ko"), tab, mode: "all" });
    assert.equal((html.match(/class="metric-row/g) || []).length, DEFAULT_METRICS.length);
    assert.match(html, /data-gui="metric-head"/);
    assert.match(html, /class="metric-bar"/);
    assert.doesNotMatch(html, /row-grip/, "the board is ordered in Settings, not by dragging on it");
    assert.equal(boardRowCount(tab), DEFAULT_METRICS.length);
  });
  h.test("an empty, unreachable or browser-only window says so instead of drawing zeros", () => {
    const t = view("en").t;
    const none = createDocument({ metrics: ["cpu"] }).tabs[0];
    none.board.metrics = [];
    assert.match(renderMonitorHtml({ ...view("en"), tab: none }), new RegExp(t("monitor.noMetrics")));
    const failed = createDocument().tabs[0];
    failed.error = "10.0.0.9 could not be reached";
    assert.match(renderMonitorHtml({ ...view("en"), tab: failed }), /data-tone="alert">10\.0\.0\.9 could not be reached/);
    const browser = readTab(1, { browserOnly: true, cpu: { usage: null, cores: [] } });
    browser.selectedMetric = "cpu";
    assert.match(renderMonitorHtml({ ...view("en"), tab: browser }), /data-gui="browser-hint"/);
    assert.equal(boardRowCount(browser), DEFAULT_METRICS.length + 1);
  });
  h.test("a chart scales percentages to 100 and draws nothing from one point", () => {
    assert.match(sparkSvg([1]), /spark-base/);
    assert.doesNotMatch(sparkSvg([1]), /spark-line/);
    const full = sparkSvg([0, 100], { height: 40, max: 100 });
    assert.match(full, /L\d+(\.\d)? 1\.0/, "100 reaches the top");
    assert.match(sparkSvg([null, 5, null, 7]), /spark-line/);
    assert.match(gaugeSvg(50, "warn", "cpu"), /data-tone="warn"/);
    assert.match(gaugeSvg(null, "idle", "uptime"), /stroke-dasharray="0\.0 /);
    assert.equal(CHART_POINTS, 90);
  });
  h.test("each panel lists its own rows and sizes itself to them", () => {
    const tab = readTab(6);
    const options = view("en");
    const cores = renderPanelHtml({ ...options, panel: "cores", tab });
    assert.equal((cores.match(/data-gui="core"/g) || []).length, 8);
    assert.match(cores, /Test CPU 8-Core/);
    const processes = renderPanelHtml({ ...options, panel: "processes", tab });
    assert.equal((processes.match(/data-gui="process"/g) || []).length, 15);
    assert.equal((processes.match(/data-action="process-sort"/g) || []).length, 4);
    assert.match(processes, /data-sort="cpu"[^>]*aria-pressed="true"/);
    const disks = renderPanelHtml({ ...options, panel: "disks", tab });
    assert.equal((disks.match(/data-gui="disk"/g) || []).length, 2);
    assert.match(disks, /data-mount="C:\\"[^>]*data-tone="warn"/, "an 80% drive is close to its 90% line");
    const network = renderPanelHtml({ ...options, panel: "network", tab });
    assert.match(network, /data-interface="Wi-Fi"/);
    assert.match(network, /192\.168\.0\.10/);
    const system = renderPanelHtml({ ...options, panel: "system", tab });
    assert.match(system, /TEST-PC/);
    assert.match(system, /CPU Package/);
    assert.equal(panelRowCount("cores", tab), 4);
    assert.equal(panelRowCount("processes", tab, { processLimit: 15 }), 15);
    assert.equal(panelRowCount("disks", tab), 2);
    assert.equal(panelRowCount("system", tab, options), systemRows(tab, options).length);
    assert.ok(panelFitHeight("processes", 30, panelMaxBody(600)) <= panelMaxBody(600), "a long list is capped by the screen");
    assert.ok(panelFitHeight("cores", 4) > panelFitHeight("system", 4), "the cores panel also draws a chart");
    assert.deepEqual(PANELS, ["cores", "processes", "disks", "network", "system"]);
    assert.deepEqual(SECTIONS, ["metrics", ...PANELS]);
    assert.equal(panelRowCount("metrics", tab), DEFAULT_METRICS.length);
    assert.match(renderPanelHtml({ ...options, panel: "metrics", tab }), /data-gui="metrics-panel"/);
  });
  h.test("the overview draws one card per part, each with its own window button", () => {
    const options = view("en");
    const html = renderMonitorHtml({ ...options, tab: readTab(3), mode: "overview" });
    const sections = [...html.matchAll(/data-gui="overview-card" data-section="(\w+)"/g)].map((match) => match[1]);
    assert.deepEqual(sections, SECTIONS);
    assert.equal([...html.matchAll(/data-cmd="popout:(\w+)"/g)].length, 6);
    assert.equal([...html.matchAll(/class="ov-body[^"]*"[^>]*data-no-drag="1"/g)].length, 6, "a card's list scrolls instead of moving the window");
    assert.equal([...html.matchAll(/data-gui="overview-move" data-no-drag="1"/g)].length, 6, "every card has its move marker");
    assert.equal([...html.matchAll(/data-gui="overview-resize" data-no-drag="1"/g)].length, 6, "and its resize marker");
    assert.match(html, /class="ov-head"[^>]*>\s*<span class="ov-move"[^>]*><svg[^>]*>.*?<\/svg><\/span><span class="ov-icon">/s, "three lines left of the card's icon");
    assert.equal([...html.matchAll(/class="ov-resize"[^>]*><svg class="grip-svg"[^>]*><g fill="currentColor">(?:<circle[^>]*\/>){6}<\/g>/g)].length, 6, "a triangle of six dots");
    assert.doesNotMatch(html, /is-free/, "no saved layout: the folding grid");
    for (const edge of ["n", "s", "e", "w", "nw", "ne", "sw"]) {
      assert.equal([...html.matchAll(new RegExp(`data-gui="overview-edge" data-edge="${edge}" data-no-drag="1"`, "g"))].length, 6, `every card resizes from ${edge}`);
    }
    assert.ok(knownIcons().includes("drag"));
    assert.ok(knownIcons().includes("overview") && knownIcons().includes("popout"));
    for (const section of SECTIONS) assert.ok(knownIcons().includes(SECTION_ICON[section]), section);
  });
  h.test("moved cards keep their places; a single part shows no markers", () => {
    const options = view("en");
    const layout = Object.fromEntries(SECTIONS.map((id, index) => [id, { x: index * 20, y: index * 30, width: 300, height: 260, z: index + 1 }]));
    const html = renderMonitorHtml({ ...options, tab: readTab(3), mode: "overview", overviewLayout: layout });
    assert.match(html, /class="overview is-free" style="width:400px;height:410px"/);
    assert.match(html, /data-section="disks" style="left:60px;top:90px;width:300px;height:260px;z-index:4"/);
    const alone = renderMonitorHtml({ ...options, tab: readTab(3), mode: "focus", focusSection: "disks", overviewLayout: layout });
    assert.doesNotMatch(alone, /overview-move|overview-resize|is-free|left:/);
  });
  h.test("card layout: snapped to the grid, kept on the page and no smaller than the minimum", () => {
    const rect = { x: 100, y: 100, width: 300, height: 260, z: 1 };
    assert.deepEqual(movedCard(rect, 33, -14), { ...rect, x: 130, y: 90 });
    assert.deepEqual(movedCard(rect, -500, -500), { ...rect, x: 0, y: 0 });
    assert.deepEqual(resizedCard(rect, 47, 26), { ...rect, width: 350, height: 290 });
    assert.deepEqual(resizedCard(rect, -900, -900), { ...rect, width: CARD_MIN.width, height: CARD_MIN.height });
    assert.equal(movedCard(rect, 7, 0).x % CARD_SNAP, 0);
    const full = Object.fromEntries(SECTIONS.map((id, index) => [id, { x: index, y: 0, width: 10, height: "20", z: index }]));
    const clean = sanitizeOverviewLayout(full, SECTIONS);
    assert.deepEqual(clean.metrics, { x: 0, y: 0, width: CARD_MIN.width, height: CARD_MIN.height, z: 0 });
    const partial = { ...full };
    delete partial.system;
    assert.equal(sanitizeOverviewLayout(partial, SECTIONS), null, "a missing card sends the overview back to the grid");
    assert.equal(sanitizeOverviewLayout("x", SECTIONS), null);
    assert.equal(sanitizeSettings({ overviewLayout: partial }).overviewLayout, null);
    assert.equal(sanitizeSettings({}).overviewLayout, null, "a fresh start uses the grid");
    assert.deepEqual(Object.keys(sanitizeSettings({ overviewLayout: full }).overviewLayout), SECTIONS);
    assert.deepEqual(layoutExtent({ a: { x: 10, y: 20, width: 300, height: 200 }, b: { x: 400, y: 0, width: 250, height: 100 } }), { width: 650, height: 220 });
    const raised = raiseCard({ a: { z: 3 }, b: { z: 1 }, c: { z: 2 } }, "b");
    assert.deepEqual([raised.a.z, raised.b.z, raised.c.z], [2, 3, 1]);
  });
  h.test("a card resizes from every edge and corner, the opposite side staying put", () => {
    const rect = { x: 100, y: 100, width: 300, height: 260, z: 1 };
    assert.deepEqual(resizedEdge(rect, "e", 33, 99), { ...rect, width: 330 });
    assert.deepEqual(resizedEdge(rect, "s", 99, -41), { ...rect, height: 220 });
    assert.deepEqual(resizedEdge(rect, "w", -38, 0), { ...rect, x: 60, width: 340 }, "the right edge stays");
    assert.deepEqual(resizedEdge(rect, "n", 0, 52), { ...rect, y: 150, height: 210 }, "the bottom edge stays");
    assert.deepEqual(resizedEdge(rect, "nw", -500, -500), { ...rect, x: 0, y: 0, width: 400, height: 360 }, "never past the page's corner");
    assert.deepEqual(resizedEdge(rect, "w", 900, 0), { ...rect, x: 400 - CARD_MIN.width, width: CARD_MIN.width }, "never under the smallest size");
    assert.deepEqual(resizedEdge(rect, "se", 20, 30), { ...rect, width: 320, height: 290 });
    assert.deepEqual(resizedEdge(rect, "ne", 20, -30), { ...rect, y: 70, width: 320, height: 290 });
    assert.equal(CARD_EDGES.n, "ns-resize");
    assert.equal(CARD_EDGES.sw, "nesw-resize");
  });
  h.test("fitted to the window, the arranged cards fill it, fold rows that cannot fit, and keep their proportions", () => {
    assert.deepEqual(shareOut([1, 1, 2], 400, 50), [100, 100, 200]);
    assert.deepEqual(shareOut([10, 1000], 400, 150), [150, 250], "no share under the minimum");
    assert.deepEqual(shareOut([1, 1], 100, 80), [80, 80], "too little room: every share is the minimum");
    assert.equal(shareOut([3, 3, 3], 100, 10).reduce((a, b) => a + b), 100);
    const layout = {
      a: { x: 0, y: 0, width: 300, height: 300, z: 1 },
      b: { x: 320, y: 10, width: 600, height: 200, z: 2 },
      c: { x: 0, y: 330, width: 400, height: 150, z: 3 },
    };
    const area = { width: 1210, height: 910 };
    const fit = arrangeCards(layout, area);
    // Row one shares 1200 px 1:2; the rows share 900 px 300:150.
    assert.deepEqual([fit.a.x, fit.a.y, fit.a.width, fit.a.height], [0, 0, 400, 600]);
    assert.deepEqual([fit.b.x, fit.b.y, fit.b.width, fit.b.height], [410, 0, 800, 600]);
    assert.deepEqual([fit.c.x, fit.c.y, fit.c.width, fit.c.height], [0, 610, 1210, 300]);
    const right = Math.max(...Object.values(fit).map((r) => r.x + r.width));
    const bottom = Math.max(...Object.values(fit).map((r) => r.y + r.height));
    assert.deepEqual([right, bottom], [area.width, area.height], "the cards fill the room exactly");
    const narrow = arrangeCards(layout, { width: 450, height: 900 });
    assert.deepEqual([narrow.a.x, narrow.b.x, narrow.b.y > narrow.a.y], [0, 0, true], "a row too wide for the window folds");
    for (const rect of Object.values(narrow)) assert.ok(rect.x + rect.width <= 450 && rect.width >= CARD_MIN.width);
    const rows = { a: { x: 0, y: 0, width: 300, height: 300, z: 1 }, b: { x: 0, y: 400, width: 300, height: 300, z: 2 }, c: { x: 0, y: 800, width: 300, height: 300, z: 3 }, d: { x: 0, y: 1200, width: 300, height: 300, z: 4 } };
    const short = arrangeCards(rows, { width: 800, height: 400 });
    assert.deepEqual(Object.values(short).map((r) => [r.x > 0, r.y > 0]), [[false, false], [true, false], [false, true], [true, true]], "four rows that cannot fit the height flow into two, in order");
    assert.ok(Math.max(...Object.values(short).map((r) => r.y + r.height)) <= 400);
    const again = arrangeCards(fit, area);
    assert.deepEqual(again, fit, "fitting a fitted layout changes nothing");
    const back = arrangeCards(arrangeCards(fit, { width: 900, height: 700 }), area);
    for (const id of Object.keys(fit)) {
      assert.ok(Math.abs(back[id].width - fit[id].width) <= 2 && Math.abs(back[id].height - fit[id].height) <= 2, `${id} comes back to its size`);
    }
  });
  h.test("card layouts are saved by name and come back from the settings", () => {
    const one = Object.fromEntries(SECTIONS.map((id, index) => [id, { x: index * 10, y: 0, width: 300, height: 260, z: index + 1 }]));
    const two = Object.fromEntries(SECTIONS.map((id, index) => [id, { x: 0, y: index * 10, width: 280, height: 200, z: index + 1 }]));
    let list = withSavedLayout([], "  My   desk ", one);
    list = withSavedLayout(list, "Wide", two);
    assert.deepEqual(list.map((item) => item.name), ["My desk", "Wide"]);
    list = withSavedLayout(list, "My desk", two);
    assert.deepEqual(list.map((item) => item.name), ["My desk", "Wide"], "the same name is replaced in place");
    assert.deepEqual(list[0].layout, two);
    assert.notEqual(list[0].layout, two, "a copy, not the live layout");
    assert.deepEqual(withSavedLayout(list, "   ", one), list, "no name, nothing saved");
    const settings = sanitizeSettings(JSON.parse(JSON.stringify({ savedCardLayouts: [...list, { name: "broken", layout: { metrics: one.metrics } }, { name: "", layout: one }] })));
    assert.deepEqual(settings.savedCardLayouts, list, "bad entries are dropped on the way in");
    let many = [];
    for (let i = 0; i < MAX_SAVED_LAYOUTS + 3; i += 1) many = withSavedLayout(many, `L${i}`, one);
    assert.equal(many.length, MAX_SAVED_LAYOUTS);
    assert.equal(many.at(-1).name, `L${MAX_SAVED_LAYOUTS + 2}`, "the oldest goes first");
    assert.deepEqual(sanitizeSavedLayouts("x", SECTIONS), []);
    assert.deepEqual(sanitizeSettings({}).savedCardLayouts, []);
  });
  h.test("auto-arrange keeps the rows and order the cards stand in, their sizes, and leaves no overlap", () => {
    // Two rough rows: c sits a little lower than a but above a's middle, so it joins a's row; b is right of c.
    const layout = {
      a: { x: 30, y: 20, width: 300, height: 200, z: 1 },
      b: { x: 700, y: 0, width: 250, height: 260, z: 2 },
      c: { x: 380, y: 90, width: 280, height: 180, z: 3 },
      d: { x: 500, y: 400, width: 260, height: 170, z: 4 },
      e: { x: 40, y: 330, width: 320, height: 220, z: 5 },
    };
    const tidy = arrangeCards(layout);
    assert.deepEqual(Object.keys(tidy), ["a", "b", "c", "d", "e"], "the saved order is kept");
    const at = (id) => [tidy[id].x, tidy[id].y];
    assert.deepEqual(at("a"), [0, 0]);
    assert.deepEqual(at("c"), [300 + ARRANGE_GAP, 0]);
    assert.deepEqual(at("b"), [300 + 280 + 2 * ARRANGE_GAP, 0]);
    assert.deepEqual(at("e"), [0, 260 + ARRANGE_GAP], "the second row starts under the tallest card");
    assert.deepEqual(at("d"), [320 + ARRANGE_GAP, 260 + ARRANGE_GAP]);
    for (const id of Object.keys(layout)) {
      assert.deepEqual([tidy[id].width, tidy[id].height, tidy[id].z], [layout[id].width, layout[id].height, layout[id].z], id);
    }
    const ids = Object.keys(tidy);
    for (const p of ids) for (const q of ids) {
      if (p >= q) continue;
      const A = tidy[p];
      const B = tidy[q];
      assert.ok(A.x + A.width <= B.x || B.x + B.width <= A.x || A.y + A.height <= B.y || B.y + B.height <= A.y, `${p} and ${q} overlap`);
    }
    assert.deepEqual(arrangeCards(tidy), tidy, "arranging twice changes nothing");
  });
  h.test("the section menu opens its own part first, then the other five", () => {
    const t = createI18n("en").t;
    const tr = (key, vars) => formatMessage(t(key), vars);
    const items = buildMenuItems("section", { t: tr, section: "network", overview: true });
    assert.equal(items[0].id, "popout:network");
    assert.equal(items[1].id, "focus:network", "or show it alone in this window");
    assert.equal(buildMenuItems("section", { t: tr, section: "network", focus: true }).some((item) => item.id.startsWith("focus:")), false);
    assert.equal(items[0].label, "Open “Network” in its own window");
    assert.deepEqual(items.filter((item) => item.id.startsWith("popout:")).map((item) => item.id).sort(), SECTIONS.map((id) => `popout:${id}`).sort());
    assert.equal(items.find((item) => item.id === "overview").label, "Leave the overview");
    assert.equal(new Set(items.map((item) => item.icon)).size, items.length, "every row has its own picture");
    assert.equal(items.some((item) => item.id === "reset-card-layout"), false, "the grid has nothing to reset");
    const moved = buildMenuItems("section", { t: tr, section: "network", overview: true, cardLayout: true });
    assert.equal(moved.find((item) => item.id === "reset-card-layout").label, "Reset the card layout");
    assert.equal(moved.find((item) => item.id === "arrange-cards").label, "Arrange the cards (from where they are, to fit the window)");
    assert.equal(items.some((item) => item.id === "arrange-cards"), false, "the grid is already tidy");
    assert.equal(items.find((item) => item.id === "card-layouts").label, "Save or load a card layout…", "saved layouts can be loaded from the grid too");
    assert.equal(moved.some((item) => item.id === "card-layouts"), true);
    assert.equal(buildMenuItems("section", { t: tr, section: "network", focus: true }).some((item) => item.id === "card-layouts"), false);
    assert.equal(new Set(moved.map((item) => item.icon)).size, moved.length);
    assert.equal(buildMenuItems("section", { t: tr, section: "network", focus: true, cardLayout: true }).some((item) => item.id === "reset-card-layout"), false);
    assert.equal(buildMenuItems("window", { t: tr }).find((item) => item.id === "overview").label, "Overview of all six");
  });
  h.test("each part's gauge reads its own metric in its own colours", () => {
    const options = view("en");
    const tab = readTab(3);
    assert.equal(sectionGaugeMetric("cores", tab), "cpu");
    assert.equal(sectionGaugeMetric("disks", tab), "disk");
    assert.equal(sectionGaugeMetric("system", tab), "memory");
    tab.selectedMetric = "memory";
    assert.equal(sectionGaugeMetric("metrics", tab), "memory", "the metrics card follows the chosen metric");
    const html = sectionGaugeHtml("system", tab, options);
    for (const color of GAUGE_COLORS.system) assert.ok(html.includes(color), color);
    assert.match(html, /stroke:url\(#ovg-system\)/);
    const drives = sectionGaugeHtml("disks", tab, options);
    assert.equal([...drives.matchAll(/data-gui="drive-gauge"/g)].length, tab.data.disk.list.length, "one gauge per drive");
    const nets = sectionGaugeHtml("network", tab, options);
    assert.equal([...nets.matchAll(/data-gui="interface-gauge"/g)].length, tab.data.network.interfaces.length, "one gauge per interface");
    assert.equal(new Set([...nets.matchAll(/id="(ov-interface-\d+)"/g)].map((match) => match[1])).size, tab.data.network.interfaces.length);
    assert.equal(Object.keys(GAUGE_COLORS).sort().join(), [...SECTIONS].sort().join());
    const alone = renderMonitorHtml({ ...options, tab, mode: "focus", focusSection: "disks" });
    assert.deepEqual([...alone.matchAll(/data-section="(\w+)"/g)].map((match) => match[1]), ["disks"]);
    assert.match(alone, /is-focus/);
    assert.match(alone, /data-gui="overview-back"/);
    const fallback = renderMonitorHtml({ ...options, tab, mode: "focus", focusSection: "nope" });
    assert.match(fallback, /data-section="metrics"/);
  });
  h.test("CPU peak, average and minimum come from every reading kept", () => {
    const tab = readTab(3);
    tab.history.series.cpu = [10, 50, null, 30];
    const stats = cpuStats(tab);
    assert.deepEqual(stats, { peak: 50, average: 30, min: 10, count: 3 });
    assert.equal(cpuStats({ history: null }), null);
    const options = view("en");
    const rings = cpuGaugesHtml(tab, options);
    assert.deepEqual([...rings.matchAll(/data-key="(\w+)"/g)].map((match) => match[1]), ["now", "peak", "average", "min"]);
    assert.match(rings, />50%</);
    assert.match(rings, /3 readings/);
    const panel = renderPanelHtml({ ...options, panel: "cores", tab });
    assert.deepEqual([...panel.matchAll(/data-stat="(\w+)"/g)].map((match) => match[1]), ["peak", "average", "min"]);
    assert.equal(panelFitHeight("cores", 4, 2000) - panelFitHeight("system", 4, 2000), PANEL_CHART + PANEL_STATS, "the CPU window has room for its chart and the row");
  });
  h.test("settings open on the overview and keep which part was shown alone", () => {
    assert.equal(sanitizeSettings({}).sceneMode, "overview");
    assert.equal(sanitizeSettings({ sceneMode: "focus", focusSection: "network" }).focusSection, "network");
    assert.equal(sanitizeSettings({ focusSection: "nope" }).focusSection, "metrics");
    assert.equal(sanitizeSettings({ sceneMode: "nope" }).sceneMode, "overview");
  });
  h.test("the overview grows the window once, within the screen", () => {
    assert.deepEqual(overviewWindowSize({ width: 760, height: 640 }, { width: 1920, height: 1040 }), OVERVIEW_SIZE);
    assert.deepEqual(overviewWindowSize({ width: 760, height: 640 }, { width: 1280, height: 720 }), { width: 1240, height: 680 });
    assert.deepEqual(overviewWindowSize({ width: 1600, height: 1000 }, { width: 1920, height: 1040 }), { width: 1600, height: 1000 }, "a larger window is left alone");
    assert.deepEqual(overviewWindowSize({ width: 760, height: 640 }, null), OVERVIEW_SIZE);
  });
  h.test("a panel waits for the first reading and a browser page explains itself", () => {
    const options = view("en");
    assert.match(renderPanelHtml({ ...options, panel: "cores", tab: createDocument().tabs[0] }), new RegExp(options.t("metric.waiting")));
    const browser = readTab(1, { browserOnly: true });
    assert.match(renderPanelHtml({ ...options, panel: "disks", tab: browser }), /mysysmon-web/);
    assert.match(renderPanelHtml({ ...options, panel: "system", tab: browser }), /data-gui="sys-row"/);
  });
  h.test("a metric's summary line suits a status bar or a copied note", () => {
    const tab = readTab(3);
    assert.equal(metricSummary(tab, "memory", view("en")), "Memory 50% (8 GB / 16 GB)");
    assert.equal(metricSummary({ data: null }, "memory", view("en")), "Memory —");
  });

  h.category("Print");
  h.test("print scopes cover the current tab or all tabs, a page per section", () => {
    const tabs = [readTab(3), readTab(4)];
    const one = buildPrintModel({ scope: "current", tabs, activeIndex: 1, pageSetup: {}, language: "en", sections: ["metrics", "system"], view: view("en") });
    assert.equal(one.pages.length, 2);
    assert.match(one.html, /TEST-PC/);
    const all = buildPrintModel({ scope: "all", tabs, activeIndex: 0, pageSetup: {}, language: "ko", sections: ["metrics"], view: view("ko") });
    assert.equal(all.pages.length, 2);
    assert.match(all.html, /시스템 보고서/);
    assert.deepEqual(normalizeSections(["nope"]), PRINT_SECTIONS, "nothing chosen means everything");
    assert.deepEqual(normalizeSections(["system", "metrics"]), ["metrics", "system"]);
  });
  h.test("a long process list runs onto more pages, and an empty tab says so", () => {
    const tab = readTab(3);
    tab.processes = fakeProcesses({ limit: 40 });
    const model = buildPrintModel({ scope: "current", tabs: [tab], activeIndex: 0, pageSetup: { paper: "A5", scale: 125 }, language: "en", sections: ["processes"], view: view("en") });
    assert.ok(model.pages.length >= 2, `${model.pages.length} pages`);
    const empty = buildPrintModel({ scope: "current", tabs: [createDocument().tabs[0]], activeIndex: 0, pageSetup: {}, language: "en", sections: ["disks"], view: view("en") });
    assert.equal(empty.pages.length, 1);
    assert.match(empty.html, /No values/);
  });
  h.test("paper, margins, scale and page numbers come from the setup", () => {
    assert.deepEqual(paperSize({ paper: "A4", orientation: "landscape" }), { width: 297, height: 210 });
    const setup = normalizeSetup({ paper: "nope", margin: 3, scale: 999, pageNumberAt: "middle" });
    assert.equal(setup.paper, "A4");
    assert.ok(MARGINS.includes(setup.margin));
    assert.ok(SCALES.includes(setup.scale));
    assert.ok(PAPERS.includes("Letter"));
  });

  h.category("Windows");
  h.test("each window keeps its own board; the rest of the settings are shared", () => {
    const board = { ...sanitizeSettings({}).defaultBoard, host: "http://10.0.0.2:7878", metrics: ["cpu", "memory"] };
    const slots = sanitizeWindowSlots([
      { id: "w1", board, bounds: { x: 10, y: 20, width: 500, height: 400 } },
      { id: "w1", board },
      { id: "../evil", board },
      { id: "w2" },
      null,
    ]);
    assert.deepEqual(slots.map((slot) => slot.id), ["w1", "w2"]);
    assert.equal(slots[0].board.host, "http://10.0.0.2:7878");
    assert.deepEqual(slots[0].bounds, { x: 10, y: 20, width: 500, height: 400 });
    assert.equal(slots[1].bounds, null);
    assert.equal(slots[1].board.host, "", "a slot without a board starts on the starter board");
    assert.deepEqual(slots[1].board.metrics, DEFAULT_METRICS);
    const shared = sharedSettings({ language: "en", theme: "dark-ink", defaultBoard: board, windowSize: { width: 1, height: 1 }, windows: slots });
    assert.deepEqual(Object.keys(shared).sort(), ["language", "theme"]);
    for (const field of WINDOW_FIELDS) assert.equal(field in shared, false, field);
    assert.match(windowLabel(sanitizeSettings({}).defaultBoard, "ko", 0), /^1\. 이 컴퓨터 · CPU, 메모리 외 4$/);
    assert.match(windowLabel(board, "en", 1), /^2\. 10\.0\.0\.2:7878 · CPU, Memory$/);
    assert.match(windowLabel(board, "en", 1), /^2\. /);
    // The Tauri shell restores every slot, and the page sanitizes a board before it is stored.
    const shell = fs.readFileSync(path.join(root, "src-tauri/src/lib.rs"), "utf8");
    const store = fs.readFileSync(path.join(root, "src-tauri/src/store.rs"), "utf8");
    const desktop = fs.readFileSync(path.join(root, "src/platform/desktop.js"), "utf8");
    assert.match(shell, /for entry in slots\(&read_settings_file\(app\)\)/);
    assert.match(shell, /fn open_new_window\(app: &AppHandle, board: Value\)/);
    assert.match(desktop, /api\.newWindow\?\.\(sanitizeBoard\(board\)\)/);
    assert.match(desktop, /api\.writeSettings\(data, sanitizeBoard\(data\?\.defaultBoard\)\)/);
    assert.match(store, /view\["fonts"\] = entry/);
    assert.match(store, /entry\["fonts"\] = fonts\.clone\(\)/);
    for (const field of WINDOW_FIELDS) assert.match(store, new RegExp(`"${field}"`), field);
    assert.match(store, new RegExp(`MAX_EXTRA_WINDOWS: usize = ${MAX_EXTRA_WINDOWS}`));
    const ownFonts = sanitizeWindowSlots([{ id: "w3", fonts: { cores: { name: { fontSize: 19 } } } }]);
    assert.equal(ownFonts[0].fonts.cores.name.fontSize, 19);
    assert.equal(ownFonts[0].fonts.scene.name.fontSize, 22);
    assert.equal("fonts" in sharedSettings({ language: "en", fonts: ownFonts[0].fonts }), false);
  });
  h.test("the font style is four switches, read from the older single choice when missing", () => {
    const old = sanitizeSettings({ fontStyle: "bolditalic" });
    assert.equal(old.fontBold, true);
    assert.equal(old.fontItalic, true);
    assert.equal(old.fontUnderline, false);
    assert.equal(old.fontStrike, false);
    const fresh = sanitizeSettings({ fontBold: false, fontItalic: true, fontUnderline: true, fontStrike: true, fontStyle: "bold" });
    assert.equal(fresh.fontBold, false, "the switches win over the old choice");
    assert.equal(fresh.fontStyle, "italic");
    assert.equal(fontStyleOf(true, false), "bold");
    const fitted = listFontScale({
      name: { fontSize: 22 },
      price: { fontSize: 44 },
      change: { fontSize: 16 },
      note: { fontSize: 16 },
    });
    assert.equal(fitted, 0.409);
    assert.equal(Math.round(22 * fitted), Math.round(44 * fitted / 2));
    assert.equal(listFontScale({ name: { fontSize: 12 }, price: { fontSize: 12 }, change: { fontSize: 12 }, note: { fontSize: 12 } }), 1);
    const face = fontFace({ fontFamily: "Arial", fontSize: 18, fontBold: true, fontUnderline: true, fontStrike: true });
    assert.deepEqual(face, { family: '"Arial", sans-serif', size: "18px", bold: true, italic: false, decoration: "underline line-through" });
    assert.equal(fontFace({}).decoration, "none");
    const kept = sanitizeSettings({ fontSize: 18, fontFamily: "Arial", fontItalic: true });
    assert.equal(kept.fontSize, 18, "the older single size stays on the file");
    assert.equal(kept.fonts.scene.name.fontSize, 22, "the name keeps the size the scene already uses");
    assert.equal(kept.fonts.scene.price.fontSize, 44);
    assert.equal(kept.fonts.cores.name.fontSize, 22);
    assert.equal(kept.fonts.scene.name.fontFamily, "Arial");
    assert.equal(kept.fonts.scene.price.fontItalic, true);
    assert.equal(kept.fonts.scene.name.fontBold, false);
    assert.equal(old.fonts.scene.name.fontBold, true, "the older bold switch still applies to every piece");
    assert.equal(old.fonts.storage.price.fontBold, true);
    const custom = sanitizeSettings({ fonts: { price: { fontSize: 30, fontBold: true }, note: { fontSize: 9 } } });
    assert.equal(custom.fonts.scene.price.fontSize, 30);
    assert.equal(custom.fonts.processes.price.fontBold, true);
    assert.equal(custom.fonts.storage.note.fontSize, 9);
    assert.equal(custom.fonts.scene.name.fontSize, 22);
    assert.equal(custom.fontSize, 14);
  });

  h.category("Layout");
  h.test("menus stay one column and are not clipped to the window", () => {
    const items = [
      { label: "새로 만들기", shortcut: "Ctrl+N" },
      { label: "다른 이름으로 저장", shortcut: "Ctrl+Shift+S" },
    ];
    const layout = layoutMenu(items, { x: 10, y: 20, screenX: 400, screenY: 500 }, { width: 80, height: 40 });
    assert.equal(layout.columns, 1);
    assert.equal(layout.clippedToWindow, false);
    assert.ok(layout.width > 80);
    assert.ok(layout.height > 40);
    assert.equal(layout.x, 10);
    const options = menuWindowOptions(layout, { id: "parent" });
    assert.equal(options.parent.id, "parent");
    assert.equal(options.resizable, false);
    assert.equal(options.frame, false);
    assert.equal(options.thickFrame, false);
    assert.equal(options.width, Math.ceil(layout.width));
  });
  h.test("popup windows are fixed and parented to the main window", () => {
    const options = popupWindowOptions({ width: 680, height: 560 }, { id: "main" }, { x: 0, y: 0, width: 1000, height: 800 });
    assert.equal(options.resizable, false);
    assert.equal(options.maximizable, false);
    assert.equal(options.thickFrame, false);
    assert.equal(options.parent.id, "main");
    assert.equal(options.width, 680);
    assert.equal(options.height, 560);
    assert.equal(options.x, Math.round((1000 - 680) / 2));
    const work = { x: 0, y: 0, width: 1920, height: 1080 };
    const main = { x: 100, y: 80, width: 760, height: 640 };
    const beside = popupWindowOptions({ type: "settings", width: 680, height: 640 }, { id: "main" }, work, main);
    assert.equal(beside.x, 100 + 760 + 16);
    assert.equal(beside.y, 80);
    const stocks = placeBeside(main, { width: 720, height: 520 }, work);
    assert.equal(stocks.x, 100 + 760 + 16);
    assert.equal(stocks.y, 80 + Math.round((640 - 520) / 2));
    const parked = placeBeside({ x: 0, y: 0, width: 1920, height: 1080 }, { width: 680, height: 640 }, work);
    assert.equal(parked.x, 1920 - 680);
    assert.ok(parked.x > 0);
    assert.equal(popupKey({ type: "panel", panel: "rates" }), "panel:rates");
    assert.equal(popupKey({ type: "settings" }), "settings");
    assert.match(fs.readFileSync(path.join(root, "src/platform/desktop.js"), "utf8"), /popupWindowOptions\(spec, null, info\.workArea, info\.bounds\)/);
  });
  h.test("tab overflow uses previous and next instead of a scrollbar", () => {
    const layout = layoutTabScroller(0, 8, 300, 148);
    assert.equal(layout.scrollbar, false);
    assert.equal(layout.overflow, "hidden");
    assert.equal(layout.visible, 2);
    assert.equal(layout.showPrev, false);
    assert.equal(layout.showNext, true);
    const next = layoutTabScroller(1, 8, 300, 148);
    assert.equal(next.showPrev, true);
  });
  h.test("window size is clamped to a usable minimum", () => {
    assert.deepEqual(clampWindowSize(null), WINDOW_DEFAULT);
    assert.equal(WINDOW_MIN.width, toolbarMinWidth());
    // The floor is whatever the title bar buttons need, not a round number.
    assert.equal(WINDOW_MIN.width, toolbarMinWidth());
    assert.equal(WINDOW_MIN.height, 46 + CONTENT_PADDING.top + CONTENT_PADDING.bottom + Math.ceil(SCENE_NATURAL.height * SCENE_MIN_SCALE));
    assert.deepEqual(clampWindowSize({ width: 10, height: 10 }), WINDOW_MIN);
    assert.deepEqual(clampWindowSize({ width: 900.4, height: 700.6 }), { width: 900, height: 701 });
    const desk = [{ x: 0, y: 0, width: 1920, height: 1080 }];
    const restored = placeWindow({ x: 40, y: 60, width: 800, height: 640 }, desk);
    assert.deepEqual(restored, { x: 40, y: 60, width: 800, height: 640 });
    const centered = placeWindow({ width: 760, height: 640 }, desk);
    assert.equal(centered.x, Math.round((1920 - 760) / 2));
    assert.equal(centered.y, Math.round((1080 - 640) / 2));
    const missing = placeWindow({ x: 4000, y: 20, width: 800, height: 640 }, desk);
    assert.deepEqual(missing, placeWindow({ width: 800, height: 640 }, desk));
    const second = [{ x: 0, y: 0, width: 1280, height: 800 }, { x: 1280, y: 0, width: 1920, height: 1080 }];
    assert.deepEqual(placeWindow({ x: 1400, y: 80, width: 900, height: 700 }, second), { x: 1400, y: 80, width: 900, height: 700 });
    const kept = stampWindowPlacement({ windowSize: null, windowPosition: { x: 10, y: 20 } }, { x: 30, y: 40, width: 880, height: 610, maximized: false });
    assert.deepEqual(kept.windowSize, { width: 880, height: 610 });
    assert.deepEqual(kept.windowPosition, { x: 30, y: 40 });
    assert.equal(stampWindowPlacement({ windowSize: { width: 880, height: 610 } }, { width: 10, height: 10 }).windowSize.width, 880);
    const recorded = recordedWindowPlacement({ windowSize: null, windowPosition: { x: 12, y: 8 } }, { x: 40, y: 18, width: 910, height: 640 });
    assert.deepEqual({ x: recorded.x, y: recorded.y, width: recorded.width, height: recorded.height }, { x: 40, y: 18, width: 910, height: 640 });
    assert.equal(sceneScale(SCENE_NATURAL), 1);
    assert.equal(sceneScale({ width: 80, height: 80 }), SCENE_MIN_SCALE);
    // The label column holds a grouped seven-digit price, so it is the wider half.
    assert.equal(SCENE_TEXT, SCENE_NATURAL.width - SCENE_ART - SCENE_GAP);
    assert.ok(SCENE_TEXT > SCENE_ART);
    // Picture and labels always grow together.
    const roomy = sceneFit({ width: 728, height: 594 });
    assert.equal(roomy.text, roomy.art);
    assert.ok(roomy.art > 1 && roomy.art <= SCENE_MAX_SCALE);
    const huge = sceneFit({ width: 4000, height: 3000 });
    assert.equal(huge.art, SCENE_MAX_SCALE);
    assert.equal(huge.text, SCENE_MAX_SCALE);
    const least = contentBoxFor(WINDOW_MIN);
    assert.equal(fontWindowScale(least), 1);
    assert.equal(fontWindowScale({ width: least.width * 2, height: least.height * 2 }), 2);
    assert.equal(fontWindowScale({ width: least.width * 2, height: least.height }), 1);
    assert.equal(fontWindowScale({ width: least.width * 0.5, height: least.height * 0.5 }), 1);
    assert.equal(fontWindowScale({ width: 10, height: 10 }), FONT_SCALE_MIN);
    // The ordinary window is already much larger than the smallest one, so its fonts are too.
    assert.ok(fontWindowScale(contentBoxFor(WINDOW_DEFAULT)) > 2);
    const tight = sceneFit({ width: 300, height: 160 });
    assert.ok(tight.text < 1);
    assert.equal(tight.text, tight.art);
    assert.ok(tight.text >= SCENE_MIN_SCALE);
    assert.equal(sceneFit({ width: 10, height: 10 }).art, SCENE_MIN_SCALE);
  });
  h.test("a window shrunk to its minimum is still remembered", () => {
    // The floor for "worth saving" is the window's own minimum, not a round number.
    assert.equal(isUsableSize({ width: WINDOW_MIN.width, height: WINDOW_MIN.height }), true);
    assert.equal(isUsableSize({ width: WINDOW_MIN.width - 1, height: WINDOW_MIN.height }), false);
    assert.equal(isUsableSize({ width: WINDOW_MIN.width, height: WINDOW_MIN.height - 1 }), false);
    assert.equal(isUsableSize(null), false);
    const tiny = { x: 12, y: 34, width: WINDOW_MIN.width, height: WINDOW_MIN.height, maximized: false };
    const stamped = stampWindowPlacement({}, tiny);
    assert.deepEqual(stamped.windowSize, { width: WINDOW_MIN.width, height: WINDOW_MIN.height });
    assert.deepEqual(stamped.windowPosition, { x: 12, y: 34 });
    const recorded = recordedWindowPlacement({ windowSize: { width: 900, height: 700 } }, tiny);
    assert.equal(recorded.width, WINDOW_MIN.width);
    assert.equal(recorded.height, WINDOW_MIN.height);
    // And it reopens at exactly that size and place.
    assert.deepEqual(placeWindow({ x: 12, y: 34, width: WINDOW_MIN.width, height: WINDOW_MIN.height }, [{ x: 0, y: 0, width: 1920, height: 1080 }]), {
      x: 12,
      y: 34,
      width: WINDOW_MIN.width,
      height: WINDOW_MIN.height,
    });
  });
  h.test("menus count separators in their height", () => {
    const items = [
      { label: "A", separated: false },
      { label: "B", separated: true },
      { label: "C", separated: true },
    ];
    assert.equal(layoutMenu(items, { x: 0, y: 0 }).height, 3 * 32 + 2 * 9 + 12);
  });
  h.test("the tray menu stays left aligned", () => {
    const work = { x: 0, y: 0, width: 1200, height: 700 };
    const aligned = placeTrayMenu({ x: 80, y: 660, width: 24, height: 40 }, { width: 220, height: 240 }, work);
    assert.equal(aligned.x, 80);
    assert.equal(aligned.y, 420);
    const shifted = placeTrayMenu({ x: 1160, y: 660, width: 32, height: 40 }, { width: 220, height: 240 }, work);
    assert.equal(shifted.x, 980);
    assert.equal(shifted.x + shifted.width, work.width);
    const column = buildTrayColumn(buildTrayMenu((key) => createI18n("ko").t(key)));
    assert.equal(column.dataset.align, "left");
    assert.equal(column.style.textAlign, "left");
    assert.equal(column.style.flexDirection, "column");
    const row = column.querySelector(".menu-item");
    assert.equal(row.style.justifyContent, "flex-start");
    assert.equal(row.style.textAlign, "left");
    assert.ok(row.querySelector(".menu-icon svg"));
    const monitor = column.querySelector('[data-cmd="monitor"] .menu-icon svg');
    assert.match(monitor.innerHTML, /fill="#2470e6"/);
    const opened = buildTrayColumn(buildTrayMenu((key) => createI18n("ko").t(key)).find((entry) => entry.id === "monitor").submenu);
    for (const name of ["cores", "processes", "disks", "network", "system"]) {
      const svg = opened.querySelector(`[data-cmd="${name}"] .menu-icon svg`);
      // A colourful icon may carry its colour as a fill or as a stroke.
      assert.match(svg.innerHTML, /(?:fill|stroke)="#[0-9a-f]{6}"/i, name);
    }
  });
  h.test("the Rust popup hub keeps one window for the same dialogs as the page", () => {
    // The hub itself (focus, quit closes all) is tested by cargo test; here its list must match.
    const hub = fs.readFileSync(path.join(root, "src-tauri/src/hub.rs"), "utf8");
    const listed = [...hub.match(/const ONE_WINDOW: \[&str; \d+\] = \[([^\]]+)\]/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    assert.ok(listed.length >= 7);
    for (const type of listed) assert.equal(keepsOneWindow({ type }), true, type);
    for (const type of ["message", "progress", "popup"]) assert.equal(listed.includes(type), keepsOneWindow({ type }), type);
    assert.match(hub, /format!\("panel:\{\}"/);
  });

  h.test("a list block is only as tall as its rows", () => {
    // Two columns, so four entries are two rows.
    assert.equal(listBlockHeight(0, 300), LIST_ROW);
    assert.equal(listBlockHeight(1, 300), LIST_ROW);
    assert.equal(listBlockHeight(4, 300), 2 * LIST_ROW + LIST_GAP);
    assert.equal(listBlockHeight(20, 300), Math.min(300, 10 * LIST_ROW + 9 * LIST_GAP));
    assert.ok(listBlockHeight(200, 300) <= 300);
  });
  h.test("the settings window is wide enough for every tab in either language", () => {
    const ko = ["일반", "지표", "경고", "데이터", "모양", "바탕 그림과 글꼴"];
    const en = ["General", "Metrics", "Alerts", "Data", "Appearance", "Background and font"];
    // A wide letter costs more room than a latin one, so English needs more width here.
    assert.ok(tabLabelWidth("바탕 그림과 글꼴") > tabLabelWidth("Font"));
    assert.ok(settingsWidth(en) > settingsWidth(ko));
    for (const labels of [ko, en]) {
      const width = settingsWidth(labels);
      assert.ok(width >= SETTINGS_MIN_WIDTH, `${width} >= ${SETTINGS_MIN_WIDTH}`);
      assert.ok(width <= SETTINGS_MAX_WIDTH, `${width} <= ${SETTINGS_MAX_WIDTH}`);
      // Room for all six, measured the same way the strip lays them out.
      const needed = labels.reduce((sum, label) => sum + 45 + tabLabelWidth(label), 0) + (labels.length - 1) * 4 + 24;
      assert.ok(width >= needed, `${width} >= ${needed}`);
    }
    assert.equal(settingsWidth([]), SETTINGS_MIN_WIDTH);
    assert.equal(settingsWidth(["x".repeat(400)]), SETTINGS_MAX_WIDTH);
  });
  h.test("the program name yields the title bar when the window is narrow", () => {
    assert.equal(WINDOW_MIN.width, toolbarMinWidth());
    // Three steps down: the name goes first, then the icon and the roomy
    // spacing, and the buttons alone decide how narrow the window may get.
    assert.ok(toolbarMinWidth() < roomyMinWidth());
    assert.ok(roomyMinWidth() < titleTextMinWidth());
    assert.equal(titleTextMinWidth(), roomyMinWidth() + TITLE_LABEL_WIDTH);
    assert.equal(isCompactWidth(roomyMinWidth()), false);
    assert.equal(isCompactWidth(roomyMinWidth() - 1), true);
    assert.equal(isCompactWidth(toolbarMinWidth()), true);
    assert.equal(showsTitleText(titleTextMinWidth()), true);
    assert.equal(showsTitleText(titleTextMinWidth() - 1), false);
    assert.equal(showsTitleText(WINDOW_DEFAULT.width), true);
    assert.equal(showsTitleText(0), false);
  });

  h.test("the shortest window is the toolbar plus a readable reading, nothing more", () => {
    // Above and below the metric view there is only the content padding, so the
    // height is the toolbar, that padding, and the smallest the scene may be.
    const scene = Math.ceil(SCENE_NATURAL.height * SCENE_MIN_SCALE);
    assert.equal(WINDOW_MIN.height, 46 + CONTENT_PADDING.top + CONTENT_PADDING.bottom + scene);
    assert.equal(CONTENT_PADDING.top + CONTENT_PADDING.bottom, 4, "the bands are already as thin as they go");
    // It really is shorter than it used to be, and the scene is still sizeable.
    assert.ok(WINDOW_MIN.height < 187, `${WINDOW_MIN.height} is shorter than the old 187`);
    assert.ok(scene >= 90, `a ${scene}px scene is still readable`);
    // The scene shrinks to exactly that floor and no further.
    assert.equal(sceneScale({ width: 10, height: 10 }), SCENE_MIN_SCALE);
  });

  h.test("the narrowest window is exactly what the title bar buttons need", () => {
    // Sizes come from styles.css: .tool-btn and .icon-btn are 32px, .win-btn
    // is 30px, the separator is 1px, and the shell adds a 1px border a side.
    // Five panel buttons, 4px apart.
    // The overview switch and the five panel buttons.
    const tools = 6 * 32 + 5 * 4;
    const corner = (grid, gap) => 2 * 32 + 3 * 30 + 1 + 2 * grid + 5 * gap;
    // Compact: 6px padding a side, 4px between the groups, 2px separator margins.
    // The app icon is always there, so it counts at both spacings.
    const compact = 12 + (18 + 4) + tools + 4 + corner(2, 2) + 2;
    // Roomy: 12px/8px padding, 6px gaps, 4px separator margins, plus the icon.
    const roomy = 20 + (18 + 6) + tools + 6 + corner(4, 2) + 2;
    assert.equal(toolbarMinWidth(), compact);
    assert.equal(roomyMinWidth(), roomy);
    assert.equal(WINDOW_MIN.width, compact);
    assert.ok(toolbarMinWidth() >= tools + corner(2, 2), "the buttons still fit");
  });

  h.test("a menu is wide enough for Korean labels and their shortcuts", () => {
    // Korean glyphs are about twice as wide as Latin ones. Counting characters
    // alone made the window too narrow and pushed the shortcut off its edge.
    const items = [
      { label: "다른 이름으로 저장", shortcut: "Ctrl+Shift+S" },
      { label: "실행 취소", shortcut: "Ctrl+Z" },
    ];
    const wide = layoutMenu(items, { x: 0, y: 0 });
    const latin = layoutMenu([{ label: "Save as", shortcut: "Ctrl+Shift+S" }], { x: 0, y: 0 });
    assert.ok(wide.width > latin.width, `${wide.width} > ${latin.width}`);
    assert.ok(wide.width >= 288, `${wide.width} fits the longest Korean row`);
    // A longer label always asks for a wider window, never the same one.
    const longer = layoutMenu([{ label: "다른 이름으로 저장하기", shortcut: "Ctrl+Shift+S" }], { x: 0, y: 0 });
    assert.ok(longer.width > wide.width, `${longer.width} > ${wide.width}`);
    // A shortcut costs room of its own.
    const bare = layoutMenu([{ label: "다른 이름으로 저장" }], { x: 0, y: 0 });
    assert.ok(wide.width > bare.width, `${wide.width} > ${bare.width}`);
  });


  h.category("Installer");
  h.test("fresh install only copies the app and registers its icon", () => {
    const plan = planInstall({ language: "en", existingInstall: false, userDataExists: false, installPath: "/opt/MySysMon", userDataPath: "/data" });
    assert.deepEqual(
      plan.steps.map((step) => step.action),
      ["install", "register-app-icon"],
    );
    const vfs = applyPlan({ install: {}, data: { "/data": { settings: true } }, registry: {} }, plan);
    assert.equal(vfs.install["/opt/MySysMon"].appIcon, "assets/icon.png");
    assert.equal(vfs.registry.fileIcon, undefined, "there is no document type to give an icon");
    assert.ok(vfs.data["/data"]);
  });
  h.test("an existing install is removed and saved data is deleted only when asked", () => {
    const keep = planInstall({
      language: "ko",
      existingInstall: true,
      userDataExists: true,
      deleteData: false,
      installPath: "/opt/MySysMon",
      userDataPath: "/data",
      shortcuts: ["/desktop/MySysMon.lnk"],
    });
    const kept = applyPlan(
      {
        install: { "/opt/MySysMon": { old: true } },
        data: { "/data": { settings: true } },
        registry: {},
        links: { "/desktop/MySysMon.lnk": true },
        shortcuts: { desktop: "old" },
      },
      keep,
    );
    assert.equal(kept.log.includes("uninstall-existing"), true);
    assert.equal(kept.log.includes("delete-user-data"), false);
    assert.ok(kept.data["/data"]);
    assert.equal(kept.install["/opt/MySysMon"].language, "ko");
    assert.equal(kept.links["/desktop/MySysMon.lnk"], undefined);
    assert.deepEqual(kept.shortcuts, {});
    const remove = planInstall({
      language: "en",
      existingInstall: true,
      userDataExists: true,
      deleteData: true,
      installPath: "/opt/MySysMon",
      userDataPath: "/data",
    });
    const removed = applyPlan({ install: { "/opt/MySysMon": { old: true } }, data: { "/data": { settings: true } }, registry: {} }, remove);
    assert.equal(removed.data["/data"], undefined);
    assert.throws(() => planInstall({ language: "", existingInstall: false }), /language/);
  });
  h.test("the installer asks in the selected language before deleting data", async () => {
    const prompts = [];
    const steps = [];
    const plan = await runInstaller(
      {
        async chooseLanguage() {
          return "ko";
        },
        async confirm(message) {
          prompts.push(message);
          return true;
        },
        async notify(message) {
          prompts.push(message);
        },
      },
      {
        async detectExisting() {
          return { installed: true, userDataExists: true, installPath: "/opt/MySysMon", userDataPath: "/data" };
        },
        async exec(step) {
          steps.push(step.action);
        },
      },
    );
    assert.equal(plan.language, "ko");
    assert.ok(prompts.some((message) => message.includes("삭제하시겠습니까")));
    assert.ok(prompts.some((message) => message.includes("바탕화면 바로가기")));
    assert.ok(prompts.some((message) => message.includes("시작 메뉴")));
    assert.ok(steps.includes("delete-user-data"));
    assert.ok(steps.includes("uninstall-existing"));
    assert.ok(steps.includes("shortcut-desktop"));
    assert.ok(steps.includes("shortcut-start-menu"));
    assert.equal(plan.steps.find((step) => step.action === "shortcut-desktop").icon, "assets/icon.png");
    assert.ok(steps.includes("register-app-icon"));
    const declined = [];
    await runInstaller(
      {
        async chooseLanguage() {
          return "en";
        },
        async confirm() {
          return false;
        },
        async notify() {},
      },
      {
        async detectExisting() {
          return { installed: true, userDataExists: true, installPath: "/opt/MySysMon", userDataPath: "/data", programIcon: "assets/icon.ico", platform: "win32" };
        },
        async exec(step) {
          declined.push(step.action);
        },
      },
    );
    assert.equal(declined.includes("delete-user-data"), false);
    assert.equal(declined.includes("shortcut-desktop"), false);
    assert.equal(declined.includes("shortcut-start-menu"), false);
    assert.equal(declined.includes("uninstall-existing"), true);
  });
  h.test("packaged installers use one icon and offer korean and english", () => {
    const conf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8"));
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    assert.equal(pkg.devDependencies.electron, undefined, "the Electron build is gone");
    assert.equal(conf.identifier, "com.shkwon.mysysmon");
    assert.equal(conf.productName, "MySysMon");
    assert.equal(conf.version, pkg.version);
    assert.deepEqual(conf.bundle.icon, ["../assets/icon.ico", "../assets/icon.png", "../assets/icon.icns"]);
    assert.equal(conf.bundle.windows.nsis.installerIcon, "../assets/icon.ico");
    assert.deepEqual(conf.bundle.resources, { "../assets/icon.ico": "icon.ico" });
    assert.equal(conf.bundle.fileAssociations, undefined, "MySysMon opens no documents");
    assert.deepEqual(conf.bundle.windows.nsis.languages, ["English", "Korean"]);
    assert.equal(conf.bundle.windows.nsis.displayLanguageSelector, true);
    assert.equal(programIconFile("win32"), "assets/icon.ico");
    assert.equal(trayIconFile("win32"), "assets/icon.ico");
    assert.equal(programIconFor("darwin"), "assets/icon.icns");
    assert.equal(programIconFor("linux"), "assets/icon.png");
    const nsis = fs.readFileSync(path.join(root, "src-tauri", conf.bundle.windows.nsis.installerHooks), "utf8");
    assert.match(nsis, /Saved data from the previous installation/);
    assert.match(nsis, /이전에 설치한 프로그램의 저장 데이터가 있습니다/);
    assert.match(nsis, /완전히 삭제/);
    assert.doesNotMatch(nsis, /file\.ico|MyMoney|SHChangeNotify/);
    assert.match(nsis, /바탕화면 바로가기/);
    assert.match(nsis, /시작 메뉴 바로가기/);
    assert.match(nsis, /\$INSTDIR\\icon\.ico/);
    assert.match(nsis, /CreateShortCut/);
    // An earlier copy is removed first.
    assert.match(nsis, /MW_UNINSTKEY "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MySysMon"/);
    assert.match(nsis, new RegExp(`MW_IDENTIFIER "${conf.identifier.replace(/\./g, "\\.")}"`));
    assert.match(nsis, /\$APPDATA\\MySysMon\\settings\.json/);
    assert.match(nsis, /RMDir \/r "\$R8"/);
    const linux = fs.readFileSync(path.join(root, "installer/linux/install.sh"), "utf8");
    const mac = fs.readFileSync(path.join(root, "installer/macos/install.sh"), "utf8");
    assert.match(linux, /cli\.js/);
    assert.match(mac, /cli\.js/);
    const desktop = fs.readFileSync(path.join(root, "installer/linux/mysysmon.desktop"), "utf8");
    assert.match(desktop, /Name=MySysMon/);
    assert.doesNotMatch(desktop, /MimeType/);
    const main = fs.readFileSync(path.join(root, "src-tauri/src/lib.rs"), "utf8");
    assert.match(main, /\.decorations\(false\)/);
    assert.match(main, /fn save_window_placement/);
    assert.match(main, /fn window_bounds/);
    assert.match(main, /window\.json/);
    assert.match(main, /\.skip_taskbar\(true\)/);
    assert.doesNotMatch(fs.readFileSync(path.join(root, "src/styles.css"), "utf8"), /app-region/);
    assert.match(main, /TrayIconBuilder::with_id/);
    assert.match(main, /TrayIconEvent::DoubleClick/);
    assert.match(main, /reveal_all_windows\(&app\)/);
    assert.match(main, /place_tray_menu/);
    assert.match(main, /fn fit_tray_menu/);
    assert.match(main, /tray_command/);
    // A second launch leaves at once; the running copy says the program is already running.
    assert.match(main, /tauri_plugin_single_instance::init/);
    assert.match(main, /"second-instance"/);
    const appSource = fs.readFileSync(path.join(root, "src/app.js"), "utf8");
    assert.match(appSource, /onSecondInstance\?\.\(\(\) => this\.tellAlreadyRunning\(\)\)/);
    assert.match(appSource, /msg\.alreadyRunning/);
    // The close button hides the window; only the tray ends the program.
    assert.match(main, /api\.prevent_close\(\);\s+hide_monitor_window/);
    assert.match(main, /fn quit_app/);
    assert.match(main, /"exit" => quit_app\(app\)/);
    const windows = [{ slot: "main", label: "1. 이 컴퓨터", active: true }, { slot: "w1", label: "2. 10.0.0.2:7878", active: false }];
    const koMenu = buildTrayMenu((key) => createI18n("ko").t(key), { windows });
    const enMenu = buildTrayMenu((key) => createI18n("en").t(key), { windows });
    const koItems = listTrayItems(koMenu);
    assert.ok(koItems.length >= 12);
    for (const item of koItems) {
      assert.ok(item.icon, item.label);
      assert.ok(item.label);
      assert.ok(fs.existsSync(path.join(root, menuIconFile(item.icon))), item.icon);
      // Every tray row, submenus and window list included, carries a coloured glyph.
      assert.match(icon(item.icon, { colorful: true }), /(?:fill|stroke)="#[0-9a-f]{3,6}"/i, item.icon);
    }
    assert.equal(koMenu[0].id, "show-window");
    assert.equal(koMenu[0].label, "모든 창 표시");
    assert.equal(enMenu[0].label, "Show windows");
    // Every window is listed, the one in use marked; a new one is a click away.
    const windowGroup = koMenu.find((item) => item.id === "windows");
    assert.equal(windowGroup.icon, "window");
    assert.deepEqual(
      windowGroup.submenu.filter((item) => item.id).map((item) => item.id),
      ["new-window", "window:main", "window:w1"],
    );
    assert.equal(windowGroup.submenu.find((item) => item.id === "window:main").label, "● 1. 이 컴퓨터");
    assert.equal(koItems.find((item) => item.id === "monitor").label, createI18n("ko").t("tray.monitor"));
    // Boards are saved on their own; there is nothing to open or save by hand.
    assert.equal(enMenu.find((item) => item.id === "file"), undefined);
    assert.ok(!koItems.some((item) => ["new", "open", "save", "save-as"].includes(item.id)));
    assert.ok(fs.existsSync(path.join(root, "README.md")));
    assert.ok(fs.existsSync(path.join(root, "ARCHITECTURE.md")));
    assert.ok(fs.existsSync(path.join(root, "UsersGuide.md")));
    const guide = fs.readFileSync(path.join(root, "UsersGuide.md"), "utf8");
    assert.match(guide, /바탕화면/);
    assert.match(guide, /시작 메뉴/);
    assert.match(guide, /트레이/);
    // The tutorial and the full guide come in Korean and English, each linking to its pair.
    const pairs = { "Tutorial.md": "Tutorial.en.md", "UsersGuide.md": "UsersGuide.en.md" };
    for (const [ko, en] of Object.entries(pairs)) {
      const koText = fs.readFileSync(path.join(root, "doc", ko), "utf8");
      const enText = fs.readFileSync(path.join(root, "doc", en), "utf8");
      assert.ok(koText.includes(`(${en})`), `${ko} links to ${en}`);
      assert.ok(enText.includes(`(${ko})`), `${en} links to ${ko}`);
      for (const text of [koText, enText]) assert.doesNotMatch(text, /MyMoney|Yahoo|WebView2|Task Manager|Activity Monitor/);
    }
    assert.match(guide, /doc\/UsersGuide\.md/);
    assert.match(main, /\.transparent\(true\)/);
    assert.match(main, /WINDOW_MIN/);
    assert.match(main, /fn window_resize/);
    assert.match(main, /fn window_move/);
    assert.match(main, /fn saved_window_placement/);
    assert.match(main, /place_window/);
    // A page that never reports back still gets its window shown.
    assert.match(main, /reveal_monitor_window\(&app, &label\)/);
    // One sampler serves every window, at the fastest pace any of them asked for.
    assert.match(main, /fn sys_snapshot/);
    assert.match(main, /fn sys_processes/);
    assert.match(main, /fn sys_interval/);
    assert.match(main, /s\.intervals\.values\(\)\.copied\(\)\.min\(\)/);
    assert.match(main, /tray\.set_tooltip/);
    assert.doesNotMatch(main, /MyMoney|MYMONEY|money/);
    assert.match(main, /fn clipboard_write/);
    assert.match(main, /s\.popup_of\.remove\(&own\)/);
    const placement = fs.readFileSync(path.join(root, "src-tauri/src/placement.rs"), "utf8");
    assert.match(placement, new RegExp(`WINDOW_MIN: Size = Size \\{ width: ${WINDOW_MIN.width}\\.0, height: ${WINDOW_MIN.height}\\.0 \\}`));
    assert.match(placement, new RegExp(`WINDOW_DEFAULT: Size = Size \\{ width: ${WINDOW_DEFAULT.width}\\.0, height: ${WINDOW_DEFAULT.height}\\.0 \\}`));
    assert.doesNotMatch(main, /set-opacity/);
    const page = fs.readFileSync(path.join(root, "src/index.html"), "utf8");
    assert.match(page, /MySysMon V2\.0/);
    assert.match(page, /assets\/icon\.png/);
  });


  h.category("Icons");
  h.test("every metric and panel has a colour picture and no name falls back silently", () => {
    for (const name of ["cpu", "cores", "memory", "swap", "disk", "diskio", "network", "process", "temperature", "battery", "load", "uptime", "system"]) {
      const plain = icon(name);
      const colour = icon(name, { colorful: true });
      assert.equal((plain.match(/<svg/g) || []).length, 1, name);
      assert.notEqual(plain, colour, `${name} has a colour version`);
    }
    for (const name of ["cpu", "cores", "process", "disk", "network", "system", "battery"]) assert.ok(knownIcons().includes(name), name);
  });
  h.test("the app icon is transparent at the edge and lit like a 3D tile, and the tray glyphs exist", () => {
    const output = execFileSync("python", ["scripts/verify_icons.py"], { cwd: root, encoding: "utf8" });
    assert.match(output, /OK transparent_border app/);
    assert.match(output, /OK beveled_background app/);
    assert.match(output, /OK packaged_formats/);
    assert.match(output, /OK menu_icons/);
    for (const name of ["icon.png", "icon.ico", "icon.icns"]) assert.ok(fs.statSync(path.join(root, "assets", name)).size > 100, name);
    for (const entry of listTrayItems(buildTrayMenu((key) => key, { windows: [{ slot: "main", label: "1", active: true }] }))) {
      if (entry.icon) assert.ok(fs.existsSync(path.join(root, menuIconFile(entry.icon))), entry.icon);
    }
  });
}
