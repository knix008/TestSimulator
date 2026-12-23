import assert from "node:assert/strict";
import { DEFAULT_SETTINGS } from "../../src/core/settings.js";
import { AREAS, AREA_IDS, NEWS_AREAS, sitesFor } from "../../src/today/sites.js";
import { NOW, fakeReader, memoryPlatform, settle, startApp } from "../support.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const card = (area) => $(`[data-gui='card'][data-section="${area}"]`);
const click = (el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const popup = (type) => $(`[data-popup="${type}"]`);
const press = (action, root) => click($(`[data-action="${action}"]`, root));
const titles = (root) => $$(".news-title", root).map((el) => el.textContent);
const key = (name, extra = {}) => document.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...extra }));
const pointer = (el, type, x, y) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));

export function registerGui(h) {
  const test = (name, fn, options) =>
    h.test(name, async () => {
      const run = await startApp(options?.() || {});
      try {
        await fn(run);
        assert.deepEqual([...run.app.i18n.missing], []);
        assert.equal(run.app.lastError, undefined, run.app.lastError?.message);
      } finally {
        run.app.destroy();
      }
    });

  h.category("Main window");

  test("every area has a card, filled, in order", ({ app, reader }) => {
    assert.deepEqual($$("[data-gui='card']").map((el) => el.dataset.section), AREA_IDS);
    assert.deepEqual(reader.calls.map((call) => call.area).sort(), AREA_IDS.filter((area) => area !== "date").sort());
    for (const area of NEWS_AREAS) assert.equal($$(".news-row", card(area)).length, sitesFor(area).length * 2, area);
    assert.equal($(".date-day").textContent, "23");
    assert.match($(".weather-now").textContent, /3°/);
    assert.match($("[data-gui='status-text']").textContent, /09:00 갱신/);
    assert.match($("[data-gui='title-date']").textContent, /12월 23일/);
    assert.match(card("markets").textContent, /5,173\.41/);
    assert.match(card("rates").textContent, /미국 달러.*1,337\.20/);
    assert.match(card("trivia").textContent, /A fact/);
    assert.equal(app.progress, null);
  });

  test("a headline opens in the browser and is dimmed afterwards", async ({ platform }) => {
    const row = $(".news-row", card("politics"));
    click(row);
    await settle();
    assert.deepEqual(platform.links, [row.dataset.url]);
    assert.ok(row.classList.contains("is-read"));
  });

  test("a site's button shows only its headlines, and again shows all", () => {
    const all = titles(card("economy")).length;
    click($('[data-site="daum"]', card("economy")));
    assert.ok(titles(card("economy")).every((title) => title.includes("daum")));
    assert.equal($('[data-site="daum"]', card("economy")).getAttribute("aria-pressed"), "true");
    click($('[data-site="daum"]', card("economy")));
    assert.equal(titles(card("economy")).length, all);
  });

  test("a card's own button reads only that area", async ({ app, reader }) => {
    reader.calls.length = 0;
    click($('[data-card-action="refresh"]', card("tech")));
    while (app.progress) await settle();
    assert.deepEqual(reader.calls.map((call) => call.area), ["tech"]);
  });

  test("hiding an area can be undone and redone, and is kept", async ({ app, platform }) => {
    await app.run("hide:sports");
    assert.equal(card("sports"), null);
    assert.deepEqual(platform.stored.defaultBoard.hidden, ["sports"]);
    key("z", { ctrlKey: true });
    assert.ok(card("sports"));
    key("y", { ctrlKey: true });
    assert.equal(card("sports"), null);
  });

  test("one area alone, and Escape brings the rest back", async ({ app }) => {
    await app.run("focus:world");
    assert.deepEqual($$("[data-gui='card']").map((el) => el.dataset.section), ["world"]);
    key("Escape");
    assert.equal($$("[data-gui='card']").length, AREAS.length);
  });

  test("the right-click menu acts on the headline under the pointer", async ({ platform }) => {
    const row = $(".news-row", card("top"));
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    click($('[data-cmd="copy-headline"]', $(".menu-popup")));
    await settle();
    assert.deepEqual(platform.copied, [`${$(".news-title", row).textContent}\n${row.dataset.url}`]);
    assert.equal($(".menu-popup"), null);
  });

  test("a dragged card fixes the places, Undo returns to the grid", async ({ app, platform }) => {
    pointer($("[data-gui='overview-move']", card("rank")), "pointerdown", 10, 10);
    pointer(document, "pointermove", 63, 34);
    pointer(document, "pointerup", 63, 34);
    await settle();
    const layout = platform.stored.defaultBoard.layout;
    assert.deepEqual(Object.keys(layout).sort(), [...AREA_IDS].sort());
    assert.ok($(".overview.is-free") && card("rank").style.left);
    assert.equal(layout.rank.x % 10, 0);
    // A place is kept while its area is hidden.
    await app.run("hide:rank");
    assert.deepEqual(app.board.layout.rank, layout.rank);
    app.undo();
    app.undo();
    assert.equal($(".overview.is-free"), null);
    app.redo();
    await app.run("reset-card-layout");
    assert.equal(app.board.layout, null);
  });

  test("an edge resizes a card from its own side", ({ app }) => {
    pointer($("[data-edge='e']", card("top")), "pointerdown", 100, 0);
    const before = app.board.layout.top.width;
    pointer(document, "pointermove", 160, 0);
    pointer(document, "pointerup", 160, 0);
    assert.equal(app.board.layout.top.width, before + 60);
  });

  h.category("Reading");

  h.test("what could not be read says so, keeps old headlines, and is tried again", async () => {
    let clock = NOW.getTime();
    const reader = fakeReader();
    const { app } = await startApp({ reader, now: () => new Date(clock) });
    const count = titles(card("politics")).length;
    const load = reader.load;
    reader.load = async (card) => (["politics", "weather"].includes(card.area) ? { kind: card.area === "weather" ? "info" : "news", time: clock, items: [], sites: [], data: null, error: "OFFLINE" } : load(card));
    await app.run("refresh");
    assert.equal(titles(card("politics")).length, count);
    assert.match($("[data-gui='card-note']", card("politics")).textContent, /이전에 읽은 내용/);
    assert.match($("[data-gui='status-text']").textContent, /읽지 못함: .*날씨/);
    reader.load = load;
    reader.calls.length = 0;
    clock += 60_000;
    app.tick();
    assert.equal(reader.calls.length, 0, "too soon");
    clock += 3 * 60_000;
    app.tick();
    while (app.progress) await settle();
    assert.deepEqual(reader.calls.map((call) => call.area), ["weather", "politics"]);
    app.destroy();
  });

  h.test("everything is read again at the chosen interval, and on a new day", async () => {
    let clock = NOW.getTime();
    const reader = fakeReader();
    const { app } = await startApp({ reader, settings: { refreshMinutes: 10 }, now: () => new Date(clock) });
    reader.calls.length = 0;
    clock += 9 * 60_000;
    app.tick();
    assert.equal(reader.calls.length, 0);
    clock += 60_000;
    app.tick();
    while (app.progress) await settle();
    assert.equal(reader.calls.length, AREAS.length - 1);
    clock = new Date(2026, 11, 24, 0, 1).getTime();
    app.tick();
    while (app.progress) await settle();
    assert.equal($(".date-day").textContent, "24");
    assert.equal(reader.calls.length, 2 * (AREAS.length - 1));
    app.destroy();
  });

  h.test("the next start shows what was read last, even without a network", async () => {
    const platform = memoryPlatform(structuredClone(DEFAULT_SETTINGS));
    const first = await startApp({ platform });
    const shown = titles(card("society"));
    click($(".news-row", card("society")));
    first.app.destroy();
    const failing = fakeReader({ fail: Object.fromEntries(AREA_IDS.map((area) => [area, "OFFLINE"])) });
    const second = await startApp({ platform, reader: failing, clear: false, now: () => new Date(NOW.getTime() + 5 * 60_000) });
    assert.deepEqual(titles(card("society")), shown);
    assert.ok($(".news-row", card("society")).classList.contains("is-read"), "what was opened is still dimmed");
    assert.match($("[data-gui='card-note']", card("society")).textContent, /이전에 읽은 내용/);
    second.app.destroy();
  });

  h.test("a window that rested takes what the program kept, runs its command, and reads nothing", async () => {
    const platform = memoryPlatform({ ...structuredClone(DEFAULT_SETTINGS), refreshMinutes: 30 });
    const first = await startApp({ platform });
    first.app.destroy();
    platform.windowBoot = async () => ({ resumed: true, command: "popout:tech" });
    const reader = fakeReader();
    const later = NOW.getTime() + 10 * 60_000;
    const { app } = await startApp({ platform, reader, clear: false, now: () => new Date(later) });
    await settle(5);
    assert.deepEqual(reader.calls, []);
    assert.ok(titles(card("tech")).length > 0);
    assert.ok($('[data-popup="panel"][data-panel-kind="tech"]'));
    app.destroy();
  });

  h.test("a card with nothing at all explains itself", async () => {
    const { app } = await startApp({ reader: fakeReader({ fail: { weather: "FAILED", tech: "OFFLINE" } }) });
    assert.match(card("weather").textContent, /읽지 못했습니다/);
    assert.match(card("tech").textContent, /인터넷에 연결되어 있지 않습니다/);
    app.destroy();
  });

  h.category("Settings");

  test("areas and sites can be switched, shown at once, and Cancel puts them back", async ({ app, platform }) => {
    const open = app.showSettings("areas");
    await settle();
    const form = popup("settings");
    assert.ok($$('[data-field^="area-"]', form).every((box) => box.checked));
    assert.ok($$('[data-field^="site-"]', form).every((box) => box.checked));
    assert.equal($$('[data-field^="site-"]', form).length, NEWS_AREAS.reduce((sum, area) => sum + sitesFor(area).length, 0));
    const box = $('[data-field="area-books"]', form);
    box.checked = false;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await settle(80);
    assert.equal(card("books"), null);
    press("cancel", form);
    await open;
    assert.ok(card("books"));
    assert.deepEqual(platform.stored.defaultBoard.hidden, []);
  });

  test("OK reads again only the areas whose sites changed; one Undo takes it all back", async ({ app, reader, platform }) => {
    const open = app.showSettings("sites");
    await settle();
    const form = popup("settings");
    // The table on show is the main group's; the site's name switches it there only.
    click($('[data-toggle-line="site:nate"]', form));
    click($('[data-show-group="life"]', form));
    assert.deepEqual($$("[data-site-group]", form).filter((table) => !table.hidden).map((table) => table.dataset.siteGroup), ["life"]);
    click($('[data-site-group="life"] [data-toggle-line="site:nate"]', form));
    $('[data-field="site-top-bbc"]', form).checked = false;
    reader.calls.length = 0;
    press("ok", form);
    await open;
    while (app.progress) await settle();
    assert.deepEqual(reader.calls.map((call) => call.area).sort(), ["entertainment", "rank", "sports", "top"]);
    assert.ok(reader.calls.every((call) => !call.sites.includes("nate")));
    assert.deepEqual(platform.stored.defaultBoard.off, { top: ["bbc"], rank: ["nate"], sports: ["nate"], entertainment: ["nate"] });
    app.undo();
    while (app.progress) await settle();
    assert.deepEqual(app.board.off, {});
    assert.ok($('[data-site="nate"]', card("rank")));
  });

  test("a line's name turns the line off and on; All off and Reset", async ({ app }) => {
    const open = app.showSettings("sites");
    await settle();
    const form = popup("settings");
    const column = () => $$('[data-area-column="tech"]', form).map((box) => box.checked);
    click($('[data-toggle-line="area:tech"]', form));
    assert.ok(column().every((on) => !on));
    click($('[data-toggle-line="area:tech"]', form));
    assert.ok(column().every(Boolean));
    click($('[data-toggle-line="sites:off"]', form));
    assert.ok($$('[data-field^="site-"]', form).every((box) => !box.checked));
    press("reset", form);
    assert.ok($$('[data-field^="site-"]', form).every((box) => box.checked));
    press("cancel", form);
    await open;
  });

  test("language, number of headlines and order reach the reader", async ({ app, reader }) => {
    const open = app.showSettings();
    await settle();
    const form = popup("settings");
    click($('[data-choice="language"][data-value="en"]', form));
    $('[data-field="perSite"]', form).value = "5";
    $('[data-field="order"]', form).value = "latest";
    reader.calls.length = 0;
    press("ok", form);
    await open;
    while (app.progress) await settle();
    const call = reader.calls.find((entry) => entry.area === "top");
    assert.deepEqual([call.language, call.perSite, call.order], ["en", 5, "latest"]);
    assert.equal($(".ov-title", card("top")).textContent, "Top stories");
  });

  test("every settings page fits its window", async ({ app }) => {
    for (const language of ["ko", "en"]) {
      app.settings.language = language;
      app.applyAll();
      const open = app.showSettings();
      await settle();
      const form = popup("settings");
      const { tallestPanelHeight } = await import("../../src/ui/popups.js");
      assert.ok(tallestPanelHeight(form) <= parseInt(form.style.height, 10), language);
      press("cancel", form);
      await open;
    }
  });

  /** Opens Settings and returns its form, and a way to change one of its fields as a reader would. */
  const openSettings = async (app, tab) => {
    const closed = app.showSettings(tab);
    await settle();
    const form = popup("settings");
    const set = (field, value) => {
      const el = $(`[data-field="${field}"]`, form);
      if (typeof value === "boolean") el.checked = value;
      else el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const taken = async () => {
      // First the change itself, then the pause before it is read.
      await settle(80);
      await settle(450);
      while (app.progress) await settle();
    };
    return { form, closed, set, taken };
  };

  test("an area switched on is read while Settings is still open", async ({ app, reader }) => {
    const { form, closed, set, taken } = await openSettings(app, "areas");
    assert.equal(card("economy"), null);
    set("area-economy", true);
    await taken();
    assert.ok(reader.calls.some((call) => call.area === "economy"));
    assert.ok(titles(card("economy")).length > 0);
    press("cancel", form);
    await closed;
    assert.equal(card("economy"), null);
  }, () => ({ settings: { defaultBoard: { hidden: ["economy"], off: {}, layout: null } } }));

  test("sites, city and number of headlines are read while Settings is open; Cancel needs no reading", async ({ app, reader, platform }) => {
    const before = titles(card("top"));
    const { form, closed, set, taken } = await openSettings(app, "sites");
    reader.calls.length = 0;
    set("site-top-bbc", false);
    await settle(80);
    assert.ok(titles(card("top")).length > 0 && titles(card("top")).every((title) => !title.includes("bbc")), "gone before anything is read");
    set("city", "busan");
    set("perSite", "5");
    await settle(80);
    assert.equal($(".weather-now", card("weather")), null, "another city's weather is not shown under the new name");
    await taken();
    const calls = (area) => reader.calls.filter((call) => call.area === area);
    assert.equal(calls("top").length, 1, "quick changes are read once");
    assert.ok(!calls("top")[0].sites.includes("bbc"));
    assert.equal(calls("weather")[0].city, "busan");
    assert.equal(calls("tech")[0].perSite, 5);
    assert.match(card("weather").textContent, /부산/);
    reader.calls.length = 0;
    press("cancel", form);
    await closed;
    await taken();
    assert.deepEqual(titles(card("top")), before);
    assert.deepEqual(reader.calls, []);
    assert.equal(platform.stored.city, "seoul");
  });

  test("a reading that ends after its choices were taken back does not replace the card", async ({ app, reader }) => {
    const before = titles(card("tech"));
    const load = reader.load;
    let release = null;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    reader.load = async (wanted, onPart) => {
      const entry = await load(wanted);
      await gate;
      onPart(entry);
      return entry;
    };
    const { form, closed, set } = await openSettings(app, "sites");
    set(`site-tech-${sitesFor("tech")[0].id}`, false);
    await settle(80);
    await settle(450);
    assert.ok(app.loading.has("tech"));
    press("cancel", form);
    await closed;
    release();
    while (app.progress) await settle();
    assert.deepEqual(titles(card("tech")), before);
    assert.equal(app.signatures.tech, app.signature("tech"));
    assert.ok(!card("tech").classList.contains("is-loading"));
  });

  test("a site picked on a card and then switched off does not leave the card empty", async ({ app }) => {
    click($('[data-site="daum"]', card("economy")));
    const { form, closed, set, taken } = await openSettings(app, "sites");
    set("site-economy-daum", false);
    await taken();
    assert.ok(titles(card("economy")).length > 0);
    press("ok", form);
    await closed;
  });

  test("the close button of Settings keeps the changes, one Undo takes them back; Escape does not keep them", async ({ app, platform }) => {
    const first = await openSettings(app, "areas");
    first.set("area-books", false);
    // Closed at once, before the change was even shown.
    press("close", first.form);
    await first.closed;
    assert.equal(card("books"), null);
    assert.deepEqual(platform.stored.defaultBoard.hidden, ["books"]);
    app.undo();
    await settle();
    assert.ok(card("books"));
    assert.deepEqual(platform.stored.defaultBoard.hidden, []);
    const second = await openSettings(app, "areas");
    second.set("area-books", false);
    await settle(80);
    second.form.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await second.closed;
    assert.ok(card("books"));
    assert.deepEqual(platform.stored.defaultBoard.hidden, []);
  });

  test("changing the areas ends the view of one area alone", async ({ app }) => {
    await app.run("focus:world");
    const { form, closed, set } = await openSettings(app, "areas");
    set("area-books", false);
    await settle(80);
    assert.equal($$("[data-gui='card']").length, AREAS.length - 1);
    press("ok", form);
    await closed;
  });

  test("an area's own window follows the settings too", async ({ app }) => {
    void app.run("popout:weather");
    await settle();
    const panel = $('[data-popup="panel"]');
    const { form, closed } = await openSettings(app);
    click($('[data-choice="language"][data-value="en"]', form));
    await settle(80);
    assert.equal($(".popup-title", panel).textContent, app.t("area.weather"));
    assert.match($(".popup-title", panel).textContent, /Weather/);
    press("ok", form);
    await closed;
  });

  test("pictures switched off go from an area's own window at once", async ({ app }) => {
    void app.run("popout:culture");
    await settle();
    const panel = $('[data-popup="panel"]');
    assert.ok($(".news-thumb", panel));
    const { form, closed, set } = await openSettings(app);
    set("thumbnails", false);
    await settle(80);
    assert.equal($(".news-thumb", panel), null);
    press("ok", form);
    await closed;
  });

  h.category("Own windows, print and save");

  test("an area opens in a window of its own and follows new readings", async ({ app }) => {
    void app.run("popout:culture");
    void app.run("popout:tech");
    await settle();
    assert.equal($$('[data-popup="panel"]').length, 2);
    const panel = $('[data-popup="panel"][data-panel-kind="culture"]');
    click($('[data-site="yna"]', panel));
    await settle();
    assert.ok(titles(panel).every((title) => title.includes("yna")) && titles(panel).length === 2);
    assert.deepEqual(titles(card("culture")), titles(panel));
    app.entries.culture.items = [];
    app.updateArea("culture");
    assert.equal(titles(panel).length, 0);
  });

  test("a hidden area opened in its own window is read for it", async ({ app, reader }) => {
    void app.run("popout:economy");
    while (app.progress) await settle();
    await settle(5);
    while (app.progress) await settle();
    assert.ok(reader.calls.some((call) => call.area === "economy"));
    assert.ok(titles($('[data-popup="panel"]')).length > 0);
  }, () => ({ settings: { defaultBoard: { hidden: ["economy"], off: {}, layout: null } } }));

  test("printing: the chosen areas and count decide the pages", async ({ app, platform }) => {
    const open = app.openPrint();
    await settle();
    const form = popup("print");
    assert.equal($$('[data-field^="section-"]', form).length, AREAS.length);
    for (const box of $$('[data-field^="section-"]', form)) box.checked = box.dataset.field === "section-politics";
    $('[data-field="count"]', form).value = "5";
    $('[data-field="count"]', form).dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    assert.equal($("[data-preview-count]", form).textContent, "1 / 1");
    press("print", form);
    await open;
    await settle();
    assert.equal(platform.printed[0].html.match(/class="line"/g).length, 5);
    assert.ok(!platform.printed[0].html.includes("<h2>경제</h2>"));
  });

  test("the briefing is saved as one page with links, named by the day", async ({ app, platform }) => {
    await app.saveBriefing();
    assert.equal(platform.files[0].suggestedName, "MyOnul-2026-12-23.html");
    assert.match(platform.files[0].text, /<a href="https:\/\/news\.naver\.com/);
    assert.equal(platform.stored.lastDirectory, "D:/briefings");
  });

  test("About shows the version", async ({ app }) => {
    void app.showAbout();
    await settle();
    assert.match(popup("about").textContent, /V1\.0\.0/);
  });

  h.test("another window's change is taken, this window's own areas stay", async () => {
    const platform = memoryPlatform({ ...structuredClone(DEFAULT_SETTINGS), defaultBoard: { hidden: ["top"], off: {}, layout: null } });
    let tell = null;
    platform.onSettingsChanged = (callback) => {
      tell = callback;
    };
    const { app } = await startApp({ platform });
    tell({ ...structuredClone(DEFAULT_SETTINGS), theme: "light-paper", defaultBoard: { hidden: [], off: {}, layout: null } });
    assert.equal(app.settings.theme, "light-paper");
    assert.deepEqual(app.board.hidden, ["top"]);
    app.destroy();
  });
}
