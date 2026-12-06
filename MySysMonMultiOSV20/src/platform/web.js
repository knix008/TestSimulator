import { dirname } from "../core/paths.js";
import { resolveFontList } from "../core/fonts.js";
import { createBrowserProbe } from "../monitor/browser-probe.js";

const KEY = "mysysmon.settings.v1";

/**
 * The page asks the server it came from. mysysmon-web answers /api/*; any
 * other server (or a file:// page) does not, and the browser probe stands in.
 * A token in the page address (?token=…) is passed on to the API.
 */
export function createServerLink(scope = globalThis) {
  const probe = createBrowserProbe(scope);
  const location = scope.location;
  const served = location && /^https?:$/.test(location.protocol);
  const token = served ? new URLSearchParams(location.search || "").get("token") : null;
  let mode = served ? "unknown" : "browser";
  const url = (path, params = {}) => {
    const target = new URL(`/api/${path}`, location.href);
    for (const [key, value] of Object.entries(params)) if (value != null && value !== "") target.searchParams.set(key, String(value));
    if (token) target.searchParams.set("token", token);
    return target.toString();
  };
  const ask = async (path, params) => {
    const response = await scope.fetch(url(path, params), { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };
  return {
    kind: () => (mode === "browser" ? "browser" : "local"),
    async snapshot(since = 0) {
      if (mode !== "browser") {
        try {
          const snap = await ask("snapshot", { since });
          if (snap && typeof snap === "object" && "seq" in snap) {
            mode = "server";
            return snap;
          }
        } catch (error) {
          // Once the server has answered, a failure is a lost connection, not a missing server.
          if (mode === "server") throw Object.assign(new Error(`HOST_UNREACHABLE ${location.host}`), { code: "HOST_UNREACHABLE", host: location.host });
        }
        mode = "browser";
      }
      return probe.snapshot(since);
    },
    async processes(options = {}) {
      if (mode === "server") return ask("processes", { sort: options.sort, limit: options.limit, filter: options.filter });
      return probe.processes(options);
    },
    async interval(ms) {
      if (mode === "server") return ask("interval", { ms });
      return null;
    },
  };
}

export function createWebPlatform() {
  const files = new Map();
  const server = createServerLink();
  return {
    kind: "web",
    monitorKind: () => server.kind(),
    sysSnapshot: (since) => server.snapshot(since),
    sysProcesses: (options) => server.processes(options),
    sysInterval: (ms) => server.interval(ms),
    nativePopups: false,
    nativeMenus: false,
    nativeWindow: false,
    readSettingsSync() {
      try {
        const text = localStorage.getItem(KEY);
        return text ? JSON.parse(text) : null;
      } catch {
        return null;
      }
    },
    async readSettings() {
      return this.readSettingsSync();
    },
    async writeSettings(data) {
      localStorage.setItem(KEY, JSON.stringify(data));
    },
    async listFonts() {
      try {
        if (typeof window.queryLocalFonts === "function") {
          const fonts = await window.queryLocalFonts();
          return resolveFontList(fonts.map((font) => font.family));
        }
      } catch {
        /* permission or unsupported */
      }
      return resolveFontList([]);
    },
    async isOnline() {
      return typeof navigator === "undefined" || navigator.onLine !== false;
    },
    async fetch(url, options = {}) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        const error = new Error("OFFLINE");
        error.code = "OFFLINE";
        throw error;
      }
      const headers = { ...(options.headers || {}) };
      delete headers["User-Agent"];
      const timeout = typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(8000) : null;
      const signals = [options.signal, timeout].filter(Boolean);
      const signal = timeout && typeof AbortSignal.any === "function" ? AbortSignal.any(signals) : options.signal || timeout || undefined;
      try {
        return await fetch(url, { headers, signal });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        if (timeout?.aborted || error?.name === "TimeoutError" || (typeof navigator !== "undefined" && navigator.onLine === false)) {
          const offline = new Error("OFFLINE");
          offline.code = "OFFLINE";
          throw offline;
        }
        throw error;
      }
    },
    async openFile({ startDir }) {
      const file = await pickFile(false);
      if (!file) return null;
      return { path: file.name, directory: startDir || "", text: await file.text() };
    },
    async saveFile({ startDir, suggestedName, text }) {
      download(suggestedName, text);
      files.set(suggestedName, text);
      return { path: suggestedName, directory: startDir || "" };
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
      files.set(filePath, text);
      download(filePath.split(/[/\\]/).pop(), text);
      return { path: filePath, directory: dirname(filePath) };
    },
    async pickImage({ startDir } = {}) {
      const file = await pickFile(true);
      if (!file) return null;
      const dataUrl = await readUrl(file);
      return { dataUrl, name: file.name, type: file.type, size: file.size, directory: startDir || "" };
    },
    async print({ html }) {
      const frame = document.createElement("iframe");
      frame.style.position = "fixed";
      frame.style.right = "0";
      frame.style.bottom = "0";
      frame.style.width = "0";
      frame.style.height = "0";
      frame.style.border = "0";
      document.body.appendChild(frame);
      frame.srcdoc = html;
      await new Promise((resolve) => {
        frame.onload = () => resolve();
      });
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      setTimeout(() => frame.remove(), 1000);
    },
    async openExternal(url) {
      window.open(url, "_blank", "noopener");
    },
    async windowControl() {},
    async confirmQuit() {},
  };
}

function pickFile(image) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = image ? "image/*" : "application/json";
    input.addEventListener("change", () => resolve(input.files?.[0] || null));
    input.click();
  });
}

function download(name, text) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function readUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
