import { createApp } from "../src/app.js";
import { DEFAULT_SETTINGS } from "../src/core/settings.js";
import { createKept } from "../src/platform/kept.js";
import { findSite } from "../src/today/sites.js";

export const NOW = new Date(2026, 11, 23, 9, 0, 0);

/** A reader whose cards are ready at once: two headlines from each chosen site. */
export function fakeReader({ fail = {} } = {}) {
  const calls = [];
  return {
    calls,
    async load({ area, options: choices }) {
      const options = { ...choices, now: NOW.getTime() };
      calls.push({ area, ...choices });
      if (fail[area]) return { kind: INFO_DATA[area] ? "info" : "news", time: options.now, items: [], sites: [], data: null, error: fail[area] };
      if (INFO_DATA[area]) return { kind: "info", time: options.now, data: INFO_DATA[area] };
      const items = [1, 2].flatMap((n) => options.sites.map((site) => ({ title: `${area} ${site} ${n}`, url: `${findSite(site).home}${area}/${n}`, source: "", time: options.now - n * 60_000, image: "", summary: "", site })));
      return { kind: "news", time: options.now, items, sites: options.sites.map((id) => ({ id, ok: true, count: 2 })) };
    },
  };
}

export const INFO_DATA = {
  weather: {
    temperature: 3.4, feels: -1, humidity: 50, wind: 2.1, kind: "partly", day: true, pm10: 45, pm25: 40, sunrise: "07:43", sunset: "17:18",
    hours: [{ hour: 9, temperature: 3, rain: 0, kind: "clear" }, { hour: 12, temperature: 6, rain: 30, kind: "rain" }],
    days: [{ date: "2026-12-23", min: -2, max: 8, rain: 10, kind: "clear" }, { date: "2026-12-24", min: -5, max: 2, rain: 60, kind: "snow" }],
  },
  rates: { rows: [{ symbol: "KRW=X", price: 1337.2, change: 5, percent: 0.37, closes: [1332, 1337], url: "https://finance.yahoo.com/quote/KRW" }] },
  trivia: { rows: [{ text: "A fact long enough to be worth telling.", url: "https://ko.wikipedia.org/wiki/x" }] },
  trends: { rows: [{ word: "sejong", traffic: "500+", time: null, story: "A story", source: "A paper", image: "", url: "https://example.com/t" }] },
  markets: { rows: [{ symbol: "^KS11", price: 5173.41, change: -117, percent: -2.21, closes: [5290, 5173], url: "https://finance.yahoo.com/quote/KS11" }] },
  books: { rows: [{ rank: 1, title: "A book", author: "An author", publisher: "A press", image: "", url: "https://www.yes24.com/product/goods/1" }] },
  history: { rows: [{ year: 1947, text: "The transistor is shown.", url: "https://ko.wikipedia.org/wiki/x" }] },
};

export function memoryPlatform(settings = null) {
  const platform = {
    kind: "web",
    saved: [],
    links: [],
    copied: [],
    printed: [],
    files: [],
    stored: settings,
    readSettingsSync: () => platform.stored,
    readSettings: async () => platform.stored,
    writeSettings: async (data) => {
      platform.stored = structuredClone(data);
      platform.saved.push(platform.stored);
    },
    listFonts: async () => ["Segoe UI", "Malgun Gothic"],
    ...createKept(() => NOW.getTime()),
    openExternal: async (url) => platform.links.push(url),
    writeClipboard: async (text) => platform.copied.push(text),
    print: async (payload) => platform.printed.push(payload),
    saveFile: async (file) => {
      platform.files.push(file);
      return { path: file.suggestedName, directory: "D:/briefings" };
    },
    windowControl: async () => {},
    confirmQuit: async () => {},
  };
  return platform;
}

export const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** The app in this page, with everything read. */
export async function startApp({ settings = {}, reader = fakeReader(), platform = null, now = () => new Date(NOW), autoLoad = true, clear = true } = {}) {
  document.body.innerHTML = '<div id="app"></div>';
  if (clear) localStorage.clear();
  const host = platform || memoryPlatform({ ...structuredClone(DEFAULT_SETTINGS), ...settings });
  const app = createApp(document.querySelector("#app"), { platform: host, reader, autoLoad, now });
  await app.ready;
  while (app.progress) await settle();
  return { app, platform: host, reader };
}
