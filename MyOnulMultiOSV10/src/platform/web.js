import { resolveFontList } from "../core/fonts.js";
import { findArea } from "../today/sites.js";
import { createKept } from "./kept.js";

const KEY = "myonul.settings.v1";

/**
 * A page in a browser may not read other sites, so it asks the server it came from:
 * myonul-web answers /api/load with lines of JSON, a "part" now and then while a card
 * fills and the "entry" at the end. A token in the page's address (?token=...) is passed on.
 */
export async function loadThroughServer({ area, options }, onPart, scope = globalThis) {
  const news = findArea(area)?.kind === "news";
  const failed = (error) => ({ kind: news ? "news" : "info", time: Date.now(), ...(news ? { items: [], sites: [] } : { data: null }), error });
  if (scope.navigator?.onLine === false) return failed("OFFLINE");
  const target = new URL("/api/load", scope.location.href);
  target.searchParams.set("area", area);
  target.searchParams.set("options", JSON.stringify(options));
  const token = new URLSearchParams(scope.location.search || "").get("token");
  if (token) target.searchParams.set("token", token);
  try {
    const response = await scope.fetch(target.href, { cache: "no-store" });
    if (!response.ok) return failed("NO_SERVER");
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let entry = null;
    let rest = "";
    for (;;) {
      const { value = "", done } = await reader.read();
      const lines = (rest + value).split("\n");
      rest = lines.pop();
      for (const line of lines.filter(Boolean)) {
        const answer = JSON.parse(line);
        if (answer.part) onPart?.(answer.part);
        entry = answer.entry || entry;
      }
      if (done) return entry || failed("FAILED");
    }
  } catch {
    // No server, or not one of ours.
    return failed("NO_SERVER");
  }
}

export function createWebPlatform() {
  return {
    kind: "web",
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
    loadArea: (card, onPart) => loadThroughServer(card, onPart),
    ...createKept(),
    async saveFile({ startDir, suggestedName, text }) {
      download(suggestedName, text);
      return { path: suggestedName, directory: startDir || "" };
    },
    async pickImage({ startDir } = {}) {
      const file = await pickFile();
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

function pickFile() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", () => resolve(input.files?.[0] || null));
    input.click();
  });
}

function download(name, text) {
  const blob = new Blob([text], { type: "text/html" });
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
