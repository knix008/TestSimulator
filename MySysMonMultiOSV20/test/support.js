import { createApp } from "../src/app.js";

export function jsonResponse(body, ok = true, status = 200) {
  const text = JSON.stringify(body);
  return {
    ok,
    status,
    json: async () => body,
    text: async () => text,
  };
}

export function textResponse(body, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => JSON.parse(body),
    text: async () => String(body),
  };
}

const SERIES = ["cpu", "memory", "swap", "disk", "diskRead", "diskWrite", "diskIo", "netRx", "netTx", "network", "processes", "temperature", "battery", "load"];
const GB = 1024 ** 3;

/**
 * A snapshot shaped exactly like the Rust sampler's (core/src/sampler.rs), with
 * readings that move a little each pass so charts have something to draw.
 * `overrides` replaces top-level parts, e.g. { cpu: { usage: 97 } }.
 */
export function fakeSnapshot(seq = 1, overrides = {}) {
  const wave = (base, swing) => Math.round((base + swing * Math.sin(seq / 3)) * 100) / 100;
  const cpu = wave(35, 10);
  const snap = {
    seq,
    time: 1_791_360_000_000 + seq * 2000,
    elapsedMs: 2000,
    uptime: 3600 * 5 + seq * 2,
    sampleMs: 12,
    intervalMs: 2000,
    info: {
      hostName: "TEST-PC",
      os: "Windows",
      osVersion: "11 (26300)",
      longOsVersion: "Windows 11 Home",
      kernel: "26300",
      arch: "x86_64",
      cpuBrand: "Test CPU 8-Core",
      cpuVendor: "TestVendor",
      physicalCores: 4,
      logicalCores: 8,
      bootTime: 1_791_340_000,
      platform: "windows",
    },
    cpu: {
      usage: cpu,
      freq: 3400,
      cores: Array.from({ length: 8 }, (_, index) => ({ usage: Math.round((cpu + index * 4) % 100), freq: 3400 + index * 10 })),
      load: null,
    },
    memory: { total: 16 * GB, used: 8 * GB, available: 8 * GB, percent: 50, swapTotal: 4 * GB, swapUsed: GB, swapPercent: 25 },
    disk: {
      total: 1000 * GB,
      available: 400 * GB,
      used: 600 * GB,
      percent: 60,
      read: 1024 * 1024,
      write: 512 * 1024,
      list: [
        { name: "", mount: "C:\\", fs: "NTFS", kind: "ssd", removable: false, readOnly: false, total: 500 * GB, available: 100 * GB, used: 400 * GB, percent: 80, read: 1024 * 1024, write: 512 * 1024 },
        { name: "DATA", mount: "D:\\", fs: "NTFS", kind: "hdd", removable: false, readOnly: false, total: 500 * GB, available: 300 * GB, used: 200 * GB, percent: 40, read: 0, write: 0 },
      ],
    },
    network: {
      rx: 2 * 1024 * 1024,
      tx: 256 * 1024,
      interfaces: [{ name: "Wi-Fi", rx: 2 * 1024 * 1024, tx: 256 * 1024, rxTotal: 3 * GB, txTotal: GB, mac: "aa:bb:cc:dd:ee:ff", ips: ["192.168.0.10", "fe80::1"], mtu: 1500 }],
    },
    processes: { count: 321 },
    sensors: [{ label: "CPU Package", temp: 61, max: 70, critical: 100 }],
    temperature: 61,
    battery: { percent: 72, charging: false, plugged: false, secondsLeft: 5400 },
    peaks: { diskIo: 4 * 1024 * 1024, network: 8 * 1024 * 1024, processes: 400 },
  };
  for (const [key, value] of Object.entries(overrides)) {
    snap[key] = value && typeof value === "object" && !Array.isArray(value) && snap[key] && typeof snap[key] === "object" ? { ...snap[key], ...value } : value;
  }
  return snap;
}

/** The history columns a snapshot carries for the points after `since`, up to `seq`. */
export function fakeHistory(since, seq) {
  const out = { seq: [], time: [] };
  for (const name of SERIES) out[name] = [];
  for (let at = Math.max(1, since + 1); at <= seq; at += 1) {
    const snap = fakeSnapshot(at);
    out.seq.push(at);
    out.time.push(snap.time);
    const values = {
      cpu: snap.cpu.usage,
      memory: snap.memory.percent,
      swap: snap.memory.swapPercent,
      disk: snap.disk.percent,
      diskRead: snap.disk.read,
      diskWrite: snap.disk.write,
      diskIo: snap.disk.read + snap.disk.write,
      netRx: snap.network.rx,
      netTx: snap.network.tx,
      network: snap.network.rx + snap.network.tx,
      processes: snap.processes.count,
      temperature: snap.temperature,
      battery: snap.battery.percent,
      load: null,
    };
    for (const name of SERIES) out[name].push(values[name]);
  }
  return out;
}

export function fakeProcesses({ sort = "cpu", limit = 15, filter = "" } = {}) {
  const all = Array.from({ length: 40 }, (_, index) => ({
    pid: 1000 + index,
    name: index === 0 ? "System" : `app-${String(index).padStart(2, "0")}.exe`,
    cpu: Math.round((40 - index) * 0.7 * 10) / 10,
    memory: (index + 1) * 50 * 1024 * 1024,
    runTime: 60 * (index + 1),
  }));
  const kept = filter ? all.filter((row) => row.name.toLowerCase().includes(filter.toLowerCase())) : all;
  const order = {
    cpu: (a, b) => b.cpu - a.cpu,
    memory: (a, b) => b.memory - a.memory,
    name: (a, b) => a.name.localeCompare(b.name),
    pid: (a, b) => a.pid - b.pid,
  }[sort] || ((a, b) => b.cpu - a.cpu);
  return { seq: 1, total: all.length, sort, list: [...kept].sort(order).slice(0, limit) };
}

/** A pretend Rust sampler: every call to snapshot() is one more pass. */
export function createFakeSampler(overrides = () => ({})) {
  const sampler = {
    seq: 0,
    intervals: [],
    processCalls: [],
    async snapshot(since = 0) {
      sampler.seq += 1;
      return { ...fakeSnapshot(sampler.seq, overrides(sampler.seq)), history: fakeHistory(since, sampler.seq) };
    },
    async processes(options = {}) {
      sampler.processCalls.push(options);
      return fakeProcesses(options);
    },
    async setInterval(ms) {
      sampler.intervals.push(ms);
      return ms;
    },
  };
  return sampler;
}

/** Another computer's mysysmon-web, answered from a fake sampler. */
export function remoteFetch(sampler = createFakeSampler(), { token = "" } = {}) {
  return async (url) => {
    const href = new URL(String(url));
    if (token && href.searchParams.get("token") !== token) return jsonResponse({ error: "token" }, false, 401);
    if (href.pathname === "/api/snapshot") return jsonResponse(await sampler.snapshot(Number(href.searchParams.get("since")) || 0));
    if (href.pathname === "/api/processes") {
      return jsonResponse(await sampler.processes({ sort: href.searchParams.get("sort") || "cpu", limit: Number(href.searchParams.get("limit")) || 15 }));
    }
    return jsonResponse({ error: "unknown" }, false, 404);
  };
}

export function defaultFetch() {
  return Promise.reject(new Error("no network in tests"));
}

export function createMemoryPlatform() {
  const files = new Map();
  const platform = {
    kind: "test",
    nativePopups: false,
    nativeMenus: false,
    nativeWindow: false,
    resizeSteps: [],
    resizeTargets: [],
    moveSteps: [],
    fonts: ["Segoe UI", "Malgun Gothic", "Arial", "Consolas", "Times New Roman"],
    files,
    // Most tests start on the single large reading; the overview has tests of its own.
    settings: { sceneMode: "single" },
    prints: [],
    external: [],
    commands: [],
    quit: 0,
    nextSavePath: null,
    nextOpen: null,
    nextImage: null,
    imageStarts: [],
    lastStartDir: undefined,
    clipboardText: "",
    fetchImpl: defaultFetch,
    sampler: createFakeSampler(),
    monitorKind() {
      return "local";
    },
    async sysSnapshot(since) {
      return this.sampler.snapshot(since);
    },
    async sysProcesses(options) {
      return this.sampler.processes(options);
    },
    async sysInterval(ms) {
      return this.sampler.setInterval(ms);
    },
    readSettingsSync() {
      return this.settings ? structuredClone(this.settings) : null;
    },
    async readSettings() {
      return this.readSettingsSync();
    },
    async writeSettings(data) {
      this.settings = structuredClone(data);
    },
    async listFonts() {
      return [...this.fonts];
    },
    async resizeWindow(step) {
      this.resizeSteps.push(step);
    },
    async moveWindow(step) {
      this.moveSteps.push(step);
    },
    async resizeWindowTo(size) {
      this.resizeTargets.push(size);
      return size;
    },
    onWindowState(callback) {
      this.emitWindowState = callback;
    },
    async isOnline() {
      return this.online !== false;
    },
    async fetch(url, options) {
      return this.fetchImpl(url, options);
    },
    async openFile({ startDir }) {
      this.lastStartDir = startDir;
      const next = this.nextOpen;
      this.nextOpen = null;
      return next;
    },
    async saveFile({ startDir, text }) {
      this.lastStartDir = startDir;
      if (!this.nextSavePath) return null;
      const filePath = this.nextSavePath;
      this.nextSavePath = null;
      files.set(filePath, text);
      return { path: filePath, directory: filePath.replace(/\\/g, "/").replace(/\/[^/]*$/, "") };
    },
    async readFile(filePath) {
      if (!files.has(filePath)) {
        const error = new Error(`ENOENT ${filePath}`);
        error.code = "ENOENT";
        throw error;
      }
      return files.get(filePath);
    },
    async writeFile(filePath, text) {
      if (this.onWrite) await this.onWrite();
      files.set(filePath, text);
      return { path: filePath, directory: filePath.replace(/\\/g, "/").replace(/\/[^/]*$/, "") };
    },
    async pickImage({ startDir } = {}) {
      this.imageStarts.push(startDir || "");
      return this.nextImage;
    },
    async print(payload) {
      this.prints.push(payload);
    },
    async openExternal(url) {
      this.external.push(url);
    },
    async windowControl(action) {
      this.commands.push(action);
    },
    async confirmQuit() {
      this.quit += 1;
    },
    async writeClipboard(text) {
      this.clipboardText = String(text);
    },
    async readClipboard() {
      return this.clipboardText;
    },
  };
  return platform;
}

export async function settle() {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

export async function withApp(fn, options = {}) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const platform = options.platform || createMemoryPlatform();
  if (options.fonts) platform.fonts = options.fonts;
  if (options.fetch) platform.fetchImpl = options.fetch;
  if (options.sampler) platform.sampler = options.sampler;
  const app = createApp(root, {
    platform,
    autoLoad: false,
    now: () => new Date(2026, 9, 7, 9, 0, 0),
    ...options.app,
  });
  await app.ready;
  try {
    await fn({ app, platform, root });
  } finally {
    app.destroy();
    root.remove();
  }
}
