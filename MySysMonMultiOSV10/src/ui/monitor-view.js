import { esc } from "./html.js";
import { icon } from "./icons.js";
import { formatBytes, formatClock, formatCount, formatDuration, formatFreq, formatPercent, formatRate, formatTemp, isNumber } from "../monitor/format.js";
import { findMetric, metricName, readMetric, toneFor } from "../monitor/metrics.js";
import { hostLabel, seriesTail } from "../monitor/service.js";

/** The windows the toolbar opens beside the main one. */
export const PANELS = ["cores", "processes", "disks", "network", "system"];

/** Points a chart shows: the newest minute or so at the default interval. */
export const CHART_POINTS = 90;

/** How the reader asked for numbers to read. */
function optionsFrom(view) {
  return {
    language: view.language || "ko",
    byteUnits: view.byteUnits || "binary",
    tempUnit: view.tempUnit || "c",
    alerts: view.alerts,
    t: view.t,
  };
}

/** The metrics this tab watches, in its order. */
export function watchedMetrics(tab) {
  return (tab?.board?.metrics || []).filter((id) => findMetric(id));
}

/**
 * A line chart of one series: the filled area under the line, then the line.
 * `max` fixes the top (100 for a percentage); otherwise the largest value
 * shown sets it, never below `floor`.
 */
export function sparkSvg(values, { width = 240, height = 40, max = null, floor = 1, tone = "ok", className = "spark", label = "" } = {}) {
  const points = (values || []).map((value) => (isNumber(value) ? value : null));
  const known = points.filter((value) => value != null);
  const top = max != null ? max : Math.max(floor, ...known, 0);
  const box = `0 0 ${width} ${height}`;
  if (known.length < 2 || !(top > 0)) {
    return `<svg class="${esc(className)}" data-tone="${esc(tone)}" viewBox="${box}" preserveAspectRatio="none" aria-hidden="true"><path class="spark-base" d="M0 ${height - 0.5}H${width}"/></svg>`;
  }
  const step = width / Math.max(1, CHART_POINTS - 1);
  const offset = width - (points.length - 1) * step;
  let line = "";
  let area = "";
  let started = false;
  let firstX = 0;
  let lastX = 0;
  points.forEach((value, index) => {
    if (value == null) return;
    const x = Math.max(0, offset + index * step);
    const y = height - 1 - (Math.min(value, top) / top) * (height - 2);
    const cmd = started ? "L" : "M";
    if (!started) firstX = x;
    line += `${cmd}${x.toFixed(1)} ${y.toFixed(1)}`;
    area += `${started ? "L" : `M${x.toFixed(1)} ${height}L`}${x.toFixed(1)} ${y.toFixed(1)}`;
    started = true;
    lastX = x;
  });
  area += `L${lastX.toFixed(1)} ${height}L${firstX.toFixed(1)} ${height}Z`;
  const title = label ? `<title>${esc(label)}</title>` : "";
  return `<svg class="${esc(className)}" data-tone="${esc(tone)}" viewBox="${box}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${title}<path class="spark-area" d="${area}"/><path class="spark-line" d="${line}" vector-effect="non-scaling-stroke"/></svg>`;
}

/** The chart for one metric, scaled the way the metric reads. */
function metricSpark(tab, metric, options = {}) {
  if (!metric?.series) return "";
  const values = seriesTail(tab?.history, metric.series, CHART_POINTS);
  const max = metric.kind === "percent" || metric.kind === "temp" ? 100 : null;
  const floor = metric.kind === "rate" ? 1024 * 64 : 1;
  return sparkSvg(values, { max, floor, tone: metric.tone, ...options, label: metric.name });
}

/**
 * A ring that fills with the value, the metric's own picture in the middle.
 * A metric without a scale (uptime) shows the ring empty.
 */
export function gaugeSvg(percent, tone = "ok", iconName = "dot", size = 160) {
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  const share = isNumber(percent) ? Math.max(0, Math.min(100, percent)) / 100 : 0;
  const dash = (circumference * share).toFixed(1);
  return `<span class="scene-art" data-art="gauge" data-tone="${esc(tone)}"><svg class="scene-svg gauge" viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true"><circle class="gauge-track" cx="60" cy="60" r="${radius}"/><circle class="gauge-fill" cx="60" cy="60" r="${radius}" stroke-dasharray="${dash} ${circumference.toFixed(1)}" transform="rotate(-90 60 60)"/><g class="gauge-icon" transform="translate(36 36) scale(2)">${icon(iconName, { colorful: true }).replace(/^<svg[^>]*>|<\/svg>$/g, "")}</g></svg></span>`;
}

/** Where the numbers come from, for the note under the value. */
function sourceText(tab, t) {
  const host = hostLabel(tab?.board?.host);
  if (host) return host;
  const name = tab?.data?.info?.hostName;
  if (tab?.data?.browserOnly) return t("source.browser");
  return name || t("source.local");
}

/**
 * The window either shows one metric large, or every watched metric as rows.
 * In the single view a click moves to the next metric; with more than one,
 * the left and right edges show previous and next buttons.
 */
export function renderMonitorHtml(view) {
  const { tab, t, mode = "single" } = view;
  const options = optionsFrom(view);
  const ids = watchedMetrics(tab);
  if (!ids.length) return `<div class="monitor"><p class="empty" data-gui="empty">${esc(t("monitor.noMetrics"))}</p></div>`;
  if (tab?.error && !tab?.data) {
    return `<div class="monitor"><p class="empty" data-gui="empty" data-tone="alert">${esc(tab.error)}</p></div>`;
  }
  if (mode === "all") return renderBoardHtml(tab, ids, options, t);
  const id = ids.includes(tab.selectedMetric) ? tab.selectedMetric : ids.includes(tab.board.activeMetric) ? tab.board.activeMetric : ids[0];
  const metric = readMetric(tab.data, id, options);
  const many = ids.length > 1;
  const advance = many ? ` data-scene-advance="1" title="${esc(t("tip.nextMetric"))}"` : "";
  const time = tab?.data?.time ? formatClock(tab.data.time, options.language) : "";
  const note = [sourceText(tab, t), time].filter(Boolean).join(" · ");
  const hint = tab?.data?.browserOnly && !metric.available ? `<div class="scene-hint" data-gui="browser-hint">${esc(t("monitor.browserOnly"))}</div>` : "";
  const nav = many ? metricNav(t) : "";
  const scene = `<section class="monitor-scene" data-gui="scene" data-metric="${esc(id)}" data-tone="${esc(metric.tone)}"${advance}>
      ${gaugeSvg(metric.percent, metric.tone, metric.icon)}
      <div class="scene-copy">
        <div class="scene-name" data-font-role="name" title="${esc(metric.name)}">${esc(metric.name)}</div>
        <div class="scene-price" data-font-role="price" data-tone="${esc(metric.tone)}">${esc(metric.text)}</div>
        <div class="scene-move" data-font-role="change" title="${esc(metric.detail)}">${esc(metric.detail || " ")}</div>
        <div class="scene-note" data-font-role="note" title="${esc(note)}">${esc(note || " ")}</div>
        <div class="scene-chart" data-gui="scene-chart">${metricSpark(tab, metric, { width: 240, height: 44, className: "spark scene-spark" })}</div>
        ${hint}
      </div>
    </section>`;
  return `<div class="monitor">${nav}${scene}</div>`;
}

function metricNav(t) {
  const button = (step, side, name, tip) =>
    `<button type="button" class="symbol-nav symbol-nav-${side}" data-metric-step="${step}" data-gui="metric-${side}" title="${esc(t(tip))}"><span class="symbol-nav-face">${icon(name, { colorful: true })}</span></button>`;
  return `${button(-1, "prev", "prev", "tip.prevMetric")}${button(1, "next", "next", "tip.nextMetricSide")}`;
}

function renderBoardHtml(tab, ids, options, t) {
  const head = `<div class="metric-head" data-gui="metric-head"><span>${esc(t("col.metric"))}</span><span>${esc(t("col.value"))}</span><span>${esc(t("col.detail"))}</span><span>${esc(t("col.history"))}</span></div>`;
  const rows = ids.map((id) => {
    const metric = readMetric(tab.data, id, options);
    const selected = id === tab.selectedMetric ? " is-selected" : "";
    const bar = isNumber(metric.percent) ? `<i class="metric-bar" style="width:${metric.percent.toFixed(1)}%"></i>` : "";
    return `<button type="button" class="metric-row${selected}" data-gui="metric" data-metric="${esc(id)}" data-tone="${esc(metric.tone)}" data-available="${metric.available}" title="${esc(`${metric.name} ${metric.text} ${metric.detail}`)}">
        <span class="metric-name"><span class="metric-icon">${icon(metric.icon, { colorful: true })}</span><strong data-font-role="name">${esc(metric.name)}</strong></span>
        <span class="metric-value" data-font-role="price">${esc(metric.text)}${bar}</span>
        <span class="metric-detail" data-font-role="note" title="${esc(metric.detail)}">${esc(metric.detail)}</span>
        <span class="metric-chart">${metricSpark(tab, metric, { width: 120, height: 22, className: "spark row-spark" })}</span>
      </button>`;
  });
  const note = tab?.data?.browserOnly ? `<p class="board-hint" data-gui="browser-hint">${esc(t("monitor.browserOnly"))}</p>` : "";
  return `<div class="monitor monitor-board" data-gui="board"><div class="metric-board" data-gui="metrics">${head}<div class="board-rows" data-gui="metric-rows">${rows.join("")}</div></div>${note}</div>`;
}

/** Rows the whole-board window draws: one per watched metric, plus a line for a browser hint. */
export function boardRowCount(tab) {
  return Math.max(1, watchedMetrics(tab).length) + (tab?.data?.browserOnly ? 1 : 0);
}

/* ------------------------------------------------------------------ panels */

/** Title, footer, padding and the window border around a panel's rows. */
export const PANEL_CHROME = 44 + 48 + 16 + 2;
export const PANEL_ROW = 30;
export const PANEL_HEAD = 28;
export const PANEL_CHART = 84;
export const CORE_COLUMNS = 2;

export function panelMaxBody(availableHeight) {
  const room = Math.max(320, Number(availableHeight) || 0);
  return Math.max(150, room - PANEL_CHROME - 80);
}

/** How many rows a panel draws, so its window can be sized before it is built. */
export function panelRowCount(panel, tab, view = {}) {
  const data = tab?.data;
  if (panel === "cores") return Math.ceil((data?.cpu?.cores?.length || 0) / CORE_COLUMNS);
  if (panel === "processes") return Math.min(Number(view.processLimit) || 15, Math.max(1, tab?.processes?.list?.length || Number(view.processLimit) || 15));
  if (panel === "disks") return Math.max(1, data?.disk?.list?.length || 0);
  if (panel === "network") return Math.max(1, data?.network?.interfaces?.length || 0);
  return systemRows(tab, view).length;
}

/** Height a panel's body asks for, capped by the screen. */
export function panelFitHeight(panel, rowCount, maxBody = panelMaxBody(0)) {
  const rows = Math.max(1, Number(rowCount) || 1);
  const ceiling = Math.max(150, Number(maxBody) || panelMaxBody(0));
  const chart = panel === "cores" || panel === "network" ? PANEL_CHART : 0;
  const head = panel === "system" || panel === "cores" ? 0 : PANEL_HEAD;
  const rowHeight = panel === "disks" ? 44 : PANEL_ROW;
  return Math.min(ceiling, chart + head + rows * rowHeight + 8);
}

export function renderPanelHtml(view) {
  const { panel, tab, t } = view;
  const options = optionsFrom(view);
  const data = tab?.data;
  if (!data?.seq) return `<p class="empty" data-gui="empty">${esc(t("metric.waiting"))}</p>`;
  if (data.browserOnly && panel !== "system") return `<p class="empty" data-gui="empty">${esc(t("monitor.browserOnly"))}</p>`;
  if (panel === "cores") return coresHtml(tab, options, t);
  if (panel === "processes") return processesHtml(tab, view, options, t);
  if (panel === "disks") return disksHtml(data, options, t);
  if (panel === "network") return networkHtml(tab, options, t);
  return systemHtml(tab, view, options, t);
}

function chartBlock(tab, series, label, max, tone = "ok", floor = 1) {
  const values = seriesTail(tab?.history, series, CHART_POINTS);
  return `<div class="panel-chart" data-gui="panel-chart">${sparkSvg(values, { width: 640, height: 64, max, floor, tone, className: "spark panel-spark", label })}<span class="panel-chart-label">${esc(label)}</span></div>`;
}

function coresHtml(tab, options, t) {
  const cpu = tab.data.cpu || {};
  const info = tab.data.info || {};
  const usage = isNumber(cpu.usage) ? cpu.usage : null;
  const tone = toneFor("cpu", usage, options.alerts);
  const label = `${info.cpuBrand || "CPU"} · ${formatPercent(usage, options.language)} · ${formatFreq(cpu.freq, options.language)}`;
  const cores = (cpu.cores || []).map((core, index) => {
    const value = isNumber(core.usage) ? core.usage : 0;
    const coreTone = toneFor("cpu", value, options.alerts);
    return `<div class="core-row" data-gui="core" data-core="${index}" data-tone="${esc(coreTone)}" title="${esc(`${t("col.core")} ${index} ${formatPercent(value, options.language)} ${formatFreq(core.freq, options.language)}`)}">
        <span class="core-name" data-font-role="name">${esc(`${t("col.core")} ${index}`)}</span>
        <span class="core-bar"><i style="width:${value.toFixed(1)}%"></i></span>
        <span class="core-value" data-font-role="price">${esc(formatPercent(value, options.language))}</span>
        <span class="core-freq" data-font-role="note">${esc(formatFreq(core.freq, options.language))}</span>
      </div>`;
  });
  return `<div class="cores-board" data-gui="cores">${chartBlock(tab, "cpu", label, 100, tone)}<div class="core-grid" data-gui="core-rows">${cores.join("")}</div></div>`;
}

function processesHtml(tab, view, options, t) {
  const list = tab.processes?.list || [];
  const sort = tab.processes?.sort || view.processSort || "cpu";
  const total = tab.processes?.total ?? tab.data.processes?.count;
  const sortButton = (key, label) =>
    `<button type="button" class="sort-btn${sort === key ? " is-sorted" : ""}" data-action="process-sort" data-sort="${esc(key)}" data-gui="process-sort" title="${esc(t("tip.sortBy", { n: label }))}" aria-pressed="${sort === key}">${esc(label)}${sort === key ? " ▾" : ""}</button>`;
  const head = `<div class="process-head" data-gui="process-head">${sortButton("name", t("col.process"))}${sortButton("pid", t("col.pid"))}${sortButton("cpu", t("col.cpu"))}${sortButton("memory", t("col.memory"))}<span class="process-total" data-gui="process-total">${esc(t("col.processTotal", { n: formatCount(total, options.language) }))}</span></div>`;
  if (!list.length) return `<div class="process-board" data-gui="processes">${head}<p class="empty" data-gui="empty">${esc(t("metric.waiting"))}</p></div>`;
  const memoryTotal = tab.data.memory?.total || 0;
  const rows = list.map((row) => {
    const share = memoryTotal > 0 ? (row.memory / memoryTotal) * 100 : 0;
    return `<div class="process-row" data-gui="process" data-pid="${esc(row.pid)}" title="${esc(`${row.name} (${row.pid}) · ${t("metric.runTime")} ${formatDuration(row.runTime, options.language)}`)}">
        <span class="process-name" data-font-role="name">${esc(row.name)}</span>
        <span class="process-pid" data-font-role="note">${esc(row.pid)}</span>
        <span class="process-cpu" data-font-role="price">${esc(formatPercent(row.cpu, options.language))}</span>
        <span class="process-memory" data-font-role="price">${esc(formatBytes(row.memory, options.byteUnits, options.language))}<i class="metric-bar" style="width:${Math.min(100, share).toFixed(1)}%"></i></span>
      </div>`;
  });
  return `<div class="process-board" data-gui="processes">${head}<div class="board-rows" data-gui="process-rows">${rows.join("")}</div></div>`;
}

function disksHtml(data, options, t) {
  const list = data.disk?.list || [];
  const head = `<div class="disk-head" data-gui="disk-head"><span>${esc(t("col.drive"))}</span><span>${esc(t("col.used"))}</span><span>${esc(t("col.space"))}</span><span>${esc(t("col.io"))}</span></div>`;
  if (!list.length) return `<div class="disk-board">${head}<p class="empty" data-gui="empty">${esc(t("metric.none"))}</p></div>`;
  const rows = list.map((disk) => {
    const tone = toneFor("disk", disk.percent, options.alerts);
    const kind = [disk.fs, disk.kind && disk.kind !== "unknown" ? disk.kind.toUpperCase() : "", disk.removable ? t("disk.removable") : ""].filter(Boolean).join(" · ");
    const name = disk.mount || disk.name || "—";
    return `<div class="disk-row" data-gui="disk" data-mount="${esc(name)}" data-tone="${esc(tone)}" title="${esc(`${name} ${disk.name || ""} ${kind}`)}">
        <span class="disk-name"><strong data-font-role="name">${esc(name)}</strong><em data-font-role="note">${esc(kind || disk.name || "")}</em></span>
        <span class="disk-used"><span class="core-bar"><i style="width:${(isNumber(disk.percent) ? disk.percent : 0).toFixed(1)}%"></i></span><b data-font-role="price">${esc(formatPercent(disk.percent, options.language))}</b></span>
        <span class="disk-space" data-font-role="note">${esc(t("metric.diskFree", { free: formatBytes(disk.available, options.byteUnits, options.language), total: formatBytes(disk.total, options.byteUnits, options.language) }))}</span>
        <span class="disk-io" data-font-role="note">${esc(`R ${formatRate(disk.read, options.byteUnits, options.language)} · W ${formatRate(disk.write, options.byteUnits, options.language)}`)}</span>
      </div>`;
  });
  return `<div class="disk-board" data-gui="disks">${head}<div class="board-rows" data-gui="disk-rows">${rows.join("")}</div></div>`;
}

function networkHtml(tab, options, t) {
  const network = tab.data.network || {};
  const list = network.interfaces || [];
  const label = `↓ ${formatRate(network.rx, options.byteUnits, options.language)} · ↑ ${formatRate(network.tx, options.byteUnits, options.language)}`;
  const head = `<div class="net-head" data-gui="net-head"><span>${esc(t("col.interface"))}</span><span>${esc(t("col.download"))}</span><span>${esc(t("col.upload"))}</span><span>${esc(t("col.totals"))}</span></div>`;
  const rows = list.map((item) => {
    const address = (item.ips || []).find((ip) => !ip.includes(":")) || (item.ips || [])[0] || item.mac || "";
    return `<div class="net-row" data-gui="interface" data-interface="${esc(item.name)}" title="${esc(`${item.name} ${(item.ips || []).join(" ")} ${item.mac || ""}`)}">
        <span class="net-name"><strong data-font-role="name">${esc(item.name)}</strong><em data-font-role="note">${esc(address)}</em></span>
        <span class="net-rx" data-font-role="price">${esc(formatRate(item.rx, options.byteUnits, options.language))}</span>
        <span class="net-tx" data-font-role="price">${esc(formatRate(item.tx, options.byteUnits, options.language))}</span>
        <span class="net-total" data-font-role="note">${esc(`↓ ${formatBytes(item.rxTotal, options.byteUnits, options.language)} · ↑ ${formatBytes(item.txTotal, options.byteUnits, options.language)}`)}</span>
      </div>`;
  });
  const body = rows.length ? `<div class="board-rows" data-gui="net-rows">${rows.join("")}</div>` : `<p class="empty" data-gui="empty">${esc(t("metric.none"))}</p>`;
  return `<div class="net-board" data-gui="network">${chartBlock(tab, "network", label, null, "ok", 1024 * 64)}${head}${body}</div>`;
}

/** Label and value pairs for the system page, in reading order. */
export function systemRows(tab, view = {}) {
  const data = tab?.data || {};
  const info = data.info || {};
  const language = view.language || "ko";
  const t = view.t || ((key) => key);
  const bytes = view.byteUnits || "binary";
  const rows = [
    [t("sys.host"), info.hostName || hostLabel(tab?.board?.host) || "—"],
    [t("sys.os"), [info.longOsVersion || info.os, info.osVersion && !String(info.longOsVersion || "").includes(info.osVersion) ? info.osVersion : ""].filter(Boolean).join(" ") || "—"],
    [t("sys.kernel"), [info.kernel, info.arch].filter(Boolean).join(" · ") || "—"],
    [t("sys.cpu"), info.cpuBrand || "—"],
    [t("sys.cores"), info.logicalCores ? t("sys.coreCount", { physical: info.physicalCores ?? "—", logical: info.logicalCores }) : "—"],
    [t("sys.memory"), isNumber(data.memory?.total) ? formatBytes(data.memory.total, bytes, language) : info.deviceMemoryGb ? `≥ ${info.deviceMemoryGb} GB` : "—"],
    [t("sys.uptime"), formatDuration(data.uptime, language)],
    [t("sys.boot"), isNumber(info.bootTime) && info.bootTime > 0 ? new Date(info.bootTime * 1000).toLocaleString(language === "en" ? "en-US" : "ko-KR") : "—"],
    [t("sys.source"), sourceText(tab, t)],
    [t("sys.interval"), isNumber(data.intervalMs) ? t("sys.seconds", { n: (data.intervalMs / 1000).toLocaleString(language === "en" ? "en-US" : "ko-KR") }) : "—"],
  ];
  for (const sensor of (data.sensors || []).slice(0, 6)) rows.push([sensor.label || t("sys.sensor"), formatTemp(sensor.temp, view.tempUnit || "c", language)]);
  return rows;
}

function systemHtml(tab, view, options, t) {
  const rows = systemRows(tab, { ...view, ...options }).map(
    ([label, value]) =>
      `<div class="sys-row" data-gui="sys-row"><span class="sys-label" data-font-role="note">${esc(label)}</span><span class="sys-value" data-font-role="name" title="${esc(value)}">${esc(value)}</span></div>`,
  );
  return `<div class="sys-board" data-gui="system">${rows.join("")}</div>`;
}

/** A metric's line for a copied summary or a printed page. */
export function metricSummary(tab, id, view) {
  const metric = readMetric(tab?.data, id, optionsFrom(view));
  return metric.available ? `${metric.name} ${metric.text}${metric.detail ? ` (${metric.detail})` : ""}` : `${metricName(id, view.language)} —`;
}
