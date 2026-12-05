import { formatBytes, formatCount, formatDuration, formatFreq, formatLoad, formatPercent, formatRate, formatTemp, isNumber } from "./format.js";

/**
 * Everything a window can watch. `series` names the history column in
 * sysmon-core (history.rs SERIES), so a chart can be drawn for it.
 * `kind` decides how the value reads and how the gauge is filled:
 *   percent - 0..100 straight into the gauge
 *   rate    - bytes per second, measured against the recent peak
 *   count   - a plain number, measured against the recent peak
 *   temp    - degrees Celsius, measured against 100 °C
 *   load    - run-queue length, measured against the core count
 *   time    - seconds; no gauge
 */
export const METRICS = [
  { id: "cpu", icon: "cpu", kind: "percent", series: "cpu", alert: "cpu", ko: "CPU", en: "CPU" },
  { id: "memory", icon: "memory", kind: "percent", series: "memory", alert: "memory", ko: "메모리", en: "Memory" },
  { id: "swap", icon: "swap", kind: "percent", series: "swap", alert: "swap", ko: "가상 메모리", en: "Swap" },
  { id: "disk", icon: "disk", kind: "percent", series: "disk", alert: "disk", ko: "디스크 공간", en: "Disk space" },
  { id: "diskio", icon: "diskio", kind: "rate", series: "diskIo", ko: "디스크 읽기·쓰기", en: "Disk I/O" },
  { id: "network", icon: "network", kind: "rate", series: "network", ko: "네트워크", en: "Network" },
  { id: "processes", icon: "process", kind: "count", series: "processes", ko: "프로세스", en: "Processes" },
  { id: "temperature", icon: "temperature", kind: "temp", series: "temperature", alert: "temperature", ko: "온도", en: "Temperature" },
  { id: "battery", icon: "battery", kind: "percent", series: "battery", alert: "battery", ko: "배터리", en: "Battery" },
  { id: "load", icon: "load", kind: "load", series: "load", ko: "평균 부하", en: "Load average" },
  { id: "uptime", icon: "uptime", kind: "time", series: null, ko: "가동 시간", en: "Uptime" },
];

export const METRIC_IDS = METRICS.map((metric) => metric.id);

/** What a new window watches. */
export const DEFAULT_METRICS = ["cpu", "memory", "disk", "network", "diskio", "battery"];

/** Thresholds, in percent (temperature in °C). A battery alerts when it falls to its value. */
export const ALERT_KEYS = ["cpu", "memory", "swap", "disk", "temperature", "battery"];
export const DEFAULT_ALERTS = { cpu: 90, memory: 90, swap: 80, disk: 90, temperature: 85, battery: 15 };
export const ALERT_LIMITS = {
  cpu: [10, 100],
  memory: [10, 100],
  swap: [10, 100],
  disk: [10, 100],
  temperature: [40, 110],
  battery: [0, 90],
};
/** How far below an alert the value turns amber first. */
const WARN_MARGIN = { cpu: 15, memory: 10, swap: 10, disk: 10, temperature: 10, battery: 10 };

export function findMetric(id) {
  return METRICS.find((metric) => metric.id === id) || null;
}

export function metricName(id, language = "ko") {
  const metric = findMetric(id);
  if (!metric) return String(id || "");
  return language === "en" ? metric.en : metric.ko;
}

/** Known ids only, no repeats; an empty list falls back to the defaults. */
export function normalizeMetrics(list, fallback = DEFAULT_METRICS) {
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const id = typeof entry === "string" ? entry : entry?.id;
    if (!findMetric(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.length ? out : [...fallback];
}

export function normalizeAlerts(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const out = {};
  for (const key of ALERT_KEYS) {
    const value = Number(source[key]);
    const [min, max] = ALERT_LIMITS[key];
    out[key] = Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : DEFAULT_ALERTS[key];
  }
  return out;
}

/** "ok", "warn" or "alert" for a value against its threshold, "idle" when there is no value. Battery is the other way round. */
export function toneFor(key, value, alerts = DEFAULT_ALERTS, { plugged = false } = {}) {
  if (!key || !isNumber(value)) return isNumber(value) ? "ok" : "idle";
  const limit = Number((alerts || DEFAULT_ALERTS)[key] ?? DEFAULT_ALERTS[key]);
  if (!Number.isFinite(limit)) return "ok";
  const margin = WARN_MARGIN[key] ?? 10;
  if (key === "battery") {
    if (plugged) return "ok";
    if (value <= limit) return "alert";
    return value <= limit + margin ? "warn" : "ok";
  }
  if (value >= limit) return "alert";
  return value >= limit - margin ? "warn" : "ok";
}

/** A rate's gauge: the current value against the recent peak, with a floor so idle reads as idle. */
export function shareOfPeak(value, peak, floor) {
  if (!isNumber(value)) return null;
  const top = Math.max(Number(peak) || 0, floor);
  return Math.max(0, Math.min(100, (value / top) * 100));
}

const RATE_FLOOR = 1024 * 1024;

/**
 * One metric read out of a snapshot: the number the gauge and the chart use,
 * the text the window prints large, a smaller detail line, and a tone.
 * `available` is false when this machine cannot measure it (no battery, no
 * sensors, no load average on Windows).
 */
export function readMetric(snapshot, id, options = {}) {
  const language = options.language || "ko";
  const bytes = options.byteUnits || "binary";
  const tempUnit = options.tempUnit || "c";
  const alerts = options.alerts || DEFAULT_ALERTS;
  const t = options.t || ((key) => key);
  const metric = findMetric(id);
  const base = { id, name: metricName(id, language), icon: metric?.icon || "dot", series: metric?.series || null, kind: metric?.kind || "percent" };
  const missing = (detail = "") => ({ ...base, available: false, value: null, percent: null, text: "—", detail, tone: "idle" });
  if (!metric || !snapshot || !snapshot.seq) return missing(t("metric.waiting"));
  const info = snapshot.info || {};
  switch (id) {
    case "cpu": {
      const value = snapshot.cpu?.usage;
      if (!isNumber(value)) return missing();
      const cores = info.logicalCores || snapshot.cpu?.cores?.length || 0;
      const detail = [t("metric.cores", { n: cores }), formatFreq(snapshot.cpu?.freq, language)].filter((part) => part && part !== "—").join(" · ");
      return { ...base, available: true, value, percent: value, text: formatPercent(value, language), detail, tone: toneFor("cpu", value, alerts) };
    }
    case "memory": {
      const memory = snapshot.memory || {};
      const value = memory.percent;
      if (!isNumber(value)) return missing();
      const detail = `${formatBytes(memory.used, bytes, language)} / ${formatBytes(memory.total, bytes, language)}`;
      return { ...base, available: true, value, percent: value, text: formatPercent(value, language), detail, tone: toneFor("memory", value, alerts) };
    }
    case "swap": {
      const memory = snapshot.memory || {};
      if (!(memory.swapTotal > 0)) return missing(t("metric.none"));
      const value = memory.swapPercent;
      const detail = `${formatBytes(memory.swapUsed, bytes, language)} / ${formatBytes(memory.swapTotal, bytes, language)}`;
      return { ...base, available: true, value, percent: value, text: formatPercent(value, language), detail, tone: toneFor("swap", value, alerts) };
    }
    case "disk": {
      const disk = snapshot.disk || {};
      if (!(disk.total > 0)) return missing(t("metric.none"));
      const value = disk.percent;
      const detail = t("metric.diskFree", { free: formatBytes(disk.available, bytes, language), total: formatBytes(disk.total, bytes, language) });
      return { ...base, available: true, value, percent: value, text: formatPercent(value, language), detail, tone: toneFor("disk", value, alerts) };
    }
    case "diskio": {
      const disk = snapshot.disk || {};
      if (!isNumber(disk.read) && !isNumber(disk.write)) return missing();
      const value = (disk.read || 0) + (disk.write || 0);
      const detail = `${t("metric.read")} ${formatRate(disk.read, bytes, language)} · ${t("metric.write")} ${formatRate(disk.write, bytes, language)}`;
      return { ...base, available: true, value, percent: shareOfPeak(value, snapshot.peaks?.diskIo, RATE_FLOOR), text: formatRate(value, bytes, language), detail, tone: "ok" };
    }
    case "network": {
      const network = snapshot.network || {};
      if (!isNumber(network.rx) && !isNumber(network.tx)) return missing();
      const value = (network.rx || 0) + (network.tx || 0);
      const detail = `↓ ${formatRate(network.rx, bytes, language)} · ↑ ${formatRate(network.tx, bytes, language)}`;
      return { ...base, available: true, value, percent: shareOfPeak(value, snapshot.peaks?.network, RATE_FLOOR), text: formatRate(value, bytes, language), detail, tone: "ok" };
    }
    case "processes": {
      const value = snapshot.processes?.count;
      if (!isNumber(value)) return missing();
      return { ...base, available: true, value, percent: shareOfPeak(value, snapshot.peaks?.processes, 1), text: formatCount(value, language), detail: t("metric.running"), tone: "ok" };
    }
    case "temperature": {
      const value = snapshot.temperature;
      if (!isNumber(value)) return missing(t("metric.noSensor"));
      const hottest = (snapshot.sensors || []).reduce((best, sensor) => (sensor.temp > (best?.temp ?? -Infinity) ? sensor : best), null);
      return {
        ...base,
        available: true,
        value,
        percent: Math.max(0, Math.min(100, value)),
        text: formatTemp(value, tempUnit, language),
        detail: hottest?.label || t("metric.hottest"),
        tone: toneFor("temperature", value, alerts),
      };
    }
    case "battery": {
      const battery = snapshot.battery;
      if (!battery || !isNumber(battery.percent)) return missing(t("metric.noBattery"));
      const state = battery.charging ? t("metric.charging") : battery.plugged ? t("metric.plugged") : t("metric.onBattery");
      const left = !battery.plugged && isNumber(battery.secondsLeft) ? ` · ${t("metric.left", { time: formatDuration(battery.secondsLeft, language) })}` : "";
      const value = battery.percent;
      return { ...base, available: true, value, percent: value, text: formatPercent(value, language), detail: `${state}${left}`, tone: toneFor("battery", value, alerts, { plugged: battery.plugged }) };
    }
    case "load": {
      const load = snapshot.cpu?.load;
      if (!Array.isArray(load) || !isNumber(load[0])) return missing(t("metric.noLoad"));
      const cores = info.logicalCores || 1;
      const detail = `${formatLoad(load[1], language)} · ${formatLoad(load[2], language)}`;
      return { ...base, available: true, value: load[0], percent: Math.min(100, (load[0] / cores) * 100), text: formatLoad(load[0], language), detail, tone: "ok" };
    }
    case "uptime": {
      const value = snapshot.uptime;
      if (!isNumber(value)) return missing();
      return { ...base, available: true, value, percent: null, text: formatDuration(value, language), detail: info.hostName || "", tone: "ok" };
    }
    default:
      return missing();
  }
}

/** One line per metric, for the clipboard and the tray. */
export function summaryLine(snapshot, ids, options = {}) {
  return ids
    .map((id) => readMetric(snapshot, id, options))
    .filter((metric) => metric.available)
    .map((metric) => `${metric.name} ${metric.text}`)
    .join(" · ");
}
