import assert from "node:assert/strict";
import fs from "node:fs";
import { APP_INFO, WINDOW_TITLE } from "../../src/core/app-info.js";
import { gridSpans, layoutExtent, layoutFor, movedCard, reflowCards, sanitizeCardLayout } from "../../src/core/card-layout.js";
import { DICT, dictionaryKeys } from "../../src/core/i18n.js";
import { buildPrintModel } from "../../src/core/print-model.js";
import { DEFAULT_SETTINGS, boardSites, sanitizeBoard, sanitizeSettings, shownAreas, windowLabel } from "../../src/core/settings.js";
import { comingDays, dateFacts, dustGrade, lunarDate } from "../../src/today/info.js";
import { AREAS, AREA_IDS, NEWS_AREAS, NEWS_GROUPS, SITES, SITE_IDS, sitesFor } from "../../src/today/sites.js";
import { loadThroughServer } from "../../src/platform/web.js";
import { knownIcons, icon } from "../../src/ui/icons.js";
import { buildMenuItems } from "../../src/ui/menus.js";
import { buildTrayMenu } from "../../src/ui/tray-menu.js";
import { WINDOW_DEFAULT, WINDOW_MIN } from "../../src/ui/window-spec.js";
import { INFO_DATA, NOW } from "../support.js";

const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const now = NOW.getTime();

export function registerLogic(h) {
  h.category("Areas and sites");

  h.test("every news area has several sites, and every site covers only known areas", () => {
    for (const area of NEWS_AREAS) assert.ok(sitesFor(area).length >= 2, area);
    for (const site of SITES) for (const area of Object.keys(site.areas)) assert.ok(NEWS_AREAS.includes(area), `${site.id} ${area}`);
    assert.equal(new Set(AREA_IDS).size, AREAS.length);
    assert.deepEqual(NEWS_GROUPS.flatMap(([, areas]) => areas).sort(), [...NEWS_AREAS].sort(), "every news area is in one group");
    for (const area of ["tech", "ai", "world", "america", "asia", "europe", "mideast"]) assert.ok(NEWS_AREAS.includes(area), area);
    assert.equal(new Set(SITE_IDS).size, SITES.length);
  });

  h.category("Date card");

  h.test("grades of fine dust", () => {
    assert.deepEqual([dustGrade("pm25", 15), dustGrade("pm25", 36), dustGrade("pm10", 151), dustGrade("pm10", null)], ["good", "bad", "worst", ""]);
  });

  h.test("the date card: lunar date, week, and the days ahead", () => {
    assert.deepEqual(lunarDate(new Date(2027, 1, 7, 12)), { month: 1, day: 1, leap: false });
    assert.deepEqual(comingDays(new Date(2026, 11, 23), "ko").map((day) => [day.name, day.days]), [["성탄절", 2], ["신정", 9], ["설날", 46]]);
    assert.equal(comingDays(new Date(2026, 11, 25), "en")[0].days, 0);
    assert.equal(comingDays(new Date(2026, 8, 1), "ko")[0].name, "추석");
    const facts = dateFacts(new Date(2026, 11, 23, 23, 59));
    assert.deepEqual([facts.day, facts.dayOfYear, facts.daysLeft, facts.week, facts.weekday], [23, 357, 8, 52, "수요일"]);
    assert.equal(dateFacts(new Date(2028, 11, 31)).dayOfYear, 366);
    assert.equal(dateFacts(new Date(2027, 0, 1)).week, 53);
  });

  h.category("Settings and layout");

  h.test("everything is on to begin with", () => {
    const settings = sanitizeSettings(null);
    assert.deepEqual(shownAreas(settings.defaultBoard), AREA_IDS);
    for (const area of NEWS_AREAS) assert.deepEqual(boardSites(settings.defaultBoard, area), sitesFor(area).map((site) => site.id));
  });

  h.test("choices survive a round trip and nonsense is dropped", () => {
    const board = sanitizeBoard({ hidden: ["sports", "nope"], off: { politics: ["naver", "zdnet"], nope: ["naver"], tech: "x" }, layout: { top: { x: 5, y: 5, width: 10, height: 10 }, nope: {} } });
    assert.deepEqual([board.hidden, board.off, Object.keys(board.layout)], [["sports"], { politics: ["naver"] }, ["top"]]);
    assert.ok(!boardSites(board, "politics").includes("naver"));
    const settings = sanitizeSettings({ refreshMinutes: 25, perSite: 9999, order: "x", city: "atlantis", language: "fr", theme: "x", zoom: 9 });
    assert.deepEqual([settings.perSite, settings.order, settings.city, settings.language, settings.theme, settings.zoom], [20, "mixed", "seoul", "ko", DEFAULT_SETTINGS.theme, 50]);
    assert.deepEqual(sanitizeSettings(JSON.parse(JSON.stringify(settings))), settings);
  });

  h.test("no row of the grid is partly empty, at any width", () => {
    for (let count = 1; count <= AREAS.length; count += 1) {
      for (const width of [280, 700, 1100, 1900, 3400]) {
        const { columns, spans } = gridSpans(count, width);
        assert.equal(spans.length, count);
        let used = 0;
        for (const span of spans) {
          assert.ok(Number.isInteger(span) && span > 0);
          used += span;
          if (used === columns) used = 0;
          assert.ok(used < columns, `${count} cards at ${width}`);
        }
        assert.equal(used, 0, `${count} cards at ${width}`);
      }
    }
    const { spans, columns } = gridSpans(16, 1100);
    assert.deepEqual(spans.map((span) => columns / span), [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2]);
  });

  h.test("placed cards: a new area goes below, a hidden one keeps its place", () => {
    const layout = sanitizeCardLayout({ top: { x: 0, y: 0, width: 300, height: 300 }, rank: { x: 310, y: 0, width: 300, height: 400 } }, AREA_IDS);
    const shown = layoutFor(layout, ["top", "tech", "world"], 700);
    assert.deepEqual([shown.tech.y, shown.tech.x, shown.world.x], [310, 0, 350]);
    assert.ok(layout.rank && !shown.rank);
    assert.equal(layoutFor(null, ["top"]), null);
    assert.deepEqual([movedCard(layout.top, 13, -50).x, movedCard(layout.top, 13, -50).y], [10, 0]);
  });

  h.test("placed cards flow to any width: same order, full rows, nothing overlapping", () => {
    const ids = AREA_IDS.slice(0, 7);
    const layout = Object.fromEntries(ids.map((id, index) => [id, { x: (index % 3) * 370, y: Math.floor(index / 3) * 350, width: index === 1 ? 500 : 360, height: index === 4 ? 420 : 340, z: index }]));
    const before = structuredClone(layout);
    for (const width of [260, 340, 700, 1100, 1500, 2600]) {
      const flowed = reflowCards(layout, width);
      assert.deepEqual(Object.keys(flowed), ids);
      assert.equal(layoutExtent(flowed).width, width);
      const reading = [...ids].sort((a, b) => flowed[a].y - flowed[b].y || flowed[a].x - flowed[b].x);
      assert.deepEqual(reading, ids, `order at ${width}`);
      const rows = Object.groupBy(ids, (id) => flowed[id].y);
      for (const row of Object.values(rows)) assert.equal(Math.max(...row.map((id) => flowed[id].x + flowed[id].width)), width);
      for (const a of ids) for (const b of ids) {
        const [p, q] = [flowed[a], flowed[b]];
        assert.ok(a === b || p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y, `${a} over ${b} at ${width}`);
      }
    }
    assert.ok(reflowCards(layout, 1100).date.width < reflowCards(layout, 1100).weather.width, "a wide card stays the wider one");
    assert.deepEqual(layout, before, "the reader's own arrangement is untouched");
  });

  h.category("Text and menus");

  h.test("both languages have every text the code asks for", () => {
    const keys = dictionaryKeys();
    assert.equal(new Set(keys).size, keys.length, "a key is there twice");
    for (const key of keys) assert.ok(DICT.ko[key].trim() && DICT.en[key].trim(), key);
    const files = fs.readdirSync(new URL("../../src", import.meta.url), { recursive: true }).filter((file) => file.endsWith(".js") && !file.endsWith("i18n.js"));
    const source = files.map((file) => read(`src/${file.replace(/\\/g, "/")}`)).join("\n");
    for (const [, key] of source.matchAll(/\bt\(\s*"([a-z]\w*\.[\w.]+)"/g)) assert.ok(keys.includes(key), `missing text ${key}`);
    const built = ["area.", "group.", "weather.", "dust.", "refresh.", "order.", "font.", "theme.", "print.at", "cmd."];
    for (const key of keys) assert.ok(source.includes(`"${key}"`) || built.some((prefix) => key.startsWith(prefix)), `unused text ${key}`);
  });

  h.test("no two items of a menu share an icon, and every icon is drawn", () => {
    const t = (key) => key;
    const all = { t, focus: false, cardLayout: true, wallpaper: true, canUndo: true, canRedo: true, canAddWindow: true, canRemoveWindow: true, canCloseOtherWindows: true };
    const menus = [buildMenuItems("window", all), buildMenuItems("window", { ...all, focus: true }), ...AREA_IDS.map((area) => buildMenuItems("card", { ...all, area, url: "https://x" }))];
    for (const menu of menus) assert.equal(new Set(menu.map((entry) => entry.icon)).size, menu.length, menu.map((entry) => `${entry.id}:${entry.icon}`).join(" "));
    const tray = buildTrayMenu(t, { windows: [] });
    const names = [...menus.flat(), ...tray.filter((entry) => entry.icon), ...tray.flatMap((entry) => entry.submenu || []), ...AREAS].map((entry) => entry.icon);
    const blank = icon("dot", { colorful: true });
    for (const name of names) assert.notEqual(icon(name, { colorful: true }), blank, name);
    assert.ok(knownIcons().length > 20);
  });

  h.test("a window is named by its first areas", () => {
    assert.equal(windowLabel({ hidden: ["date", "weather"] }, "ko", 0, (id) => id), `1. top, rank 외 ${AREA_IDS.length - 4}`);
    assert.equal(windowLabel({ hidden: AREA_IDS.slice(1) }, "en", 1, (id) => id), "2. date");
  });

  h.category("Briefing");

  h.test("pages hold what fits, and an area that runs over keeps its name", () => {
    const items = Array.from({ length: 80 }, (_, index) => ({ title: `Story ${index} <b>`, url: `https://a.kr/${index}`, source: "P", site: "yna", time: now - index * 60_000 }));
    const entries = { top: { kind: "news", time: now, items, sites: [] }, weather: { kind: "info", time: now, data: INFO_DATA.weather }, markets: { kind: "info", time: now, data: INFO_DATA.markets } };
    const ctx = { t: (key) => DICT.ko[key] || key, language: "ko", now, city: "seoul" };
    const all = buildPrintModel({ areas: ["date", "weather", "top", "markets", "sports"], entries, count: 0, ctx });
    assert.ok(all.pages.length >= 2);
    assert.ok(all.pages[1].body.startsWith("<h2>주요 뉴스</h2>"));
    assert.equal(all.html.match(/Story \d+ &lt;b&gt;/g).length, 80);
    assert.ok(!all.html.includes("<h2>스포츠</h2>"), "an area with nothing is left out");
    assert.ok(all.html.includes('<a href="https://a.kr/0">'));
    assert.equal(buildPrintModel({ areas: ["top"], entries, count: 5, ctx }).html.match(/class="line"/g).length, 5);
    const small = buildPrintModel({ areas: ["top"], entries, count: 0, ctx, pageSetup: { paper: "A5", scale: 125 } });
    assert.ok(small.pages.length > all.pages.length);
    assert.match(buildPrintModel({ areas: [], entries: {}, ctx }).html, /인쇄할 내용이 없습니다/);
  });

  h.category("Web and install");

  h.test("in a browser a card comes through the program's own server, in parts", async () => {
    const asked = [];
    const body = (text) => new Response(text).body;
    const scope = (answer) => ({ location: new URL("http://127.0.0.1:7979/src/index.html?token=k"), navigator: { onLine: true }, fetch: async (url) => (asked.push(new URL(url)), answer) });
    const parts = [];
    const card = { area: "top", options: { sites: ["naver"], language: "ko" } };
    const entry = await loadThroughServer(card, (part) => parts.push(part), scope({ ok: true, body: body('{"part":{"items":[1]}}\n{"entry":{"items":[1,2]}}\n') }));
    assert.deepEqual([entry, parts], [{ items: [1, 2] }, [{ items: [1] }]]);
    assert.deepEqual([asked[0].pathname, asked[0].searchParams.get("area"), JSON.parse(asked[0].searchParams.get("options")), asked[0].searchParams.get("token")], ["/api/load", "top", card.options, "k"]);
    assert.equal((await loadThroughServer(card, null, scope({ ok: false }))).error, "NO_SERVER");
    assert.equal((await loadThroughServer({ area: "books", options: {} }, null, scope({ ok: true, body: body("") }))).error, "FAILED");
    assert.equal((await loadThroughServer(card, null, { ...scope(null), navigator: { onLine: false } })).error, "OFFLINE");
  });

  h.test("the version is 1.0.0 everywhere", () => {
    assert.equal(APP_INFO.version, "1.0.0");
    assert.equal(WINDOW_TITLE, "MyOnul V1.0.0");
    assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.0.0");
    for (const file of ["Cargo.toml", "core/Cargo.toml", "web/Cargo.toml"]) assert.match(read(`src-tauri/${file}`), /^version = "1\.0\.0"$/m);
    assert.ok(read("src-tauri/src/lib.rs").includes(`"${WINDOW_TITLE}"`));
    assert.ok(read("src/index.html").includes(WINDOW_TITLE));
  });

  h.test("building needs no Node.js and no Python", () => {
    const files = fs.readdirSync(new URL("../../", import.meta.url));
    assert.deepEqual(files.filter((name) => /^(package(-lock)?\.json|scripts|installer|node_modules)$/.test(name)), []);
    const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
    for (const step of [conf.build.beforeDevCommand, conf.build.beforeBuildCommand]) assert.match(step.script, /^cargo /);
  });

  h.test("the window's size limits are the same on both sides", () => {
    const rust = read("src-tauri/src/placement.rs");
    const size = (name) => rust.match(new RegExp(`${name}: Size = Size \\{ width: ([\\d.]+), height: ([\\d.]+)`)).slice(1).map(Number);
    assert.deepEqual(size("WINDOW_DEFAULT"), [WINDOW_DEFAULT.width, WINDOW_DEFAULT.height]);
    assert.deepEqual(size("WINDOW_MIN"), [WINDOW_MIN.width, WINDOW_MIN.height]);
  });

  h.test("the installer: names match, two languages, data kept unless asked", () => {
    const hooks = read("src-tauri/windows/hooks.nsh");
    const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
    assert.ok(hooks.includes(`Uninstall\\${conf.productName}"`) && hooks.includes(`"${conf.identifier}"`));
    assert.deepEqual(conf.bundle.windows.nsis.languages, ["English", "Korean"]);
    assert.ok(hooks.includes("MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2"), "keeping the saved data is the default answer");
  });
}
